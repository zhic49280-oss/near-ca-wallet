  // ==================== Swap Orders / History（薄桥，与 131 同簇共享一份解析器） ====================
  // 唯一实现：src/app/legacy/modules/swap-orders.mjs（视图模型 src/domain/swap/order-view.mjs）。
  // 本片只做宿主注入与同名转发；二维码画布仍由 000-core 的 renderQrInto 注入给 Preact 面板。
  if (typeof globalThis !== 'undefined') globalThis.__NEARCA_SWAP_QR__ = (containerId, text, size) => renderQrInto(containerId, text, size);
  let __swapOrdersBound = false;
  function __swapOrders() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapOrders']) || (safeRequire('./app/legacy/modules/swap-orders.mjs') || {}).SWAP_ORDERS_API;
    if (!api) throw new Error('[swap] orders module unavailable (src/app/legacy/modules/swap-orders.mjs)');
    if (!__swapOrdersBound) {
      __swapOrdersBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapOrdersHost({
        $, getState, getContracts, getIntents, t, safeRequire, showToast, shortenAddr, copyText,
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null),
        refreshAllBalancesAsync: fn(typeof refreshAllBalancesAsync === 'function' ? refreshAllBalancesAsync : null),
        isAppInBackground: fn(typeof isAppInBackground === 'function' ? isAppInBackground : null),
        ensureEthersLoaded: fn(typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null),
        getSwapStateApi: () => __swapState(),
        getSwapCatalogApi: () => __swapCatalog()
      });
    }
    return api;
  }

  function getSwapOrderStatusLabel(rawStatus) { return __swapOrders().getSwapOrderStatusLabel(rawStatus); }
  function getSwapHistoryItems(wallet) { return __swapOrders().getSwapHistoryItems(wallet); }
  function renderSwapHistoryCard() { return __swapOrders().renderSwapHistoryCard(); }
  function renderSwapOrderCard() { return __swapOrders().renderSwapOrderCard(); }
  function copySwapOrderDeposit() { return __swapOrders().copySwapOrderDeposit(); }
  function hasPendingSwapFollowUp(order) { return __swapOrders().hasPendingSwapFollowUp(order); }
  function resumeActiveSwapFollowUp() { return __swapOrders().resumeActiveSwapFollowUp(); }
  function refreshActiveSwapOrderStatus(manual = false) { return __swapOrders().refreshActiveSwapOrderStatus(manual); }
  function submitSwapOrderTxHash() { return __swapOrders().submitSwapOrderTxHash(); }
  function stopOrderStatusPolling() { return __swapOrders().stopOrderStatusPolling(); }
  function startOrderStatusPolling(immediate = true) { return __swapOrders().startOrderStatusPolling(immediate); }
  function clearActiveSwapOrder(force = false) { return __swapOrders().clearActiveSwapOrder(force); }
