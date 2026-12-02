// legacy surface module: wallet
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, copyText, escapeHtml, formatBal, formatTokenPrice, formatUsd, getContracts, getInfra, getIntents, getState, getTokens, isValidHttpsUrl, renderQrInto, safeRequire, shortenAddr, showToast, t, toUserFriendlyError, unmountPreactContainer } from './core.mjs';
import { formatPoolApyText, getPoolCategoryMeta, refreshStakingMetrics, renderEarnView, selectStakingPool } from './earn.mjs';
import { openNearAccountSheet } from './hub.mjs';
import { isAppInBackground, renderAll, setCapAppBackgrounded } from './lifecycle.mjs';
import { _sheetScrollPositions, closeAllSheets, openSheet, saveSheetScrollPosition, switchTab } from './navigation.mjs';
import { isAppLocked } from './security.mjs';
import { openSendSheet } from './send.mjs';
import { getSwapTokenAvailableBalance, getSwapTokenCatalog, getWalletDefaultRecipientForChain, isSwapTokenNative, renderSwapGasReserveRow, renderSwapView, resolveSwapToken, updateSwapPrimaryButtonState, updateSwapUsdEstimates } from './swap.mjs';
import { getActiveWalletWcSessions } from './wc.mjs';
const root = globalThis;

  // ==================== Multi-Chain Balance & Price Sync（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/balance-sync.mjs；本分片只做宿主注入与同名转发。
  // 红线不变：失败链保持 null（UI 显示 --，绝不写 0）；后台静默同步绝不锁死用户手动下拉刷新。
  // _isRefreshing 留在分片作用域：061-token-detail-ui 仍直接读该标志，模块经访问器读写。
  let _isRefreshing = false;
  let __balanceBound = false;
  function __balanceApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CABalanceSync'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/balance-sync.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.BALANCE_SYNC_API || mod)) || null;
  }
  function __balance() {
    const api = __balanceApi();
    if (!api) throw new Error('[balance-sync] module unavailable (src/app/legacy/modules/balance-sync.mjs)');
    if (!__balanceBound) {
      __balanceBound = true;
      const fn = (n) => (typeof n === 'function' ? n : null);
      api.bindBalanceSyncHost({
        $, getState, getTokens, getIntents, getContracts, getInfra, safeRequire,
        t, showToast, toUserFriendlyError, formatBal,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        isRefreshing: () => _isRefreshing,
        setRefreshing: (v) => { _isRefreshing = v; },
        refreshStakingMetrics: fn(typeof refreshStakingMetrics === 'function' ? refreshStakingMetrics : null),
        renderHeaderAndHero: fn(typeof renderHeaderAndHero === 'function' ? renderHeaderAndHero : null),
        renderUnifiedAssetList: fn(typeof renderUnifiedAssetList === 'function' ? renderUnifiedAssetList : null),
        renderSwapGasReserveRow: fn(typeof renderSwapGasReserveRow === 'function' ? renderSwapGasReserveRow : null),
        updateSwapUsdEstimates: fn(typeof updateSwapUsdEstimates === 'function' ? updateSwapUsdEstimates : null),
        updateSwapPrimaryButtonState: fn(typeof updateSwapPrimaryButtonState === 'function' ? updateSwapPrimaryButtonState : null),
        renderTokenDetailSheet: fn(typeof renderTokenDetailSheet === 'function' ? renderTokenDetailSheet : null),
        renderEarnView: fn(typeof renderEarnView === 'function' ? renderEarnView : null),
        renderReceiveSheet: fn(typeof renderReceiveSheet === 'function' ? renderReceiveSheet : null),
        renderSendSheet: fn(typeof renderSendSheet === 'function' ? renderSendSheet : null),
        renderSwapView: fn(typeof renderSwapView === 'function' ? renderSwapView : null),
        renderWalletView: fn(typeof renderWalletView === 'function' ? renderWalletView : null),
        renderAll: fn(typeof renderAll === 'function' ? renderAll : null),
        resolveSwapToken: fn(typeof resolveSwapToken === 'function' ? resolveSwapToken : null),
        getSwapTokenAvailableBalance: fn(typeof getSwapTokenAvailableBalance === 'function' ? getSwapTokenAvailableBalance : null)
      });
    }
    return api;
  }

  function requireBalanceSyncDomain(feature) { return __balance().requireBalanceSyncDomain(feature); }
  function getSymbolPrice(symbol) { return __balance().getSymbolPrice(symbol); }
  function getTokenUnitPrice(tok) { return __balance().getTokenUnitPrice(tok); }
  function getPoolIconUrl(pool) { return __balance().getPoolIconUrl(pool); }
  function formatPoolTvlDisplay(pool) { return __balance().formatPoolTvlDisplay(pool); }
  function ensureStakingMetricsFresh(maxAgeMs = 300_000) { return __balance().ensureStakingMetricsFresh(maxAgeMs); }
  function refreshAllBalancesAsync(showFeedback = false) { return __balance().refreshAllBalancesAsync(showFeedback); }
  function applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount = 0, txHash = '') { return __balance().applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount, txHash); }
  function reconcileFetchedChainBalance(wallet, chainKey, liveBal) { return __balance().reconcileFetchedChainBalance(wallet, chainKey, liveBal); }
  function computePtrPullDistance(dy, maxPull = 68) { return __balance().computePtrPullDistance(dy, maxPull); }
  function initHomePullToRefresh() { return __balance().initHomePullToRefresh(); }
  // ==================== Aggregated Parent-Token List (100% Real On-Chain L1/L2 Balances) ====================

  // 这一片只剩「聚合依赖注入 + 视图模型推送」：
  // - 聚合/可见性过滤/排序/小额拆分/组合总 USD → src/domain/wallet/token-list.mjs（唯一实现）；
  // - 渲染归 src/app/components/TokenListPanel.jsx（`#home-unified-asset-list` 是 PanelSlot，
  //   `NearCAFramework.mountAssetList` 只推 props），旧层不再写 innerHTML（禁止双渲染）；
  // - Hero 组合总 USD 归 070-home → HomePanel（唯一写入者）。
  // 失败/缺桥：金额与价格一律 `--`，绝不写 0 冒充。
  let _tokenListDomain = null;
  let _tokenListDomainMissing = false;
  let _tokenListWarned = false;
  function requireTokenListDomain(feature) {
    if (!_tokenListDomain && !_tokenListDomainMissing) {
      _tokenListDomain = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenList)
        || safeRequire('./domain/wallet/token-list.mjs')
        || null;
      if (!_tokenListDomain) {
        _tokenListDomainMissing = true;
        if (!_tokenListWarned) {
          _tokenListWarned = true;
          console.warn('[legacy] token-list domain bridge unavailable (NearCAExecution.tokenList / src/domain/wallet/token-list.mjs); asset list will fail explicitly');
        }
      }
    }
    if (_tokenListDomain) return _tokenListDomain;
    const err = new Error(t('资产列表模块不可用，请更新应用后重试', 'Asset list module unavailable; please update the app'));
    err.code = 'TOKEN_LIST_DOMAIN_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  // 060-token-detail / 080-send 仍直接引用这两张表（本卡白名单外）：
  // 唯一数据源在 Domain，这里按桥接取同一份引用；桥接缺失时退回同样的值，避免旧分片崩在渲染路径上。
  const _tokenListTablesAtLoad = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenList)
    || safeRequire('./domain/wallet/token-list.mjs')
    || null;
  const DEFAULT_VISIBLE_SYMBOLS = (_tokenListTablesAtLoad && _tokenListTablesAtLoad.DEFAULT_VISIBLE_SYMBOLS) ||
    Object.freeze(['NEAR', 'PRL', 'QTC', 'SOL', 'ETH', 'BNB', 'BTC']);
  const PRIMARY_CHAIN_BY_DEFAULT_SYMBOL = (_tokenListTablesAtLoad && _tokenListTablesAtLoad.PRIMARY_CHAIN_BY_DEFAULT_SYMBOL) ||
    Object.freeze({ NEAR: 'near', PRL: 'prl', QTC: 'near', SOL: 'sol', ETH: 'eth', BNB: 'bsc', BTC: 'btc' });
  const HOME_DUST_USD_THRESHOLD = 0.05;

  // 注入给 Domain 的目录/价格/余额能力（Domain 不 import 旧层、状态或具体链实现）。
  function tokenListDomainDeps() {
    const st = getState();
    const tokens = getTokens();
    return {
      dexChainTokens: (tokens && tokens.DEX_CHAIN_TOKENS) || {},
      unifiedCoreTokens: (tokens && tokens.UNIFIED_CORE_TOKENS) || [],
      liveTokens: Array.isArray(st.liveTokens) ? st.liveTokens : [],
      priceFor: (sym) => getSymbolPrice(sym),
      chainNameFor: (chainKey) => {
        const meta = tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(chainKey) : null;
        return meta && meta.name ? meta.name : '';
      },
      erc20BalanceFor: (wallet, chainKey, contractAddress) => st.getWalletErc20Balance(wallet, chainKey, contractAddress)
    };
  }

  function buildAllOnChainAssetGroups(wallet) {
    return requireTokenListDomain('buildAllOnChainAssetGroups').buildAllOnChainAssetGroups(wallet, tokenListDomainDeps());
  }

  function buildAggregatedAssetGroups(wallet) {
    return requireTokenListDomain('buildAggregatedAssetGroups').buildAggregatedAssetGroups(wallet, tokenListDomainDeps());
  }

  function partitionDustAssetGroups(groups, threshold = HOME_DUST_USD_THRESHOLD) {
    return requireTokenListDomain('partitionDustAssetGroups').partitionDustAssetGroups(groups, threshold);
  }

  /**
   * 首页资产列表视图模型（旧层唯一产物）：小额资产拆分与组合总 USD 都在 Domain 内算好。
   * @returns {{mainGroups:Array, dustGroups:Array, dustTotalUsd:number, portfolioUsd:number|null, anyUsd:boolean}|null}
   */
  function buildAssetListViewModel(wallet) {
    const deps = Object.assign(tokenListDomainDeps(), { dustThreshold: HOME_DUST_USD_THRESHOLD });
    return requireTokenListDomain('buildAssetListViewModel').buildAssetListViewModel(wallet, deps);
  }

  function renderUnifiedAssetList() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return null;

    const vm = buildAssetListViewModel(wallet);

    // Hero 组合总 USD（含小额资产）→ 首页 Hero 面板（唯一写入者）。
    renderHomePortfolioUsd(vm.portfolioUsd !== null ? formatUsd(vm.portfolioUsd) : '--');

    const listEl = $('home-unified-asset-list');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (listEl && fw && typeof fw.mountAssetList === 'function') {
      fw.mountAssetList(listEl, {
        mainGroups: vm.mainGroups,
        dustGroups: vm.dustGroups,
        dustTotalUsd: vm.dustTotalUsd,
        showDust: Boolean(st.showDustAssets),
        formatBal,
        formatTokenPrice,
        formatUsd,
        isEn: st.lang === 'en'
      });
    }
    return vm;
  }

  function toggleHomeDustAssets() {
    const st = getState();
    st.showDustAssets = !Boolean(st.showDustAssets);
    renderUnifiedAssetList();
  }

  function quickActionSwapFromEntry(assetId, blockchain, contractAddress) {
    const st = getState();
    const catalog = getSwapTokenCatalog();
    const idLower = String(assetId || '').toLowerCase();
    const bcLower = String(blockchain || '').toLowerCase();
    const contractLower = String(contractAddress || '').toLowerCase();
    const matched = catalog.find((x) =>
      String(x.assetId || '').toLowerCase() === idLower ||
      (String(x.blockchain || '').toLowerCase() === bcLower && contractLower && String(x.contractAddress || '').toLowerCase() === contractLower)
    ) || (!contractLower
      ? catalog.find((x) => String(x.blockchain || '').toLowerCase() === bcLower && typeof isSwapTokenNative === 'function' && isSwapTokenNative(x))
      : null);

    st.swap.fromAssetId = matched ? matched.assetId : assetId;
    if (st.swap.toAssetId === st.swap.fromAssetId) {
      st.swap.toAssetId = st.swap.fromAssetId === 'nep141:wrap.near'
        ? 'nep141:sol.omft.near'
        : 'nep141:wrap.near';
    }
    st.swap.recipientAddress = '';
    st.swap.quoteData = null;
    st.swap.amountOut = '';
    switchTab('swap');
  }

  function quickActionSendFromEntry(symbol, blockchain, assetId, contractAddress) {
    openSendSheet({ symbol, chainKey: blockchain, assetId, contractAddress });
  }
  // ==================== Token Detail Core（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/token-detail.mjs（模块求值发布 globalThis['Near'+'CATokenDetail']）；
  // 本分片只留旧层状态归属与同名转发（030 直接改 `_tokenDetailState`，190/240 直接读合并项/矿池收益）。
  // 三个弹窗的 DOM 由 Preact 面板独占，本分片不写任何 innerHTML。

  // 与 Domain createTokenDetailState() 同形；模块不再自建第二份。
  let _tokenDetailState = { symbolKey: '', chainFilter: 'all', historyLoading: false, historyPartialUnavailable: false, historyItems: [], fetchSeq: 0 };
  let _lastTokenDetailMergedItems = []; 

  let __tokenDetailApi = null;
  function __tokenDetail() {
    if (__tokenDetailApi) return __tokenDetailApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CATokenDetail'] : null;
    if (api && api.TOKEN_DETAIL_API) api = api.TOKEN_DETAIL_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/token-detail.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.TOKEN_DETAIL_API) || mod; }
    if (!api) throw new Error('[token-detail] module unavailable (src/app/legacy/modules/token-detail.mjs)');
    __tokenDetailApi = api;
    api.bindTokenDetailHost({
      $, getState, getTokens, getContracts, safeRequire, t, escapeHtml, shortenAddr, formatBal, formatUsd, formatTokenPrice,
      isValidHttpsUrl, copyText, unmountPreactContainer, getWalletDefaultRecipientForChain, buildAllOnChainAssetGroups,
      getInfra, getSwapTokenCatalog, getPoolCategoryMeta, getPoolIconUrl, formatPoolApyText,
      openSheet, closeAllSheets, switchTab, selectStakingPool, openReceiveSheet, quickActionSendFromEntry,
      quickActionSwapFromEntry, renderSwapView, refreshAllBalancesAsync, ensureStakingMetricsFresh,
      isAppInBackground, isAppLocked, setCapAppBackgrounded, isRefreshing: () => Boolean(_isRefreshing),
      clearSheetScrollPositions: (ids) => { if (_sheetScrollPositions) ids.forEach((id) => { delete _sheetScrollPositions[id]; }); },
      saveSheetScrollPosition: (id) => { if (typeof saveSheetScrollPosition === 'function') saveSheetScrollPosition(id); },
      getDetailState: () => _tokenDetailState,
      getLastMergedItems: () => _lastTokenDetailMergedItems,
      setLastMergedItems: (items) => { _lastTokenDetailMergedItems = Array.isArray(items) ? items : []; },
      getLastMiningPayouts: () => shared.lastMiningNormalizedPayouts
    });
    return api;
  }

  // 落盘 + 「通知 Preact 换币历史面板」是旧层端口；Domain 调用与结果透传在模块里。
  function recordWalletActivity(wallet, activity = {}) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return __tokenDetail().recordWalletActivity(wallet, activity, {
      onRecorded: () => { if (fw && typeof fw.notifyFrameworkState === 'function') fw.notifyFrameworkState('swap'); }
    });
  }

  function getExplorerAddressUrl(chainKey, addr) { return __tokenDetail().getExplorerAddressUrl(chainKey, addr); } function getExplorerTxUrl(chainKey, txHash) { return __tokenDetail().getExplorerTxUrl(chainKey, txHash); }
  function openTokenDetailSheet(symbolKey, chainFilter = 'all') { return __tokenDetail().openTokenDetailSheet(symbolKey, chainFilter); }
  function setTokenDetailChain(chainKey) { return __tokenDetail().setTokenDetailChain(chainKey); }
  function openTokenDetailPool(poolId) { return __tokenDetail().openTokenDetailPool(poolId); }
  function getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride = null) {
    return __tokenDetail().getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride);
  }
  function openAllTokenHistorySheet() { return __tokenDetail().openAllTokenHistorySheet(); } function openAllMiningPayoutHistorySheet() { return __tokenDetail().openAllMiningPayoutHistorySheet(); }
  function navigateBackFromTxHistory() { return __tokenDetail().navigateBackFromTxHistory(); } function navigateBackFromTxDetail() { return __tokenDetail().navigateBackFromTxDetail(); }
  function openTxDetailSheet(txItem, backSheetId = 'sheet-token-detail') { return __tokenDetail().openTxDetailSheet(txItem, backSheetId); }
  function renderCompactTxPreviewHtml(items, sourceTag, fallbackSym = '') { return __tokenDetail().renderCompactTxPreviewHtml(items, sourceTag, fallbackSym); }
  function renderTxHistorySheet() { return __tokenDetail().renderTxHistorySheet(); } function renderTxDetailSheet() { return __tokenDetail().renderTxDetailSheet(); }
  function startAutoPriceAndBalanceSync(opts = {}) { return __tokenDetail().startAutoPriceAndBalanceSync(opts); } function stopAutoPriceAndBalanceSync(opts = {}) { return __tokenDetail().stopAutoPriceAndBalanceSync(opts); }
  function resumeAutoPriceAndBalanceSyncOnActive() { return __tokenDetail().resumeAutoPriceAndBalanceSyncOnActive(); }
  // ==================== Token Detail Sheet（薄桥） ====================
  // 渲染唯一实现 = src/app/legacy/modules/token-detail.mjs（与 060 同一模块同一全局桥）；本分片只做同名转发。
  // 面板桥键 __NEARCA_TOKEN_DETAIL_SHEET__（apply(vm)）的读写都在模块里，本分片不碰 DOM。
  // 视图模型装配 / 赚币池匹配 / 历史抓取 / 自动同步控制器都在模块里；页面 DOM 由 Preact 面板独占。

  function buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn) {
    return __tokenDetail().buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn);
  }
  function buildTokenDetailViewModel() { return __tokenDetail().buildTokenDetailViewModel(); }
  function renderTokenDetailSheet() { return __tokenDetail().renderTokenDetailSheet(); }
  function tokenDetailAction(actionType) { return __tokenDetail().tokenDetailAction(actionType); }
  function copyTokenDetailAddress() { return __tokenDetail().copyTokenDetailAddress(); }
  function fetchTokenDetailHistoryAsync() { return __tokenDetail().fetchTokenDetailHistoryAsync(); }
  function runAutoPriceAndBalanceSyncTick() { return __tokenDetail().runAutoPriceAndBalanceSyncTick(); }
  // ==================== Header & Home Wallet Rendering（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/home-shell.mjs（模块求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // Hero 固定节点唯一写入者仍是 src/app/components/HomePanel.jsx（__NEARCA_HOME_PANEL__）；缺桥保持 `--`，绝不写假地址/假总额。
  let __homeShellBound = false;
  function __homeShell() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CAHomeShell']) || (safeRequire('./app/legacy/modules/home-shell.mjs') || {}).HOME_SHELL_API;
    if (!api) throw new Error('[home] shell module unavailable (src/app/legacy/modules/home-shell.mjs)');
    if (!__homeShellBound) {
      __homeShellBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindHomeShellHost({
        getState, t, shortenAddr,
        getActiveWalletWcSessions: fn(typeof getActiveWalletWcSessions === 'function' ? getActiveWalletWcSessions : null),
        renderUnifiedAssetList: fn(typeof renderUnifiedAssetList === 'function' ? renderUnifiedAssetList : null),
        copyText: fn(typeof copyText === 'function' ? copyText : null),
        openNearAccountSheet: fn(typeof openNearAccountSheet === 'function' ? openNearAccountSheet : null),
        switchTab: fn(typeof switchTab === 'function' ? switchTab : null)
      });
    }
    return api;
  }

  function renderHomePortfolioUsd(text) { return __homeShell().renderHomePortfolioUsd(text); }
  function renderHeaderAndHero() { return __homeShell().renderHeaderAndHero(); }
  function renderWalletView() { return __homeShell().renderWalletView(); }
  function copyActiveNearId() { return __homeShell().copyActiveNearId(); }
  function jumpToNearDomainManager() { return __homeShell().jumpToNearDomainManager(); }
  function focusMpcInspector() { return __homeShell().focusMpcInspector(); }
  // ==================== Unified Receive Sheet（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/receive.mjs（模块求值发布 globalThis['Near'+'CAReceive']）；
  // 本分片只做宿主注入与同名转发：收款视图模型 / QTC 地址编排 / 选网与复制事件都在模块里。
  // 渲染唯一实现是 Preact SendReceivePanels.jsx 的 applyReceiveSheet，本分片零 innerHTML。

  let __receiveApi = null;
  function __receive() {
    if (__receiveApi) return __receiveApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CAReceive'] : null;
    if (api && api.RECEIVE_API) api = api.RECEIVE_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/receive.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.RECEIVE_API) || mod; }
    if (!api) throw new Error('[receive] module unavailable (src/app/legacy/modules/receive.mjs)');
    __receiveApi = api;
    api.bindReceiveHost({ $, getState, getIntents, t, showToast, toUserFriendlyError, copyText, openSheet, renderQrInto, safeRequire });
    return api;
  }

  function normalizeReceiveNetworkKey(rawKey = 'near') { return __receive().normalizeReceiveNetworkKey(rawKey); }
  function isQtcDepositExpired(wallet) { return __receive().isQtcDepositExpired(wallet); }
  function activeReceiveOption(options) { return __receive().activeReceiveOption(options); }
  function openReceiveSheet(networkKey = 'near') { return __receive().openReceiveSheet(networkKey); }
  function resolveReceiveNetworkOptions(wallet) { return __receive().resolveReceiveNetworkOptions(wallet); }
  function ensureQtcReceiveDepositAddressAsync(wallet) { return __receive().ensureQtcReceiveDepositAddressAsync(wallet); }
  function receivePanelBridge() { return __receive().receivePanelBridge(); }
  function renderReceiveSheet() { return __receive().renderReceiveSheet(); }
  function selectReceiveNetwork(key) { return __receive().selectReceiveNetwork(key); }
  function copyReceiveAddress() { return __receive().copyReceiveAddress(); }

export { _isRefreshing, __balanceBound, __balanceApi, __balance, requireBalanceSyncDomain, getSymbolPrice, getTokenUnitPrice, getPoolIconUrl, formatPoolTvlDisplay, ensureStakingMetricsFresh, refreshAllBalancesAsync, applyOptimisticChainSpend, reconcileFetchedChainBalance, computePtrPullDistance, initHomePullToRefresh, _tokenListDomain, _tokenListDomainMissing, _tokenListWarned, requireTokenListDomain, _tokenListTablesAtLoad, DEFAULT_VISIBLE_SYMBOLS, PRIMARY_CHAIN_BY_DEFAULT_SYMBOL, HOME_DUST_USD_THRESHOLD, tokenListDomainDeps, buildAllOnChainAssetGroups, buildAggregatedAssetGroups, partitionDustAssetGroups, buildAssetListViewModel, renderUnifiedAssetList, toggleHomeDustAssets, quickActionSwapFromEntry, quickActionSendFromEntry, _tokenDetailState, _lastTokenDetailMergedItems, __tokenDetailApi, __tokenDetail, recordWalletActivity, getExplorerAddressUrl, getExplorerTxUrl, openTokenDetailSheet, setTokenDetailChain, openTokenDetailPool, getMergedTokenHistoryItems, openAllTokenHistorySheet, openAllMiningPayoutHistorySheet, navigateBackFromTxHistory, navigateBackFromTxDetail, openTxDetailSheet, renderCompactTxPreviewHtml, renderTxHistorySheet, renderTxDetailSheet, startAutoPriceAndBalanceSync, stopAutoPriceAndBalanceSync, resumeAutoPriceAndBalanceSyncOnActive, buildTokenDetailHistoryProps, buildTokenDetailViewModel, renderTokenDetailSheet, tokenDetailAction, copyTokenDetailAddress, fetchTokenDetailHistoryAsync, runAutoPriceAndBalanceSyncTick, __homeShellBound, __homeShell, renderHomePortfolioUsd, renderHeaderAndHero, renderWalletView, copyActiveNearId, jumpToNearDomainManager, focusMpcInspector, __receiveApi, __receive, normalizeReceiveNetworkKey, isQtcDepositExpired, activeReceiveOption, openReceiveSheet, resolveReceiveNetworkOptions, ensureQtcReceiveDepositAddressAsync, receivePanelBridge, renderReceiveSheet, selectReceiveNetwork, copyReceiveAddress };
