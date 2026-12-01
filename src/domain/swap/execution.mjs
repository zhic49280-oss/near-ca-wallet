// Domain 层 · Swap 执行计划与订单视图（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra。
// 外部能力（状态缓存、合约常量、i18n、base-unit 换算）一律通过 deps 注入，便于单测与后续替换。
import { fromBaseUnits } from '../amounts/base-units.mjs';

export const SWAP_EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
export const SWAP_DEST_GAS_TTL_MS = 15_000;
export const SOL_NATIVE_MINT = 'So11111111111111111111111111111111111111112';

const GAS_SYMBOL_BY_CHAIN = {
  sol: 'SOL', eth: 'ETH', base: 'ETH', arb: 'ETH', op: 'ETH', hood: 'ETH',
  bsc: 'BNB', pol: 'POL', avax: 'AVAX', hype: 'HYPE', arc: 'USDC',
  near: 'NEAR', prl: 'PRL', btc: 'BTC'
};
const EVM_MIN_GAS_DEFAULT = {
  eth: 0.0015, base: 0.0003, arb: 0.0003, op: 0.0003, hood: 0.0003,
  bsc: 0.0005, pol: 0.05, avax: 0.005, hype: 0.0005, arc: 0.02
};
const EVM_EXTRA_GAS_RESERVE = {
  eth: 0.005, base: 0.002, arb: 0.002, op: 0.002, hood: 0.002,
  bsc: 0.002, pol: 0.2, avax: 0.02, hype: 0.005, arc: 0.05
};

function emptyTargetGasInfo() {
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

function resolveBaseUnitsFn(deps) {
  return deps && typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null;
}

/**
 * 目标链 Gas / ATA 预留信息（跨链 DEST_DEX 或同链 SOL 新 ATA 才需要预留）。
 * deps: { evmChainKeys?, getDestDexLiveGas?: () => cacheEntry|null, now?: () => ms, destGasTtlMs? }
 */
export function getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode = 'auto', quoteData = null, deps = {}) {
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
        ? !wallet.solAtaMints[toToken.contractAddress]
        : !(wallet.splBalances && Object.prototype.hasOwnProperty.call(wallet.splBalances, toToken.contractAddress))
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
export function computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride = null, deps = {}) {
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
export function validateSwapNearGasRequirement({ wallet, fromToken, toToken, quoteData = null, amountIn = 0 } = {}, deps = {}) {
  if (!wallet || !fromToken || !toToken) {
    return { ok: true, requiredNear: 0, availNearForGas: 0, needsNearHub: false, needsMpcSign: false };
  }
  if (typeof deps.resolveNearPlan !== 'function') {
    throw new Error('validateSwapNearGasRequirement requires deps.resolveNearPlan');
  }
  const plan = deps.resolveNearPlan({ wallet, fromToken, toToken, quoteData, amountIn });
  if (plan.requiredNear > 0 && plan.availNearForGas + 1e-12 < plan.requiredNear) {
    const tr = typeof deps.t === 'function' ? deps.t : (zh) => zh;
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
export function resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode = 'auto', quoteData = null, deps = {}) {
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

/**
 * 链 Gas 符号（旧层 gasMap 的唯一实现）：未知链回退 ETH，与旧行为一致。
 */
export function resolveChainGasSymbol(chain) {
  return GAS_SYMBOL_BY_CHAIN[String(chain || '').toLowerCase()] || 'ETH';
}

/**
 * NEAR 路由需求判定（同链 NEAR / 直连 1Click / 需要 NEAR Hub / 需要 MPC 签名）。
 * deps: { evmChainKeys?, isPrlSwapToken?, isDirectOneClickQuote? }
 */
export function resolveSwapNearRouteNeeds({ wallet = null, fromToken = null, toToken = null, quoteData = null } = {}, deps = {}) {
  const isPrl = typeof deps.isPrlSwapToken === 'function' ? deps.isPrlSwapToken : () => false;
  const isDirect1ClickFn = typeof deps.isDirectOneClickQuote === 'function' ? deps.isDirectOneClickQuote : () => false;
  const evmChainKeys = Array.isArray(deps.evmChainKeys) ? deps.evmChainKeys : SWAP_EVM_CHAIN_KEYS;
  const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  const toBc = String((toToken && toToken.blockchain) || '').toLowerCase();
  const isSameChainNear = Boolean(fromToken && toToken && fromBc === 'near' && toBc === 'near');
  const compType = quoteData && quoteData.compositeType ? String(quoteData.compositeType) : '';
  const stages = quoteData && Array.isArray(quoteData.stages) ? quoteData.stages : [];
  const isConfidential = compType === 'NEARCOM_CONFIDENTIAL_SWAP';
  const isDirect1Click = Boolean(isDirect1ClickFn(quoteData));

  const needsNearHub = !isConfidential && !isSameChainNear && Boolean(
    quoteData && (
      (compType === 'SMART_HUB_ROUTE' && stages.some((s) => s && (s.type === 'NEAR_SWAP' || s.type === 'BRIDGE_OUT'))) ||
      ((isPrl(fromToken) !== isPrl(toToken)) && !isDirect1Click) ||
      ['PRL_TO_EXTERNAL', 'EXTERNAL_TO_PRL', 'PRL_TO_NEAR_DCL', 'PRL_TO_NEAR_REF', 'NEAR_TO_PRL_REF'].includes(compType)
    )
  );

  const isEvmChain = (bc) => (evmChainKeys || []).includes(bc);
  const originNeedsMpc = Boolean(wallet && (
    (fromBc === 'sol' && !wallet.solPrivateSeedHex) ||
    (isEvmChain(fromBc) && !wallet.evmPrivateKey)
  ));
  const destNeedsMpc = Boolean(wallet && (
    (compType === 'SMART_HUB_ROUTE' && stages.some((s) => s && s.type === 'DEST_DEX' && ((s.chain === 'sol' && !wallet.solPrivateSeedHex) || (s.chain !== 'sol' && !wallet.evmPrivateKey)))) ||
    (compType === 'CROSS_CHAIN_TO_SOL_DEX' && !wallet.solPrivateSeedHex) ||
    (['CROSS_CHAIN_TO_EVM_DEX', 'CROSS_CHAIN_TO_ARC_MAINNET', 'EVM_TO_ARC_MAINNET', 'ARC_MAINNET_TO_CROSS_CHAIN'].includes(compType) && !wallet.evmPrivateKey)
  ));
  const needsMpcSign = Boolean(originNeedsMpc || destNeedsMpc);
  const routeSig = `${isSameChainNear ? 1 : 0}:${needsNearHub ? 1 : 0}:${needsMpcSign ? 1 : 0}:${isDirect1Click ? 1 : 0}`;
  return { isSameChainNear, isDirect1Click, needsNearHub, needsMpcSign, routeSig };
}

/** 实时 Gas 缓存键：钱包 + 链 + 交易类型 + 目标币 + NEAR 路由签名。 */
export function buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken = null, toToken = null, quoteData = null, deps = {}) {
  const walletKey = wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none';
  const chainKey = String(chain || '').toLowerCase();
  const destKey = (chainKey === 'near' || (chainKey === 'sol' && kind === 'dex_swap')) && toToken
    ? String(toToken.assetId || toToken.contractAddress || toToken.symbol || '').toLowerCase()
    : '';
  const routeSig = chainKey === 'near'
    ? resolveSwapNearRouteNeeds({ wallet, fromToken, toToken, quoteData }, deps).routeSig
    : '';
  return `${walletKey}:${chainKey}:${kind}:${destKey}:${routeSig}`;
}

/**
 * NEAR Gas 需求计划（NEAR Hub 中转 / MPC / 同链 DEX）：实时 Gas 优先，其次基础预留 + MPC 叠加。
 * deps: { fromBaseUnits?, getFreshLiveGas?, isNativeSwapToken?, isSameChainContractSwap?, buildLiveGasCacheKey?, ...nearRouteNeeds deps }
 */
export function resolveSwapNearGasRequirementPlan({ wallet = null, fromToken = null, toToken = null, quoteData = null, amountIn = 0 } = {}, deps = {}) {
  const emptyPlan = {
    requiredNear: 0,
    exactFeeBaseUnits: null,
    availNearForGas: 0,
    needsNearHub: false,
    needsMpcSign: false,
    isSameChainNear: false,
    liveGas: null
  };
  if (!wallet || !fromToken || !toToken) return emptyPlan;
  const fromBc = String(fromToken.blockchain || '').toLowerCase();
  const { isSameChainNear, isDirect1Click, needsNearHub, needsMpcSign } = resolveSwapNearRouteNeeds(
    { wallet, fromToken, toToken, quoteData },
    deps
  );
  const isSameChainContractSwapFn = typeof deps.isSameChainContractSwap === 'function' ? deps.isSameChainContractSwap : () => false;
  const isNativeSwapTokenFn = typeof deps.isNativeSwapToken === 'function' ? deps.isNativeSwapToken : () => false;
  const fromBaseUnitsFn = typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null;
  const isSameChainNearDex = Boolean(isSameChainNear && !isDirect1Click && isSameChainContractSwapFn(fromToken, toToken));

  const rawNear = wallet.nativeBalances && wallet.nativeBalances.near !== undefined && wallet.nativeBalances.near !== null
    ? wallet.nativeBalances.near
    : wallet.nearBalance;
  let nearBal = Number.isFinite(Number(rawNear)) ? Number(rawNear) : 0;

  const kind = isSameChainContractSwapFn(fromToken, toToken) ? 'dex_swap' : 'transfer';
  let liveGas = null;
  if (fromBc === 'near') {
    const cacheKey = typeof deps.buildLiveGasCacheKey === 'function'
      ? deps.buildLiveGasCacheKey(wallet, 'near', kind, fromToken, toToken, quoteData)
      : buildSwapLiveGasCacheKey(wallet, 'near', kind, fromToken, toToken, quoteData, deps);
    liveGas = typeof deps.getFreshLiveGas === 'function' ? deps.getFreshLiveGas(cacheKey) : null;
    if (liveGas && liveGas.liveBalanceBaseUnits && fromBaseUnitsFn) {
      const liveNearNum = Number(fromBaseUnitsFn(liveGas.liveBalanceBaseUnits, 24));
      if (Number.isFinite(liveNearNum) && liveNearNum > 0 && liveNearNum <= nearBal + 1e-12) {
        nearBal = liveNearNum;
      }
    }
  }

  const isNativeNearInput = fromBc === 'near' && isNativeSwapTokenFn(fromToken);
  const availNearForGas = isNativeNearInput ? Math.max(0, nearBal - (Number(amountIn) || 0)) : nearBal;

  let requiredNear = 0;
  let exactFeeBaseUnits = null;
  if (needsNearHub || needsMpcSign || (isSameChainNearDex && fromBc === 'near')) {
    if (liveGas && Number.isFinite(Number(liveGas.gasReserve)) && Number(liveGas.gasReserve) > 0) {
      requiredNear = Number(liveGas.gasReserve);
      exactFeeBaseUnits = liveGas.exactFeeBaseUnits || null;
    } else {
      const baseFallback = needsNearHub ? 0.02 : (isSameChainNearDex ? 0.005 : 0);
      requiredNear = Number((baseFallback + (needsMpcSign ? 0.01 : 0)).toFixed(4));
    }
  }

  return {
    requiredNear,
    exactFeeBaseUnits,
    availNearForGas,
    needsNearHub,
    needsMpcSign,
    isSameChainNear,
    liveGas
  };
}

/**
 * 订单状态用户文案。deps 里的 t(zh,en) 由 UI 层注入，Domain 不存 i18n 文案。
 */
export function getSwapOrderStatusLabel(rawStatus, t) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  const statusMap = {
    PENDING_DEPOSIT: tr('等待源链充值', 'Awaiting Deposit'),
    PENDING_ARC_BRIDGE: tr('Arc 跨链桥接中', 'Bridging to Arc'),
    PENDING_BASE_BRIDGE: tr('Base 跨链桥接中', 'Bridging to Base'),
    PROCESSING: tr('跨链处理中', 'Processing'),
    SUCCESS: tr('已完成', 'Completed'),
    COMPLETED: tr('已完成', 'Completed'),
    FAILED: tr('失败', 'Failed'),
    REFUNDED: tr('已退款', 'Refunded')
  };
  const upper = String(rawStatus || 'PENDING').toUpperCase();
  return statusMap[upper] || rawStatus || 'PENDING';
}

/**
 * 兑换活动记录载荷（写进 wallet.activityHistory 的字段；id/时间戳仍由状态层生成）。
 * 符号与链做大小写归一，标题统一 `FROM ➔ TO`，分段成功再附 `(Stage N)`。
 * 只整形数据，不写存储、不渲染。
 */
export function buildSwapActivityRecord({
  fromSymbol = '',
  toSymbol = '',
  chain = '',
  amount = null,
  txHash = '',
  stageLabel = ''
} = {}) {
  const from = String(fromSymbol || '').trim();
  const to = String(toSymbol || '').trim();
  const label = String(stageLabel || '').trim();
  // 缺金额给 null（显示 `--`），绝不把缺失当成 0。
  const numeric = amount === null || amount === undefined || amount === '' ? Number.NaN : Number(amount);
  return {
    type: 'swap',
    symbol: from.toUpperCase(),
    toSymbol: to.toUpperCase(),
    chain: String(chain || '').toLowerCase(),
    amount: Number.isFinite(numeric) ? numeric : null,
    txHash: String(txHash || '').trim(),
    title: `${from} ➔ ${to}${label ? ` (${label})` : ''}`
  };
}

/* ==================== 中继 / PRL 源链后续段（121/122 共用口径） ==================== */

/** EVM 原生币哨兵地址（聚合器与桥对「原生币」的统一表示）。 */
export const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** 是否为合法 EVM 收款地址（0x + 40 位十六进制）。 */
export function isEvmRecipientAddress(value) {
  return EVM_ADDRESS_RE.test(String(value === undefined || value === null ? '' : value).trim());
}

/**
 * Arc 目标代币是否需要链内 DEX 换出（目标不是 Arc USDC、也不是原生哨兵）。
 * 已知答案：Arc USDC → false；原生哨兵 → false；空合约 → false；其他代币 → true。
 */
export function planArcDestSwap({ destContract = '', arcUsdcContract = '', nativeSentinel = EVM_NATIVE_SENTINEL } = {}) {
  const usdc = String(arcUsdcContract || '').trim().toLowerCase();
  const dest = String(destContract || '').trim().toLowerCase();
  const sentinel = String(nativeSentinel || '').trim().toLowerCase();
  const needsDexSwap = Boolean(dest) && dest !== usdc && dest !== sentinel;
  return { needsDexSwap, destContract: dest || usdc, arcUsdcContract: usdc };
}

/**
 * 中继/桥的收款地址：还要在本链做 DEX 后续段时必须收进自己的地址；
 * 只有「一步直达本人/第三方地址」时才允许用用户填的地址。
 * 已知答案：需要自持 → 自己地址；不需要自持但用户地址非法/为空 → 自己地址；否则用用户地址。
 */
export function resolveRelayRecipient({ recipient = '', selfAddress = '', needsSelfRecipient = false } = {}) {
  const candidate = String(recipient === undefined || recipient === null ? '' : recipient).trim();
  const self = String(selfAddress === undefined || selfAddress === null ? '' : selfAddress).trim();
  const validRecipient = isEvmRecipientAddress(candidate);
  if (!needsSelfRecipient && validRecipient) return { recipient: candidate, selfUsed: false, validRecipient };
  return { recipient: self, selfUsed: true, validRecipient };
}

/**
 * NEP-141 转入桥充值地址前的金额校验（PRL 段与 NEAR USDC 段共用）。
 * - amountRaw 缺失/为 0 → SWAP_DEPOSIT_AMOUNT_MISSING（不拿 0 当金额发出去）；
 * - availableHuman 已知且小于转账金额 → SWAP_DEPOSIT_BALANCE_SHORT（发网络前拦下）；
 * - availableHuman 未知（null）→ 放行，由链层做最终校验，不伪造余额。
 */
export function planNep141DepositAmount({ amountRaw = '', decimals = 8, availableHuman = null } = {}) {
  const raw = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) {
    return { ok: false, code: 'SWAP_DEPOSIT_AMOUNT_MISSING', amountRaw: '0', amountHuman: '0', availableHuman: null };
  }
  const amountHuman = fromBaseUnits(raw, dec);
  const available = availableHuman === null || availableHuman === undefined || availableHuman === ''
    ? null
    : Number(availableHuman);
  if (available !== null && Number.isFinite(available) && Number(amountHuman) > available + 1e-12) {
    return { ok: false, code: 'SWAP_DEPOSIT_BALANCE_SHORT', amountRaw: raw, amountHuman, availableHuman: available };
  }
  return { ok: true, code: null, amountRaw: raw, amountHuman, availableHuman: available };
}

/**
 * 是否还有待执行的后续跨链/换币交付（多段路由的第二步）。
 */
export function hasPendingSwapFollowUp(order) {
  if (!order || order.followUpExecuted) return false;
  return Boolean(
    order.followUpConfidentialSwap ||
    order.followUpRefSwap ||
    order.followUpDclSwap ||
    order.followUpBridgeOut ||
    order.followUpSolBridgeOut ||
    order.followUpSolDexSwap ||
    order.followUpEvmDexSwap ||
    order.followUpArcRelay ||
    order.followUpArcDexSwap ||
    order.followUpBaseOneClick
  );
}
