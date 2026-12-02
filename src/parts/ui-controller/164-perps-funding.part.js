  // ==================== Perps 资金 sheet（薄桥） ====================
  // 渲染唯一实现 = src/app/components/PerpFundingPanel.jsx（经 globalThis.__NEARCA_PERP_FUNDING_PANEL__ 落笔）；
  // 报价防抖 / 到账轮询 / 入金提现执行编排在 Domain（funding-view / funding-transfer / funding-exec），
  // 模块化实现在 src/app/legacy/modules/perps-funding.mjs。本分片只保留三件旧层专属的事：
  // UI 入口重入锁、到账轮询会话（网络端口 + 前后台暂停）、同名转发。

  let _perpFundingBusy = false;
  let _perpDepositPoller = null;
  let _perpOneClickVisBoundDoc = null;

  let __perpFundingApi = null;
  function __perpFunding() {
    if (__perpFundingApi) return __perpFundingApi;
    const api = __perpsClusterApi('Funding', './app/legacy/modules/perps-funding.mjs');
    if (!api) throw new Error('[perps] funding module unavailable (src/app/legacy/modules/perps-funding.mjs)');
    __perpFundingApi = api;
    api.bindPerpsFundingHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpFunding);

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

  function stopPerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.stop(); }
  function pausePerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.pause(); }
  function resumePerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.resume(); }

  // 三个资金入口的重入锁在旧层（UI 边界）持有：动作编排本身在 Domain/模块里。
  async function executePerpOneClickDepositUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      const q = await __perpFunding().executePerpOneClickDepositUI();
      if (q && q.ok && q.depositAddress) startPerpOneClickDepositPolling(q.depositAddress);
    } finally {
      _perpFundingBusy = false;
    }
  }

  async function executePerpArbBridgeDepositUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      await __perpFunding().executePerpArbBridgeDepositUI();
    } finally {
      _perpFundingBusy = false;
    }
  }

  async function executePerpWithdrawUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      await __perpFunding().executePerpWithdrawUI();
    } finally {
      _perpFundingBusy = false;
    }
  }

  function evaluatePerpOneClickState(opts = {}) { return __perpFunding().evaluatePerpOneClickState(opts); }
  function evaluatePerpArbDepositState(opts = {}) { return __perpFunding().evaluatePerpArbDepositState(opts); }
  function evaluatePerpWithdrawState(opts = {}) { return __perpFunding().evaluatePerpWithdrawState(opts); }
  function evaluatePerpArbDepositUI() { return __perpFunding().evaluatePerpArbDepositUI(); }
  function evaluatePerpWithdrawUI() { return __perpFunding().evaluatePerpWithdrawUI(); }
  function setPerpOneClickMax() { return __perpFunding().setPerpOneClickMax(); }
  function setPerpArbMax() { return __perpFunding().setPerpArbMax(); }
  function setPerpWithdrawMax() { return __perpFunding().setPerpWithdrawMax(); }
  function jumpFromPerpToSwap() { return __perpFunding().jumpFromPerpToSwap(); }
  function renderPerpFundingSheet() { return __perpFunding().renderPerpFundingSheet(); }
  function openPerpFundingSheet(modeOrTab = 'deposit') { return __perpFunding().openPerpFundingSheet(modeOrTab); }
  function setPerpFundingTab(tab) { return __perpFunding().setPerpFundingTab(tab); }
  function schedulePerpOneClickQuote(isOriginChange = false) { return __perpFunding().schedulePerpOneClickQuote(isOriginChange); }
