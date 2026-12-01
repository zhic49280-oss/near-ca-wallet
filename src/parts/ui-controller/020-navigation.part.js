  // ==================== Navigation & Sheets ====================

  let _contactsPickerTarget = null;
  let _navFlowMod = null;
  let _navCtrl = null;
  let _sheetScrollPositions = null;
  const _doc = () => (typeof document !== 'undefined' ? document : null);
  const _win = () => (typeof window !== 'undefined' ? window : null);

  function resolveNavFlowMod() {
    if (_navFlowMod) return _navFlowMod;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    _navFlowMod = (host && host.NearCAExecution && host.NearCAExecution.navigationFlow)
      || safeRequire('./domain/wallet/navigation-flow.mjs') || null;
    if (!_navFlowMod) throw Object.assign(new Error('Navigation flow unavailable'), { code: 'NAVIGATION_FLOW_UNAVAILABLE' });
    return _navFlowMod;
  }

  function getSheetScrollTargets(sheetId) {
    const targets = [];
    const sheet = $(sheetId);
    if (sheet) {
      targets.push(sheet);
      const body = typeof sheet.querySelector === 'function' ? sheet.querySelector('.sheet-body') : null;
      if (body && !targets.includes(body)) targets.push(body);
    }
    for (const sel of (resolveNavFlowMod().SHEET_SCROLL_RESET_TARGETS || {})[sheetId] || []) {
      const el = sel.startsWith('#') && !sel.includes(' ') ? $(sel.slice(1)) : _doc()?.querySelector?.(sel);
      if (el && !targets.includes(el)) targets.push(el);
    }
    return targets;
  }

  function updateVisualViewportVars() {
    const doc = _doc(), win = _win();
    const root = doc ? doc.documentElement : null;
    if (!root?.style || !win) return;
    const vv = win.visualViewport;
    const vars = resolveNavFlowMod().computeVisualViewportVars({ viewportHeight: vv?.height || 0, offsetTop: vv?.offsetTop || 0, innerHeight: win.innerHeight || 800 });
    root.style.setProperty('--nexus-vv-height', `${vars.vvHeightPx}px`);
    root.style.setProperty('--nexus-kb-inset', `${vars.kbInsetPx}px`);
  }

  function getNavCtrl() {
    if (_navCtrl) return _navCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    _navCtrl = resolveNavFlowMod().createNavigationController({
      getUiNav: () => (host && host.NearCAExecution && host.NearCAExecution.uiNav) || safeRequire('./domain/ui/navigation.mjs') || null,
      ports: {
        getState,
        readSheetScrollTops: (sheetId) => getSheetScrollTargets(sheetId).map((el) => Number(el && el.scrollTop)),
        writeSheetScrollTop: (sheetId, val) => getSheetScrollTargets(sheetId).forEach((el) => { if (el && ('scrollTop' in el || typeof el.scrollTop === 'number')) el.scrollTop = val; }),
        readScrollLockSnapshot: () => {
          const doc = _doc(), win = _win();
          if (!doc) return null;
          return {
            hasOpenSheet: Boolean(doc.querySelectorAll?.('.bottom-sheet.open').length),
            wasLocked: Boolean(doc.body?.classList?.contains('sheet-scroll-locked')),
            scrollY: win ? Number(win.scrollY ?? win.pageYOffset ?? 0) : 0,
            htmlScrollTop: Number(doc.documentElement?.scrollTop || 0),
            bodyScrollTop: Number(doc.body?.scrollTop || 0)
          };
        },
        applyBodyScrollLock: (locked) => { const doc = _doc(), op = locked ? 'add' : 'remove'; doc?.body?.classList?.[op]?.('sheet-scroll-locked'); doc?.documentElement?.classList?.[op]?.('sheet-scroll-locked'); },
        restoreScrollY: (y) => { const doc = _doc(), win = _win(); try { win?.scrollTo?.(0, y); } catch (_) {} if (typeof doc?.documentElement?.scrollTop === 'number') doc.documentElement.scrollTop = y; if (typeof doc?.body?.scrollTop === 'number') doc.body.scrollTop = y; },
        updateVisualViewportVars,
        bindGlobalSheetGuards: () => {
          const backdrop = $('sheet-backdrop'), win = _win();
          if (backdrop?.addEventListener) {
            backdrop.addEventListener('touchmove', (ev) => { if (backdrop.classList.contains('open')) ev.preventDefault(); }, { passive: false });
            try { typeof MutationObserver !== 'undefined' && new MutationObserver(() => syncSheetScrollLock()).observe(backdrop, { attributes: true, attributeFilter: ['class'] }); } catch (_) {}
          }
          ['resize', 'scroll'].forEach((evName) => win?.visualViewport?.addEventListener?.(evName, updateVisualViewportVars));
          updateVisualViewportVars();
          bindAllBottomSheetHandleGestures();
        },
        prepareOpenSheet: (sheetId) => {
          _doc()?.querySelectorAll?.('.bottom-sheet.open').forEach((s) => {
            if (s.id === sheetId) return;
            if (s.id === 'sheet-confirm-dialog' && typeof dismissConfirmDialog === 'function') { dismissConfirmDialog(false); return; }
            if (s.id === 'sheet-dapp-approve' && typeof rejectDAppApproval === 'function') rejectDAppApproval();
            if (s.id === 'sheet-qr-scanner' && typeof stopQrScannerStream === 'function') stopQrScannerStream();
            s.classList.remove('open'); s.setAttribute('aria-hidden', 'true');
          });
          $('sheet-backdrop')?.classList?.add('open');
          const sheet = $(sheetId);
          if (!sheet) return false;
          if (sheet.style) { sheet.style.transition = ''; sheet.style.transform = ''; }
          bindSheetHandleDrag(sheet);
          sheet.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
          return true;
        },
        schedulePostOpenScrollRestore: (sheetId, savedTop) => { typeof requestAnimationFrame === 'function' && requestAnimationFrame(() => { if ($(sheetId)?.classList?.contains('open')) applySheetScrollPosition(sheetId, savedTop); }); },
        performCloseAllSheets: ({ resetFieldIds }) => {
          if (typeof dismissConfirmDialog === 'function') dismissConfirmDialog(false);
          if (typeof closeTxFlowModal === 'function' && (typeof isTxFlowBusy !== 'function' || !isTxFlowBusy())) closeTxFlowModal();
          if (typeof stopQrScannerStream === 'function') stopQrScannerStream();
          _contactsPickerTarget = null;
          if (typeof _dappSession !== 'undefined' && _dappSession?.pendingApproval?.resolve) {
            if (typeof rejectDAppApproval === 'function') rejectDAppApproval();
            else { const fn = _dappSession.pendingApproval.resolve; _dappSession.pendingApproval = null; fn(false); }
          }
          if ($('sheet-dapp-approve')?.classList?.contains('open') && typeof rejectDAppApproval === 'function') rejectDAppApproval();
          _backupRevealActive = false; _lastBackupRows = null;
          if (typeof clearBackupAutoHideTimer === 'function') clearBackupAutoHideTimer();
          if ($('backup-keys-content')) unmountPreactContainer($('backup-keys-content'));
          const sendRec = $('send-tx-receipt');
          if (sendRec) { sendRec.classList.add('hidden'); unmountPreactContainer(sendRec); }
          $('btn-confirm-send')?.classList?.remove('hidden');
          if (typeof _sendCrossQuoteTimer !== 'undefined' && _sendCrossQuoteTimer) { clearTimeout(_sendCrossQuoteTimer); _sendCrossQuoteTimer = null; }
          if (typeof resetFormFields === 'function') resetFormFields(resetFieldIds);
          if ($('send-detected-net')) $('send-detected-net').textContent = '';
          const sendPreviewEl = $('send-route-preview');
          if (sendPreviewEl) {
            sendPreviewEl.classList.add('hidden');
            const fw = _win()?.NearCAFramework || host?.NearCAFramework;
            if (fw?.clearPanelProps) fw.clearPanelProps('send-route-preview');
            else if (fw?.mountSendFeeSummaryPanel) fw.mountSendFeeSummaryPanel(sendPreviewEl, null);
            else sendPreviewEl.textContent = '';
          }
          ['send-gas-fix-banner', 'send-evm-chain-row'].forEach((id) => $(id)?.classList?.add('hidden'));
          $('sheet-backdrop')?.classList?.remove('open', 'auth-top');
          const doc = _doc();
          doc?.querySelectorAll?.('.bottom-sheet.open').forEach((s) => { s.classList.remove('open', 'auth-top'); s.setAttribute('aria-hidden', 'true'); });
          doc?.querySelectorAll?.('.bottom-sheet.auth-top').forEach((s) => s.classList.remove('auth-top'));
        },
        onRequireOnboarding: () => renderOnboardingVisibility(),
        applyTabTransition: (plan) => {
          const st = getState();
          if (plan.stopPerp) {
            if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
            if (typeof stopPerpLiveFeed === 'function') stopPerpLiveFeed();
          }
          if (plan.scrollToTop) { try { _win()?.scrollTo?.(0, 0); } catch (_) {} }
          ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => $(`view-${v}`)?.classList?.toggle('hidden', !(plan.visibility ? plan.visibility[v] : v === st.activeTab)));
          _doc()?.querySelectorAll?.('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-tab') === plan.navTarget));
          if (st.activeTab === 'swap') {
            setSwapPanelMode(st.swap.panelMode || 'market');
            if (st.swap.panelMode !== 'limit' && !st.swap.quoteData && st.swap.amountIn) scheduleSwapQuote();
          } else if (st.activeTab === 'perp') { renderPerpView(); refreshPerpDataAsync(false).catch(() => {}); }
          else if (st.activeTab === 'earn') { renderEarnView(); ensureStakingMetricsFresh(300_000); }
          else if (st.activeTab === 'hub') renderHubView();
          else renderWalletView();
        },
        applyLanguageChange: (nextLang, toastText) => {
          getState().setLanguage(nextLang);
          if (typeof renderAll === 'function' && typeof _langRenderBound !== 'undefined' && !_langRenderBound) renderAll();
          showToast(toastText);
        }
      }
    });
    _sheetScrollPositions = _navCtrl.state.sheetScrollPositions;
    return _navCtrl;
  }

  function bindSheetHandleDrag(sheet) {
    const handle = sheet?.querySelector?.('.sheet-handle');
    if (!handle || handle.dataset?.handleGestureBound === '1' || typeof handle.addEventListener !== 'function') return;
    if (handle.dataset) handle.dataset.handleGestureBound = '1';
    const session = getNavCtrl().createSheetDragSession();
    let rafId = 0;
    const cancelFrame = () => { if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId); rafId = 0; };
    const applyOffset = (dyPx) => { if (sheet.style) sheet.style.transform = `translate(-50%, ${dyPx.toFixed(1)}px)`; };
    handle.addEventListener('touchstart', (ev) => {
      if (ev.touches?.length !== 1) return;
      cancelFrame(); session.touchStart(ev.touches[0].clientX, ev.touches[0].clientY);
    }, { passive: true });
    handle.addEventListener('touchmove', (ev) => {
      if (ev.touches?.length !== 1) return;
      const step = session.touchMove(ev.touches[0].clientX, ev.touches[0].clientY);
      if (!step.preventDefault) return;
      if (step.started && sheet.style) sheet.style.transition = 'none';
      if (ev.cancelable) ev.preventDefault?.();
      if (typeof requestAnimationFrame === 'function') {
        if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; if (session.isDragging()) applyOffset(session.getLastDy()); });
      } else applyOffset(step.offsetPx);
    }, { passive: false });
    const finishDrag = () => {
      cancelFrame();
      const res = session.touchEnd(sheet.offsetHeight || 360);
      if (res.action === 'noop') return;
      if (sheet.style) sheet.style.transition = '';
      if (res.dismiss) {
        if (sheet.style) sheet.style.transform = 'translate(-50%, 100%)';
        if (sheet.id === 'sheet-confirm-dialog' && typeof dismissConfirmDialog === 'function') dismissConfirmDialog(false);
        else closeAllSheets();
        setTimeout(() => { if (sheet.style && !sheet.classList.contains('open')) sheet.style.transform = ''; }, 300);
      } else if (sheet.style) sheet.style.transform = '';
    };
    ['touchend', 'touchcancel'].forEach((evName) => handle.addEventListener(evName, finishDrag, { passive: true }));
  }

  const bindAllBottomSheetHandleGestures = () => _doc()?.querySelectorAll?.('.bottom-sheet').forEach((s) => bindSheetHandleDrag(s));
  const saveSheetScrollPosition = (sheetId) => getNavCtrl().saveSheetScrollPosition(sheetId);
  const applySheetScrollPosition = (sheetId, top = 0) => getNavCtrl().applySheetScrollPosition(sheetId, top);
  const ensureSheetInteractionGuards = () => getNavCtrl().ensureSheetInteractionGuards();
  const syncSheetScrollLock = () => getNavCtrl().syncSheetScrollLock();
  const openSheet = (sheetId, opts = {}) => getNavCtrl().openSheet(sheetId, opts);
  const closeAllSheets = () => getNavCtrl().closeAllSheets();
  const switchTab = (tab) => getNavCtrl().switchTab(tab);
  const goBackTab = () => getNavCtrl().goBackTab();
  if (typeof window !== 'undefined') window.goBackTab = goBackTab;
  const toggleLanguage = () => getNavCtrl().toggleLanguage();
