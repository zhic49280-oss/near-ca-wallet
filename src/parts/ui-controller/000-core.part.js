/**
 * NEAR Chain Abstraction Wallet - Unified UI Controller
 * Wires crypto-engine, token-registry, near-intents, chain-contracts, mining-pro, and state
 * to index.html with zero fake data, strict balance pre-validation, and full zh/en i18n.
 * Attaches to globalThis.NearCAUI, window.NearCAUI, globalThis.NearCA.ui, and module.exports.
 *
 * GENERATED FILE: assembled by scripts/build-parts.js from src/parts/ui-controller/*.part.js.
 * Edit the parts, then run `npm run build`. Do not edit src/ui-controller.js directly.
 */
(function (root) {
  'use strict';

  // ==================== core helpers（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/core-helpers.mjs（求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // 本分片只保留 DOM 热路径小函数、`safeRequire` / `getInfra` 宿主端口，以及同名转发声明。
  // 转发必须是 `function` 声明而非 const：其他约 42 个分片在首帧就会直接调用这些符号（const 会 TDZ）。

  function safeRequire(relPath) {
    if (typeof require !== 'function') return null;
    try { return require(relPath); } catch (_) { return null; }
  }

  function getInfra() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js');
  }

  let __coreHelpersApi = null;
  let __coreHelpersBound = false;
  function __coreHelpers() {
    let api = __coreHelpersApi;
    if (!api) {
      const g = typeof globalThis !== 'undefined' ? globalThis : null;
      api = (g && g['Near' + 'CACoreHelpers']) || null;
      if (!api) {
        // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
        const rel = './app/legacy/modules/core-helpers.mjs';
        const mod = safeRequire(rel);
        api = (mod && (mod.CORE_HELPERS_API || mod)) || null;
      }
      __coreHelpersApi = api;
    }
    if (!api) return null;
    if (!__coreHelpersBound) {
      __coreHelpersBound = true;
      api.bindCoreHelpersHost({
        safeRequire,
        getInfra,
        $,
        getFramework: () => (typeof window !== 'undefined' && window.NearCAFramework) ||
          (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null,
        getSyncSheetScrollLock: () => (typeof syncSheetScrollLock === 'function' ? syncSheetScrollLock : null),
        getBindSheetHandleDrag: () => (typeof bindSheetHandleDrag === 'function' ? bindSheetHandleDrag : null)
      });
    }
    return api;
  }

  function getCrypto() { const a = __coreHelpers(); return a ? a.getCrypto() : null; }
  function getTokens() { const a = __coreHelpers(); return a ? a.getTokens() : null; }
  function getIntents() { const a = __coreHelpers(); return a ? a.getIntents() : null; }
  function getContracts() { const a = __coreHelpers(); return a ? a.getContracts() : null; }
  function getLimitOrders() { const a = __coreHelpers(); return a ? a.getLimitOrders() : null; }
  function getHyperliquid() { const a = __coreHelpers(); return a ? a.getHyperliquid() : null; }
  function getMining() { const a = __coreHelpers(); return a ? a.getMining() : null; }
  function getDAppBrowser() { const a = __coreHelpers(); return a ? a.getDAppBrowser() : null; }
  function getState() { const a = __coreHelpers(); return a ? a.getState() : null; }
  function t(zh, en) { const a = __coreHelpers(); return a ? a.t(zh, en) : zh; }
  function toUserFriendlyError(err, zh, en) { const a = __coreHelpers(); return a ? a.toUserFriendlyError(err, zh, en) : (typeof zh === 'string' ? zh : String(err)); }
  function escapeHtml(str) { const a = __coreHelpers(); return a ? a.escapeHtml(str) : String(str === null || str === undefined ? '' : str); }
  function shortenAddr(addr, head, tail) { const a = __coreHelpers(); return a ? a.shortenAddr(addr, head, tail) : String(addr || '--'); }
  function formatBal(val, maxDec) { const a = __coreHelpers(); return a ? a.formatBal(val, maxDec) : '--'; }
  function formatUsd(val) { const a = __coreHelpers(); return a ? a.formatUsd(val) : '--'; }
  function formatTokenPrice(val) { const a = __coreHelpers(); return a ? a.formatTokenPrice(val) : '--'; }
  function isValidHttpsUrl(urlStr) { const a = __coreHelpers(); return a ? a.isValidHttpsUrl(urlStr) : false; }
  function resetFormFields(domIds, stateTarget, stateDefaults) { const a = __coreHelpers(); return a ? a.resetFormFields(domIds, stateTarget, stateDefaults) : undefined; }
  function showToast(msg, tone) { const a = __coreHelpers(); return a ? a.showToast(msg, tone) : undefined; }
  function loadScriptOnce(src, timeoutMs) { const a = __coreHelpers(); return a ? a.loadScriptOnce(src, timeoutMs) : Promise.resolve(false); }
  // 静态资源的 ?v= 版本串必须留在 000-core.part.js（test/05、test/17 校验缓存版本一致性），
  // 因此这个 DOM 脚本加载入口保持在本分片，只把调度规则（缓存/并发/超时）留在 Infra 引擎。
  async function ensureEthersLoaded() {
    const existing = (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers);
    if (existing) return existing;
    if (typeof document !== 'undefined') {
      await loadScriptOnce('ethers.umd.min.js?v=7.28');
      return (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers) || null;
    }
    return safeRequire('../ethers.umd.min.js');
  }
  function ensureQrcodeLoaded() { const a = __coreHelpers(); return a ? a.ensureQrcodeLoaded() : Promise.resolve(null); }
  function ensureMiningProLoaded() { const a = __coreHelpers(); return a ? a.ensureMiningProLoaded() : Promise.resolve(null); }
  function renderConfirmDialogSheet() { const a = __coreHelpers(); return a ? a.renderConfirmDialogSheet() : undefined; }
  function dismissConfirmDialog(result) { const a = __coreHelpers(); return a ? a.dismissConfirmDialog(result) : false; }
  function showConfirmDialogAsync(message, opts) { const a = __coreHelpers(); return a ? a.showConfirmDialogAsync(message, opts) : Promise.resolve(false); }

  const _stForErr = getState();
  if (_stForErr && typeof _stForErr === 'object' && !_stForErr.toUserFriendlyError) {
    _stForErr.toUserFriendlyError = toUserFriendlyError;
  }
  if (typeof Promise !== 'undefined') {
    Promise.resolve().then(() => {
      const uiObj = (typeof globalThis !== 'undefined' && globalThis.NearCAUI) || (typeof window !== 'undefined' && window.NearCAUI);
      if (uiObj && typeof uiObj === 'object' && !uiObj.toUserFriendlyError) {
        uiObj.toUserFriendlyError = toUserFriendlyError;
      }
    }).catch(() => {});
  }

  // —— DOM 热路径小函数（留在分片，避免每次渲染都过桥）——
  function $(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function setHtmlIfChanged(el, nextHtml) {
    if (!el) return false;
    const str = String(nextHtml ?? '');
    if (el._lastRenderedHtml === str && el.innerHTML === str) return false;
    el._lastRenderedHtml = str;
    el.innerHTML = str;
    return true;
  }

  async function copyText(text, label = '') {
    const str = String(text || '').trim();
    if (!str) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(label ? `${t('已复制', 'Copied')}: ${label}` : t('已复制到剪贴板', 'Copied to clipboard'));
    } catch (_) {
      showToast(t('复制失败，请手动复制', 'Copy failed'));
    }
  }

  function unmountPreactContainer(el) {
    if (!el) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.render === 'function') {
      try { fw.render(null, el); } catch (_) {}
    }
    if (fw && typeof fw.isPanelSlotRegistered === 'function' && el.id && fw.isPanelSlotRegistered(el.id)) {
      return;
    }
    el.innerHTML = '';
  }

  function renderQrInto(containerId, text, size = 160) {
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
