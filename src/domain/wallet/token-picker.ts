// Domain 层 · 代币选择器（换币弹窗）搜索 / 筛选 / 排序（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；目录、余额、链名与「源链是否可换」判定全部由调用方注入。
// 红线：余额未知时为 null（UI 渲染 `--`），价格未知时为 null；不写任何默认值。

/** 目录/搜索条目（只声明本模块读取的字段，其余字段原样透传）。 */
export interface PickerToken {
  symbol?: string;
  name?: string;
  networkName?: string;
  contractAddress?: string;
  blockchain?: string;
  assetId?: string;
  price?: unknown;
  decimals?: unknown;
  [key: string]: unknown;
}

/** 换币列表行。 */
export interface TokenPickerRow {
  tok: PickerToken;
  catalogIdx?: number;
  bal: number | null;
  [key: string]: unknown;
}

/** 固定置顶链胶囊（顺序即展示顺序）。 */
export const PINNED_PICKER_CHAINS: readonly string[] = Object.freeze(['near', 'sol', 'eth', 'hood', 'arc']);
/** 完整链展示顺序（置顶之后的偏好顺序）。 */
export const PREFERRED_PICKER_CHAINS: readonly string[] = Object.freeze([
  'near', 'sol', 'eth', 'hood', 'arc', 'hype', 'prl', 'qtc', 'base', 'arb', 'bsc', 'btc', 'op', 'pol', 'avax'
]);
/** 单次渲染的最大行数（长目录截断，避免 375px 滚动卡顿）。 */
export const PICKER_ROW_LIMIT = 80;
/** 搜索联想（Jupiter）触发的最小查询长度。 */
export const PICKER_SEARCH_MIN_CHARS = 2;

const SWAP_SEARCH_FIELDS: readonly string[] = Object.freeze(['symbol', 'name', 'networkName', 'contractAddress']);
const LIMIT_SEARCH_FIELDS: readonly string[] = Object.freeze(['symbol', 'name', 'contractAddress']);

/** 查询归一：只 trim + 小写，不做模糊兜底。 */
export function normalizePickerQuery(raw: unknown): string {
  return String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase();
}

/** 单条代币是否命中查询（字段缺省时按 `${symbol} ${name} ${networkName} ${contract}` 拼接后精确子串匹配）。 */
export function matchesTokenQuery(tok: PickerToken | null | undefined, query: unknown, fields: readonly string[] = SWAP_SEARCH_FIELDS): boolean {
  const q = normalizePickerQuery(query);
  if (!q) return true;
  if (!tok) return false;
  const hay = (Array.isArray(fields) ? fields : SWAP_SEARCH_FIELDS)
    .map((f) => String(tok[f] === undefined || tok[f] === null ? '' : tok[f]))
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

/** 源链选择器只允许「可作为兑换源」的链；目标链选择器不做限制。 */
export function buildPickerCatalogForSide({
  catalog = [],
  isFromPicker = false,
  isOriginSupported = null
}: {
  catalog?: readonly PickerToken[] | null;
  isFromPicker?: boolean;
  isOriginSupported?: ((tok: PickerToken) => boolean) | null;
} = {}): PickerToken[] {
  const list = Array.isArray(catalog) ? catalog : [];
  if (!isFromPicker || typeof isOriginSupported !== 'function') return list;
  return list.filter((tok) => isOriginSupported(tok));
}

/**
 * 链胶囊顺序：置顶链（可选 arc）→ 目录里出现但不在偏好表里的链。
 * @returns {{uniqueChains:string[], orderedChains:string[], availableChainSet:Set<string>}}
 */
export function buildPickerChainOrdering({
  pickerCatalog = [],
  isFromPicker = false,
  isOriginSupported = null
}: {
  pickerCatalog?: readonly PickerToken[] | null;
  isFromPicker?: boolean;
  isOriginSupported?: ((tok: PickerToken) => boolean) | null;
} = {}): { uniqueChains: string[]; orderedChains: string[]; availableChainSet: Set<string> } {
  const supported = (ck: string) => (!isFromPicker || typeof isOriginSupported !== 'function' || isOriginSupported({ blockchain: ck }));
  const uniqueChains = Array.from(new Set(
    (Array.isArray(pickerCatalog) ? pickerCatalog : []).map((x) => x && x.blockchain).filter(Boolean)
  ));
  const orderedChains = [
    ...PREFERRED_PICKER_CHAINS.filter((ck) => supported(ck) && (ck === 'arc' || uniqueChains.includes(ck))),
    ...uniqueChains.filter((ck) => !PREFERRED_PICKER_CHAINS.includes(ck))
  ];
  return { uniqueChains, orderedChains, availableChainSet: new Set(orderedChains) };
}

/** 选中的链若已不在可用集合内（换边/换钱包后）回落 `all`。 */
export function resolvePickerChainFilter({
  chainFilter = 'all',
  isFromPicker = false,
  availableChainSet = new Set<string>(),
  isOriginSupported = null
}: {
  chainFilter?: string;
  isFromPicker?: boolean;
  availableChainSet?: Set<string> | null;
  isOriginSupported?: ((tok: PickerToken) => boolean) | null;
} = {}): string {
  const cf = chainFilter || 'all';
  if (cf === 'all') return 'all';
  const supported = (!isFromPicker || typeof isOriginSupported !== 'function' || isOriginSupported({ blockchain: cf }));
  return (availableChainSet && availableChainSet.has(cf) && supported) ? cf : 'all';
}

/** 链胶囊条：置顶可见链、临时补位链（当前选中但不在置顶表）与「更多网络」网格顺序。 */
export function buildPickerChainBar({
  activeChain = 'all',
  isFromPicker = false,
  availableChainSet = new Set<string>(),
  isOriginSupported = null
}: {
  activeChain?: string;
  isFromPicker?: boolean;
  availableChainSet?: Set<string> | null;
  isOriginSupported?: ((tok: PickerToken) => boolean) | null;
} = {}): { pinnedVisible: string[]; tempExtraChain: string; moreOrder: string[] } {
  const supported = (ck: string) => (!isFromPicker || typeof isOriginSupported !== 'function' || isOriginSupported({ blockchain: ck }));
  const pinnedVisible = PINNED_PICKER_CHAINS.filter(
    (ck) => supported(ck) && (ck === 'arc' || (availableChainSet && availableChainSet.has(ck)))
  );
  const tempExtraChain = (
    activeChain !== 'all' &&
    !PINNED_PICKER_CHAINS.includes(activeChain) &&
    availableChainSet && availableChainSet.has(activeChain)
  ) ? activeChain : '';
  const moreOrder = Array.from(new Set([
    ...PREFERRED_PICKER_CHAINS.filter((ck) => supported(ck)),
    ...Array.from(availableChainSet || [])
  ])).filter((ck) => (availableChainSet && availableChainSet.has(ck)) || ck === 'arc');
  return { pinnedVisible, tempExtraChain, moreOrder };
}

/** 自选胶囊：只保留能在当前目录里找到的自选代币（顺序按自选顺序）。 */
export function buildFavoritePickerTokens({
  favoriteTokenIds = [],
  pickerCatalog = []
}: {
  favoriteTokenIds?: readonly string[] | null;
  pickerCatalog?: readonly PickerToken[] | null;
} = {}): { favIds: string[]; favSet: Set<string>; catalogById: Map<string, PickerToken>; favTokens: PickerToken[] } {
  const favIds = Array.isArray(favoriteTokenIds) ? favoriteTokenIds : [];
  const favSet = new Set(favIds.map((id) => String(id || '').toLowerCase()));
  const catalogById = new Map<string, PickerToken>();
  for (const item of (Array.isArray(pickerCatalog) ? pickerCatalog : [])) {
    if (item && item.assetId) catalogById.set(String(item.assetId).toLowerCase(), item);
  }
  const favTokens = favIds
    .map((id) => catalogById.get(String(id || '').toLowerCase()))
    .filter(Boolean) as PickerToken[];
  return { favIds, favSet, catalogById, favTokens };
}

/**
 * 换币列表行：按链筛选 + 查询过滤 → 余额优先（USD 降序、余额降序）→ 截断。
 * 余额未知（null）不会排到有余额的行前面，也不会被写成 0。
 */
export function buildPickerRows({
  pickerCatalog = [],
  query = '',
  chainFilter = 'all',
  balanceFor = null,
  limit = PICKER_ROW_LIMIT
}: {
  pickerCatalog?: readonly PickerToken[] | null;
  query?: unknown;
  chainFilter?: string | null;
  balanceFor?: ((tok: PickerToken) => number | null) | null;
  limit?: number;
} = {}): TokenPickerRow[] {
  const q = normalizePickerQuery(query);
  const cf = chainFilter || 'all';
  const rows: TokenPickerRow[] = [];
  const list = Array.isArray(pickerCatalog) ? pickerCatalog : [];
  for (let catalogIdx = 0; catalogIdx < list.length; catalogIdx += 1) {
    const tok = list[catalogIdx];
    if (!tok) continue;
    if (cf !== 'all' && tok.blockchain !== cf) continue;
    if (!matchesTokenQuery(tok, q, SWAP_SEARCH_FIELDS)) continue;
    rows.push({
      tok,
      catalogIdx,
      bal: typeof balanceFor === 'function' ? balanceFor(tok) : null
    });
  }
  rows.sort((a, b) => {
    const posA = typeof a.bal === 'number' && a.bal > 0;
    const posB = typeof b.bal === 'number' && b.bal > 0;
    if (posA !== posB) return posA ? -1 : 1;
    if (posA && posB) {
      const usdA = a.bal! * (typeof a.tok.price === 'number' && a.tok.price > 0 ? a.tok.price : 0);
      const usdB = b.bal! * (typeof b.tok.price === 'number' && b.tok.price > 0 ? b.tok.price : 0);
      if (usdB !== usdA) return usdB - usdA;
      if (b.bal !== a.bal) return b.bal! - a.bal!;
    }
    return a.catalogIdx! - b.catalogIdx!;
  });
  const max = Number.isFinite(limit) && limit > 0 ? limit : PICKER_ROW_LIMIT;
  return rows.slice(0, max);
}

/**
 * 限价单侧选择器行：单链目录，查询字段不含 networkName，余额优先排序。
 */
export function buildLimitPickerRows({
  catalog = [],
  query = '',
  balanceFor = null
}: {
  catalog?: readonly PickerToken[] | null;
  query?: unknown;
  balanceFor?: ((tok: PickerToken) => number | null) | null;
} = {}): TokenPickerRow[] {
  const q = normalizePickerQuery(query);
  return (Array.isArray(catalog) ? catalog : [])
    .filter((tok) => tok && matchesTokenQuery(tok, q, LIMIT_SEARCH_FIELDS))
    .map((tok) => ({ tok, bal: typeof balanceFor === 'function' ? balanceFor(tok) : null }))
    .sort((a, b) => {
      const posA = typeof a.bal === 'number' && a.bal > 0;
      const posB = typeof b.bal === 'number' && b.bal > 0;
      if (posA !== posB) return posA ? -1 : 1;
      return (b.bal || 0) - (a.bal || 0);
    });
}

/** 是否需要触发 Solana 搜索联想（仅「全部/索拉纳」链且查询长度达标）。 */
export function shouldSearchDynamicSolTokens({ activeChain = 'all', query = '' }: { activeChain?: string; query?: unknown } = {}): boolean {
  const q = normalizePickerQuery(query);
  return (activeChain === 'all' || activeChain === 'sol') && q.length >= PICKER_SEARCH_MIN_CHARS;
}

/** 合并新的 Solana 搜索命中（去重、保留尾部 120 条）；返回新数组，不改入参。 */
export function mergeDynamicSolTokens({
  current = [],
  hits = [],
  limit = 120
}: {
  current?: readonly unknown[] | null;
  hits?: readonly unknown[] | null;
  limit?: number;
} = {}): unknown[] {
  const existing = new Set((Array.isArray(current) ? current : []).map((x) => String((x && (x as PickerToken).assetId) || '').toLowerCase()));
  const merged = [...(Array.isArray(current) ? current : [])];
  for (const h of Array.isArray(hits) ? hits : []) {
    if (h && (h as PickerToken).assetId && !existing.has(String((h as PickerToken).assetId).toLowerCase())) {
      existing.add(String((h as PickerToken).assetId).toLowerCase());
      merged.push(h);
    }
  }
  return merged.slice(-limit);
}
