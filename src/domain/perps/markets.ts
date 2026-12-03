// Domain 层 · Perps 合约列表筛选与排序（总览 / 市场弹窗共用）
// 依赖规则：不依赖 UI / State / Chains / Infra；自选列表与置顶币种由调用方传入。

/** Hyperliquid universe 合约（只声明本模块消费的字段，其余原样透传）。 */
export interface PerpMarketLike {
  name?: string;
  baseSymbol?: string;
  pairLabel?: string;
  change24hPct?: number | string | null;
  category?: string;
  dex?: string | null;
  markPx?: number | string | null;
  dayNtlVlm?: number | string | null;
  openInterest?: number | string | null;
  szDecimals?: number | string | null;
  maxLeverage?: number | string | null;
  onlyIsolated?: boolean;
  [field: string]: unknown;
}

/** 持仓（只声明交易入口要读的杠杆字段）。 */
export interface PerpMarketPositionRef {
  coin?: string;
  leverageValue?: number | string | null;
  leverage?: { value?: number | string | null } | null;
  leverageType?: string;
  [field: string]: unknown;
}

/** 交易页进入参数。 */
export interface PerpTradeEntry {
  market: PerpMarketLike | null;
  position: PerpMarketPositionRef | null;
  leverage: number | null;
  marginMode: 'cross' | 'isolated' | null;
}

/** 合约参数（精度 / 最大杠杆 / 仅逐仓）。 */
export interface PerpMarketContractParams {
  szDecimals: number | null;
  maxLeverage: number | null;
  onlyIsolated: boolean;
}

const num = (v: unknown): number => Number(v) || 0;

const chgOf = (m: PerpMarketLike | null | undefined): number => (
  Number.isFinite(Number(m && m.change24hPct)) ? Number(m && m.change24hPct) : -999999
);

function matchQuery(market: PerpMarketLike | null | undefined, query: unknown): boolean {
  const q = String(query || '').toUpperCase();
  if (!q) return true;
  const m: PerpMarketLike = market || {};
  const hay = `${m.name || ''} ${m.baseSymbol || ''} ${m.pairLabel || ''}`.toUpperCase();
  return hay.includes(q);
}

/**
 * 总览列表：搜索 + 分类（favorites / stocks / crypto / all）后按 vol / px / chg 排序。
 * crypto 分类在有关键词时不再排除股票，保持搜索结果完整（与旧行为一致）。
 */
export function filterAndSortPerpOverview({
  markets = [],
  query = '',
  category = 'crypto',
  favorites = [],
  sortKey = 'vol',
  sortDir = 'desc',
  limit = 120
}: {
  markets?: unknown;
  query?: unknown;
  category?: string;
  favorites?: unknown;
  sortKey?: string;
  sortDir?: string;
  limit?: number;
} = {}): PerpMarketLike[] {
  const q = String(query || '');
  const favSet = new Set(Array.isArray(favorites) ? favorites.map((x) => String(x)) : []);
  const cat = ['favorites', 'crypto', 'stocks', 'all'].includes(category) ? category : 'crypto';
  const filtered = (Array.isArray(markets) ? (markets as PerpMarketLike[]) : []).filter((m) => {
    if (!matchQuery(m, q)) return false;
    if (cat === 'favorites') return favSet.has(m.name as string);
    if (cat === 'stocks') return m.category === 'stocks' || Boolean(m.dex);
    if (cat === 'crypto' && !q) return m.category !== 'stocks' && !m.dex;
    return true;
  });
  const dirMul = sortDir === 'asc' ? -1 : 1;
  const key = ['vol', 'px', 'chg'].includes(sortKey) ? sortKey : 'vol';
  filtered.sort((a, b) => {
    if (key === 'chg') return (chgOf(b) - chgOf(a)) * dirMul;
    if (key === 'px') return (num(b.markPx) - num(a.markPx)) * dirMul;
    return (num(b.dayNtlVlm) - num(a.dayNtlVlm)) * dirMul;
  });
  return limit > 0 ? filtered.slice(0, limit) : filtered;
}

/**
 * 市场弹窗列表：hot（置顶币优先 + 按量取前 hotLimit）/ gainers / vol / stocks / all。
 * 有搜索关键词时 hot 不截断，避免命中结果被置顶区挤掉。
 */
export function filterAndSortPerpMarketSheet({
  markets = [],
  query = '',
  filter = 'hot',
  pinned = [],
  hotLimit = 45,
  limit = 120
}: {
  markets?: unknown;
  query?: unknown;
  filter?: string;
  pinned?: unknown;
  hotLimit?: number;
  limit?: number;
} = {}): PerpMarketLike[] {
  const q = String(query || '');
  const list = (Array.isArray(markets) ? (markets as PerpMarketLike[]) : []).slice();
  let filtered = q ? list.filter((m) => matchQuery(m, q)) : list;
  const mode = ['hot', 'all', 'stocks', 'gainers', 'vol'].includes(filter) ? filter : 'hot';
  if (mode === 'stocks') {
    filtered = filtered.filter((m) => m.category === 'stocks' || Boolean(m.dex));
    filtered.sort((a, b) => num(b.dayNtlVlm) - num(a.dayNtlVlm));
  } else if (mode === 'gainers') {
    filtered.sort((a, b) => chgOf(b) - chgOf(a));
  } else if (mode === 'vol') {
    filtered.sort((a, b) => num(b.dayNtlVlm) - num(a.dayNtlVlm));
  } else if (mode === 'hot') {
    const pinnedSet = new Set((Array.isArray(pinned) ? pinned : []).map((x) => String(x)));
    const top = filtered.filter((m) => pinnedSet.has(m.name as string));
    const rest = filtered.filter((m) => !pinnedSet.has(m.name as string)).sort((a, b) => num(b.dayNtlVlm) - num(a.dayNtlVlm));
    filtered = q ? [...top, ...rest] : [...top, ...rest.slice(0, hotLimit)];
  }
  return limit > 0 ? filtered.slice(0, limit) : filtered;
}

/**
 * 选中合约：按 name 精确匹配，找不到回落列表首个；空列表返回 null（UI 显示 --）。
 * 旧 160 getSelectedPerpMarket 的唯一实现。
 */
export function selectPerpMarket({ markets = [], coin = 'BTC' }: {
  markets?: unknown;
  coin?: unknown;
} = {}): PerpMarketLike | null {
  const list: PerpMarketLike[] = Array.isArray(markets) ? markets : [];
  const target = String(coin || 'BTC');
  return list.find((m) => m && m.name === target) || list[0] || null;
}

/** 合约名语义（HIP-3 为 `dex:BASE`）。 */
export interface PerpCoinName {
  dexTag: string;
  baseSymbol: string;
  pairLabel: string;
}

/**
 * Hyperliquid 合约名语义（HIP-3 为 `dex:BASE`）：
 * `xyz:CRCL` → { dexTag:'xyz', baseSymbol:'CRCL', pairLabel:'CRCL-USDC' }；`BTC` → dexTag ''。
 * 链语义在此集中一份，旧分片 160/163 与 Preact 列表共用，不再各自 split(':'）。
 */
export function parsePerpCoinName(coin: unknown): PerpCoinName {
  const s = String(coin || '').trim();
  const idx = s.indexOf(':');
  const dexTag = idx > 0 ? s.slice(0, idx) : '';
  const baseSymbol = idx >= 0 ? s.slice(idx + 1) : s;
  return { dexTag, baseSymbol, pairLabel: baseSymbol ? `${baseSymbol}-USDC` : '--' };
}

/** 基础币种符号（数量后缀）：非法名称回落 'BTC'（与旧 getPerpBaseCoinSymbol 一致）。 */
export function getPerpBaseSymbol(coin: unknown): string {
  const { pairLabel } = parsePerpCoinName(coin);
  const base = pairLabel === '--' ? '' : pairLabel.split('-')[0];
  return base || 'BTC';
}

/** 持仓名义（USD）= openInterest × markPx；任一缺失/非正返回 null（UI 显示 --，不写 0）。 */
export function computePerpOpenInterestUsd(market: PerpMarketLike | null = null): number | null {
  const oi = Number(market && market.openInterest);
  const px = Number(market && market.markPx);
  if (!(oi > 0) || !(px > 0)) return null;
  return oi * px;
}

/**
 * 合约参数（Hyperliquid universe 语义）：数量精度 / 最大杠杆 / 仅逐仓。
 * 缺失字段返回 null，由调用方决定兜底（下单报价传 null 时 Domain 用自身默认值），不伪造 0。
 */
export function resolvePerpContractParams(market: unknown = null): PerpMarketContractParams {
  const m = market && typeof market === 'object' ? (market as PerpMarketLike) : null;
  const szRaw = Number(m && m.szDecimals);
  const levRaw = Number(m && m.maxLeverage);
  return {
    szDecimals: m && Number.isFinite(szRaw) ? Math.max(0, Math.min(8, Math.floor(szRaw))) : null,
    maxLeverage: Number.isFinite(levRaw) && levRaw > 0 ? levRaw : null,
    onlyIsolated: Boolean(m && m.onlyIsolated)
  };
}

/**
 * 进入交易页时的初始杠杆/保证金模式：已有持仓沿用交易所杠杆与模式（仅逐仓市场强制 isolated），
 * 无持仓时仅在 onlyIsolated 市场设 isolated，否则返回 null 让调用方保留用户当前选择。
 */
export function resolvePerpTradeEntry({ account = null, markets = [], coin = 'BTC' }: {
  account?: { positions?: unknown } | null;
  markets?: unknown;
  coin?: unknown;
} = {}): PerpTradeEntry {
  const market = selectPerpMarket({ markets, coin });
  const positions: PerpMarketPositionRef[] = account && Array.isArray(account.positions) ? (account.positions as PerpMarketPositionRef[]) : [];
  const position = positions.find((p) => p && p.coin === String(coin)) || null;
  const levRaw = position
    ? Number(position.leverageValue ?? (position.leverage && position.leverage.value))
    : NaN;
  const leverage = Number.isFinite(levRaw) && levRaw >= 1 ? Math.round(levRaw) : null;
  const onlyIsolated = Boolean(market && market.onlyIsolated);
  const marginMode: 'cross' | 'isolated' | null = position
    ? (position.leverageType === 'cross' && !onlyIsolated ? 'cross' : 'isolated')
    : (onlyIsolated ? 'isolated' : null);
  return { market, position, leverage, marginMode };
}
