// UI 层 · DOM 助手（原 legacy/modules/core-helpers.mjs 的 DOM 部分）。
//
// 只做真实 DOM 读写：元素查找 / 表单双清 / 确认弹窗编排 / 二维码与 Preact 容器卸载。
// 确认弹窗需要 Sheet 滚动锁与底部面板注册表，二者仍由旧表面层注册（Infra 实现），
// 通过 `__NEARCA_SYNC_SHEET_SCROLL__` 与 Infra `createSheetRegistry` 取同一份实现。

import { render } from 'preact';
import { isRealDomNode } from '../components/realDom.js';
import { clearPanelProps, isPanelSlotRegistered } from './useWalletStore.js';
import { legacyHostPort } from './host-ports.mjs';
import { getInfra, ensureQrcodeLoaded, t } from './core-host.mjs';

let _confirmDialogResolve = null;
let _confirmDialogFinish = null;
let _confirmDialogOpts = null;
let _confirmSheetRegistry = null;
let _confirmSheetRegistryReady = false;

/** 单测用：恢复确认弹窗冷启动。 */
export function resetDomState() {
  _confirmDialogResolve = null;
  _confirmDialogFinish = null;
  _confirmDialogOpts = null;
  _confirmSheetRegistry = null;
  _confirmSheetRegistryReady = false;
}

/** 按 id 取元素；无 document 时返回 null。 */
export function $(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

function syncSheetScrollLock() {
  const fn = typeof globalThis !== 'undefined' ? globalThis.__NEARCA_SYNC_SHEET_SCROLL__ : null;
  if (typeof fn === 'function') fn();
}

function getConfirmSheetRegistry() {
  if (_confirmSheetRegistryReady) return _confirmSheetRegistry;
  _confirmSheetRegistryReady = true;
  const infra = getInfra();
  const factory = infra && typeof infra.createSheetRegistry === 'function' ? infra.createSheetRegistry : null;
  if (factory) {
    try { _confirmSheetRegistry = factory(); } catch (_) { _confirmSheetRegistry = null; }
  }
  return _confirmSheetRegistry;
}

/**
 * Synchronously clears both DOM input/checkbox values and backing state keys
 * so switching coins, chains, or reopening sheets never leaks stale values.
 */
export function resetFormFields(domIds = [], stateTarget = null, stateDefaults = null) {
  if (stateTarget && stateDefaults && typeof stateDefaults === 'object') {
    for (const [k, v] of Object.entries(stateDefaults)) {
      stateTarget[k] = v;
    }
  }
  for (const id of domIds) {
    const el = $(id);
    if (!el) continue;
    if (el.type === 'checkbox' || el.type === 'radio') {
      el.checked = false;
    } else if ('value' in el) {
      el.value = '';
    }
  }
}

export function renderConfirmDialogSheet() {
  const sheet = $('sheet-confirm-dialog');
  if (!sheet || typeof document === 'undefined' || !_confirmDialogOpts) return;
  const opts = _confirmDialogOpts;
  const titleEl = $('confirm-dialog-title');
  const okBtn = $('btn-confirm-dialog-ok');
  const cancelBtn = $('btn-confirm-dialog-cancel');
  if (titleEl) titleEl.textContent = opts.title || t('确认操作', 'Confirm Action');
  if (okBtn) okBtn.textContent = opts.confirmText || t('确认', 'Confirm');
  if (cancelBtn) cancelBtn.textContent = opts.cancelText || t('取消', 'Cancel');
}

export function dismissConfirmDialog(result = false) {
  if (typeof _confirmDialogFinish === 'function') {
    const fn = _confirmDialogFinish;
    _confirmDialogFinish = null;
    fn(Boolean(result));
    return true;
  }
  if (typeof _confirmDialogResolve === 'function') {
    const res = _confirmDialogResolve;
    _confirmDialogResolve = null;
    const backdrop = $('confirm-dialog-backdrop');
    const sheet = $('sheet-confirm-dialog');
    if (backdrop) {
      backdrop.classList.remove('open');
      backdrop.onclick = null;
    }
    if (sheet) {
      sheet.classList.remove('open');
      sheet.setAttribute('aria-hidden', 'true');
    }
    syncSheetScrollLock();
    const registry = getConfirmSheetRegistry();
    if (registry) registry.close('sheet-confirm-dialog');
    try { res(Boolean(result)); } catch (_) {}
    return true;
  }
  return false;
}

export function showConfirmDialogAsync(message, opts = {}) {
  const sheet = $('sheet-confirm-dialog');
  if (!sheet || typeof document === 'undefined') {
    const isNodeTest = typeof process !== 'undefined' && Boolean(process.versions && process.versions.node);
    const nodeConfirmFn = isNodeTest
      ? ((typeof window !== 'undefined' && typeof window.confirm === 'function')
          ? window.confirm
          : (typeof confirm === 'function' ? confirm : null))
      : null;
    if (nodeConfirmFn) {
      return Promise.resolve(Boolean(nodeConfirmFn(String(message || ''))));
    }
    // 无 DOM 无确认端口时静默返回 false（与原 000-core 一致，绝不假装用户确认）。
    return Promise.resolve(false);
  }
  dismissConfirmDialog(false);
  _confirmDialogOpts = opts;
  const registry = getConfirmSheetRegistry();
  if (registry) registry.open('sheet-confirm-dialog');
  const titleEl = $('confirm-dialog-title');
  const msgEl = $('confirm-dialog-message');
  const okBtn = $('btn-confirm-dialog-ok');
  const cancelBtn = $('btn-confirm-dialog-cancel');
  const closeBtn = $('btn-confirm-dialog-close');
  if (titleEl) titleEl.textContent = opts.title || t('确认操作', 'Confirm Action');
  if (msgEl) msgEl.textContent = String(message || '');
  if (okBtn) {
    okBtn.textContent = opts.confirmText || t('确认', 'Confirm');
    okBtn.style.background = opts.danger ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '';
  }
  if (cancelBtn) cancelBtn.textContent = opts.cancelText || t('取消', 'Cancel');
  const confirmBackdrop = $('confirm-dialog-backdrop');
  if (confirmBackdrop) confirmBackdrop.classList.add('open');
  if (sheet.style) {
    sheet.style.transition = '';
    sheet.style.transform = '';
  }
  // 原实现通过一个从未定义的同名标识符注入拖拽端口（恒为 null），这里保持不绑定，行为不变。
  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
  syncSheetScrollLock();

  return new Promise((resolve) => {
    _confirmDialogResolve = resolve;
    const finish = (result) => {
      if (_confirmDialogResolve !== resolve) return;
      _confirmDialogResolve = null;
      _confirmDialogOpts = null;
      if (_confirmDialogFinish === finish) _confirmDialogFinish = null;
      sheet.classList.remove('open');
      sheet.setAttribute('aria-hidden', 'true');
      if (okBtn) okBtn.onclick = null;
      if (cancelBtn) cancelBtn.onclick = null;
      if (closeBtn) closeBtn.onclick = null;
      if (confirmBackdrop) {
        confirmBackdrop.classList.remove('open');
        confirmBackdrop.onclick = null;
      }
      syncSheetScrollLock();
      const reg = getConfirmSheetRegistry();
      if (reg) reg.close('sheet-confirm-dialog');
      resolve(Boolean(result));
    };
    _confirmDialogFinish = finish;
    if (okBtn) okBtn.onclick = () => finish(true);
    if (cancelBtn) cancelBtn.onclick = () => finish(false);
    if (closeBtn) closeBtn.onclick = () => finish(false);
    if (confirmBackdrop) confirmBackdrop.onclick = () => finish(false);
  });
}

export function setHtmlIfChanged(el, nextHtml) {
  if (!el) return false;
  const str = String(nextHtml ?? '');
  if (el._lastRenderedHtml === str && el.innerHTML === str) return false;
  el._lastRenderedHtml = str;
  el.innerHTML = str;
  return true;
}

export function unmountPreactContainer(el) {
  if (!el) return;
  const customFw = legacyHostPort('testHooks.framework');
  if (customFw && typeof customFw.render === 'function') {
    try { customFw.render(null, el); } catch (_) {}
    if (typeof customFw.isPanelSlotRegistered === 'function' && el.id && customFw.isPanelSlotRegistered(el.id)) {
      return;
    }
    el.innerHTML = '';
    return;
  }
  const slotted = Boolean(el.id && isPanelSlotRegistered(el.id));
  if (isRealDomNode(el)) {
    try {
      if (slotted) clearPanelProps(el.id);
      else render(null, el);
    } catch (_) {}
  }
  if (slotted) return;
  el.innerHTML = '';
}

export function renderQrInto(containerId, text, size = 160) {
  const container = $(containerId);
  if (!container) return;
  unmountPreactContainer(container);
  const str = String(text || '').trim();
  if (!str) return;
  const draw = (QRLib) => {
    if (!QRLib || !$(containerId)) return false;
    unmountPreactContainer($(containerId));
    try {
      new QRLib($(containerId), {
        text: str,
        width: size,
        height: size,
        colorDark: '#06080f',
        colorLight: '#ffffff',
        correctLevel: QRLib.CorrectLevel ? QRLib.CorrectLevel.M : undefined
      });
      return true;
    } catch (_) {
      return false;
    }
  };
  const QRLib = (typeof window !== 'undefined' && window.QRCode) || (typeof globalThis !== 'undefined' && globalThis.QRCode);
  if (QRLib && draw(QRLib)) return;
  container.textContent = str;
  if (typeof document !== 'undefined') {
    ensureQrcodeLoaded().then((loaded) => {
      if (loaded && $(containerId) && $(containerId).textContent === str) {
        draw(loaded);
      }
    }).catch(() => {});
  }
}
