// Domain 层 · Swap 报价请求：输入校验、缓存键、请求快照/过期判定、路由标签比较（纯函数）。
// 依赖规则：不得依赖 UI / Chains / Infra；i18n 文案由调用方注入 t(zh, en)。

export const SWAP_QUOTE_CACHE_TTL_MS = 15_000;
export const SWAP_QUOTE_MAX_AGE_MS = 30_000;
export const SWAP_SLIPPAGE_DEFAULT_BPS = 100;

const COMPOSITE_LABEL_KEYS = {
  PRL_TO_NEAR_DCL: 'liquidity_pool',
  PRL_TO_NEAR_REF: 'liquidity_pool',
  NEAR_TO_PRL_REF: 'liquidity_pool',
  PRL_TO_EXTERNAL: 'liquidity_cross_chain',
  EXTERNAL_TO_PRL: 'liquidity_cross_chain'
};

/** 滑点 bps 规范化：非法/非正一律回落到默认 100bps（与旧层语义一致）。 */
export function normalizeSwapSlippageBps(bps) {
  const n = Number(bps);
  return Number.isFinite(n) && n > 0 ? n : SWAP_SLIPPAGE_DEFAULT_BPS;
}

/** 金额输入校验：必须为正的有限数。 */
export function validateSwapQuoteInput({ amountIn } = {}) {
  const amt = Number(amountIn);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { ok: false, code: 'SWAP_AMOUNT_REQUIRED', amt: 0 };
  }
  return { ok: true, code: null, amt };
}

/** 币对校验：两边都必须有 assetId 且不相同。 */
export function isSwapPairValid(fromToken, toToken) {
  if (!fromToken || !toToken) return false;
  const fromId = fromToken.assetId;
  const toId = toToken.assetId;
  if (!fromId || !toId) return false;
  return fromId !== toId;
}

/** 源链不支持闪兑时的用户文案（中英双语由 t 注入）。 */
export function describeUnsupportedSwapOrigin({ chain } = {}, t) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  const bc = String(chain || '').toUpperCase();
  return tr(`暂不支持从 ${bc} 发起闪兑`, `Swaps from ${bc} are not supported yet`);
}

/** 报价缓存键：钱包 + 币对 + 原始金额 + 滑点 + 收款地址 + Gas 预留模式。 */
export function buildSwapQuoteCacheKey({
  walletId = '',
  fromToken = null,
  toToken = null,
  amountRaw = '0',
  slippageBps = SWAP_SLIPPAGE_DEFAULT_BPS,
  recipientAddress = '',
  gasReserveMode = 'auto'
} = {}) {
  const fromId = fromToken && fromToken.assetId ? fromToken.assetId : '';
  const toId = toToken && toToken.assetId ? toToken.assetId : '';
  return [
    walletId || '',
    fromId,
    toId,
    String(amountRaw === undefined || amountRaw === null ? '0' : amountRaw),
    normalizeSwapSlippageBps(slippageBps),
    recipientAddress || '',
    gasReserveMode || 'auto'
  ].join('|');
}

/** 发起报价时的请求快照：用于异步返回后判断用户是否已经改了输入。 */
export function createSwapQuoteRequestSnapshot(swapState = {}) {
  const st = swapState || {};
  return {
    seq: Number(st._quoteReqSeq || 0),
    amountIn: st.amountIn,
    fromId: st.fromAssetId,
    toId: st.toAssetId,
    slippageBps: normalizeSwapSlippageBps(st.slippageBps),
    recipientAddress: st.recipientAddress || '',
    gasReserveMode: st.gasReserveMode || 'auto'
  };
}

/** 快照是否已过期（序号/金额/币对/滑点/收款地址/Gas 模式任一变化都算过期）。 */
export function isSwapQuoteRequestStale(snapshot, swapState = {}) {
  if (!snapshot) return true;
  const st = swapState || {};
  return (
    Number(st._quoteReqSeq) !== Number(snapshot.seq) ||
    st.amountIn !== snapshot.amountIn ||
    st.fromAssetId !== snapshot.fromId ||
    st.toAssetId !== snapshot.toId ||
    normalizeSwapSlippageBps(st.slippageBps) !== Number(snapshot.slippageBps) ||
    (st.recipientAddress || '') !== (snapshot.recipientAddress || '') ||
    (st.gasReserveMode || 'auto') !== (snapshot.gasReserveMode || 'auto')
  );
}

/** 缓存条目是否还在 TTL 内。 */
export function isSwapQuoteCacheFresh(cached, nowMs = Date.now(), ttlMs = SWAP_QUOTE_CACHE_TTL_MS) {
  if (!cached || !Number.isFinite(Number(cached.ts))) return false;
  return Number(nowMs) - Number(cached.ts) < Number(ttlMs);
}

/** 报价是否超过最大可执行时间（默认 30 秒）。 */
export function isSwapQuoteExpired(quote, nowMs = Date.now(), maxAgeMs = SWAP_QUOTE_MAX_AGE_MS) {
  if (!quote || !quote.quotedAt) return false;
  const age = Number(nowMs) - Number(quote.quotedAt);
  if (!Number.isFinite(age)) return false;
  return age > Number(maxAgeMs);
}

/** 1Click 直连报价（无 compositeType 且来源为 1Click Solver）。 */
export function isOneClickBestQuote(quote) {
  if (!quote || quote.compositeType) return false;
  return quote.routeSource === 'NEAR_INTENTS_1CLICK' || quote.bestSource === '1Click Solver';
}

/**
 * 复合路由的展示标签（报价来源为空时按 compositeType 归类）。
 * 纯比较逻辑：只依赖 quote 字段与注入的 t。
 */
export function resolveCompositeRouteLabel(quote, t) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  if (!quote) return '';
  if (quote.routeLabel) return quote.routeLabel;
  const compType = quote.compositeType;
  const key = COMPOSITE_LABEL_KEYS[compType];
  if (key === 'liquidity_pool') {
    return quote.bridgeQuote
      ? tr('跨链聚合 + 链上流动性池', 'Cross-Chain + Liquidity Pool')
      : tr('链上流动性池', 'On-Chain Liquidity Pool');
  }
  if (key === 'liquidity_cross_chain') {
    return tr('链上流动性 + 跨链聚合路由', 'Liquidity + Cross-Chain Route');
  }
  if (compType === 'NEAR_TO_PRL_REF') {
    return quote.bridgeQuote
      ? tr('跨链聚合 + 链上流动性池', 'Cross-Chain + Liquidity Pool')
      : tr('链上流动性池', 'On-Chain Liquidity Pool');
  }
  return tr('跨链聚合路由', 'Cross-Chain Route');
}

/**
 * 顶部路由徽标文案。deps: { shortNameOf?: (blockchain) => string }
 * 优先级与旧层一致：同链 DEX → xStocks → PRL 混跨 → 跨链聚合。
 */
export function resolveSwapRouteBadgeText({ fromToken, toToken, sameChainDex, t = null } = {}, deps = {}) {
  if (!fromToken || !toToken) return '';
  const tr = typeof t === 'function' ? t : (typeof deps.t === 'function' ? deps.t : (zh) => zh);
  const shortNameOf = typeof deps.shortNameOf === 'function'
    ? deps.shortNameOf
    : (bc) => String(bc || '').toUpperCase();
  const fromChain = String(fromToken.blockchain || '').toLowerCase();
  const fromMeta = { shortName: shortNameOf(fromToken.blockchain) };
  const toMeta = { shortName: shortNameOf(toToken.blockchain) };
  if (sameChainDex) {
    if (fromChain === 'near') return tr('NEAR 最优路由', 'NEAR Best Route');
    if (fromChain === 'sol') return tr('Solana 最优路由', 'Solana Best Route');
    if (fromChain === 'arc') return tr('Arc 最优路由', 'Arc Best Route');
    return `${fromMeta.shortName} ${tr('多池聚合', 'Multi-Pool DEX')}`;
  }
  const isXStock = (tok) => String((tok && tok.category) || '') === 'xstock';
  if (isXStock(toToken) || isXStock(fromToken)) {
    return `${fromMeta.shortName} ➔ ${toMeta.shortName} · ${tr('xStocks 跨链聚合', 'xStocks Cross-Chain')}`;
  }
  const isPrl = (tok) => String((tok && tok.symbol) || '').toUpperCase() === 'PRL';
  if (isPrl(fromToken) !== isPrl(toToken)) {
    return tr('多池跨链聚合', 'Multi-Pool Cross-Chain');
  }
  return `${fromMeta.shortName} ➔ ${toMeta.shortName} · ${tr('跨链最优聚合', 'Best Cross-Chain')}`;
}
