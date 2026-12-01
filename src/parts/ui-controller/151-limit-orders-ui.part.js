  function renderLimitOrderView() {
    const st = getState();
    if (!st.getActiveWallet()) return;

    // 表单（币种按钮品类/图标、金额、目标价、预计获得、拆档开关）的 DOM 落笔已全部交给 Preact
    // （LimitOrderFormPanel.applyLimitFormPanel）；本函数只刷新 State 派生值并把视图模型推过去。
    st.limit.expiryDays = limitCall('normalizeLimitExpiryDays', st.limit.expiryDays || 7, Number(st.limit.expiryDays) || 7);
    renderLimitOrderCalculations();
  }

  let _limitCtxSeq = 0;
  let _limitOrdSeq = 0;
  let _limitOrderActionInFlight = false;

  // 限价表单固定节点的唯一写入者是 src/app/components/LimitOrderFormPanel.jsx（`applyLimitFormPanel`）。
  // 经典脚本不能 import ESM，按 HomePanel / TokenDetailPanel 的既有约定读全局通道；
  // 「刷新 / 封装」按钮必须同帧反馈（AGENTS §4 移动端必查第 1 条），所以走桥的同步落笔，不等 Preact 微任务。
  function limitFormPanelBridge() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g.__NEARCA_LIMIT_FORM_PANEL__ : null;
    return bridge && typeof bridge.apply === 'function' ? bridge : null;
  }

  // 文案（中英）唯一来源仍是本层，Preact 只负责禁用与落字。
  function setLimitButtonBusy(kind, busy) {
    const bridge = limitFormPanelBridge();
    const apply = bridge && typeof bridge[kind] === 'function' ? bridge[kind] : null;
    if (!apply) return;
    apply(kind === 'setRefreshBusy'
      ? { busy, busyText: t('刷新中...', 'Refreshing...'), idleText: t('刷新', 'Refresh') }
      : { busy, busyText: t('封装中...', 'Wrapping...'), idleText: t('封装', 'Wrap') });
  }

  // 行情上下文：每个链用哪个来源当参考价的策略在 Domain（market-context.mjs），
  // 这里只注入适配器端口、判定请求是否过期，并把结果写回 State。
  async function refreshLimitMarketContextAsync() {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!lo || !contracts || !wallet) return;

    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;
    const reqSeq = ++_limitCtxSeq;
    const activeWalletId = wallet.id;
    const sellContract = sellToken.contractAddress;
    const isStaleCtx = () => {
      const curWallet = st.getActiveWallet();
      const curSell = resolveLimitSelectedTokens().sellToken;
      return reqSeq !== _limitCtxSeq
        || (st.limit.chain || 'near') !== chain
        || !curWallet
        || curWallet.id !== activeWalletId
        || !curSell
        || curSell.contractAddress !== sellContract;
    };

    const result = await limitCall('loadLimitMarketContext', {
      chain,
      wallet,
      sellToken,
      buyToken,
      isStale: isStaleCtx,
      ports: limitChainPorts(chain)
    }, { stale: true, patch: {} });
    // 请求期间用户换了链/钱包/币对 → 整批结果丢弃（不写 State，也不重绘）。
    if (!result || result.stale) return;
    // 只记录实时参考价；目标价必须由用户显式设定（点「现价」偏移胶囊或手输），
    // 不再静默预填 —— 否则关闭面板再打开会把上一次的草稿「复活」成非空目标价（AGENTS §4 双清红线）。
    Object.assign(st.limit, result.patch || {});
    renderLimitOrderCalculations();
  }

  async function refreshLimitOrdersAsync(showFeedback = false) {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!lo || !wallet) return;
    const reqSeq = ++_limitOrdSeq;
    const activeWalletId = wallet.id;
    const chain = st.limit.chain || 'near';
    st.limit.ordersLoading = true;
    st.limit.rateLimited = false;
    if ((!Array.isArray(st.limit.ordersActive) || st.limit.ordersActive.length === 0)
      && (!Array.isArray(st.limit.ordersHistory) || st.limit.ordersHistory.length === 0)) {
      renderLimitOrdersList();
    }
    // 刷新按钮的禁用与 loading 文案由 Preact（LimitOrderFormPanel.setRefreshBusy）同帧落笔。
    if (showFeedback) setLimitButtonBusy('setRefreshBusy', true);
    try {
      const res = await limitCall('loadLimitOrders', {
        chain,
        wallet,
        ports: limitChainPorts(chain)
      }, null);
      if (reqSeq !== _limitOrdSeq || (st.limit.chain || 'near') !== chain || st.getActiveWallet()?.id !== activeWalletId) return;
      if (res) {
        st.limit.ordersActive = res.active || [];
        st.limit.ordersHistory = res.history || [];
        st.limit.rateLimited = Boolean(res.rateLimited);
        if (chain === 'sol') st.limit.solUnavailable = Boolean(res.unavailable);
        if (res.unavailable && showFeedback) {
          showToast(toUserFriendlyError(res.error, '当前链限价单服务暂不可用', 'Limit order service unavailable on this chain'));
        }
      }
      if (reqSeq === _limitOrdSeq && st.getActiveWallet()?.id === activeWalletId) st.limit.ordersLoading = false;
      if (typeof st.emitStateTopic === 'function') st.emitStateTopic('limit');
      renderLimitOrdersList();
      if (showFeedback && !(res && res.unavailable)) {
        const rateLimitMsg = chain === 'bsc'
          ? t('BSC 限价单服务当前请求频繁，请稍后刷新', 'BSC limit order service rate limited; refresh shortly')
          : t('限价单服务请求频繁，请稍后刷新', 'Limit order service rate limited; refresh shortly');
        showToast(st.limit.rateLimited ? rateLimitMsg : t('已刷新挂单列表', 'Orders refreshed'));
      }
    } catch (_) {
      if (reqSeq !== _limitOrdSeq || (st.limit.chain || 'near') !== chain || st.getActiveWallet()?.id !== activeWalletId) return;
      if (showFeedback) showToast(t('获取挂单失败', 'Failed to load orders'));
    } finally {
      if (reqSeq === _limitOrdSeq) {
        const wasLoading = Boolean(st.limit.ordersLoading);
        st.limit.ordersLoading = false;
        if (wasLoading) renderLimitOrdersList();
        // 请求结束必定恢复按钮（并发刷新里只有最后一次序列号负责收尾，杜绝死锁）。
        setLimitButtonBusy('setRefreshBusy', false);
      }
    }
  }

  // 列表 DOM 由 Preact LimitOrdersPanel 独占：这里只推视图模型，不再拼 HTML（杜绝第二份列表）。
  function renderLimitOrdersList() {
    return pushLimitPanelProps();
  }

  // 封装动作的端口：生物识别 → 链上封装 → 刷新余额/行情，编排在 Domain（action-runner.mjs）。
  function limitWrapPorts(wallet, chain) {
    return {
      ...limitChainPorts(chain),
      t,
      verifyAuth: verifySecurityAuthAsync,
      showToast,
      refreshBalances: () => refreshAllBalancesAsync(true),
      refreshMarket: () => refreshLimitMarketContextAsync(),
      renderView: () => renderLimitOrderView()
    };
  }

  async function wrapNativeForLimitUI() {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !contracts) return;
    const chain = st.limit.chain || 'near';
    const { sellToken } = resolveLimitSelectedTokens();
    if (!sellToken) return;
    if (_limitOrderActionInFlight) return;

    const wnearEntry = wallet.nearNep141Balances && wallet.nearNep141Balances['wrap.near'];
    const targetAmt = limitCall('planLimitWrapAmount', {
      chain,
      sellContract: sellToken.contractAddress,
      entered: st.limit.amountIn,
      sellBalance: getLimitTokenBalance(wallet, sellToken),
      wrappedOnly: Number((wnearEntry && typeof wnearEntry === 'object') ? (wnearEntry.formatted ?? 0) : (wnearEntry || 0))
    }, { amount: 0 }).amount;

    _limitOrderActionInFlight = true;
    // 封装按钮的即时反馈同样交给 Preact 落笔（同步禁用 + loading 文案）。
    setLimitButtonBusy('setWrapBusy', true);
    st.limit.submitting = true;
    renderLimitOrderCalculations();
    try {
      await limitCall('runLimitWrapAction', {
        chain,
        wallet,
        sellToken,
        amount: targetAmt,
        ports: limitWrapPorts(wallet, chain)
      }, null);
    } catch (err) {
      st.limit.errorMsg = toUserFriendlyError(err, '封装失败，请稍后重试', 'Wrap failed. Please try again.');
      showToast(st.limit.errorMsg);
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.submitting = false;
      setLimitButtonBusy('setWrapBusy', false);
      renderLimitOrderCalculations();
    }
  }

  // 终态订单不可撤销：先在本地用 Domain 判定，命中就直接提示，零签名、零网络请求。
  function findLimitOrderRecord(orderId) {
    return limitCall('findLimitOrderRecord', {
      active: getState().limit.ordersActive,
      history: getState().limit.ordersHistory,
      orderId
    }, { order: null, isHistory: false });
  }

  function blockClosedLimitOrder(orderId, action) {
    const { order, isHistory } = findLimitOrderRecord(orderId);
    const decision = limitCall('decideLimitOrderAction', { order, isHistory, action }, { allowed: true, code: 'LIMIT_ACTION_ALLOWED' });
    if (decision.allowed) return false;
    showToast(action === 'claim'
      ? t('该挂单已结束，无可领取资产', 'Nothing left to claim for this order')
      : t('该挂单已结束，无法撤销', 'Order already closed; cannot cancel'));
    return true;
  }

  // 劣于市价提示（方向感知）：卖单提示「卖单价低于市价」，反向显示时提示「买单价高于市价」。
  function limitWorsePromptSuffix({ chain, sellToken, buyToken, rate }) {
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const tick = chain === 'near' ? limitTickContext(sellToken, buyToken) : null;
    const prompt = limitCall('describeLimitWorsePrompt', {
      chain,
      rate,
      snappedPoint: getState().limit.snappedPoint,
      inverted,
      tick,
      poolInfo: getState().limit.poolInfo,
      liveMarketRate: getState().limit.liveMarketRate
    }, null);
    return limitText(prompt, '');
  }

  // 下单/授权的端口：交易生命周期在 Domain（action-runner.mjs），这里只补 UI 通道（弹窗/步骤条/刷新）。
  function limitActionPorts(wallet, chain, sellToken, buyToken) {
    const st = getState();
    return {
      ...limitChainPorts(chain),
      t,
      formatNum: typeof formatTxFlowNum === 'function' ? formatTxFlowNum : null,
      formatUsd: typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd : null,
      chainName: typeof getTxFlowChainName === 'function' ? getTxFlowChainName : null,
      expiry: limitExpiry,
      exactBuyRaw: limitExactBuyRaw,
      worsePromptSuffix: (rate) => limitWorsePromptSuffix({ chain, sellToken, buyToken, rate }),
      openPreview: typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null,
      verifyAuth: verifySecurityAuthAsync,
      closePreview: typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null,
      createStepper: typeof createTxStepperController === 'function' ? createTxStepperController : null,
      showToast,
      userFriendlyError: toUserFriendlyError,
      setError: (msg) => { st.limit.errorMsg = msg; },
      setAllowance: (raw) => { st.limit.evmAllowanceRaw = raw; st.limit.evmAllowanceFailed = false; },
      clearDraft: clearLimitDraft,
      renderCalcs: renderLimitOrderCalculations,
      refreshBalances: () => refreshAllBalancesAsync(true),
      refreshMarket: () => refreshLimitMarketContextAsync(),
      refreshOrders: () => refreshLimitOrdersAsync(false)
    };
  }

  async function executeLimitOrderAction() {
    if (_limitOrderActionInFlight) return;
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !contracts) return;

    // 本地前置校验（余额 / 授权 / Gas / 最低额）全部在 Domain，未通过就不发任何网络请求。
    const btnState = evaluateLimitOrderState();
    if (btnState.disabled) {
      showToast(btnState.text);
      return;
    }
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;

    if (btnState.action === 'retry_allowance') {
      st.limit.evmAllowanceFailed = false;
      st.limit.evmAllowanceRaw = null;
      renderLimitOrderCalculations();
      await refreshLimitMarketContextAsync();
      return;
    }

    // 预览弹窗 / 步骤条 / 授权轮询 / 下单参数装配全部在 Domain（action-runner.mjs）。
    _limitOrderActionInFlight = true;
    st.limit.submitting = true;
    st.limit.errorMsg = '';
    renderLimitOrderCalculations();
    try {
      await limitCall('runLimitOrderAction', {
        chain,
        wallet,
        sellToken,
        buyToken,
        amountIn: st.limit.amountIn,
        targetRate: st.limit.targetRate,
        snappedPoint: st.limit.snappedPoint,
        splitTwoTicks: Boolean(st.limit.splitTwoTicks),
        expiryDays: st.limit.expiryDays,
        poolInfo: st.limit.poolInfo,
        sellBalance: getLimitTokenBalance(wallet, sellToken),
        submitState: btnState,
        ports: limitActionPorts(wallet, chain, sellToken, buyToken)
      }, null);
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.submitting = false;
      renderLimitOrderCalculations();
    }
  }

  // 领取/撤单的端口：预览弹窗、生物识别、步骤条与链上调用都在 Domain（action-runner.mjs）。
  function limitOrderActionPorts(wallet, chain) {
    return {
      ...limitChainPorts(chain),
      t,
      shortenAddr,
      chainName: typeof getTxFlowChainName === 'function' ? getTxFlowChainName : null,
      openPreview: typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null,
      verifyAuth: verifySecurityAuthAsync,
      closePreview: typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null,
      createStepper: typeof createTxStepperController === 'function' ? createTxStepperController : null,
      showToast,
      userFriendlyError: toUserFriendlyError,
      refreshBalances: () => refreshAllBalancesAsync(true).catch(() => {}),
      refreshOrders: () => refreshLimitOrdersAsync(false).catch(() => {})
    };
  }

  async function claimLimitOrderUI(orderId, buyToken) {
    if (_limitOrderActionInFlight) return;
    const st = getState();
    const lo = getLimitOrders();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !orderId) return;
    if (blockClosedLimitOrder(orderId, 'claim')) return;
    _limitOrderActionInFlight = true;
    st.limit.claimingOrderId = String(orderId);
    renderLimitOrdersList();
    try {
      await limitCall('runLimitClaimAction', {
        wallet,
        orderId,
        buyToken,
        ports: limitOrderActionPorts(wallet, 'near')
      }, null);
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.claimingOrderId = '';
      renderLimitOrdersList();
    }
  }

  async function cancelLimitOrderUI(chain, orderId, remainAmount, sellToken, buyToken) {
    if (_limitOrderActionInFlight) return;
    const st = getState();
    const lo = getLimitOrders();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !orderId) return;
    if (blockClosedLimitOrder(orderId, 'cancel')) return;
    _limitOrderActionInFlight = true;
    st.limit.cancellingOrderId = String(orderId);
    renderLimitOrdersList();
    try {
      await limitCall('runLimitCancelAction', {
        chain,
        wallet,
        orderId,
        remainAmount,
        sellToken,
        buyToken,
        ports: limitOrderActionPorts(wallet, chain)
      }, null);
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.cancellingOrderId = '';
      renderLimitOrdersList();
    }
  }

