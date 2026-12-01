  // ==================== Solana Rent Reclaim & Dust Burn (Thin Adapter) ====================
  // 扫描/选择/防重入/预览/步进器编排已迁至 src/domain/tools/tools-ui-controller.mjs；
  // 本分片仅保留 DOM 端口注入、按钮状态写入与 Preact 面板挂载。

  let _solRentCtrl = null;
  let _solRentRefreshPrev = '';
  let _solRentExecPrev = '';

  const solRentFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);

  function getSolRentCtrl() {
    if (_solRentCtrl) return _solRentCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.toolsUi)
      || safeRequire('./domain/tools/tools-ui-controller.mjs')
      || null;
    if (!mod || typeof mod.createSolRentController !== 'function') {
      throw Object.assign(new Error('Solana rent controller unavailable'), { code: 'SOL_RENT_CONTROLLER_UNAVAILABLE' });
    }
    _solRentCtrl = mod.createSolRentController({
      getState,
      getContracts,
      getChains: () => (host && host.NearCAExecution && host.NearCAExecution.solana) || safeRequire('./chains/solana/rent.mjs') || null,
      t,
      formatBal,
      shortenAddr,
      toUserFriendlyError,
      getSwapTokenCatalog,
      getSymbolPrice,
      openSheet: (id) => openSheet(id),
      renderPanel: (props) => {
        const listEl = $('sol-rent-list');
        const fw = solRentFw();
        if (listEl && fw && typeof fw.mountSolRentPanel === 'function') {
          fw.mountSolRentPanel(listEl, { ...props, isEn: getState().lang === 'en', formatBal });
        }
      },
      setSummaryText: (txt) => { const el = $('sol-rent-summary'); if (el) el.textContent = txt; },
      setRefreshBusy: (busy, label) => {
        const btn = $('btn-refresh-sol-rent');
        if (!btn) return;
        if (!btn.dataset) btn.dataset = {};
        if (busy) {
          if (!btn.disabled) {
            const raw = String(btn.textContent || '').trim();
            if (raw && raw !== '扫描中...' && raw !== 'Scanning...') btn.dataset.baseLabel = raw;
          }
          _solRentRefreshPrev = btn.dataset.baseLabel || '';
          btn.disabled = true; btn.textContent = label;
        } else {
          btn.disabled = false;
          btn.textContent = (btn.dataset && btn.dataset.baseLabel) || _solRentRefreshPrev || label;
        }
      },
      setExecBusy: (disabled, label, opts = {}) => {
        const btn = $('btn-execute-sol-rent');
        if (!btn) return;
        if (opts.capturePrev) _solRentExecPrev = btn.textContent || '';
        btn.disabled = Boolean(disabled);
        if (label !== null && label !== undefined) btn.textContent = label;
        else if (opts.restorePrevIfMatches && btn.textContent === opts.restorePrevIfMatches) btn.textContent = _solRentExecPrev;
      },
      openTxPreview: (cfg) => (typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync(cfg) : true),
      showConfirm: (msg, opts) => showConfirmDialogAsync(msg, opts),
      verifySecurityAuth: (w, promptText) => verifySecurityAuthAsync(w, promptText),
      closeTxFlow: () => { if (typeof closeTxFlowModal === 'function') closeTxFlowModal(); },
      createTxStepper: (title, steps) => (typeof createTxStepperController === 'function' ? createTxStepperController(title, steps) : null),
      refreshBalances: (fg) => refreshAllBalancesAsync(fg),
      showToast
    });
    return _solRentCtrl;
  }

  const openSolRentReclaimSheet = () => getSolRentCtrl().openSheet();
  const scanSolRentReclaimUI = () => getSolRentCtrl().scan();
  const renderSolRentList = () => getSolRentCtrl().renderList();
  const toggleSolRentItem = (ataAddress, isChecked) => getSolRentCtrl().toggleItem(ataAddress, isChecked);
  const executeSolRentReclaimUI = () => getSolRentCtrl().executeReclaim();
