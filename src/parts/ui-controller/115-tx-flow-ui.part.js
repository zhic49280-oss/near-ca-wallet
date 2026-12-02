  // ==================== Transaction Preview & Stepper Flow（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/tx-flow-ui.mjs（状态机与步骤更新在 src/domain/{wallet/tx-flow*,tools/tools-ui-controller}.mjs）。
  // 本片只做宿主注入与同名转发；`#sheet-tx-flow` 的真实渲染仍由 Preact TxFlowModal 独占。
  let __txFlowUiBound = false;
  function __txFlowUi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CATxFlowUi']) || (safeRequire('./app/legacy/modules/tx-flow-ui.mjs') || {}).TX_FLOW_UI_API;
    if (!api) throw new Error('[tx-flow] ui module unavailable (src/app/legacy/modules/tx-flow-ui.mjs)');
    if (!__txFlowUiBound) {
      __txFlowUiBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindTxFlowUiHost({
        $, t, shortenAddr, safeRequire,
        getState: typeof getState === 'function' ? getState : null,
        getWalletDefaultRecipientForChain: fn(typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain : null),
        isDirectOneClickQuote: fn(typeof isDirectOneClickQuote === 'function' ? isDirectOneClickQuote : null),
        getExplorerTxUrl: fn(typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl : null),
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null)
      });
    }
    return api;
  }

  function isTxFlowBusy() { return __txFlowUi().isTxFlowBusy(); }
  function getTxFlowChainName(chainKey) { return __txFlowUi().getTxFlowChainName(chainKey); }
  function closeTxFlowModal() { return __txFlowUi().closeTxFlowModal(); }
  function formatTxFlowUsd(val) { return __txFlowUi().formatTxFlowUsd(val); }
  function formatTxFlowNum(val, maxDec = 6) { return __txFlowUi().formatTxFlowNum(val, maxDec); }
  function buildSwapTxFlowPlan(input) { return __txFlowUi().buildSwapTxFlowPlan(input); }
  function openTxPreviewModalAsync(previewConfig) { return __txFlowUi().openTxPreviewModalAsync(previewConfig); }
  function createTxStepperController(titleOrConfig, initialSteps = []) { return __txFlowUi().createTxStepperController(titleOrConfig, initialSteps); }
