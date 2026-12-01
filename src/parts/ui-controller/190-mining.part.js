  // ==================== Deep Mining Pro Sheet (Thin Adapter) ====================
  // 矿工查询编排、代际守卫与视图模型计算已迁至 src/domain/tools/tools-ui-controller.mjs；
  // 本分片仅保留 DOM 读写、Preact 面板挂载与静态 Web 环境检测端口。

  let _miningCtrl = null;
  const miningFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
  const setMiningText = (id, text) => { const el = $(id); if (el) el.textContent = text; };

  function getMiningCtrl() {
    if (_miningCtrl) return _miningCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.toolsUi)
      || safeRequire('./domain/tools/tools-ui-controller.mjs')
      || null;
    if (!mod || typeof mod.createMiningController !== 'function') {
      throw Object.assign(new Error('Mining controller unavailable'), { code: 'MINING_CONTROLLER_UNAVAILABLE' });
    }
    _miningCtrl = mod.createMiningController({
      getState,
      getMining,
      ensureMiningLoaded: ensureMiningProLoaded,
      t,
      formatBal,
      toUserFriendlyError,
      isStaticWeb: () => Boolean(typeof window !== 'undefined' && window.location && !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '') && !window.Capacitor?.Plugins?.CapacitorHttp),
      openSheet: (id) => openSheet(id),
      readAddressInput: () => $('mining-address-input')?.value || '',
      writeAddressInput: (v) => { const inp = $('mining-address-input'); if (inp) inp.value = v; },
      setQueryBusy: (busy, label, triggerTarget) => {
        const btn = $('btn-mining-query') || (triggerTarget?.closest ? triggerTarget.closest('button') : null);
        if (btn) { btn.disabled = Boolean(busy); btn.textContent = label; }
      },
      renderWatchlist: renderMiningWatchlist,
      renderPoolSelector: renderMiningPoolSelector,
      renderNetworkBar: renderMiningNetworkBar,
      renderTelemetry: renderMiningTelemetry,
      showToast
    });
    return _miningCtrl;
  }

  function renderMiningNetworkBar() {
    const st = getState();
    const el = $('mining-network-bar');
    const fw = miningFw();
    if (el && fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(el, { mode: 'network', network: st.mining.networkStats?.network || null, isEn: st.lang === 'en' });
    }
  }

  function renderMiningPoolSelector() {
    const poolKey = getState().mining.poolKey || 'auto';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#sheet-mining-pro [data-pool]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-pool') === poolKey));
    }
  }

  function renderMiningWatchlist() {
    const mining = getMining();
    const wrap = $('mining-watchlist');
    const fw = miningFw();
    if (wrap && mining && fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(wrap, { mode: 'watchlist', watchlist: mining.getSavedMinerAddresses(), isEn: getState().lang === 'en', shortenAddr });
    }
  }

  function renderMiningTelemetry() {
    const st = getState();
    const view = getMiningCtrl().buildTelemetryView();
    if (!view) return;
    setMiningText('mining-kpi-30m', view.hashrateCurrentText);
    setMiningText('mining-kpi-3h', view.hashrate3hText);
    setMiningText('mining-kpi-24h', view.hashrate24hText);
    setMiningText('mining-kpi-unpaid', view.unpaidText);
    setMiningText('mining-kpi-share-rate', view.shareRateText);
    setMiningText('mining-kpi-share-counts', view.shareCountsText);
    setMiningText('mining-threshold-label', view.thresholdLabel);
    if ($('mining-payout-progress')) $('mining-payout-progress').style.width = `${view.payoutProgressPct}%`;

    const fw = miningFw();
    const tbody = $('mining-workers-tbody');
    if (tbody && fw && typeof fw.mountMiningWorkersPanel === 'function') {
      fw.mountMiningWorkersPanel(tbody, { workers: view.workers, loading: Boolean(st.mining?.loading), isEn: st.lang === 'en' });
    }
    setMiningText('mining-payouts-title', view.payoutsTitle);
    const payoutsEl = $('mining-payouts-list');
    const payoutsAllBtn = $('mining-payouts-all-btn');
    if (!payoutsEl) return;
    _lastMiningNormalizedPayouts = view.payouts;
    if (payoutsAllBtn) payoutsAllBtn.classList.toggle('hidden', _lastMiningNormalizedPayouts.length === 0);
    if (fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(payoutsEl, { mode: 'payouts', payouts: _lastMiningNormalizedPayouts, isOnChainMode: view.isOnChainMode, isEn: st.lang === 'en' });
    } else {
      payoutsEl.innerHTML = _lastMiningNormalizedPayouts.length === 0
        ? `<div class="text-muted" style="font-size:11.5px;text-align:center;padding:8px;">${view.isOnChainMode ? t('暂无链上转入记录', 'No incoming transfers') : t('暂无打款记录', 'No payout history')}</div>`
        : renderCompactTxPreviewHtml(_lastMiningNormalizedPayouts, 'mining', 'PRL');
    }
  }

  const openMiningProSheet = () => getMiningCtrl().openSheet();
  const refreshMiningNetworkBar = () => getMiningCtrl().refreshNetworkBar();
  const setMiningPoolKey = (poolKey) => getMiningCtrl().setPoolKey(poolKey);
  const selectSavedMiner = (addr) => getMiningCtrl().selectSavedMiner(addr);
  const saveCurrentMinerAddress = () => getMiningCtrl().saveCurrentAddress();
  const removeSavedMiner = (addr) => getMiningCtrl().removeSavedMiner(addr);
  const runMiningDeepQuery = () => getMiningCtrl().runDeepQuery(typeof event !== 'undefined' ? event?.target : null);
