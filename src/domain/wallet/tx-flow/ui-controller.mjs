// Domain 层 · 交易预览与步骤条 UI 编排控制器（从 domain/tools/tools-ui-controller.mjs 移入本目录）。
// 零 DOM、零私钥、零 Infra 直接依赖；DOM/挂载/格式化端口通过 runtime 注入。
// 状态机与步骤更新唯一实现在 ../tx-flow.mjs / ../tx-flow-plan.mjs。

import * as defaultTxFlow from '../tx-flow.mjs';
import * as defaultTxFlowPlan from '../tx-flow-plan.mjs';

/** 创建交易预览与步骤条 UI 编排控制器（单态机守护防顶替 + 承诺结算）。 */
export function createTxFlowUiController(runtime = {}) {
  const {
    getState, t = (zh) => zh, shortenAddr = (a) => String(a || ''),
    resolveRecipient = () => '', isDirectOneClickQuote = () => false,
    getExplorerUrl = () => '', toUserFriendlyError = (err, zh) => String(err || zh),
    getTxFlowDomain = () => ({ ...defaultTxFlow, ...defaultTxFlowPlan }),
    hasMountTarget = () => false, setSheetOpen = () => {}, mountModal = () => {},
    bindBackdropOnce = () => {}, onWarn = () => {}
  } = runtime;

  let _resolve = null;
  let _backdropBound = false;
  let _state = null;

  const txFn = (name) => {
    const dom = getTxFlowDomain();
    const fn = dom && dom[name];
    if (typeof fn !== 'function') throw Object.assign(new Error(`Tx-flow domain unavailable: ${name}`), { code: 'TX_FLOW_DOMAIN_UNAVAILABLE' });
    return fn;
  };
  const flowState = () => (_state || (_state = txFn('createTxFlowState')()));
  const transitionMode = (action) => {
    try { _state = txFn('transitionTxFlow')(flowState(), action); return true; }
    catch (e) { onWarn((e && e.code) || action); return false; }
  };

  function closeModal() {
    transitionMode('close');
    if (_resolve) { const pending = _resolve; _resolve = null; try { pending(false); } catch (_) {} }
    setSheetOpen(false);
    mountModal({ open: false });
  }

  function buildSwapPlan(input) {
    const st = getState();
    return txFn('buildSwapTxFlowPlan')(Object.assign({}, input, {
      amountOut: st.swap.amountOut, slippageBps: input.slippageBps || st.swap.slippageBps
    }), { t, shortenAddr, resolveRecipient, isDirectOneClickQuote });
  }

  function openPreviewModal(previewConfig) {
    if (!hasMountTarget()) return Promise.resolve(true);
    if (_resolve) { const prev = _resolve; _resolve = null; prev(false); }
    if (!transitionMode('open_preview')) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (confirmed) => {
        if (settled) { if (!confirmed && flowState().mode === 'preview') closeModal(); return; }
        settled = true;
        _resolve = null;
        if (!confirmed) closeModal();
        resolve(Boolean(confirmed));
      };
      _resolve = finish;
      if (!_backdropBound) {
        _backdropBound = true;
        bindBackdropOnce(() => { if (_resolve) _resolve(false); else if (flowState().mode === 'preview') closeModal(); });
      }
      setSheetOpen(true);
      mountModal({ open: true, mode: 'preview', preview: previewConfig || {}, onCancel: () => finish(false), onConfirm: () => finish(true) });
    });
  }

  function createStepper(titleOrConfig, initialSteps = []) {
    const cfg = (titleOrConfig && typeof titleOrConfig === 'object' && !Array.isArray(titleOrConfig))
      ? titleOrConfig : { title: titleOrConfig, steps: initialSteps };
    const stepsInput = Array.isArray(cfg.steps) ? cfg.steps : initialSteps;
    if (!hasMountTarget()) return { setStep() {}, finish() {}, close() {} };
    let stepper = txFn('createTxFlowStepperState')({ title: cfg.title || t('正在执行交易', 'Executing Transaction'), steps: stepsInput });
    const renderStepper = () => {
      if (!transitionMode(stepper.finished ? 'finish_stepper' : 'start_stepper')) return;
      setSheetOpen(true);
      mountModal({ open: true, mode: 'stepper', stepper: txFn('buildTxFlowStepperView')(stepper), onClose: () => closeModal() });
    };
    renderStepper();
    return {
      setStep(index, status, opts = {}) {
        try {
          stepper = txFn('applyTxFlowStepUpdate')(stepper, index, status, {
            desc: opts.desc, txHash: opts.txHash, chain: opts.chain, explorerUrl: opts.explorerUrl,
            error: opts.error ? toUserFriendlyError(opts.error, '该步骤执行失败，请稍后重试', 'Step failed. Please try again.') : ''
          }, { getExplorerUrl });
        } catch (e) { onWarn((e && e.code) || `setStep:${index}`); return; }
        renderStepper();
      },
      finish(ok, summaryOrOpts = '') { stepper = txFn('applyTxFlowFinish')(stepper, ok, summaryOrOpts); renderStepper(); },
      close() { closeModal(); }
    };
  }

  return {
    isBusy: () => txFn('isTxFlowBusy')(flowState()),
    getChainName: (k) => txFn('resolveTxFlowChainName')(k),
    formatUsd: (v) => txFn('formatTxFlowUsd')(v),
    formatNum: (v, d = 6) => txFn('formatTxFlowNum')(v, d),
    closeModal, buildSwapPlan, openPreviewModal, createStepper
  };
}
