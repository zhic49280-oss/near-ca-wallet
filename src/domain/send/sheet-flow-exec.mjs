// Domain 层 · Send Sheet 执行依赖装配与提交编排辅助。
export function createSendExecutionHandlers({
  D,
  host,
  st,
  el,
  t,
  toast,
  describeError,
  contractsOf,
  intentsOf,
  cryptoOf,
  fromBaseUnits,
  getSelectedAsset,
  getSourceAvailable,
  resolveGasPlan,
  prefetchLiveGas,
  onAmountInput,
  markMaxSweep,
  resetAfterSuccess,
  pushVm,
  fieldText,
  evmChainKeys
}) {
  function checkAddressValid(crypto, net, addr) {
    const domain = D();
    const validateFn = crypto && typeof crypto.validateChainAddress === 'function'
      ? (network, address) => crypto.validateChainAddress(network, address)
      : null;
    if (typeof domain.checkSendRecipientAddress === 'function') {
      const res = domain.checkSendRecipientAddress({ address: addr, detectNetwork: () => net, validateAddress: validateFn, t });
      return { valid: Boolean(res.valid), error: res.error || '' };
    }
    if (!net) return { valid: false, error: t('无法识别地址格式，请核对', 'Unrecognized address format') };
    if (!validateFn) return { valid: true, error: '' };
    const legacy = validateFn(net, addr);
    return legacy && typeof legacy === 'object' ? { valid: Boolean(legacy.valid), error: legacy.error || '' } : { valid: Boolean(legacy), error: '' };
  }

  function getExecutionGuard() {
    const domain = D();
    return typeof domain.getSendExecutionGuard === 'function' ? domain.getSendExecutionGuard() : null;
  }

  function buildDeps(wallet, asset) {
    const state = st();
    const contracts = contractsOf();
    const intents = intentsOf();
    const crypto = cryptoOf();
    return {
      t,
      toast,
      describeError,
      friendlyError: host.toUserFriendlyError,
      shortenAddress: host.shortenAddr,
      formatAmount: host.formatBal,
      crypto,
      contracts,
      intents,
      fromBaseUnits: fromBaseUnits(),
      readRawUnits: () => (asset && typeof host.getWalletTokenRawBaseUnits === 'function'
        ? host.getWalletTokenRawBaseUnits(wallet, asset.blockchain, asset.contractAddress)
        : null),
      validateAddress: crypto && typeof crypto.validateChainAddress === 'function' ? (network, addr) => crypto.validateChainAddress(network, addr) : null,
      resolveDestAsset: ({ symbol, network, assetId, targetChain }) => (typeof host.resolveDestinationAssetForNetwork === 'function'
        ? host.resolveDestinationAssetForNetwork(symbol, network, assetId, targetChain)
        : null),
      hasPendingFollowUp: host.hasPendingSwapFollowUp || null,
      resolveGasPlan: () => resolveGasPlan(wallet, asset),
      readLiveGasCache: () => (state.send && state.send._liveGas) || null,
      prefetchLiveGas: (force) => prefetchLiveGas(force),
      applyAmount: (amountStr) => {
        if (typeof host.setFieldValue === 'function') host.setFieldValue('send-amount-input', 'amount', amountStr, true);
        markMaxSweep(asset, amountStr);
        onAmountInput({ preserveMaxSweep: true });
      },
      refreshAmountHint: () => onAmountInput(),
      quoteCrossChain: async ({ amountText, dry, destAsset, recipient }) => {
        const cache = host.crossQuote || {};
        const plan = typeof cache.plan === 'function' ? cache.plan(asset, destAsset, amountText, recipient, wallet, dry) : null;
        if (!plan) return { plan: null, quote: null };
        const quote = dry && typeof cache.isCached === 'function' && cache.isCached(plan.key)
          ? cache.cachedQuote()
          : await intents.quoteIntentSwapOrWithdraw(plan.request);
        return { plan, quote };
      },
      resolveQuoteOutHuman: (quote, destAsset) => quote && (quote.amountOutFormatted
        || intents.fromBaseUnits(String(quote.amountOut || '0'), (destAsset && destAsset.decimals) ?? 8)),
      buildPreviewPlan: (args) => (typeof host.buildSendTxFlowPlan === 'function' ? host.buildSendTxFlowPlan(args) : null),
      confirmPreview: (previewConfig) => (typeof host.openTxPreviewModalAsync === 'function' ? host.openTxPreviewModalAsync(previewConfig) : true),
      authorize: (reason) => host.verifySecurityAuthAsync(wallet, reason),
      closeTxFlow: (onlyIfOpen) => {
        if (typeof host.closeTxFlowModal !== 'function') return null;
        return !onlyIfOpen || (el('sheet-tx-flow') && el('sheet-tx-flow').classList.contains('open')) ? host.closeTxFlowModal() : null;
      },
      startStepper: (title, steps) => (typeof host.createTxStepperController === 'function' ? host.createTxStepperController(title, steps) : null),
      ensureEthers: () => (typeof host.ensureEthersLoaded === 'function' ? host.ensureEthersLoaded() : null),
      ensureSigningKeys: () => (contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function' ? contracts.ensureWalletSigningKeysAsync(wallet) : null),
      dispatch: (args) => (typeof host.dispatchOnChainSend === 'function' ? host.dispatchOnChainSend({ contracts, ...args }) : null),
      applyOptimisticSpend: (chain, netAmount, fee, txHash) => host.applyOptimisticChainSpend(wallet, chain, netAmount, fee, txHash),
      recordActivity: (item) => host.recordWalletActivity(wallet, item),
      submitDepositHash: (payload) => intents.submitExternalDepositTxHash(payload).catch(() => {}),
      applyOrder: (order) => {
        state.swap.activeOrder = order;
        if (typeof state.saveActiveSwapOrder === 'function') state.saveActiveSwapOrder(order);
        if (typeof host.renderSwapOrderCard === 'function') host.renderSwapOrderCard();
        if (typeof host.startOrderStatusPolling === 'function') host.startOrderStatusPolling();
      },
      showReceipt: (payload) => (typeof host.renderSendTxReceipt === 'function' ? host.renderSendTxReceipt(payload) : null),
      resetForm: () => resetAfterSuccess(state),
      refreshBalances: () => host.refreshAllBalancesAsync(false),
      setBusy: (busy) => pushVm({ busy: Boolean(busy) }),
      guard: getExecutionGuard()
    };
  }

  async function execute() {
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const domain = D();
    if (typeof domain.runUnifiedSendFlow !== 'function') {
      return toast(t('余额或参数校验未通过', 'Balance or validation check failed'));
    }
    if (!wallet || !asset) return;
    const amountText = fieldText('amount', 'send-amount-input');
    const isMaxSweep = typeof domain.isSendMaxSweepActive === 'function'
      ? Boolean(domain.isSendMaxSweepActive(state && state.send, asset, amountText))
      : false;
    await domain.runUnifiedSendFlow({
      input: {
        wallet,
        asset,
        recipientText: fieldText('recipient', 'send-recipient-input'),
        amountText,
        avail: getSourceAvailable(),
        isMaxSweep,
        liveGasCache: (state.send && state.send._liveGas) || null,
        pendingOrder: state.swap && state.swap.activeOrder,
        walletId: wallet.id || wallet.nearNamedAccount || '',
        evmChainKeys,
        targetEvmChain: host.getTargetEvmChain ? host.getTargetEvmChain() : '',
        oneClickSupported: typeof host.isOneClickAsset === 'function' ? host.isOneClickAsset(asset, asset.blockchain) : false
      },
      ports: domain.buildSendFlowPorts({ wallet, asset, deps: buildDeps(wallet, asset) })
    });
  }

  return { checkAddressValid, buildDeps, getExecutionGuard, execute };
}
