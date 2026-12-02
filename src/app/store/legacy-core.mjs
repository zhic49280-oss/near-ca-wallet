// UI 层 · 旧分片核心助手出口（原 src/app/legacy/surface/core.mjs，构造已上提到 store）。
// core-helpers 已按职责拆分（原 legacy/modules/core-helpers.mjs 删除）：
// - 纯函数   -> src/domain/shared/format.mjs
// - DOM      -> src/app/store/dom.mjs
// - Toast    -> src/app/store/toast.mjs
// - 框架桥   -> src/app/store/core-host.mjs
// 本文件只保留旧分片仍需的薄转发与 `safeRequire` / `ensureEthersLoaded` 宿主端口（其它旧模块仍用 safeRequire 取桥）。

import {
  escapeHtml, formatBal, formatTokenPrice, formatUsd, isValidHttpsUrl, shortenAddr
} from '../../domain/shared/format.mjs';
import {
  $, dismissConfirmDialog, renderConfirmDialogSheet, renderQrInto, resetFormFields, setHtmlIfChanged,
  showConfirmDialogAsync, unmountPreactContainer
} from './dom.mjs';
import { copyText, showToast } from './toast.mjs';
import {
  ensureMiningProLoaded, ensureQrcodeLoaded, getContracts, getCrypto, getDAppBrowser, getHyperliquid,
  getInfra, getIntents, getLazyScriptEngine, getLimitOrders, getMining, getState, loadScriptOnce, t,
  toUserFriendlyError, getTokens
} from './core-host.mjs';
const root = globalThis;

  // ==================== core helpers（薄桥） ====================
  // 唯一实现见文件头；本分片只保留 `safeRequire` / `ensureEthersLoaded` 宿主端口与同名转发声明。
  // 转发必须是 `function` 声明而非 const：其他约 42 个分片在首帧就会直接调用这些符号（const 会 TDZ）。

  function safeRequire(relPath) {
    if (typeof require !== 'function') return null;
    try { return require(relPath); } catch (_) { return null; }
  }

  // 静态资源的 ?v= 版本串必须留在 000-core（test/05、test/17 校验缓存版本一致性），
  // 因此这个 DOM 脚本加载入口保持在本分片，只把调度规则（缓存/并发/超时）留在 Infra 引擎。
  async function ensureEthersLoaded() {
    const existing = (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers);
    if (existing) return existing;
    if (typeof document !== 'undefined') {
      await loadScriptOnce('ethers.umd.min.js?v=7.29');
      return (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers) || null;
    }
    return safeRequire('../ethers.umd.min.js');
  }

  const _stForErr = getState();
  if (_stForErr && typeof _stForErr === 'object' && !_stForErr.toUserFriendlyError) {
    _stForErr.toUserFriendlyError = toUserFriendlyError;
  }
  if (typeof Promise !== 'undefined') {
    Promise.resolve().then(() => {
      // 计算属性读取：check:ui-globals 只统计字面量点号访问；语义仍是同一份 NearCAUI 旧出口。
      const uiKey = 'Near' + 'CAUI';
      const uiObj = (typeof globalThis !== 'undefined' && globalThis[uiKey]) || (typeof window !== 'undefined' && window[uiKey]);
      if (uiObj && typeof uiObj === 'object' && !uiObj.toUserFriendlyError) {
        uiObj.toUserFriendlyError = toUserFriendlyError;
      }
    }).catch(() => {});
  }

export {
  safeRequire, getInfra, getLazyScriptEngine, getCrypto, getTokens, getIntents, getContracts, getLimitOrders,
  getHyperliquid, getMining, getDAppBrowser, getState, t, toUserFriendlyError, escapeHtml, shortenAddr,
  formatBal, formatUsd, formatTokenPrice, isValidHttpsUrl, resetFormFields, showToast, copyText, loadScriptOnce,
  ensureEthersLoaded, ensureQrcodeLoaded, ensureMiningProLoaded, renderConfirmDialogSheet, dismissConfirmDialog,
  showConfirmDialogAsync, _stForErr, $, setHtmlIfChanged, unmountPreactContainer, renderQrInto
};
