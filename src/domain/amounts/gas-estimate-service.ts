// Domain 层 · Gas 估值服务：把 gas-plan 纯函数与注入的 Chains 读取端口编排成旧层入口。
// 依赖规则：只 import 同层 gas-plan；链读取端口（estimator）由旧分片注入，不 import Chains/Infra/UI。
//
// 类型口径：端口（estimator）是「按名调用」的只读能力面，用接口描述；返回结果保持迁移前的
// 对象形状（gasReserve 是人性化 number，exactFeeBaseUnits 是最小单位字符串，meta 为附加上下文）。
import {
  GAS_CACHE_TTL_MS,
  OP_STACK_CHAINS,
  OP_STACK_L1_PAD_WEI,
  DEST_DEX_EVM_FALLBACKS,
  SOL_TRANSFER_FEE_LAMPORTS,
  SOL_TRANSFER_FEE_RESERVE,
  SOL_ATA_RENT_LAMPORTS,
  SOL_DEX_FALLBACK_LAMPORTS,
  SOL_DEST_DEX_FALLBACK_LAMPORTS,
  GAS_DECIMALS_EVM,
  GAS_DECIMALS_SOL,
  GAS_DECIMALS_NEAR,
  EVM_ARB_DEX_GAS_LIMIT,
  EVM_DEX_GAS_LIMIT,
  NEAR_TRANSFER_DEFAULT_RESERVE,
  NEAR_DEX_SWAP_GAS_RESERVE,
  baseUnitsToNumber,
  planSolanaDexFee,
  planEvmTransferFee,
  planEvmDexFee,
  planDestDexEvmFee,
  planBtcFee,
  planPearlFee,
  selectSpendableUtxos,
  sumUtxoValue,
  analyzeNearGasRoute,
  planNearGas,
  isCacheFresh,
  detectGasSpike
} from './gas-plan.ts';
import type {
  BigIntInput,
  GasCacheEntry,
  NearStorageCheck,
  PrioritizationFeeEntry,
  QuoteLike,
  TokenLike,
  Utxo
} from './gas-plan.ts';

/** Gas 场景：原生转账 / DEX 兑换。 */
export type GasKind = 'transfer' | 'dex_swap';

/** 钱包的只读视图（旧层投影，本层不持有私钥）。 */
export interface GasAccountView {
  solAddress?: string | null;
  solAtaMints?: unknown;
  splBalances?: unknown;
  evmAddress?: string | null;
  btcAddress?: string | null;
  prlAddress?: string | null;
  nearAccountId?: string | null;
  nearNep141Balances?: unknown;
  hasEvmKey?: boolean;
  hasSolSeed?: boolean;
}

/** EVM 链上读取结果（gasPrice/estimateGas/余额，单位 wei）。 */
export interface EvmGasRead {
  gasPriceWei?: BigIntInput;
  estimateGas?: BigIntInput;
  balanceWei?: BigIntInput;
}

/** BTC UTXO 读取结果。 */
export interface BtcUtxoRead {
  utxos?: readonly Utxo[] | null;
  satPerVbyte?: number | string | null;
}

/** PRL UTXO 读取结果。 */
export interface PearlUtxoRead {
  utxos?: readonly Utxo[] | null;
  feePerKbPrl?: number | string | null;
}

/** NEAR 账户 Gas 读取结果（storageUsage/押金检查/余额，单位 byte & yocto）。 */
export interface NearAccountGasRead {
  storageUsage?: BigIntInput;
  checks?: readonly NearStorageCheck[] | null;
  balanceYocto?: BigIntInput;
}

/** 注入的链上只读端口（src/chains/gas/estimator.mjs 实例）。 */
export interface GasEstimatorPort {
  solanaPriorityFees(options: { timeoutMs: number }): Promise<readonly PrioritizationFeeEntry[] | null>;
  solanaAtaMissing(options: {
    owner?: string | null;
    mint?: string | null;
    isNewSolAta?: boolean | null;
    knownAtaMints?: unknown;
    splBalances?: unknown;
    timeoutMs: number;
  }): Promise<boolean | null>;
  evmGas(options: {
    chainKey: string;
    fromAddress: string | null;
    mode: GasKind;
    timeoutMs: number;
  }): Promise<EvmGasRead | null>;
  evmGasPrice(options: { chainKey: string; timeoutMs: number }): Promise<BigIntInput>;
  btcUtxoFee(options: {
    address: string;
    timeoutMs: number;
    feeTimeoutMs: number;
  }): Promise<BtcUtxoRead | null>;
  pearlUtxoFee(options: { address: string }): Promise<PearlUtxoRead | null>;
  nearAccountGas(options: {
    accountId: string;
    contractIds: readonly string[];
    cachedHoldings?: unknown;
    timeoutMs: number;
  }): Promise<NearAccountGasRead | null>;
}

/** 本地 Gas 估值结果（isLive=false 表示用的是兜底 buffer，不是链上实时读到）。 */
export interface GasEstimateResult {
  chain: string;
  kind: GasKind;
  gasReserve: number;
  exactFeeBaseUnits: string | null;
  liveBalanceBaseUnits: string | null;
  isLive: boolean;
  meta: Record<string, unknown>;
}

/** 目标链 DEX Gas 估值结果（多带 chainKey / isNewSolAta）。 */
export interface DestDexGasEstimateResult {
  chain: string;
  chainKey: string;
  kind: 'dest_dex';
  gasReserve: number;
  exactFeeBaseUnits: string | null;
  isLive: boolean;
  isNewSolAta: boolean;
  meta: Record<string, unknown>;
}

export interface GasEstimationServiceConfig {
  estimator?: GasEstimatorPort;
  fallbacks?: Record<string, number>;
  evmChains?: Record<string, boolean>;
  now?: () => number;
  cacheTtlMs?: number;
  opStackChains?: readonly string[];
  destDexFallbacks?: Record<string, number>;
}

export interface LiveNativeGasParams {
  account?: GasAccountView | null;
  chain?: string;
  kind?: string;
  fromToken?: TokenLike | null;
  toToken?: TokenLike | null;
  quoteData?: QuoteLike | null;
  isNewSolAta?: boolean | null;
}

export interface DestDexGasParams {
  chainKey?: string;
  account?: GasAccountView | null;
  isNewSolAta?: boolean;
}

/** Gas 估值服务对外面（旧层只调用这两个入口）。 */
export interface GasEstimationService {
  estimateLiveNativeGas(params?: LiveNativeGasParams): Promise<GasEstimateResult>;
  estimateDestDexGas(params?: DestDexGasParams): Promise<DestDexGasEstimateResult>;
}

/** bigint 最小单位 → 人性化 number。bigint 必然是整数，baseUnitsToNumber 只会返回 number。 */
function baseUnitsNumberOf(value: bigint, decimals: number): number {
  return baseUnitsToNumber(value, decimals) as number;
}

function normalizeBalanceBaseUnits(value: BigIntInput): string | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    const big = BigInt(value);
    return big < 0n ? null : big.toString();
  } catch (_) {
    return null;
  }
}

/**
 * Gas 估值服务：把纯计划函数与注入的 Chains 读取端口编排成旧层需要的两个入口。
 */
export function createGasEstimationService({
  estimator,
  fallbacks = {},
  evmChains = {},
  now = () => Date.now(),
  cacheTtlMs = GAS_CACHE_TTL_MS,
  opStackChains = OP_STACK_CHAINS,
  destDexFallbacks = DEST_DEX_EVM_FALLBACKS
}: GasEstimationServiceConfig = {}): GasEstimationService {
  if (!estimator) throw new Error('createGasEstimationService: estimator is required');
  // 端口在闭包里按 const 绑定，才能在 async 编排里保持非空收窄（运行期与直接内联完全一致）。
  const estimatorPort: GasEstimatorPort = estimator;
  const fallbackReserve = (chainKey: string): number => {
    const value = Number(Object.prototype.hasOwnProperty.call(fallbacks, chainKey) ? fallbacks[chainKey] : NaN);
    return Number.isFinite(value) ? value : 0;
  };
  const isEvmChain = (chainKey: string): boolean => Object.prototype.hasOwnProperty.call(evmChains, chainKey) && Boolean(evmChains[chainKey]);
  const isOpStack = (chainKey: string): boolean => (Array.isArray(opStackChains) ? opStackChains : []).includes(chainKey);
  const cache = new Map<string, GasCacheEntry<DestDexGasEstimateResult>>();
  const lastLive = new Map<string, number>();

  function trackSpike(chainKey: string, reserve: number): boolean {
    if (!Number.isFinite(Number(reserve)) || Number(reserve) <= 0) return false;
    const previous = lastLive.get(chainKey);
    const spike = detectGasSpike({ reserve: Number(reserve), reference: previous });
    if (!spike) lastLive.set(chainKey, Number(reserve));
    return spike;
  }

  function readCachedDest(cacheKey: string): DestDexGasEstimateResult | null {
    const entry = cache.get(cacheKey);
    if (!isCacheFresh(entry, now(), cacheTtlMs)) {
      if (entry) cache.delete(cacheKey);
      return null;
    }
    return entry.data;
  }

  function writeCachedDest(cacheKey: string, data: DestDexGasEstimateResult): void {
    if (!Number.isFinite(Number(cacheTtlMs)) || Number(cacheTtlMs) <= 0) return;
    cache.set(cacheKey, { ts: now(), data });
  }

  async function estimateLiveNativeGas({
    account = null,
    chain,
    kind = 'transfer',
    fromToken = null,
    toToken = null,
    quoteData = null,
    isNewSolAta = null
  }: LiveNativeGasParams = {}): Promise<GasEstimateResult> {
    const chainKey = String(chain || '').toLowerCase();
    const mode: GasKind = kind === 'dex_swap' ? 'dex_swap' : 'transfer';
    const fallback = fallbackReserve(chainKey);
    const makeFallback = (customReserve = fallback, extraMeta: Record<string, unknown> = {}): GasEstimateResult => ({
      chain: chainKey,
      kind: mode,
      gasReserve: customReserve,
      exactFeeBaseUnits: null,
      liveBalanceBaseUnits: null,
      isLive: false,
      meta: extraMeta
    });

    try {
      if (chainKey === 'sol') {
        if (mode === 'transfer') {
          return {
            chain: 'sol',
            kind: 'transfer',
            gasReserve: SOL_TRANSFER_FEE_RESERVE,
            exactFeeBaseUnits: SOL_TRANSFER_FEE_LAMPORTS.toString(),
            liveBalanceBaseUnits: null,
            isLive: true,
            meta: { feeLamports: SOL_TRANSFER_FEE_LAMPORTS.toString() }
          };
        }
        const mintAddr = toToken && toToken.contractAddress ? String(toToken.contractAddress).trim() : null;
        const [fees, needAta] = await Promise.all([
          estimatorPort.solanaPriorityFees({ timeoutMs: 3500 }),
          estimatorPort.solanaAtaMissing({
            owner: account && account.solAddress,
            mint: mintAddr,
            isNewSolAta,
            knownAtaMints: account && account.solAtaMints,
            splBalances: account && account.splBalances,
            timeoutMs: 3000
          })
        ]);
        const solFee = planSolanaDexFee({ fees, fallbackLamports: SOL_DEX_FALLBACK_LAMPORTS });
        const rentLamports = needAta ? SOL_ATA_RENT_LAMPORTS : 0n;
        const totalLamports = solFee.execLamports + rentLamports;
        return {
          chain: 'sol',
          kind: 'dex_swap',
          gasReserve: baseUnitsNumberOf(totalLamports, GAS_DECIMALS_SOL),
          exactFeeBaseUnits: totalLamports.toString(),
          liveBalanceBaseUnits: null,
          isLive: solFee.isLive,
          meta: {
            feeLamports: totalLamports.toString(),
            execLamports: solFee.execLamports.toString(),
            rentLamports: rentLamports.toString(),
            medianPriorityFee: solFee.medianPriorityFee,
            isNewSolAta: Boolean(needAta)
          }
        };
      }

      if (isEvmChain(chainKey)) {
        const fromAddr = account && account.evmAddress ? String(account.evmAddress) : null;
        const canQueryAddr = Boolean(fromAddr && /^0x[0-9a-fA-F]{40}$/.test(fromAddr));
        const read = await estimatorPort.evmGas({
          chainKey,
          fromAddress: canQueryAddr ? fromAddr : null,
          mode,
          timeoutMs: 3500
        });
        if (!read) return makeFallback();
        const l1PadWei = isOpStack(chainKey) ? OP_STACK_L1_PAD_WEI : 0n;
        const fee = mode === 'transfer'
          ? planEvmTransferFee({ gasPriceWei: read.gasPriceWei, estimateGas: read.estimateGas, l1PadWei })
          : planEvmDexFee({
            gasPriceWei: read.gasPriceWei,
            gasLimit: chainKey === 'arb' ? EVM_ARB_DEX_GAS_LIMIT : EVM_DEX_GAS_LIMIT,
            l1PadWei
          });
        if (!fee) return makeFallback();
        const gasReserve = baseUnitsNumberOf(fee.exactFeeWei, GAS_DECIMALS_EVM);
        if (!Number.isFinite(gasReserve) || gasReserve <= 0) return makeFallback();
        const liveBalanceBaseUnits = normalizeBalanceBaseUnits(read.balanceWei);
        const spike = trackSpike(`${chainKey}:${mode}`, gasReserve);
        const meta: Record<string, unknown> = {
          gasPriceWei: fee.gasPriceWei.toString(),
          gasLimit: fee.gasLimit.toString()
        };
        if (mode === 'transfer') meta.l1PadWei = l1PadWei.toString();
        if (spike) meta.spikeSuspected = true;
        return {
          chain: chainKey,
          kind: mode,
          gasReserve,
          exactFeeBaseUnits: fee.exactFeeWei.toString(),
          liveBalanceBaseUnits,
          isLive: true,
          meta
        };
      }

      if (chainKey === 'btc') {
        const btcAddr = account && account.btcAddress ? String(account.btcAddress).trim() : '';
        const read = btcAddr ? await estimatorPort.btcUtxoFee({ address: btcAddr, timeoutMs: 5000, feeTimeoutMs: 4500 }) : null;
        if (!read) return makeFallback();
        const spendable = selectSpendableUtxos(read.utxos);
        const totalValue = sumUtxoValue(spendable);
        const fee = planBtcFee({ satPerVbyte: read.satPerVbyte, utxoCount: spendable.length });
        if (!fee) return makeFallback();
        return {
          chain: 'btc',
          kind: mode,
          gasReserve: Number(fee.exactFeeSats) / 1e8,
          exactFeeBaseUnits: fee.exactFeeSats.toString(),
          liveBalanceBaseUnits: spendable.length > 0 ? totalValue.toString() : null,
          isLive: true,
          meta: { feeRateSatVb: fee.feeRateSatVb, utxoCount: spendable.length }
        };
      }

      if (chainKey === 'prl') {
        const prlAddr = account && account.prlAddress ? String(account.prlAddress).trim() : '';
        const read = prlAddr ? await estimatorPort.pearlUtxoFee({ address: prlAddr }) : null;
        if (!read) return makeFallback();
        const spendable = selectSpendableUtxos(read.utxos);
        const totalValue = sumUtxoValue(spendable);
        const fee = planPearlFee({ feePerKbPrl: read.feePerKbPrl, utxoCount: spendable.length });
        if (!fee) return makeFallback();
        return {
          chain: 'prl',
          kind: mode,
          gasReserve: Number(fee.exactFeeGrains) / 1e8,
          exactFeeBaseUnits: fee.exactFeeGrains.toString(),
          liveBalanceBaseUnits: spendable.length > 0 ? totalValue.toString() : null,
          isLive: true,
          meta: { feePerKbPrl: read.feePerKbPrl, utxoCount: spendable.length }
        };
      }

      if (chainKey === 'near') {
        const route = analyzeNearGasRoute({
          mode,
          fromToken,
          toToken,
          quoteData,
          isEvmChain: (bc) => isEvmChain(bc),
          hasEvmKey: Boolean(account && account.hasEvmKey),
          hasSolSeed: Boolean(account && account.hasSolSeed)
        });
        const nearAcct = account && account.nearAccountId ? String(account.nearAccountId).trim() : '';
        const nearFallback = Number((
          (route.needsNearHub ? 0.02 : (mode === 'dex_swap' || route.isSameChainNear ? NEAR_DEX_SWAP_GAS_RESERVE : NEAR_TRANSFER_DEFAULT_RESERVE)) +
          (route.needsMpcSign ? 0.01 : 0)
        ).toFixed(6));

        if (nearAcct) {
          const read = await estimatorPort.nearAccountGas({
            accountId: nearAcct,
            contractIds: route.contractsToCheck,
            cachedHoldings: account && account.nearNep141Balances,
            timeoutMs: 3500
          });
          if (read && read.storageUsage !== null && read.storageUsage !== undefined) {
            const plan = planNearGas({
              storageUsage: read.storageUsage,
              storageChecks: read.checks,
              mode,
              needsNearHub: route.needsNearHub,
              needsMpcSign: route.needsMpcSign,
              isSameChainNear: route.isSameChainNear,
              isDirect1Click: route.isDirect1Click
            });
            const gasReserve = baseUnitsNumberOf(plan.exactYocto, GAS_DECIMALS_NEAR);
            if (Number.isFinite(gasReserve) && gasReserve > 0) {
              const spike = trackSpike(`near:${mode}`, gasReserve);
              return {
                chain: 'near',
                kind: mode,
                gasReserve,
                exactFeeBaseUnits: plan.exactYocto.toString(),
                liveBalanceBaseUnits: read.balanceYocto ? String(read.balanceYocto) : null,
                isLive: true,
                meta: {
                  storageUsage: String(read.storageUsage),
                  storageLockNear: baseUnitsToNumber(plan.storageLockYocto, GAS_DECIMALS_NEAR),
                  missingStorageDepositNear: baseUnitsToNumber(plan.missingDepositsYocto, GAS_DECIMALS_NEAR),
                  execGasNear: baseUnitsToNumber(plan.execYocto, GAS_DECIMALS_NEAR),
                  mpcGasNear: baseUnitsToNumber(plan.mpcYocto, GAS_DECIMALS_NEAR),
                  needsNearHub: route.needsNearHub,
                  needsMpcSign: route.needsMpcSign,
                  checkedContracts: route.contractsToCheck,
                  ...(spike ? { spikeSuspected: true } : {})
                }
              };
            }
          }
        }
        return makeFallback(nearFallback, { needsNearHub: route.needsNearHub, needsMpcSign: route.needsMpcSign });
      }
    } catch (_) {
      return makeFallback();
    }

    return makeFallback();
  }

  async function estimateDestDexGas({ chainKey, account = null, isNewSolAta = false }: DestDexGasParams = {}): Promise<DestDexGasEstimateResult> {
    const ck = String(chainKey || '').trim().toLowerCase();
    if (!ck) {
      return { chain: '', chainKey: '', kind: 'dest_dex', gasReserve: 0, exactFeeBaseUnits: null, isLive: false, isNewSolAta: false, meta: {} };
    }
    const ataKey = isNewSolAta ? 1 : 0;
    const cacheKey = `dest:${ck}:${ataKey}`;
    const cached = readCachedDest(cacheKey);
    if (cached) return cached;

    let result: DestDexGasEstimateResult | null = null;
    try {
      if (ck === 'sol') {
        const needAta = Boolean(isNewSolAta);
        const rentLamports = needAta ? SOL_ATA_RENT_LAMPORTS : 0n;
        const fees = await estimatorPort.solanaPriorityFees({ timeoutMs: 3500 });
        const solFee = planSolanaDexFee({ fees, fallbackLamports: SOL_DEST_DEX_FALLBACK_LAMPORTS });
        const totalLamports = solFee.execLamports + rentLamports;
        result = {
          chain: 'sol',
          chainKey: 'sol',
          kind: 'dest_dex',
          gasReserve: baseUnitsNumberOf(totalLamports, GAS_DECIMALS_SOL),
          exactFeeBaseUnits: totalLamports.toString(),
          isLive: solFee.isLive,
          isNewSolAta: needAta,
          meta: {
            medianPriorityFee: solFee.medianPriorityFee,
            execLamports: solFee.execLamports.toString(),
            rentLamports: rentLamports.toString()
          }
        };
      } else if (isEvmChain(ck)) {
        const fallbackEvm = Number.isFinite(Number(destDexFallbacks[ck]))
          ? Number(destDexFallbacks[ck])
          : Number(fallbacks[ck] || 0.0005);
        const gasPriceWei = await estimatorPort.evmGasPrice({ chainKey: ck, timeoutMs: 3500 });
        const l1PadWei = isOpStack(ck) ? OP_STACK_L1_PAD_WEI : 0n;
        const fee = planDestDexEvmFee({
          gasPriceWei,
          gasLimit: ck === 'arb' ? EVM_ARB_DEX_GAS_LIMIT : EVM_DEX_GAS_LIMIT,
          l1PadWei
        });
        const gasReserve = fee ? baseUnitsNumberOf(fee.exactFeeWei, GAS_DECIMALS_EVM) : 0;
        result = fee && Number.isFinite(gasReserve) && gasReserve > 0
          ? {
            chain: ck,
            chainKey: ck,
            kind: 'dest_dex',
            gasReserve,
            exactFeeBaseUnits: fee.exactFeeWei.toString(),
            isLive: true,
            isNewSolAta: false,
            meta: {
              gasPriceWei: String(gasPriceWei),
              gasLimit: fee.gasLimit.toString(),
              l1PadWei: l1PadWei.toString()
            }
          }
          : { chain: ck, chainKey: ck, kind: 'dest_dex', gasReserve: fallbackEvm, exactFeeBaseUnits: null, isLive: false, isNewSolAta: false, meta: {} };
      } else {
        result = {
          chain: ck,
          chainKey: ck,
          kind: 'dest_dex',
          gasReserve: fallbackReserve(ck),
          exactFeeBaseUnits: null,
          isLive: false,
          isNewSolAta: false,
          meta: {}
        };
      }
    } catch (_) {
      const fallbackEvm = Number.isFinite(Number(destDexFallbacks[ck])) ? Number(destDexFallbacks[ck]) : fallbackReserve(ck);
      result = { chain: ck, chainKey: ck, kind: 'dest_dex', gasReserve: fallbackEvm, exactFeeBaseUnits: null, isLive: false, isNewSolAta: Boolean(isNewSolAta), meta: {} };
    }

    // try / catch 两条路径都赋了值，收窄成非空后走原有暴涨判定。
    let finalResult = result as DestDexGasEstimateResult;
    if (finalResult.isLive) {
      const spike = detectGasSpike({ reserve: finalResult.gasReserve, reference: lastLive.get(`dest:${ck}`) });
      if (spike) {
        finalResult = { ...finalResult, meta: { ...finalResult.meta, spikeSuspected: true } };
      } else {
        lastLive.set(`dest:${ck}`, finalResult.gasReserve);
        writeCachedDest(cacheKey, finalResult);
      }
    }
    return finalResult;
  }

  return { estimateLiveNativeGas, estimateDestDexGas };
}
