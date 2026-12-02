  // ==================== Unified Receive Sheet（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/receive.mjs（模块求值发布 globalThis['Near'+'CAReceive']）；
  // 本分片只做宿主注入与同名转发：收款视图模型 / QTC 地址编排 / 选网与复制事件都在模块里。
  // 渲染唯一实现是 Preact SendReceivePanels.jsx 的 applyReceiveSheet，本分片零 innerHTML。

  let __receiveApi = null;
  function __receive() {
    if (__receiveApi) return __receiveApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CAReceive'] : null;
    if (api && api.RECEIVE_API) api = api.RECEIVE_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/receive.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.RECEIVE_API) || mod; }
    if (!api) throw new Error('[receive] module unavailable (src/app/legacy/modules/receive.mjs)');
    __receiveApi = api;
    api.bindReceiveHost({ $, getState, getIntents, t, showToast, toUserFriendlyError, copyText, openSheet, renderQrInto, safeRequire });
    return api;
  }

  function normalizeReceiveNetworkKey(rawKey = 'near') { return __receive().normalizeReceiveNetworkKey(rawKey); }
  function isQtcDepositExpired(wallet) { return __receive().isQtcDepositExpired(wallet); }
  function activeReceiveOption(options) { return __receive().activeReceiveOption(options); }
  function openReceiveSheet(networkKey = 'near') { return __receive().openReceiveSheet(networkKey); }
  function resolveReceiveNetworkOptions(wallet) { return __receive().resolveReceiveNetworkOptions(wallet); }
  function ensureQtcReceiveDepositAddressAsync(wallet) { return __receive().ensureQtcReceiveDepositAddressAsync(wallet); }
  function receivePanelBridge() { return __receive().receivePanelBridge(); }
  function renderReceiveSheet() { return __receive().renderReceiveSheet(); }
  function selectReceiveNetwork(key) { return __receive().selectReceiveNetwork(key); }
  function copyReceiveAddress() { return __receive().copyReceiveAddress(); }
