// Domain 层 · 跨链中继执行计划（relay-exec）：旧分片 080 的跨链组合路由「选哪条分支、比哪个候选、
// 费用怎么拆、组合报价怎么拼」全部收在这里。纯函数：金额一律 BigInt，缺失即 null/不参与比较；
// 不做国际化、不发请求、不碰私钥；显示格式化由调用方注入 formatAmount。
// 与 relay.ts 的分工：relay.ts 管状态机/对账/发布决策，本文件管单次报价的分支与结果拼装。
//
// 类型口径：输入只声明本文件读取的字段（代币链/合约/精度、报价 ok/amountOut/费用），
// 输出用 RelayCompositeQuote 描述真实拼装结果；金额保持原字段与精度，不做任何换算。

import {
  positiveBig,
  formatOrNull,
  RELAY_DEFAULT_SERVICE_FEE_BPS,
  RELAY_PREFER_SIMPLE_TOLERANCE_BPS,
  ONE_CLICK_DIRECT_PREFIX_RE,
  resolveServiceFeeBps
} from './relay-quotes.ts';
import type { MaybeQuote, SwapQuotePayload, SwapTokenLike } from './client-types.ts';

export * from './relay-quotes.ts';

/** 跨链组合路由分支（判定顺序即旧 080 的 if 顺序）。 */
export const RELAY_EXEC_BRANCH = Object.freeze({
  PRL_PAIR: 'PRL_PAIR',
  TO_ARC: 'TO_ARC',
  FROM_ARC: 'FROM_ARC',
  TO_SOL: 'TO_SOL',
  FROM_SOL: 'FROM_SOL',
  DIRECT_OR_EVM: 'DIRECT_OR_EVM'
});

const EVM_CHAIN_KEYS: readonly string[] = Object.freeze(['eth', 'base', 'arb', 'bsc', 'hood']);
const ONE_CLICK_DIRECT_RE = ONE_CLICK_DIRECT_PREFIX_RE;

/** 分支判定结果（纯判定，不含网络结论）。 */
export interface RelayRouteClassification {
  branch: string;
  fromChain: string;
  toChain: string;
  originDirect: boolean;
  destDirect: boolean;
  targetOneClickDirect: boolean;
  targetSolDex: boolean;
  originSolDex: boolean;
  targetEvmToken: boolean;
  targetEvmDex: boolean;
  prlPair: boolean;
}

/** 组合报价拼装结果（各分支真实字段的并集；金额统一为 base units 字符串）。 */
export interface RelayCompositeQuote extends SwapQuotePayload {
  ok?: boolean;
  compositeType?: string;
  relayMode?: string;
  stage1Quote?: SwapQuotePayload | null;
  bridgeQuote?: SwapQuotePayload | null;
  dexQuote?: SwapQuotePayload | null;
  baseBridgeAssetId?: string | null;
  baseBridgeRaw?: string | null;
  intermediaryAssetId?: string;
  intermediaryRaw?: string | null;
  depositAddress?: string | null;
  memo?: string | null;
  serviceFeeBps?: number | null;
  amountOut?: string | null;
  amountOutFormatted?: string | null;
  amountInUsd?: string | number | null;
  amountOutUsd?: string | number | null;
  comparedPools?: number;
  bestSource?: string | null;
  routeLabel?: string;
  error?: string | null;
  stage1DexQuote?: SwapQuotePayload | null;
  stage3Quote?: SwapQuotePayload | null;
  baseOutRaw?: string | null;
  stage2DexQuote?: SwapQuotePayload | null;
  stage2Quote?: SwapQuotePayload | null;
  oneClickQuote?: SwapQuotePayload | null;
  [field: string]: unknown;
}

/** 格式化端口：base units 字符串 → 展示金额（缺省 null 表示不格式化）。 */
export type FormatAmountPort = ((raw: string, decimals: number) => string) | null;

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
}: {
  fromToken?: SwapTokenLike | null;
  toToken?: SwapTokenLike | null;
  resolvedOriginAsset?: string;
  resolvedDestAsset?: string;
  originIsPrl?: boolean;
  destIsPrl?: boolean;
  solNativeMint?: string;
  evmNativeSentinel?: string;
  evmChainKeys?: readonly string[];
  oneClickDirectPrefix?: RegExp;
} = {}): RelayRouteClassification | null {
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

  let branch: string = RELAY_EXEC_BRANCH.DIRECT_OR_EVM;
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

/** 桥/路由候选比较结果。 */
export interface PickedBridgeQuote {
  quote: SwapQuotePayload | null;
  amountOut: string | null;
  comparedCount: number;
}

/**
 * 桥/路由候选比较：只承认 `ok && 正数 amountOut`，取输出最高者；同额保留先出现者。
 * 返回 { quote, amountOut, comparedCount }，全无有效候选时 quote=null（不伪造 0 成交）。
 */
export function pickBestBridgeQuote(
  candidates: readonly MaybeQuote[] = [],
  { getAmountOut = null }: { getAmountOut?: ((candidate: SwapQuotePayload) => unknown) | null } = {}
): PickedBridgeQuote {
  const read = typeof getAmountOut === 'function' ? getAmountOut : (candidate: SwapQuotePayload) => candidate && candidate.amountOut;
  const valid: Array<{ quote: SwapQuotePayload; out: bigint }> = [];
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

/** 少阶段优先比较的结论。 */
export interface PreferredCompositeQuote {
  choice: string | null;
  quote: SwapQuotePayload | null;
  reason: string;
  primaryOut: string | null;
  alternativeOut: string | null;
}

/**
 * 少阶段优先的报价比较（primary = 阶段更少/更直接，alternative = 组合路由）：
 * alternative 在 toleranceBps 内不高出 primary 时取 primary；否则取输出更高的 alternative。
 * 默认 30bps（0.3%），与 relay.ts / smart-hub.mjs 的「少一跳」口径一致。
 */
export function pickPreferredCompositeQuote({
  primary = null,
  alternative = null,
  toleranceBps = RELAY_PREFER_SIMPLE_TOLERANCE_BPS,
  getAmountOut = null
}: {
  primary?: MaybeQuote;
  alternative?: MaybeQuote;
  toleranceBps?: number;
  getAmountOut?: ((quote: MaybeQuote) => unknown) | null;
} = {}): PreferredCompositeQuote {
  const read = typeof getAmountOut === 'function' ? getAmountOut : (quote: MaybeQuote) => quote && quote.amountOut;
  const primaryOut = positiveBig(read(primary));
  const alternativeOut = positiveBig(read(alternative));
  if (primaryOut === null && alternativeOut === null) {
    return { choice: null, quote: null, reason: 'no_positive_quote', primaryOut: null, alternativeOut: null };
  }
  if (primaryOut === null) {
    return { choice: 'alternative', quote: alternative, reason: 'primary_invalid', primaryOut: null, alternativeOut: alternativeOut === null ? null : alternativeOut.toString() };
  }
  if (alternativeOut === null) {
    return { choice: 'primary', quote: primary, reason: 'alternative_invalid', primaryOut: primaryOut.toString(), alternativeOut: null };
  }
  const tolerance = BigInt(Math.max(0, Math.round(Number(toleranceBps) || 0)));
  if (alternativeOut * 10000n <= primaryOut * (10000n + tolerance)) {
    return { choice: 'primary', quote: primary, reason: 'within_tolerance', primaryOut: primaryOut.toString(), alternativeOut: alternativeOut === null ? null : alternativeOut.toString() };
  }
  return { choice: 'alternative', quote: alternative, reason: 'alternative_better', primaryOut: primaryOut.toString(), alternativeOut: alternativeOut === null ? null : alternativeOut.toString() };
}

/** 组合路由费用拆分结果（bps）。 */
export interface CompositeFeeSplit {
  bridgeFeeBps: number;
  exitFeeBps: number;
  totalFeeBps: number;
}

/**
 * 组合路由费用拆分：桥已经在入口收过费就不再在出口重复收；否则出口收 appFee。
 * 已知答案：bridge=0/app=25 → {0,25,25}；bridge=90 → {90,0,90}；bridge=120 → {120,0,120}。
 */
export function splitCompositeFeeBps({
  bridgeFeeBps = 0,
  appFeeBps = RELAY_DEFAULT_SERVICE_FEE_BPS
}: { bridgeFeeBps?: number; appFeeBps?: number } = {}): CompositeFeeSplit {
  const bridge = Number(bridgeFeeBps) > 0 ? Number(bridgeFeeBps) : 0;
  const app = Number(appFeeBps) >= 0 ? Number(appFeeBps) : RELAY_DEFAULT_SERVICE_FEE_BPS;
  if (bridge > 0) return { bridgeFeeBps: bridge, exitFeeBps: 0, totalFeeBps: bridge };
  return { bridgeFeeBps: 0, exitFeeBps: app, totalFeeBps: app };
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
}: {
  fromChain?: string;
  stage1?: MaybeQuote;
  bridge?: MaybeQuote;
  dexQuote?: MaybeQuote;
  toDecimals?: number;
  directOrigin?: boolean;
  baseUsdcAssetId?: string;
  arcUsdcContract?: string;
  formatAmount?: FormatAmountPort;
} = {}): RelayCompositeQuote | null {
  if (!bridge) return null;
  const finalAmountOut = dexQuote ? dexQuote.amountOut : bridge.amountOut;
  if (positiveBig(finalAmountOut) === null) return null;
  const chainLabel = String(fromChain || '').toUpperCase();
  const stages: string[] = [];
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
}: {
  stage1Dex?: MaybeQuote;
  bridge?: MaybeQuote;
  stage3?: MaybeQuote;
  destIsBaseUsdc?: boolean;
  arcUsdcRaw?: string;
  toDecimals?: number;
  comparedBridgeCount?: number;
  formatAmount?: FormatAmountPort;
} = {}): RelayCompositeQuote | null {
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
      serviceFeeBps: RELAY_DEFAULT_SERVICE_FEE_BPS,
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
}: {
  stage1?: MaybeQuote;
  stage2?: MaybeQuote;
  solAssetId?: string;
  toDecimals?: number;
  formatAmount?: FormatAmountPort;
} = {}): RelayCompositeQuote | null {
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
export function buildRelayFromSolQuote({
  stage1 = null,
  stage2 = null,
  solAssetId = ''
}: { stage1?: MaybeQuote; stage2?: MaybeQuote; solAssetId?: string } = {}): RelayCompositeQuote | null {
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
}: {
  toChain?: string;
  intermediateAssetId?: string;
  stage1?: MaybeQuote;
  stage2?: MaybeQuote;
} = {}): RelayCompositeQuote | null {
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
