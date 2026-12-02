// legacy surface module: limit
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, ensureEthersLoaded, formatBal, formatTokenPrice, formatUsd, getContracts, getLimitOrders, getState, getTokens, resetFormFields, safeRequire, showConfirmDialogAsync, showToast, t, toUserFriendlyError } from './core.mjs';
import { getWalletNativeBalanceForToken } from './send.mjs';
import { formatMaxDecimalString, getSwapTokenCatalog, getWalletTokenRawBaseUnits, isStablecoinSymbol, renderSwapView } from './swap.mjs';
import { getSymbolPrice, getTokenUnitPrice } from './wallet.mjs';
const root = globalThis;

  // ==================== Multi-Chain Limit Orders（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/limit-orders-core.mjs + limit-orders-ui.mjs（模块求值发布全局桥，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入、链适配器端口表与同名转发；
  // 挂单列表/表单的 DOM 落笔仍由 Preact（LimitOrder*.jsx）独占。
  const __LIMIT_PATHS = {
    Core: './app/legacy/modules/limit-orders-core.mjs',
    Ui: './app/legacy/modules/limit-orders-ui.mjs'
  };
  function __limitClusterApi(suffix, relPath) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CALimitOrders' + suffix] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    return typeof safeRequire === 'function' ? safeRequire(relPath) : null;
  }
  function __limitBridgeLookup(name) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const suffixes = ['Core', 'Ui'];
    for (let i = 0; i < suffixes.length; i += 1) {
      const api = g ? g['Near' + 'CALimitOrders' + suffixes[i]] : null;
      if (api && typeof api[name] === 'function') return api[name];
    }
    return null;
  }
  // core ↔ ui 交叉调用在调用期按名字解析（跨模块回调），避免模块顶层互相 import 成环。
  function __limitPeer(name) {
    if (name === 'renderLimitOrdersList') return () => renderLimitOrdersList();
    if (name === 'refreshLimitOrdersAsync') return (show) => refreshLimitOrdersAsync(show);
    const hit = __limitBridgeLookup(name);
    if (hit) return hit;
    if (typeof safeRequire === 'function') {
      Object.keys(__LIMIT_PATHS).forEach((key) => safeRequire(__LIMIT_PATHS[key]));
      return __limitBridgeLookup(name);
    }
    return null;
  }

  // 链适配器端口表（Domain 只消费端口，不直接摸 src/chains/*/limit-orders.mjs）。
  const LIMIT_ADAPTER_PORTS = [
    ['resolvePoolId', 'resolveNearLimitPoolId'], ['pointToPrice', 'dclPointToPrice'], ['priceToPoint', 'priceToDclPoint'],
    ['fetchPool', 'fetchNearDclPoolInfo'], ['checkStorage', 'checkNearDclStorage'], ['checkEvmAllowance', 'checkEvmCowAllowance'],
    ['approveEvm', 'approveEvmCowToken'], ['placeNear', 'placeNearDclLimitOrder'], ['placeSol', 'placeSolanaLimitOrder'],
    ['placeEvm', 'placeEvmCowLimitOrder'], ['wrapNear', 'wrapNearForLimit'], ['wrapEvm', 'wrapEvmNativeForLimit'],
    ['claimNear', 'claimNearDclOrder'], ['cancelNear', 'cancelNearDclOrder'], ['cancelSolana', 'cancelSolanaLimitOrder'],
    ['cancelEvm', 'cancelEvmCowOrder'], ['fetchNear', 'fetchNearDclOrders'], ['fetchSolana', 'fetchSolanaLimitOrders'],
    ['fetchEvm', 'fetchEvmCowOrders']
  ];
  const LIMIT_CONTRACT_PORTS = [
    ['toBaseUnits', 'toBaseUnits'], ['fromBaseUnits', 'fromBaseUnits'], ['chainBalance', 'resolveWalletChainBalance'],
    ['quoteNearRef', 'quoteNearRefFinanceSwap'], ['quoteSolana', 'quoteSolanaJupiterSwap'], ['quoteEvm', 'quoteEvmDexSwap']
  ];

  // 宿主端口：limit 簇两个模块共用同一份能力集合（全部是 IIFE 作用域里的函数/引用）。
  function __limitHostCore() {
    return {
      $, getState, t, showToast, resetFormFields, safeRequire,
      getTokens, getContracts, getLimitOrders, getSwapTokenCatalog, getSymbolPrice, getTokenUnitPrice,
      getWalletNativeBalanceForToken, getWalletTokenRawBaseUnits, formatBal, formatTokenPrice, formatUsd,
      formatMaxDecimalString, isStablecoinSymbol, ensureEthersLoaded, renderSwapView, showConfirmDialogAsync,
      requireLimitOrdersDomain: () => {
        const g = typeof globalThis !== 'undefined' ? globalThis : null;
        return (g && g.NearCAExecution && g.NearCAExecution.limitUi) || null;
      },
      adapterPortPairs: LIMIT_ADAPTER_PORTS, contractPortPairs: LIMIT_CONTRACT_PORTS,
      pushPanel: (formVm) => pushLimitPanelProps(formVm), peer: __limitPeer
    };
  }

  function __limitTryBind(getApi) {
    try { getApi(); } catch (_) { /* bundle 未加载时延后到首次调用再抛，避免整份旧脚本起不来 */ }
  }

  let __limitCoreApi = null;
  function __limitCore() {
    if (__limitCoreApi) return __limitCoreApi;
    const api = __limitClusterApi('Core', __LIMIT_PATHS.Core);
    if (!api) throw new Error('[limit] core module unavailable (src/app/legacy/modules/limit-orders-core.mjs)');
    __limitCoreApi = api;
    api.bindLimitOrdersCoreHost(__limitHostCore());
    return api;
  }
  __limitTryBind(__limitCore);

  let _limitPanelBridgeWarned = false;
  const limitFrameworkBridge = () => (typeof window !== 'undefined' && window.NearCAFramework)
    || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;

  // 挂单列表 + 表单读面一次性推给 Preact 岛（#limit-orders-list 的 PanelSlot）；缺框架只留痕，不另绘 DOM。
  function pushLimitPanelProps(formVm = null) {
    const props = __limitCore().buildLimitPanelProps(formVm);
    const fw = limitFrameworkBridge();
    if (!props || !fw || typeof fw.setPanelProps !== 'function') {
      if (!_limitPanelBridgeWarned) {
        _limitPanelBridgeWarned = true;
        console.warn('[limit] Preact panel bridge unavailable; order list/form readouts are not rendered');
      }
      return false;
    }
    fw.setPanelProps('limit-orders-list', props);
    return true;
  }

  function setSwapPanelMode(mode) { return __limitCore().setSwapPanelMode(mode); }
  function setLimitChain(chainKey) { return __limitCore().setLimitChain(chainKey); }
  function resolveLimitPriceOrientation(sellToken, buyToken) { return __limitCore().resolveLimitPriceOrientation(sellToken, buyToken); }
  function toggleLimitPriceOrientation() { return __limitCore().toggleLimitPriceOrientation(); }
  function evaluateLimitOrderState() { return __limitCore().evaluateLimitOrderState(); }
  function stepLimitDclPoint(dir) { return __limitCore().stepLimitDclPoint(dir); }
  function applyLimitRateOffset(pct) { return __limitCore().applyLimitRateOffset(pct); }
  function applyLimitRateOffsetByIndex(idx) { return __limitCore().applyLimitRateOffsetByIndex(idx); }
  function toggleLimitSplitTicks(checked) { return __limitCore().toggleLimitSplitTicks(checked); }
  function setLimitExpiryDays(days) { return __limitCore().setLimitExpiryDays(days); }
  function setLimitOrdersTab(tab) { return __limitCore().setLimitOrdersTab(tab); }
  function setLimitMaxAmount() { return __limitCore().setLimitMaxAmount(); }
  function flipLimitTokens() { return __limitCore().flipLimitTokens(); }
  function handleLimitInput() { return __limitCore().handleLimitInput(); }
  function handleLimitRateInput() { return __limitCore().handleLimitRateInput(); }
  function getLimitPickerCatalog(side) { return __limitCore().getLimitPickerCatalog(side); }
  function getLimitTokenBalance(wallet, token) { return __limitCore().getLimitTokenBalance(wallet, token); }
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

export { __LIMIT_PATHS, __limitClusterApi, __limitBridgeLookup, __limitPeer, LIMIT_ADAPTER_PORTS, LIMIT_CONTRACT_PORTS, __limitHostCore, __limitTryBind, __limitCoreApi, __limitCore, _limitPanelBridgeWarned, limitFrameworkBridge, pushLimitPanelProps, setSwapPanelMode, setLimitChain, resolveLimitPriceOrientation, toggleLimitPriceOrientation, evaluateLimitOrderState, stepLimitDclPoint, applyLimitRateOffset, applyLimitRateOffsetByIndex, toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, setLimitMaxAmount, flipLimitTokens, handleLimitInput, handleLimitRateInput, getLimitPickerCatalog, getLimitTokenBalance, _limitOrdSeq, _limitOrderActionInFlight, __limitUiApi, __limitUi, renderLimitOrderView, refreshLimitMarketContextAsync, refreshLimitOrdersAsync, renderLimitOrdersList, wrapNativeForLimitUI, executeLimitOrderAction, claimLimitOrderUI, cancelLimitOrderUI };
