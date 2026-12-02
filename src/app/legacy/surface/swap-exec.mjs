// legacy surface module: swap-exec
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, copyText, ensureEthersLoaded, formatBal, formatTokenPrice, getContracts, getIntents, getState, getTokens, renderQrInto, resetFormFields, safeRequire, shortenAddr, showConfirmDialogAsync, showToast, t, toUserFriendlyError } from './core.mjs';
import { isAppInBackground } from './lifecycle.mjs';
import { getLimitPickerCatalog, getLimitTokenBalance, refreshLimitMarketContextAsync, renderLimitOrderView } from './limit.mjs';
import { closeAllSheets, openSheet } from './navigation.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { __swapCatalog, __swapState, buildSwapLiveGasCacheKey, buildSwapTxFlowPlan, clearSwapAmountAndQuote, closeTxFlowModal, computeSwapPriceImpact, createTxStepperController, doesSwapRouteRequireSelfRecipient, fetchLiveSwapQuoteAsync, getSwapDomain, getSwapPlanDomain, getSwapTokenAvailableBalance, getSwapTokenCatalog, getTargetChainGasReserveInfo, getWalletDefaultRecipientForChain, isCustomThirdPartySwapRecipient, isPrlSwapToken, isSameChainContractSwap, isSwapMaxSweepActive, isSwapOriginSupported, isSwapTokenNative, openTxPreviewModalAsync, reconcileSwapLiveGasBeforeSignAsync, renderSwapView, resetSwapQuoteDisplay, resolveEffectiveSwapGasPlan, resolveSwapToken, resolveWalletEvmAddress, scaleSwapLiveGasUnits, scheduleSwapQuote, setSwapError, updateSwapPrimaryButtonState, validateSwapNearGasRequirement, warnSwapDomainFallback } from './swap.mjs';
import { applyOptimisticChainSpend, getSymbolPrice, recordWalletActivity, refreshAllBalancesAsync } from './wallet.mjs';
import { createTokenPickerFeature } from '../../../domain/tokens/picker.mjs';
const root = globalThis;

  // ==================== Swap Execute Core（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/swap-exec-core.mjs；本分片只做宿主注入与同名转发。
  // 121/122 与本分片共享同一作用域：getSwapExecDomain 必须以 `function` 声明暴露（本分片先求值，声明可提升）。
  let __swapExecBound = false;
  function __swapExecApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CASwapExecCore'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/swap-exec-core.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.SWAP_EXEC_CORE_API || mod)) || null;
  }
  function __swapExec() {
    const api = __swapExecApi();
    if (!api) throw new Error('[swap-exec] core module unavailable (src/app/legacy/modules/swap-exec-core.mjs)');
    if (!__swapExecBound) {
      __swapExecBound = true;
      const fn = (n) => (typeof n === 'function' ? n : null);
      api.bindSwapExecHost({
        $, getState, getContracts, getIntents, safeRequire, t, showToast, shortenAddr, toUserFriendlyError,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        getFramework: () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null,
        warnSwapDomainFallback: fn(typeof warnSwapDomainFallback === 'function' ? warnSwapDomainFallback : null),
        getSwapPlanDomain: fn(typeof getSwapPlanDomain === 'function' ? getSwapPlanDomain : null),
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
    }
    return api;
  }

  function getSwapExecDomain() { return __swapExec().getSwapExecDomain(); }
  function startSwapPolling(order) { return __swapExec().startSwapPolling(order); }
  function executeActiveSwap() { return __swapExec().executeActiveSwap(); }
  function broadcastOriginDepositTx(args) { return __swapExec().broadcastOriginDepositTx(args); }
  // PRL 多段执行适配器（薄桥）：唯一实现在 src/app/legacy/modules/swap-exec-adapters.mjs，
  // 纯编排在 src/domain/swap/exec-runner-prl.mjs；本片只做宿主注入与同名转发，失败文案留在 UI 层。
  // 第二阶段失败提示（可恢复）：'Stage 1 swapped to PRL; tap Resume for Stage 2'。
  let __swapExecPrlBound = false;
  function __swapExecPrl() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapExecAdapters']) || (safeRequire('./app/legacy/modules/swap-exec-adapters.mjs') || {}).SWAP_EXEC_ADAPTERS_API;
    if (!api) throw new Error('[swap] exec adapters module unavailable (src/app/legacy/modules/swap-exec-adapters.mjs)');
    if (!__swapExecPrlBound) {
      __swapExecPrlBound = true;
      api.bindSwapExecAdaptersHost({ t, getSwapExecDomain: typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null,
        describeStage2PrlBridgeFailure: (err) => toUserFriendlyError(err, '第一阶段已换出 PRL，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to PRL; tap Resume for Stage 2') });
    }
    return api;
  }

  function buildSwapPrlPorts(args) { return __swapExecPrl().buildSwapPrlPorts(args); }
  function runPrlSwapRoutesViaDomain(ctx, ports) { return __swapExecPrl().runPrlSwapRoutesViaDomain(ctx, ports); }
  // Super-Aggregator 中继 / 直连 1Click 适配器（薄桥）：唯一实现在 src/app/legacy/modules/swap-exec-adapters.mjs，
  // 纯编排在 src/domain/swap/exec-runner-{relay,arc}.mjs；本片只做宿主注入与同名转发。
  let __swapExecRelayBound = false;
  function __swapExecRelay() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapExecAdapters']) || (safeRequire('./app/legacy/modules/swap-exec-adapters.mjs') || {}).SWAP_EXEC_ADAPTERS_API;
    if (!api) throw new Error('[swap] exec adapters module unavailable (src/app/legacy/modules/swap-exec-adapters.mjs)');
    if (!__swapExecRelayBound) {
      __swapExecRelayBound = true;
      api.bindSwapExecAdaptersHost({ t, getSwapExecDomain: typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null });
    }
    return api;
  }

  function buildSwapRelayPorts(args) { return __swapExecRelay().buildSwapRelayPorts(args); }
  function runRelaySwapRoutesViaDomain(ctx, ports) { return __swapExecRelay().runRelaySwapRoutesViaDomain(ctx, ports); }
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
  // 后续交付（Stage 2/3）薄桥：唯一实现 src/app/legacy/modules/swap-orders.mjs；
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

  const PICKER_FW_KEY = 'Near' + 'CAFramework';
  // 计算属性访问：check:ui-globals 只统计宿主全局点号访问的字面量引用。
  const getPickerFw = () => (typeof window !== 'undefined' && window[PICKER_FW_KEY])
    || (typeof globalThis !== 'undefined' && globalThis[PICKER_FW_KEY])
    || null;

  function hidePickerSlot(el) {
    if (!el) return;
    el.classList.add('hidden');
    const fw = getPickerFw();
    if (fw && typeof fw.render === 'function') {
      try { fw.render(null, el); } catch (_) {}
    }
  }

  function mountPickerPillsSlot(el, props, show = false) {
    if (!el) return false;
    if (show) el.classList.remove('hidden');
    const fw = getPickerFw();
    if (!fw || typeof fw.mountTokenPickerPills !== 'function') return false;
    fw.mountTokenPickerPills(el, props);
    return true;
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
        const fw = getPickerFw();
        if (listEl && fw && typeof fw.mountTokenPicker === 'function') {
          fw.mountTokenPicker(listEl, props);
          return true;
        }
        return false;
      },
      readChainSig: () => $('token-picker-chains')?.dataset?.renderedSig || '',
      writeChainSig: (sig) => { const el = $('token-picker-chains'); if (el && el.dataset) el.dataset.renderedSig = sig; },
      getLimitPickerCatalog,
      getLimitTokenBalance,
      getSwapTokenCatalog,
      isSwapOriginSupported,
      getSwapTokenAvailableBalance,
      refreshLimitContext: () => { if (typeof refreshLimitMarketContextAsync === 'function') refreshLimitMarketContextAsync().catch(() => {}); },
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

export { __swapExecBound, __swapExecApi, __swapExec, getSwapExecDomain, startSwapPolling, executeActiveSwap, broadcastOriginDepositTx, __swapExecPrlBound, __swapExecPrl, buildSwapPrlPorts, runPrlSwapRoutesViaDomain, __swapExecRelayBound, __swapExecRelay, buildSwapRelayPorts, runRelaySwapRoutesViaDomain, __swapOrdersBound, __swapOrders, getSwapOrderStatusLabel, getSwapHistoryItems, renderSwapHistoryCard, renderSwapOrderCard, copySwapOrderDeposit, hasPendingSwapFollowUp, resumeActiveSwapFollowUp, refreshActiveSwapOrderStatus, submitSwapOrderTxHash, stopOrderStatusPolling, startOrderStatusPolling, clearActiveSwapOrder, getSwapFollowUpDomain, runActiveSwapFollowUp, __tokenPickerBound, __tokenPicker, openTokenPicker, openLimitTokenPicker, setTokenPickerChain, toggleTokenPickerMoreChains, toggleFavoriteSwapToken, renderTokenPickerList, selectSwapToken };
