// Domain 层 · 跨链中继执行计划（relay-exec）：旧分片 080 的跨链组合路由「选哪条分支、比哪个候选、
// 费用怎么拆、组合报价怎么拼」全部收在这里。纯函数：金额一律 BigInt，缺失即 null/不参与比较；
// 不做国际化、不发请求、不碰私钥；显示格式化由调用方注入 formatAmount。
// 与 relay.mjs 的分工：relay.mjs 管状态机/对账/发布决策，本文件管单次报价的分支与结果拼装。

/** 正数金额（仅接受无符号整数字符串/BigInt）；0、负数、小数、空值一律 null，不当作成交。 */
function positiveBig(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = typeof value === 'bigint' ? value.toString() : String(value);
  if (!/^\d+$/.test(text)) return null;
  try {
    const big = BigInt(text);
    return big > 0n ? big : null;
  } catch (_) {
    return null;
  }
}

function positiveBigOf(value) {
  return positiveBig(value);
}

/** 组合路由「少一跳」偏好：输出差在 0.3%（30bps）内时取阶段更少的那条。 */
export const RELAY_PREFER_SIMPLE_TOLERANCE_BPS = 30;

/** 跨链组合路由分支（判定顺序即旧 080 的 if 顺序）。 */
export const RELAY_EXEC_BRANCH = Object.freeze({
  PRL_PAIR: 'PRL_PAIR',
  TO_ARC: 'TO_ARC',
  FROM_ARC: 'FROM_ARC',
  TO_SOL: 'TO_SOL',
  FROM_SOL: 'FROM_SOL',
  DIRECT_OR_EVM: 'DIRECT_OR_EVM'
});

/** 旧层在组合路由里使用的默认平台服务费（bps）。 */
export const RELAY_DEFAULT_SERVICE_FEE_BPS = 25;

const EVM_CHAIN_KEYS = Object.freeze(['eth', 'base', 'arb', 'bsc', 'hood']);
const ONE_CLICK_DIRECT_RE = /^(nep141:|1cs_v1:)/i;

/**
 * 跨链组合路由分支判定（纯函数，不涉及网络/合约能力）。
 * 返回 null 表示代币参数不完整；调用方对 TO_SOL/FROM_SOL 仍需自检 DEX 端口是否存在。
 *
 * deps: { solNativeMint, evmNativeSentinel, evmChainKeys, oneClickDirectPrefix }
 */
export function classifyLegacyRelayRoute({
  fromToken = null,
  toToken = null,
  resolvedOriginAsset = '',
  resolvedDestAsset = '',
  originIsPrl = false,
  destIsPrl = false,
  solNativeMint = '',
  evmNativeSentinel = '',
  evmChainKeys = EVM_CHAIN_KEYS,
  oneClickDirectPrefix = ONE_CLICK_DIRECT_RE
} = {}) {
  if (!fromToken || !toToken) return null;
  const fromChain = String(fromToken.blockchain || '').toLowerCase();
  const toChain = String(toToken.blockchain || '').toLowerCase();
  const originAsset = String(resolvedOriginAsset || '');
  const destAsset = String(resolvedDestAsset || '');
  const originDirect = oneClickDirectPrefix.test(originAsset);
  const destDirect = oneClickDirectPrefix.test(destAsset);
  const targetOneClickDirect = ONE_CLICK_DIRECT_RE.test(destAsset);
  const evmSet = new Set((evmChainKeys || []).map((c) => String(c || '').toLowerCase()));
  const solMint = String(solNativeMint || '');
  const sentinel = String(evmNativeSentinel || '').toLowerCase();

  const targetSolDex = toChain === 'sol'
    && Boolean(toToken.contractAddress)
    && toToken.contractAddress !== solMint
    && !targetOneClickDirect;
  const originSolDex = fromChain === 'sol'
    && Boolean(fromToken.contractAddress)
    && fromToken.contractAddress !== solMint
    && !originDirect;
  const targetEvmToken = evmSet.has(toChain)
    && Boolean(toToken.contractAddress)
    && String(toToken.contractAddress).toLowerCase() !== sentinel;
  const targetEvmDex = targetEvmToken && !targetOneClickDirect;
  const prlPair = originIsPrl !== destIsPrl
    && !targetSolDex
    && !targetEvmDex
    && toChain !== 'arc'
    && fromChain !== 'arc';

  let branch = RELAY_EXEC_BRANCH.DIRECT_OR_EVM;
  if (prlPair) branch = RELAY_EXEC_BRANCH.PRL_PAIR;
  else if (toChain === 'arc' && fromChain !== 'arc') branch = RELAY_EXEC_BRANCH.TO_ARC;
  else if (fromChain === 'arc' && toChain !== 'arc') branch = RELAY_EXEC_BRANCH.FROM_ARC;
  else if (toChain === 'sol') branch = RELAY_EXEC_BRANCH.TO_SOL;
  else if (originSolDex) branch = RELAY_EXEC_BRANCH.FROM_SOL;

  return {
    branch,
    fromChain,
    toChain,
    originDirect,
    destDirect,
    targetOneClickDirect,
    targetSolDex,
    originSolDex,
    targetEvmToken,
    targetEvmDex,
    prlPair
  };
}

/**
 * 桥/路由候选比较：只承认 `ok && 正数 amountOut`，取输出最高者；同额保留先出现者。
 * 返回 { quote, amountOut, comparedCount }，全无有效候选时 quote=null（不伪造 0 成交）。
 */
export function pickBestBridgeQuote(candidates = [], { getAmountOut = null } = {}) {
  const read = typeof getAmountOut === 'function' ? getAmountOut : (candidate) => candidate && candidate.amountOut;
  const valid = [];
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (!candidate || candidate.ok === false) continue;
    const out = positiveBig(read(candidate));
    if (out === null) continue;
    valid.push({ quote: candidate, out });
  }
  if (valid.length === 0) return { quote: null, amountOut: null, comparedCount: 0 };
  let best = valid[0];
  for (let i = 1; i < valid.length; i += 1) {
    if (valid[i].out > best.out) best = valid[i];
  }
  return { quote: best.quote, amountOut: best.out.toString(), comparedCount: valid.length };
}

/**
 * 少阶段优先的报价比较（primary = 阶段更少/更直接，alternative = 组合路由）：
 * alternative 在 toleranceBps 内不高出 primary 时取 primary；否则取输出更高的 alternative。
 * 默认 30bps（0.3%），与 relay.mjs / smart-hub.mjs 的「少一跳」口径一致。
 */
export function pickPreferredCompositeQuote({
  primary = null,
  alternative = null,
  toleranceBps = RELAY_PREFER_SIMPLE_TOLERANCE_BPS,
  getAmountOut = null
} = {}) {
  const read = typeof getAmountOut === 'function' ? getAmountOut : (quote) => quote && quote.amountOut;
  const primaryOut = positiveBig(read(primary));
  const alternativeOut = positiveBig(read(alternative));
  if (primaryOut === null && alternativeOut === null) {
    return { choice: null, quote: null, reason: 'no_positive_quote', primaryOut: null, alternativeOut: null };
  }
  if (primaryOut === null) {
    return { choice: 'alternative', quote: alternative, reason: 'primary_invalid', primaryOut: null, alternativeOut: alternativeOut.toString() };
  }
  if (alternativeOut === null) {
    return { choice: 'primary', quote: primary, reason: 'alternative_invalid', primaryOut: primaryOut.toString(), alternativeOut: null };
  }
  const tolerance = BigInt(Math.max(0, Math.round(Number(toleranceBps) || 0)));
  if (alternativeOut * 10000n <= primaryOut * (10000n + tolerance)) {
    return { choice: 'primary', quote: primary, reason: 'within_tolerance', primaryOut: primaryOut.toString(), alternativeOut: alternativeOut.toString() };
  }
  return { choice: 'alternative', quote: alternative, reason: 'alternative_better', primaryOut: primaryOut.toString(), alternativeOut: alternativeOut.toString() };
}

/**
 * 组合路由费用拆分：桥已经在入口收过费就不再在出口重复收；否则出口收 appFee。
 * 已知答案：bridge=0/app=25 → {0,25,25}；bridge=90 → {90,0,90}；bridge=120 → {120,0,120}。
 */
export function splitCompositeFeeBps({ bridgeFeeBps = 0, appFeeBps = RELAY_DEFAULT_SERVICE_FEE_BPS } = {}) {
  const bridge = Number(bridgeFeeBps) > 0 ? Number(bridgeFeeBps) : 0;
  const app = Number(appFeeBps) >= 0 ? Number(appFeeBps) : RELAY_DEFAULT_SERVICE_FEE_BPS;
  if (bridge > 0) return { bridgeFeeBps: bridge, exitFeeBps: 0, totalFeeBps: bridge };
  return { bridgeFeeBps: 0, exitFeeBps: app, totalFeeBps: app };
}

/** 读阶段报价的 serviceFeeBps；缺省时用 fallback（nullAsMissing 兼容 `?? 25` 的旧语义）。 */
export function resolveServiceFeeBps(quote, fallbackBps = RELAY_DEFAULT_SERVICE_FEE_BPS, { nullAsMissing = false } = {}) {
  const value = quote ? quote.serviceFeeBps : undefined;
  if (value === undefined) return fallbackBps;
  if (nullAsMissing && value === null) return fallbackBps;
  return value;
}

function formatOrNull(formatAmount, raw, decimals) {
  return typeof formatAmount === 'function' ? formatAmount(String(raw), decimals) : null;
}

/**
 * 任意链 → Arc 主网（Base USDC 中继 + 可选 Arc 链内 DEX）的组合报价拼装。
 * 金额守恒：intermediaryRaw = 桥入金额；amountOut = 末段（DEX 优先）输出。
 */
export function buildRelayToArcQuote({
  fromChain = '',
  stage1 = null,
  bridge = null,
  dexQuote = null,
  toDecimals = 18,
  directOrigin = false,
  baseUsdcAssetId = '',
  arcUsdcContract = '',
  formatAmount = null
} = {}) {
  if (!bridge) return null;
  const finalAmountOut = dexQuote ? dexQuote.amountOut : bridge.amountOut;
  if (positiveBig(finalAmountOut) === null) return null;
  const chainLabel = String(fromChain || '').toUpperCase();
  const stages = [];
  if (stage1) stages.push(`1Click (${chainLabel}➔Base)`);
  stages.push(`${bridge.provider} (${stage1 ? 'Base' : chainLabel}➔Arc)`);
  if (dexQuote) stages.push(dexQuote.bestSource || dexQuote.label || 'KyberSwap (Arc)');
  const routeLabel = stages.join(' + ');
  return {
    ok: true,
    compositeType: directOrigin ? 'EVM_TO_ARC_MAINNET' : 'CROSS_CHAIN_TO_ARC_MAINNET',
    relayMode: 'CROSS_CHAIN_TO_ARC_MAINNET',
    stage1Quote: stage1,
    bridgeQuote: bridge,
    dexQuote,
    baseBridgeAssetId: stage1 ? baseUsdcAssetId : null,
    baseBridgeRaw: stage1 ? stage1.amountOut : null,
    intermediaryAssetId: arcUsdcContract,
    intermediaryRaw: bridge.amountOut,
    depositAddress: null,
    memo: null,
    serviceFeeBps: stage1 ? resolveServiceFeeBps(stage1, RELAY_DEFAULT_SERVICE_FEE_BPS, { nullAsMissing: true }) : 0,
    amountOut: String(finalAmountOut),
    amountOutFormatted: formatOrNull(formatAmount, finalAmountOut, toDecimals),
    amountInUsd: (stage1 && stage1.amountInUsd) || bridge.amountInUsd || null,
    amountOutUsd: (dexQuote && dexQuote.amountOutUsd) || bridge.amountOutUsd || null,
    comparedPools: Math.max(
      Number(bridge.comparedBridgeCount || 1),
      Number((dexQuote && dexQuote.comparedPools) || 1)
    ),
    bestSource: routeLabel,
    routeLabel,
    error: null
  };
}

/**
 * Arc 主网 → 任意链：Arc DEX 换 USDC → Relay/LI.FI 桥到 Base USDC →（可选）1Click 到目标链。
 * destIsBaseUsdc 为 true 时止步于 Base USDC（不再有 stage3）。
 */
export function buildRelayFromArcQuote({
  stage1Dex = null,
  bridge = null,
  stage3 = null,
  destIsBaseUsdc = false,
  arcUsdcRaw = '0',
  toDecimals = 18,
  comparedBridgeCount = 1,
  formatAmount = null
} = {}) {
  if (!bridge) return null;
  const prefix = stage1Dex ? `${stage1Dex.bestSource || 'KyberSwap'} + ` : '';
  if (destIsBaseUsdc) {
    if (positiveBig(bridge.amountOut) === null) return null;
    return {
      ok: true,
      compositeType: 'ARC_MAINNET_TO_CROSS_CHAIN',
      stage1DexQuote: stage1Dex,
      bridgeQuote: bridge,
      stage3Quote: null,
      intermediaryRaw: arcUsdcRaw,
      baseOutRaw: bridge.amountOut,
      serviceFeeBps: 0,
      amountOut: bridge.amountOut,
      amountOutFormatted: formatOrNull(formatAmount, bridge.amountOut, 6),
      amountInUsd: bridge.amountInUsd || null,
      amountOutUsd: bridge.amountOutUsd || null,
      comparedPools: Number(comparedBridgeCount) || 1,
      routeLabel: `${prefix}${bridge.provider} (Arc➔Base)`,
      error: null
    };
  }
  if (!stage3 || positiveBig(stage3.amountOut) === null) return null;
  const feeBps = stage3.serviceFeeBps !== undefined
    ? stage3.serviceFeeBps
    : (stage3.depositAddress ? RELAY_DEFAULT_SERVICE_FEE_BPS : 0);
  return {
    ...stage3,
    ok: true,
    compositeType: 'ARC_MAINNET_TO_CROSS_CHAIN',
    stage1DexQuote: stage1Dex,
    bridgeQuote: bridge,
    stage3Quote: stage3,
    serviceFeeBps: feeBps,
    intermediaryRaw: arcUsdcRaw,
    baseOutRaw: bridge.amountOut,
    amountOutFormatted: stage3.amountOutFormatted || formatOrNull(formatAmount, stage3.amountOut, toDecimals),
    amountInUsd: bridge.amountInUsd || stage3.amountInUsd || null,
    comparedPools: Number(comparedBridgeCount) || 1,
    routeLabel: `${prefix}${bridge.provider} (Arc➔Base) + 1Click`
  };
}

/** 跨链 → Solana DEX（1Click 桥入 SOL + Jupiter 换目标代币）的组合报价。 */
export function buildRelayToSolQuote({
  stage1 = null,
  stage2 = null,
  solAssetId = '',
  toDecimals = 6,
  formatAmount = null
} = {}) {
  if (!stage1 || !stage2 || positiveBig(stage2.outAmount) === null) return null;
  const dexLabel = stage2.routeLabel || stage2.bestSource || 'Jupiter V1';
  return {
    ok: true,
    compositeType: 'CROSS_CHAIN_TO_SOL_DEX',
    stage1Quote: stage1,
    stage2DexQuote: stage2,
    intermediaryAssetId: solAssetId,
    intermediaryRaw: stage1.amountOut,
    depositAddress: null,
    memo: null,
    amountOut: String(stage2.outAmount),
    amountOutFormatted: formatOrNull(formatAmount, String(stage2.outAmount), toDecimals),
    amountInUsd: stage1.amountInUsd || null,
    amountOutUsd: null,
    serviceFeeBps: resolveServiceFeeBps(stage1, RELAY_DEFAULT_SERVICE_FEE_BPS),
    comparedPools: stage2.comparedPools || 1,
    bestSource: stage2.bestSource || 'Jupiter V1',
    routeLabel: `1Click (➔SOL) + ${dexLabel}`,
    error: null
  };
}

/** Solana DEX → 跨链（Jupiter 换 SOL + 1Click 桥出）的组合报价（保留 stage2 的其余字段）。 */
export function buildRelayFromSolQuote({ stage1 = null, stage2 = null, solAssetId = '' } = {}) {
  if (!stage1 || !stage2 || positiveBig(stage2.amountOut) === null) return null;
  return {
    ...stage2,
    ok: true,
    compositeType: 'SOL_DEX_TO_CROSS_CHAIN',
    stage1DexQuote: stage1,
    stage2Quote: stage2,
    intermediaryAssetId: solAssetId,
    intermediaryRaw: stage1.outAmount,
    serviceFeeBps: resolveServiceFeeBps(stage2, RELAY_DEFAULT_SERVICE_FEE_BPS),
    comparedPools: stage1.comparedPools || 1,
    routeLabel: `${stage1.routeLabel || stage1.bestSource || 'Jupiter V1'} (➔SOL) + ${stage2.routeLabel || '1Click'}`
  };
}

/** 跨链 → EVM DEX（1Click 桥入原生币 + 目标链聚合器换目标代币）的组合报价。 */
export function buildRelayToEvmDexQuote({
  toChain = '',
  intermediateAssetId = '',
  stage1 = null,
  stage2 = null
} = {}) {
  if (!stage1 || !stage2 || positiveBig(stage2.amountOut) === null) return null;
  return {
    ok: true,
    compositeType: 'CROSS_CHAIN_TO_EVM_DEX',
    stage1Quote: stage1,
    stage2DexQuote: stage2,
    intermediaryAssetId: intermediateAssetId,
    intermediaryRaw: stage1.amountOut,
    depositAddress: null,
    memo: null,
    amountOut: String(stage2.amountOut),
    amountOutFormatted: stage2.amountOutFormatted,
    amountInUsd: stage1.amountInUsd || stage2.amountInUsd || null,
    amountOutUsd: stage2.amountOutUsd || null,
    serviceFeeBps: resolveServiceFeeBps(stage1, RELAY_DEFAULT_SERVICE_FEE_BPS),
    comparedPools: stage2.comparedPools || 1,
    bestSource: stage2.bestSource || stage2.label,
    routeLabel: `1Click (➔${String(toChain || '').toUpperCase()}) + ${stage2.routeLabel || stage2.label}`,
    error: null
  };
}

// ===== 报价扇出编排参数与结果挑选（原 080/040 旧分片里的超时/降级 if 链） =====

/** 1Click 直连对：1 个请求即可成交的资产前缀（旧 080 的 canTryDirect 正则）。 */
export const ONE_CLICK_DIRECT_PREFIX_RE = ONE_CLICK_DIRECT_RE;

/** 机密 dry 报价在并行扇出里的封顶时间（超过就按“无报价”参与比价，不拖住整页）。 */
export const RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS = 3_500;
/** 直连 legacy 已经成功后，Smart Hub 多段路由最多再等的时间。 */
export const RELAY_SMART_GRACE_AFTER_LEGACY_MS = 2_000;

/** 金额是否为可成交的正整数（0/负数/小数/空/非数字一律 false）。 */
export function isPositiveQuoteAmount(value) {
  return positiveBig(value) !== null;
}

/** 资产 ID 是否可直接走 1Click（nep141:/1cs_v1: 前缀）。 */
export function isOneClickDirectAsset(assetId) {
  return ONE_CLICK_DIRECT_RE.test(String(assetId || ''));
}

/**
 * 跨链报价扇出计划：fast path 单请求优先；并行模式下机密报价封顶 3.5s、Smart Hub 成功后宽限 2s。
 * 无机密凭据时机密分支根本不会发起（timeoutMs=0）。
 */
export function planRelayQuoteFanout({ fastDirectPair = false, hasConfidentialCreds = false } = {}) {
  if (fastDirectPair) {
    return { mode: 'fast_direct', confidentialTimeoutMs: 0, smartGraceAfterLegacyMs: 0 };
  }
  return {
    mode: 'parallel',
    confidentialTimeoutMs: hasConfidentialCreds ? RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS : 0,
    smartGraceAfterLegacyMs: RELAY_SMART_GRACE_AFTER_LEGACY_MS
  };
}

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** 是否合法 EVM 地址（0x + 40 hex，大小写不限）。 */
export function isEvmAddress(value) {
  return EVM_ADDRESS_RE.test(String(value || ''));
}

/** 按优先级取第一个合法 EVM 地址（候选数组）；都没有返回 ''（绝不编造地址）。 */
export function firstEvmAddress(candidates = []) {
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (isEvmAddress(candidate)) return String(candidate).trim();
  }
  return '';
}

/** Arc 资产地址归一：原生代币哨兵地址映射成 USDC 合约，其余原样保留；全空时回落到 USDC 合约。 */
export function normalizeArcAssetContract(raw, { sentinel = '', arcUsdc = '' } = {}) {
  const rawText = String(raw || '').trim();
  const addr = rawText || String(arcUsdc || '');
  const sentinelText = String(sentinel || '').toLowerCase();
  if (sentinelText && addr.toLowerCase() === sentinelText) return String(arcUsdc || '');
  return addr;
}

/** Arc 原生 USDC 的 18 位 Gas 单位 → 6 位代币单位（向下取整）；非法输入原样返回，不编造金额。 */
export function scaleArcNativeToUsdc6(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!/^\d+$/.test(text)) return text;
  return (BigInt(text) / 1000000000000n).toString();
}

/** PRL 组合报价补齐路由文案（已带 routeLabel 或非成功结果原样返回，不改金额）。 */
export function labelPrlCompositeRoute(quote) {
  if (!quote || !quote.ok || quote.routeLabel || !quote.compositeType) return quote;
  let routeLabel = 'Ref Finance (v2.ref-finance.near)';
  if (quote.bridgeQuote && quote.compositeType === 'PRL_TO_NEAR_REF') {
    routeLabel = quote.refQuote && quote.refQuote.isDcl
      ? '1Click (Pearl➔NEAR) + Rhea DCL'
      : '1Click (Pearl➔NEAR) + Ref Finance';
  } else if (quote.compositeType === 'PRL_TO_EXTERNAL' || quote.compositeType === 'EXTERNAL_TO_PRL') {
    routeLabel = 'Ref Finance (#9010) + 1Click';
  }
  return { ...quote, routeLabel };
}

/**
 * 池/候选比价：只承认正输出，取最高者（同额保留先出现者）。
 * getAmountOut 默认读 candidate.outBig（旧 040 的候选结构）。
 */
export function pickBestPoolQuote(candidates = [], { getAmountOut = (candidate) => candidate && candidate.outBig } = {}) {
  const valid = [];
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const out = positiveBig(getAmountOut(candidate));
    if (out === null) continue;
    valid.push({ candidate, out });
  }
  if (valid.length === 0) return { best: null, comparedCount: 0 };
  let best = valid[0];
  for (let i = 1; i < valid.length; i += 1) {
    if (valid[i].out > best.out) best = valid[i];
  }
  return { best: best.candidate, comparedCount: valid.length };
}

/** 比价文案：只有一个候选时就是来源名；多候选时加「⚡ 最优: 来源 (N 池)」（文案由调用方传入）。 */
export function buildPoolRouteLabel({
  bestSource = '',
  comparedCount = 1,
  bestLabel = 'Best',
  poolsLabel = null
} = {}) {
  const count = Number(comparedCount) || 1;
  const source = String(bestSource || '');
  if (count <= 1) return source;
  const pools = typeof poolsLabel === 'function' ? poolsLabel(count) : `${count} pools`;
  return `⚡ ${bestLabel}: ${source} (${pools})`;
}

/**
 * 1Click 报价请求前置校验（顺序与旧实现一致）：资产对 → 正整数金额 → 收款地址。
 * 只返回错误码，不返回文案（本地化在旧分片/UI）。
 */
export function classifyOneClickQuoteRequest({
  originAsset = '',
  destinationAsset = '',
  amountRaw = '',
  recipient = ''
} = {}) {
  if (!originAsset || !destinationAsset) return { ok: false, code: 'missing_assets' };
  const amount = String(amountRaw === null || amountRaw === undefined ? '' : amountRaw).trim();
  if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n) return { ok: false, code: 'invalid_amount' };
  if (!recipient) return { ok: false, code: 'missing_recipient' };
  return { ok: true, amountRaw: amount };
}
