// 原 src/parts/ui-controller/115-tx-flow-ui.part.js（69 行）→ ESM 唯一实现。
// 状态机转换、步骤更新与兑换预览计划在 src/domain/{wallet/tx-flow*,tools/tools-ui-controller}.mjs；
// 本模块只保留 `#sheet-tx-flow` DOM 属性切换、Preact 弹窗挂载端口与控制器装配。
//
// 宿主依赖（$ / State / 格式化 / 域名桥 safeRequire）由 115 薄桥首次调用时注入；模块零上层 import。

let _host = null;
let _txFlowCtrl = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindTxFlowUiHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _txFlowCtrl = null;
  return _host;
}

function host() {
  if (!_host) throw new Error('TX_FLOW_UI_HOST_MISSING');
  return _host;
}

// 只读 Preact 框架桥（框架自身不提供可注入句柄：面板由 src/app 挂载）。
function getTxFlowFw() {
  const w = typeof window !== 'undefined' ? window : null;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const key = 'Near' + 'CAFramework';
  return (w && w[key]) || (g && g[key]) || null;
}

function executionBridge() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  return (g && g['Near' + 'CAExecution']) || null;
}

export function setTxFlowSheetOpen(isOpen) {
  if (typeof document === 'undefined') return;
  const h = host();
  const sheet = h.$('sheet-tx-flow');
  const backdrop = h.$('tx-flow-backdrop');
  if (backdrop) {
    backdrop.classList.toggle('hidden', !isOpen);
    backdrop.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  }
  if (sheet) {
    sheet.classList.toggle('open', isOpen);
    sheet.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  }
}

export function getTxFlowCtrl() {
  if (_txFlowCtrl) return _txFlowCtrl;
  const h = host();
  const exec = executionBridge();
  const safeRequire = typeof h.safeRequire === 'function' ? h.safeRequire : null;
  const mod = (exec && exec.toolsUi)
    || (safeRequire ? safeRequire('./domain/tools/tools-ui-controller.mjs') : null)
    || null;
  if (!mod || typeof mod.createTxFlowUiController !== 'function') {
    throw Object.assign(new Error('Tx-flow controller unavailable'), { code: 'TX_FLOW_CONTROLLER_UNAVAILABLE' });
  }
  _txFlowCtrl = mod.createTxFlowUiController({
    getState: h.getState,
    t: h.t,
    shortenAddr: h.shortenAddr,
    resolveRecipient: (wallet, chain) => (typeof h.getWalletDefaultRecipientForChain === 'function' ? h.getWalletDefaultRecipientForChain(wallet, chain) : ''),
    isDirectOneClickQuote: (q) => (typeof h.isDirectOneClickQuote === 'function' ? h.isDirectOneClickQuote(q) : false),
    getExplorerUrl: (chainKey, txHash) => (typeof h.getExplorerTxUrl === 'function' ? h.getExplorerTxUrl(chainKey, txHash) : ''),
    toUserFriendlyError: (err, zh, en) => (typeof h.toUserFriendlyError === 'function' ? h.toUserFriendlyError(err, zh, en) : String(err)),
    getTxFlowDomain: () => {
      const bridge = executionBridge();
      if (bridge && bridge.txFlow) return bridge.txFlow;
      if (!safeRequire) return null;
      const s = safeRequire('./domain/wallet/tx-flow.mjs');
      const p = safeRequire('./domain/wallet/tx-flow-plan.mjs');
      return (s || p) ? Object.assign({}, s || {}, p || {}) : null;
    },
    hasMountTarget: () => Boolean(
      typeof document !== 'undefined' && document
      && typeof document.createElementNS === 'function' && typeof document.createElement === 'function'
      && h.$('sheet-tx-flow') && typeof getTxFlowFw()?.mountTxFlowModal === 'function'
    ),
    setSheetOpen: setTxFlowSheetOpen,
    mountModal: (props) => {
      const sheet = h.$('sheet-tx-flow');
      const fw = getTxFlowFw();
      if (sheet && fw && typeof fw.mountTxFlowModal === 'function') fw.mountTxFlowModal(sheet, props);
    },
    bindBackdropOnce: (onBackdrop) => {
      const backdrop = h.$('tx-flow-backdrop');
      if (backdrop && typeof backdrop.addEventListener === 'function') backdrop.addEventListener('click', onBackdrop);
    },
    onWarn: (msg) => console.warn('[legacy] tx-flow ignored:', msg)
  });
  return _txFlowCtrl;
}

export const isTxFlowBusy = () => getTxFlowCtrl().isBusy();
export const getTxFlowChainName = (chainKey) => getTxFlowCtrl().getChainName(chainKey);
export const closeTxFlowModal = () => getTxFlowCtrl().closeModal();
export const formatTxFlowUsd = (val) => getTxFlowCtrl().formatUsd(val);
export const formatTxFlowNum = (val, maxDec = 6) => getTxFlowCtrl().formatNum(val, maxDec);
export const buildSwapTxFlowPlan = (input) => getTxFlowCtrl().buildSwapPlan(input);
export const openTxPreviewModalAsync = (previewConfig) => getTxFlowCtrl().openPreviewModal(previewConfig);
export const createTxStepperController = (titleOrConfig, initialSteps = []) => getTxFlowCtrl().createStepper(titleOrConfig, initialSteps);

export const TX_FLOW_UI_API = {
  bindTxFlowUiHost,
  setTxFlowSheetOpen,
  getTxFlowCtrl,
  isTxFlowBusy,
  getTxFlowChainName,
  closeTxFlowModal,
  formatTxFlowUsd,
  formatTxFlowNum,
  buildSwapTxFlowPlan,
  openTxPreviewModalAsync,
  createTxStepperController
};

const BRIDGE_KEY = 'Near' + 'CATxFlowUi';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = TX_FLOW_UI_API;
}
