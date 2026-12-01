  // ==================== Transaction Preview & Stepper Flow (Thin Adapter) ====================
  // 状态机转换、步骤更新与兑换预览计划已迁至 src/domain/tools/tools-ui-controller.mjs；
  // 本分片仅保留 `#sheet-tx-flow` DOM 属性切换与 Preact 弹窗挂载端口。

  let _txFlowCtrl = null;
  const getTxFlowFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);

  function setTxFlowSheetOpen(isOpen) {
    if (typeof document === 'undefined') return;
    const sheet = $('sheet-tx-flow');
    const backdrop = $('tx-flow-backdrop');
    if (backdrop) {
      backdrop.classList.toggle('hidden', !isOpen);
      backdrop.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
    if (sheet) {
      sheet.classList.toggle('open', isOpen);
      sheet.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
  }

  function getTxFlowCtrl() {
    if (_txFlowCtrl) return _txFlowCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.toolsUi)
      || safeRequire('./domain/tools/tools-ui-controller.mjs')
      || null;
    if (!mod || typeof mod.createTxFlowUiController !== 'function') {
      throw Object.assign(new Error('Tx-flow controller unavailable'), { code: 'TX_FLOW_CONTROLLER_UNAVAILABLE' });
    }
    _txFlowCtrl = mod.createTxFlowUiController({
      getState,
      t,
      shortenAddr,
      resolveRecipient: (wallet, chain) => (typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain(wallet, chain) : ''),
      isDirectOneClickQuote: (q) => (typeof isDirectOneClickQuote === 'function' ? isDirectOneClickQuote(q) : false),
      getExplorerUrl: (chainKey, txHash) => (typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl(chainKey, txHash) : ''),
      toUserFriendlyError: (err, zh, en) => (typeof toUserFriendlyError === 'function' ? toUserFriendlyError(err, zh, en) : String(err)),
      getTxFlowDomain: () => {
        const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.txFlow) || null;
        if (bridge) return bridge;
        const s = safeRequire('./domain/wallet/tx-flow.mjs');
        const p = safeRequire('./domain/wallet/tx-flow-plan.mjs');
        return (s || p) ? Object.assign({}, s || {}, p || {}) : null;
      },
      hasMountTarget: () => Boolean(typeof document !== 'undefined' && $('sheet-tx-flow') && typeof getTxFlowFw()?.mountTxFlowModal === 'function'),
      setSheetOpen: setTxFlowSheetOpen,
      mountModal: (props) => {
        const sheet = $('sheet-tx-flow');
        const fw = getTxFlowFw();
        if (sheet && fw && typeof fw.mountTxFlowModal === 'function') fw.mountTxFlowModal(sheet, props);
      },
      bindBackdropOnce: (onBackdrop) => {
        const backdrop = $('tx-flow-backdrop');
        if (backdrop) backdrop.addEventListener('click', onBackdrop);
      },
      onWarn: (msg) => console.warn('[legacy] tx-flow ignored:', msg)
    });
    return _txFlowCtrl;
  }

  const isTxFlowBusy = () => getTxFlowCtrl().isBusy();
  const getTxFlowChainName = (chainKey) => getTxFlowCtrl().getChainName(chainKey);
  const closeTxFlowModal = () => getTxFlowCtrl().closeModal();
  const formatTxFlowUsd = (val) => getTxFlowCtrl().formatUsd(val);
  const formatTxFlowNum = (val, maxDec = 6) => getTxFlowCtrl().formatNum(val, maxDec);
  const buildSwapTxFlowPlan = (input) => getTxFlowCtrl().buildSwapPlan(input);
  const openTxPreviewModalAsync = (previewConfig) => getTxFlowCtrl().openPreviewModal(previewConfig);
  const createTxStepperController = (titleOrConfig, initialSteps = []) => getTxFlowCtrl().createStepper(titleOrConfig, initialSteps);
