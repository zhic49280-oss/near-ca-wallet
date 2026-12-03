// UI 层 · 代币详情 / 交易记录 / 交易详情三个弹窗的取数编排与视图模型装配
// （迁移自 legacy/modules/token-detail.mjs）。
//
// 业务规则唯一实现在 src/domain/wallet/token-detail-{flow,history,format}.mjs（静态 import，不再经
// `NearCAExecution` 全局桥或 运行期 require 取第二份）；格式化函数来自 src/domain/shared/format.mjs。
// 本模块只做「取数编排 + 视图模型装配 + 状态写回」，不新增任何 DOM 写入路径：三个弹窗的 DOM 由 Preact 面板独占
// （`__NEARCA_TOKEN_DETAIL_SHEET__`），历史遗留的 innerHTML 兜底只在没有 Preact 宿主时原样保留。
//
// 状态归属：详情弹窗 state（`_tokenDetailState`）与最近合并/矿池收益列表仍由 store/wallet-host.mjs 拥有，
// 通过 `createTokenDetailFeature(deps)` 的端口读写，不持有第二份副本；未传 deps 即抛 TOKEN_DETAIL_HOST_MISSING。

import * as tdHistory from '../../domain/wallet/token-detail-history.mjs';
import * as tdFlow from '../../domain/wallet/token-detail-flow.mjs';
import * as tdFormat from '../../domain/wallet/token-detail-format.mjs';
import {
  escapeHtml, formatBal, formatTokenPrice, formatUsd, isValidHttpsUrl, shortenAddr
} from '../../domain/shared/format.mjs';
import { getInfra } from './core-host.mjs';
import { mountPanel } from './mount-panel.mjs';
import { TxDetailPanel, TxHistorySheetPanel } from '../components/TokenDetailPanels.jsx';
import { legacyHostPort } from './host-ports.mjs';

const TD_DOMAIN = Object.assign({}, tdHistory, tdFlow, tdFormat);

/**
 * 创建代币详情特性。
 * @param {object} deps 宿主端口：getState / getTokens / getContracts / getDetailState / getLastMergedItems /
 *   setLastMergedItems / getLastMiningPayouts / $ / t / copyText / unmountPreactContainer /
 *   getWalletDefaultRecipientForChain / buildAllOnChainAssetGroups / getSwapTokenCatalog / getPoolCategoryMeta /
 *   getPoolIconUrl / formatPoolApyText / openSheet / closeAllSheets / switchTab / selectStakingPool /
 *   openReceiveSheet / quickActionSendFromEntry / quickActionSwapFromEntry / renderSwapView /
 *   refreshAllBalancesAsync / ensureStakingMetricsFresh / isAppInBackground / isAppLocked / setCapAppBackgrounded /
 *   isRefreshing / clearSheetScrollPositions / saveSheetScrollPosition
 */
export function createTokenDetailFeature(deps) {
  const _deps = deps && typeof deps === 'object' ? deps : null;

  function host() {
    if (!_deps) throw new Error('TOKEN_DETAIL_HOST_MISSING');
    return _deps;
  }

  // —— 宿主端口：正文调用点保持原样；未绑宿主时抛错而不是静默跑空 ——
  const getState = () => host().getState();
  const getTokens = () => host().getTokens();
  const getContracts = () => host().getContracts();
  const detailState = () => host().getDetailState();
  const lastMergedItems = () => host().getLastMergedItems();
  const lastMiningPayouts = () => host().getLastMiningPayouts();
  const setLastMergedItems = (items) => host().setLastMergedItems(items);
  const $ = (id) => host().$(id);
  const t = (...args) => host().t(...args);
  const copyText = (...args) => host().copyText(...args);
  const unmountPreactContainer = (...args) => host().unmountPreactContainer(...args);
  const getWalletDefaultRecipientForChain = (...args) => host().getWalletDefaultRecipientForChain(...args);
  const buildAllOnChainAssetGroups = (...args) => host().buildAllOnChainAssetGroups(...args);
  const getSwapTokenCatalog = () => host().getSwapTokenCatalog();
  const getPoolCategoryMeta = (...args) => host().getPoolCategoryMeta(...args);
  const getPoolIconUrl = (...args) => host().getPoolIconUrl(...args);
  const formatPoolApyText = (...args) => host().formatPoolApyText(...args);
  const openSheet = (...args) => host().openSheet(...args);
  const closeAllSheets = () => host().closeAllSheets();
  const switchTab = (...args) => host().switchTab(...args);
  const selectStakingPool = (...args) => host().selectStakingPool(...args);
  const openReceiveSheet = (...args) => host().openReceiveSheet(...args);
  const quickActionSendFromEntry = (...args) => host().quickActionSendFromEntry(...args);
  const quickActionSwapFromEntry = (...args) => host().quickActionSwapFromEntry(...args);
  const renderSwapView = () => host().renderSwapView();
  const refreshAllBalancesAsync = (...args) => host().refreshAllBalancesAsync(...args);
  const ensureStakingMetricsFresh = (...args) => host().ensureStakingMetricsFresh(...args);
  const isAppInBackground = () => host().isAppInBackground();
  const isAppLocked = () => host().isAppLocked();
  const isRefreshing = () => Boolean(host().isRefreshing());
  const setCapAppBackgrounded = (v) => host().setCapAppBackgrounded(v);
  const clearSheetScrollPositions = (ids) => host().clearSheetScrollPositions(ids);
  const saveSheetScrollPosition = (id) => host().saveSheetScrollPosition(id);

  function mountTokenDetailPanel(el, mountName, Component, props) {
    const customMount = legacyHostPort('testHooks.framework')?.[mountName];
    if (typeof customMount === 'function') return Boolean(customMount(el, props));
    return Boolean(mountPanel(el, Component, props));
  }

  // ==================== Domain 出口（src/domain/wallet/token-detail-*） ====================
  function tdDomain() { return TD_DOMAIN; }

  let _tokenDetailCtrl = null;

  function tokenDetailController() {
    if (_tokenDetailCtrl) return _tokenDetailCtrl;
    return (_tokenDetailCtrl = tdDomain().createTokenDetailController({
      getDetailState: () => detailState(),
      getActiveWallet: () => getState().getActiveWallet(),
      getTxModal: () => getState().txModal,
      getLastMergedItems: () => lastMergedItems(),
      getLastMiningPayouts: () => lastMiningPayouts(),
      clearSheetScrollPositions: (ids) => clearSheetScrollPositions(ids),
      saveSheetScrollPosition: (id) => saveSheetScrollPosition(id),
      openSheet,
      closeAllSheets,
      switchTab,
      selectStakingPool,
      renderTokenDetailSheet,
      renderTxHistorySheet,
      renderTxDetailSheet,
      fetchTokenDetailHistoryAsync,
      ensureStakingMetricsFresh,
      t
    }));
  }

  // 落盘与「通知 Preact 换币历史面板」的端口由调用方注入：模块只负责 Domain 调用与结果透传。
  function recordWalletActivity(wallet, activity = {}, hooks = {}) {
    const st = getState();
    return tdDomain().recordWalletActivity(wallet, activity, {
      saveWallets: st && typeof st.saveWallets === 'function' ? () => st.saveWallets() : null,
      onRecorded: typeof hooks.onRecorded === 'function' ? hooks.onRecorded : null
    });
  }

  function getExplorerAddressUrl(chainKey, addr) { return tdDomain().getExplorerAddressUrl(chainKey, addr); }
  function getExplorerTxUrl(chainKey, txHash) { return tdDomain().getExplorerTxUrl(chainKey, txHash); }
  function resolveTokenDetailGroup(wallet, symbolKey) {
    return tdDomain().resolveTokenDetailGroup(wallet, symbolKey, { buildAssetGroups: buildAllOnChainAssetGroups });
  }
  function resolveTokenDetailActiveEntry(group, chainFilter) {
    return tdDomain().resolveTokenDetailActiveEntry(group, chainFilter);
  }
  function openTokenDetailSheet(symbolKey, chainFilter = 'all') { return tokenDetailController().openTokenDetailSheet(symbolKey, chainFilter); }
  function setTokenDetailChain(chainKey) { return tokenDetailController().setTokenDetailChain(chainKey); }
  function openTokenDetailPool(poolId) { return tokenDetailController().openTokenDetailPool(poolId); }
  function formatActivityTime(tsSec) { return tdDomain().formatActivityTime(tsSec); }
  function formatFullActivityTime(tsSec) { return tdDomain().formatFullActivityTime(tsSec); }
  function formatRelativeActivityTime(tsSec) { return tdDomain().formatRelativeActivityTime(tsSec, { t }); }
  function formatTxConfirmBadgeText(it) { return tdDomain().formatTxConfirmBadgeText(it, { t }); }
  function resolveTxDisplayParts(it, fallbackSym = '') { return tdDomain().resolveTxDisplayParts(it, fallbackSym, { t, formatBal }); }
  function getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride = null) {
    return tdDomain().getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride, detailState().historyItems);
  }
  function openAllTokenHistorySheet() { return tokenDetailController().openAllTokenHistorySheet(); }
  function openAllMiningPayoutHistorySheet() { return tokenDetailController().openAllMiningPayoutHistorySheet(); }
  function navigateBackFromTxHistory() { return tokenDetailController().navigateBackFromTxHistory(); }
  function navigateBackFromTxDetail() { return tokenDetailController().navigateBackFromTxDetail(); }
  function openTxDetailSheet(txItem, backSheetId = 'sheet-token-detail') { return tokenDetailController().openTxDetailSheet(txItem, backSheetId); }

  function renderCompactTxPreviewHtml(items, sourceTag, fallbackSym = '') {
    const tokens = getTokens();
    return (Array.isArray(items) ? items : []).slice(0, 3).map((it, idx) => {
      const parts = resolveTxDisplayParts(it, fallbackSym);
      const relTime = formatRelativeActivityTime(it.timestamp) || formatActivityTime(it.timestamp) || '--';
      const chainMeta = it.chain && tokens ? tokens.getChainMeta(it.chain) : null;
      const subLine = [relTime, chainMeta ? chainMeta.shortName : (it.chain ? it.chain.toUpperCase() : '')].filter(Boolean).join(' · ');
      return `<button type="button" class="tx-compact-row" data-action="open-tx-detail" data-tx-source="${escapeHtml(sourceTag)}" data-tx-idx="${idx}" data-tx-hash="${escapeHtml(it.txHash || '')}" data-chain="${escapeHtml(it.chain || '')}"><div class="flex items-center gap-2" style="min-width:0;flex:1;"><span class="tx-dir-circle ${parts.dirClass}">${parts.dirGlyph}</span><div class="flex flex-col" style="min-width:0;flex:1;gap:2px;"><span style="font-size:13px;font-weight:700;color:#f8fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(parts.actionTitle)}</span><span class="mono" style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(subLine)}</span></div></div><div class="flex items-center gap-2" style="flex-shrink:0;"><div class="flex flex-col" style="text-align:right;gap:2px;"><span class="mono" style="font-size:13px;font-weight:700;color:${parts.amtColor};">${escapeHtml(parts.amtText)}</span><span style="font-size:10.5px;color:var(--text-muted);">${escapeHtml(formatTxConfirmBadgeText(it))}</span></div><span style="font-size:13px;color:var(--text-muted);">›</span></div></button>`;
    }).join('');
  }

  function renderTxHistorySheet() {
    const st = getState(), modal = st.txModal || {}, titleEl = $('tx-history-sheet-title'), listEl = $('tx-history-full-list');
    if (titleEl) titleEl.textContent = modal.listTitle || t('交易记录', 'Transactions');
    if (!listEl) return;
    const items = Array.isArray(modal.items) ? modal.items : [], tokens = getTokens();
    const txHistoryMounted = mountTokenDetailPanel(listEl, 'mountTxHistorySheetPanel', TxHistorySheetPanel, {
      items, fallbackSym: detailState().symbolKey || '', isEn: st.lang === 'en',
      resolveTxDisplayParts, formatActivityTime, formatTxConfirmBadgeText,
      getChainMeta: (bc) => (tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(bc) : null),
      getExplorerTxUrl, isValidHttpsUrl, shortenAddr
    });
    if (txHistoryMounted) return;
    if (items.length === 0) {
      listEl.innerHTML = `<div style="color:var(--text-muted);text-align:center;padding:24px 0;">${escapeHtml(t('暂无交易记录', 'No transactions found'))}</div>`;
      return;
    }
    listEl.innerHTML = items.slice(0, 40).map((it, idx) => {
      const parts = resolveTxDisplayParts(it, it.symbol || detailState().symbolKey || '');
      const confBadge = formatTxConfirmBadgeText(it);
      const timeStr = formatActivityTime(it.timestamp) || '--';
      const chainMeta = it.chain && tokens ? tokens.getChainMeta(it.chain) : null;
      const netTag = chainMeta ? chainMeta.shortName : (it.chain ? it.chain.toUpperCase() : '');
      const rawUrl = it.txHash ? getExplorerTxUrl(it.chain, it.txHash) : '';
      const explorerUrl = isValidHttpsUrl(rawUrl) ? rawUrl : '';
      return `<div class="tx-card-full"><button type="button" class="tx-card-full-top" data-action="open-tx-detail" data-tx-source="modal" data-tx-idx="${idx}" data-tx-hash="${escapeHtml(it.txHash || '')}"><div class="flex items-center gap-2" style="min-width:0;flex:1;"><span class="tx-dir-circle ${parts.dirClass}">${parts.dirGlyph}</span><div class="flex flex-col" style="min-width:0;gap:2px;"><span style="font-weight:700;font-size:13.5px;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(parts.actionTitle)}</span><span class="mono" style="font-size:11px;color:var(--text-muted);">${escapeHtml([timeStr, netTag].filter(Boolean).join(' · '))}</span></div></div><div class="flex items-center gap-2" style="flex-shrink:0;"><div class="flex flex-col" style="text-align:right;gap:2px;"><span class="mono" style="font-size:13px;font-weight:700;color:${parts.amtColor};">${escapeHtml(parts.amtText)}</span>${confBadge ? `<span style="font-size:10.5px;color:var(--text-muted);">${escapeHtml(confBadge)}</span>` : ''}</div><span style="font-size:14px;color:var(--text-muted);">›</span></div></button>${explorerUrl ? `<div class="tx-meta-inline"><span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(shortenAddr(it.txHash, 10, 8))}</span><a href="${escapeHtml(explorerUrl)}" target="_blank" rel="noopener noreferrer" class="tx-copy-icon-btn" style="text-decoration:none;color:var(--cyan-glow);">${escapeHtml(t('区块浏览器 ↗', 'Explorer ↗'))}</a></div>` : ''}</div>`;
    }).join('');
  }

  function renderTxDetailSheet() {
    const body = $('tx-detail-body');
    if (!body) return;
    const st = getState(), tokens = getTokens(), it = (st.txModal || {}).currentItem;
    const detailMounted = mountTokenDetailPanel(body, 'mountTxDetailPanel', TxDetailPanel, {
      item: it || null, fallbackSym: detailState().symbolKey || '', isEn: st.lang === 'en',
      resolveTxDisplayParts, formatFullActivityTime,
      getChainMeta: (bc) => (tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(bc) : null),
      getExplorerTxUrl, isValidHttpsUrl, shortenAddr
    });
    if (detailMounted) return;
    if (!it) { unmountPreactContainer(body); return; }
    const sym = String(it.symbol || detailState().symbolKey || '').toUpperCase();
    const parts = resolveTxDisplayParts(it, sym);
    const statusRaw = String(it.status || 'confirmed').toLowerCase();
    const isFailed = it.type === 'failed' || statusRaw === 'failed';
    const isPending = !isFailed && (statusRaw === 'pending' || statusRaw === 'unconfirmed');
    const statusCls = isFailed ? 'failed' : (isPending ? 'pending' : 'confirmed');
    const statusIcon = isFailed ? '✕' : (isPending ? '⏳' : '✓');
    const statusText = isFailed ? t('交易失败', 'Failed') : (isPending ? t('确认中', 'Pending') : t('已确认', 'Confirmed'));
    const chainMeta = it.chain && tokens ? tokens.getChainMeta(it.chain) : null;
    const netName = chainMeta ? chainMeta.name : (it.chain ? String(it.chain).toUpperCase() : '--');
    const rawUrl = it.txHash ? getExplorerTxUrl(it.chain, it.txHash) : '';
    const explorerUrl = isValidHttpsUrl(rawUrl) ? rawUrl : '';
    const noteText = it.title && it.title !== parts.actionTitle ? it.title : '';
    body.innerHTML = `<div class="ios-glass-card flex flex-col items-center gap-2" style="padding:18px 14px;text-align:center;"><span class="tx-dir-circle ${parts.dirClass}" style="width:42px;height:42px;font-size:18px;">${parts.dirGlyph}</span><span style="font-size:13px;font-weight:700;color:var(--text-secondary);">${escapeHtml(parts.actionTitle)}</span><strong class="mono" style="font-size:22px;font-weight:800;color:${parts.amtColor};">${escapeHtml(parts.amtText)}</strong><span class="tx-status-pill ${statusCls}" style="margin-top:2px;"><span>${statusIcon}</span><span>${escapeHtml(statusText)}</span></span></div><div class="ios-glass-card meta-list"><div class="meta-row"><span class="meta-key">${escapeHtml(t('交易动作', 'Action'))}</span><span class="meta-val" style="font-weight:700;">${escapeHtml(parts.actionTitle)}</span></div><div class="meta-row"><span class="meta-key">${escapeHtml(t('网络', 'Network'))}</span><span class="meta-val">${escapeHtml(netName)}</span></div><div class="meta-row"><span class="meta-key">${escapeHtml(t('时间', 'Time'))}</span><span class="meta-val mono">${escapeHtml(formatFullActivityTime(it.timestamp))}</span></div>${noteText ? `<div class="meta-row"><span class="meta-key">${escapeHtml(t('详情', 'Details'))}</span><span class="meta-val mono">${escapeHtml(noteText)}</span></div>` : ''}${it.txHash ? `<div class="meta-row"><span class="meta-key">${escapeHtml(t('交易哈希', 'Tx Hash'))}</span><span class="meta-val flex items-center gap-2"><span class="mono">${escapeHtml(shortenAddr(it.txHash, 10, 8))}</span><button type="button" class="btn-ghost-sm" style="padding:2px 6px;color:var(--cyan-glow);" data-action="copy-text" data-val="${escapeHtml(it.txHash)}" data-label="${escapeHtml(t('交易哈希', 'Tx Hash'))}">${escapeHtml(t('复制', 'Copy'))}</button></span></div>` : ''}</div>${explorerUrl ? `<a id="tx-detail-explorer-link" href="${escapeHtml(explorerUrl)}" target="_blank" rel="noopener noreferrer" class="btn-primary" style="display:flex;align-items:center;justify-content:center;gap:6px;text-decoration:none;text-align:center;"><span>${escapeHtml(t('在区块浏览器中查看 ↗', 'View on Block Explorer ↗'))}</span></a>` : ''}`;
  }

  let _tokenDetailRenderWarned = false;
  const _blockscoutBlockedUntil = {};
  let _autoSyncCtrl = null;
  let _autoSyncBoundDoc = null;
  let _autoSyncBoundCapApp = null;

  function getTokenDetailSheetBridge() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g['__NEARCA_TOKEN_DETAIL_SHEET__'] : null;
    return bridge && typeof bridge.apply === 'function' ? bridge : null;
  }

  function buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn) {
    const tokens = getTokens();
    const res = tdDomain().buildTokenDetailHistoryProps({
      detailState: detailState(),
      wallet,
      symKey,
      chainFilter,
      isEn,
      getChainMeta: (bc) => (tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(bc) : null),
      resolveDisplayParts: resolveTxDisplayParts,
      formatRelTime: formatRelativeActivityTime,
      formatTime: formatActivityTime,
      formatConfirmBadge: formatTxConfirmBadgeText
    });
    setLastMergedItems(res.mergedItems);
    return res.props;
  }

  function buildTokenDetailViewModel() {
    const st = getState();
    const tokens = getTokens();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !detailState().symbolKey) return null;
    const group = resolveTokenDetailGroup(wallet, detailState().symbolKey);
    if (!group) return null;

    const res = tdDomain().buildTokenDetailViewModel({
      detailState: detailState(),
      wallet,
      group,
      lang: st.lang,
      pools: (st.staking && st.staking.pools) || (contracts && contracts.STAKING_POOLS) || [],
      deps: {
        formatBal,
        formatUsd,
        formatTokenPrice,
        getChainMeta: (bc) => tokens.getChainMeta(bc),
        getRecipient: getWalletDefaultRecipientForChain,
        isValidHttpsUrl,
        getPoolCategoryMeta,
        getPoolIconUrl,
        formatPoolApyText,
        resolveTxDisplayParts,
        formatRelativeActivityTime,
        formatActivityTime,
        formatTxConfirmBadgeText,
        onSelectChain: (ch) => setTokenDetailChain(ch),
        onOpenPool: (pid) => openTokenDetailPool(pid)
      }
    });
    if (!res) return null;
    setLastMergedItems(res.mergedItems);
    return res.viewModel;
  }

  function renderTokenDetailSheet() {
    const view = buildTokenDetailViewModel();
    if (!view) return false;
    const bridge = getTokenDetailSheetBridge();
    if (!bridge) {
      if (!_tokenDetailRenderWarned) {
        _tokenDetailRenderWarned = true;
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[token-detail] Preact 面板未加载，代币详情页保持空态');
        }
      }
      return false;
    }
    return bridge.apply(view);
  }

  function tokenDetailAction(actionType) {
    const st = getState();
    const wallet = st.getActiveWallet();
    const group = wallet && detailState().symbolKey ? resolveTokenDetailGroup(wallet, detailState().symbolKey) : null;
    const plan = tdDomain().planTokenDetailAction({
      wallet,
      detailState: detailState(),
      actionType,
      group,
      swapCatalog: actionType && String(actionType).toLowerCase() === 'bridge' ? getSwapTokenCatalog() : []
    });
    if (!plan || plan.kind === 'none') return;
    if (plan.kind === 'send') {
      quickActionSendFromEntry(plan.symbol, plan.blockchain, plan.assetId, plan.contractAddress);
      return;
    }
    if (plan.kind === 'receive') {
      closeAllSheets();
      openReceiveSheet(plan.receiveNet);
      return;
    }
    if (plan.kind === 'swap' || plan.kind === 'bridge') {
      closeAllSheets();
      quickActionSwapFromEntry(plan.assetId, plan.blockchain, plan.contractAddress);
      if (plan.kind === 'bridge' && plan.bridgeToAssetId) {
        st.swap.toAssetId = plan.bridgeToAssetId;
        st.swap.recipientAddress = '';
        renderSwapView();
      }
    }
  }

  function copyTokenDetailAddress() {
    const st = getState();
    const tokens = getTokens();
    const wallet = st.getActiveWallet();
    const group = wallet && detailState().symbolKey ? resolveTokenDetailGroup(wallet, detailState().symbolKey) : null;
    const resolved = tdDomain().resolveTokenDetailCopyAddress({
      wallet,
      detailState: detailState(),
      group,
      getRecipient: getWalletDefaultRecipientForChain,
      getChainMeta: (bc) => tokens.getChainMeta(bc),
      t
    });
    if (resolved) copyText(resolved.addr, resolved.label);
  }

  async function fetchExplorerJsonWithStatus(url, options = {}, timeoutMs = 6000) {
    const infra = getInfra();
    if (!infra) return { ok: false, status: 0, data: null };
    try {
      const res = await infra.requestJson(url, options, timeoutMs);
      if (!res || !res.ok) return { ok: false, status: (res && res.status) || 0, data: null };
      if (!res.data) return { ok: false, status: 403, data: null };
      return { ok: true, status: res.status || 200, data: res.data };
    } catch (_) {
      return { ok: false, status: 0, data: null };
    }
  }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
    const res = await fetchExplorerJsonWithStatus(url, options, timeoutMs);
    return res.ok ? res.data : null;
  }

  async function fetchTokenDetailHistoryAsync() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const symKey = detailState().symbolKey;
    const group = wallet && symKey ? resolveTokenDetailGroup(wallet, symKey) : null;
    if (!wallet || !group) return;
    return tdDomain().runTokenDetailHistoryFetch({
      detailState: detailState(),
      wallet,
      group,
      getActiveWalletId: () => st.activeWalletId,
      onRender: renderTokenDetailSheet,
      fetchOnChainHistory: (args) => tdDomain().fetchTokenDetailOnChainHistory({
        ...args,
        requestJson: fetchExplorerJsonWithStatus,
        blockscoutBlockedUntil: _blockscoutBlockedUntil,
        t,
        shortenAddr
      })
    });
  }

  function autoSyncController() {
    if (_autoSyncCtrl) return _autoSyncCtrl;
    const ctrl = tdDomain().createAutoPriceAndBalanceSyncController({
      isBackground: () => (typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden)),
      hasOpenBottomSheet: () => Boolean(typeof document !== 'undefined' && typeof document.querySelector === 'function' && document.querySelector('.bottom-sheet.open')),
      isLocked: () => Boolean(typeof isAppLocked === 'function' && isAppLocked()),
      getActiveWallet: () => { const st = getState(); return st ? st.getActiveWallet() : null; },
      isRefreshing: () => isRefreshing(),
      getActiveTab: () => { const st = getState(); return st ? st.activeTab : ''; },
      getPerpSubView: () => { const st = getState(); return st && st.perp ? st.perp.subView : ''; },
      refreshAllBalancesAsync: (fb) => refreshAllBalancesAsync(fb),
      bindLifecycle: ({ onBackground, onForeground }) => {
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && _autoSyncBoundDoc !== document) {
          _autoSyncBoundDoc = document;
          document.addEventListener('visibilitychange', () => {
            const bg = (typeof isAppInBackground === 'function' && isAppInBackground()) || Boolean(document.hidden);
            if (bg) onBackground(); else onForeground();
          });
        }
        const win = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis.window : null);
        const capApp = win && win.Capacitor && win.Capacitor.Plugins && win.Capacitor.Plugins.App ? win.Capacitor.Plugins.App : null;
        if (capApp && typeof capApp.addListener === 'function' && _autoSyncBoundCapApp !== capApp) {
          _autoSyncBoundCapApp = capApp;
          try {
            capApp.addListener('appStateChange', (stateInfo) => {
              const isActive = Boolean(stateInfo && stateInfo.isActive);
              if (typeof setCapAppBackgrounded === 'function') setCapAppBackgrounded(!isActive);
              if (!isActive) onBackground(); else onForeground();
            });
          } catch (_) {}
        }
      }
    });
    return (_autoSyncCtrl = ctrl);
  }

  function runAutoPriceAndBalanceSyncTick() { return autoSyncController().runTick(); }
  function stopAutoPriceAndBalanceSync(opts = {}) { return autoSyncController().stop(opts); }
  function resumeAutoPriceAndBalanceSyncOnActive() { return autoSyncController().resumeOnActive(); }
  function startAutoPriceAndBalanceSync(opts = {}) { return autoSyncController().start(opts); }

  return {
    recordWalletActivity,
    getExplorerAddressUrl,
    getExplorerTxUrl,
    resolveTokenDetailGroup,
    resolveTokenDetailActiveEntry,
    openTokenDetailSheet,
    setTokenDetailChain,
    openTokenDetailPool,
    formatActivityTime,
    formatFullActivityTime,
    formatRelativeActivityTime,
    formatTxConfirmBadgeText,
    resolveTxDisplayParts,
    getMergedTokenHistoryItems,
    openAllTokenHistorySheet,
    openAllMiningPayoutHistorySheet,
    navigateBackFromTxHistory,
    navigateBackFromTxDetail,
    openTxDetailSheet,
    renderCompactTxPreviewHtml,
    renderTxHistorySheet,
    renderTxDetailSheet,
    buildTokenDetailHistoryProps,
    buildTokenDetailViewModel,
    renderTokenDetailSheet,
    tokenDetailAction,
    copyTokenDetailAddress,
    fetchExplorerJsonWithStatus,
    fetchJsonWithTimeout,
    fetchTokenDetailHistoryAsync,
    runAutoPriceAndBalanceSyncTick,
    stopAutoPriceAndBalanceSync,
    resumeAutoPriceAndBalanceSyncOnActive,
    startAutoPriceAndBalanceSync
  };
}
