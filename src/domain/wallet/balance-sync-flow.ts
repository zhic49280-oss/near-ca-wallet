// Domain 层 · 多链余额刷新编排、乐观扣款对账、陈旧请求守卫与组合快照整形（零 DOM / 零网络 / 不 import UI、Chains、Infra）。
//
// 类型口径：金额与价格一律保持 number（与迁移前同一批十进制数值），本模块不做最小单位换算，
// 只做「读链上返回值 → 写入钱包字段 / 展示」的编排，因此精度与舍入路径零变化；
// 所有宿主副作用（DOM、State、Chains 抓取）仍由 ports 注入，Domain 保持纯编排。
import * as defaultBalanceSync from './balance-sync.mjs';
import * as defaultBalanceAggregate from './balances.ts';
import type {
  AppliedChainBalances,
  ApplyChainBalanceInput,
  BuildEvmTokenQueriesInput,
  BuildPriceIndexMapInput,
  BuildSolanaSplMintsInput,
  ChainSyncEntry,
  DexTokenLike,
  NormalizeChainFetchInput,
  NormalizedChainResult,
  PlanChainSyncTargetsInput,
  PriceIndexTokenLike,
  ResolveSymbolPriceInput,
  SettledEnvelope,
  SyncTarget,
  TokenQuery,
  WalletBalanceHost
} from './balances.ts';

export const DEFAULT_EVM_CHAIN_KEYS = Object.freeze([
  'eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'
]);
export const CHAIN_FETCH_TIMEOUT_MS = 3000;
export const PRICE_FETCH_TIMEOUT_MS = 2200;
export const STAKING_METRICS_MAX_AGE_MS = 300_000;
export const OPTIMISTIC_RECHECK_DELAYS_MS = Object.freeze([4000, 16000]);

/** 刷新流程持有的钱包形状（只声明本流程读写的字段，其余字段原样透传）。 */
export interface WalletLike extends WalletBalanceHost {
  nearNamedAccount?: string;
  nearAddress?: string;
  nearPublicKey?: string;
  solAddress?: string;
  evmAddress?: string;
  address?: string;
  btcAddress?: string;
  nearStakingPositions?: unknown;
  solStakingPositions?: unknown;
  evmStakingPositions?: unknown;
  discoveredNearAccounts?: unknown;
  _nearAccountChecked?: boolean;
}

/** 余额刷新运行时状态（薄壳层持有，Domain 纯逻辑推进）。 */
export interface BalanceSyncState {
  isRefreshing: boolean;
  feedbackRefreshing: boolean;
  refreshGen: number;
  refreshingWalletId: string | null;
  lastStakingPositionsSyncAt: number;
  nearDiscoverCooldown: Map<string, number>;
  pendingPostRefresh: boolean;
}

/** 符号价格索引缓存（避免每次查价重复遍历代币表）。 */
export interface PriceIndexCache {
  map: Map<string, number>;
  liveRef: readonly PriceIndexTokenLike[] | null;
  liveLen: number;
  solLen: number;
  updatedAt: number;
}

/** 同步汇总（balance-sync.summarizeChainSync 的返回形状）。 */
export interface SyncSummary {
  pendingChains: string[];
  failedChains: string[];
  unknownChains: string[];
  anyTimedOut: boolean;
  liveCount: number;
  total: number;
}

/** 带 `code` 的错误（旧实现直接给 Error 挂 code）。 */
export interface CodedError extends Error {
  code?: string;
}

/** 软超时包装函数签名（真实实现在 balance-sync.mjs）。 */
export type SoftCapFn = <T>(promise: Promise<T> | T, ms: number, opts?: { enabled?: boolean; timeoutValue?: unknown }) => Promise<T>;

/** balance-sync.mjs 的编排端口（本流程用到的子集）。 */
export interface BalanceSyncPort {
  shouldSkipConcurrentRefresh?: (input: {
    isRefreshing?: boolean;
    isDifferentWallet?: boolean;
    showFeedback?: boolean;
    feedbackRefreshing?: boolean;
  }) => { skip: boolean; queueAfter: boolean };
  shouldSyncStakingPositions?: (input: {
    now?: number;
    lastSyncAt?: number;
    activeTab?: string;
    showFeedback?: boolean;
    ttlMs?: number;
  }) => boolean;
  shouldDiscoverNearAccount?: (input: {
    namedAccount?: string;
    publicKey?: string;
    now?: number;
    lastCheckedAt?: number;
    cooldownMs?: number;
    canDiscover?: boolean;
  }) => boolean;
  summarizeChainSync?: (input: { chains?: readonly { chain: string; required: boolean; status: string }[] }) => SyncSummary;
  computeOptimisticBalance?: (input: { prevBalance?: unknown; transferAmount?: unknown; feeAmount?: number }) => {
    prevBal: number;
    spentTotal: number;
    nextBal: number;
  } | null;
  softCapPromise?: SoftCapFn;
}

/** balances.ts 的聚合端口（本流程用到的子集）。 */
export interface BalanceAggregatePort {
  buildPriceIndexMap?: (input: BuildPriceIndexMapInput) => Map<string, number>;
  resolveSymbolPrice?: (input: ResolveSymbolPriceInput) => number | null;
  buildSolanaSplMints?: (input: BuildSolanaSplMintsInput) => string[];
  buildEvmChainTokenQueries?: (input: BuildEvmTokenQueriesInput) => Record<string, TokenQuery[]>;
  planChainSyncTargets?: (input: PlanChainSyncTargetsInput) => SyncTarget[];
  normalizeChainFetchResult?: (input: NormalizeChainFetchInput) => NormalizedChainResult;
  applyChainBalanceResults?: (input: ApplyChainBalanceInput) => AppliedChainBalances;
  buildChainSyncEntries?: (input: { results?: readonly NormalizedChainResult[] | null }) => ChainSyncEntry[];
}

/** 余额抓取端口（Chains/Intents 注入；返回形状由 normalizeChainFetchResult 收敛）。 */
export interface IntentsPort {
  fetchNearNativeBalance?: (accountId: string) => Promise<unknown>;
  fetchNearNep141Balances?: (accountId: string) => Promise<unknown>;
  fetchLiveDefuseTokenPrices?: (opts: { useCache: boolean; onFastUpdate?: (partial: unknown) => void }) => Promise<unknown>;
}

export interface ContractsPort {
  fetchSolanaNativeAndSplBalances?: (solAddress: string, mints: readonly string[]) => Promise<unknown>;
  fetchPearlNativeBalance?: (address: string) => Promise<unknown>;
  fetchBitcoinNativeBalance?: (btcAddress: string) => Promise<unknown>;
  fetchEvmChainBalancesBatch?: (chain: string, evmAddress: string, queries: readonly TokenQuery[]) => Promise<unknown>;
  fetchEvmNativeAndErc20Balance?: (chain: string, evmAddress: string, contract: string | null, decimals: number) => Promise<unknown>;
  discoverNearAccountsByPublicKeyAsync?: (publicKey: string) => Promise<unknown>;
  ensureWalletSigningKeysAsync?: (wallet: WalletLike) => Promise<unknown>;
  fetchNearAccountStakingPositionsAsync?: (accountId: string) => Promise<unknown>;
  fetchSolanaAccountStakingPositionsAsync?: (solAddress: string) => Promise<unknown>;
  fetchEvmAccountStakingPositionsAsync?: (wallet: WalletLike) => Promise<unknown>;
}

/** 扇出执行器（并发受控；settle 把异常收敛成信封）。 */
export interface FanoutPort {
  settle?: (promise: Promise<unknown> | unknown) => Promise<SettledEnvelope>;
  run?: (list: readonly SyncTarget[], worker: (target: SyncTarget, index: number) => Promise<NormalizedChainResult>) => Promise<NormalizedChainResult[]>;
}

/** 刷新流程的宿主端口（DOM / State / Chains 抓取全部注入）。 */
export interface BalanceRefreshPorts {
  balanceSync?: BalanceSyncPort | null;
  balanceAggregate?: BalanceAggregatePort | null;
  now?: () => number;
  getActiveWallet?: () => WalletLike | null | undefined;
  getActiveWalletId?: () => string | null | undefined;
  getActiveTab?: () => string | null | undefined;
  onRefreshStart?: (info: { showFeedback: boolean; wallet: WalletLike }) => void;
  onQueuePostRefresh?: () => void;
  onProgressiveRender?: (wallet: WalletLike) => void;
  saveWalletsDebounced?: () => void;
  onHeaderUpdate?: () => void;
  onStakingUpdated?: () => void;
  onAddressesRederived?: (info: { isRefreshing: boolean }) => void;
  onPricesUpdated?: (prices: unknown) => void;
  onSyncComplete?: (info: { wallet: WalletLike; normalizedResults: NormalizedChainResult[] }) => void;
  onSyncSummary?: (info: { showFeedback: boolean; syncSummary: SyncSummary | null }) => void;
  onSyncError?: (info: { showFeedback: boolean; error: unknown }) => void;
  onRefreshFinally?: (info: { showFeedback: boolean; hadPending: boolean }) => void;
  setErc20?: (wallet: WalletLike, chain: string, contract: string, value: number) => void;
  reconcileChainBalance?: (wallet: WalletLike, chain: string, value: number) => number;
  ensureSigningKeys?: (wallet: WalletLike) => Promise<unknown> | unknown;
  intents?: IntentsPort;
  contracts?: ContractsPort;
  evmChainKeys?: readonly string[];
  dexTokensByChain?: Record<string, readonly DexTokenLike[] | undefined>;
  chainTimeoutMs?: number;
  priceTimeoutMs?: number;
  progressiveRenderMs?: number;
  fanout?: FanoutPort;
  fetchTarget?: (target: SyncTarget) => Promise<unknown> | unknown;
}

/** 刷新流程返回（ok=false 表示本轮失败；skipped 表示未执行；stale 表示被代际守卫丢弃）。 */
export interface BalanceRefreshResult {
  ok: boolean;
  skipped?: boolean;
  stale?: boolean;
  queueAfter?: boolean;
  reason?: string;
  syncSummary?: SyncSummary | null;
  results?: NormalizedChainResult[];
  error?: unknown;
}

/** 待确认支出仓储（infra 注入；Domain 只调用 reconcile/record）。 */
export interface PendingSpendStoreLike {
  reconcile: (input: { walletId: string; chain: string; liveBalance: number }) => { balance: unknown };
  record?: (input: { walletId: string; chain: string; txHash: string; prevBal: number; spentTotal: number }) => void;
}

/** 乐观扣款流程端口。 */
export interface OptimisticSpendPorts {
  syncCompat?: (wallet: WalletLike) => void;
  saveWallets?: () => void;
  onViewUpdate?: () => void;
  createRecheckFetcher?: (wallet: WalletLike, chainKey: string) => (() => Promise<unknown>) | null;
  canApplyRecheck?: (walletId: string) => boolean;
  recheckDelaysMs?: readonly number[];
}

/** 价格查询参数（缓存失效判定 + 建索引）。 */
export interface PriceQueryParams {
  liveTokens: readonly PriceIndexTokenLike[];
  coreTokens: readonly PriceIndexTokenLike[];
  dynamicSolTokens: readonly PriceIndexTokenLike[];
  dexTokensByChain: Record<string, readonly PriceIndexTokenLike[]>;
  pricesUpdatedAt: number;
  balanceAggregate: BalanceAggregatePort;
  symbol?: unknown;
}

/** 价格门面依赖的状态形状（UI state 只读子集）。 */
export interface BalanceSyncStateLike {
  liveTokens?: readonly PriceIndexTokenLike[];
  dynamicSolTokens?: readonly PriceIndexTokenLike[];
  pricesUpdatedAt?: number;
  lang?: string;
}

/** 价格门面依赖的代币表形状（registry 只读子集）。 */
export interface BalanceSyncTokenTable {
  UNIFIED_CORE_TOKENS?: readonly PriceIndexTokenLike[];
  DEX_CHAIN_TOKENS?: Record<string, readonly PriceIndexTokenLike[]>;
  TOKEN_ICON_MAP?: Record<string, string>;
  findTokenByAssetId?: (assetId: string, chain: string) => PriceIndexTokenLike | null;
}

/** 价格门面（旧 040 分片的薄包装）。 */
export interface BalanceSyncPriceFacade {
  reset: () => void;
  priceQueryParams: () => PriceQueryParams;
  rebuildPriceIndex: () => Map<string, number>;
  getSymbolPrice: (symbol: string) => number | null;
  getTokenUnitPrice: (token: PriceIndexTokenLike | null) => number | null;
  getSymbolIcon: (symbol: string) => string;
  getPoolIconUrl: (pool: PoolLike | null) => string;
  formatCompactTvlNum: (val: unknown) => string | null;
  formatPoolTvlDisplay: (pool: PoolLike | null) => string;
}

/** 池子展示所需的最小形状。 */
export interface PoolLike {
  icon?: string;
  inSymbol?: string;
  outSymbol?: string;
  tvlTokenAmount?: unknown;
  tvlUsd?: unknown;
  tvlText?: string;
}

/** 数组化守卫（与旧 `Array.isArray(x) ? x : []` 等价）。 */
function toArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** 端口调用守卫：非函数一律返回 undefined（与旧 `typeof ports[name] === 'function'` 等价）。 */
function invoke<A extends unknown[], R>(fn: ((...args: A) => R) | null | undefined, ...args: A): R | undefined {
  return typeof fn === 'function' ? fn(...args) : undefined;
}

/** 创建余额刷新运行时状态（供薄壳层持有，Domain 纯逻辑推进）。 */
export function createBalanceSyncState(): BalanceSyncState {
  return {
    isRefreshing: false,
    feedbackRefreshing: false,
    refreshGen: 0,
    refreshingWalletId: null,
    lastStakingPositionsSyncAt: 0,
    nearDiscoverCooldown: new Map(),
    pendingPostRefresh: false
  };
}

/** 创建符号价格缓存（避免每次查价重复遍历代币表）。 */
export function createPriceIndexCache(): PriceIndexCache {
  return { map: new Map(), liveRef: null, liveLen: -1, solLen: -1, updatedAt: -1 };
}

/** `rebuildPriceIndexCache` 入参。 */
export interface RebuildPriceIndexInput {
  liveTokens?: readonly PriceIndexTokenLike[] | null;
  coreTokens?: readonly PriceIndexTokenLike[] | null;
  dynamicSolTokens?: readonly PriceIndexTokenLike[] | null;
  dexTokensByChain?: Record<string, unknown> | null;
  pricesUpdatedAt?: number;
  balanceAggregate?: BalanceAggregatePort | null;
}

export function rebuildPriceIndexCache(cache: PriceIndexCache | null | undefined, {
  liveTokens = [],
  coreTokens = [],
  dynamicSolTokens = [],
  dexTokensByChain = {},
  pricesUpdatedAt = 0,
  balanceAggregate = defaultBalanceAggregate
}: RebuildPriceIndexInput = {}): Map<string, number> {
  const target = cache || createPriceIndexCache();
  const dexMap = dexTokensByChain && typeof dexTokensByChain === 'object' ? dexTokensByChain : {};
  const dexLists = (Object.values(dexMap) as unknown[]).map((list) => toArray<PriceIndexTokenLike>(list));
  const nextLive = toArray<PriceIndexTokenLike>(liveTokens);
  const nextSol = toArray<PriceIndexTokenLike>(dynamicSolTokens);
  target.map = balanceAggregate && typeof balanceAggregate.buildPriceIndexMap === 'function'
    ? balanceAggregate.buildPriceIndexMap({
      tokenLists: [nextLive, toArray<PriceIndexTokenLike>(coreTokens), nextSol, ...dexLists]
    })
    : new Map();
  target.liveRef = Array.isArray(liveTokens) ? liveTokens : null;
  target.liveLen = nextLive.length;
  target.solLen = nextSol.length;
  target.updatedAt = Number(pricesUpdatedAt || 0);
  return target.map;
}

export function resolveCachedSymbolPrice(cache: PriceIndexCache | null | undefined, params: RebuildPriceIndexInput & { symbol?: unknown; balanceAggregate?: BalanceAggregatePort | null } = {}): number | null {
  const { symbol, liveTokens = [], dynamicSolTokens = [], pricesUpdatedAt = 0, balanceAggregate = defaultBalanceAggregate } = params;
  const target = cache || createPriceIndexCache();
  const curLiveLen = Array.isArray(liveTokens) ? toArray(liveTokens).length : 0;
  const curSolLen = Array.isArray(dynamicSolTokens) ? toArray(dynamicSolTokens).length : 0;
  const curUpdatedAt = Number(pricesUpdatedAt || 0);
  const liveRef = Array.isArray(liveTokens) ? liveTokens : null;
  if (liveRef !== target.liveRef || curLiveLen !== target.liveLen || curSolLen !== target.solLen || curUpdatedAt !== target.updatedAt) {
    rebuildPriceIndexCache(target, params);
  }
  return balanceAggregate && typeof balanceAggregate.resolveSymbolPrice === 'function'
    ? balanceAggregate.resolveSymbolPrice({ index: target.map, symbol })
    : null;
}

/** `resolveTokenUnitPrice` 入参。 */
export interface ResolveTokenUnitPriceInput {
  token?: PriceIndexTokenLike | null;
  findTokenByAssetId?: ((assetId: string, chain: string) => PriceIndexTokenLike | null) | null;
  getSymbolPrice?: ((symbol: string) => number | null) | null;
}

export function resolveTokenUnitPrice({ token = null, findTokenByAssetId = null, getSymbolPrice = null }: ResolveTokenUnitPriceInput = {}): number | null {
  if (!token) return null;
  if (typeof token.price === 'number' && Number.isFinite(token.price) && token.price > 0) return token.price;
  if (typeof findTokenByAssetId === 'function' && token.assetId) {
    const fresh = findTokenByAssetId(token.assetId as string, (token.blockchain as string) || '');
    if (fresh && typeof fresh.price === 'number' && Number.isFinite(fresh.price) && fresh.price > 0) return fresh.price;
  }
  return typeof getSymbolPrice === 'function' ? getSymbolPrice(token.symbol as string) : null;
}

/** 代币表条目形状（图标查询用）。 */
export interface IconTokenLike extends PriceIndexTokenLike {
  logoURI?: string;
}

/** `resolveSymbolIconUrl` 入参。 */
export interface ResolveSymbolIconInput {
  symbol?: string | null;
  iconMap?: Record<string, string> | null;
  liveTokens?: readonly IconTokenLike[] | null;
}

export function resolveSymbolIconUrl({ symbol = '', iconMap = {}, liveTokens = [] }: ResolveSymbolIconInput = {}): string {
  const symUpper = String(symbol || '').trim().replace(/^\$/, '').toUpperCase();
  if (!symUpper) return '';
  if (iconMap && typeof iconMap === 'object' && iconMap[symUpper]) return iconMap[symUpper];
  const liveHit = Array.isArray(liveTokens)
    ? toArray<IconTokenLike>(liveTokens).find((item) => item && String(item.symbol || '').trim().toUpperCase() === symUpper && item.logoURI)
    : null;
  return (liveHit && liveHit.logoURI) || '';
}

export function resolvePoolIconUrl({ pool = null, iconMap = {}, liveTokens = [] }: { pool?: PoolLike | null; iconMap?: Record<string, string> | null; liveTokens?: readonly IconTokenLike[] | null } = {}): string {
  if (!pool) return '';
  return pool.icon || resolveSymbolIconUrl({ symbol: pool.outSymbol, iconMap, liveTokens }) || resolveSymbolIconUrl({ symbol: pool.inSymbol, iconMap, liveTokens }) || '';
}

export function formatCompactTvlNumber(val: unknown, lang = 'zh'): string | null {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (String(lang || '').toLowerCase().startsWith('en')) {
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return Math.round(n).toLocaleString('en-US');
  }
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString('en-US')}万`;
  return Math.round(n).toLocaleString('en-US');
}

export function formatPoolTvlDisplayText(pool: PoolLike | null, { lang = 'zh', getSymbolPrice = null }: { lang?: string; getSymbolPrice?: ((symbol?: string) => number | null) | null } = {}): string {
  if (!pool) return '--';
  if (typeof pool.tvlTokenAmount === 'number' && Number.isFinite(pool.tvlTokenAmount) && pool.tvlTokenAmount > 0) {
    let usdVal = (typeof pool.tvlUsd === 'number' && Number.isFinite(pool.tvlUsd) && pool.tvlUsd > 0) ? pool.tvlUsd : null;
    if (usdVal === null) {
      const symU = String(pool.inSymbol || '').toUpperCase();
      const px = (symU === 'USDC' || symU === 'USDT' || symU === 'USDE') ? 1.0 : (typeof getSymbolPrice === 'function' ? getSymbolPrice(pool.inSymbol) : null);
      if (typeof px === 'number' && Number.isFinite(px) && px > 0) usdVal = pool.tvlTokenAmount * px;
    }
    const cTok = formatCompactTvlNumber(pool.tvlTokenAmount, lang);
    if (cTok) {
      const cUsd = usdVal !== null ? formatCompactTvlNumber(usdVal, lang) : null;
      return cUsd ? `${cTok} ${pool.inSymbol} ($${cUsd})` : `${cTok} ${pool.inSymbol}`;
    }
  }
  return pool.tvlText || '--';
}

export function computePtrPullDistance(dy: unknown, maxPull = 68): number {
  const cleanDy = Number(dy);
  return (!Number.isFinite(cleanDy) || cleanDy <= 0) ? 0 : maxPull * (1 - Math.exp(-cleanDy / 72));
}

function defaultSettle(promise: Promise<unknown> | unknown): Promise<SettledEnvelope> {
  return Promise.resolve(promise).then((value) => ({ ok: true, value }), (error: unknown) => ({ ok: false, error }));
}

/** `fetchChainBalanceTarget` 入参。 */
export interface FetchChainBalanceTargetInput {
  target?: Partial<SyncTarget> | null;
  wallet?: WalletLike | null;
  nearAccountId?: string;
  intents?: IntentsPort;
  contracts?: ContractsPort;
}

/** 根据计划目标分派到对应链余额抓取端口（失败保持 reject，由 fanout.settle 整形）。 */
export function fetchChainBalanceTarget({ target, wallet, nearAccountId, intents = {}, contracts = {} }: FetchChainBalanceTargetInput = {}): Promise<unknown> | unknown {
  const w = wallet || {};
  const tgt: Partial<SyncTarget> = target || {};
  switch (tgt.kind) {
    case 'nearNative': return intents.fetchNearNativeBalance!(nearAccountId as string);
    case 'nearNep141': return intents.fetchNearNep141Balances!(nearAccountId as string);
    case 'solana': return contracts.fetchSolanaNativeAndSplBalances!(w.solAddress as string, (tgt.mints || []) as readonly string[]);
    case 'prl': return contracts.fetchPearlNativeBalance!(w.address as string);
    case 'btc': return contracts.fetchBitcoinNativeBalance!(w.btcAddress as string);
    case 'evm': {
      const qList = (tgt.queries || []) as readonly TokenQuery[];
      return typeof contracts.fetchEvmChainBalancesBatch === 'function'
        ? contracts.fetchEvmChainBalancesBatch(tgt.chain as string, w.evmAddress as string, qList)
        : contracts.fetchEvmNativeAndErc20Balance!(tgt.chain as string, w.evmAddress as string, qList[0]?.contract || null, qList[0]?.decimals || 18);
    }
    default:
      return Promise.reject(Object.assign(new Error(`unsupported balance target: ${tgt.kind}`), { code: 'INVALID_TARGET' }));
  }
}

/** 质押仓位抓取（TTL 内只同步一次；陈旧代际不写回）。 */
interface StakingFetchInput {
  wallet: WalletLike;
  nearAccountId?: string;
  contracts?: ContractsPort;
  isStaleRefresh: () => boolean;
  saveWalletsDebounced?: () => void;
  onStakingUpdated?: () => void;
}

function dispatchStakingPositionFetches({ wallet, nearAccountId, contracts, isStaleRefresh, saveWalletsDebounced, onStakingUpdated }: StakingFetchInput): void {
  if (!contracts) return;
  const applyPositions = (field: string, list: unknown): void => {
    if (isStaleRefresh() || !Array.isArray(list)) return;
    wallet[field] = list;
    if (typeof saveWalletsDebounced === 'function') saveWalletsDebounced();
    if (typeof onStakingUpdated === 'function') onStakingUpdated();
  };
  if (nearAccountId && typeof contracts.fetchNearAccountStakingPositionsAsync === 'function') {
    Promise.resolve().then(() => contracts.fetchNearAccountStakingPositionsAsync!(nearAccountId)).then((list) => applyPositions('nearStakingPositions', list)).catch(() => {});
  }
  if (wallet.solAddress && typeof contracts.fetchSolanaAccountStakingPositionsAsync === 'function') {
    Promise.resolve().then(() => contracts.fetchSolanaAccountStakingPositionsAsync!(wallet.solAddress as string)).then((list) => applyPositions('solStakingPositions', list)).catch(() => {});
  }
  if (wallet.evmAddress && typeof contracts.fetchEvmAccountStakingPositionsAsync === 'function') {
    Promise.resolve().then(() => contracts.fetchEvmAccountStakingPositionsAsync!(wallet)).then((list) => applyPositions('evmStakingPositions', list)).catch(() => {});
  }
}

/**
 * 多链余额刷新全流程编排：
 * - 并发闸门（后台静默同步绝不阻塞用户下拉/手动刷新）
 * - 代际与钱包切换陈旧请求守卫（stale-request guard）
 * - .near 命名账户非阻塞发现与重新派生自愈
 * - 质押仓位 TTL 同步 + 实时价格软超时 + 扇出受控多链抓取 + 乐观扣款对账
 * - 失败链绝不写入 0（保持 null / --）
 */
export async function runBalanceRefreshFlow({ state, showFeedback = false, ports = {} }: { state?: BalanceSyncState | null; showFeedback?: boolean; ports?: BalanceRefreshPorts } = {}): Promise<BalanceRefreshResult> {
  const syncState = state || createBalanceSyncState();
  const syncDomain: BalanceSyncPort = ports.balanceSync || (defaultBalanceSync as BalanceSyncPort);
  const aggDomain: BalanceAggregatePort = ports.balanceAggregate || (defaultBalanceAggregate as BalanceAggregatePort);
  const now = typeof ports.now === 'function' ? ports.now : () => Date.now();
  const wallet = invoke(ports.getActiveWallet) || null;
  if (!wallet) return { ok: false, skipped: true, reason: 'NO_WALLET' };

  const isDifferentWallet = Boolean(syncState.refreshingWalletId && syncState.refreshingWalletId !== wallet.id);
  const gate = syncDomain.shouldSkipConcurrentRefresh!({
    isRefreshing: syncState.isRefreshing, isDifferentWallet, showFeedback: Boolean(showFeedback), feedbackRefreshing: syncState.feedbackRefreshing
  });
  if (gate.skip) {
    if (gate.queueAfter) { syncState.pendingPostRefresh = true; invoke(ports.onQueuePostRefresh); }
    return { ok: true, skipped: true, queueAfter: Boolean(gate.queueAfter) };
  }

  syncState.isRefreshing = true;
  syncState.refreshingWalletId = wallet.id ?? null;
  if (showFeedback) syncState.feedbackRefreshing = true;
  const gen = ++syncState.refreshGen;
  const targetWalletId = wallet.id;
  const getActiveId = typeof ports.getActiveWalletId === 'function' ? ports.getActiveWalletId : () => wallet.id;
  const isStaleRefresh = (): boolean => gen !== syncState.refreshGen || getActiveId() !== targetWalletId;

  // 同步阶段立即通知 UI 禁用刷新按钮与展示 PTR 态（不能放到 await 之后）
  invoke(ports.onRefreshStart, { showFeedback: Boolean(showFeedback), wallet });

  let progRenderTimer: ReturnType<typeof setTimeout> | null = null;
  const clearProgTimer = (): void => { if (progRenderTimer) { clearTimeout(progRenderTimer); progRenderTimer = null; } };
  const scheduleProgressiveRender = (): void => {
    if (isStaleRefresh() || progRenderTimer || typeof setTimeout !== 'function') return;
    progRenderTimer = setTimeout(() => {
      progRenderTimer = null;
      if (!isStaleRefresh()) invoke(ports.onProgressiveRender, wallet);
    }, Number(ports.progressiveRenderMs) || 250);
  };

  try {
    const intents = ports.intents || {};
    const contracts = ports.contracts || {};
    const ensureKeys = typeof ports.ensureSigningKeys === 'function'
      ? () => ports.ensureSigningKeys!(wallet)
      : () => (typeof contracts.ensureWalletSigningKeysAsync === 'function' ? contracts.ensureWalletSigningKeysAsync(wallet) : Promise.resolve());

    const hasExistingAddresses = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.solAddress && wallet.evmAddress);
    if (hasExistingAddresses) Promise.resolve(ensureKeys()).catch(() => {});
    else {
      await Promise.resolve(ensureKeys()).catch(() => {});
      if (isStaleRefresh()) return { ok: true, stale: true };
    }

    const nearAccountId = wallet.nearNamedAccount || wallet.nearAddress || '';
    const initialSolAddr = String(wallet.solAddress || '');
    const initialEvmAddr = String(wallet.evmAddress || '');

    // 非阻塞发现 .near 命名账户（失败/空值进冷却，绝不永久锁死）
    let discoveredNamedAccount: string | null = null;
    const nearCheckKey = String(wallet.id || wallet.nearPublicKey || '');
    const canDiscover = typeof contracts.discoverNearAccountsByPublicKeyAsync === 'function';
    if (canDiscover && syncDomain.shouldDiscoverNearAccount!({
      namedAccount: wallet.nearNamedAccount, publicKey: wallet.nearPublicKey, now: now(), lastCheckedAt: syncState.nearDiscoverCooldown.get(nearCheckKey) || 0
    })) {
      syncState.nearDiscoverCooldown.set(nearCheckKey, now());
      contracts.discoverNearAccountsByPublicKeyAsync!(wallet.nearPublicKey as string).then((discovered) => {
        const found = toArray<unknown>(discovered);
        if (found.length === 0) { syncState.nearDiscoverCooldown.set(nearCheckKey, now()); return; }
        syncState.nearDiscoverCooldown.delete(nearCheckKey);
        if (isStaleRefresh()) return;
        discoveredNamedAccount = found[0] as string;
        wallet.nearNamedAccount = found[0] as string;
        wallet.discoveredNearAccounts = discovered;
        wallet._nearAccountChecked = true;
        Promise.resolve(ensureKeys()).then(() => {
          if (!isStaleRefresh() && (String(wallet.solAddress || '') !== initialSolAddr || String(wallet.evmAddress || '') !== initialEvmAddr)) {
            if (syncState.isRefreshing) { syncState.pendingPostRefresh = true; invoke(ports.onQueuePostRefresh); }
            invoke(ports.onAddressesRederived, { isRefreshing: syncState.isRefreshing });
          }
        }).catch(() => {});
        invoke(ports.saveWalletsDebounced);
        invoke(ports.onHeaderUpdate);
        if (typeof intents.fetchNearNativeBalance === 'function') {
          intents.fetchNearNativeBalance(wallet.nearNamedAccount).then((v) => {
            if (!isStaleRefresh() && typeof v === 'number' && Number.isFinite(v)) {
              if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
              wallet.nativeBalances.near = v;
              scheduleProgressiveRender();
            }
          }).catch(() => {});
        }
        if (typeof intents.fetchNearNep141Balances === 'function') {
          intents.fetchNearNep141Balances(wallet.nearNamedAccount).then((map) => {
            if (!isStaleRefresh() && map && typeof map === 'object') { wallet.nearNep141Balances = { ...(map as Record<string, unknown>) }; scheduleProgressiveRender(); }
          }).catch(() => {});
        }
        if (typeof contracts.fetchNearAccountStakingPositionsAsync === 'function') {
          contracts.fetchNearAccountStakingPositionsAsync(wallet.nearNamedAccount).then((list) => {
            if (!isStaleRefresh() && Array.isArray(list)) { wallet.nearStakingPositions = list; invoke(ports.saveWalletsDebounced); invoke(ports.onStakingUpdated); }
          }).catch(() => {});
        }
      }).catch(() => { syncState.nearDiscoverCooldown.set(nearCheckKey, now()); });
    }

    const evmChainKeys = Array.isArray(ports.evmChainKeys) && ports.evmChainKeys.length > 0 ? ports.evmChainKeys : DEFAULT_EVM_CHAIN_KEYS;
    const dexTokensByChain = ports.dexTokensByChain && typeof ports.dexTokensByChain === 'object' ? ports.dexTokensByChain : {};
    const solMints = aggDomain.buildSolanaSplMints!({ tokens: toArray<DexTokenLike>(dexTokensByChain.sol) });
    const evmBatchQueriesByChain = aggDomain.buildEvmChainTokenQueries!({ chainKeys: evmChainKeys, dexTokensByChain });

    const activeTab = invoke(ports.getActiveTab) || '';
    if (syncDomain.shouldSyncStakingPositions!({ now: now(), lastSyncAt: syncState.lastStakingPositionsSyncAt, activeTab: activeTab as string, showFeedback: Boolean(showFeedback) })) {
      syncState.lastStakingPositionsSyncAt = now();
      dispatchStakingPositionFetches({
        wallet, nearAccountId, contracts, isStaleRefresh,
        saveWalletsDebounced: ports.saveWalletsDebounced, onStakingUpdated: ports.onStakingUpdated
      });
    }

    const chainTimeoutMs = Number(ports.chainTimeoutMs) || CHAIN_FETCH_TIMEOUT_MS;
    const priceTimeoutMs = Number(ports.priceTimeoutMs) || PRICE_FETCH_TIMEOUT_MS;
    const softCap = <T>(promise: Promise<T> | T, ms: number, extra: { timeoutValue?: unknown } = {}): Promise<T> =>
      (syncDomain.softCapPromise as SoftCapFn)(promise, ms, { enabled: Boolean(showFeedback), ...extra });

    const targets = aggDomain.planChainSyncTargets!({
      nearAccountId, solAddress: wallet.solAddress, evmAddress: wallet.evmAddress, prlAddress: wallet.address, btcAddress: wallet.btcAddress,
      evmChainKeys, evmQueriesByChain: evmBatchQueriesByChain, solMints,
      canFetch: {
        nearNative: typeof intents.fetchNearNativeBalance === 'function',
        nearNep141: typeof intents.fetchNearNep141Balances === 'function',
        prl: typeof contracts.fetchPearlNativeBalance === 'function',
        btc: typeof contracts.fetchBitcoinNativeBalance === 'function'
      }
    });

    const isTargetAddressCurrent = (target: SyncTarget): boolean => {
      if (target.kind === 'evm') return String(wallet.evmAddress || '') === initialEvmAddr;
      if (target.kind === 'solana') return String(wallet.solAddress || '') === initialSolAddr;
      return true;
    };
    const nearDiscoveryGatePassed = (): boolean => !discoveredNamedAccount || nearAccountId === discoveredNamedAccount;

    const pricesPromise: Promise<unknown> = typeof intents.fetchLiveDefuseTokenPrices === 'function'
      ? softCap(
        intents.fetchLiveDefuseTokenPrices({
          useCache: !showFeedback,
          onFastUpdate: (partialRes: unknown) => {
            if (!isStaleRefresh() && Array.isArray(partialRes) && partialRes.length > 0) {
              invoke(ports.onPricesUpdated, partialRes);
              scheduleProgressiveRender();
            }
          }
        }).then((res) => {
          if (!isStaleRefresh() && Array.isArray(res)) { invoke(ports.onPricesUpdated, res); scheduleProgressiveRender(); }
          return res;
        }).catch(() => null),
        priceTimeoutMs
      )
      : Promise.resolve(null);

    const fanout: FanoutPort = ports.fanout || {
      settle: defaultSettle,
      run: (list, worker) => Promise.all(toArray<SyncTarget>(list).map((t, i) => worker(t, i)))
    };
    const settle = typeof fanout.settle === 'function' ? fanout.settle : defaultSettle;
    const fetchTarget = typeof ports.fetchTarget === 'function'
      ? ports.fetchTarget
      : (target: SyncTarget) => fetchChainBalanceTarget({ target, wallet, nearAccountId, intents, contracts });

    const normalizedResults = await fanout.run!(targets, async (target) => {
      const settled = await softCap(settle(fetchTarget(target)), chainTimeoutMs, {
        timeoutValue: { ok: false, error: { code: 'TIMEOUT', message: 'balance fetch timed out' } }
      });
      const normalized = aggDomain.normalizeChainFetchResult!({ target, result: settled });
      const nearChainsAllowed = target.chain !== 'near' || nearDiscoveryGatePassed();
      if (!isStaleRefresh() && nearChainsAllowed && isTargetAddressCurrent(target)) {
        const applied = aggDomain.applyChainBalanceResults!({
          wallet, results: [normalized],
          setErc20: (chain, contract, value) => { invoke(ports.setErc20, wallet, chain, contract, value); },
          reconcileChainBalance: (chain, value) => (typeof ports.reconcileChainBalance === 'function' ? ports.reconcileChainBalance(wallet, chain, value) : value)
        });
        if (applied.appliedChains.length > 0) scheduleProgressiveRender();
      }
      return normalized;
    });

    const pricesRes = await pricesPromise;
    clearProgTimer();
    if (isStaleRefresh()) return { ok: true, stale: true };

    if (Array.isArray(pricesRes)) invoke(ports.onPricesUpdated, pricesRes);
    invoke(ports.onSyncComplete, { wallet, normalizedResults });

    const syncSummary = syncDomain.summarizeChainSync!({ chains: aggDomain.buildChainSyncEntries!({ results: normalizedResults }) });
    invoke(ports.onSyncSummary, { showFeedback: Boolean(showFeedback), syncSummary });
    return { ok: true, stale: false, syncSummary, results: normalizedResults };
  } catch (error) {
    clearProgTimer();
    invoke(ports.onSyncError, { showFeedback: Boolean(showFeedback), error });
    return { ok: false, error };
  } finally {
    clearProgTimer();
    if (gen === syncState.refreshGen) {
      syncState.isRefreshing = false;
      syncState.feedbackRefreshing = false;
      syncState.refreshingWalletId = null;
      const hadPending = Boolean(syncState.pendingPostRefresh);
      syncState.pendingPostRefresh = false;
      invoke(ports.onRefreshFinally, { showFeedback: Boolean(showFeedback), hadPending });
    }
  }
}

export function reconcileWalletChainBalance({ pendingSpendStore, wallet, chainKey, liveBalance }: {
  pendingSpendStore?: PendingSpendStoreLike | null;
  wallet?: WalletLike | null;
  chainKey?: string;
  liveBalance?: unknown;
} = {}): unknown {
  if (!wallet || !wallet.id || !pendingSpendStore) return liveBalance;
  return pendingSpendStore.reconcile({ walletId: wallet.id, chain: chainKey as string, liveBalance: liveBalance as number }).balance;
}

/** 乐观扣款与对账回查编排：立即扣减本地余额并记录待确认支出，按需调度后台复核。 */
export function runOptimisticChainSpendFlow({
  wallet, chainKey, transferAmount, feeAmount = 0, txHash = '',
  pendingSpendStore, balanceSync = defaultBalanceSync as BalanceSyncPort, ports = {}
}: {
  wallet?: WalletLike | null;
  chainKey?: string;
  transferAmount?: unknown;
  feeAmount?: number;
  txHash?: string;
  pendingSpendStore?: PendingSpendStoreLike | null;
  balanceSync?: BalanceSyncPort;
  ports?: OptimisticSpendPorts;
} = {}): { prevBal: number; spentTotal: number; nextBal: number } | null {
  if (!wallet || !wallet.id || !chainKey) return null;
  const ck = String(chainKey).toLowerCase();
  if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
  const optimistic = balanceSync.computeOptimisticBalance!({
    prevBalance: wallet.nativeBalances[ck], transferAmount, feeAmount
  });
  if (!optimistic) return null;
  const { prevBal, spentTotal, nextBal } = optimistic;
  wallet.nativeBalances[ck] = nextBal;
  if (typeof ports.syncCompat === 'function') ports.syncCompat(wallet);
  if (pendingSpendStore && typeof pendingSpendStore.record === 'function') {
    pendingSpendStore.record({ walletId: wallet.id, chain: ck, txHash, prevBal, spentTotal });
  }
  if (typeof ports.saveWallets === 'function') ports.saveWallets();
  if (typeof ports.onViewUpdate === 'function') ports.onViewUpdate();

  const fetcher = typeof ports.createRecheckFetcher === 'function' ? ports.createRecheckFetcher(wallet, ck) : null;
  if (typeof fetcher === 'function') {
    const delays = Array.isArray(ports.recheckDelaysMs) ? ports.recheckDelaysMs : OPTIMISTIC_RECHECK_DELAYS_MS;
    for (const delayMs of delays) {
      const tm = setTimeout(async () => {
        if (typeof ports.canApplyRecheck === 'function' && !ports.canApplyRecheck(wallet.id as string)) return;
        const res = await fetcher().catch(() => null);
        const resRec = res && typeof res === 'object' ? (res as Record<string, unknown>) : {};
        const liveBal = res && typeof resRec.formatted === 'number' ? resRec.formatted : null;
        if (liveBal !== null && Number.isFinite(liveBal)) {
          wallet.nativeBalances![ck] = reconcileWalletChainBalance({
            pendingSpendStore, wallet, chainKey: ck, liveBalance: liveBal
          }) as number;
          if (typeof ports.syncCompat === 'function') ports.syncCompat(wallet);
          if (typeof ports.onViewUpdate === 'function') ports.onViewUpdate();
        }
      }, delayMs);
      const tmRef = tm as unknown as { unref?: () => void };
      if (tm && typeof tmRef.unref === 'function') tmRef.unref();
    }
  }
  return { prevBal, spentTotal, nextBal };
}

/**
 * 价格 / 图标 / TVL 展示外观（迁移自 legacy/modules/balance-sync.mjs 的薄包装）。
 * 状态与代币表由调用方注入（Domain 不 import UI / State），价格索引缓存对象由本工厂持有；
 * 与旧实现同口径：缺价返回 null（UI 显示 --），绝不写 0 冒充行情。
 */
export function createBalanceSyncPriceFacade({ getState = () => ({}), getTokens = () => ({}) }: {
  getState?: () => BalanceSyncStateLike | null | undefined;
  getTokens?: () => BalanceSyncTokenTable | null | undefined;
} = {}): BalanceSyncPriceFacade {
  const cache = createPriceIndexCache();
  const state = (): BalanceSyncStateLike => getState() || {};
  const tokens = (): BalanceSyncTokenTable => getTokens() || {};
  const queryParams = (): PriceQueryParams => ({
    liveTokens: toArray<PriceIndexTokenLike>(state().liveTokens),
    coreTokens: toArray<PriceIndexTokenLike>(tokens().UNIFIED_CORE_TOKENS),
    dynamicSolTokens: toArray<PriceIndexTokenLike>(state().dynamicSolTokens),
    dexTokensByChain: tokens().DEX_CHAIN_TOKENS || {},
    pricesUpdatedAt: state().pricesUpdatedAt || 0,
    balanceAggregate: defaultBalanceAggregate as BalanceAggregatePort
  });
  const symbolPrice = (symbol?: string): number | null => resolveCachedSymbolPrice(cache, { symbol, ...queryParams() });
  const findTokenByAssetId = (assetId: string, chain: string): PriceIndexTokenLike | null => {
    const table = tokens();
    return typeof table.findTokenByAssetId === 'function' ? table.findTokenByAssetId(assetId, chain) : null;
  };
  return {
    reset(): void {
      cache.map = new Map();
      cache.liveRef = null;
      cache.liveLen = -1;
      cache.solLen = -1;
      cache.updatedAt = -1;
    },
    priceQueryParams: queryParams,
    rebuildPriceIndex: () => rebuildPriceIndexCache(cache, queryParams()),
    getSymbolPrice: symbolPrice,
    getTokenUnitPrice: (tok) => resolveTokenUnitPrice({ token: tok, findTokenByAssetId, getSymbolPrice: symbolPrice }),
    getSymbolIcon: (symbol) => resolveSymbolIconUrl({ symbol, iconMap: tokens().TOKEN_ICON_MAP, liveTokens: state().liveTokens }),
    getPoolIconUrl: (pool) => resolvePoolIconUrl({ pool, iconMap: tokens().TOKEN_ICON_MAP, liveTokens: state().liveTokens }),
    formatCompactTvlNum: (val) => formatCompactTvlNumber(val, state().lang),
    formatPoolTvlDisplay: (pool) => formatPoolTvlDisplayText(pool, { lang: state().lang, getSymbolPrice: symbolPrice })
  };
}
