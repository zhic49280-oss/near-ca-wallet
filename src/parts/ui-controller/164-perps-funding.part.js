  // Perps 资金 sheet（充值/提现）旧层薄壳。渲染唯一实现 = src/app/components/PerpFundingPanel.jsx
  // （经 globalThis.__NEARCA_PERP_FUNDING_PANEL__ 落笔）；报价防抖 / 到账轮询 / 入金提现执行编排全在 Domain：
  // funding-view.mjs（判定码 → 文案 + sheet 字段模型）、funding-transfer.mjs（报价 / 轮询 / Max）、
  // funding-exec.mjs（预览+鉴权 → 本地签名发送 → 记账 + 刷新）。本片只留弹窗开关、DOM 取值、视图推送、
  // toast、busy 锁与端口接线。
  let _perpFundingBusy = false;
  let _perpFundingPanelWarned = false;

  const perpFundingL = (zh, en) => ({ zh, en });

  function perpFundingPanelBridge() {
    const bridge = typeof globalThis !== 'undefined' ? globalThis.__NEARCA_PERP_FUNDING_PANEL__ : null;
    if (bridge && typeof bridge.apply === 'function') return bridge;
    if (!_perpFundingPanelWarned) {
      _perpFundingPanelWarned = true;
      if (typeof console !== 'undefined' && console.warn) console.warn('[perp-funding] Preact panel bridge unavailable; skip render');
    }
    return null;
  }

  // 只推视图模型、不写任何 DOM：缺桥时留空态，绝不退回第二份渲染实现。
  function applyPerpFundingView(view) {
    const bridge = perpFundingPanelBridge();
    if (!bridge) return false;
    bridge.apply(view);
    return true;
  }

  /** 可直充资产 + 下拉选中项：`selKey` 由调用方按各自的优先级算好（保持旧行为不变）。 */
  function pickPerpOneClickEntry(st, selKey = '') {
    const hl = getHyperliquid();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    const entries = wallet && hl ? getSendSourceEntriesForWallet(wallet).filter((e) => Number(e.balance || 0) > 0 && hl.isDirectOneClickOriginForHl(e)) : [];
    return { entries, entry: entries.find((e) => e.key === selKey) || entries[0] || null };
  }

  // Domain 缺符号时 fail-closed（禁用 + 通用文案），绝不静默放行充值/提现。
  const PERP_FUNDING_UNAVAILABLE = Object.freeze({
    disabled: true, code: 'unavailable', text: perpFundingL('充值暂不可用', 'Deposit unavailable'),
    error: null, netReceive: null, netText: '--', quoteOutText: '--', quoteOutClassName: 'meta-val'
  });

  // sheet 标题属于弹窗外壳文案（字段模型在 Domain，文案由本层按成对形式给出）。
  const PERP_FUNDING_TITLES = { deposit: perpFundingL('合约充值', 'Deposit Funds'), withdraw: perpFundingL('提现到钱包', 'Withdraw to Wallet') };

  // 三段资金流程的判定码与文案都在 Domain（funding-view）；这里只把成对文案端口注进去。
  function evaluatePerpOneClickState({ entry = null, amount = 0, quote = null, quoteError = '', quoting = false } = {}) {
    return perpDomainFn('describePerpOneClickState')?.({ entry, amount, quote, quoteError, quoting, tr: perpFundingL, formatBal }) || PERP_FUNDING_UNAVAILABLE;
  }

  function evaluatePerpArbDepositState({ amount = 0, arbUsdc = 0, arbEth = 0 } = {}) {
    return perpDomainFn('describePerpArbDepositState')?.({ amount, arbUsdc, arbEth, hl: getHyperliquid(), tr: perpFundingL }) || PERP_FUNDING_UNAVAILABLE;
  }

  function evaluatePerpWithdrawState({ amount = 0, withdrawable = null } = {}) {
    return perpDomainFn('describePerpWithdrawState')?.({ amount, withdrawable, hl: getHyperliquid(), tr: perpFundingL }) || PERP_FUNDING_UNAVAILABLE;
  }

  /** Arbitrum USDC / ETH 余额（口径在 Domain `resolvePerpArbBalances`，本层只取状态与适配器）。 */
  function perpArbBalances(st) {
    return perpDomainFn('resolvePerpArbBalances')?.({ st, wallet: st.getActiveWallet ? st.getActiveWallet() : null, hl: getHyperliquid(), contracts: getContracts() }) || { arbUsdc: 0, arbEth: 0 };
  }

  function evaluatePerpOneClickUI() {
    const st = getState();
    const { entry } = pickPerpOneClickEntry(st, $('perp-oc-origin-select')?.value || st.perp.fundingOriginAssetId || '');
    const res = evaluatePerpOneClickState({ entry, amount: Number($('perp-oc-amount')?.value || 0), quote: st.perp.fundingQuote, quoteError: st.perp.fundingQuoteError, quoting: st.perp.fundingQuoting });
    const { quoteOutText, quoteOutClassName, feeWarnText } = res;
    applyPerpFundingView({ quoteOutText, quoteOutClassName, feeWarnText, errors: { oc: res.error }, buttons: { oc: { text: res.text, disabled: res.disabled } } });
    return res;
  }

  function evaluatePerpArbDepositUI() {
    const st = getState();
    if (!st.getActiveWallet() || !getHyperliquid() || !getContracts()) return null;
    const res = evaluatePerpArbDepositState(Object.assign({ amount: Number($('perp-arb-amount')?.value || 0) }, perpArbBalances(st)));
    applyPerpFundingView({ errors: { arb: res.error }, buttons: { arb: { text: res.text, disabled: res.disabled } } });
    return res;
  }

  function evaluatePerpWithdrawUI() {
    const st = getState();
    const withdrawable = st.perp.account ? Number(st.perp.account.withdrawable || 0) : 0;
    const res = evaluatePerpWithdrawState({ amount: Number($('perp-withdraw-amount')?.value || 0), withdrawable });
    applyPerpFundingView({ wdNetText: res.netText, errors: { wd: res.error }, buttons: { wd: { text: res.text, disabled: res.disabled } } });
    return res;
  }

  // Max 取值：原生判定 / 精确进制 / 实时 Gas 缓存由本层取，Gas 计划与截断在 Domain。
  async function setPerpOneClickMax() {
    const st = getState();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    const amountEl = $('perp-oc-amount');
    const { entry } = pickPerpOneClickEntry(st, $('perp-oc-origin-select')?.value || '');
    if (!wallet || !entry || !amountEl || !(Number(entry.balance) > 0)) return;
    const contracts = getContracts();
    const bc = String(entry.blockchain || '').toLowerCase();
    const isNative = isNativeSendAsset(entry);
    const liveGas = isNative && contracts && typeof contracts.estimateLiveNativeGasAsync === 'function'
      ? await contracts.estimateLiveNativeGasAsync({ wallet, chain: bc, kind: 'transfer' }).catch(() => null)
      : null;
    // 缓存键（钱包:链:动作）与时间戳口径在 Domain，没有实时结果就不写缓存。
    const gasCache = perpDomainFn('buildPerpOneClickGasCache')?.({
      walletKey: wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default',
      chain: bc, liveGas, now: () => Date.now()
    }) || null;
    if (gasCache) st.perp._ocLiveGas = gasCache;
    const plan = perpDomainFn('planPerpOneClickMaxAmount');
    const rawBaseUnits = getWalletTokenRawBaseUnits(wallet, entry.blockchain, entry.contractAddress);
    const out = plan ? plan({ entry, isNative, rawBaseUnits, liveGas, defaultBuffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {}, contracts }) : { text: '' };
    amountEl.value = out.text || '0';
    schedulePerpOneClickQuote();
  }

  function setPerpArbMax() {
    const st = getState();
    if (!st.getActiveWallet() || !getHyperliquid() || !$('perp-arb-amount')) return;
    const floorOf = perpDomainFn('floorPerpMaxAmount') || (() => ({ text: '' }));
    $('perp-arb-amount').value = floorOf(perpArbBalances(st).arbUsdc).text;
    evaluatePerpArbDepositUI();
  }

  function setPerpWithdrawMax() {
    const st = getState();
    const avail = st.perp.account ? Number(st.perp.account.withdrawable || 0) : 0;
    const floorOf = perpDomainFn('floorPerpMaxAmount') || (() => ({ text: '' }));
    if ($('perp-withdraw-amount')) $('perp-withdraw-amount').value = floorOf(avail).text;
    evaluatePerpWithdrawUI();
  }

  function jumpFromPerpToSwap() {
    closeAllSheets();
    setSwapPanelMode('market');
    switchTab('swap');
  }

  function renderPerpFundingSheet() {
    const st = getState();
    const hl = getHyperliquid();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !hl || !contracts) return;

    const { entries, entry } = pickPerpOneClickEntry(st, st.perp.fundingOriginAssetId || $('perp-oc-origin-select')?.value || '');
    const mode = st.perp.fundingMode === 'withdraw' ? 'withdraw' : 'deposit';
    const tab = st.perp.fundingTab === 'arbitrum' ? 'arbitrum' : 'oneclick';
    // 7 个 hidden 与 tab 全部来自 Domain（resolvePerpFundingSheetView），字段模型由 Domain 组装后原样透传。
    const hiddenOf = perpDomainFn('resolvePerpFundingSheetView');
    const hidden = hiddenOf
      ? hiddenOf({ mode, tab, entriesCount: entries.length, spotUsd: st.perp.account ? Number(st.perp.account.spotUsdc || 0) : 0 }).hidden
      : null;
    const build = perpDomainFn('buildPerpFundingSheetView');
    const sheet = {
      mode, tab, hidden, entries, entry, account: st.perp.account, shortenAddr, formatBal,
      hlAddr: contracts.resolveWalletEvmSender(wallet),
      arbUsdcRaw: st.getWalletErc20Balance ? st.getWalletErc20Balance(wallet, 'arb', hl.HL_ARB_USDC_ADDRESS) : null
    };
    applyPerpFundingView(Object.assign({ title: PERP_FUNDING_TITLES[mode] }, build ? build(sheet) : { tab, hidden }));
    if (entry) st.perp.fundingOriginAssetId = entry.key;

    // 资产下拉的选项由 Preact（PerpFundingInfoPanel）按下发数据渲染，旧分片不再缓存/拼 HTML。
    const sel = $('perp-oc-origin-select');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (sel && fw && typeof fw.mountPerpFundingInfoPanel === 'function') {
      fw.mountPerpFundingInfoPanel(sel, { entries, formatBal, selectedValue: entry ? entry.key : '' });
    }

    evaluatePerpOneClickUI();
    evaluatePerpArbDepositUI();
    evaluatePerpWithdrawUI();
  }

  /** 打开 / 切 tab 前统一清空报价与在途请求（报价请求序号由 Domain 调度器维护）。 */
  function resetPerpFundingQuoteState(st) {
    perpQuoteScheduler()?.cancel();
    Object.assign(st.perp, perpDomainFn('buildPerpFundingQuoteResetPatch')?.() || { fundingQuote: null, fundingQuoteError: '', fundingQuoting: false });
  }

  function openPerpFundingSheet(modeOrTab = 'deposit') {
    const st = getState();
    resetPerpFundingQuoteState(st);
    const targetOf = perpDomainFn('resolvePerpFundingOpenTarget');
    const target = targetOf ? targetOf(modeOrTab) : { mode: modeOrTab === 'withdraw' || modeOrTab === 'transfer' ? 'withdraw' : 'deposit', tab: modeOrTab === 'arbitrum' ? 'arbitrum' : 'oneclick' };
    st.perp.fundingMode = target.mode;
    if (target.tab) st.perp.fundingTab = target.tab;
    resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']);
    renderPerpFundingSheet();
    openSheet('sheet-perp-funding');
  }

  function setPerpFundingTab(tab) {
    const st = getState();
    resetPerpFundingQuoteState(st);
    st.perp.fundingTab = tab === 'arbitrum' ? 'arbitrum' : 'oneclick';
    resetFormFields(['perp-oc-amount', 'perp-arb-amount']);
    renderPerpFundingSheet();
  }

  let _perpDepositPoller = null;
  let _perpQuoteScheduler = null;
  let _perpOneClickVisBoundDoc = null;

  function isPerpOneClickPollBackgrounded() {
    return Boolean((typeof document !== 'undefined' && document.hidden) || (typeof isAppInBackground === 'function' && isAppInBackground()));
  }

  function isPerpPollPaused() {
    return isPerpOneClickPollBackgrounded() || (typeof isAppLocked === 'function' && isAppLocked());
  }

  // 到账轮询状态机在 Domain；这里注入网络端口、暂停判定、state 回写、toast 与刷新。
  function perpDepositPoller() {
    if (_perpDepositPoller) return _perpDepositPoller;
    const create = perpDomainFn('createPerpDepositPoller');
    if (!create) return null;
    _perpDepositPoller = create({
      fetchStatus: (addr) => {
        const intents = getIntents();
        return intents && typeof intents.fetchSwapOrderStatus === 'function' ? intents.fetchSwapOrderStatus(addr) : null;
      },
      classify: (status) => perpDomainFn('classifyPerpDepositStatus')?.(status) || { kind: 'unknown', terminal: false, notify: false, refreshBalances: false },
      isPaused: () => isPerpPollPaused(),
      getWalletKey: () => {
        const st = getState();
        const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
        return wallet ? wallet.id : st.activeWalletId;
      },
      onState: (status, depositAddress) => { getState().perp.oneClickDepositStatus = { depositAddress, status, updatedAt: Date.now() }; },
      toast: showToast,
      refreshPerp: () => refreshPerpDataAsync(false),
      refreshBalances: () => refreshAllBalancesAsync(false),
      tr: t
    });
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && _perpOneClickVisBoundDoc !== document) {
      _perpOneClickVisBoundDoc = document;
      document.addEventListener('visibilitychange', () => {
        if (isPerpOneClickPollBackgrounded()) pausePerpOneClickDepositPolling();
        else resumePerpOneClickDepositPolling();
      });
    }
    return _perpDepositPoller;
  }

  function startPerpOneClickDepositPolling(depositAddress, opts = {}) {
    const poller = perpDepositPoller();
    if (!poller) return;
    const st = getState();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    poller.start(depositAddress, Object.assign({ walletKey: wallet ? wallet.id : st.activeWalletId }, opts));
  }

  function stopPerpOneClickDepositPolling() { perpDepositPoller()?.stop(); }
  function pausePerpOneClickDepositPolling() { perpDepositPoller()?.pause(); }
  function resumePerpOneClickDepositPolling() { perpDepositPoller()?.resume(); }

  // 报价防抖 / 过期响应丢弃在 Domain（createPerpQuoteScheduler）；这里只注入报价端口与结果落 state。
  function perpQuoteScheduler() {
    if (_perpQuoteScheduler) return _perpQuoteScheduler;
    const create = perpDomainFn('createPerpQuoteScheduler');
    if (!create) return null;
    _perpQuoteScheduler = create({
      quote: ({ entry, amount }) => {
        const run = perpDomainFn('runPerpOneClickQuote');
        const hl = getHyperliquid();
        return run
          ? run({ quoteDeposit: hl && hl.quoteOneClickDepositToHlSpot, wallet: getState().getActiveWallet(), entry, amount, tr: t, formatError: formatPerpError })
          : { status: 'skipped' };
      },
      onResult: (res) => {
        // quoted 才覆盖报价、failed 清空并记错误，落 state 的规则在 Domain。
        Object.assign(getState().perp, perpDomainFn('buildPerpQuoteResultPatch')?.(res) || { fundingQuoting: false });
        evaluatePerpOneClickUI();
      }
    });
    return _perpQuoteScheduler;
  }

  function schedulePerpOneClickQuote(isOriginChange = false) {
    const st = getState();
    const sel = $('perp-oc-origin-select');
    if (sel && sel.value && st.perp.fundingOriginAssetId !== sel.value) st.perp.fundingOriginAssetId = sel.value;
    if (isOriginChange === true) resetFormFields(['perp-oc-amount']);
    Object.assign(st.perp, perpDomainFn('buildPerpFundingQuoteResetPatch')?.() || { fundingQuote: null, fundingQuoteError: '' });
    const scheduler = perpQuoteScheduler();
    if (!scheduler) return;
    // 本地闸门（无资产 / 空数量 / 超余额）在 Domain：不通过就取消请求，零网络调用。
    const req = perpDomainFn('resolvePerpOneClickQuoteRequest')?.({
      entries: pickPerpOneClickEntry(st, (sel && sel.value) || st.perp.fundingOriginAssetId || '').entries,
      amount: $('perp-oc-amount')?.value
    }) || { status: 'skip' };
    if (req.status !== 'ready') {
      scheduler.cancel();
      st.perp.fundingQuoting = false;
      renderPerpFundingSheet();
      return;
    }
    st.perp.fundingQuoting = true;
    renderPerpFundingSheet();
    scheduler.schedule({ entry: req.entry, amount: req.amount });
  }

  // 预览 → 生物识别/系统锁屏 → 步骤条（三个资金流程共用；busy 锁在调用前已置位）。
  async function beginPerpFundingFlow(wallet, preview, authLabel, stepperTitle, steps) {
    if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(preview))) return { ok: false, stepper: null };
    if (!(await verifySecurityAuthAsync(wallet, authLabel))) {
      if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
      return { ok: false, stepper: null };
    }
    const stepper = typeof createTxStepperController === 'function' ? createTxStepperController(stepperTitle, steps) : null;
    if (stepper) stepper.setStep(0, 'active');
    return { ok: true, stepper };
  }

  /** 执行编排的端口集合：链适配器 / 记账 / 刷新 / 文案 / 预览鉴权全部注入 Domain。 */
  function perpFundingFlowCtx(extra = {}) {
    const st = getState();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    return Object.assign({
      state: st,
      hl: getHyperliquid(),
      chains: getContracts(),
      intents: getIntents(),
      wallet,
      tr: t,
      formatError: formatPerpError,
      formatBal,
      toast: showToast,
      shortenAddr,
      isNativeAsset: isNativeSendAsset,
      chainName: (bc) => (typeof getTxFlowChainName === 'function' ? getTxFlowChainName(bc) : String(bc || '').toUpperCase()),
      formatTxNum: (v, d) => (typeof formatTxFlowNum === 'function' ? formatTxFlowNum(v, d) : v),
      beginFlow: (preview, authLabel, stepperTitle, steps) => beginPerpFundingFlow(wallet, preview, authLabel, stepperTitle, steps),
      ensureEthersLoaded,
      optimisticSpend: typeof applyOptimisticChainSpend === 'function' ? applyOptimisticChainSpend : null,
      recordActivity: typeof recordWalletActivity === 'function' ? recordWalletActivity : null,
      resetForm: () => resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']),
      closeSheets: () => closeAllSheets(),
      refreshBalances: () => refreshAllBalancesAsync(false),
      refresh: () => refreshPerpDataAsync(false)
    }, extra);
  }

  async function executePerpOneClickDepositUI() {
    if (_perpFundingBusy) return;
    const st = getState();
    if (!getHyperliquid() || !getContracts() || !st.getActiveWallet()) return;
    _perpFundingBusy = true;
    applyPerpFundingView({ buttons: { oc: { text: perpFundingL('充值提交中...', 'Depositing...'), disabled: true } } });
    try {
      const run = perpDomainFn('runPerpOneClickDepositFlow');
      if (!run) return;
      const { entry } = pickPerpOneClickEntry(st, $('perp-oc-origin-select')?.value || st.perp.fundingOriginAssetId || '');
      const q = await run(perpFundingFlowCtx({ entry, amountInput: $('perp-oc-amount')?.value }));
      if (q && q.ok && q.depositAddress) startPerpOneClickDepositPolling(q.depositAddress);
    } finally {
      _perpFundingBusy = false;
      evaluatePerpOneClickUI();
    }
  }

  async function executePerpArbBridgeDepositUI() {
    if (_perpFundingBusy) return;
    const st = getState();
    if (!getHyperliquid() || !st.getActiveWallet()) return;
    _perpFundingBusy = true;
    applyPerpFundingView({ buttons: { arb: { text: perpFundingL('提交充值中...', 'Depositing...'), disabled: true } } });
    try {
      const run = perpDomainFn('runPerpArbBridgeDepositFlow');
      if (!run) return;
      await run(perpFundingFlowCtx({ amountInput: $('perp-arb-amount')?.value, readBalances: () => perpArbBalances(st) }));
    } finally {
      _perpFundingBusy = false;
      evaluatePerpArbDepositUI();
    }
  }

  async function executePerpWithdrawUI() {
    if (_perpFundingBusy) return;
    const st = getState();
    if (!getHyperliquid() || !st.getActiveWallet()) return;
    _perpFundingBusy = true;
    applyPerpFundingView({ buttons: { wd: { text: perpFundingL('提现提交中...', 'Withdrawing...'), disabled: true } } });
    try {
      const run = perpDomainFn('runPerpWithdrawFlow');
      if (run) await run(perpFundingFlowCtx({ amountInput: $('perp-withdraw-amount')?.value }));
    } finally {
      _perpFundingBusy = false;
      evaluatePerpWithdrawUI();
    }
  }
