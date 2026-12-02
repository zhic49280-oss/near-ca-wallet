// UI 层 · 交易预览/步骤条弹窗装配与 `#sheet-tx-flow` DOM 端口（迁移自 legacy/modules/tx-flow-ui.mjs）。
//
// 状态机/步骤更新/兑换计划在 src/domain/wallet/tx-flow{,‑plan}.mjs，控制器在
// src/domain/wallet/tx-flow/ui-controller.mjs；本模块只做 DOM 属性切换与 Preact 挂载端口的装配，
// 不再经宿主全局桥或 运行期 require 取 Domain。
//
// 无真实 DOM 不渲染（Node 单测依赖）：hasMountTarget() 必须是 Preact 能真正挂载时才为 true；
// 不可挂载时 createStepper 返回空操作 stub，绝不写进 DOM。
import { h, render } from 'preact';
import { createTxFlowUiController } from '../../domain/wallet/tx-flow/ui-controller.mjs';
import * as txFlowDomain from '../../domain/wallet/tx-flow.mjs';
import * as txFlowPlanDomain from '../../domain/wallet/tx-flow-plan.mjs';
import { TxFlowModal } from '../components/TxFlowModals.jsx';
import { hasRealDocument, isRealDomNode } from '../components/realDom.js';
import { isPanelSlotRegistered, setPanelProps } from './useWalletStore.js';

const TX_FLOW_SHEET_ID = 'sheet-tx-flow';
const TX_FLOW_DOMAIN = Object.assign({}, txFlowDomain, txFlowPlanDomain);

/**
 * @param {object} deps UI 端口：$ / getState / t / shortenAddr /
 *   getWalletDefaultRecipientForChain / isDirectOneClickQuote / getExplorerTxUrl / toUserFriendlyError
 *   （可选 pushPanelProps、getTxFlowDomain 便于接线测试）
 */
export function createTxFlowUi(deps = {}) {
  const h0 = deps && typeof deps === 'object' ? deps : {};
  const pushPanelProps = typeof h0.pushPanelProps === 'function'
    ? h0.pushPanelProps
    : (slotId, props) => { setPanelProps(slotId, props); return true; };
  let _txFlowCtrl = null;

  function setTxFlowSheetOpen(isOpen) {
    if (typeof document === 'undefined') return;
    const sheet = h0.$('sheet-tx-flow');
    const backdrop = h0.$('tx-flow-backdrop');
    if (backdrop) {
      backdrop.classList.toggle('hidden', !isOpen);
      backdrop.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
    if (sheet) {
      sheet.classList.toggle('open', isOpen);
      sheet.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
  }

  function mountModal(props) {
    const sheet = h0.$(TX_FLOW_SHEET_ID);
    if (!sheet) return false;
    // 单根 Preact 应用里 `#sheet-tx-flow` 是 PanelSlot（与旧 framework.mountTxFlowModal 同一落点）。
    if (isPanelSlotRegistered(TX_FLOW_SHEET_ID)) {
      pushPanelProps(TX_FLOW_SHEET_ID, props);
      return true;
    }
    if (hasRealDocument() && isRealDomNode(sheet)) {
      render(h(TxFlowModal, props || {}), sheet);
      return true;
    }
    return false;
  }

  function hasMountTarget() {
    if (!hasRealDocument()) return false;
    const sheet = h0.$(TX_FLOW_SHEET_ID);
    if (!sheet) return false;
    return isPanelSlotRegistered(TX_FLOW_SHEET_ID) || isRealDomNode(sheet);
  }

  function getTxFlowCtrl() {
    if (_txFlowCtrl) return _txFlowCtrl;
    _txFlowCtrl = createTxFlowUiController({
      getState: h0.getState,
      t: h0.t,
      shortenAddr: h0.shortenAddr,
      resolveRecipient: (wallet, chain) => (typeof h0.getWalletDefaultRecipientForChain === 'function' ? h0.getWalletDefaultRecipientForChain(wallet, chain) : ''),
      isDirectOneClickQuote: (q) => (typeof h0.isDirectOneClickQuote === 'function' ? h0.isDirectOneClickQuote(q) : false),
      getExplorerUrl: (chainKey, txHash) => (typeof h0.getExplorerTxUrl === 'function' ? h0.getExplorerTxUrl(chainKey, txHash) : ''),
      toUserFriendlyError: (err, zh, en) => (typeof h0.toUserFriendlyError === 'function' ? h0.toUserFriendlyError(err, zh, en) : String(err)),
      getTxFlowDomain: typeof h0.getTxFlowDomain === 'function' ? h0.getTxFlowDomain : () => TX_FLOW_DOMAIN,
      hasMountTarget,
      setSheetOpen: setTxFlowSheetOpen,
      mountModal,
      bindBackdropOnce: (onBackdrop) => {
        const backdrop = h0.$('tx-flow-backdrop');
        if (backdrop && typeof backdrop.addEventListener === 'function') backdrop.addEventListener('click', onBackdrop);
      },
      onWarn: (msg) => console.warn('[legacy] tx-flow ignored:', msg)
    });
    return _txFlowCtrl;
  }

  return {
    setTxFlowSheetOpen,
    getTxFlowCtrl,
    hasMountTarget,
    isTxFlowBusy: () => getTxFlowCtrl().isBusy(),
    getTxFlowChainName: (chainKey) => getTxFlowCtrl().getChainName(chainKey),
    closeTxFlowModal: () => getTxFlowCtrl().closeModal(),
    formatTxFlowUsd: (val) => getTxFlowCtrl().formatUsd(val),
    formatTxFlowNum: (val, maxDec = 6) => getTxFlowCtrl().formatNum(val, maxDec),
    buildSwapTxFlowPlan: (input) => getTxFlowCtrl().buildSwapPlan(input),
    openTxPreviewModalAsync: (previewConfig) => getTxFlowCtrl().openPreviewModal(previewConfig),
    createTxStepperController: (titleOrConfig, initialSteps = []) => getTxFlowCtrl().createStepper(titleOrConfig, initialSteps)
  };
}
