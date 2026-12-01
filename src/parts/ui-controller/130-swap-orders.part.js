  function getSwapOrderStatusLabel(rawStatus) { return getSwapExecutionBridge().getSwapOrderStatusLabel(rawStatus, t); }
  let _swapOrderViewDomainCache;
  function getSwapOrderViewDomain() {
    if (_swapOrderViewDomainCache) return _swapOrderViewDomainCache;
    const exec = typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.swap;
    if (exec && typeof exec.buildSwapActiveOrderView === 'function') return (_swapOrderViewDomainCache = exec);
    const fw = getNearCAFramework();
    if (fw && typeof fw.buildSwapActiveOrderView === 'function') return (_swapOrderViewDomainCache = fw);
    const mod = safeRequire('./domain/swap/order-view.mjs');
    return (_swapOrderViewDomainCache = mod && typeof mod.buildSwapActiveOrderView === 'function' ? mod : null);
  }
  function getSwapHistoryItems(wallet) { return getSwapOrderViewDomain().selectSwapHistoryItems(wallet && wallet.activityHistory); }
  // 二维码画布仍由旧层注入（000-core 的 renderQrInto）；SwapOrdersPanel 在 mount effect 中回调。
  if (typeof globalThis !== 'undefined') globalThis.__NEARCA_SWAP_QR__ = (containerId, text, size) => renderQrInto(containerId, text, size);
  function renderSwapHistoryCard() {
    const listEl = $('swap-history-list'), fw = getNearCAFramework();
    if (listEl && fw && typeof fw.mountSwapHistory === 'function') fw.mountSwapHistory(listEl, { getStatusLabel: getSwapOrderStatusLabel });
  }
  // Preact 面板（SwapOrdersPanel / SwapHistoryPanel）订阅 `nexus:state-updated`。
  function notifySwapPanels() {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
    try { window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topics: ['swap'] } })); } catch (_) {}
  }
  function renderSwapOrderCard() { renderSwapHistoryCard(); notifySwapPanels(); }
  function copySwapOrderDeposit() { const addr = getState().swap.activeOrder?.depositAddress; if (addr) copyText(addr, t('充值地址', 'Deposit Address')); }
  let _swapOrderCtrl = null;
  function getSwapOrderCtrl() {
    if (_swapOrderCtrl) return _swapOrderCtrl;
    _swapOrderCtrl = getSwapControllers().createSwapOrderController({
      getSwapState: () => getState().swap, getActiveWallet: () => getState().getActiveWallet(),
      findWalletById: (id) => (Array.isArray(getState().wallets) ? getState().wallets.find((w) => w.id === id) : null),
      saveActiveOrder: (order, ownerId) => { const st = getState(); if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(order, ownerId); },
      clearSavedOrder: (walletId) => { const st = getState(); if (typeof st.clearSavedSwapOrder === 'function') st.clearSavedSwapOrder(walletId); },
      renderOrderCard: renderSwapOrderCard, runActiveFollowUp: (order) => runActiveSwapFollowUp(order), refreshBalances: (f) => refreshAllBalancesAsync(f),
      isAppInBackground: () => (typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden)),
      resolveEvmAddress: resolveWalletEvmAddress,
      fetchBaseUsdcBalance: (addr) => { const c = getContracts(), i = getIntents(); return c && i ? c.fetchEvmNativeAndErc20Balance('base', addr, i.BASE_USDC_EVM, 6) : null; },
      fetchArcNativeBalance: (addr) => { const c = getContracts(); return c ? c.fetchEvmNativeAndErc20Balance('arc', addr) : null; },
      toBaseUnits: (...a) => getIntents().toBaseUnits(...a), fromBaseUnits: (...a) => getIntents().fromBaseUnits(...a),
      fetchConfidentialDepositStatus: (a) => { const i = getIntents(); return typeof i.fetchNearcomConfidentialDepositStatus === 'function' ? i.fetchNearcomConfidentialDepositStatus(a) : null; },
      fetchSwapOrderStatus: (addr) => getIntents().fetchSwapOrderStatus(addr),
      submitExternalDepositTxHash: (a) => getIntents().submitExternalDepositTxHash(a),
      quoteIntentSwapOrWithdraw: (a) => getIntents().quoteIntentSwapOrWithdraw(a),
      fetchNearNep141Balances: (id, map) => getIntents().fetchNearNep141Balances(id, map),
      executeNearNep141Transfer: (a) => getContracts().executeNearNep141Transfer(a),
      t, showToast, toUserFriendlyError
    });
    return _swapOrderCtrl;
  }
  function hasPendingSwapFollowUp(order) { return getSwapExecutionBridge().hasPendingSwapFollowUp(order); }
  async function executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract = '') {
    return getSwapOrderCtrl().executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract);
  }
  async function resumeActiveSwapFollowUp() { return getSwapOrderCtrl().resumeFollowUp(); }
  async function refreshActiveSwapOrderStatus(manual = false) { return getSwapOrderCtrl().refreshStatus(manual); }
  function stopOrderStatusPolling() { getSwapOrderCtrl().stopPolling(); }
  function startOrderStatusPolling(immediate = true) { return getSwapOrderCtrl().startPolling(immediate); }
  async function submitSwapOrderTxHash() { return getSwapOrderCtrl().submitTxHash($('swap-order-txhash-input')?.value || ''); }
  function clearActiveSwapOrder(force = false) { return getSwapOrderCtrl().dismissOrder(force); }
