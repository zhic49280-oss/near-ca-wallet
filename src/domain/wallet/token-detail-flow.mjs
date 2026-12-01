// Domain 层 · 代币详情多链聚合视图模型、赚币池匹配、操作计划、历史拉取编排与自动同步控制器（零 DOM / 零 Infra）。
import { PRIMARY_CHAIN_BY_DEFAULT_SYMBOL } from './token-list-tables.mjs';
import { getExplorerAddressUrl, defaultT, defaultFormatBal, formatActivityTime, formatRelativeActivityTime, formatTxConfirmBadgeText, resolveTxDisplayParts } from './token-detail-format.mjs';
import { getMergedTokenHistoryItems } from './token-detail-history.mjs';

const EVM_RECEIVE_CHAINS = new Set(['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc']);
const defaultFormatUsd = (v) => (Number.isFinite(Number(v)) ? `$${Number(v).toFixed(2)}` : '--');
const defaultFormatPrice = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? `$${Number(v)}` : '--');

/** 创建代币详情弹窗运行时状态（供薄壳层持有，Domain 纯逻辑推进）。 */
export function createTokenDetailState() {
  return { symbolKey: '', chainFilter: 'all', historyLoading: false, historyPartialUnavailable: false, historyItems: [], fetchSeq: 0 };
}

/** 按符号在全部链上资产组中查找对应聚合组。 */
export function resolveTokenDetailGroup(wallet, symbolKey, { buildAssetGroups } = {}) {
  if (!wallet || !symbolKey || typeof buildAssetGroups !== 'function') return null;
  const symUpper = String(symbolKey).toUpperCase();
  const groups = buildAssetGroups(wallet);
  return Array.isArray(groups) ? (groups.find((g) => g && g.symbolKey === symUpper) || null) : null;
}

/** 解析当前链筛选下优先用于操作/收款地址的条目。 */
export function resolveTokenDetailActiveEntry(group, chainFilter = 'all', { primaryChainBySymbol = PRIMARY_CHAIN_BY_DEFAULT_SYMBOL } = {}) {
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
  const primaryChain = primaryChainBySymbol && primaryChainBySymbol[group.symbolKey];
  if (primaryChain) {
    const prim = group.entries.find((e) => e.blockchain === primaryChain);
    if (prim) return prim;
  }
  return group.entries[0];
}

/** 按符号与链筛选匹配代币详情页展示的赚币/质押池。 */
export function matchTokenDetailEarnPools({ pools = [], symKey = '', chainFilter = 'all', getPoolCategoryMeta, getPoolIconUrl, formatPoolApyText } = {}) {
  const symUpper = String(symKey || '').toUpperCase();
  const cf = String(chainFilter || 'all').toLowerCase();
  if (!symUpper || !Array.isArray(pools)) return [];
  return pools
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
} = {}) {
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
      getChainMeta: (bc) => (typeof getChainMeta === 'function' ? getChainMeta(bc) : null)
    }
  };
}

/** 构造 Preact `TokenDetailPanel` 唯一消费的完整视图模型。 */
export function buildTokenDetailViewModel({ detailState, wallet, group, lang = 'zh', pools = [], deps = {} } = {}) {
  if (!wallet || !group || !detailState || !detailState.symbolKey) return null;
  const formatBal = typeof deps.formatBal === 'function' ? deps.formatBal : defaultFormatBal;
  const formatUsd = typeof deps.formatUsd === 'function' ? deps.formatUsd : defaultFormatUsd;
  const formatTokenPrice = typeof deps.formatTokenPrice === 'function' ? deps.formatTokenPrice : defaultFormatPrice;
  const getChainMeta = typeof deps.getChainMeta === 'function' ? deps.getChainMeta : ((bc) => ({ shortName: String(bc || '').toUpperCase(), name: String(bc || '').toUpperCase() }));
  const isValidHttpsUrl = typeof deps.isValidHttpsUrl === 'function' ? deps.isValidHttpsUrl : ((u) => typeof u === 'string' && u.startsWith('https://'));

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

  const chainTotals = new Map();
  for (const e of group.entries) {
    if (!chainTotals.has(e.blockchain)) chainTotals.set(e.blockchain, { blockchain: e.blockchain, balance: null });
    if (typeof e.balance === 'number' && Number.isFinite(e.balance)) {
      const cur = chainTotals.get(e.blockchain);
      cur.balance = (cur.balance === null ? 0 : cur.balance) + e.balance;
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
  const displayUsd = (displayBal !== null && group.price !== null) ? displayBal * group.price : null;
  const recvAddr = typeof deps.getRecipient === 'function' ? (deps.getRecipient(wallet, activeChain) || '') : '';
  const explorerUrl = getExplorerAddressUrl(activeChain, recvAddr);
  const explorerVisible = Boolean(recvAddr) && isValidHttpsUrl(explorerUrl);
  const showBreakdown = chainFilter === 'all';
  const breakdownEntries = showBreakdown ? [...group.entries].sort((a, b) => (typeof b.balance === 'number' ? b.balance : -1) - (typeof a.balance === 'number' ? a.balance : -1)) : [];
  const earnPools = matchTokenDetailEarnPools({
    pools, symKey, chainFilter, getPoolCategoryMeta: deps.getPoolCategoryMeta, getPoolIconUrl: deps.getPoolIconUrl, formatPoolApyText: deps.formatPoolApyText
  });
  const historyResult = buildTokenDetailHistoryProps({
    detailState, wallet, symKey, chainFilter, isEn, getChainMeta,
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
export function planTokenDetailAction({ wallet, detailState, actionType, group, swapCatalog = [] } = {}) {
  if (!wallet || !detailState || !detailState.symbolKey || !group) return { kind: 'none' };
  const entry = resolveTokenDetailActiveEntry(group, detailState.chainFilter);
  if (!entry) return { kind: 'none' };
  const act = String(actionType || '').toLowerCase();
  if (act === 'send') return { kind: 'send', symbol: group.symbol, blockchain: entry.blockchain, assetId: entry.assetId, contractAddress: entry.contractAddress || '' };
  if (act === 'receive') {
    const bc = String(entry.blockchain || 'near').toLowerCase();
    return { kind: 'receive', receiveNet: EVM_RECEIVE_CHAINS.has(bc) ? 'evm' : bc };
  }
  if (act === 'swap' || act === 'bridge') {
    let bridgeToAssetId = null;
    if (act === 'bridge') {
      const entryChain = String(entry.blockchain || '').toLowerCase();
      const cat = Array.isArray(swapCatalog) ? swapCatalog : [];
      const alt = cat.find((c) => c && String(c.symbol || '').toUpperCase() === group.symbolKey && String(c.blockchain || '').toLowerCase() !== entryChain)
        || cat.find((c) => c && String(c.blockchain || '').toLowerCase() !== entryChain);
      if (alt && alt.assetId) bridgeToAssetId = alt.assetId;
    }
    return { kind: act, assetId: entry.assetId, blockchain: entry.blockchain, contractAddress: entry.contractAddress || '', bridgeToAssetId };
  }
  return { kind: 'none' };
}

/** 解析代币详情当前激活链收款地址与复制提示标签。 */
export function resolveTokenDetailCopyAddress({ wallet, detailState, group, getRecipient, getChainMeta, t = defaultT } = {}) {
  if (!wallet || !detailState || !detailState.symbolKey || typeof getRecipient !== 'function') return null;
  const entry = group ? resolveTokenDetailActiveEntry(group, detailState.chainFilter) : null;
  const activeChain = detailState.chainFilter !== 'all' ? detailState.chainFilter : (entry ? entry.blockchain : 'near');
  const addr = getRecipient(wallet, activeChain);
  if (!addr) return null;
  const meta = typeof getChainMeta === 'function' ? getChainMeta(activeChain) : null;
  return { addr, label: `${(meta && meta.shortName) || String(activeChain).toUpperCase()} ${t('收款地址', 'Address')}` };
}

/** 带 fetchSeq 与 activeWalletId 陈旧守卫的异步历史拉取编排。 */
export async function runTokenDetailHistoryFetch({ detailState, wallet, group, getActiveWalletId, fetchOnChainHistory, onRender } = {}) {
  if (!detailState || !wallet || !group || !detailState.symbolKey) return { stale: true, items: [], partialUnavailable: false };
  const symKey = detailState.symbolKey, chainFilter = detailState.chainFilter || 'all';
  const seq = ++detailState.fetchSeq;
  detailState.historyLoading = true;
  detailState.historyPartialUnavailable = false;
  if (typeof onRender === 'function') onRender();
  let result = { items: [], partialUnavailable: false };
  try {
    if (typeof fetchOnChainHistory === 'function') result = (await fetchOnChainHistory({ wallet, group, symKey, chainFilter })) || result;
  } catch (_) { result = { items: [], partialUnavailable: false }; }
  const activeId = typeof getActiveWalletId === 'function' ? getActiveWalletId() : wallet.id;
  if (seq !== detailState.fetchSeq || activeId !== wallet.id) return { stale: true, items: [], partialUnavailable: false };
  detailState.historyItems = Array.isArray(result.items) ? result.items.filter(Boolean) : [];
  detailState.historyPartialUnavailable = Boolean(result.partialUnavailable);
  detailState.historyLoading = false;
  if (typeof onRender === 'function') onRender();
  return { stale: false, items: detailState.historyItems, partialUnavailable: detailState.historyPartialUnavailable };
}

/** 代币详情与交易记录弹窗流程控制器。 */
export function createTokenDetailController(ports = {}) {
  const getDetailState = () => (typeof ports.getDetailState === 'function' ? ports.getDetailState() : null);
  const t = typeof ports.t === 'function' ? ports.t : defaultT;
  const call = (name, ...args) => (typeof ports[name] === 'function' ? ports[name](...args) : undefined);

  return {
    openTokenDetailSheet(symbolKey, chainFilter = 'all') {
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
    setTokenDetailChain(chainKey) {
      const ds = getDetailState();
      if (!ds) return;
      ds.chainFilter = String(chainKey || 'all').toLowerCase();
      ds.historyLoading = true; ds.historyItems = [];
      call('renderTokenDetailSheet');
      call('fetchTokenDetailHistoryAsync');
    },
    openTokenDetailPool(poolId) { call('closeAllSheets'); call('switchTab', 'earn'); call('selectStakingPool', poolId); },
    openAllTokenHistorySheet() {
      const ds = getDetailState(), txModal = call('getTxModal'), wallet = call('getActiveWallet');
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
    openAllMiningPayoutHistorySheet() {
      const txModal = call('getTxModal'), payouts = call('getLastMiningPayouts');
      if (txModal) {
        txModal.listTitle = t('挖矿打款记录', 'Mining Payouts');
        txModal.items = Array.isArray(payouts) ? payouts : [];
        txModal.sourceSheetId = 'sheet-mining-pro';
      }
      call('saveSheetScrollPosition', 'sheet-mining-pro');
      call('renderTxHistorySheet');
      call('openSheet', 'sheet-tx-history');
    },
    navigateBackFromTxHistory() {
      const target = (call('getTxModal') && call('getTxModal').sourceSheetId) || 'sheet-token-detail';
      if (target) call('openSheet', target, { restoreScroll: true }); else call('closeAllSheets');
    },
    navigateBackFromTxDetail() {
      const txModal = call('getTxModal'), raw = txModal ? txModal.detailBackSheetId : undefined;
      const target = raw === undefined ? 'sheet-token-detail' : raw;
      if (target) call('openSheet', target, { restoreScroll: true }); else call('closeAllSheets');
    },
    openTxDetailSheet(txItem, backSheetId = 'sheet-token-detail') {
      if (!txItem) return;
      const resolvedBack = backSheetId !== undefined ? backSheetId : 'sheet-token-detail';
      if (resolvedBack) call('saveSheetScrollPosition', resolvedBack);
      const txModal = call('getTxModal');
      if (txModal) { txModal.currentItem = txItem; txModal.detailBackSheetId = resolvedBack; txModal.detailData = null; txModal.detailLoading = false; }
      call('renderTxDetailSheet');
      call('openSheet', 'sheet-tx-detail');
    }
  };
}

/** 后台价格与余额定时同步控制器（含前台恢复、弹窗/锁屏/页面跳过守卫）。 */
export function createAutoPriceAndBalanceSyncController(ports = {}) {
  let timer = null, enabled = false, pausedByBg = false, lastImmediateAt = 0;
  const isBg = () => (typeof ports.isBackground === 'function' ? Boolean(ports.isBackground()) : false);
  const isLocked = () => (typeof ports.isLocked === 'function' ? Boolean(ports.isLocked()) : false);
  const now = () => (typeof ports.now === 'function' ? ports.now() : Date.now());
  const setTimer = typeof ports.setInterval === 'function' ? ports.setInterval : setInterval;
  const clearTimer = typeof ports.clearInterval === 'function' ? ports.clearInterval : clearInterval;

  function runTick() {
    if (isBg() || (typeof ports.hasOpenBottomSheet === 'function' && ports.hasOpenBottomSheet()) || isLocked()) return false;
    const wallet = typeof ports.getActiveWallet === 'function' ? ports.getActiveWallet() : null;
    if (!wallet || (typeof ports.isRefreshing === 'function' && ports.isRefreshing())) return false;
    const tab = typeof ports.getActiveTab === 'function' ? ports.getActiveTab() : '';
    if (tab === 'hub' || (tab === 'perp' && typeof ports.getPerpSubView === 'function' && ports.getPerpSubView() === 'trade')) return false;
    if (typeof ports.refreshAllBalancesAsync === 'function') ports.refreshAllBalancesAsync(false);
    return true;
  }

  function stop(opts = {}) {
    if (timer) { clearTimer(timer); timer = null; }
    if (opts && opts.fromBackground) pausedByBg = true;
    else { enabled = false; pausedByBg = false; }
  }

  function resumeOnActive() {
    if (!enabled || isBg() || isLocked()) return null;
    const shouldImmediate = pausedByBg || !timer;
    if (!shouldImmediate && timer) return timer;
    pausedByBg = false;
    return start({ immediate: shouldImmediate });
  }

  function start(opts = {}) {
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
