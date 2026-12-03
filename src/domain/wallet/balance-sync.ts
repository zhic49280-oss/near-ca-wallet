// Domain 层 · 多链余额同步的纯逻辑（零 DOM / 零网络 / 不 import Chains、UI、State）。
// 覆盖：并发刷新节流、质押仓位 TTL、.near 账户发现冷却、乐观扣款与回填对账、
// 余额变化对比与取整、失败链的降级显示（永远 `--`，绝不写 0）。
// 旧分片（ui-controller/040-balance-sync）只保留请求编排、DOM 与 renderAll。

export const BALANCE_PLACEHOLDER = '--';
export const STAKING_POSITIONS_TTL_MS = 120_000;
export const NEAR_DISCOVER_COOLDOWN_MS = 15_000;
export const PENDING_SPEND_TTL_MS = 90_000;
export const BALANCE_EPSILON = 1e-6;
export const BALANCE_DECIMALS = 8;

/** 乐观扣款结果（余额未知/无支出时调用方拿不到结果，不写余额）。 */
export interface OptimisticBalance {
  prevBal: number;
  spentTotal: number;
  nextBal: number;
}

/** 待确认支出记录（每钱包/每链一条，带 TTL）。 */
export interface PendingSpendEntry {
  txHash: string;
  prevBal: number;
  spentTotal: number;
  expiresAt: number;
}

/** 对账结果（balance 保持 liveBalance 的原始未知值，绝不把 null 当 0）。 */
export interface PendingBalanceDecision {
  balance: unknown;
  keepPending: boolean;
  reason: string;
}

/** 单链抓取结果归一化条目。 */
export interface ChainSyncItem {
  chain?: unknown;
  status?: string;
  required?: boolean;
}

/**
 * 刷新并发闸门（旧行为保持不变）：
 * - 同一钱包正在刷新且本次不是强制反馈刷新 → 直接跳过；
 * - 非反馈的跳过请求记一笔「刷完再补一次」，避免下拉刷新被静默丢弃；
 * - 换了钱包则允许并发（旧请求会被 generation 判定为 stale）。
 */
export function shouldSkipConcurrentRefresh({
  isRefreshing = false,
  isDifferentWallet = false,
  showFeedback = false,
  feedbackRefreshing = false
}: {
  isRefreshing?: boolean;
  isDifferentWallet?: boolean;
  showFeedback?: boolean;
  feedbackRefreshing?: boolean;
} = {}): { skip: boolean; queueAfter: boolean } {
  if (!isRefreshing || isDifferentWallet) return { skip: false, queueAfter: false };
  if (showFeedback && !feedbackRefreshing) return { skip: false, queueAfter: false };
  return { skip: true, queueAfter: !showFeedback };
}

/** 质押仓位：主动刷新、在 earn 页、或超过 TTL 才同步。 */
export function shouldSyncStakingPositions({
  now = Date.now(),
  lastSyncAt = 0,
  activeTab = '',
  showFeedback = false,
  ttlMs = STAKING_POSITIONS_TTL_MS
}: {
  now?: number;
  lastSyncAt?: unknown;
  activeTab?: string;
  showFeedback?: boolean;
  ttlMs?: number;
} = {}): boolean {
  if (showFeedback) return true;
  if (activeTab === 'earn') return true;
  return Number(now) - Number(lastSyncAt || 0) > Number(ttlMs);
}

/** .near 命名账户发现：未命名、有公钥、且冷却已过才允许发起（失败也要进冷却，避免打爆节点）。 */
export function shouldDiscoverNearAccount({
  namedAccount = '',
  publicKey = '',
  now = Date.now(),
  lastCheckedAt = 0,
  cooldownMs = NEAR_DISCOVER_COOLDOWN_MS,
  canDiscover = true
}: {
  namedAccount?: string;
  publicKey?: string;
  now?: number;
  lastCheckedAt?: unknown;
  cooldownMs?: number;
  canDiscover?: boolean;
} = {}): boolean {
  if (!canDiscover) return false;
  if (namedAccount) return false;
  if (!publicKey) return false;
  return Number(now) - Number(lastCheckedAt || 0) >= Number(cooldownMs);
}

/** 8 位小数取整；`mode` 支持 round / floor / ceil（向上向下取整用于“不可超发”的展示）。 */
export function roundBalance(value: unknown, { mode = 'round', decimals = BALANCE_DECIMALS }: { mode?: string; decimals?: number } = {}): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** Math.max(0, Number(decimals) || 0);
  if (mode === 'floor') return Math.floor(num * factor) / factor;
  if (mode === 'ceil') return Math.ceil(num * factor) / factor;
  return Number(num.toFixed(Math.max(0, Number(decimals) || 0)));
}

/** 余额变化方向（含极小值死区，避免浮点噪声被判成“变了”）。 */
export function compareBalanceDirection(prevValue: unknown, nextValue: unknown, epsilon: number = BALANCE_EPSILON): string {
  const prev = Number(prevValue);
  const next = Number(nextValue);
  if (!Number.isFinite(prev) || !Number.isFinite(next)) return 'unknown';
  const diff = next - prev;
  if (Math.abs(diff) <= Math.abs(Number(epsilon) || 0)) return 'same';
  return diff > 0 ? 'up' : 'down';
}

/**
 * 乐观扣款：发出交易后立刻按「金额 + 手续费」下调本地余额（不小于 0）。
 * 无有效支出时返回 null（调用方不应写余额）。
 */
export function computeOptimisticBalance({
  prevBalance,
  transferAmount,
  feeAmount = 0
}: {
  prevBalance?: unknown;
  transferAmount?: unknown;
  feeAmount?: unknown;
} = {}): OptimisticBalance | null {
  // 余额未知（从未同步）时不写乐观值：否则会用 0 冒充真实余额
  if (prevBalance === null || prevBalance === undefined || prevBalance === '') return null;
  const prevRaw = Number(prevBalance);
  const prevBal = Number.isFinite(prevRaw) ? prevRaw : 0;
  const amt = Number(transferAmount);
  const fee = Number(feeAmount);
  const spentTotal = (Number.isFinite(amt) && amt > 0 ? amt : 0) + (Number.isFinite(fee) && fee > 0 ? fee : 0);
  if (spentTotal <= 0) return null;
  return {
    prevBal,
    spentTotal,
    nextBal: Math.max(0, roundBalance(prevBal - spentTotal))
  };
}

/**
 * 拿链上余额时与乐观扣款对账（旧行为逐条钉住）：
 * 1. 无待确认记录 / 已过期 → 直接用链上值；
 * 2. 链上值已明显低于“旧余额 - 一半支出” → 视为已结算，用链上值并清掉记录；
 * 3. 链上值仍等于旧余额（节点还没索引 mempool）→ 继续显示乐观值并保留记录；
 * 4. 其他情况 → 采用链上值并清掉记录。
 */
export function reconcilePendingBalance({
  pending,
  now = Date.now(),
  liveBalance,
  epsilon = BALANCE_EPSILON
}: {
  pending?: PendingSpendEntry | null;
  now?: number;
  liveBalance?: unknown;
  epsilon?: number;
} = {}): PendingBalanceDecision {
  if (liveBalance === null || liveBalance === undefined || liveBalance === '') {
    // 抓取失败/未知：原样返回，绝不把 null 当成链上 0
    return { balance: liveBalance, keepPending: false, reason: 'invalidLive' };
  }
  const live = Number(liveBalance);
  if (!Number.isFinite(live)) return { balance: liveBalance, keepPending: false, reason: 'invalidLive' };
  if (!pending) return { balance: live, keepPending: false, reason: 'noPending' };
  if (Number(now) > Number(pending.expiresAt || 0)) return { balance: live, keepPending: false, reason: 'expired' };

  const prevBal = Number(pending.prevBal);
  const spentTotal = Number(pending.spentTotal);
  if (!Number.isFinite(prevBal) || !Number.isFinite(spentTotal)) {
    return { balance: live, keepPending: false, reason: 'invalidPending' };
  }
  const optimisticBal = Math.max(0, roundBalance(prevBal - spentTotal));
  const settledThreshold = prevBal - spentTotal * 0.5 + epsilon;
  // live 已经跌到“旧余额 - 一半支出”以下 → 说明链上已结算出这笔支出
  if (compareBalanceDirection(settledThreshold, live, epsilon) !== 'up') {
    return { balance: live, keepPending: false, reason: 'settled' };
  }
  if (compareBalanceDirection(live, prevBal, epsilon) === 'same') {
    return { balance: optimisticBal, keepPending: true, reason: 'staleNode' };
  }
  return { balance: live, keepPending: false, reason: 'liveWins' };
}

/** 待确认支出缓存（每钱包/每链一条，带 TTL）；旧分片持有单个实例。 */
export function createPendingSpendStore({
  ttlMs = PENDING_SPEND_TTL_MS,
  now = () => Date.now(),
  epsilon = BALANCE_EPSILON
}: { ttlMs?: number; now?: () => number; epsilon?: number } = {}): {
  record(input?: { walletId?: string; chain?: string; txHash?: unknown; prevBal?: unknown; spentTotal?: unknown }): PendingSpendEntry | null;
  get(walletId: string, chain: string): PendingSpendEntry | null;
  reconcile(input?: { walletId?: string; chain?: string; liveBalance?: unknown }): PendingBalanceDecision & { hadPending: boolean };
  size(): number;
  keys(): string[];
  clear(): void;
} {
  const entries = new Map<string, PendingSpendEntry>();
  const keyOf = (walletId: unknown, chain: string | undefined) => `${walletId}:${String(chain || '').toLowerCase()}`;
  return {
    record({ walletId, chain, txHash = '', prevBal, spentTotal }: { walletId?: string; chain?: string; txHash?: unknown; prevBal?: unknown; spentTotal?: unknown } = {}) {
      if (!walletId || !chain) return null;
      const entry = {
        txHash: String(txHash || ''),
        prevBal: Number(prevBal),
        spentTotal: Number(spentTotal),
        expiresAt: Number(now()) + Number(ttlMs)
      };
      entries.set(keyOf(walletId, chain), entry);
      return entry;
    },
    get(walletId: string, chain: string) {
      return entries.get(keyOf(walletId, chain)) || null;
    },
    reconcile({ walletId, chain, liveBalance }: { walletId?: string; chain?: string; liveBalance?: unknown } = {}) {
      const key = keyOf(walletId, chain);
      const pending = entries.get(key) || null;
      const decision = reconcilePendingBalance({ pending, now: now(), liveBalance, epsilon });
      if (pending && !decision.keepPending) entries.delete(key);
      return { ...decision, hadPending: Boolean(pending) };
    },
    size() {
      return entries.size;
    },
    keys() {
      return Array.from(entries.keys());
    },
    clear() {
      entries.clear();
    }
  };
}

/**
 * 链上余额展示文案：失败 / 未知 → `--`，绝不显示 0（0 只代表链上真的为零）。
 * `formatValue` 负责把真实数值格式化成本地化字符串。
 */
export function formatChainBalanceText({
  value,
  failed = false,
  formatValue = null,
  placeholder = BALANCE_PLACEHOLDER
}: {
  value?: unknown;
  failed?: boolean;
  formatValue?: ((value: number) => unknown) | null;
  placeholder?: string;
} = {}): string {
  if (failed) return placeholder;
  if (value === null || value === undefined) return placeholder;
  const num = Number(value);
  if (!Number.isFinite(num)) return placeholder;
  return typeof formatValue === 'function' ? String(formatValue(num)) : String(num);
}

/**
 * 单链抓取结果归一化：失败链只标记状态，不写 0；
 * 调用方只能在 `status === 'live'` 时写回钱包，其余保持旧值并显示占位符。
 */
export function normalizeFetchedChainBalance({
  chain = '',
  value = null,
  failed = false,
  formatValue = null
}: {
  chain?: string;
  value?: unknown;
  failed?: boolean;
  formatValue?: ((value: number) => unknown) | null;
} = {}): { chain: string; value: number | null; status: string; display: string } {
  if (failed) {
    return { chain, value: null, status: 'failed', display: formatChainBalanceText({ value: null, failed: true }) };
  }
  if (value === null || value === undefined) {
    return { chain, value: null, status: 'unknown', display: formatChainBalanceText({ value: null }) };
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return { chain, value: null, status: 'failed', display: formatChainBalanceText({ value: null, failed: true }) };
  }
  return { chain, value: num, status: 'live', display: formatChainBalanceText({ value: num, formatValue }) };
}

/**
 * 同步结果汇总：哪些必需链失败/未知（用于「部分链仍在后台同步中」提示与降级显示）。
 * `required` 为 false 的链（钱包没有该链地址）不参与任何判定。
 */
export function summarizeChainSync({ chains = [] }: { chains?: readonly ChainSyncItem[] | null } = {}): {
  pendingChains: string[];
  failedChains: string[];
  unknownChains: string[];
  anyTimedOut: boolean;
  liveCount: number;
  total: number;
} {
  const list = Array.isArray(chains) ? chains.filter((c) => c && c.required !== false) : [];
  const failedChains = list.filter((c) => c.status === 'failed').map((c) => String(c.chain || ''));
  const unknownChains = list.filter((c) => c.status === 'unknown').map((c) => String(c.chain || ''));
  const liveCount = list.filter((c) => c.status === 'live').length;
  return {
    pendingChains: [...failedChains, ...unknownChains],
    failedChains,
    unknownChains,
    anyTimedOut: failedChains.length > 0 || unknownChains.length > 0,
    liveCount,
    total: list.length
  };
}

/**
 * 软超时：多链并发的每条请求最多占用 `ms`，超时就按「本轮没有结果」降级（返回 null / timeoutValue），
 * 绝不把超时当 0 余额。`enabled: false`（后台静默刷新）时不加超时，保持原 promise。
 */
export function softCapPromise(
  promise: unknown,
  ms: unknown,
  { enabled = true, timeoutValue = null }: { enabled?: boolean; timeoutValue?: unknown } = {}
): Promise<unknown> {
  if (!enabled || typeof setTimeout !== 'function') return Promise.resolve(promise);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(tmr);
      resolve(value);
    };
    const tmr = setTimeout(() => finish(timeoutValue), Math.max(0, Number(ms) || 0));
    if (tmr && typeof (tmr as unknown as { unref?: () => void }).unref === 'function') (tmr as unknown as { unref: () => void }).unref();
    Promise.resolve(promise).then(finish, () => finish(timeoutValue));
  });
}

/** 质押指标缓存新鲜度：缺数据、超龄且当前不在加载中才需要重新拉取。 */
export function shouldRefreshStakingMetrics({
  pools = null,
  updatedAt = 0,
  loading = false,
  now = Date.now(),
  maxAgeMs = 300_000
}: {
  pools?: unknown;
  updatedAt?: unknown;
  loading?: boolean;
  now?: number;
  maxAgeMs?: number;
} = {}): boolean {
  if (loading) return false;
  if (!pools || !updatedAt) return true;
  return Number(now) - Number(updatedAt) > Number(maxAgeMs);
}

/**
 * 「缓存优先、缺失时读链」的余额解析（换绑 PRL/BTC 账户前的安全检查用）。
 * 缓存或链上值都拿不到时返回 null（调用方按“无法确认余额”处理，绝不返回 0 冒充）。
 */
export async function resolveCachedOrLiveBalance({
  cachedBalance = null,
  fetchLive = null,
  floor = 0
}: {
  cachedBalance?: unknown;
  fetchLive?: (() => Promise<{ formatted?: unknown } | null>) | null;
  floor?: number;
} = {}): Promise<number | null> {
  const cached = Number(cachedBalance);
  if (cachedBalance !== null && cachedBalance !== undefined && Number.isFinite(cached)) {
    return Math.max(floor, cached);
  }
  if (typeof fetchLive !== 'function') return null;
  const live = await fetchLive().catch(() => null);
  const formatted = live && live.formatted !== undefined ? Number(live.formatted) : NaN;
  if (!Number.isFinite(formatted)) return null;
  return Math.max(floor, formatted);
}
