  // ==================== Navigation & Sheets ====================

  let _contactsPickerTarget = null;
  let _lockedScrollY = 0;
  let _sheetScrollBound = false;
  let _sheetScrollPositions = Object.create(null);
  let _navTabStack = [];

  const NAV_TABS = ['wallet', 'swap', 'perp', 'earn', 'hub'];
  const SHEET_RESET_FIELDS_FALLBACK = ['earn-amount-in', 'send-amount-input', 'send-recipient-input', 'token-picker-search', 'perp-market-search', 'perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount', 'perp-pos-tp-input', 'perp-pos-sl-input', 'contact-name-input', 'contact-addr-input', 'prl-bind-mnemonic-input', 'near-keys-rotate-mnemonic', 'hub-near-domain-input', 'hub-near-bind-auth-input', 'wc-uri-input', 'dapp-url-input'];
  const SHEET_STATE_CLEAR_FALLBACK = { limitPickerSide: null, stakingAmountIn: '', send: { recipient: '', amount: '', detectedNetwork: null, quote: null }, perp: { fundingAmount: '', fundingQuote: null, fundingQuoteError: '', fundingQuoting: false, editingTpslCoin: '', marketSearch: '' } };

  const _sheetScrollResetTargets = {
    'sheet-token-detail': ['#sheet-token-detail .sheet-body'],
    'sheet-tx-history': ['#sheet-tx-history .sheet-body', '#tx-history-full-list'],
    'sheet-tx-detail': ['#tx-detail-body'],
    'sheet-token-picker': ['#token-picker-list', '#sheet-token-picker .sheet-body'],
    'sheet-perp-markets': ['#perp-market-list', '#sheet-perp-markets .sheet-body']
  };

  // 纯状态机全部在 Domain（src/domain/ui/navigation.mjs）：Tab 显隐计划、返回栈、滚动锁定/恢复阈值、
  // 下拉手势数学、关闭面板双清清单。本分片只读 DOM/State、执行计划并调用渲染；
  // 浏览器读 NearCAExecution.uiNav、Node 单测 safeRequire 真实模块，缺桥时按同值旧表达式执行。
  let _navDomain = null;
  let _navDomainWarned = false;
  function navUiFn(name) {
    if (!_navDomain) {
      const host = typeof globalThis !== 'undefined' ? globalThis : null;
      _navDomain = (host && host.NearCAExecution && host.NearCAExecution.uiNav) || safeRequire('./domain/ui/navigation.mjs') || {};
      if (!Object.keys(_navDomain).length && !_navDomainWarned) { _navDomainWarned = true; console.warn('[nav] Domain src/domain/ui/navigation.mjs unavailable; using legacy fallback'); }
    }
    const fn = _navDomain[name];
    return typeof fn === 'function' ? fn : null;
  }
  function navCall(name, args, fallback) {
    const fn = navUiFn(name);
    return fn ? fn(args) : fallback;
  }

  const NAV_FALLBACK_PLANS = NAV_TABS.reduce((plans, tab) => {
    const visibility = {};
    for (const view of NAV_TABS) visibility[view] = view === tab;
    plans[tab] = { ok: true, activeTab: tab, navTarget: tab === 'earn' ? 'wallet' : tab, scrollToTop: true, stopPerp: tab !== 'perp', visibility };
    return plans;
  }, {});
  const dampDragFallback = (dy) => (dy <= 0 ? 0 : (dy <= 160 ? dy : 160 + (dy - 160) * 0.35));
  const dragFallback = (dx, dy, dragging) => {
    if (!dragging && Math.hypot(dx, dy) < 7) return { action: 'ignore', offsetPx: 0 };
    if (!dragging && (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.2)) return { action: 'cancel', offsetPx: 0 };
    return { action: dragging ? 'move' : 'start', offsetPx: dampDragFallback(dy) };
  };
  const restoreFallback = (sheetId, opts) => {
    if (opts && opts.restoreScroll && Object.prototype.hasOwnProperty.call(_sheetScrollPositions, sheetId)) {
      return { action: 'restore', top: Math.max(0, Number(_sheetScrollPositions[sheetId]) || 0), clearSaved: true };
    }
    return _sheetScrollResetTargets[sheetId] ? { action: 'reset', top: 0, clearSaved: true } : { action: 'none', top: 0, clearSaved: false };
  };

  function getSheetScrollTargets(sheetId) {
    const targets = [];
    const sheet = $(sheetId);
    if (sheet) {
      targets.push(sheet);
      const body = typeof sheet.querySelector === 'function' ? sheet.querySelector('.sheet-body') : null;
      if (body && !targets.includes(body)) targets.push(body);
    }
    for (const sel of _sheetScrollResetTargets[sheetId] || []) {
      const el = sel.startsWith('#') && !sel.includes(' ')
        ? $(sel.slice(1))
        : (typeof document !== 'undefined' && typeof document.querySelector === 'function' ? document.querySelector(sel) : null);
      if (el && !targets.includes(el)) targets.push(el);
    }
    return targets;
  }

  function saveSheetScrollPosition(sheetId) {
    if (!sheetId) return 0;
    const tops = getSheetScrollTargets(sheetId).map((el) => Number(el && el.scrollTop));
    const top = navCall('pickSheetScrollTop', tops, tops.find((n) => Number.isFinite(n) && n > 0) || 0);
    _sheetScrollPositions[sheetId] = top;
    return top;
  }

  function applySheetScrollPosition(sheetId, top = 0) {
    const val = navCall('clampSheetScrollTop', top, Math.max(0, Number(top) || 0));
    for (const el of getSheetScrollTargets(sheetId)) {
      if (el && ('scrollTop' in el || typeof el.scrollTop === 'number')) {
        el.scrollTop = val;
      }
    }
  }

  function updateVisualViewportVars() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const root = document.documentElement;
    if (!root || !root.style) return;
    const vv = window.visualViewport;
    if (vv && vv.height > 0) {
      root.style.setProperty('--nexus-vv-height', `${Math.round(vv.height)}px`);
      const kbInset = Math.max(0, Math.round(window.innerHeight - vv.height - (vv.offsetTop || 0)));
      root.style.setProperty('--nexus-kb-inset', `${kbInset}px`);
    } else {
      root.style.setProperty('--nexus-vv-height', `${window.innerHeight || 800}px`);
      root.style.setProperty('--nexus-kb-inset', '0px');
    }
  }

  function bindSheetHandleDrag(sheet) {
    if (!sheet || typeof sheet.querySelector !== 'function') return;
    const handle = sheet.querySelector('.sheet-handle');
    if (!handle || (handle.dataset && handle.dataset.handleGestureBound === '1') || typeof handle.addEventListener !== 'function') return;
    if (handle.dataset) handle.dataset.handleGestureBound = '1';

    let startX = 0;
    let startY = 0;
    let active = false;
    let dragging = false;
    let lastDy = 0;
    let rafId = 0;

    const cancelFrame = () => {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      rafId = 0;
    };
    const applySheetOffset = (dyPx) => {
      if (sheet.style) sheet.style.transform = `translate(-50%, ${dyPx.toFixed(1)}px)`;
    };

    handle.addEventListener('touchstart', (ev) => {
      if (!ev.touches || ev.touches.length !== 1) return;
      cancelFrame();
      startX = ev.touches[0].clientX;
      startY = ev.touches[0].clientY;
      active = true;
      dragging = false;
      lastDy = 0;
    }, { passive: true });

    handle.addEventListener('touchmove', (ev) => {
      if (!active || !ev.touches || ev.touches.length !== 1) return;
      const dx = ev.touches[0].clientX - startX;
      const dy = ev.touches[0].clientY - startY;
      // 7px 死区 / 横向取消 / 阻尼由 Domain planSheetDragStep 判定，这里只执行。
      const step = navCall('planSheetDragStep', { dx, dy, dragging }, dragFallback(dx, dy, dragging));
      if (step.action === 'ignore') return;
      if (step.action === 'cancel') { active = false; return; }
      if (!dragging) {
        dragging = true;
        if (sheet.style) sheet.style.transition = 'none';
      }
      if (ev.cancelable && typeof ev.preventDefault === 'function') ev.preventDefault();
      lastDy = step.offsetPx;
      if (typeof requestAnimationFrame === 'function') {
        if (!rafId) {
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            if (dragging) applySheetOffset(lastDy);
          });
        }
      } else {
        applySheetOffset(step.offsetPx);
      }
    }, { passive: false });

    const finishDrag = () => {
      if (!active) return;
      active = false;
      cancelFrame();
      if (!dragging) return;
      dragging = false;
      if (sheet.style) sheet.style.transition = '';
      const threshold = navCall('resolveSheetDismissThreshold', sheet.offsetHeight || 360, Math.min(120, Math.max(72, (sheet.offsetHeight || 360) * 0.25)));
      const dismiss = navCall('shouldDismissSheet', { lastDy, threshold }, lastDy >= threshold);
      if (dismiss) {
        if (sheet.style) sheet.style.transform = 'translate(-50%, 100%)';
        if (sheet.id === 'sheet-confirm-dialog' && typeof dismissConfirmDialog === 'function') {
          dismissConfirmDialog(false);
        } else {
          closeAllSheets();
        }
        setTimeout(() => {
          if (sheet.style && !sheet.classList.contains('open')) sheet.style.transform = '';
        }, 300);
      } else if (sheet.style) {
        sheet.style.transform = '';
      }
      lastDy = 0;
    };

    handle.addEventListener('touchend', finishDrag, { passive: true });
    handle.addEventListener('touchcancel', finishDrag, { passive: true });
  }

  function bindAllBottomSheetHandleGestures() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    document.querySelectorAll('.bottom-sheet').forEach((sheet) => {
      bindSheetHandleDrag(sheet);
    });
  }

  function ensureSheetInteractionGuards() {
    if (_sheetScrollBound || typeof document === 'undefined') return;
    _sheetScrollBound = true;
    const backdrop = $('sheet-backdrop');
    if (backdrop && typeof backdrop.addEventListener === 'function') {
      backdrop.addEventListener('touchmove', (ev) => {
        if (backdrop.classList.contains('open')) ev.preventDefault();
      }, { passive: false });
      if (typeof MutationObserver !== 'undefined') {
        try {
          const obs = new MutationObserver(() => syncSheetScrollLock());
          obs.observe(backdrop, { attributes: true, attributeFilter: ['class'] });
        } catch (_) {}
      }
    }
    if (typeof window !== 'undefined' && window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
      window.visualViewport.addEventListener('resize', updateVisualViewportVars);
      window.visualViewport.addEventListener('scroll', updateVisualViewportVars);
    }
    updateVisualViewportVars();
    bindAllBottomSheetHandleGestures();
  }

  function syncSheetScrollLock() {
    if (typeof document === 'undefined') return;
    const hasOpen = typeof document.querySelectorAll === 'function' ? document.querySelectorAll('.bottom-sheet.open').length > 0 : false;
    const html = document.documentElement;
    const body = document.body;
    const bodyLocks = Boolean(body && body.classList && typeof body.classList.contains === 'function');
    const htmlLocks = Boolean(html && html.classList && typeof html.classList.add === 'function');
    if (hasOpen) {
      if (bodyLocks && !body.classList.contains('sheet-scroll-locked')) {
        const winY = typeof window !== 'undefined' ? Number(window.scrollY ?? window.pageYOffset ?? 0) : 0;
        const plan = navCall('planSheetScrollLock', {
          hasOpenSheet: true,
          scrollY: winY,
          htmlScrollTop: Number((html && html.scrollTop) || 0),
          bodyScrollTop: Number((body && body.scrollTop) || 0)
        }, { lockedScrollY: winY > 0 ? winY : Number((html && html.scrollTop) || (body && body.scrollTop) || 0) || 0 });
        _lockedScrollY = Number(plan.lockedScrollY) || 0;
        body.classList.add('sheet-scroll-locked');
        if (htmlLocks) html.classList.add('sheet-scroll-locked');
      }
      updateVisualViewportVars();
      return;
    }
    const wasLocked = Boolean(bodyLocks && body.classList.contains('sheet-scroll-locked'));
    if (bodyLocks) body.classList.remove('sheet-scroll-locked');
    if (htmlLocks) html.classList.remove('sheet-scroll-locked');
    const plan = navCall('planSheetScrollLock', { hasOpenSheet: false, lockedScrollY: _lockedScrollY },
      { restoreY: _lockedScrollY > 0 ? _lockedScrollY : 0 });
    if (wasLocked && plan.restoreY > 0) {
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        try { window.scrollTo(0, plan.restoreY); } catch (_) {}
      }
      if (html && typeof html.scrollTop === 'number') html.scrollTop = plan.restoreY;
      if (body && typeof body.scrollTop === 'number') body.scrollTop = plan.restoreY;
    }
    _lockedScrollY = 0;
  }

  function openSheet(sheetId, opts = {}) {
    ensureSheetInteractionGuards();
    const backdrop = $('sheet-backdrop');
    const sheet = $(sheetId);
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.bottom-sheet.open').forEach((s) => {
        if (s.id !== sheetId) {
          if (s.id === 'sheet-confirm-dialog' && typeof dismissConfirmDialog === 'function') {
            dismissConfirmDialog(false);
            return;
          }
          if (s.id === 'sheet-dapp-approve' && typeof rejectDAppApproval === 'function') rejectDAppApproval();
          if (s.id === 'sheet-qr-scanner' && typeof stopQrScannerStream === 'function') stopQrScannerStream();
          s.classList.remove('open');
          s.setAttribute('aria-hidden', 'true');
        }
      });
    }
    if (backdrop) backdrop.classList.add('open');
    if (sheet) {
      if (sheet.style) {
        sheet.style.transition = '';
        sheet.style.transform = '';
      }
      bindSheetHandleDrag(sheet);
      sheet.classList.add('open');
      sheet.setAttribute('aria-hidden', 'false');
      const restore = navCall('planSheetScrollRestore', {
        restoreScroll: Boolean(opts && opts.restoreScroll),
        hasSaved: Object.prototype.hasOwnProperty.call(_sheetScrollPositions, sheetId),
        savedTop: _sheetScrollPositions[sheetId],
        isResetTarget: Boolean(_sheetScrollResetTargets[sheetId])
      }, restoreFallback(sheetId, opts));
      if (restore.clearSaved) delete _sheetScrollPositions[sheetId];
      if (restore.action === 'restore') {
        const savedTop = restore.top;
        applySheetScrollPosition(sheetId, savedTop);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (sheet.classList && sheet.classList.contains('open')) applySheetScrollPosition(sheetId, savedTop);
          });
        }
      } else if (restore.action === 'reset') {
        applySheetScrollPosition(sheetId, 0);
      }
    }
    syncSheetScrollLock();
  }

  function closeAllSheets() {
    if (typeof dismissConfirmDialog === 'function') dismissConfirmDialog(false);
    if (typeof closeTxFlowModal === 'function' && (typeof isTxFlowBusy !== 'function' || !isTxFlowBusy())) closeTxFlowModal();
    if (typeof stopQrScannerStream === 'function') stopQrScannerStream();
    _contactsPickerTarget = null;
    _sheetScrollPositions = Object.create(null);
    const st = getState();
    const clear = navCall('resolveSheetStateClear', null, SHEET_STATE_CLEAR_FALLBACK);
    if (st && st.limit) st.limit.pickerSide = clear.limitPickerSide;
    if (st && st.staking) st.staking.amountIn = clear.stakingAmountIn;
    if (st && st.send && typeof st.send === 'object') Object.assign(st.send, clear.send);
    if (st && st.perp && typeof st.perp === 'object') Object.assign(st.perp, clear.perp);
    if (typeof _dappSession !== 'undefined' && _dappSession && _dappSession.pendingApproval && typeof _dappSession.pendingApproval.resolve === 'function') {
      if (typeof rejectDAppApproval === 'function') {
        rejectDAppApproval();
      } else {
        const pendingDapp = _dappSession.pendingApproval.resolve;
        _dappSession.pendingApproval = null;
        pendingDapp(false);
      }
    }
    const dappApproveSheet = $('sheet-dapp-approve');
    if (dappApproveSheet && dappApproveSheet.classList && dappApproveSheet.classList.contains('open') && typeof rejectDAppApproval === 'function') {
      rejectDAppApproval();
    }
    _backupRevealActive = false;
    _lastBackupRows = null;
    if (typeof clearBackupAutoHideTimer === 'function') clearBackupAutoHideTimer();
    const backupContent = $('backup-keys-content');
    if (backupContent) unmountPreactContainer(backupContent);
    const sendRec = $('send-tx-receipt');
    if (sendRec) {
      sendRec.classList.add('hidden');
      unmountPreactContainer(sendRec);
    }
    if ($('btn-confirm-send')) $('btn-confirm-send').classList.remove('hidden');
    if (typeof _sendCrossQuoteTimer !== 'undefined' && _sendCrossQuoteTimer) {
      clearTimeout(_sendCrossQuoteTimer);
      _sendCrossQuoteTimer = null;
    }
    if (typeof resetFormFields === 'function') {
      resetFormFields(navCall('resolveSheetResetFields', null, SHEET_RESET_FIELDS_FALLBACK));
    }
    if ($('send-detected-net')) $('send-detected-net').textContent = '';
    const sendPreviewEl = $('send-route-preview');
    if (sendPreviewEl) {
      sendPreviewEl.classList.add('hidden');
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
      if (fw && typeof fw.clearPanelProps === 'function') {
        fw.clearPanelProps('send-route-preview');
      } else if (fw && typeof fw.mountSendFeeSummaryPanel === 'function') {
        fw.mountSendFeeSummaryPanel(sendPreviewEl, null);
      } else {
        sendPreviewEl.textContent = '';
      }
    }
    $('send-gas-fix-banner')?.classList.add('hidden');
    $('send-evm-chain-row')?.classList.add('hidden');
    const backdrop = $('sheet-backdrop');
    if (backdrop) {
      backdrop.classList.remove('open');
      backdrop.classList.remove('auth-top');
    }
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.bottom-sheet.open').forEach((s) => {
        s.classList.remove('open');
        s.classList.remove('auth-top');
        s.setAttribute('aria-hidden', 'true');
      });
      document.querySelectorAll('.bottom-sheet.auth-top').forEach((s) => s.classList.remove('auth-top'));
    }
    syncSheetScrollLock();
  }

  function switchTab(tab) {
    syncSheetScrollLock();
    const st = getState();
    const wallet = st.getActiveWallet();
    const plan = navCall('planNavTransition', { tab, hasWallet: Boolean(wallet), activeTab: st.activeTab },
      wallet ? (NAV_FALLBACK_PLANS[tab] || NAV_FALLBACK_PLANS.wallet) : { ok: false, activeTab: null, navTarget: null, scrollToTop: false, stopPerp: false, visibility: null });
    if (!plan.ok) {
      renderOnboardingVisibility();
      return;
    }
    st.activeTab = plan.activeTab;
    _navTabStack = navCall('recordNavVisit', { stack: _navTabStack, tab: plan.activeTab }, _navTabStack.concat(plan.activeTab).slice(-50));
    if (plan.stopPerp) {
      if (st.perp) st.perp.inspectedCandleIdx = null;
      if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
      if (typeof stopPerpLiveFeed === 'function') stopPerpLiveFeed();
    }
    if (plan.scrollToTop && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try { window.scrollTo(0, 0); } catch (_) {}
    }
    for (const v of NAV_TABS) {
      const el = $(`view-${v}`);
      if (el) el.classList.toggle('hidden', !(plan.visibility ? plan.visibility[v] : v === st.activeTab));
    }
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-tab') === plan.navTarget);
      });
    }
    if (st.activeTab === 'swap') {
      setSwapPanelMode(st.swap.panelMode || 'market');
      if (st.swap.panelMode !== 'limit' && !st.swap.quoteData && st.swap.amountIn) scheduleSwapQuote();
    } else if (st.activeTab === 'perp') {
      st.perp.subView = 'overview';
      renderPerpView();
      refreshPerpDataAsync(false).catch(() => {});
    } else if (st.activeTab === 'earn') {
      if (!st.staking.filter) st.staking.filter = 'featured';
      renderEarnView();
      ensureStakingMetricsFresh(300_000);
    } else if (st.activeTab === 'hub') {
      renderHubView();
    } else {
      renderWalletView();
    }
  }

  // 返回栈执行器：退到哪个 Tab 由 Domain planBackStack 决定，这里只执行切换。
  function goBackTab() {
    const st = getState();
    const plan = navCall('planBackStack', { stack: _navTabStack, currentTab: st.activeTab }, { ok: false, stack: _navTabStack, target: null });
    _navTabStack = plan.stack;
    if (!plan.ok || !plan.target) return false;
    switchTab(plan.target);
    return true;
  }
  // 供宿主返回键 / Preact 导航调用（240-lifecycle 的 globalHandlers 在禁改清单内，先挂 window）。
  if (typeof window !== 'undefined') window.goBackTab = goBackTab;

  function toggleLanguage() {
    const st = getState();
    const next = st.lang === 'en' ? 'zh' : 'en';
    st.setLanguage(next);
    if (typeof renderAll === 'function' && typeof _langRenderBound !== 'undefined' && !_langRenderBound) renderAll();
    showToast(next === 'en' ? 'Switched to English' : '已切换为中文');
  }
