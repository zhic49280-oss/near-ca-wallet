// Domain 层 · DApp 会话用的 NEAR 账户名规则（纯函数）。
// 只做「哪些账户名可用、怎么排序」的判定；真正的网络发现（fastnear / RPC）在 Infra。

const IMPLICIT_ACCOUNT_RE = /^[0-9a-f]{64}$/i;

/** 合法具名账户：非 64 位隐式地址、含点号、且以 .near/.tg 结尾或含点（兼容子账户）。 */
export function filterNamedNearAccounts(list: unknown): string[] {
  return (Array.isArray(list) ? list : [])
    .map((account) => String(account || '').trim().toLowerCase())
    .filter((account) => account && !IMPLICIT_ACCOUNT_RE.test(account) && (account.endsWith('.near') || account.endsWith('.tg') || account.includes('.')));
}

/** 多个来源合并：去重 + `.near` 优先 + 字典序（顺序稳定，可断言）。 */
export function mergeNearAccountLists(lists: unknown): string[] {
  const merged = new Set<string>();
  for (const list of Array.isArray(lists) ? lists : []) {
    for (const account of filterNamedNearAccounts(list)) merged.add(account);
  }
  return Array.from(merged).sort((a, b) => {
    const rank = (x: string): number => (x.endsWith('.near') ? 0 : (x.endsWith('.tg') ? 1 : 2));
    return rank(a) - rank(b) || a.localeCompare(b);
  });
}

/** 从钱包缓存里取已发现的具名账户（命中即用，无需再触网）。 */
export function pickCachedNearAccountName(list: unknown): { namedAccount: string; discovered: string[] } | null {
  const filtered = mergeNearAccountLists([list]);
  return filtered.length > 0 ? { namedAccount: filtered[0], discovered: filtered } : null;
}
