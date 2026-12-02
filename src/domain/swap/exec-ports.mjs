// Domain 层 · Swap 执行端口装配（唯一实现）。
// 依赖规则：不 import UI / Chains / Infra。链客户端（contracts/intents）、状态对象、UI 副作用全部由调用方注入，
// 这里只把它们绑定成执行编排器（exec-runner-*）需要的端口形状；钱包/私钥/签名仍在 Chains。
// 旧分片 120 只保留「入口判定 → 输入快照 → 调 runSwapExecutionCore」。

/**
 * 组装 executeActiveSwap 的 basePorts。
 * - wallet / st：当前钱包与钱包状态（st.swap 读写沿用旧口径，不新增持久化字段）
 * - contracts / intents：链与报价客户端
 * - fx：UI 副作用（toast/错误文案/预览/授权/步骤条/刷新/订单卡/轮询/源链广播）
 */
export function buildSwapExecBasePorts({ wallet, st, contracts, intents, fromToken, toToken, isThirdParty, fx = {} }) {
  const nearId = wallet.nearNamedAccount || wallet.nearAddress;
  return {
    t: fx.t,
    shortenAddr: fx.shortenAddr,
    now: () => Date.now(),
    toUserFriendlyError: fx.toUserFriendlyError,
    toBaseUnits: (amtStr, dec) => intents.toBaseUnits(amtStr, dec),
    fromBaseUnits: (raw, dec) => intents.fromBaseUnits(raw, dec),
    getNativeGasReserve: (chain, fallback = 0.002) => (typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(chain) : fallback),
    getEvmChainId: (chain, fallback = 8453) => (contracts.EVM_CHAINS && contracts.EVM_CHAINS[chain] ? contracts.EVM_CHAINS[chain].chainId : fallback),
    getQuoteData: () => st.swap.quoteData || null,
    clearQuoteData: () => { st.swap.quoteData = null; },
    getLastError: () => st.swap._lastError || '',
    setSwapError: fx.setSwapError,
    showToast: fx.showToast,
    setExecuting: (flag) => { st.swap._executing = Boolean(flag); },
    setControlsDisabled: fx.setControlsDisabled,
    updatePrimaryButtonState: fx.updatePrimaryButtonState,
    clearSwapAmountAndQuote: () => { if (typeof fx.clearSwapAmountAndQuote === 'function') fx.clearSwapAmountAndQuote(); },
    fetchLiveQuote: async () => { if (typeof fx.fetchLiveSwapQuoteAsync === 'function') await fx.fetchLiveSwapQuoteAsync(); },
    computePriceImpact: () => fx.computeSwapPriceImpact(st.swap._usdInVal, st.swap._usdOutVal),
    doesRouteRequireSelfRecipient: (q) => fx.doesSwapRouteRequireSelfRecipient(fromToken, toToken, q),
    reconcileLiveGas: typeof fx.reconcileSwapLiveGasBeforeSignAsync === 'function'
      ? (args) => fx.reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, ...args })
      : null,
    buildTxFlowPlan: (args) => fx.buildSwapTxFlowPlan({
      wallet, fromToken, toToken, usdInVal: st.swap._usdInVal, usdOutVal: st.swap._usdOutVal,
      slippageBps: st.swap.slippageBps, ...args
    }),
    openTxPreviewModalAsync: fx.openTxPreviewModalAsync,
    showConfirmDialogAsync: fx.showConfirmDialogAsync,
    closeTxFlowModal: fx.closeTxFlowModal,
    verifySecurityAuthAsync: (prompt) => fx.verifySecurityAuthAsync(wallet, prompt),
    createTxStepperController: fx.createTxStepperController,
    validateSufficientChainBalance: (args) => contracts.validateSufficientChainBalance({ wallet, ...args }),
    validateNearGasRequirement: (args) => fx.validateSwapNearGasRequirement({ wallet, fromToken, toToken, ...args }),
    ensureWalletSigningKeysAsync: () => contracts.ensureWalletSigningKeysAsync(wallet),
    ensureEthersLoaded: fx.ensureEthersLoaded,
    getTargetChainGasReserveInfo: (gasMode, quote) => fx.getTargetChainGasReserveInfo(wallet, fromToken, toToken, gasMode, quote),
    recordActivity: (rec) => fx.recordWalletActivity(wallet, rec),
    setActiveOrder: (order) => { st.swap.activeOrder = order; },
    saveActiveOrder: (order, ownerId) => {
      if (typeof st.saveActiveSwapOrder === 'function') {
        if (ownerId !== undefined) st.saveActiveSwapOrder(order, ownerId);
        else st.saveActiveSwapOrder(order);
      }
    },
    isActiveOrderResumable: () => Boolean(st.swap.activeOrder && st.swap.activeOrder.followUpFailed),
    isCurrentActiveWallet: (walletId) => (st.getActiveWallet() ? st.getActiveWallet().id === walletId : false),
    renderOrderCard: fx.renderSwapOrderCard,
    startPolling: fx.startSwapPolling,
    refreshBalances: (force) => fx.refreshAllBalancesAsync(force),
    syncWalletNativeBalance: (chain, val) => {
      wallet.nativeBalances = wallet.nativeBalances || {};
      wallet.nativeBalances[chain] = val;
      if (typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(wallet);
    },
    readNearNep141Balance: async (tokenContract, decimals) => {
      const map = await intents.fetchNearNep141Balances(nearId, { [tokenContract]: decimals }).catch(() => null);
      const live = map && map[tokenContract];
      if (live && live.formatted !== undefined) return Number(live.formatted);
      const cached = wallet.nearNep141Balances && wallet.nearNep141Balances[tokenContract];
      return cached && cached.formatted !== undefined ? Number(cached.formatted) : null;
    },
    fetchNearNep141Balances: (accountId, map) => intents.fetchNearNep141Balances(accountId, map),
    fetchSolanaBalances: (addr, mints) => contracts.fetchSolanaNativeAndSplBalances(addr, mints),
    fetchEvmBalances: (chain, addr, token, dec) => contracts.fetchEvmNativeAndErc20Balance(chain, addr, token, dec),
    quoteNearRefFinanceSwap: (args) => contracts.quoteNearRefFinanceSwap(args),
    executeNearRefFinanceSwap: (args) => contracts.executeNearRefFinanceSwap({ wallet, ...args }),
    quoteSolanaJupiterSwap: (args) => contracts.quoteSolanaJupiterSwap(args),
    executeSolanaJupiterSwap: (args) => contracts.executeSolanaJupiterSwap({ wallet, ...args }),
    quoteEvmDexSwap: (args) => contracts.quoteEvmDexSwap(args),
    executeEvmDexSwap: (args) => contracts.executeEvmDexSwap({ wallet, ...args }),
    executeNearNep141Transfer: (args) => contracts.executeNearNep141Transfer({ wallet, ...args }),
    broadcastOriginDepositTx: (args) => fx.broadcastOriginDepositTx({ wallet, ...args }),
    quoteIntentSwapOrWithdraw: (args) => intents.quoteIntentSwapOrWithdraw(args),
    submitExternalDepositTxHash: (args) => intents.submitExternalDepositTxHash(args),
    quoteCrossChainWithDexRelay: typeof intents.quoteCrossChainWithDexRelay === 'function'
      ? (args) => intents.quoteCrossChainWithDexRelay({
        ...args,
        nearAccountId: nearId,
        nearImplicitAddress: wallet.nearAddress,
        nearPrivateSeedHex: wallet.nearPrivateSeedHex,
        nearPublicKey: wallet.nearPublicKey,
        availNearBalance: Number((wallet.nativeBalances && wallet.nativeBalances.near) || wallet.nearBalance || 0),
        solAddress: wallet.solAddress,
        evmAddress: fx.resolveWalletEvmAddress(wallet),
        requireThirdPartyRecipient: isThirdParty
      })
      : null,
    hasConfidentialDeposit: typeof intents.requestNearcomConfidentialDeposit === 'function',
    requestNearcomConfidentialDeposit: (args) => intents.requestNearcomConfidentialDeposit({ wallet, ...args }),
    hasWaitForSolanaTxConfirmation: typeof contracts.waitForSolanaTxConfirmation === 'function',
    waitForSolanaTxConfirmation: (hash, ms) => contracts.waitForSolanaTxConfirmation(hash, ms),
    hasWaitForEvmTxConfirmation: typeof contracts.waitForEvmTxConfirmation === 'function',
    waitForEvmTxConfirmation: (chain, hash, ms) => contracts.waitForEvmTxConfirmation(chain, hash, ms),
    hasEnsureNearNep141StorageRegistered: typeof contracts.ensureNearNep141StorageRegistered === 'function',
    ensureNearNep141StorageRegistered: (args) => contracts.ensureNearNep141StorageRegistered({ resolvedWallet: wallet, ...args })
  };
}
