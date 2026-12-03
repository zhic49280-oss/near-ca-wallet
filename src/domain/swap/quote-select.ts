// Domain 层 · Swap 报价请求：输入校验、缓存键、请求快照/过期判定、路由标签比较（纯函数）。
// 依赖规则：不得依赖 UI / Chains / Infra；i18n 文案由调用方注入 t(zh, en)。

type TrFn = (zh: string, en: string) => string;

/** 币种（本模块只读 assetId/blockchain/symbol/category/decimals）。 */
export interface QuoteTokenLike {
  assetId?: string;
  blockchain?: string;
  symbol?: string;
  category?: string;
  decimals?: number;
  [field: string]: unknown;
}

/** 兑换状态（只读字段；未知字段透传）。 */
export interface QuoteSwapStateLike {
  _quoteReqSeq?: string | number;
  amountIn?: string | number;
  fromAssetId?: string;
  toAssetId?: string;
  slippageBps?: string | number;
  recipientAddress?: string;
  gasReserveMode?: string;
  [field: string]: unknown;
}

/** 报价（本模块读取的字段）。 */
export interface QuoteLike {
  quotedAt?: string | number;
  compositeType?: string;
  routeSource?: string;
  bestSource?: string;
  routeLabel?: string;
  bridgeQuote?: unknown;
  [field: string]: unknown;
}

/** 报价缓存条目（只读 ts 与 quoteData）。 */
export interface QuoteCacheLike {
  ts?: number;
  quoteData?: Record<string, unknown> | null;
}

/** 请求快照（用于异步返回后判断用户是否改了输入）。 */
export interface QuoteRequestSnapshot {
  seq: number;
  amountIn: string | number | undefined;
  fromId: string | undefined;
  toId: string | undefined;
  slippageBps: number;
  recipientAddress: string;
  gasReserveMode: string;
}

/** 一次报价请求的前置判定结果。 */
export interface QuoteRequestPlan {
  ok: boolean;
  code: string | null;
  amt: number;
  amountRaw: string | null;
  routeKind: string | null;
  cacheKey: string | null;
  snapshot: QuoteRequestSnapshot | null;
}

export const SWAP_QUOTE_CACHE_TTL_MS = 15_000;
export const SWAP_QUOTE_MAX_AGE_MS = 30_000;
export const SWAP_SLIPPAGE_DEFAULT_BPS = 100;
export const SWAP_QUOTE_DEBOUNCE_MS = 350;

const COMPOSITE_LABEL_KEYS: Readonly<Record<string, string>> = {
  PRL_TO_NEAR_DCL: 'liquidity_pool',
  PRL_TO_NEAR_REF: 'liquidity_pool',
  NEAR_TO_PRL_REF: 'liquidity_pool',
  PRL_TO_EXTERNAL: 'liquidity_cross_chain',
  EXTERNAL_TO_PRL: 'liquidity_cross_chain'
};

/** 滑点 bps 规范化：非法/非正一律回落到默认 100bps（与旧层语义一致）。 */
export function normalizeSwapSlippageBps(bps: string | number | null | undefined): number {
  const n = Number(bps);
  return Number.isFinite(n) && n > 0 ? n : SWAP_SLIPPAGE_DEFAULT_BPS;
}

/** 金额输入校验：必须为正的有限数。 */
export function validateSwapQuoteInput({ amountIn }: { amountIn?: string | number } = {}): { ok: boolean; code: string | null; amt: number } {
  const amt = Number(amountIn);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { ok: false, code: 'SWAP_AMOUNT_REQUIRED', amt: 0 };
  }
  return { ok: true, code: null, amt };
}

/** 币对校验：两边都必须有 assetId 且不相同。 */
export function isSwapPairValid(fromToken: QuoteTokenLike | null | undefined, toToken: QuoteTokenLike | null | undefined): boolean {
  if (!fromToken || !toToken) return false;
  const fromId = fromToken.assetId;
  const toId = toToken.assetId;
  if (!fromId || !toId) return false;
  return fromId !== toId;
}

/** 源链不支持闪兑时的用户文案（中英双语由 t 注入）。 */
export function describeUnsupportedSwapOrigin({ chain }: { chain?: string } = {}, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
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
}: {
  walletId?: string;
  fromToken?: QuoteTokenLike | null;
  toToken?: QuoteTokenLike | null;
  amountRaw?: string | number | null;
  slippageBps?: string | number;
  recipientAddress?: string;
  gasReserveMode?: string;
} = {}): string {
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
export function createSwapQuoteRequestSnapshot(swapState: QuoteSwapStateLike | null | undefined = {}): QuoteRequestSnapshot {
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
export function isSwapQuoteRequestStale(snapshot: QuoteRequestSnapshot | null | undefined, swapState: QuoteSwapStateLike | null | undefined = {}): boolean {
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
export function isSwapQuoteCacheFresh(cached: QuoteCacheLike | null | undefined, nowMs: string | number = Date.now(), ttlMs: string | number = SWAP_QUOTE_CACHE_TTL_MS): boolean {
  if (!cached || !Number.isFinite(Number(cached.ts))) return false;
  return Number(nowMs) - Number(cached.ts) < Number(ttlMs);
}

/** 报价是否超过最大可执行时间（默认 30 秒）。 */
export function isSwapQuoteExpired(quote: QuoteLike | null | undefined, nowMs: string | number = Date.now(), maxAgeMs: string | number = SWAP_QUOTE_MAX_AGE_MS): boolean {
  if (!quote || !quote.quotedAt) return false;
  const age = Number(nowMs) - Number(quote.quotedAt);
  if (!Number.isFinite(age)) return false;
  return age > Number(maxAgeMs);
}

/** 1Click 直连报价（无 compositeType 且来源为 1Click Solver）。 */
export function isOneClickBestQuote(quote: QuoteLike | null | undefined): boolean {
  if (!quote || quote.compositeType) return false;
  return quote.routeSource === 'NEAR_INTENTS_1CLICK' || quote.bestSource === '1Click Solver';
}

/**
 * 复合路由的展示标签（报价来源为空时按 compositeType 归类）。
 * 纯比较逻辑：只依赖 quote 字段与注入的 t。
 */
export function resolveCompositeRouteLabel(quote: QuoteLike | null | undefined, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  if (!quote) return '';
  if (quote.routeLabel) return quote.routeLabel;
  const compType = quote.compositeType;
  const key = COMPOSITE_LABEL_KEYS[String(compType || '')];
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
export function resolveSwapRouteBadgeText({ fromToken, toToken, sameChainDex, t = null }: { fromToken?: QuoteTokenLike | null; toToken?: QuoteTokenLike | null; sameChainDex?: boolean; t?: TrFn | null } = {}, deps: { t?: TrFn; shortNameOf?: (blockchain: string | undefined) => string } = {}): string {
  if (!fromToken || !toToken) return '';
  const tr = typeof t === 'function' ? t : (typeof deps.t === 'function' ? deps.t : (zh: string) => zh);
  const shortNameOf = typeof deps.shortNameOf === 'function'
    ? deps.shortNameOf
    : (bc: string | undefined) => String(bc || '').toUpperCase();
  const fromChain = String(fromToken.blockchain || '').toLowerCase();
  const fromMeta = { shortName: shortNameOf(fromToken.blockchain) };
  const toMeta = { shortName: shortNameOf(toToken.blockchain) };
  if (sameChainDex) {
    if (fromChain === 'near') return tr('NEAR 最优路由', 'NEAR Best Route');
    if (fromChain === 'sol') return tr('Solana 最优路由', 'Solana Best Route');
    if (fromChain === 'arc') return tr('Arc 最优路由', 'Arc Best Route');
    return `${fromMeta.shortName} ${tr('多池聚合', 'Multi-Pool DEX')}`;
  }
  const isXStock = (tok: QuoteTokenLike | null | undefined) => String((tok && tok.category) || '') === 'xstock';
  if (isXStock(toToken) || isXStock(fromToken)) {
    return `${fromMeta.shortName} ➔ ${toMeta.shortName} · ${tr('xStocks 跨链聚合', 'xStocks Cross-Chain')}`;
  }
  const isPrl = (tok: QuoteTokenLike | null | undefined) => String((tok && tok.symbol) || '').toUpperCase() === 'PRL';
  if (isPrl(fromToken) !== isPrl(toToken)) {
    return tr('多池跨链聚合', 'Multi-Pool Cross-Chain');
  }
  return `${fromMeta.shortName} ➔ ${toMeta.shortName} · ${tr('跨链最优聚合', 'Best Cross-Chain')}`;
}

/**
 * 报价调度计划：金额为空/非法时不该发起报价，其余按防抖窗口等待用户停止输入。
 * 返回 pending 由调用方写入 st.swap._quotePending（用于按钮“报价获取中”态）。
 */
export function planSwapQuoteSchedule(swapState: QuoteSwapStateLike | null | undefined = {}): { pending: boolean; delayMs: number; amount: number } {
  const amt = Number(swapState && swapState.amountIn);
  return {
    pending: Number.isFinite(amt) && amt > 0,
    delayMs: SWAP_QUOTE_DEBOUNCE_MS,
    amount: Number.isFinite(amt) ? amt : 0
  };
}

/**
 * 报价走哪条传输：同链 SOL → Jupiter、同链 EVM → 聚合器、其余（含 NEAR 同链与跨链）→ 1Click/复合聚合。
 * 只做选择，不发起请求。
 */
export function resolveSwapQuoteRouteKind({ fromToken = null, toToken = null, sameChainDex = false }: { fromToken?: QuoteTokenLike | null; toToken?: QuoteTokenLike | null; sameChainDex?: boolean } = {}): { kind: string; chainKey: string } {
  const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
  if (!sameChainDex || fromBc === 'near') return { kind: 'near_aggregator', chainKey: fromBc };
  if (fromBc === 'sol') return { kind: 'sol_dex', chainKey: fromBc };
  return { kind: 'evm_dex', chainKey: fromBc };
}

/**
 * 一次报价请求的完整前置判定（金额 → 币对 → 源链支持 → base units → 传输/缓存键/快照）。
 * 与旧层 if-chain 顺序一致，便于替换时逐条比对；任何失败都带稳定 code，文案由 UI 翻译。
 * deps: { toBaseUnits?: (value, decimals) => string }
 */
export function planSwapQuoteRequest({
  swapState = {},
  fromToken = null,
  toToken = null,
  sameChainDex = false,
  walletId = '',
  originSupported = true,
  toBaseUnits = null
}: {
  swapState?: QuoteSwapStateLike | null;
  fromToken?: QuoteTokenLike | null;
  toToken?: QuoteTokenLike | null;
  sameChainDex?: boolean;
  walletId?: string;
  originSupported?: boolean;
  toBaseUnits?: ((value: string | number, decimals?: number) => string) | null;
} = {}): QuoteRequestPlan {
  const st = swapState || {};
  const base: QuoteRequestPlan = { ok: false, code: null, amt: 0, amountRaw: null, routeKind: null, cacheKey: null, snapshot: null };
  const input = validateSwapQuoteInput({ amountIn: st.amountIn });
  if (!input.ok) return { ...base, code: 'SWAP_AMOUNT_REQUIRED' };
  if (!isSwapPairValid(fromToken, toToken)) return { ...base, code: 'SWAP_PAIR_INVALID', amt: input.amt };
  if (!originSupported) return { ...base, code: 'SWAP_ORIGIN_UNSUPPORTED', amt: input.amt };
  const conv: (value: string | number, decimals?: number) => string = typeof toBaseUnits === 'function' ? toBaseUnits : (v: string | number) => String(v);
  const amountRaw = String(conv(String(st.amountIn), fromToken!.decimals));
  if (amountRaw === '0') return { ...base, code: 'SWAP_AMOUNT_TOO_SMALL', amt: input.amt, amountRaw };
  const routeKind = resolveSwapQuoteRouteKind({ fromToken, toToken, sameChainDex }).kind;
  const cacheKey = buildSwapQuoteCacheKey({
    walletId: walletId || '',
    fromToken,
    toToken,
    amountRaw,
    slippageBps: st.slippageBps,
    recipientAddress: st.recipientAddress || '',
    gasReserveMode: st.gasReserveMode
  });
  return {
    ok: true,
    code: null,
    amt: input.amt,
    amountRaw,
    routeKind,
    cacheKey,
    snapshot: createSwapQuoteRequestSnapshot(st)
  };
}

/**
 * 缓存报价是否可直接复用：仍在 TTL 内才复用，并把 quotedAt 换成缓存写入时间。
 */
export function planSwapQuoteCacheUse({ cached = null, nowMs = Date.now(), ttlMs = SWAP_QUOTE_CACHE_TTL_MS }: { cached?: QuoteCacheLike | null; nowMs?: string | number; ttlMs?: string | number } = {}): { use: boolean; quoteData: Record<string, unknown> | null; expired: boolean } {
  const fresh = isSwapQuoteCacheFresh(cached, nowMs, ttlMs);
  const hasTimestamp = Boolean(cached && Number.isFinite(Number(cached.ts)));
  if (!fresh) return { use: false, quoteData: null, expired: hasTimestamp };
  return {
    use: true,
    quoteData: cached!.quoteData ? { ...cached!.quoteData, quotedAt: cached!.ts } : null,
    expired: false
  };
}

/**
 * 报价异常分类（保持旧层文案分流：AbortError 与超时/中断关键字都按“超时”提示）。
 */
export function classifySwapQuoteFailure(error: { name?: unknown; message?: unknown } | null | undefined): { kind: string; isAbort: boolean; isTimeoutLike: boolean } {
  const name = error && error.name ? String(error.name) : '';
  const message = String((error && error.message) || '');
  const isAbort = name === 'AbortError' || /abort/i.test(message);
  const isTimeout = /timeout|超时/i.test(message);
  return {
    kind: isAbort ? 'aborted' : (isTimeout ? 'timeout' : 'error'),
    isAbort,
    isTimeoutLike: isAbort || isTimeout
  };
}

/** 报价失败的用户文案（i18n 与错误归并函数由 UI 注入）。 */
export function describeSwapQuoteFailure(error: { name?: unknown; message?: unknown } | null | undefined, deps: { t?: TrFn; toUserFriendlyError?: (error: unknown, zh: string, en: string) => string } = {}): string {
  const tr = typeof deps.t === 'function' ? deps.t : (zh: string) => zh;
  const friendly = typeof deps.toUserFriendlyError === 'function'
    ? deps.toUserFriendlyError
    : (err: unknown) => String((err && (err as { message?: unknown }).message) || err || '');
  const cls = classifySwapQuoteFailure(error);
  if (cls.isTimeoutLike) {
    return tr('获取报价超时，请稍后重试', 'Quote request timed out. Please try again.');
  }
  return friendly(error, '获取报价失败，请稍后重试', 'Failed to fetch quote. Please try again.');
}
