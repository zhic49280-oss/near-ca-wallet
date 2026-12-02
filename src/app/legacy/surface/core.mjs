// legacy surface module: core
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。
//
// core-helpers 已按职责拆分（原 legacy/modules/core-helpers.mjs 删除）：
// - 纯函数   -> src/domain/shared/format.mjs
// - DOM      -> src/app/store/dom.mjs
// - Toast    -> src/app/store/toast.mjs
// - 框架桥   -> src/app/store/core-host.mjs
// 本文件只保留旧分片仍需的薄转发与 `safeRequire` / `ensureEthersLoaded` 宿主端口（其它旧模块仍用 safeRequire 取桥）。

import { shared } from './shared-state.mjs';
import {
  escapeHtml, formatBal, formatTokenPrice, formatUsd, isValidHttpsUrl, shortenAddr
} from '../../../domain/shared/format.mjs';
import {
  $, dismissConfirmDialog, renderConfirmDialogSheet, renderQrInto, resetFormFields, setHtmlIfChanged,
  showConfirmDialogAsync, unmountPreactContainer
} from '../../store/dom.mjs';
import { copyText, showToast } from '../../store/toast.mjs';
import {
  ensureMiningProLoaded, ensureQrcodeLoaded, getContracts, getCrypto, getDAppBrowser, getHyperliquid,
  getInfra, getIntents, getLazyScriptEngine, getLimitOrders, getMining, getState, loadScriptOnce, t,
  toUserFriendlyError, getTokens
} from '../../store/core-host.mjs';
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
      const uiObj = (typeof globalThis !== 'undefined' && globalThis.NearCAUI) || (typeof window !== 'undefined' && window.NearCAUI);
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
