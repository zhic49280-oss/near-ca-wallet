// UI 层 · Service Worker 注册 / 注销执行器。
//
// 只做浏览器侧的注册与「新版本就绪后是否立即重载」的执行：是否必须推迟重载由 Domain 的
// shouldDeferServiceWorkerReload 判定。Node 旧单测不会触发（navigator.serviceWorker 不存在 → boot 计划跳过）。
export function unregisterServiceWorker({ navigatorRef } = {}) {
  const nav = navigatorRef;
  if (!nav || !nav.serviceWorker || typeof nav.serviceWorker.getRegistrations !== 'function') return false;
  nav.serviceWorker.getRegistrations()
    .then((regs) => regs.forEach((r) => r.unregister().catch(() => {})))
    .catch(() => {});
  return true;
}

export function registerServiceWorker({ navigatorRef, windowRef, getState, $, isAppLocked, getLockState, lifecycleFn, showToast, t } = {}) {
  const nav = navigatorRef;
  if (!nav || !nav.serviceWorker || typeof nav.serviceWorker.register !== 'function') return false;
  let reloaded = false;
  nav.serviceWorker.addEventListener?.('controllerchange', () => {
    if (reloaded) return;
    const current = typeof getState === 'function' ? getState() : null;
    const auth = typeof getLockState === 'function' ? getLockState() || {} : {};
    const decideDefer = typeof lifecycleFn === 'function' ? lifecycleFn('shouldDeferServiceWorkerReload') : null;
    const deferReload = decideDefer ? decideDefer({
      onboarding: Boolean(typeof $ === 'function' && $('view-onboarding') && !$('view-onboarding').classList.contains('hidden')),
      pendingSeed: Boolean(current && current.pendingMnemonic),
      locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()),
      authenticating: Boolean(auth.authenticating),
      sheetOpen: Boolean(typeof document !== 'undefined' && document.querySelector && document.querySelector('.sheet-backdrop.open')),
      swapExecuting: Boolean(current && current.swap && current.swap._executing),
      perpSubmitting: Boolean(current && current.perp && current.perp.submitting)
    }).defer : true;
    if (deferReload) {
      if (typeof showToast === 'function' && typeof t === 'function') {
        showToast(t('新版本已就绪，将在下次打开时生效', 'Update ready; will apply on next launch'));
      }
      return;
    }
    reloaded = true;
    const win = windowRef || (typeof window !== 'undefined' ? window : null);
    if (win && win.location && typeof win.location.reload === 'function') win.location.reload();
  });
  nav.serviceWorker.register('./sw.js').then((reg) => {
    if (!reg) return;
    if (reg.waiting) {
      try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
    }
    reg.addEventListener?.('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener?.('statechange', () => {
        if (installing.state === 'installed' && nav.serviceWorker.controller) {
          try { installing.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
        }
      });
    });
  }).catch(() => {});
  return true;
}
