// Domain 层 · Perps 合约列表筛选与排序（总览 / 市场弹窗共用）
// 依赖规则：不依赖 UI / State / Chains / Infra；自选列表与置顶币种由调用方传入。

const num = (v) => Number(v) || 0;

const chgOf = (m) => (Number.isFinite(Number(m && m.change24hPct)) ? Number(m.change24hPct) : -999999);

function matchQuery(market, query) {
  const q = String(query || '').toUpperCase();
  if (!q) return true;
  const m = market || {};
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
} = {}) {
  const q = String(query || '');
  const favSet = new Set(Array.isArray(favorites) ? favorites.map((x) => String(x)) : []);
  const cat = ['favorites', 'crypto', 'stocks', 'all'].includes(category) ? category : 'crypto';
  const filtered = (Array.isArray(markets) ? markets : []).filter((m) => {
    if (!matchQuery(m, q)) return false;
    if (cat === 'favorites') return favSet.has(m.name);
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
} = {}) {
  const q = String(query || '');
  const list = (Array.isArray(markets) ? markets : []).slice();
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
    const top = filtered.filter((m) => pinnedSet.has(m.name));
    const rest = filtered.filter((m) => !pinnedSet.has(m.name)).sort((a, b) => num(b.dayNtlVlm) - num(a.dayNtlVlm));
    filtered = q ? [...top, ...rest] : [...top, ...rest.slice(0, hotLimit)];
  }
  return limit > 0 ? filtered.slice(0, limit) : filtered;
}
