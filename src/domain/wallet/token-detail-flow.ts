// Domain 层 · 代币详情多链聚合视图模型、赚币池匹配、操作计划、历史拉取编排与自动同步控制器（零 DOM / 零 Infra）。
import { PRIMARY_CHAIN_BY_DEFAULT_SYMBOL } from './token-list-tables.mjs';
import { getExplorerAddressUrl, defaultT, defaultFormatBal, formatActivityTime, formatRelativeActivityTime, formatTxConfirmBadgeText, resolveTxDisplayParts } from './token-detail-format.ts';
import { getMergedTokenHistoryItems } from './token-detail-history.ts';
import type { TokenDetailEntryLike, TokenDetailGroupLike, TokenHistoryItem } from './token-detail-history.ts';

const EVM_RECEIVE_CHAINS = new Set(['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc']);
const defaultFormatUsd = (v: unknown): string => (Number.isFinite(Number(v)) ? `$${Number(v).toFixed(2)}` : '--');
const defaultFormatPrice = (v: unknown): string => (Number.isFinite(Number(v)) && Number(v) > 0 ? `$${Number(v)}` : '--');

/** 代币详情弹窗运行时状态（薄壳层持有，Domain 纯逻辑推进）。 */
export interface TokenDetailState {
  symbolKey: string;
  chainFilter: string;
  historyLoading: boolean;
  historyPartialUnavailable: boolean;
  historyItems: unknown[];
  fetchSeq: number;
}

/** 链元信息（短名/全名由调用方注入）。 */
export interface ChainMetaLike {
  shortName?: unknown;
  name?: unknown;
  [key: string]: unknown;
}

/** 赚币池展示行。 */
export type EarnPoolView = Record<string, unknown>;

/** 历史预览面板 props（空态分支只带基础字段，与旧实现同形）。 */
export interface TokenDetailHistoryProps {
  items: TokenHistoryItem[];
  symKey: string;
  loading: boolean;
  partialUnavailable: boolean;
  isEn: boolean;
  resolveTxDisplayParts?: typeof resolveTxDisplayParts;
  formatRelativeActivityTime?: typeof formatRelativeActivityTime;
  formatActivityTime?: typeof formatActivityTime;
  formatTxConfirmBadgeText?: typeof formatTxConfirmBadgeText;
  getChainMeta?: (bc: unknown) => ChainMetaLike | null;
}

/** 代币详情视图模型依赖（全部可注入，缺省走默认格式化）。 */
export interface TokenDetailDeps {
  formatBal?: (val: unknown, dp?: number) => string;
  formatUsd?: (val: unknown) => string;
  formatTokenPrice?: (val: unknown) => string;
  getChainMeta?: (chain: unknown) => ChainMetaLike | null;
  isValidHttpsUrl?: (url: unknown) => boolean;
  getRecipient?: (wallet: unknown, chain: unknown) => unknown;
  getPoolCategoryMeta?: (pool: unknown) => unknown;
  getPoolIconUrl?: (pool: unknown) => unknown;
  formatPoolApyText?: (pool: unknown) => string;
  resolveTxDisplayParts?: typeof resolveTxDisplayParts;
  formatRelativeActivityTime?: typeof formatRelativeActivityTime;
  formatActivityTime?: typeof formatActivityTime;
  formatTxConfirmBadgeText?: typeof formatTxConfirmBadgeText;
  onSelectChain?: (chain: unknown) => void;
  onOpenPool?: (poolId: unknown) => void;
  [key: string]: unknown;
}

/** 代币详情快捷动作计划。 */
export interface TokenDetailActionPlan {
  kind: string;
  symbol?: unknown;
  blockchain?: unknown;
  assetId?: unknown;
  contractAddress?: string;
  receiveNet?: string;
  bridgeToAssetId?: unknown;
}

/** 创建代币详情弹窗运行时状态（供薄壳层持有，Domain 纯逻辑推进）。 */
export function createTokenDetailState(): TokenDetailState {
  return { symbolKey: '', chainFilter: 'all', historyLoading: false, historyPartialUnavailable: false, historyItems: [], fetchSeq: 0 };
}

/** 按符号在全部链上资产组中查找对应聚合组。 */
export function resolveTokenDetailGroup(wallet: unknown, symbolKey: unknown, { buildAssetGroups }: {
  buildAssetGroups?: (wallet: unknown) => unknown;
} = {}): TokenDetailGroupLike | null {
  if (!wallet || !symbolKey || typeof buildAssetGroups !== 'function') return null;
  const symUpper = String(symbolKey).toUpperCase();
  const groups = buildAssetGroups(wallet);
  const list = Array.isArray(groups) ? groups as TokenDetailGroupLike[] : [];
  return list.find((g) => g && g.symbolKey === symUpper) || null;
}

/** 解析当前链筛选下优先用于操作/收款地址的条目。 */
export function resolveTokenDetailActiveEntry(group: TokenDetailGroupLike | null | undefined, chainFilter = 'all', { primaryChainBySymbol = PRIMARY_CHAIN_BY_DEFAULT_SYMBOL }: {
  primaryChainBySymbol?: Record<string, string> | undefined;
} = {}): TokenDetailEntryLike | null {
  if (!group || !Array.isArray(group.entries) || group.entries.length === 0) return null;
  const cf = String(chainFilter || 'all').toLowerCase();
  if (cf !== 'all') {
    const exact = group.entries.find((e) => e.blockchain === cf && typeof e.balance === 'number' && e.balance > 0);
    if (exact) return exact;
    const anyOnChain = group.entries.find((e) => e.blockchain === cf);
    if (anyOnChain) return anyOnChain;
  }
  const pos = group.entries.find((e) => typeof e.balance === 'number' && e.balance > 0);
  if (pos) return pos;
  const primaryChain = primaryChainBySymbol && primaryChainBySymbol[group.symbolKey as string];
  if (primaryChain) {
    const prim = group.entries.find((e) => e.blockchain === primaryChain);
    if (prim) return prim;
  }
  return group.entries[0];
}

/** 按符号与链筛选匹配代币详情页展示的赚币/质押池。 */
export function matchTokenDetailEarnPools({ pools = [], symKey = '', chainFilter = 'all', getPoolCategoryMeta, getPoolIconUrl, formatPoolApyText }: {
  pools?: unknown;
  symKey?: unknown;
  chainFilter?: unknown;
  getPoolCategoryMeta?: (pool: unknown) => unknown;
  getPoolIconUrl?: (pool: unknown) => unknown;
  formatPoolApyText?: (pool: unknown) => string;
} = {}): EarnPoolView[] {
  const symUpper = String(symKey || '').toUpperCase();
  const cf = String(chainFilter || 'all').toLowerCase();
  if (!symUpper || !Array.isArray(pools)) return [];
  return (pools as Array<Record<string, unknown>>)
    .filter((p) => p && (String(p.inSymbol || '').toUpperCase() === symUpper || String(p.outSymbol || '').toUpperCase() === symUpper) && (cf === 'all' || String(p.chain || '').toLowerCase() === cf))
    .map((p) => ({
      ...p,
      catMeta: typeof getPoolCategoryMeta === 'function' ? getPoolCategoryMeta(p) : null,
      iconUrl: typeof getPoolIconUrl === 'function' ? getPoolIconUrl(p) : (p.icon || ''),
      apyText: typeof formatPoolApyText === 'function' ? formatPoolApyText(p) : '--'
    }));
}

/** 构造代币历史预览面板 props 与同步合并列表（零副作用返回 mergedItems）。 */
export function buildTokenDetailHistoryProps({
  detailState, wallet, symKey, chainFilter = 'all', isEn = false, getChainMeta,
  resolveDisplayParts = resolveTxDisplayParts, formatRelTime = formatRelativeActivityTime,
  formatTime = formatActivityTime, formatConfirmBadge = formatTxConfirmBadgeText
}: {
  detailState?: TokenDetailState | null;
  wallet?: unknown;
  symKey?: string;
  chainFilter?: string;
  isEn?: boolean;
  getChainMeta?: (bc: unknown) => ChainMetaLike | null;
  resolveDisplayParts?: typeof resolveTxDisplayParts;
  formatRelTime?: typeof formatRelativeActivityTime;
  formatTime?: typeof formatActivityTime;
  formatConfirmBadge?: typeof formatTxConfirmBadgeText;
} = {}): { props: TokenDetailHistoryProps; mergedItems: TokenHistoryItem[] } {
  if (!wallet || !symKey) {
    return { props: { items: [], symKey: '', loading: false, partialUnavailable: false, isEn }, mergedItems: [] };
  }
  const items = getMergedTokenHistoryItems(wallet, symKey, chainFilter, null, detailState && Array.isArray(detailState.historyItems) ? detailState.historyItems : []);
  return {
    mergedItems: items,
    props: {
      items, symKey,
      loading: Boolean(detailState && detailState.historyLoading),
      partialUnavailable: Boolean(detailState && detailState.historyPartialUnavailable),
      isEn,
      resolveTxDisplayParts: resolveDisplayParts,
      formatRelativeActivityTime: formatRelTime,
      formatActivityTime: formatTime,
      formatTxConfirmBadgeText: formatConfirmBadge,
      getChainMeta: (bc: unknown) => (typeof getChainMeta === 'function' ? getChainMeta(bc) : null)
    }
  };
}

/** 构造 Preact `TokenDetailPanel` 唯一消费的完整视图模型。 */
export function buildTokenDetailViewModel({ detailState, wallet, group, lang = 'zh', pools = [], deps = {} }: {
  detailState?: TokenDetailState | null;
  wallet?: unknown;
  group?: TokenDetailGroupLike | null;
  lang?: string;
  pools?: unknown;
  deps?: TokenDetailDeps;
} = {}): { mergedItems: TokenHistoryItem[]; viewModel: Record<string, unknown> } | null {
  if (!wallet || !group || !detailState || !detailState.symbolKey) return null;
  const formatBal = typeof deps.formatBal === 'function' ? deps.formatBal : defaultFormatBal;
  const formatUsd = typeof deps.formatUsd === 'function' ? deps.formatUsd : defaultFormatUsd;
  const formatTokenPrice = typeof deps.formatTokenPrice === 'function' ? deps.formatTokenPrice : defaultFormatPrice;
  const getChainMeta: (chain: unknown) => ChainMetaLike | null = typeof deps.getChainMeta === 'function' ? deps.getChainMeta : ((bc: unknown) => ({ shortName: String(bc || '').toUpperCase(), name: String(bc || '').toUpperCase() }));
  const isValidHttpsUrl = typeof deps.isValidHttpsUrl === 'function' ? deps.isValidHttpsUrl : ((u: unknown) => typeof u === 'string' && u.startsWith('https://'));

  const symKey = group.symbolKey;
  const validChains = new Set(group.entries.map((e) => e.blockchain));
  let chainFilter = String(detailState.chainFilter || 'all').toLowerCase();
  if (chainFilter !== 'all' && !validChains.has(chainFilter)) {
    chainFilter = 'all';
    detailState.chainFilter = 'all';
  }
  const activeEntry = resolveTokenDetailActiveEntry(group, chainFilter);
  const activeChain = chainFilter !== 'all' ? chainFilter : (activeEntry ? activeEntry.blockchain : 'near');
  const isEn = lang === 'en';

  const chainTotals = new Map<string, { blockchain: unknown; balance: number | null }>();
  for (const e of group.entries) {
    if (!chainTotals.has(e.blockchain as string)) chainTotals.set(e.blockchain as string, { blockchain: e.blockchain, balance: null });
    if (typeof e.balance === 'number' && Number.isFinite(e.balance)) {
      const cur = chainTotals.get(e.blockchain as string);
      if (cur) cur.balance = (cur.balance === null ? 0 : cur.balance) + e.balance;
    }
  }
  const chainItems = [
    { chain: 'all', label: '' },
    ...Array.from(chainTotals.values()).map((ct) => {
      const meta = getChainMeta(ct.blockchain) || {};
      const balSuffix = typeof ct.balance === 'number' && ct.balance > 0 ? ` · ${formatBal(ct.balance, 4)}` : '';
      return { chain: ct.blockchain, label: (meta.shortName || meta.name || String(ct.blockchain).toUpperCase()) + balSuffix };
    })
  ];

  const scopedEntries = chainFilter === 'all' ? group.entries : group.entries.filter((e) => e.blockchain === chainFilter);
  let anyLoaded = false, balSum = 0;
  for (const e of scopedEntries) {
    if (typeof e.balance === 'number' && Number.isFinite(e.balance)) { anyLoaded = true; balSum += e.balance; }
  }
  const displayBal = anyLoaded ? balSum : null;
  const displayUsd = (displayBal !== null && group.price !== null) ? displayBal * (group.price as number) : null;
  const recvAddr = typeof deps.getRecipient === 'function' ? (deps.getRecipient(wallet, activeChain) || '') : '';
  const explorerUrl = getExplorerAddressUrl(activeChain, recvAddr);
  const explorerVisible = Boolean(recvAddr) && isValidHttpsUrl(explorerUrl);
  const showBreakdown = chainFilter === 'all';
  const breakdownEntries = showBreakdown ? [...group.entries].sort((a, b) => (typeof b.balance === 'number' ? b.balance : -1) - (typeof a.balance === 'number' ? a.balance : -1)) : [];
  const earnPools = matchTokenDetailEarnPools({
    pools, symKey, chainFilter, getPoolCategoryMeta: deps.getPoolCategoryMeta, getPoolIconUrl: deps.getPoolIconUrl, formatPoolApyText: deps.formatPoolApyText
  });
  const historyResult = buildTokenDetailHistoryProps({
    detailState, wallet, symKey: symKey as string, chainFilter, isEn, getChainMeta,
    resolveDisplayParts: deps.resolveTxDisplayParts, formatRelTime: deps.formatRelativeActivityTime,
    formatTime: deps.formatActivityTime, formatConfirmBadge: deps.formatTxConfirmBadgeText
  });

  return {
    mergedItems: historyResult.mergedItems,
    viewModel: {
      symbol: group.symbol,
      icon: { symbol: group.symbol, blockchain: activeChain, showChainBadge: chainFilter !== 'all' },
      chains: { items: chainItems, activeChain: chainFilter, onSelectChain: deps.onSelectChain },
      balanceText: displayBal !== null ? formatBal(displayBal, 6) : '--',
      usdText: displayUsd !== null ? formatUsd(displayUsd) : '--',
      addrVisible: chainFilter !== 'all',
      addrText: recvAddr || '--',
      explorerHref: explorerVisible ? explorerUrl : '#',
      explorerVisible,
      breakdownVisible: showBreakdown,
      breakdown: { entries: breakdownEntries, symbol: group.symbol, isEn, formatBal, getChainMeta },
      earnVisible: earnPools.length > 0,
      earn: { pools: earnPools, isEn, onOpenPool: deps.onOpenPool },
      historyAllVisible: historyResult.props.items.length > 0,
      history: historyResult.props,
      priceText: group.price !== null ? formatTokenPrice(group.price) : '--'
    }
  };
}

/** 规划代币详情快捷按钮动作（转账 / 收款 / 闪兑 / 跨链桥）。 */
export function planTokenDetailAction({ wallet, detailState, actionType, group, swapCatalog = [] }: {
  wallet?: unknown;
  detailState?: TokenDetailState | null;
  actionType?: unknown;
  group?: TokenDetailGroupLike | null;
  swapCatalog?: unknown;
} = {}): TokenDetailActionPlan {
  if (!wallet || !detailState || !detailState.symbolKey || !group) return { kind: 'none' };
  const entry = resolveTokenDetailActiveEntry(group, detailState.chainFilter);
  if (!entry) return { kind: 'none' };
  const act = String(actionType || '').toLowerCase();
  if (act === 'send') return { kind: 'send', symbol: group.symbol, blockchain: entry.blockchain, assetId: entry.assetId, contractAddress: (entry.contractAddress as string) || '' };
  if (act === 'receive') {
    const bc = String(entry.blockchain || 'near').toLowerCase();
    return { kind: 'receive', receiveNet: EVM_RECEIVE_CHAINS.has(bc) ? 'evm' : bc };
  }
  if (act === 'swap' || act === 'bridge') {
    let bridgeToAssetId: unknown = null;
    if (act === 'bridge') {
      const entryChain = String(entry.blockchain || '').toLowerCase();
      const cat = Array.isArray(swapCatalog) ? swapCatalog as Array<Record<string, unknown>> : [];
      const alt = cat.find((c) => c && String(c.symbol || '').toUpperCase() === group.symbolKey && String(c.blockchain || '').toLowerCase() !== entryChain)
        || cat.find((c) => c && String(c.blockchain || '').toLowerCase() !== entryChain);
      if (alt && alt.assetId) bridgeToAssetId = alt.assetId;
    }
    return { kind: act, assetId: entry.assetId, blockchain: entry.blockchain, contractAddress: (entry.contractAddress as string) || '', bridgeToAssetId };
  }
  return { kind: 'none' };
}

/** 解析代币详情当前激活链收款地址与复制提示标签。 */
export function resolveTokenDetailCopyAddress({ wallet, detailState, group, getRecipient, getChainMeta, t = defaultT }: {
  wallet?: unknown;
  detailState?: TokenDetailState | null;
  group?: TokenDetailGroupLike | null;
  getRecipient?: (wallet: unknown, chain: unknown) => unknown;
  getChainMeta?: (chain: unknown) => ChainMetaLike | null;
  t?: (zh: string, en?: string) => string;
} = {}): { addr: unknown; label: string } | null {
  if (!wallet || !detailState || !detailState.symbolKey || typeof getRecipient !== 'function') return null;
  const entry = group ? resolveTokenDetailActiveEntry(group, detailState.chainFilter) : null;
  const activeChain = detailState.chainFilter !== 'all' ? detailState.chainFilter : (entry ? entry.blockchain : 'near');
  const addr = getRecipient(wallet, activeChain);
  if (!addr) return null;
  const meta = typeof getChainMeta === 'function' ? getChainMeta(activeChain) : null;
  return { addr, label: `${(meta && meta.shortName) || String(activeChain).toUpperCase()} ${t('收款地址', 'Address')}` };
}

/** 带 fetchSeq 与 activeWalletId 陈旧守卫的异步历史拉取编排。 */
export async function runTokenDetailHistoryFetch({ detailState, wallet, group, getActiveWalletId, fetchOnChainHistory, onRender }: {
  detailState?: TokenDetailState | null;
  wallet?: { id?: unknown } | null;
  group?: TokenDetailGroupLike | null;
  getActiveWalletId?: (() => unknown) | null;
  fetchOnChainHistory?: ((input: { wallet: unknown; group: TokenDetailGroupLike; symKey: string; chainFilter: string }) => Promise<unknown> | unknown) | null;
  onRender?: (() => void) | null;
} = {}): Promise<{ stale: boolean; items: unknown[]; partialUnavailable: boolean }> {
  if (!detailState || !wallet || !group || !detailState.symbolKey) return { stale: true, items: [], partialUnavailable: false };
  const symKey = detailState.symbolKey, chainFilter = detailState.chainFilter || 'all';
  const seq = ++detailState.fetchSeq;
  detailState.historyLoading = true;
  detailState.historyPartialUnavailable = false;
  if (typeof onRender === 'function') onRender();
  let result: { items?: unknown; partialUnavailable?: unknown } = { items: [], partialUnavailable: false };
  try {
    if (typeof fetchOnChainHistory === 'function') result = (await fetchOnChainHistory({ wallet, group, symKey, chainFilter }) || result) as { items?: unknown; partialUnavailable?: unknown };
  } catch (_) { result = { items: [], partialUnavailable: false }; }
  const activeId = typeof getActiveWalletId === 'function' ? getActiveWalletId() : wallet.id;
  if (seq !== detailState.fetchSeq || activeId !== wallet.id) return { stale: true, items: [], partialUnavailable: false };
  detailState.historyItems = Array.isArray(result.items) ? result.items.filter(Boolean) : [];
  detailState.historyPartialUnavailable = Boolean(result.partialUnavailable);
  detailState.historyLoading = false;
  if (typeof onRender === 'function') onRender();
  return { stale: false, items: detailState.historyItems, partialUnavailable: detailState.historyPartialUnavailable };
}

/** 代币详情流程控制器端口（弹窗/滚动/渲染由薄壳层注入）。 */
export interface TokenDetailControllerPorts {
  getDetailState?: (() => TokenDetailState | null) | null;
  t?: (zh: string, en: string) => string;
  [key: string]: unknown;
}

/** 代币详情与交易记录弹窗流程控制器。 */
export function createTokenDetailController(ports: TokenDetailControllerPorts = {}) {
  const getDetailState = (): TokenDetailState | null => (typeof ports.getDetailState === 'function' ? ports.getDetailState() : null);
  const t = typeof ports.t === 'function' ? ports.t : defaultT;
  const call = (name: string, ...args: unknown[]): unknown => (typeof ports[name] === 'function' ? (ports[name] as (...a: unknown[]) => unknown)(...args) : undefined);

  return {
    openTokenDetailSheet(symbolKey: unknown, chainFilter: unknown = 'all'): void {
      const ds = getDetailState();
      if (!ds) return;
      ds.symbolKey = String(symbolKey || '').toUpperCase();
      ds.chainFilter = String(chainFilter || 'all').toLowerCase();
      ds.historyLoading = true; ds.historyItems = [];
      call('clearSheetScrollPositions', ['sheet-token-detail', 'sheet-tx-history']);
      call('renderTokenDetailSheet');
      call('openSheet', 'sheet-token-detail');
      call('fetchTokenDetailHistoryAsync');
      call('ensureStakingMetricsFresh', 300_000);
    },
    setTokenDetailChain(chainKey: unknown): void {
      const ds = getDetailState();
      if (!ds) return;
      ds.chainFilter = String(chainKey || 'all').toLowerCase();
      ds.historyLoading = true; ds.historyItems = [];
      call('renderTokenDetailSheet');
      call('fetchTokenDetailHistoryAsync');
    },
    openTokenDetailPool(poolId: unknown): void { call('closeAllSheets'); call('switchTab', 'earn'); call('selectStakingPool', poolId); },
    openAllTokenHistorySheet(): void {
      const ds = getDetailState(), txModal = call('getTxModal') as Record<string, unknown> | null, wallet = call('getActiveWallet') as { id?: unknown; activityHistory?: unknown } | null;
      const symKey = ds ? ds.symbolKey : '';
      const items = wallet && symKey
        ? getMergedTokenHistoryItems(wallet, symKey, (ds && ds.chainFilter) || 'all', null, ds && ds.historyItems)
        : (call('getLastMergedItems') || []);
      if (txModal) {
        txModal.listTitle = symKey ? `${symKey} ${t('交易记录', 'Transactions')}` : t('交易记录', 'Transactions');
        txModal.items = Array.isArray(items) ? items : [];
        txModal.sourceSheetId = 'sheet-token-detail';
      }
      call('saveSheetScrollPosition', 'sheet-token-detail');
      call('renderTxHistorySheet');
      call('openSheet', 'sheet-tx-history');
    },
    openAllMiningPayoutHistorySheet(): void {
      const txModal = call('getTxModal') as Record<string, unknown> | null, payouts = call('getLastMiningPayouts');
      if (txModal) {
        txModal.listTitle = t('挖矿打款记录', 'Mining Payouts');
        txModal.items = Array.isArray(payouts) ? payouts : [];
        txModal.sourceSheetId = 'sheet-mining-pro';
      }
      call('saveSheetScrollPosition', 'sheet-mining-pro');
      call('renderTxHistorySheet');
      call('openSheet', 'sheet-tx-history');
    },
    navigateBackFromTxHistory(): void {
      const first = call('getTxModal');
      const target = (first && (call('getTxModal') as Record<string, unknown>).sourceSheetId) || 'sheet-token-detail';
      if (target) call('openSheet', target, { restoreScroll: true }); else call('closeAllSheets');
    },
    navigateBackFromTxDetail(): void {
      const txModal = call('getTxModal') as Record<string, unknown> | null, raw = txModal ? txModal.detailBackSheetId : undefined;
      const target = raw === undefined ? 'sheet-token-detail' : raw;
      if (target) call('openSheet', target, { restoreScroll: true }); else call('closeAllSheets');
    },
    openTxDetailSheet(txItem: unknown, backSheetId: string = 'sheet-token-detail'): void {
      if (!txItem) return;
      const resolvedBack = backSheetId !== undefined ? backSheetId : 'sheet-token-detail';
      if (resolvedBack) call('saveSheetScrollPosition', resolvedBack);
      const txModal = call('getTxModal') as Record<string, unknown> | null;
      if (txModal) { txModal.currentItem = txItem; txModal.detailBackSheetId = resolvedBack; txModal.detailData = null; txModal.detailLoading = false; }
      call('renderTxDetailSheet');
      call('openSheet', 'sheet-tx-detail');
    }
  };
}

/** 后台同步定时器句柄（Node 定时器带 unref，浏览器为数字）。 */
type SyncTimer = ReturnType<typeof setInterval> & { unref?: () => void };

/** 后台价格/余额同步控制器端口（生命周期/定时器由调用方注入）。 */
export interface AutoPriceAndBalanceSyncControllerPorts {
  isBackground?: () => unknown;
  isLocked?: () => unknown;
  now?: () => number;
  setInterval?: (fn: () => unknown, ms: number) => SyncTimer;
  clearInterval?: (handle: SyncTimer) => void;
  hasOpenBottomSheet?: () => unknown;
  getActiveWallet?: () => unknown;
  isRefreshing?: () => unknown;
  getActiveTab?: () => unknown;
  getPerpSubView?: () => unknown;
  refreshAllBalancesAsync?: (userInitiated: boolean) => unknown;
  bindLifecycle?: (hooks: { onBackground: () => void; onForeground: () => unknown }) => unknown;
  intervalMs?: unknown;
  [key: string]: unknown;
}

/** 后台价格与余额定时同步控制器（含前台恢复、弹窗/锁屏/页面跳过守卫）。 */
export function createAutoPriceAndBalanceSyncController(ports: AutoPriceAndBalanceSyncControllerPorts = {}) {
  let timer: SyncTimer | null = null, enabled = false, pausedByBg = false, lastImmediateAt = 0;
  const isBg = (): boolean => (typeof ports.isBackground === 'function' ? Boolean(ports.isBackground()) : false);
  const isLocked = (): boolean => (typeof ports.isLocked === 'function' ? Boolean(ports.isLocked()) : false);
  const now = (): number => (typeof ports.now === 'function' ? ports.now() : Date.now());
  const setTimer = typeof ports.setInterval === 'function' ? ports.setInterval : setInterval;
  const clearTimer = typeof ports.clearInterval === 'function' ? ports.clearInterval : clearInterval;

  function runTick(): boolean {
    if (isBg() || (typeof ports.hasOpenBottomSheet === 'function' && ports.hasOpenBottomSheet()) || isLocked()) return false;
    const wallet = typeof ports.getActiveWallet === 'function' ? ports.getActiveWallet() : null;
    if (!wallet || (typeof ports.isRefreshing === 'function' && ports.isRefreshing())) return false;
    const tab = typeof ports.getActiveTab === 'function' ? ports.getActiveTab() : '';
    if (tab === 'hub' || (tab === 'perp' && typeof ports.getPerpSubView === 'function' && ports.getPerpSubView() === 'trade')) return false;
    if (typeof ports.refreshAllBalancesAsync === 'function') ports.refreshAllBalancesAsync(false);
    return true;
  }

  function stop(opts: { fromBackground?: boolean } = {}): void {
    if (timer) { clearTimer(timer); timer = null; }
    if (opts && opts.fromBackground) pausedByBg = true;
    else { enabled = false; pausedByBg = false; }
  }

  function resumeOnActive(): SyncTimer | null {
    if (!enabled || isBg() || isLocked()) return null;
    const shouldImmediate = pausedByBg || !timer;
    if (!shouldImmediate && timer) return timer;
    pausedByBg = false;
    return start({ immediate: shouldImmediate });
  }

  function start(opts: { immediate?: boolean } = {}): SyncTimer | null {
    if (timer) { clearTimer(timer); timer = null; }
    enabled = true; pausedByBg = false;
    if (typeof ports.bindLifecycle === 'function') ports.bindLifecycle({ onBackground: () => stop({ fromBackground: true }), onForeground: () => resumeOnActive() });
    if (isBg()) { pausedByBg = true; return null; }
    if (opts && opts.immediate && !isLocked()) {
      const ts = now();
      if (ts - lastImmediateAt >= 1500 && runTick()) lastImmediateAt = ts;
    }
    timer = setTimer(runTick, Number(ports.intervalMs) || 30000);
    if (timer && typeof timer.unref === 'function') timer.unref();
    return timer;
  }

  return { runTick, stop, resumeOnActive, start, getState: () => ({ enabled, pausedByBg, hasTimer: Boolean(timer), lastImmediateAt }) };
}
