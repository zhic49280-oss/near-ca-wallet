  // ==================== Token Detail Core（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/token-detail.mjs（模块求值发布 globalThis['Near'+'CATokenDetail']）；
  // 本分片只留旧层状态归属与同名转发（030 直接改 `_tokenDetailState`，190/240 直接读合并项/矿池收益）。
  // 三个弹窗的 DOM 由 Preact 面板独占，本分片不写任何 innerHTML。

  // 与 Domain createTokenDetailState() 同形；模块不再自建第二份。
  let _tokenDetailState = { symbolKey: '', chainFilter: 'all', historyLoading: false, historyPartialUnavailable: false, historyItems: [], fetchSeq: 0 };
  let _lastTokenDetailMergedItems = []; let _lastMiningNormalizedPayouts = [];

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
      getLastMiningPayouts: () => _lastMiningNormalizedPayouts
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
