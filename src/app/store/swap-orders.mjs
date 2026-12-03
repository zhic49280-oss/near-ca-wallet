// UI 层 · Swap 活动订单卡 / 历史面板装配 + 订单生命周期端口（迁移自 legacy/modules/swap-orders.mjs）。
//
// 分层落点：
// - 订单轮询 / 状态机 / 凭证提交 / 关闭确认 → src/domain/swap/order-controller.mjs；
// - 后续交付（Stage 2/3）「读链 → 调子 → 落盘 → 轮询」→ src/domain/swap/orders.mjs；
// - 视图模型（状态文案 / 阶段进度 / 历史条目）→ src/domain/swap/{order-view,execution}.mjs。
// 本模块只剩 DOM 面板挂载（SwapHistoryPanel 由本层渲染或写成 PanelSlot props）、State 端口与控制器装配，
// 不再读宿主全局桥、不再 运行期 require Domain。
import { h, render } from 'preact';
import { SwapHistoryPanel } from '../components/SwapHistoryPanel.jsx';
import { hasRealDocument, isRealDomNode } from '../components/realDom.js';
import { isPanelSlotRegistered, setPanelProps } from './useWalletStore.js';
import { legacyHostPort } from './host-ports.mjs';
import * as orderViewDomain from '../../domain/swap/order-view.mjs';
import { getSwapOrderStatusLabel as domainGetOrderStatusLabel, hasPendingSwapFollowUp as domainHasPendingFollowUp } from '../../domain/swap/execution.mjs';
import { createSwapOrderController } from '../../domain/swap/order-controller.mjs';
import { createSwapFollowUpRunner, SWAP_FOLLOWUP_DOMAIN } from '../../domain/swap/orders.mjs';

const SWAP_HISTORY_SLOT_ID = 'swap-history-list';

/**
 * 创建兑换订单 API。
 *
 * @param {object} deps 宿主端口：$ / getState / getContracts / getIntents / t / showToast / shortenAddr /
 *   copyText / toUserFriendlyError / refreshAllBalancesAsync / isAppInBackground / ensureEthersLoaded /
 *   resolveWalletEvmAddress（src/app/store/swap-state.mjs 的同一实现）
 */
export function createSwapOrders(deps = {}) {
  const _deps = deps && typeof deps === 'object' ? deps : null;
  let _swapOrderCtrl = null;
  let _runner = null;

  function host() {
    if (!_deps) throw new Error('SWAP_ORDERS_HOST_MISSING');
    return _deps;
  }

  function getSwapOrderStatusLabel(rawStatus) {
    const t = host().t;
    return domainGetOrderStatusLabel(rawStatus, typeof t === 'function' ? t : (zh) => zh);
  }

  function getSwapOrderViewDomain() { return orderViewDomain; }

  function getSwapHistoryItems(wallet) {
    return orderViewDomain.selectSwapHistoryItems(wallet && wallet.activityHistory);
  }

  /** 历史列表唯一落点：PanelSlot 已挂载时只推 props，真实 DOM 时直接挂 Preact；无 DOM 不渲染。 */
  function renderSwapHistoryCard() {
    const listEl = host().$ ? host().$(SWAP_HISTORY_SLOT_ID) : null;
    if (!listEl) return;
    const props = { getStatusLabel: getSwapOrderStatusLabel };
    if (listEl.id && isPanelSlotRegistered(listEl.id)) {
      setPanelProps(listEl.id, props);
      return;
    }
    if (hasRealDocument() && isRealDomNode(listEl)) render(h(SwapHistoryPanel, props), listEl);
  }

  // Preact 面板（SwapOrdersPanel / SwapHistoryPanel）订阅 `nexus:state-updated`。
  function notifySwapPanels() {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
    try { window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topics: ['swap'] } })); } catch (_) {}
  }

  function renderSwapOrderCard() { renderSwapHistoryCard(); notifySwapPanels(); }

  function copySwapOrderDeposit() {
    const h0 = host();
    const addr = h0.getState().swap.activeOrder?.depositAddress;
    if (addr && typeof h0.copyText === 'function') h0.copyText(addr, h0.t('充值地址', 'Deposit Address'));
  }

  function getSwapOrderCtrl() {
    if (_swapOrderCtrl) return _swapOrderCtrl;
    const d = host();
    _swapOrderCtrl = createSwapOrderController({
      getSwapState: () => d.getState().swap, getActiveWallet: () => d.getState().getActiveWallet(),
      findWalletById: (id) => (Array.isArray(d.getState().wallets) ? d.getState().wallets.find((w) => w.id === id) : null),
      saveActiveOrder: (order, ownerId) => { const s = d.getState(); if (typeof s.saveActiveSwapOrder === 'function') s.saveActiveSwapOrder(order, ownerId); },
      clearSavedOrder: (walletId) => { const s = d.getState(); if (typeof s.clearSavedSwapOrder === 'function') s.clearSavedSwapOrder(walletId); },
      renderOrderCard: renderSwapOrderCard, runActiveFollowUp: (order) => runActiveSwapFollowUp(order), refreshBalances: (f) => d.refreshAllBalancesAsync(f),
      isAppInBackground: () => (typeof d.isAppInBackground === 'function' ? d.isAppInBackground() : (typeof document !== 'undefined' && document.hidden)),
      resolveEvmAddress: (wallet) => (typeof d.resolveWalletEvmAddress === 'function' ? d.resolveWalletEvmAddress(wallet) : ''),
      fetchBaseUsdcBalance: (addr) => {
        const c = d.getContracts(), i = d.getIntents();
        return c && i ? c.fetchEvmNativeAndErc20Balance('base', addr, i.BASE_USDC_EVM, 6) : null;
      },
      fetchArcNativeBalance: (addr) => { const c = d.getContracts(); return c ? c.fetchEvmNativeAndErc20Balance('arc', addr) : null; },
      toBaseUnits: (...a) => d.getIntents().toBaseUnits(...a), fromBaseUnits: (...a) => d.getIntents().fromBaseUnits(...a),
      fetchConfidentialDepositStatus: (a) => {
        const i = d.getIntents();
        return typeof i.fetchNearcomConfidentialDepositStatus === 'function' ? i.fetchNearcomConfidentialDepositStatus(a) : null;
      },
      fetchSwapOrderStatus: (addr) => {
        const testIntents = legacyHostPort('testHooks.intents');
        const override = testIntents && typeof testIntents.getFetchSwapOrderStatusOverride === 'function'
          ? testIntents.getFetchSwapOrderStatusOverride()
          : null;
        const fn = override || d.getIntents().fetchSwapOrderStatus;
        return fn(addr);
      },
      submitExternalDepositTxHash: (a) => d.getIntents().submitExternalDepositTxHash(a),
      quoteIntentSwapOrWithdraw: (a) => d.getIntents().quoteIntentSwapOrWithdraw(a),
      fetchNearNep141Balances: (id, map) => d.getIntents().fetchNearNep141Balances(id, map),
      executeNearNep141Transfer: (a) => d.getContracts().executeNearNep141Transfer(a),
      t: d.t, showToast: d.showToast, toUserFriendlyError: d.toUserFriendlyError
    });
    return _swapOrderCtrl;
  }

  function getFollowUpRunner() {
    if (_runner) return _runner;
    const d = host();
    _runner = createSwapFollowUpRunner({
      getState: () => d.getState(), getContracts: () => d.getContracts(), getIntents: () => d.getIntents(),
      t: d.t, shortenAddr: d.shortenAddr, showToast: d.showToast, toUserFriendlyError: d.toUserFriendlyError,
      ensureEthersLoaded: d.ensureEthersLoaded, renderOrderCard: renderSwapOrderCard,
      startOrderStatusPolling: () => startOrderStatusPolling(),
      resolveWalletEvmAddress: (wallet) => (typeof d.resolveWalletEvmAddress === 'function' ? d.resolveWalletEvmAddress(wallet) : ''),
      executeFollowUpBridgeOut: (...a) => getSwapOrderCtrl().executeFollowUpBridgeOut(...a)
    });
    return _runner;
  }

  function hasPendingSwapFollowUp(order) { return domainHasPendingFollowUp(order); }

  async function executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract = '') {
    return getSwapOrderCtrl().executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract);
  }

  async function resumeActiveSwapFollowUp() { return getSwapOrderCtrl().resumeFollowUp(); }
  async function refreshActiveSwapOrderStatus(manual = false) { return getSwapOrderCtrl().refreshStatus(manual); }
  function stopOrderStatusPolling() { getSwapOrderCtrl().stopPolling(); }
  function startOrderStatusPolling(immediate = true) { return getSwapOrderCtrl().startPolling(immediate); }
  async function submitSwapOrderTxHash() {
    const input = host().$ ? host().$('swap-order-txhash-input') : null;
    return getSwapOrderCtrl().submitTxHash((input && input.value) || '');
  }
  function clearActiveSwapOrder(force = false) { return getSwapOrderCtrl().dismissOrder(force); }

  function getSwapFollowUpDomain() { return SWAP_FOLLOWUP_DOMAIN; }
  async function runActiveSwapFollowUp(order) { return getFollowUpRunner().runActiveSwapFollowUp(order); }

  return {
    getSwapOrderStatusLabel,
    getSwapOrderViewDomain,
    getSwapHistoryItems,
    renderSwapHistoryCard,
    notifySwapPanels,
    renderSwapOrderCard,
    copySwapOrderDeposit,
    getSwapOrderCtrl,
    hasPendingSwapFollowUp,
    executeFollowUpBridgeOut,
    resumeActiveSwapFollowUp,
    refreshActiveSwapOrderStatus,
    stopOrderStatusPolling,
    startOrderStatusPolling,
    submitSwapOrderTxHash,
    clearActiveSwapOrder,
    getSwapFollowUpDomain,
    runActiveSwapFollowUp
  };
}
