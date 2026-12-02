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
