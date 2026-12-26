// Domain 层 · Gas / 手续费计划（纯计算 + 依赖注入编排，零网络、零 DOM、零 i18n）。
//
// 职责划分（对应卡 C2-RPCGAS）：
// - 本文件：优先级费分位、EVM 费用缓冲、NEAR 存储/执行 Gas 汇总、BTC/PRL UTXO 费用、NEAR 路由分析、
//   缓存新鲜度与暴涨判定，以及把这些纯函数 + 注入的 Chains 读取端口组合成估值服务的编排。
// - src/chains/gas/estimator.mjs：只做链上读取（gasPrice / prioritization fees / view_account /
//   storage_balance_of / UTXO / 费率），不决定业务策略。
// - 旧分片 135-live-gas-estimator：只做端口注入、钱包→只读视图投影与显式回退（桥接缺失时返回
//   isLive:false 的默认 buffer，绝不伪造「实时」数据）。
//
// 依赖规则：不得 import UI / Chains / Infra；链读取端口由调用方（旧分片）注入。
//
// 类型口径：最小单位一律 bigint（内部精确计算），人性化单位保持 number（返回给旧层展示/校验），
// 与迁移前运行期形状逐字一致；类型仅做编译期收窄。

export const GAS_DECIMALS_EVM = 18;
export const GAS_DECIMALS_SOL = 9;
export const GAS_DECIMALS_NEAR = 24;

// Solana
export const SOL_TRANSFER_FEE_LAMPORTS = 5000n;
export const SOL_ATA_RENT_LAMPORTS = 2039280n; // 165-byte SPL ATA rent-exempt min
export const SOL_SWAP_COMPUTE_UNITS = 300000n;
export const SOL_SWAP_FEE_MIN_LAMPORTS = 100000n;
export const SOL_SWAP_FEE_MAX_LAMPORTS = 3000000n;
export const SOL_DEX_FALLBACK_LAMPORTS = 1500000n;
export const SOL_DEST_DEX_FALLBACK_LAMPORTS = 1000000n;
export const SOL_PRIORITY_FEE_CUSHION_BPS = 12500; // +25%
export const SOL_TRANSFER_FEE_RESERVE = 0.000005;
import { NEAR_USDC_CONTRACT, WSOL_MINT } from '../../shared/assets.ts';
import { BTC_MIN_FEE_SATS, PEARL_MIN_FEE_GRAINS } from '../../shared/fees.ts';
export { BTC_MIN_FEE_SATS, NEAR_USDC_CONTRACT, PEARL_MIN_FEE_GRAINS, WSOL_MINT };

// EVM
export const EVM_TRANSFER_BUFFER_BPS = 11500;
export const EVM_DEX_BUFFER_BPS = 12500;
export const EVM_DEST_DEX_BUFFER_BPS = 11500;
export const EVM_DEFAULT_GAS_LIMIT = 21000n;
export const EVM_DEX_GAS_LIMIT = 280000n;
export const EVM_ARB_DEX_GAS_LIMIT = 600000n;

/** OP Stack 链的 L1 data fee 安全垫（0.000005 ETH）与链集合。 */
export const OP_STACK_CHAINS = Object.freeze(['base', 'op', 'hood']);
export const OP_STACK_L1_PAD_WEI = 5000000000000n;

/** Stage 2 目标链 DEX 的兜底预留（仅 RPC 不可用/异常时使用，isLive=false）。 */
export const DEST_DEX_EVM_FALLBACKS = Object.freeze({
  eth: 0.0015, base: 0.0003, arb: 0.0003, op: 0.0003, hood: 0.0003,
  bsc: 0.0005, pol: 0.05, avax: 0.005, hype: 0.0005, arc: 0.02
});

// NEAR
export const NEAR_STORAGE_BYTES_YOCTO = 10n ** 19n; // 1 byte storage = 1e19 yocto
export const NEAR_TRANSFER_DEFAULT_RESERVE = 0.002;
export const NEAR_DEX_SWAP_GAS_RESERVE = 0.005;
export const NEAR_EXEC_TRANSFER_YOCTO = 2n * 10n ** 20n;
export const NEAR_EXEC_DEX_SWAP_YOCTO = 5n * 10n ** 21n;
export const NEAR_EXEC_HUB_YOCTO = 10n ** 22n;
export const NEAR_MPC_EXTRA_YOCTO = 10n ** 22n;
export const NEAR_MIN_TRANSFER_YOCTO = 2n * 10n ** 21n;
// moved to shared; removed below

// UTXO 费用形状（1 output zero-change sweep）
export const UTXO_OVERHEAD_BYTES = 12;
export const UTXO_INPUT_BYTES = 58;
export const UTXO_OUTPUT_BYTES = 43;
// moved to shared; removed below
// moved to shared; removed below

export const GAS_CACHE_TTL_MS = 15000;
export const GAS_SPIKE_MULTIPLIER = 3;

/** 大整数口径入参（缺值用 null/undefined 表示，绝不把缺失当 0）。 */
export type BigIntInput = string | number | bigint | null | undefined;
/** 带默认值的大整数入参（不接受 null：null 会让 BigInt() 抛错，与旧实现一致）。 */
export type BigIntLike = string | number | bigint;
/** 小数位入参（token 元数据可能给字符串）。 */
export type DecimalsInput = number | string | null | undefined;

/** Solana prioritization fee 条目（RPC getRecentPrioritizationFees 形状）。 */
export interface PrioritizationFeeEntry {
  prioritizationFee?: number | string | null;
}

/** Solana DEX 执行费计划（isLive=false 时 execLamports 是兜底预留）。 */
export interface SolanaDexFeePlan {
  isLive: boolean;
  execLamports: bigint;
  medianPriorityFee: number | null;
}

/** EVM 费用计划（we i 精确值 + 锁定后的 gasPrice/gasLimit）。 */
export interface EvmFeeEstimate {
  exactFeeWei: bigint;
  gasPriceWei: bigint;
  gasLimit: bigint;
}

/** 目标链 DEX 费用计划（无锁定价格返回）。 */
export interface EvmDestDexFeeEstimate {
  exactFeeWei: bigint;
  gasLimit: bigint;
}

/** 可花费 UTXO（BTC/PRL 共用形状）。 */
export interface Utxo {
  txid?: string | null;
  vout?: number | string | null;
  value?: BigIntInput;
  coinbase?: boolean;
  confirmations?: number | string | null;
  status?: { coinbase?: boolean } | null;
}

export interface BtcFeePlan {
  exactFeeSats: bigint;
  vbytes: number;
  feeRateSatVb: number;
}

export interface PearlFeePlan {
  exactFeeGrains: bigint;
  vbytes: number;
}

/** 旧层 token 形状（blockchain/symbol/contractAddress），本层不读钱包/私钥。 */
export interface TokenLike {
  blockchain?: string | null;
  symbol?: string | null;
  contractAddress?: string | null;
}

/** 报价阶段（SMART_HUB_ROUTE 等复合路由用）。 */
export interface QuoteStageLike {
  type?: string | null;
  chain?: string | null;
}

/** 报价数据中本层判定的字段。 */
export interface QuoteLike {
  compositeType?: string | null;
  stages?: readonly QuoteStageLike[] | null;
  routeSource?: string | null;
  bestSource?: string | null;
}

/** NEAR Gas 路由分析结果。 */
export interface NearGasRoute {
  isSameChainNear: boolean;
  isDirect1Click: boolean;
  needsNearHub: boolean;
  needsMpcSign: boolean;
  contractsToCheck: string[];
}

/** 存储押金检查条目（view_account / storage_balance_of 投影）。 */
export interface NearStorageCheck {
  registered?: boolean;
  minYocto?: BigIntInput;
}

export interface NearGasPlan {
  exactYocto: bigint;
  storageLockYocto: bigint;
  missingDepositsYocto: bigint;
  execYocto: bigint;
  mpcYocto: bigint;
}

/** 缓存条目（ts 由调用方时钟写入，data 由估值服务自定）。 */
export interface GasCacheEntry<T = unknown> {
  ts: number | string;
  data: T;
}

export interface SolanaDexFeeParams {
  fees?: readonly PrioritizationFeeEntry[] | null;
  fallbackLamports?: BigIntLike;
  computeUnits?: BigIntLike;
  transferFeeLamports?: BigIntLike;
  cushionBps?: number;
  extraLamports?: BigIntLike;
  minLamports?: BigIntLike;
  maxLamports?: BigIntLike;
}

export interface EvmTransferFeeParams {
  gasPriceWei?: BigIntInput;
  estimateGas?: BigIntInput;
  baseGasLimit?: BigIntLike;
  bufferBps?: number;
  l1PadWei?: BigIntLike;
}

export interface EvmDexFeeParams {
  gasPriceWei?: BigIntInput;
  gasLimit?: BigIntLike;
  bufferBps?: number;
  l1PadWei?: BigIntLike;
}

export interface BtcFeeParams {
  satPerVbyte?: number | string | null;
  utxoCount?: number | string | null;
  overheadBytes?: number;
  inputBytes?: number;
  outputBytes?: number;
  minFeeSats?: BigIntLike;
}

export interface PearlFeeParams {
  feePerKbPrl?: number | string | null;
  utxoCount?: number | string | null;
  overheadBytes?: number;
  inputBytes?: number;
  outputBytes?: number;
  minFeeGrains?: BigIntLike;
}

export interface NearGasRouteParams {
  mode?: string;
  fromToken?: TokenLike | null;
  toToken?: TokenLike | null;
  quoteData?: QuoteLike | null;
  isEvmChain?: (chain: string) => boolean;
  hasEvmKey?: boolean;
  hasSolSeed?: boolean;
  usdcContract?: string;
}

export interface NearGasPlanParams {
  storageUsage?: BigIntInput;
  storageChecks?: readonly NearStorageCheck[] | null;
  mode?: string;
  needsNearHub?: boolean;
  needsMpcSign?: boolean;
  isSameChainNear?: boolean;
  isDirect1Click?: boolean;
}

export interface DetectGasSpikeParams {
  reserve?: number | string | null;
  reference?: number | string | null;
  multiplier?: number;
}

function toBigIntOrNull(value: BigIntInput): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    const big = BigInt(value);
    return big < 0n ? null : big;
  } catch (_) {
    return null;
  }
}

/** 基础单位整数 → 十进制 Number（与旧层 fromBaseUnits + Number 的结果逐位一致）。 */
export function baseUnitsToGasNumber(raw: BigIntInput, decimals: DecimalsInput = 0): number | null {
  const str = String(raw === undefined || raw === null ? '0' : raw).trim();
  if (!/^\d+$/.test(str)) return null;
  const dec = Math.max(0, Math.min(24, Math.floor(Number(decimals) || 0)));
  const value = BigInt(str);
  if (dec === 0) return Number(value);
  const scale = 10n ** BigInt(dec);
  const whole = value / scale;
  const frac = value % scale;
  if (frac === 0n) return Number(whole);
  const fracStr = frac.toString().padStart(dec, '0').replace(/0+$/, '');
  return Number(`${whole}.${fracStr}`);
}

/** 优先级费中位数（micro-lamports/CU）。空/非法输入返回 null，绝不返回 0 冒充真实数据。 */
export function medianPriorityFeeMicro(fees: readonly PrioritizationFeeEntry[] | null | undefined): number | null {
  const vals = (Array.isArray(fees) ? fees : [])
    .map((item) => (item && item.prioritizationFee !== undefined ? Number(item.prioritizationFee) : Number.NaN))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
  if (vals.length === 0) return null;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 === 1 ? vals[mid] : Math.round((vals[mid - 1] + vals[mid]) / 2);
}

/**
 * Solana DEX 执行费：中位数 × 1.25 缓冲 × 计算单元 + 基础签名费 + 余量，再夹在 [min,max]。
 * fees 为 null/空 → isLive:false + fallbackLamports（调用方据此标记非实时）。
 */
export function planSolanaDexFee({
  fees,
  fallbackLamports = SOL_DEX_FALLBACK_LAMPORTS,
  computeUnits = SOL_SWAP_COMPUTE_UNITS,
  transferFeeLamports = SOL_TRANSFER_FEE_LAMPORTS,
  cushionBps = SOL_PRIORITY_FEE_CUSHION_BPS,
  extraLamports = 50000n,
  minLamports = SOL_SWAP_FEE_MIN_LAMPORTS,
  maxLamports = SOL_SWAP_FEE_MAX_LAMPORTS
}: SolanaDexFeeParams = {}): SolanaDexFeePlan {
  const median = medianPriorityFeeMicro(fees);
  if (median === null) {
    return { isLive: false, execLamports: BigInt(fallbackLamports), medianPriorityFee: null };
  }
  const bufferedMicro = BigInt(Math.max(0, Math.round((median * Number(cushionBps)) / 10000)));
  const priorityLamports = (bufferedMicro * BigInt(computeUnits)) / 1000000n;
  let execLamports = BigInt(transferFeeLamports) + priorityLamports + BigInt(extraLamports);
  if (execLamports < BigInt(minLamports)) execLamports = BigInt(minLamports);
  if (execLamports > BigInt(maxLamports)) execLamports = BigInt(maxLamports);
  return { isLive: true, execLamports, medianPriorityFee: median };
}

/**
 * EVM 原生转账费：gasLimit 21000（有 estimateGas 且更大时 ×1.15），价格 ×1.15+1 wei，再加 L1 data 安全垫。
 * gasPriceWei 非法/为 0 → null（调用方回退默认 buffer，不写 0）。
 */
export function planEvmTransferFee({
  gasPriceWei,
  estimateGas = null,
  baseGasLimit = EVM_DEFAULT_GAS_LIMIT,
  bufferBps = EVM_TRANSFER_BUFFER_BPS,
  l1PadWei = 0n
}: EvmTransferFeeParams = {}): EvmFeeEstimate | null {
  const price = toBigIntOrNull(gasPriceWei);
  if (price === null || price <= 0n) return null;
  let gasLimit = BigInt(baseGasLimit);
  const est = toBigIntOrNull(estimateGas);
  if (est !== null && est > gasLimit) gasLimit = (est * BigInt(bufferBps)) / 10000n;
  const lockedPrice = (price * BigInt(bufferBps)) / 10000n + 1n;
  return {
    exactFeeWei: gasLimit * lockedPrice + BigInt(l1PadWei),
    gasPriceWei: lockedPrice,
    gasLimit
  };
}

/** EVM DEX 费（本链）：价格 ×1.25+1，gasLimit × bufferedPrice + L1 data 安全垫。 */
export function planEvmDexFee({
  gasPriceWei,
  gasLimit = EVM_DEX_GAS_LIMIT,
  bufferBps = EVM_DEX_BUFFER_BPS,
  l1PadWei = 0n
}: EvmDexFeeParams = {}): EvmFeeEstimate | null {
  const price = toBigIntOrNull(gasPriceWei);
  if (price === null || price <= 0n) return null;
  const bufferedPrice = (price * BigInt(bufferBps)) / 10000n + 1n;
  return {
    exactFeeWei: BigInt(gasLimit) * bufferedPrice + BigInt(l1PadWei),
    gasPriceWei: bufferedPrice,
    gasLimit: BigInt(gasLimit)
  };
}

/** Stage 2 目标链 DEX 费：floor(gasPrice × gasLimit × 115%) + L1 垫 + 1 wei（与旧实现逐位一致）。 */
export function planDestDexEvmFee({
  gasPriceWei,
  gasLimit = EVM_DEX_GAS_LIMIT,
  bufferBps = EVM_DEST_DEX_BUFFER_BPS,
  l1PadWei = 0n
}: EvmDexFeeParams = {}): EvmDestDexFeeEstimate | null {
  const price = toBigIntOrNull(gasPriceWei);
  if (price === null || price <= 0n) return null;
  const exactFeeWei = ((price * BigInt(gasLimit) * BigInt(bufferBps)) / 10000n) + BigInt(l1PadWei) + 1n;
  return { exactFeeWei, gasLimit: BigInt(gasLimit) };
}

/** 只保留可花费 UTXO（txid/vout 齐全、coinbase 达到确认数、金额 > 0）。 */
export function selectSpendableUtxos(
  utxos: readonly Utxo[] | null | undefined,
  { coinbaseMinConfirmations = 100 }: { coinbaseMinConfirmations?: number } = {}
): Utxo[] {
  return (Array.isArray(utxos) ? utxos : []).filter((u) => {
    if (!u || !u.txid || u.vout === undefined) return false;
    if (u.coinbase || (u.status && u.status.coinbase)) {
      const confs = Number(u.confirmations);
      if (!Number.isFinite(confs) || confs < coinbaseMinConfirmations) return false;
    }
    try {
      return BigInt(String(u.value || '0')) > 0n;
    } catch (_) {
      return false;
    }
  });
}

export function sumUtxoValue(utxos: readonly Utxo[] | null | undefined): bigint {
  let total = 0n;
  for (const u of Array.isArray(utxos) ? utxos : []) {
    try {
      total += BigInt(String(u.value || '0'));
    } catch (_) {
      /* 非法金额跳过，不参与求和 */
    }
  }
  return total;
}

/** BTC 费率（sat/vB）→ 精确手续费 sat；费率非法返回 null。 */
export function planBtcFee({
  satPerVbyte,
  utxoCount,
  overheadBytes = UTXO_OVERHEAD_BYTES,
  inputBytes = UTXO_INPUT_BYTES,
  outputBytes = UTXO_OUTPUT_BYTES,
  minFeeSats = BTC_MIN_FEE_SATS
}: BtcFeeParams = {}): BtcFeePlan | null {
  const rate = Number(satPerVbyte);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const satPerVbyteEffective = Math.max(1, rate);
  const count = Math.max(1, Math.floor(Number(utxoCount) || 0));
  const vbytes = overheadBytes + count * inputBytes + outputBytes;
  const exactFeeSats = BigInt(Math.max(Number(minFeeSats), Math.ceil(vbytes * satPerVbyteEffective)));
  return { exactFeeSats, vbytes, feeRateSatVb: satPerVbyteEffective };
}

/** Pearl 费率（PRL/kB）→ 精确手续费 grains；费率缺失/为 0 时按最小费兜底（与旧实现一致）。 */
export function planPearlFee({
  feePerKbPrl,
  utxoCount,
  overheadBytes = UTXO_OVERHEAD_BYTES,
  inputBytes = UTXO_INPUT_BYTES,
  outputBytes = UTXO_OUTPUT_BYTES,
  minFeeGrains = PEARL_MIN_FEE_GRAINS
}: PearlFeeParams = {}): PearlFeePlan | null {
  if (feePerKbPrl === null || feePerKbPrl === undefined || feePerKbPrl === '') return null;
  const perKb = Number(feePerKbPrl);
  if (!Number.isFinite(perKb)) return null;
  const count = Math.max(1, Math.floor(Number(utxoCount) || 0));
  const vbytes = overheadBytes + count * inputBytes + outputBytes;
  const raw = perKb > 0 ? Math.ceil((perKb * 1e8 * vbytes) / 1000) : 0;
  const exactFeeGrains = BigInt(Math.max(Number(minFeeGrains), raw));
  return { exactFeeGrains, vbytes };
}

/**
 * NEAR Gas 路由分析（纯判定）：是否需要 NEAR Hub 中转、是否需要 MPC 签名、要检查哪些合约的存储押金。
 * fromToken/toToken 为旧层 token 形状（blockchain/symbol/contractAddress），本函数不读钱包/私钥。
 */
export function analyzeNearGasRoute({
  mode = 'transfer',
  fromToken = null,
  toToken = null,
  quoteData = null,
  isEvmChain = () => false,
  hasEvmKey = false,
  hasSolSeed = false,
  usdcContract = NEAR_USDC_CONTRACT
}: NearGasRouteParams = {}): NearGasRoute {
  const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  const toBc = String((toToken && toToken.blockchain) || '').toLowerCase();
  const isSameChainNear = Boolean(fromToken && toToken && fromBc === 'near' && toBc === 'near');
  const compType = quoteData && quoteData.compositeType ? String(quoteData.compositeType) : '';
  const stages = quoteData && Array.isArray(quoteData.stages) ? quoteData.stages : [];
  const isConfidential = compType === 'NEARCOM_CONFIDENTIAL_SWAP';
  const isDirect1Click = Boolean(
    quoteData && !compType && (quoteData.routeSource === 'NEAR_INTENTS_1CLICK' || quoteData.bestSource === '1Click Solver')
  );

  const fromSym = String((fromToken && fromToken.symbol) || '').toUpperCase();
  const toSym = String((toToken && toToken.symbol) || '').toUpperCase();
  const needsNearHub = !isConfidential && !isSameChainNear && Boolean(
    quoteData && (
      (compType === 'SMART_HUB_ROUTE' && stages.some((s) => s && (s.type === 'NEAR_SWAP' || s.type === 'BRIDGE_OUT'))) ||
      (((fromSym === 'PRL') !== (toSym === 'PRL')) && !isDirect1Click) ||
      ['PRL_TO_EXTERNAL', 'EXTERNAL_TO_PRL'].includes(compType)
    )
  );

  const originNeedsMpc = Boolean(
    (fromBc === 'sol' && !hasSolSeed) ||
    (isEvmChain(fromBc) && !hasEvmKey)
  );
  const destNeedsMpc = Boolean(
    (compType === 'SMART_HUB_ROUTE' && stages.some((s) => s && s.type === 'DEST_DEX' && ((s.chain === 'sol' && !hasSolSeed) || (s.chain !== 'sol' && !hasEvmKey)))) ||
    (compType === 'CROSS_CHAIN_TO_SOL_DEX' && !hasSolSeed) ||
    (['CROSS_CHAIN_TO_EVM_DEX', 'CROSS_CHAIN_TO_ARC_MAINNET', 'EVM_TO_ARC_MAINNET', 'ARC_MAINNET_TO_CROSS_CHAIN'].includes(compType) && !hasEvmKey)
  );
  const needsMpcSign = Boolean(originNeedsMpc || destNeedsMpc);

  const contractsToCheck: string[] = [];
  const seen = new Set<string>();
  const addContract = (cid: string | null | undefined) => {
    const c = String(cid || '').trim();
    if (!c || c.toLowerCase() === 'near' || seen.has(c)) return;
    seen.add(c);
    contractsToCheck.push(c);
  };
  const isDexOnNear = mode === 'dex_swap' || isSameChainNear || needsNearHub;
  const isNativeNearInput = !fromToken || (fromBc === 'near' && (!fromToken.contractAddress || fromToken.contractAddress === 'wrap.near' || fromSym === 'NEAR'));
  if (isDexOnNear && !isDirect1Click && isNativeNearInput) addContract('wrap.near');
  if (toToken && toBc === 'near' && toToken.contractAddress && toToken.contractAddress !== 'near') {
    addContract(toToken.contractAddress);
  }
  if (compType === 'PRL_TO_NEAR_DCL') addContract(usdcContract);

  return { isSameChainNear, isDirect1Click, needsNearHub, needsMpcSign, contractsToCheck };
}

/**
 * NEAR Gas 组成：存储占用锁定 + 缺失存储押金 + 执行 Gas + MPC 额外 Gas，向上取整到 0.001 NEAR。
 */
export function planNearGas({
  storageUsage = null,
  storageChecks = [],
  mode = 'transfer',
  needsNearHub = false,
  needsMpcSign = false,
  isSameChainNear = false,
  isDirect1Click = false
}: NearGasPlanParams = {}): NearGasPlan {
  let storageBytes = 0n;
  try {
    storageBytes = BigInt(String(storageUsage === null || storageUsage === undefined ? '0' : storageUsage));
  } catch (_) {
    storageBytes = 0n;
  }
  const storageLockYocto = storageBytes * NEAR_STORAGE_BYTES_YOCTO;
  let missingDepositsYocto = 0n;
  for (const chk of Array.isArray(storageChecks) ? storageChecks : []) {
    if (chk && !chk.registered) {
      const min = toBigIntOrNull(chk.minYocto);
      if (min !== null) missingDepositsYocto += min;
    }
  }
  const execYocto = needsNearHub
    ? NEAR_EXEC_HUB_YOCTO
    : ((mode === 'dex_swap' || (isSameChainNear && !isDirect1Click)) ? NEAR_EXEC_DEX_SWAP_YOCTO : NEAR_EXEC_TRANSFER_YOCTO);
  const mpcYocto = needsMpcSign ? NEAR_MPC_EXTRA_YOCTO : 0n;
  let rawTotalYocto = storageLockYocto + missingDepositsYocto + execYocto + mpcYocto;
  if (mode === 'transfer' && !needsNearHub && !needsMpcSign && !isSameChainNear && rawTotalYocto < NEAR_MIN_TRANSFER_YOCTO) {
    rawTotalYocto = NEAR_MIN_TRANSFER_YOCTO;
  }
  const unitYocto = 10n ** 18n;
  const exactYocto = ((rawTotalYocto + unitYocto - 1n) / unitYocto) * unitYocto;
  return { exactYocto, storageLockYocto, missingDepositsYocto, execYocto, mpcYocto };
}

/** 缓存条目是否新鲜（ts 有效、未超时、未使用未来时间戳）。ttlMs<=0 视为不新鲜。 */
export function isCacheFresh<T>(
  entry: GasCacheEntry<T> | null | undefined,
  nowMs: number,
  ttlMs: number
): entry is GasCacheEntry<T> {
  if (!entry || !Number.isFinite(Number(entry.ts))) return false;
  const ttl = Number(ttlMs);
  if (!Number.isFinite(ttl) || ttl <= 0) return false;
  const delta = Number(nowMs) - Number(entry.ts);
  return delta >= 0 && delta < ttl;
}

/** 暴涨判定：实时值 ≥ 参考值 × multiplier（参考值/实时值非法时恒 false）。 */
export function detectGasSpike({ reserve, reference, multiplier = GAS_SPIKE_MULTIPLIER }: DetectGasSpikeParams = {}): boolean {
  const current = Number(reserve);
  const ref = Number(reference);
  const factor = Number(multiplier);
  if (!Number.isFinite(current) || current <= 0) return false;
  if (!Number.isFinite(ref) || ref <= 0) return false;
  if (!Number.isFinite(factor) || factor <= 0) return false;
  return current >= ref * factor;
}

/** 兼容别名：baseUnitsToNumber（语义名 baseUnitsToGasNumber）。 */
export { baseUnitsToGasNumber as baseUnitsToNumber };
