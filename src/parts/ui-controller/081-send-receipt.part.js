  // 回执面板（#send-tx-receipt）与确认步骤摘要的薄桥：唯一实现在 src/app/legacy/modules/send-receipt.mjs。
  // Domain 视图模型（src/domain/send/{receipt,preview}.mjs）与 Preact 面板仍是唯二实现来源，本片只做宿主注入与同名转发。
  let __sendReceiptBound = false;
  function __sendReceipt() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASendReceipt']) || (safeRequire('./app/legacy/modules/send-receipt.mjs') || {}).SEND_RECEIPT_API;
    if (!api) throw new Error('[send] receipt module unavailable (src/app/legacy/modules/send-receipt.mjs)');
    if (!__sendReceiptBound) {
      __sendReceiptBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSendReceiptHost({
        $, t, formatBal, shortenAddr,
        requireSendDomain: fn(typeof requireSendDomain === 'function' ? requireSendDomain : null),
        pushSendPanelProps: fn(typeof pushSendPanelProps === 'function' ? pushSendPanelProps : null),
        getExplorerTxUrl: fn(typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl : null),
        isValidHttpsUrl: fn(typeof isValidHttpsUrl === 'function' ? isValidHttpsUrl : null),
        openTxDetailSheet: fn(typeof openTxDetailSheet === 'function' ? openTxDetailSheet : null),
        closeAllSheets: fn(typeof closeAllSheets === 'function' ? closeAllSheets : null),
        getSymbolPrice: fn(typeof getSymbolPrice === 'function' ? getSymbolPrice : null),
        getTxFlowChainName: fn(typeof getTxFlowChainName === 'function' ? getTxFlowChainName : null),
        formatTxFlowNum: fn(typeof formatTxFlowNum === 'function' ? formatTxFlowNum : null),
        formatTxFlowUsd: fn(typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd : null)
      });
    }
    return api;
  }

  function resetSendTxReceipt() { return __sendReceipt().resetSendTxReceipt(); }
  function renderSendTxReceipt(args) { return __sendReceipt().renderSendTxReceipt(args); }
  function buildSendTxFlowPlan(args) { return __sendReceipt().buildSendTxFlowPlan(args); }
