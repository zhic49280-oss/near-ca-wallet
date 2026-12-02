// UI 层 · 限价簇 UI 编排（唯一实现，迁移自 src/app/legacy/modules/limit-orders-ui.mjs）。
//
// 只做 UI 边界编排：行情轮询、封装/下单/领取/撤单的执行编排、终态闸门、Preact 按钮忙态。
// 交易生命周期与数值判定在 src/domain/limit/*；链适配器端口由 core（src/domain/limit/core.mjs）装配。
// DOM/State/t 等宿主能力由 src/app/legacy/surface/limit.mjs 注入；订单列表 DOM 落笔由 Preact
// （LimitOrdersPanel）独占。订单列表刷新并发状态机留在 surface（旧测试锚定）。
/**
 * 创建限价单 UI 编排 API。
 * @param {object} deps 宿主端口：core（createLimitCore 实例）、$ / getState / t / showToast / resetFormFields /
 *   getTokens / getContracts / getLimitOrders / getSwapTokenCatalog / getSymbolPrice / getTokenUnitPrice /
 *   getWalletNativeBalanceForToken / getWalletTokenRawBaseUnits / formatBal / formatTokenPrice / formatUsd /
 *   formatMaxDecimalString / isStablecoinSymbol / ensureEthersLoaded / renderSwapView / showConfirmDialogAsync /
 *   adapterPortPairs / contractPortPairs / pushPanel / peer / shortenAddr / verifySecurityAuthAsync /
 *   refreshAllBalancesAsync / toUserFriendlyError / formatTxFlowNum / formatTxFlowUsd / getTxFlowChainName /
 *   openTxPreviewModalAsync / closeTxFlowModal / createTxStepperController / refreshOrders / renderList
 */
export function createLimitOrdersUi(deps = {}) {
  const _deps = deps && typeof deps === 'object' ? deps : null;
  let _limitCtxSeq = 0;

  function host() {
    if (!_deps) throw new Error('LIMIT_ORDERS_UI_HOST_MISSING');
    return _deps;
  }

  function core() {
    const c = _deps && _deps.core;
    if (!c) throw new Error('LIMIT_ORDERS_CORE_MISSING');
    return c;
  }

  function renderLimitOrderView() {
    const st = host().getState();
    if (!st.getActiveWallet()) return;
    // 表单 DOM 落笔已全部交给 Preact（LimitOrderFormPanel）；这里只刷新 State 派生值并把视图模型推过去。
    st.limit.expiryDays = core().limitCall('normalizeLimitExpiryDays', st.limit.expiryDays || 7, Number(st.limit.expiryDays) || 7);
    core().renderLimitOrderCalculations();
  }

  // 限价表单固定节点的唯一写入者是 src/app/components/LimitOrderFormPanel.jsx（`applyLimitFormPanel`）。
  // 经典脚本不能 import ESM，按既有约定读全局通道；「刷新 / 封装」按钮必须同帧反馈（AGENTS §4 第 1 条）。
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
    const t = host().t;
    apply(kind === 'setRefreshBusy'
      ? { busy, busyText: t('刷新中...', 'Refreshing...'), idleText: t('刷新', 'Refresh') }
      : { busy, busyText: t('封装中...', 'Wrapping...'), idleText: t('封装', 'Wrap') });
  }

  // 订单列表刷新由 surface 薄桥持有并发状态机；模块只透传，供 Domain 端口与全局处理器复用。
  function refreshLimitOrdersAsync(showFeedback = false) {
    const fn = typeof host().refreshOrders === 'function' ? host().refreshOrders : null;
    return fn ? fn(showFeedback) : Promise.resolve();
  }

  function renderLimitOrdersList() {
    const fn = typeof host().renderList === 'function' ? host().renderList : null;
    return fn ? fn() : false;
  }

  // 行情上下文：每个链用哪个来源当参考价的策略在 Domain（market-context.mjs），
  // 这里只注入适配器端口、判定请求是否过期，并把结果写回 State。
  async function refreshLimitMarketContextAsync() {
    const st = host().getState();
    const wallet = st.getActiveWallet();
    if (!host().getLimitOrders() || !host().getContracts() || !wallet) return;

    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = core().resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;
    const reqSeq = ++_limitCtxSeq;
    const activeWalletId = wallet.id;
    const sellContract = sellToken.contractAddress;
    const isStaleCtx = () => {
      const curWallet = st.getActiveWallet();
      const curSell = core().resolveLimitSelectedTokens().sellToken;
      return reqSeq !== _limitCtxSeq
        || (st.limit.chain || 'near') !== chain
        || !curWallet
        || curWallet.id !== activeWalletId
        || !curSell
        || curSell.contractAddress !== sellContract;
    };

    const result = await core().limitCall('loadLimitMarketContext', {
      chain,
      wallet,
      sellToken,
      buyToken,
      isStale: isStaleCtx,
      ports: core().limitChainPorts(chain)
    }, { stale: true, patch: {} });
    // 请求期间用户换了链/钱包/币对 → 整批结果丢弃（不写 State，也不重绘）。
    if (!result || result.stale) return;
    // 只记录实时参考价；目标价必须由用户显式设定，不再静默预填 —— 否则关闭面板再打开会把上一次的
    // 草稿「复活」成非空目标价（AGENTS §4 双清红线）。
    Object.assign(st.limit, result.patch || {});
    core().renderLimitOrderCalculations();
  }

  // 封装动作的端口：生物识别 → 链上封装 → 刷新余额/行情，编排在 Domain（action-runner.mjs）。
  function limitWrapPorts(wallet, chain) {
    return {
      ...core().limitChainPorts(chain),
      t: host().t,
      verifyAuth: host().verifySecurityAuthAsync,
      showToast: host().showToast,
      refreshBalances: () => host().refreshAllBalancesAsync(true),
      refreshMarket: () => refreshLimitMarketContextAsync(),
      renderView: () => renderLimitOrderView()
    };
  }

  async function wrapNativeForLimitUI() {
    const st = host().getState();
    const lo = host().getLimitOrders();
    const contracts = host().getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !contracts) return;
    const chain = st.limit.chain || 'near';
    const { sellToken } = core().resolveLimitSelectedTokens();
    if (!sellToken) return;

    const wnearEntry = wallet.nearNep141Balances && wallet.nearNep141Balances['wrap.near'];
    const targetAmt = core().limitCall('planLimitWrapAmount', {
      chain,
      sellContract: sellToken.contractAddress,
      entered: st.limit.amountIn,
      sellBalance: core().getLimitTokenBalance(wallet, sellToken),
      wrappedOnly: Number((wnearEntry && typeof wnearEntry === 'object') ? (wnearEntry.formatted ?? 0) : (wnearEntry || 0))
    }, { amount: 0 }).amount;

    // 封装按钮的即时反馈交给 Preact 落笔（同步禁用 + loading 文案）。
    setLimitButtonBusy('setWrapBusy', true);
    st.limit.submitting = true;
    core().renderLimitOrderCalculations();
    try {
      await core().limitCall('runLimitWrapAction', {
        chain,
        wallet,
        sellToken,
        amount: targetAmt,
        ports: limitWrapPorts(wallet, chain)
      }, null);
    } catch (err) {
      st.limit.errorMsg = host().toUserFriendlyError(err, '封装失败，请稍后重试', 'Wrap failed. Please try again.');
      host().showToast(st.limit.errorMsg);
    } finally {
      st.limit.submitting = false;
      setLimitButtonBusy('setWrapBusy', false);
      core().renderLimitOrderCalculations();
    }
  }

  // 终态订单不可撤销/领取：本地按 Domain 的「订单记录 + 闸门」一次判定，命中就直接提示，零签名、零网络请求。
  function blockClosedLimitOrder(orderId, action) {
    const st = host().getState();
    const decision = core().limitCall('decideLimitOrderActionById', {
      active: st.limit.ordersActive,
      history: st.limit.ordersHistory,
      orderId,
      action
    }, { allowed: true });
    if (decision.allowed) return false;
    host().showToast(core().limitText(decision.toast, host().t('该挂单已结束，无法撤销', 'Order already closed; cannot cancel')));
    return true;
  }

  // 劣于市价提示（方向感知）：卖单提示「卖单价低于市价」，反向显示时提示「买单价高于市价」。
  function limitWorsePromptSuffix({ chain, sellToken, buyToken, rate }) {
    const st = host().getState();
    const { inverted } = core().resolveLimitPriceOrientation(sellToken, buyToken);
    const tick = chain === 'near' ? core().limitTickContext(sellToken, buyToken) : null;
    const prompt = core().limitCall('describeLimitWorsePrompt', {
      chain,
      rate,
      snappedPoint: st.limit.snappedPoint,
      inverted,
      tick,
      poolInfo: st.limit.poolInfo,
      liveMarketRate: st.limit.liveMarketRate
    }, null);
    return core().limitText(prompt, '');
  }

  // 下单/授权的端口：交易生命周期在 Domain（action-runner.mjs），这里只补 UI 通道（弹窗/步骤条/刷新）。
  function limitActionPorts(wallet, chain, sellToken, buyToken) {
    const st = host().getState();
    return {
      ...core().limitChainPorts(chain),
      t: host().t,
      formatNum: typeof host().formatTxFlowNum === 'function' ? host().formatTxFlowNum : null,
      formatUsd: typeof host().formatTxFlowUsd === 'function' ? host().formatTxFlowUsd : null,
      chainName: typeof host().getTxFlowChainName === 'function' ? host().getTxFlowChainName : null,
      expiry: core().limitExpiry,
      exactBuyRaw: core().limitExactBuyRaw,
      worsePromptSuffix: (rate) => limitWorsePromptSuffix({ chain, sellToken, buyToken, rate }),
      openPreview: typeof host().openTxPreviewModalAsync === 'function' ? host().openTxPreviewModalAsync : null,
      verifyAuth: host().verifySecurityAuthAsync,
      closePreview: typeof host().closeTxFlowModal === 'function' ? host().closeTxFlowModal : null,
      createStepper: typeof host().createTxStepperController === 'function' ? host().createTxStepperController : null,
      showToast: host().showToast,
      userFriendlyError: host().toUserFriendlyError,
      setError: (msg) => { st.limit.errorMsg = msg; },
      setAllowance: (raw) => { st.limit.evmAllowanceRaw = raw; st.limit.evmAllowanceFailed = false; },
      clearDraft: core().clearLimitDraft,
      renderCalcs: core().renderLimitOrderCalculations,
      refreshBalances: () => host().refreshAllBalancesAsync(true),
      refreshMarket: () => refreshLimitMarketContextAsync(),
      refreshOrders: () => refreshLimitOrdersAsync(false)
    };
  }

  async function executeLimitOrderAction() {
    const st = host().getState();
    const wallet = st.getActiveWallet();
    if (!wallet || !host().getLimitOrders() || !host().getContracts()) return;

    // 本地前置校验（余额 / 授权 / Gas / 最低额）全部在 Domain，未通过就不发任何网络请求。
    const btnState = core().evaluateLimitOrderState();
    if (btnState.disabled) {
      host().showToast(btnState.text);
      return;
    }
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = core().resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;

    if (btnState.action === 'retry_allowance') {
      st.limit.evmAllowanceFailed = false;
      st.limit.evmAllowanceRaw = null;
      core().renderLimitOrderCalculations();
      await refreshLimitMarketContextAsync();
      return;
    }

    // 预览弹窗 / 步骤条 / 授权轮询 / 下单参数装配全部在 Domain（action-runner.mjs）。
    st.limit.submitting = true;
    st.limit.errorMsg = '';
    core().renderLimitOrderCalculations();
    try {
      await core().limitCall('runLimitOrderAction', {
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
        sellBalance: core().getLimitTokenBalance(wallet, sellToken),
        submitState: btnState,
        ports: limitActionPorts(wallet, chain, sellToken, buyToken)
      }, null);
    } finally {
      st.limit.submitting = false;
      core().renderLimitOrderCalculations();
    }
  }

  // 领取/撤单的端口：预览弹窗、生物识别、步骤条与链上调用都在 Domain（action-runner.mjs）。
  function limitOrderActionPorts(wallet, chain) {
    return {
      ...core().limitChainPorts(chain),
      t: host().t,
      shortenAddr: host().shortenAddr,
      chainName: typeof host().getTxFlowChainName === 'function' ? host().getTxFlowChainName : null,
      openPreview: typeof host().openTxPreviewModalAsync === 'function' ? host().openTxPreviewModalAsync : null,
      verifyAuth: host().verifySecurityAuthAsync,
      closePreview: typeof host().closeTxFlowModal === 'function' ? host().closeTxFlowModal : null,
      createStepper: typeof host().createTxStepperController === 'function' ? host().createTxStepperController : null,
      showToast: host().showToast,
      userFriendlyError: host().toUserFriendlyError,
      refreshBalances: () => host().refreshAllBalancesAsync(true).catch(() => {}),
      refreshOrders: () => refreshLimitOrdersAsync(false).catch(() => {})
    };
  }

  async function claimLimitOrderUI(orderId, buyToken) {
    const st = host().getState();
    const wallet = st.getActiveWallet();
    if (!wallet || !host().getLimitOrders() || !orderId) return;
    if (blockClosedLimitOrder(orderId, 'claim')) return;
    st.limit.claimingOrderId = String(orderId);
    renderLimitOrdersList();
    try {
      await core().limitCall('runLimitClaimAction', {
        wallet,
        orderId,
        buyToken,
        ports: limitOrderActionPorts(wallet, 'near')
      }, null);
    } finally {
      st.limit.claimingOrderId = '';
      renderLimitOrdersList();
    }
  }

  async function cancelLimitOrderUI(chain, orderId, remainAmount, sellToken, buyToken) {
    const st = host().getState();
    const wallet = st.getActiveWallet();
    if (!wallet || !host().getLimitOrders() || !orderId) return;
    if (blockClosedLimitOrder(orderId, 'cancel')) return;
    st.limit.cancellingOrderId = String(orderId);
    renderLimitOrdersList();
    try {
      await core().limitCall('runLimitCancelAction', {
        chain,
        wallet,
        orderId,
        remainAmount,
        sellToken,
        buyToken,
        ports: limitOrderActionPorts(wallet, chain)
      }, null);
    } finally {
      st.limit.cancellingOrderId = '';
      renderLimitOrdersList();
    }
  }

  return {
    renderLimitOrderView,
    setLimitButtonBusy,
    refreshLimitOrdersAsync,
    renderLimitOrdersList,
    refreshLimitMarketContextAsync,
    wrapNativeForLimitUI,
    blockClosedLimitOrder,
    limitWorsePromptSuffix,
    executeLimitOrderAction,
    claimLimitOrderUI,
    cancelLimitOrderUI
  };
}
