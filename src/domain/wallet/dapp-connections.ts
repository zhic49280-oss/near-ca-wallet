// Domain 层 · DApp 书签/连接记录的纯规则（无 DOM、无 localStorage）。
//
// 连接键格式：`<walletId>:<namespace>:<origin>`，按钱包隔离（切换钱包不得看到他人授权）。
// 本模块只算「应该是什么」，落盘由 Infra（dapp-storage.mjs）完成，渲染由旧分片 235 完成。

/** 连接键解析结果。 */
export interface DappConnectionKeyParts {
  walletId: string;
  namespace: string;
  origin: string;
}

/** 两套连接集合（已连接 / 已显式断开）。 */
export interface DappConnectionSets {
  connected: Set<string>;
  disconnected: Set<string>;
}

/** 连接状态入参（允许只带部分集合）。 */
export interface DappConnectionStateLike {
  connected?: Set<string>;
  disconnected?: Set<string>;
}

/** 已连接来源的展示行。 */
export interface ConnectedOriginView {
  origin: string;
  host: string;
  badges: string;
}

/** 目录条目（只用到 url / chain 两个字段）。 */
export type DappCatalogLike = Record<string, unknown>;

export const DAPP_CONNECTION_NAMESPACES = Object.freeze(['evm', 'solana', 'near']);
const NAMESPACE_BADGES: Record<string, string> = Object.freeze({ evm: 'EVM', solana: 'SOL', near: 'NEAR' });
const CONNECTION_KEY_RE = /^([^:]+):(evm|solana|near):(.+)$/;

/** 解析连接键；脏数据（缺字段/未知命名空间）返回 null。 */
export function parseDappConnectionKey(entry: unknown): DappConnectionKeyParts | null {
  const str = String(entry || '').trim();
  const m = str.match(CONNECTION_KEY_RE);
  if (!m) return null;
  const walletId = m[1].trim();
  const namespace = m[2];
  const origin = m[3].trim();
  if (!walletId || !origin) return null;
  return { walletId, namespace, origin };
}

export function makeDappConnectionKey(walletId: unknown, namespace: unknown, origin: unknown): string {
  const wid = String(walletId || '').trim();
  const ns = String(namespace || '').trim().toLowerCase();
  const orig = String(origin || '').trim();
  if (!wid || !DAPP_CONNECTION_NAMESPACES.includes(ns) || !orig) return '';
  return `${wid}:${ns}:${orig}`;
}

/** 持久化列表归一：非法项丢弃、去重、稳定排序（书签/连接记录的唯一顺序口径）。 */
export function normalizeDappConnectionKeys(list: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const parsed = parseDappConnectionKey(entry);
    if (!parsed) continue;
    const key = makeDappConnectionKey(parsed.walletId, parsed.namespace, parsed.origin);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out.sort((a, b) => a.localeCompare(b));
}

/** 从持久化数组重建两套集合（已连接 / 已显式断开）。 */
export function createDappConnectionState({ connected = [], disconnected = [] }: { connected?: unknown; disconnected?: unknown } = {}): DappConnectionSets {
  return {
    connected: new Set(normalizeDappConnectionKeys(connected)),
    disconnected: new Set(normalizeDappConnectionKeys(disconnected))
  };
}

function toSets(state: DappConnectionStateLike | null | undefined): DappConnectionSets {
  return {
    connected: new Set(state && state.connected ? state.connected : []),
    disconnected: new Set(state && state.disconnected ? state.disconnected : [])
  };
}

/** 标记来源已连接：同时把它从「显式断开」名单里移除。返回新集合（不原地改）。 */
export function markOriginConnected(state: DappConnectionStateLike | null | undefined, key: unknown): DappConnectionSets {
  const next = toSets(state);
  if (!key) return next;
  next.disconnected.delete(key as string);
  next.connected.add(key as string);
  return next;
}

/** 标记来源已断开：从已连接移除并写入断开名单，避免下次启动被自动重连。 */
export function markOriginDisconnected(state: DappConnectionStateLike | null | undefined, key: unknown): DappConnectionSets {
  const next = toSets(state);
  if (!key) return next;
  next.connected.delete(key as string);
  next.disconnected.add(key as string);
  return next;
}

/** 断开某来源的全部命名空间（书签页「断开」按钮）。 */
export function disconnectOriginEverywhere(state: DappConnectionStateLike | null | undefined, walletId: unknown, origin: unknown): DappConnectionSets {
  let next = toSets(state);
  for (const ns of DAPP_CONNECTION_NAMESPACES) {
    next = markOriginDisconnected(next, makeDappConnectionKey(walletId, ns, origin));
  }
  return next;
}

/** 断开该钱包的全部来源。 */
export function disconnectWalletOrigins(state: DappConnectionStateLike | null | undefined, walletId: unknown): DappConnectionSets {
  const next = toSets(state);
  const wid = String(walletId || '').trim();
  if (!wid) return next;
  const prefix = `${wid}:`;
  for (const key of Array.from(next.connected)) {
    if (key.startsWith(prefix)) {
      next.connected.delete(key);
      next.disconnected.add(key);
    }
  }
  return next;
}

/** 删除钱包时清空它的全部连接/断开记录（两个集合都要清，否则残留键会污染新钱包）。 */
export function clearWalletConnections(state: DappConnectionStateLike | null | undefined, walletId: unknown): DappConnectionSets {
  const next = toSets(state);
  const wid = String(walletId || '').trim();
  if (!wid) return next;
  const prefix = `${wid}:`;
  for (const key of Array.from(next.connected)) {
    if (key.startsWith(prefix)) next.connected.delete(key);
  }
  for (const key of Array.from(next.disconnected)) {
    if (key.startsWith(prefix)) next.disconnected.delete(key);
  }
  return next;
}

export function isOriginConnected(state: DappConnectionStateLike | null | undefined, walletId: unknown, namespace: unknown, origin: unknown): boolean {
  return (state && state.connected ? state.connected : new Set<string>())
    .has(makeDappConnectionKey(walletId, namespace, origin));
}

export function isOriginDisconnected(state: DappConnectionStateLike | null | undefined, walletId: unknown, namespace: unknown, origin: unknown): boolean {
  return (state && state.disconnected ? state.disconnected : new Set<string>())
    .has(makeDappConnectionKey(walletId, namespace, origin));
}

/** 该钱包已连接的命名空间列表（签名授权裁决的唯一来源）。 */
export function connectedNamespacesFor(state: DappConnectionStateLike | null | undefined, walletId: unknown, origin: unknown): string[] {
  const out: string[] = [];
  for (const ns of DAPP_CONNECTION_NAMESPACES) {
    if (isOriginConnected(state, walletId, ns, origin)) out.push(ns);
  }
  return out;
}

/**
 * 书签页「已连接应用」列表：按来源聚合命名空间徽标，去重后按 host → origin 排序。
 * 徽标顺序固定 EVM → SOL → NEAR，保证渲染顺序可断言、不随 Set 插入顺序漂移。
 */
export function listConnectedOrigins(connectedSet: Iterable<string> | null | undefined, walletId: unknown): ConnectedOriginView[] {
  const wid = String(walletId || '').trim();
  if (!wid) return [];
  const byOrigin = new Map<string, Set<string>>();
  for (const entry of connectedSet || []) {
    const parsed = parseDappConnectionKey(entry);
    if (!parsed || parsed.walletId !== wid) continue;
    if (!byOrigin.has(parsed.origin)) byOrigin.set(parsed.origin, new Set());
    byOrigin.get(parsed.origin)?.add(parsed.namespace);
  }
  return Array.from(byOrigin.entries())
    .map(([origin, nsSet]) => {
      let host = origin;
      try { host = new URL(origin).hostname || origin; } catch (_) {}
      const badges = DAPP_CONNECTION_NAMESPACES.filter((ns) => nsSet.has(ns))
        .map((ns) => NAMESPACE_BADGES[ns])
        .join(' · ');
      return { origin, host, badges };
    })
    .sort((a, b) => (a.host === b.host ? a.origin.localeCompare(b.origin) : a.host.localeCompare(b.host)));
}

/** 目录筛选：chainFilter 为 ALL 时全量；按 url 去重（同一 DApp 只保留第一条）。 */
export function filterDappCatalog<T extends DappCatalogLike>(catalog: readonly T[] | null | undefined, chainFilter = 'ALL'): T[] {
  const filter = String(chainFilter || 'ALL');
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of Array.isArray(catalog) ? catalog : []) {
    if (!item || !item.url) continue;
    if (filter !== 'ALL' && String(item.chain || '') !== filter) continue;
    const url = String(item.url);
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(item);
  }
  return out;
}

/** 目录里是否已收录该来源（用于启动自动授权的白名单判定）。 */
export function isCatalogOrigin(rawUrl: unknown, catalog: readonly DappCatalogLike[] | null | undefined): boolean {
  let origin = '';
  try { origin = new URL(String(rawUrl || '')).origin; } catch (_) { return false; }
  if (!origin) return false;
  return (Array.isArray(catalog) ? catalog : []).some((item) => {
    try { return new URL(String(item && item.url ? item.url : '')).origin === origin; } catch (_) { return false; }
  });
}
