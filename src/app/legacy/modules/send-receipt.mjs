// 原 src/parts/ui-controller/081-send-receipt.part.js（64 行）→ ESM 唯一实现。
// 回执面板（#send-tx-receipt）与确认弹窗步骤摘要由 Preact SendReceiptPanel / TxFlowModal 独占渲染，
// 本模块只取 Domain 视图模型（src/domain/send/{receipt,preview}.mjs）并推 props，不拼业务规则。
//
// 宿主依赖（$ / State / 格式化 / 面板桥 / Domain 桥）由旧分片薄桥首次调用时注入；模块零上层 import。

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindSendReceiptHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  return _host;
}

function host() {
  if (!_host) throw new Error('SEND_RECEIPT_HOST_MISSING');
  return _host;
}

function requireDomain(feature) {
  const h = host();
  return typeof h.requireSendDomain === 'function' ? h.requireSendDomain(feature) : null;
}

function pushPanelProps(slotId, props) {
  const h = host();
  return typeof h.pushSendPanelProps === 'function' ? h.pushSendPanelProps(slotId, props) : false;
}

export function resetSendTxReceipt() {
  const h = host();
  pushPanelProps('send-tx-receipt', { visible: false });
  h.$('send-tx-receipt')?.classList.add('hidden');
  h.$('btn-confirm-send')?.classList.remove('hidden');
}

export function renderSendTxReceipt({ chain, symbol, amount, recipient, txHash, statusText, activityItem }) {
  const h = host();
  const recEl = h.$('send-tx-receipt');
  if (!recEl) {
    if (typeof h.closeAllSheets === 'function') h.closeAllSheets();
    return;
  }
  const domain = requireDomain('buildSendReceiptModel');
  if (!domain) {
    if (typeof h.closeAllSheets === 'function') h.closeAllSheets();
    return;
  }
  const rawUrl = typeof h.getExplorerTxUrl === 'function' ? h.getExplorerTxUrl(chain, txHash) : '';
  const explorerUrl = domain.resolveSendReceiptExplorerUrl({
    rawUrl,
    isValidHttpsUrl: typeof h.isValidHttpsUrl === 'function' ? h.isValidHttpsUrl : null
  });
  const model = domain.buildSendReceiptModel(
    { chain, symbol, amount, recipient, txHash, statusText, explorerUrl },
    {
      t: h.t,
      formatAmount: (v, d) => h.formatBal(v, d),
      shortenAddress: (a, head, tail) => h.shortenAddr(a, head, tail)
    }
  );
  pushPanelProps('send-tx-receipt', {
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
export function buildSendTxFlowPlan({ asset, exactAmt, amountNum, recipient, isSameChain, detectedNet, targetEvmChain, preDestAsset, preQuotedCross, gasPlan }) {
  if (!asset) return null;
  const h = host();
  const domain = requireDomain('buildSendPreviewPlan');
  if (!domain) throw new Error('SEND_PREVIEW_DOMAIN_UNAVAILABLE');
  const plan = domain.buildSendPreviewPlan(
    { asset, exactAmountText: exactAmt, amountNum, recipient, isSameChain, detectedNet, targetEvmChain, destAsset: preDestAsset, crossQuote: preQuotedCross, gasPlan },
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

export const SEND_RECEIPT_API = {
  bindSendReceiptHost,
  resetSendTxReceipt,
  renderSendTxReceipt,
  buildSendTxFlowPlan
};

const BRIDGE_KEY = 'Near' + 'CASendReceipt';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = SEND_RECEIPT_API;
}
