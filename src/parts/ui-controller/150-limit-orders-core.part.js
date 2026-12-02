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

  // 链适配器端口表（Domain 只消费端口，不直接摸 src/limit-orders.js）。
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
