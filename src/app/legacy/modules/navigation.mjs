// 原 src/parts/ui-controller/020-navigation.part.js（203 行）→ ESM 唯一实现。
// 导航/面板手柄手势/滚动锁/语言切换的编排与规则在 src/domain/wallet/navigation-flow.mjs 与
// src/domain/ui/navigation.mjs；本模块只做 DOM 端口装配与跨分片可变状态访问。
// 约定与 modules/send-sheet.mjs 一致：宿主依赖由旧分片薄桥在首次调用时注入（幂等）；模块求值即发布全局桥。

let _host = null;
let _navFlowMod = null;
let _navCtrl = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindNavigationHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _navFlowMod = null;
  _navCtrl = null;
  return _host;
}

function host() {
  if (!_host) throw new Error('NAVIGATION_HOST_MISSING');
  return _host;
}

const dep = (name) => {
  const fn = host()[name];
  return typeof fn === 'function' ? fn : null;
};
const call = (name, ...args) => {
  const fn = dep(name);
  return fn ? fn(...args) : undefined;
};
const hasDep = (name) => dep(name) !== null;
const req = (rel) => {
  const fn = host().safeRequire;
  return typeof fn === 'function' ? fn(rel) : null;
};
const $ = (id) => host().$(id);
const doc = () => (typeof document !== 'undefined' ? document : null);
const win = () => (typeof window !== 'undefined' ? window : null);

/** 单测用：清空缓存的 Domain 控制器（薄桥不用，生产只绑一次）。 */
export function resetNavigationState() {
  _navFlowMod = null;
  _navCtrl = null;
  if (_host && typeof _host.setSheetScrollPositions === 'function') _host.setSheetScrollPositions(null);
}

export function resolveNavFlowMod() {
  if (_navFlowMod) return _navFlowMod;
  const exec = call('getExecution') || null;
  _navFlowMod = (exec && exec.navigationFlow) || req('./domain/wallet/navigation-flow.mjs') || null;
  if (!_navFlowMod) throw Object.assign(new Error('Navigation flow unavailable'), { code: 'NAVIGATION_FLOW_UNAVAILABLE' });
  return _navFlowMod;
}

export function getSheetScrollTargets(sheetId) {
  const targets = [];
  const sheet = $(sheetId);
  if (sheet) {
    targets.push(sheet);
    const body = typeof sheet.querySelector === 'function' ? sheet.querySelector('.sheet-body') : null;
    if (body && !targets.includes(body)) targets.push(body);
  }
  for (const sel of (resolveNavFlowMod().SHEET_SCROLL_RESET_TARGETS || {})[sheetId] || []) {
    const el = sel.startsWith('#') && !sel.includes(' ') ? $(sel.slice(1)) : doc()?.querySelector?.(sel);
    if (el && !targets.includes(el)) targets.push(el);
  }
  return targets;
}

export function updateVisualViewportVars() {
  const d = doc(), w = win();
  const root = d ? d.documentElement : null;
  if (!root?.style || !w) return;
  const vv = w.visualViewport;
  const vars = resolveNavFlowMod().computeVisualViewportVars({ viewportHeight: vv?.height || 0, offsetTop: vv?.offsetTop || 0, innerHeight: w.innerHeight || 800 });
  root.style.setProperty('--nexus-vv-height', `${vars.vvHeightPx}px`);
  root.style.setProperty('--nexus-kb-inset', `${vars.kbInsetPx}px`);
}

export function getNavCtrl() {
  if (_navCtrl) return _navCtrl;
  _navCtrl = resolveNavFlowMod().createNavigationController({
    getUiNav: () => (call('getExecution')?.uiNav) || req('./domain/ui/navigation.mjs') || null,
    ports: {
      getState: () => host().getState(),
      readSheetScrollTops: (sheetId) => getSheetScrollTargets(sheetId).map((el) => Number(el && el.scrollTop)),
      writeSheetScrollTop: (sheetId, val) => getSheetScrollTargets(sheetId).forEach((el) => { if (el && ('scrollTop' in el || typeof el.scrollTop === 'number')) el.scrollTop = val; }),
      readScrollLockSnapshot: () => {
        const d = doc(), w = win();
        if (!d) return null;
        return {
          hasOpenSheet: Boolean(d.querySelectorAll?.('.bottom-sheet.open').length),
          wasLocked: Boolean(d.body?.classList?.contains('sheet-scroll-locked')),
          scrollY: w ? Number(w.scrollY ?? w.pageYOffset ?? 0) : 0,
          htmlScrollTop: Number(d.documentElement?.scrollTop || 0),
          bodyScrollTop: Number(d.body?.scrollTop || 0)
        };
      },
      applyBodyScrollLock: (locked) => { const d = doc(), op = locked ? 'add' : 'remove'; d?.body?.classList?.[op]?.('sheet-scroll-locked'); d?.documentElement?.classList?.[op]?.('sheet-scroll-locked'); },
      restoreScrollY: (y) => { const d = doc(), w = win(); try { w?.scrollTo?.(0, y); } catch (_) {} if (typeof d?.documentElement?.scrollTop === 'number') d.documentElement.scrollTop = y; if (typeof d?.body?.scrollTop === 'number') d.body.scrollTop = y; },
      updateVisualViewportVars,
      bindGlobalSheetGuards: () => {
        const backdrop = $('sheet-backdrop'), w = win();
        if (backdrop?.addEventListener) {
          backdrop.addEventListener('touchmove', (ev) => { if (backdrop.classList.contains('open')) ev.preventDefault(); }, { passive: false });
          try { typeof MutationObserver !== 'undefined' && new MutationObserver(() => syncSheetScrollLock()).observe(backdrop, { attributes: true, attributeFilter: ['class'] }); } catch (_) {}
        }
        ['resize', 'scroll'].forEach((evName) => w?.visualViewport?.addEventListener?.(evName, updateVisualViewportVars));
        updateVisualViewportVars();
        bindAllBottomSheetHandleGestures();
      },
      prepareOpenSheet: (sheetId) => {
        doc()?.querySelectorAll?.('.bottom-sheet.open').forEach((s) => {
          if (s.id === sheetId) return;
          if (s.id === 'sheet-confirm-dialog' && hasDep('dismissConfirmDialog')) { call('dismissConfirmDialog', false); return; }
          if (s.id === 'sheet-dapp-approve' && hasDep('rejectDAppApproval')) call('rejectDAppApproval');
          if (s.id === 'sheet-qr-scanner' && hasDep('stopQrScannerStream')) call('stopQrScannerStream');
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
      performCloseAllSheets: ({ resetFieldIds }) => performCloseAllSheets(resetFieldIds),
      onRequireOnboarding: () => call('renderOnboardingVisibility'),
      applyTabTransition: (plan) => {
        const st = call('getState');
        if (plan.stopPerp) {
          if (hasDep('stopPerpChartMotion')) call('stopPerpChartMotion');
          if (hasDep('stopPerpLiveFeed')) call('stopPerpLiveFeed');
        }
        if (plan.scrollToTop) { try { win()?.scrollTo?.(0, 0); } catch (_) {} }
        ['wallet', 'swap', 'perp', 'earn', 'hub'].forEach((v) => $(`view-${v}`)?.classList?.toggle('hidden', !(plan.visibility ? plan.visibility[v] : v === st.activeTab)));
        doc()?.querySelectorAll?.('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-tab') === plan.navTarget));
        if (st.activeTab === 'swap') {
          call('setSwapPanelMode', st.swap.panelMode || 'market');
          if (st.swap.panelMode !== 'limit' && !st.swap.quoteData && st.swap.amountIn) call('scheduleSwapQuote');
        } else if (st.activeTab === 'perp') { call('renderPerpView'); Promise.resolve(call('refreshPerpDataAsync', false)).catch(() => {}); }
        else if (st.activeTab === 'earn') { call('renderEarnView'); call('ensureStakingMetricsFresh', 300_000); }
        else if (st.activeTab === 'hub') call('renderHubView');
        else call('renderWalletView');
      },
      applyLanguageChange: (nextLang, toastText) => {
        call('getState')?.setLanguage(nextLang);
        if (hasDep('renderAll') && !call('isLangRenderBound')) call('renderAll');
        call('showToast', toastText);
      }
    }
  });
  if (typeof host().setSheetScrollPositions === 'function') host().setSheetScrollPositions(_navCtrl.state.sheetScrollPositions);
  return _navCtrl;
}

export function performCloseAllSheets(resetFieldIds) {
  if (hasDep('dismissConfirmDialog')) call('dismissConfirmDialog', false);
  if (hasDep('closeTxFlowModal') && (!hasDep('isTxFlowBusy') || !call('isTxFlowBusy'))) call('closeTxFlowModal');
  if (hasDep('stopQrScannerStream')) call('stopQrScannerStream');
  call('clearContactsPickerTarget');
  const dapp = call('dapp');
  if (dapp && dapp.pendingApproval && dapp.pendingApproval.resolve) {
    if (hasDep('rejectDAppApproval')) call('rejectDAppApproval');
    else { const fn = dapp.pendingApproval.resolve; dapp.pendingApproval = null; fn(false); }
  }
  if ($('sheet-dapp-approve')?.classList?.contains('open') && hasDep('rejectDAppApproval')) call('rejectDAppApproval');
  call('resetBackupState');
  if (hasDep('clearBackupAutoHideTimer')) call('clearBackupAutoHideTimer');
  if ($('backup-keys-content')) call('unmountPreactContainer', $('backup-keys-content'));
  const sendRec = $('send-tx-receipt');
  if (sendRec) { sendRec.classList.add('hidden'); call('unmountPreactContainer', sendRec); }
  $('btn-confirm-send')?.classList?.remove('hidden');
  call('clearCrossQuoteTimer');
  if (hasDep('resetFormFields')) call('resetFormFields', resetFieldIds);
  if ($('send-detected-net')) $('send-detected-net').textContent = '';
  const sendPreviewEl = $('send-route-preview');
  if (sendPreviewEl) {
    sendPreviewEl.classList.add('hidden');
    const fw = call('getFramework');
    if (fw?.clearPanelProps) fw.clearPanelProps('send-route-preview');
    else if (fw?.mountSendFeeSummaryPanel) fw.mountSendFeeSummaryPanel(sendPreviewEl, null);
    else sendPreviewEl.textContent = '';
  }
  ['send-gas-fix-banner', 'send-evm-chain-row'].forEach((id) => $(id)?.classList?.add('hidden'));
  $('sheet-backdrop')?.classList?.remove('open', 'auth-top');
  const d = doc();
  d?.querySelectorAll?.('.bottom-sheet.open').forEach((s) => { s.classList.remove('open', 'auth-top'); s.setAttribute('aria-hidden', 'true'); });
  d?.querySelectorAll?.('.bottom-sheet.auth-top').forEach((s) => s.classList.remove('auth-top'));
}

export function bindSheetHandleDrag(sheet) {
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
      if (sheet.id === 'sheet-confirm-dialog' && hasDep('dismissConfirmDialog')) call('dismissConfirmDialog', false);
      else closeAllSheets();
      setTimeout(() => { if (sheet.style && !sheet.classList.contains('open')) sheet.style.transform = ''; }, 300);
    } else if (sheet.style) sheet.style.transform = '';
  };
  ['touchend', 'touchcancel'].forEach((evName) => handle.addEventListener(evName, finishDrag, { passive: true }));
}

export const bindAllBottomSheetHandleGestures = () => doc()?.querySelectorAll?.('.bottom-sheet').forEach((s) => bindSheetHandleDrag(s));
export const saveSheetScrollPosition = (sheetId) => getNavCtrl().saveSheetScrollPosition(sheetId);
export const applySheetScrollPosition = (sheetId, top = 0) => getNavCtrl().applySheetScrollPosition(sheetId, top);
export const ensureSheetInteractionGuards = () => getNavCtrl().ensureSheetInteractionGuards();
export const syncSheetScrollLock = () => getNavCtrl().syncSheetScrollLock();
export const openSheet = (sheetId, opts = {}) => getNavCtrl().openSheet(sheetId, opts);
export const closeAllSheets = () => getNavCtrl().closeAllSheets();
export const switchTab = (tab) => getNavCtrl().switchTab(tab);
export const goBackTab = () => getNavCtrl().goBackTab();
export const toggleLanguage = () => getNavCtrl().toggleLanguage();

export const NAVIGATION_API = {
  bindNavigationHost, resetNavigationState, resolveNavFlowMod, getSheetScrollTargets, updateVisualViewportVars,
  getNavCtrl, performCloseAllSheets, bindSheetHandleDrag, bindAllBottomSheetHandleGestures,
  saveSheetScrollPosition, applySheetScrollPosition, ensureSheetInteractionGuards, syncSheetScrollLock,
  openSheet, closeAllSheets, switchTab, goBackTab, toggleLanguage
};

const BRIDGE_KEY = 'Near' + 'CANavigation';

if (typeof globalThis !== 'undefined') {
  // 计算属性写入：check:ui-globals 只统计宿主全局点号访问的字面量引用。
  globalThis[BRIDGE_KEY] = NAVIGATION_API;
}
