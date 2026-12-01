  // ==================== Transaction Preview & Stepper Flow ====================
  //
  // 弹窗模式状态机（closed / preview / stepper / stepper_finished）、步骤条状态与步骤更新守卫、
  // 链名映射、金额格式化、兑换预览计划全部在 Domain（src/domain/wallet/tx-flow.mjs、tx-flow-plan.mjs）。
  // 本层只留 DOM 挂载（`#sheet-tx-flow` 的 class / 结构）、Promise 结算与 i18n 注入。
  let _txFlowDomain = null;
  function txFlowFn(name) {
    if (_txFlowDomain === null) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.txFlow) || null;
      const stateMod = bridge || safeRequire('./domain/wallet/tx-flow.mjs');
      const planMod = bridge || safeRequire('./domain/wallet/tx-flow-plan.mjs');
      _txFlowDomain = (stateMod || planMod) ? Object.assign({}, stateMod || {}, planMod || {}) : null;
      if (!_txFlowDomain) console.warn('[legacy] tx-flow domain bridge unavailable (NearCAExecution.txFlow / src/domain/wallet/tx-flow*.mjs)');
    }
    const fn = _txFlowDomain ? _txFlowDomain[name] : null;
    if (typeof fn !== 'function') {
      const err = new Error(`Tx-flow domain unavailable: ${name}`);
      err.code = 'TX_FLOW_DOMAIN_UNAVAILABLE';
      throw err;
    }
    return fn;
  }

  let _txFlowResolve = null;
  let _txFlowBackdropBound = false;
  // 延迟建状态：旧单测会在没有 require / 桥接的沙箱里加载本分片，模块顶层绝不触碰 Domain。
  let _txFlowState = null;
  function txFlowState() {
    if (!_txFlowState) _txFlowState = txFlowFn('createTxFlowState')();
    return _txFlowState;
  }

  // 非法模式转换（执行中又开预览、已关闭又被异步结果顶开）由 Domain 拒绝；这里只留痕。
  function transitionTxFlowMode(action) {
    try {
      _txFlowState = txFlowFn('transitionTxFlow')(txFlowState(), action);
      return true;
    } catch (e) {
      console.warn('[legacy] tx-flow transition ignored:', (e && e.code) || action);
      return false;
    }
  }

  function isTxFlowBusy() {
    return txFlowFn('isTxFlowBusy')(txFlowState());
  }

  function getTxFlowChainName(chainKey) {
    return txFlowFn('resolveTxFlowChainName')(chainKey);
  }

  function hasTxFlowMountTarget() {
    if (typeof document === 'undefined') return false;
    const sheet = $('sheet-tx-flow');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return Boolean(sheet && fw && typeof fw.mountTxFlowModal === 'function');
  }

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

  function closeTxFlowModal() {
    transitionTxFlowMode('close');
    if (_txFlowResolve) {
      const pending = _txFlowResolve;
      _txFlowResolve = null;
      try { pending(false); } catch (_) {}
    }
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const sheet = $('sheet-tx-flow');
    setTxFlowSheetOpen(false);
    if (sheet && fw && typeof fw.mountTxFlowModal === 'function') {
      fw.mountTxFlowModal(sheet, { open: false });
    }
  }

  function formatTxFlowUsd(val) {
    return txFlowFn('formatTxFlowUsd')(val);
  }

  function formatTxFlowNum(val, maxDec = 6) {
    return txFlowFn('formatTxFlowNum')(val, maxDec);
  }

  // 兑换预览计划：同链 / SOL DEX / Arc / PRL / 通用跨链分支在 Domain；这里注入 t、短地址、收款地址与 1Click 直换判定。
  function buildSwapTxFlowPlan(input) {
    const st = getState();
    return txFlowFn('buildSwapTxFlowPlan')(Object.assign({}, input, {
      amountOut: st.swap.amountOut,
      slippageBps: input.slippageBps || st.swap.slippageBps
    }), {
      t,
      shortenAddr,
      resolveRecipient: (wallet, chain) => (typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain(wallet, chain) : ''),
      isDirectOneClickQuote: (quoteData) => (typeof isDirectOneClickQuote === 'function' ? isDirectOneClickQuote(quoteData) : false)
    });
  }

  function openTxPreviewModalAsync(previewConfig) {
    if (!hasTxFlowMountTarget()) {
      return Promise.resolve(true);
    }
    if (_txFlowResolve) {
      const prev = _txFlowResolve;
      _txFlowResolve = null;
      prev(false);
    }
    // 执行中的步骤条不允许被新预览顶掉（Domain 拒绝）：按取消处理，绝不劫持正在跑的交易。
    if (!transitionTxFlowMode('open_preview')) return Promise.resolve(false);
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const sheet = $('sheet-tx-flow');
    const backdrop = $('tx-flow-backdrop');

    return new Promise((resolve) => {
      let settled = false;
      const finish = (confirmed) => {
        if (settled) {
          if (!confirmed && txFlowState().mode === 'preview') closeTxFlowModal();
          return;
        }
        settled = true;
        _txFlowResolve = null;
        if (!confirmed) {
          closeTxFlowModal();
        }
        resolve(Boolean(confirmed));
      };
      _txFlowResolve = finish;

      if (backdrop && !_txFlowBackdropBound) {
        _txFlowBackdropBound = true;
        backdrop.addEventListener('click', () => {
          if (_txFlowResolve) _txFlowResolve(false);
          else if (txFlowState().mode === 'preview') closeTxFlowModal();
        });
      }

      setTxFlowSheetOpen(true);
      fw.mountTxFlowModal(sheet, {
        open: true,
        mode: 'preview',
        preview: previewConfig || {},
        onCancel: () => finish(false),
        onConfirm: () => finish(true)
      });
    });
  }

  function createTxStepperController(titleOrConfig, initialSteps = []) {
    const cfg = (titleOrConfig && typeof titleOrConfig === 'object' && !Array.isArray(titleOrConfig))
      ? titleOrConfig
      : { title: titleOrConfig, steps: initialSteps };
    const stepsInput = Array.isArray(cfg.steps) ? cfg.steps : initialSteps;
    if (!hasTxFlowMountTarget()) {
      return {
        setStep() {},
        finish() {},
        close() {}
      };
    }
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const sheet = $('sheet-tx-flow');
    let stepper = txFlowFn('createTxFlowStepperState')({
      title: cfg.title || t('正在执行交易', 'Executing Transaction'),
      steps: stepsInput
    });

    const renderStepper = () => {
      if (!transitionTxFlowMode(stepper.finished ? 'finish_stepper' : 'start_stepper')) return;
      setTxFlowSheetOpen(true);
      fw.mountTxFlowModal(sheet, {
        open: true,
        mode: 'stepper',
        stepper: txFlowFn('buildTxFlowStepperView')(stepper),
        onClose: () => closeTxFlowModal()
      });
    };

    renderStepper();

    return {
      setStep(index, status, opts = {}) {
        try {
          stepper = txFlowFn('applyTxFlowStepUpdate')(stepper, index, status, {
            desc: opts.desc,
            txHash: opts.txHash,
            chain: opts.chain,
            explorerUrl: opts.explorerUrl,
            error: opts.error
              ? (typeof toUserFriendlyError === 'function' ? toUserFriendlyError(opts.error, '该步骤执行失败，请稍后重试', 'Step failed. Please try again.') : String(opts.error))
              : ''
          }, {
            getExplorerUrl: (chainKey, txHash) => (typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl(chainKey, txHash) : '')
          });
        } catch (e) {
          console.warn('[legacy] tx-flow step ignored:', (e && e.code) || `setStep:${index}`);
          return;
        }
        renderStepper();
      },
      finish(ok, summaryOrOpts = '') {
        stepper = txFlowFn('applyTxFlowFinish')(stepper, ok, summaryOrOpts);
        renderStepper();
      },
      close() {
        closeTxFlowModal();
      }
    };
  }
