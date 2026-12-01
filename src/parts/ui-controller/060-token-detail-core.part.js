  // ==================== Token Detail Core & Activity Delegates ====================
  // 业务逻辑迁至 src/domain/wallet/token-detail-{history,flow}.mjs（浏览器走 NearCAExecution.tokenDetail，Node 走 safeRequire）。

  let _tdDomainFallback = null;
  function tdDomain() {
    const bridged = typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenDetail;
    if (bridged && typeof bridged.getMergedTokenHistoryItems === 'function') return bridged;
    if (!_tdDomainFallback) {
      _tdDomainFallback = Object.assign(
        {},
        safeRequire('./domain/wallet/token-detail-history.mjs') || {},
        safeRequire('./domain/wallet/token-detail-flow.mjs') || {}
      );
    }
    return _tdDomainFallback;
  }

  let _tokenDetailState = tdDomain().createTokenDetailState
    ? tdDomain().createTokenDetailState()
    : { symbolKey: '', chainFilter: 'all', historyLoading: false, historyPartialUnavailable: false, historyItems: [], fetchSeq: 0 };
  let _lastTokenDetailMergedItems = [];
  let _lastMiningNormalizedPayouts = [];
  let _txDetailFetchSeq = 0;
  let _tokenDetailCtrl = null;

  function tokenDetailController() {
    const bridged = typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenDetail;
    if (_tokenDetailCtrl && (!bridged || _tokenDetailCtrl._domain === bridged)) return _tokenDetailCtrl;
    const ctrl = tdDomain().createTokenDetailController({
      getDetailState: () => _tokenDetailState,
      getActiveWallet: () => getState().getActiveWallet(),
      getTxModal: () => getState().txModal,
      getLastMergedItems: () => _lastTokenDetailMergedItems,
      getLastMiningPayouts: () => _lastMiningNormalizedPayouts,
      clearSheetScrollPositions: (ids) => {
        if (typeof _sheetScrollPositions !== 'undefined' && _sheetScrollPositions) {
          ids.forEach((id) => { delete _sheetScrollPositions[id]; });
        }
      },
      saveSheetScrollPosition: (id) => {
        if (typeof saveSheetScrollPosition === 'function') saveSheetScrollPosition(id);
      },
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
    });
    ctrl._domain = bridged || null;
    return (_tokenDetailCtrl = ctrl);
  }

  function recordWalletActivity(wallet, activity = {}) {
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return tdDomain().recordWalletActivity(wallet, activity, {
      saveWallets: st && typeof st.saveWallets === 'function' ? () => st.saveWallets() : null,
      onRecorded: () => {
        if (fw && typeof fw.notifyFrameworkState === 'function') fw.notifyFrameworkState('swap');
      }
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
    return tdDomain().getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride, _tokenDetailState.historyItems);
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
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountTxHistorySheetPanel === 'function') {
      fw.mountTxHistorySheetPanel(listEl, {
        items, fallbackSym: _tokenDetailState.symbolKey || '', isEn: st.lang === 'en',
        resolveTxDisplayParts, formatActivityTime, formatTxConfirmBadgeText,
        getChainMeta: (bc) => (tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(bc) : null),
        getExplorerTxUrl, isValidHttpsUrl, shortenAddr
      });
      return;
    }
    if (items.length === 0) {
      listEl.innerHTML = `<div style="color:var(--text-muted);text-align:center;padding:24px 0;">${escapeHtml(t('暂无交易记录', 'No transactions found'))}</div>`;
      return;
    }
    listEl.innerHTML = items.slice(0, 40).map((it, idx) => {
      const parts = resolveTxDisplayParts(it, it.symbol || _tokenDetailState.symbolKey || '');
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
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountTxDetailPanel === 'function') {
      fw.mountTxDetailPanel(body, {
        item: it || null, fallbackSym: _tokenDetailState.symbolKey || '', isEn: st.lang === 'en',
        resolveTxDisplayParts, formatFullActivityTime,
        getChainMeta: (bc) => (tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(bc) : null),
        getExplorerTxUrl, isValidHttpsUrl, shortenAddr
      });
      return;
    }
    if (!it) { unmountPreactContainer(body); return; }
    const sym = String(it.symbol || _tokenDetailState.symbolKey || '').toUpperCase();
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
