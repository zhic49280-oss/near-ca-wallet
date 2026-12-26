// Domain 层 · Swap 执行计划与订单视图（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra。
// 外部能力（状态缓存、合约常量、i18n、base-unit 换算）一律通过 deps 注入，便于单测与后续替换。
import { SWAP_EVM_CHAIN_KEYS, GAS_SYMBOL_BY_CHAIN } from './execution-relay.ts';
import type { RelayLiveGasLike, RelayQuoteLike, RelayTokenLike, RelayWalletLike } from './execution-relay.ts';
export * from './execution-relay.ts';

/** 双语翻译函数（UI 注入）。 */
type TrFn = (zh: string, en: string) => string;

/** 目标链 Gas/ATA 预留信息（getTargetChainGasReserveInfo 的真实输出）。 */
export interface TargetChainGasInfo {
  showSelector: boolean;
  chainKey: string;
  gasSymbol: string;
  isNewSolAta: boolean;
  currentGasBal: number;
  recommendedReserve: number;
  extraReserve: number;
  selectedReserve: number;
}

/** 报价里净值计算读取的字段。 */
export interface ExecutionQuoteLike extends RelayQuoteLike {
  amountOut?: string;
  amountOutFormatted?: string | number;
  intermediaryRaw?: string | null;
}

/** 目标链实时 Gas 缓存条目。 */
export interface DestDexGasCacheLike {
  key?: string;
  ts: number;
  data?: { isLive?: boolean; gasReserve?: string | number; [field: string]: unknown } | null;
  [field: string]: unknown;
}

/** NEAR 路由 Gas 计划（resolveNearPlan 的真实输出）。 */
export interface NearGasPlanLike {
  requiredNear: number;
  availNearForGas: number;
  needsNearHub: boolean;
  needsMpcSign: boolean;
  exactFeeBaseUnits?: string | null;
}

/** 单笔 Swap 的 Gas 缓冲计划。 */
export interface SwapGasPlan {
  kind: string;
  gasBuffer: number | null;
  exactFeeBaseUnits: string | null;
  liveGas: RelayLiveGasLike | null;
  gasReserveInfo: TargetChainGasInfo;
}

export const SWAP_DEST_GAS_TTL_MS = 15_000;
import { SOL_NATIVE_MINT } from '../../shared/assets.ts';
export { SOL_NATIVE_MINT };
const EVM_MIN_GAS_DEFAULT: Readonly<Record<string, number>> = {
  eth: 0.0015, base: 0.0003, arb: 0.0003, op: 0.0003, hood: 0.0003,
  bsc: 0.0005, pol: 0.05, avax: 0.005, hype: 0.0005, arc: 0.02
};
const EVM_EXTRA_GAS_RESERVE: Readonly<Record<string, number>> = {
  eth: 0.005, base: 0.002, arb: 0.002, op: 0.002, hood: 0.002,
  bsc: 0.002, pol: 0.2, avax: 0.02, hype: 0.005, arc: 0.05
};

function emptyTargetGasInfo(): TargetChainGasInfo {
  return {
    showSelector: false,
    chainKey: '',
    gasSymbol: '',
    isNewSolAta: false,
    currentGasBal: 0,
    recommendedReserve: 0,
    extraReserve: 0,
    selectedReserve: 0
  };
}

function resolveBaseUnitsFn(deps: { fromBaseUnits?: (raw: string | number, decimals?: number) => string }): ((raw: string | number, decimals?: number) => string) | null {
  return deps && typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null;
}

/**
 * 目标链 Gas / ATA 预留信息（跨链 DEST_DEX 或同链 SOL 新 ATA 才需要预留）。
 * deps: { evmChainKeys?, getDestDexLiveGas?: () => cacheEntry|null, now?: () => ms, destGasTtlMs? }
 */
export function getTargetChainGasReserveInfo(wallet: RelayWalletLike | null | undefined, fromToken: RelayTokenLike | null | undefined, toToken: RelayTokenLike | null | undefined, mode = 'auto', quoteData: ExecutionQuoteLike | null = null, deps: {
  evmChainKeys?: string[];
  getDestDexLiveGas?: () => DestDexGasCacheLike | null;
  now?: () => number;
  destGasTtlMs?: string | number;
  fromBaseUnits?: (raw: string | number, decimals?: number) => string;
} = {}): TargetChainGasInfo {
  const empty = emptyTargetGasInfo();
  if (!wallet || !fromToken || !toToken) return empty;

  const toChain = String(toToken.blockchain || '').toLowerCase();
  const fromChain = String(fromToken.blockchain || '').toLowerCase();
  const sameChain = fromChain === toChain;
  const toContractLower = String(toToken.contractAddress || '').toLowerCase();
  const isBuyingSolToken = toChain === 'sol' && Boolean(toToken.contractAddress) && toToken.contractAddress !== SOL_NATIVE_MINT;
  const isSolNative = toChain === 'sol' && (!toToken.contractAddress || toToken.contractAddress === SOL_NATIVE_MINT);
  const isEvmNative = toChain !== 'sol' && (
    !toContractLower ||
    toContractLower === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' ||
    toContractLower === '0x0000000000000000000000000000000000000000' ||
    toContractLower === 'native' ||
    (toChain === 'arc' && toContractLower === '0x3600000000000000000000000000000000000000')
  );
  if (isSolNative || isEvmNative) return empty;

  const hasTrackedSolAtas = Boolean(wallet.solAtaMints && typeof wallet.solAtaMints === 'object');
  const isNewSolAta = Boolean(
    isBuyingSolToken && (
      hasTrackedSolAtas
        ? !wallet.solAtaMints![toToken.contractAddress!]
        : !(wallet.splBalances && Object.prototype.hasOwnProperty.call(wallet.splBalances, toToken.contractAddress!))
    )
  );

  // 跨链目标 Gas 预留只在解析出的路由确实包含 DEST_DEX 阶段时成立
  if (!(sameChain && toChain === 'sol' && isNewSolAta)) {
    const hasDestDex = Boolean(
      (quoteData && Array.isArray(quoteData.stages) && quoteData.stages.some((s) => s && s.type === 'DEST_DEX')) ||
      (quoteData && quoteData.compositeType === 'CROSS_CHAIN_TO_SOL_DEX') ||
      (quoteData && quoteData.compositeType === 'CROSS_CHAIN_TO_EVM_DEX')
    );
    if (!hasDestDex) return empty;
  }

  const evmChainKeys = Array.isArray(deps.evmChainKeys) ? deps.evmChainKeys : SWAP_EVM_CHAIN_KEYS;
  const nb = wallet.nativeBalances || {};
  const currentGasBal = Number(nb[toChain] || 0);
  const gasSymbol = GAS_SYMBOL_BY_CHAIN[toChain] || toChain.toUpperCase();

  let minReq = 0;
  let extraReserve = 0;
  if (toChain === 'sol' && !isSolNative) {
    minReq = isNewSolAta ? 0.0035 : 0.001;
    extraReserve = 0.01;
  } else if (evmChainKeys.includes(toChain) && !sameChain) {
    minReq = EVM_MIN_GAS_DEFAULT[toChain] || 0.0005;
    extraReserve = EVM_EXTRA_GAS_RESERVE[toChain] || 0.002;
  } else {
    return empty;
  }

  const destCache = typeof deps.getDestDexLiveGas === 'function' ? deps.getDestDexLiveGas() : null;
  const destCacheKey = `${toChain}:${toChain === 'sol' ? (isNewSolAta ? 1 : 0) : 0}`;
  const now = typeof deps.now === 'function' ? Number(deps.now()) : Date.now();
  const ttlMs = Number.isFinite(Number(deps.destGasTtlMs)) ? Number(deps.destGasTtlMs) : SWAP_DEST_GAS_TTL_MS;
  if (destCache && destCache.key === destCacheKey && (now - destCache.ts) < ttlMs && destCache.data && destCache.data.isLive) {
    const liveVal = Number(destCache.data.gasReserve);
    if (Number.isFinite(liveVal) && liveVal > 0) {
      minReq = Number((Math.ceil(liveVal * 1e6) / 1e6).toFixed(6));
      if (extraReserve < minReq) extraReserve = minReq;
    }
  }

  // 跨链到非原生代币（通常两段 DEX）或同链 SOL -> 新 SPL 才显示选择器
  const isCrossToDexToken = !sameChain && (isBuyingSolToken || !isEvmNative);
  const showSelector = isCrossToDexToken || (sameChain && toChain === 'sol' && isNewSolAta);
  if (!showSelector) return empty;

  const missingGas = currentGasBal >= minReq ? 0 : minReq;
  const normalizedMode = mode === 'extra' ? 'extra' : 'auto';
  const selectedReserve = normalizedMode === 'extra' ? extraReserve : missingGas;

  return {
    showSelector: true,
    chainKey: toChain,
    gasSymbol,
    isNewSolAta,
    currentGasBal,
    recommendedReserve: missingGas,
    extraReserve,
    selectedReserve
  };
}

/**
 * 扣除目标链 Gas 预留后的净到账数量与比例（按 DEST_DEX 前一跳的桥接本金折算）。
 * deps: { fromBaseUnits?: (raw, decimals) => string|number }
 */
export function computeNetSwapOutput(quoteData: ExecutionQuoteLike | null, toToken: RelayTokenLike | null | undefined, gasReserveInfo: TargetChainGasInfo | null | undefined, grossOutNumOverride: string | number | null = null, deps: { fromBaseUnits?: (raw: string | number, decimals?: number) => string } = {}): { netOutNum: number; ratio: number } {
  const fromBaseUnits = resolveBaseUnitsFn(deps);
  const toDec = toToken && typeof toToken.decimals === 'number' ? toToken.decimals : 18;
  const overrideNum = grossOutNumOverride !== null && Number.isFinite(Number(grossOutNumOverride))
    ? Number(grossOutNumOverride)
    : null;
  let grossNum;
  if (overrideNum !== null) {
    grossNum = overrideNum;
  } else if (!quoteData) {
    grossNum = 0;
  } else {
    const fallbackRaw = fromBaseUnits ? fromBaseUnits(String(quoteData.amountOut || '0'), toDec) : 0;
    grossNum = Number((quoteData.amountOutFormatted || fallbackRaw) || 0);
  }
  if (!Number.isFinite(grossNum) || grossNum <= 0) return { netOutNum: 0, ratio: 1 };
  if (!quoteData || !gasReserveInfo || !gasReserveInfo.showSelector || !(gasReserveInfo.selectedReserve > 0)) {
    return { netOutNum: grossNum, ratio: 1 };
  }
  const stages = Array.isArray(quoteData.stages) ? quoteData.stages : [];
  const destIdx = stages.findIndex((s) => s && s.type === 'DEST_DEX');
  const stageIntermRaw = (destIdx > 0 && stages[destIdx - 1] && stages[destIdx - 1].expectedOut)
    ? stages[destIdx - 1].expectedOut
    : (quoteData.intermediaryRaw || null);
  if (stageIntermRaw && fromBaseUnits) {
    const nativeDecimals = gasReserveInfo.chainKey === 'sol' ? 9 : 18;
    const bridgeNativeHuman = Number(fromBaseUnits(String(stageIntermRaw), nativeDecimals));
    if (Number.isFinite(bridgeNativeHuman) && bridgeNativeHuman > 0) {
      if (gasReserveInfo.selectedReserve >= bridgeNativeHuman) {
        return { netOutNum: 0, ratio: 0 };
      }
      const ratio = (bridgeNativeHuman - gasReserveInfo.selectedReserve) / bridgeNativeHuman;
      return { netOutNum: grossNum * ratio, ratio };
    }
  }
  return { netOutNum: grossNum, ratio: 1 };
}

/**
 * NEAR Hub / MPC Gas 前置校验：余额不足直接抛出用户可读错误（文案由 deps.t 提供）。
 * deps: { resolveNearPlan: ({wallet,fromToken,toToken,quoteData,amountIn}) => plan, t: (zh,en)=>string }
 */
export function validateSwapNearGasRequirement({ wallet, fromToken, toToken, quoteData = null, amountIn = 0 }: { wallet?: RelayWalletLike | null; fromToken?: RelayTokenLike | null; toToken?: RelayTokenLike | null; quoteData?: ExecutionQuoteLike | null; amountIn?: string | number } = {}, deps: {
  resolveNearPlan?: (args: { wallet: RelayWalletLike | null | undefined; fromToken: RelayTokenLike | null | undefined; toToken: RelayTokenLike | null | undefined; quoteData: ExecutionQuoteLike | null; amountIn: string | number }) => NearGasPlanLike;
  t?: TrFn;
} = {}): { ok: boolean; requiredNear: number; availNearForGas: number; needsNearHub: boolean; needsMpcSign: boolean } {
  if (!wallet || !fromToken || !toToken) {
    return { ok: true, requiredNear: 0, availNearForGas: 0, needsNearHub: false, needsMpcSign: false };
  }
  if (typeof deps.resolveNearPlan !== 'function') {
    throw new Error('validateSwapNearGasRequirement requires deps.resolveNearPlan');
  }
  const plan = deps.resolveNearPlan({ wallet, fromToken, toToken, quoteData, amountIn });
  if (plan.requiredNear > 0 && plan.availNearForGas + 1e-12 < plan.requiredNear) {
    const tr = typeof deps.t === 'function' ? deps.t : (zh: string) => zh;
    throw new Error(
      tr(
        `NEAR 余额不足以支付中转/MPC Gas (需至少 ${plan.requiredNear} NEAR，当前可用: ${plan.availNearForGas.toFixed(4)} NEAR)`,
        `Insufficient NEAR for hub/MPC gas (Need >= ${plan.requiredNear} NEAR, available: ${plan.availNearForGas.toFixed(4)} NEAR)`
      )
    );
  }
  return {
    ok: true,
    requiredNear: plan.requiredNear,
    availNearForGas: plan.availNearForGas,
    needsNearHub: plan.needsNearHub,
    needsMpcSign: plan.needsMpcSign
  };
}

/**
 * 单笔 Swap 的 Gas 缓冲计划：实时 gas > 链默认值，NEAR 特殊叠加 Hub/MPC 需求。
 * deps: {
 *   isNativeSwapToken?, isSameChainContractSwap?, gasBuffers?,
 *   buildLiveGasCacheKey?, getFreshLiveGas?, resolveNearPlan?,
 *   以及 getTargetChainGasReserveInfo 所需的 evmChainKeys/getDestDexLiveGas/now/destGasTtlMs
 * }
 */
export function resolveEffectiveSwapGasPlan(wallet: RelayWalletLike | null | undefined, fromToken: RelayTokenLike | null | undefined, toToken: RelayTokenLike | null | undefined, gasReserveMode = 'auto', quoteData: ExecutionQuoteLike | null = null, deps: {
  isNativeSwapToken?: (token: RelayTokenLike | null | undefined) => boolean;
  isSameChainContractSwap?: (fromToken: RelayTokenLike | null | undefined, toToken: RelayTokenLike | null | undefined) => boolean;
  gasBuffers?: Record<string, number>;
  buildLiveGasCacheKey?: (wallet: RelayWalletLike | null | undefined, chain: string, kind: string, fromToken: RelayTokenLike | null | undefined, toToken: RelayTokenLike | null | undefined, quoteData: ExecutionQuoteLike | null) => string;
  getFreshLiveGas?: (cacheKey: string) => RelayLiveGasLike | null;
  resolveNearPlan?: (args: { wallet: RelayWalletLike | null | undefined; fromToken: RelayTokenLike | null | undefined; toToken: RelayTokenLike | null | undefined; quoteData: ExecutionQuoteLike | null }) => NearGasPlanLike;
  evmChainKeys?: string[];
  getDestDexLiveGas?: () => DestDexGasCacheLike | null;
  now?: () => number;
  destGasTtlMs?: string | number;
  fromBaseUnits?: (raw: string | number, decimals?: number) => string;
} = {}): SwapGasPlan {
  const chain = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  const isNative = typeof deps.isNativeSwapToken === 'function' ? Boolean(deps.isNativeSwapToken(fromToken)) : false;
  const kind = (typeof deps.isSameChainContractSwap === 'function' && deps.isSameChainContractSwap(fromToken, toToken))
    ? 'dex_swap'
    : 'transfer';
  const gasReserveInfo = getTargetChainGasReserveInfo(wallet, fromToken, toToken, gasReserveMode || 'auto', quoteData, deps);
  if (!isNative || !chain) {
    return { kind, gasBuffer: null, exactFeeBaseUnits: null, liveGas: null, gasReserveInfo };
  }

  const buffers = (deps.gasBuffers && typeof deps.gasBuffers === 'object') ? deps.gasBuffers : {};
  const cacheKey = typeof deps.buildLiveGasCacheKey === 'function'
    ? deps.buildLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData)
    : '';
  const liveGas = typeof deps.getFreshLiveGas === 'function' ? deps.getFreshLiveGas(cacheKey) : null;
  const nearPlan = () => (typeof deps.resolveNearPlan === 'function'
    ? deps.resolveNearPlan({ wallet, fromToken, toToken, quoteData })
    : { requiredNear: 0, exactFeeBaseUnits: null });

  let gasBuffer = null;
  let exactFeeBaseUnits = null;
  if (liveGas && Number.isFinite(Number(liveGas.gasReserve)) && Number(liveGas.gasReserve) >= 0) {
    gasBuffer = Number(liveGas.gasReserve);
    exactFeeBaseUnits = liveGas.exactFeeBaseUnits || null;
  } else if (chain === 'sol' && kind === 'transfer') {
    gasBuffer = 0.000005;
    exactFeeBaseUnits = '5000';
  } else if (chain === 'sol' && kind === 'dex_swap') {
    gasBuffer = 0.0015;
    exactFeeBaseUnits = '1500000';
  } else if (chain === 'near') {
    const plan = nearPlan();
    gasBuffer = plan.requiredNear > 0
      ? plan.requiredNear
      : Number((kind === 'dex_swap' ? 0.005 : buffers.near) || 0.005);
    exactFeeBaseUnits = plan.exactFeeBaseUnits || null;
  } else {
    gasBuffer = Number(buffers[chain] || 0);
  }

  if (chain === 'near') {
    const plan = nearPlan();
    if (plan.requiredNear > gasBuffer) {
      gasBuffer = plan.requiredNear;
      exactFeeBaseUnits = plan.exactFeeBaseUnits || null;
    }
  }

  if (chain === 'sol' && gasReserveInfo && gasReserveInfo.selectedReserve > 0) {
    if (gasReserveInfo.selectedReserve > gasBuffer) {
      gasBuffer = gasReserveInfo.selectedReserve;
      exactFeeBaseUnits = null;
    }
  }

  return { kind, gasBuffer, exactFeeBaseUnits, liveGas, gasReserveInfo };
}
