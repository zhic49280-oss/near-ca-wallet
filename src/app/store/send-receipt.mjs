// UI 层 · 发送回执面板适配器（迁移自 legacy/modules/send-receipt.mjs）。
//
// 视图模型（行/标签/浏览器链接）在 src/domain/send/receipt.mjs（composeSendReceiptViewModel），
// 确认弹窗步骤摘要复用 src/domain/send/preview.mjs；本模块只负责 DOM 显隐与向 Preact
// PanelSlot `send-tx-receipt` 推 props，不再经宿主全局桥或 safeRequire 取 Domain。
import { composeSendReceiptViewModel } from '../../domain/send/receipt.mjs';
import { buildSendPreviewPlan } from '../../domain/send/preview.mjs';
import { setPanelProps } from './useWalletStore.js';

/**
 * @param {object} deps UI 端口：$ / t / formatBal / shortenAddr / getExplorerTxUrl / isValidHttpsUrl /
 *   openTxDetailSheet / closeAllSheets / getSymbolPrice / getTxFlowChainName / formatTxFlowNum / formatTxFlowUsd
 *   （可选 pushPanelProps，缺省直接写 PanelSlot store，与旧 framework.setPanelProps 同一实现）
 */
export function createSendReceipt(deps = {}) {
  const h = deps && typeof deps === 'object' ? deps : {};
  const push = typeof h.pushPanelProps === 'function'
    ? h.pushPanelProps
    : (slotId, props) => { setPanelProps(slotId, props); return true; };

  function resetSendTxReceipt() {
    push('send-tx-receipt', { visible: false });
    h.$('send-tx-receipt')?.classList.add('hidden');
    h.$('btn-confirm-send')?.classList.remove('hidden');
  }

  function renderSendTxReceipt({
    chain, symbol, amount, recipient, txHash, statusText, activityItem
  } = {}) {
    const recEl = h.$('send-tx-receipt');
    if (!recEl) {
      if (typeof h.closeAllSheets === 'function') h.closeAllSheets();
      return;
    }
    const model = composeSendReceiptViewModel(
      { chain, symbol, amount, recipient, txHash, statusText },
      {
        t: h.t,
        formatAmount: (v, d) => h.formatBal(v, d),
        shortenAddress: (a, head, tail) => h.shortenAddr(a, head, tail),
        getExplorerTxUrl: h.getExplorerTxUrl,
        isValidHttpsUrl: h.isValidHttpsUrl
      }
    );
    push('send-tx-receipt', {
      visible: true,
      rows: model.rows,
      labels: model.labels,
      explorerUrl: model.explorerUrl,
      onDetail: () => {
        if (typeof h.openTxDetailSheet === 'function') h.openTxDetailSheet(activityItem, 'sheet-send');
      },
      onDone: () => { if (typeof h.closeAllSheets === 'function') h.closeAllSheets(); }
    });
    recEl.classList.remove('hidden');
    h.$('btn-confirm-send')?.classList.add('hidden');
  }

  // 确认弹窗与步骤摘要的组装规则在 Domain（src/domain/send/preview.mjs），这里只注入链名/格式化能力。
  function buildSendTxFlowPlan({
    asset, exactAmt, amountNum, recipient, isSameChain, detectedNet, targetEvmChain,
    preDestAsset, preQuotedCross, gasPlan
  } = {}) {
    if (!asset) return null;
    const plan = buildSendPreviewPlan(
      {
        asset,
        exactAmountText: exactAmt,
        amountNum,
        recipient,
        isSameChain,
        detectedNet,
        targetEvmChain,
        destAsset: preDestAsset,
        crossQuote: preQuotedCross,
        gasPlan
      },
      {
        t: h.t,
        chainName: (c) => (typeof h.getTxFlowChainName === 'function' ? h.getTxFlowChainName(c) : String(c || '').toUpperCase()),
        formatNum: (v, dec) => (typeof h.formatTxFlowNum === 'function' ? h.formatTxFlowNum(v, dec) : String(v)),
        formatUsd: (v) => (typeof h.formatTxFlowUsd === 'function' ? h.formatTxFlowUsd(v) : ''),
        shortenAddress: (a) => h.shortenAddr(a),
        symbolPrice: (s) => (typeof h.getSymbolPrice === 'function' ? h.getSymbolPrice(s) : 0)
      }
    );
    if (!plan) throw new Error('SEND_PREVIEW_PLAN_EMPTY');
    return { previewConfig: plan.previewConfig, steps: plan.steps };
  }

  return { resetSendTxReceipt, renderSendTxReceipt, buildSendTxFlowPlan };
}
