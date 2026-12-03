// legacy surface module: swap-exec
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）；L3-F3 上提为 store 层装配：仍是 legacy surface 的
// 能力（lifecycle 前后台判定 / navigation 弹窗 / security 校验 / wallet 活动落盘 / limit 选币）全部经
// legacy-peers 按名取用，swap 同簇改静态 import；静态依赖保持单向。
// 跨模块可变状态集中在 ./legacy-shared-state.mjs。

import { shared } from './legacy-shared-state.mjs';
import { $, copyText, ensureEthersLoaded, formatBal, formatTokenPrice, getContracts, getIntents, getState, getTokens, renderQrInto, resetFormFields, shortenAddr, showConfirmDialogAsync, showToast, t, toUserFriendlyError } from './legacy-core.mjs';
import { legacyPeerFn, registerLegacyPeers } from './legacy-peers.mjs';
import { createSwapExecAdapters } from '../../domain/swap/exec-adapters.mjs';
import { __swapCatalog, __swapState, buildSwapLiveGasCacheKey, buildSwapTxFlowPlan, clearSwapAmountAndQuote, closeTxFlowModal, computeSwapPriceImpact, createTxStepperController, doesSwapRouteRequireSelfRecipient, fetchLiveSwapQuoteAsync, getSwapDomain, getSwapPlanDomain, getSwapTokenAvailableBalance, getSwapTokenCatalog, getTargetChainGasReserveInfo, getWalletDefaultRecipientForChain, isCustomThirdPartySwapRecipient, isPrlSwapToken, isSameChainContractSwap, isSwapMaxSweepActive, isSwapOriginSupported, isSwapTokenNative, openTxPreviewModalAsync, reconcileSwapLiveGasBeforeSignAsync, renderSwapView, resetSwapQuoteDisplay, resolveEffectiveSwapGasPlan, resolveSwapToken, resolveWalletEvmAddress, scaleSwapLiveGasUnits, scheduleSwapQuote, setSwapError, updateSwapPrimaryButtonState, validateSwapNearGasRequirement, warnSwapDomainFallback } from './swap-ui.mjs';
import { createTokenPickerFeature } from '../../domain/tokens/picker.mjs';
import { createSwapOrders } from './swap-orders.mjs';
import { createSwapExecCore } from '../../domain/swap/exec-core.mjs';
import { render } from 'preact';
import { isRealDomNode } from '../components/realDom.js';
import { clearPanelProps, isPanelSlotRegistered } from './useWalletStore.js';
import { mountPanel } from './mount-panel.mjs';
import { TokenPickerPanel } from '../components/TokenPickerPanel.jsx';
import { TokenPickerPillsPanel } from '../components/RemainingIslandsPanels.jsx';
import { legacyHostPort } from './host-ports.mjs';
import * as swapDomain from '../../domain/swap/index.mjs';
const root = globalThis;

  // 迁移期端口：仍是 surface 的实现与 limit 簇的选币/视图刷新，按名取用（登记见组合根与 limit-ui）。
  const isAppInBackground = legacyPeerFn('isAppInBackground');
  const openSheet = legacyPeerFn('openSheet');
  const closeAllSheets = legacyPeerFn('closeAllSheets');
  const verifySecurityAuthAsync = legacyPeerFn('verifySecurityAuthAsync');
  const recordWalletActivity = legacyPeerFn('recordWalletActivity');
  const getSymbolPrice = legacyPeerFn('getSymbolPrice');
  const applyOptimisticChainSpend = legacyPeerFn('applyOptimisticChainSpend');
  const refreshAllBalancesAsync = legacyPeerFn('refreshAllBalancesAsync');
  const getLimitPickerCatalog = legacyPeerFn('getLimitPickerCatalog');
  const getLimitTokenBalance = legacyPeerFn('getLimitTokenBalance');
  const refreshLimitMarketContextAsync = legacyPeerFn('refreshLimitMarketContextAsync');
  const renderLimitOrderView = legacyPeerFn('renderLimitOrderView');
  // swap 簇内部反向端口：swap-ui 的报价端口需要订单 API（单例在本文件），按名登记到同一张表。
  registerLegacyPeers({ __swapOrders });


  // ==================== Swap Execute Core（ESM 直连） ====================
  // 唯一实现 src/domain/swap/exec-core.mjs（执行编排在 exec-*.mjs）；本分片只做宿主注入与同名转发。
  // 121/122 与本分片共享同一作用域：getSwapExecDomain 必须以 `function` 声明暴露（本分片先求值，声明可提升）。
  const __defaultSwapExecFramework = {
    shouldBlockNewSwap: swapDomain.shouldBlockNewSwap
  };
  let __swapExecApi = null;
  function __swapExec() {
    if (__swapExecApi) return __swapExecApi;
    const fn = (n) => (typeof n === 'function' ? n : null);
    __swapExecApi = createSwapExecCore({
        $, getState, getContracts, getIntents, t, showToast, shortenAddr, toUserFriendlyError,
        getFramework: () => legacyHostPort('testHooks.swapFramework')
          || legacyHostPort('testHooks.framework')
          || __defaultSwapExecFramework,
        warnSwapDomainFallback: fn(typeof warnSwapDomainFallback === 'function' ? warnSwapDomainFallback : null),
        startOrderStatusPolling: fn(typeof startOrderStatusPolling === 'function' ? startOrderStatusPolling : null),
        applyOptimisticChainSpend: fn(typeof applyOptimisticChainSpend === 'function' ? applyOptimisticChainSpend : null),
        ensureEthersLoaded: fn(typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null),
        resolveSwapToken: fn(typeof resolveSwapToken === 'function' ? resolveSwapToken : null),
        isSwapOriginSupported: fn(typeof isSwapOriginSupported === 'function' ? isSwapOriginSupported : null),
        resetSwapQuoteDisplay: fn(typeof resetSwapQuoteDisplay === 'function' ? resetSwapQuoteDisplay : null),
        setSwapError: fn(typeof setSwapError === 'function' ? setSwapError : null),
        getSwapTokenAvailableBalance: fn(typeof getSwapTokenAvailableBalance === 'function' ? getSwapTokenAvailableBalance : null),
        isSwapTokenNative: fn(typeof isSwapTokenNative === 'function' ? isSwapTokenNative : null),
        resolveEffectiveSwapGasPlan: fn(typeof resolveEffectiveSwapGasPlan === 'function' ? resolveEffectiveSwapGasPlan : null),
        isSameChainContractSwap: fn(typeof isSameChainContractSwap === 'function' ? isSameChainContractSwap : null),
        isCustomThirdPartySwapRecipient: fn(typeof isCustomThirdPartySwapRecipient === 'function' ? isCustomThirdPartySwapRecipient : null),
        isSwapMaxSweepActive: fn(typeof isSwapMaxSweepActive === 'function' ? isSwapMaxSweepActive : null),
        buildSwapLiveGasCacheKey: fn(typeof buildSwapLiveGasCacheKey === 'function' ? buildSwapLiveGasCacheKey : null),
        scaleSwapLiveGasUnits: fn(typeof scaleSwapLiveGasUnits === 'function' ? scaleSwapLiveGasUnits : null),
        updateSwapPrimaryButtonState: fn(typeof updateSwapPrimaryButtonState === 'function' ? updateSwapPrimaryButtonState : null),
        clearSwapAmountAndQuote: fn(typeof clearSwapAmountAndQuote === 'function' ? clearSwapAmountAndQuote : null),
        fetchLiveSwapQuoteAsync: fn(typeof fetchLiveSwapQuoteAsync === 'function' ? fetchLiveSwapQuoteAsync : null),
        computeSwapPriceImpact: fn(typeof computeSwapPriceImpact === 'function' ? computeSwapPriceImpact : null),
        doesSwapRouteRequireSelfRecipient: fn(typeof doesSwapRouteRequireSelfRecipient === 'function' ? doesSwapRouteRequireSelfRecipient : null),
        reconcileSwapLiveGasBeforeSignAsync: fn(typeof reconcileSwapLiveGasBeforeSignAsync === 'function' ? reconcileSwapLiveGasBeforeSignAsync : null),
        buildSwapTxFlowPlan: fn(typeof buildSwapTxFlowPlan === 'function' ? buildSwapTxFlowPlan : null),
        openTxPreviewModalAsync: fn(typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null),
        showConfirmDialogAsync: fn(typeof showConfirmDialogAsync === 'function' ? showConfirmDialogAsync : null),
        closeTxFlowModal: fn(typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null),
        verifySecurityAuthAsync: fn(typeof verifySecurityAuthAsync === 'function' ? verifySecurityAuthAsync : null),
        createTxStepperController: fn(typeof createTxStepperController === 'function' ? createTxStepperController : null),
        validateSwapNearGasRequirement: fn(typeof validateSwapNearGasRequirement === 'function' ? validateSwapNearGasRequirement : null),
        getTargetChainGasReserveInfo: fn(typeof getTargetChainGasReserveInfo === 'function' ? getTargetChainGasReserveInfo : null),
        recordWalletActivity: fn(typeof recordWalletActivity === 'function' ? recordWalletActivity : null),
        renderSwapOrderCard: fn(typeof renderSwapOrderCard === 'function' ? renderSwapOrderCard : null),
        refreshAllBalancesAsync: fn(typeof refreshAllBalancesAsync === 'function' ? refreshAllBalancesAsync : null),
        resolveWalletEvmAddress: fn(typeof resolveWalletEvmAddress === 'function' ? resolveWalletEvmAddress : null),
        getWalletDefaultRecipientForChain: fn(typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain : null),
        isPrlSwapToken: fn(typeof isPrlSwapToken === 'function' ? isPrlSwapToken : null),
        buildSwapPrlPorts: fn(typeof buildSwapPrlPorts === 'function' ? buildSwapPrlPorts : null),
        runPrlSwapRoutesViaDomain: fn(typeof runPrlSwapRoutesViaDomain === 'function' ? runPrlSwapRoutesViaDomain : null),
        buildSwapRelayPorts: fn(typeof buildSwapRelayPorts === 'function' ? buildSwapRelayPorts : null),
        runRelaySwapRoutesViaDomain: fn(typeof runRelaySwapRoutesViaDomain === 'function' ? runRelaySwapRoutesViaDomain : null)
      });
    return __swapExecApi;
  }

  function getSwapExecDomain() { return __swapExec().getSwapExecDomain(); }
  function startSwapPolling(order) { return __swapExec().startSwapPolling(order); }
  function executeActiveSwap() { return __swapExec().executeActiveSwap(); }
  function broadcastOriginDepositTx(args) { return __swapExec().broadcastOriginDepositTx(args); }
  // PRL 多段 / Super-Aggregator 中继 / 直连 1Click 执行器适配器：唯一实现
  // src/domain/swap/exec-adapters.mjs（纯编排在 exec-runner-{prl,relay,arc}.mjs）。
  // 本片只注入宿主端口（双语文案 / Domain 解析器），失败文案留在 UI 层。
  // 第二阶段失败提示（可恢复）：'Stage 1 swapped to PRL; tap Resume for Stage 2'。
  let __swapExecAdaptersApi = null;
  function __swapExecAdapters() {
    if (__swapExecAdaptersApi) return __swapExecAdaptersApi;
    __swapExecAdaptersApi = createSwapExecAdapters({
      t,
      getSwapExecDomain: typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null,
      describeStage2PrlBridgeFailure: (err) => toUserFriendlyError(err, '第一阶段已换出 PRL，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to PRL; tap Resume for Stage 2')
    });
    return __swapExecAdaptersApi;
  }

  function buildSwapPrlPorts(args) { return __swapExecAdapters().buildSwapPrlPorts(args); }
  function runPrlSwapRoutesViaDomain(ctx, ports) { return __swapExecAdapters().runPrlSwapRoutesViaDomain(ctx, ports); }
  function buildSwapRelayPorts(args) { return __swapExecAdapters().buildSwapRelayPorts(args); }
  function runRelaySwapRoutesViaDomain(ctx, ports) { return __swapExecAdapters().runRelaySwapRoutesViaDomain(ctx, ports); }
  // ==================== Swap Orders / History（薄桥，与 131 同簇共享一份解析器） ====================
  // 唯一实现：src/app/store/swap-orders.mjs（状态机 src/domain/swap/order-controller.mjs、
  // 后续交付引擎 src/domain/swap/orders.mjs、视图模型 src/domain/swap/order-view.mjs）。
  // 本片只做宿主端口注入与同名转发；二维码画布仍由 000-core 的 renderQrInto 注入给 Preact 面板。
  if (typeof globalThis !== 'undefined') globalThis.__NEARCA_SWAP_QR__ = (containerId, text, size) => renderQrInto(containerId, text, size);
  let __swapOrdersBound = false;
  let __swapOrdersApi = null;
  function __swapOrders() {
    if (!__swapOrdersBound) {
      __swapOrdersBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      __swapOrdersApi = createSwapOrders({
        $, getState, getContracts, getIntents, t, showToast, shortenAddr, copyText,
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null),
        refreshAllBalancesAsync: fn(typeof refreshAllBalancesAsync === 'function' ? refreshAllBalancesAsync : null),
        isAppInBackground: fn(typeof isAppInBackground === 'function' ? isAppInBackground : null),
        ensureEthersLoaded: fn(typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null),
        resolveWalletEvmAddress: (wallet) => __swapState().resolveWalletEvmAddress(wallet)
      });
    }
    if (!__swapOrdersApi) throw new Error('[swap] orders module unavailable (src/app/store/swap-orders.mjs)');
    return __swapOrdersApi;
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
  // 后续交付（Stage 2/3）薄桥：唯一实现 src/app/store/swap-orders.mjs → src/domain/swap/orders.mjs；
  // 模块解析器与宿主注入与 130 同簇共享（__swapOrders 由 130 分片声明并被提升），
  // 「按描述符读链 → 调子 → 落盘 → 轮询」全部在模块内，本片不再持有业务分支。
  function getSwapFollowUpDomain() { return __swapOrders().getSwapFollowUpDomain(); }
  function runActiveSwapFollowUp(order) { return __swapOrders().runActiveSwapFollowUp(order); }
  // ==================== Token Picker Modal（UI 外壳） ====================
  // 选择逻辑（搜索/筛选/排序/切币复位/防抖）在 src/domain/tokens/picker.mjs（装配）
  // + src/domain/wallet/picker-qr-controller.mjs；本片只做 Preact 岛挂载与旧函数名转发，
  // 列表渲染由 Preact 独占（mountTokenPicker*），禁止写 innerHTML。
  let __tokenPickerBound = false;
  let __tokenPickerApi = null;

  const getPickerFw = () => legacyHostPort('testHooks.pickerFramework')
    || legacyHostPort('testHooks.framework')
    || null;

  function hidePickerSlot(el) {
    if (!el) return;
    el.classList.add('hidden');
    const fw = getPickerFw();
    if (fw && typeof fw.render === 'function') {
      try { fw.render(null, el); } catch (_) {}
      return;
    }
    if (!isRealDomNode(el)) return;
    try {
      if (el.id && isPanelSlotRegistered(el.id)) clearPanelProps(el.id);
      else render(null, el);
    } catch (_) {}
  }

  function mountPickerPillsSlot(el, props, show = false) {
    if (!el) return false;
    if (show) el.classList.remove('hidden');
    const fw = getPickerFw();
    if (fw && typeof fw.mountTokenPickerPills === 'function') {
      fw.mountTokenPickerPills(el, props);
      return true;
    }
    return Boolean(mountPanel(el, TokenPickerPillsPanel, props));
  }

  function __tokenPicker() {
    if (__tokenPickerApi) return __tokenPickerApi;
    const slotEl = (kind) => $(kind === 'favorites' ? 'token-picker-favorites' : kind === 'more' ? 'token-picker-more-chains' : 'token-picker-chains');
    __tokenPickerApi = createTokenPickerFeature({
      $, t, getState, getTokens, getIntents, getSwapDomain,
      formatBal, formatTokenPrice, getSymbolPrice, openSheet, closeSheets: closeAllSheets, resetFormFields,
      readStorage: (k) => (typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null),
      writeStorage: (k, v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); },
      readSearchInput: () => $('token-picker-search')?.value || '',
      clearSearchInput: () => { if ($('token-picker-search')) $('token-picker-search').value = ''; },
      openPickerSheet: () => openSheet('sheet-token-picker'),
      hidePickerContainer: (kind) => hidePickerSlot(slotEl(kind)),
      mountPickerPills: (kind, props, opts) => mountPickerPillsSlot(slotEl(kind), props, Boolean(opts && opts.show)),
      mountPickerList: (props) => {
        const listEl = $('token-picker-list');
        if (!listEl) return false;
        const fw = getPickerFw();
        if (fw && typeof fw.mountTokenPicker === 'function') {
          fw.mountTokenPicker(listEl, props);
          return true;
        }
        return Boolean(mountPanel(listEl, TokenPickerPanel, props));
      },
      readChainSig: () => $('token-picker-chains')?.dataset?.renderedSig || '',
      writeChainSig: (sig) => { const el = $('token-picker-chains'); if (el && el.dataset) el.dataset.renderedSig = sig; },
      getLimitPickerCatalog,
      getLimitTokenBalance,
      getSwapTokenCatalog,
      isSwapOriginSupported,
      getSwapTokenAvailableBalance,
      refreshLimitContext: () => { if (typeof refreshLimitMarketContextAsync === 'function') Promise.resolve(refreshLimitMarketContextAsync()).catch(() => {}); },
      cancelPendingSwapQuote: () => { if (typeof cancelPendingSwapQuote === 'function') cancelPendingSwapQuote(); },
      resetSwapQuoteDisplay,
      setSwapError,
      renderSwapView,
      scheduleSwapQuote,
      renderLimitOrderView
    });
    __tokenPickerBound = true;
    return __tokenPickerApi;
  }

  function openTokenPicker(side) { return __tokenPicker().openTokenPicker(side); }
  function openLimitTokenPicker(side) { return __tokenPicker().openLimitTokenPicker(side); }
  function setTokenPickerChain(chainKey) { return __tokenPicker().setTokenPickerChain(chainKey); }
  function toggleTokenPickerMoreChains() { return __tokenPicker().toggleTokenPickerMoreChains(); }
  function toggleFavoriteSwapToken(assetId) { return __tokenPicker().toggleFavoriteSwapToken(assetId); }
  function renderTokenPickerList() { return __tokenPicker().renderTokenPickerList(); }
  function selectSwapToken(assetId) { return __tokenPicker().selectSwapToken(assetId); }

export { __swapExecApi, __swapExec, getSwapExecDomain, startSwapPolling, executeActiveSwap, broadcastOriginDepositTx, __swapExecAdaptersApi, __swapExecAdapters, buildSwapPrlPorts, runPrlSwapRoutesViaDomain, buildSwapRelayPorts, runRelaySwapRoutesViaDomain, __swapOrdersBound, __swapOrders, getSwapOrderStatusLabel, getSwapHistoryItems, renderSwapHistoryCard, renderSwapOrderCard, copySwapOrderDeposit, hasPendingSwapFollowUp, resumeActiveSwapFollowUp, refreshActiveSwapOrderStatus, submitSwapOrderTxHash, stopOrderStatusPolling, startOrderStatusPolling, clearActiveSwapOrder, getSwapFollowUpDomain, runActiveSwapFollowUp, __tokenPickerBound, __tokenPicker, openTokenPicker, openLimitTokenPicker, setTokenPickerChain, toggleTokenPickerMoreChains, toggleFavoriteSwapToken, renderTokenPickerList, selectSwapToken };
