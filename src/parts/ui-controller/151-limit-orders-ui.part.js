  // ==================== Multi-Chain Limit Orders UI（薄桥） ====================
  // 编排唯一实现 src/app/legacy/modules/limit-orders-ui.mjs；本分片只做宿主注入、同名转发与 UI 边界的
  // 重入锁 / 挂单列表刷新并发状态机。挂单列表 DOM 仍由 Preact（LimitOrdersPanel）独占。
  let _limitOrdSeq = 0;
  let _limitOrderActionInFlight = false;

  let __limitUiApi = null;
  function __limitUi() {
    if (__limitUiApi) return __limitUiApi;
    const api = __limitClusterApi('Ui', __LIMIT_PATHS.Ui);
    if (!api) throw new Error('[limit] ui module unavailable (src/app/legacy/modules/limit-orders-ui.mjs)');
    __limitUiApi = api;
    api.bindLimitOrdersUiHost({
      ...__limitHostCore(),
      refreshOrders: (show) => refreshLimitOrdersAsync(show),
      renderList: () => renderLimitOrdersList()
    });
    return api;
  }
  __limitTryBind(__limitUi);

  function renderLimitOrderView() { return __limitUi().renderLimitOrderView(); }
  function refreshLimitMarketContextAsync() { return __limitUi().refreshLimitMarketContextAsync(); }

  // 挂单列表刷新是 UI 边界的并发/按钮状态机：请求序号只让最后一次收尾，杜绝刷新按钮死锁。
  async function refreshLimitOrdersAsync(showFeedback = false) {
    const st = getState();
    const lo = getLimitOrders();
    const wallet = st.getActiveWallet();
    if (!lo || !wallet) return;
    const core = __limitCore();
    const reqSeq = ++_limitOrdSeq;
    const activeWalletId = wallet.id;
    const chain = st.limit.chain || 'near';
    st.limit.ordersLoading = true;
    st.limit.rateLimited = false;
    if ((!Array.isArray(st.limit.ordersActive) || st.limit.ordersActive.length === 0)
      && (!Array.isArray(st.limit.ordersHistory) || st.limit.ordersHistory.length === 0)) {
      renderLimitOrdersList();
    }
    if (showFeedback) __limitUi().setLimitButtonBusy('setRefreshBusy', true);
    try {
      const res = await core.limitCall('loadLimitOrders', { chain, wallet, ports: core.limitChainPorts(chain) }, null);
      if (reqSeq !== _limitOrdSeq || (st.limit.chain || 'near') !== chain || st.getActiveWallet()?.id !== activeWalletId) return;
      if (res) {
        Object.assign(st.limit, core.limitCall('buildLimitOrdersLoadPatch', { chain, res }, null) || {});
        if (res.unavailable && showFeedback) {
          showToast(toUserFriendlyError(res.error, '当前链限价单服务暂不可用', 'Limit order service unavailable on this chain'));
        }
      }
      if (reqSeq === _limitOrdSeq && st.getActiveWallet()?.id === activeWalletId) st.limit.ordersLoading = false;
      if (typeof st.emitStateTopic === 'function') st.emitStateTopic('limit');
      renderLimitOrdersList();
      if (showFeedback) {
        const toastPair = core.limitCall('describeLimitOrdersRefreshToast', { chain, rateLimited: Boolean(st.limit.rateLimited), unavailable: Boolean(res && res.unavailable) }, null);
        if (toastPair) showToast(core.limitText(toastPair));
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
        __limitUi().setLimitButtonBusy('setRefreshBusy', false);
      }
    }
  }

  // 列表 DOM 由 Preact LimitOrdersPanel 独占：这里只推视图模型，不再拼 HTML（杜绝第二份列表）。
  function renderLimitOrdersList() { return pushLimitPanelProps(); }

  async function wrapNativeForLimitUI() {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().wrapNativeForLimitUI(); }
    finally { _limitOrderActionInFlight = false; }
  }

  async function executeLimitOrderAction() {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().executeLimitOrderAction(); }
    finally { _limitOrderActionInFlight = false; }
  }

  async function claimLimitOrderUI(orderId, buyToken) {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().claimLimitOrderUI(orderId, buyToken); }
    finally { _limitOrderActionInFlight = false; }
  }

  async function cancelLimitOrderUI(chain, orderId, remainAmount, sellToken, buyToken) {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().cancelLimitOrderUI(chain, orderId, remainAmount, sellToken, buyToken); }
    finally { _limitOrderActionInFlight = false; }
  }
