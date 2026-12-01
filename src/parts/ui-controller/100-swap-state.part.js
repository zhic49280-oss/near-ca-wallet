  // ==================== Unified Any-Chain Swap Controller ====================
  const _swapCatalogCacheState = { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };
  let _swapDomainCache;
  let _swapCtrlCache;
  const _SWAP_DOMAIN_MODULES = [
    './domain/swap/execution.mjs', './domain/swap/catalog.mjs', './domain/swap/form-state.mjs',
    './domain/swap/button-state.mjs', './domain/swap/price-impact.mjs', './domain/swap/amounts.mjs',
    './domain/swap/quote-select.mjs', './domain/swap/quote-view.mjs', './domain/swap/preflight.mjs',
    './domain/swap/route-plan.mjs', './domain/swap/stage-amount.mjs', './domain/swap/recovery.mjs',
    './domain/swap/origin-deposit.mjs', './domain/swap/catalog-controller.mjs',
    './domain/swap/quote-controller.mjs', './domain/swap/order-controller.mjs'
  ];
  function getSwapDomain() {
    if (_swapDomainCache !== undefined) return _swapDomainCache;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.swap) || null;
    if (bridge && typeof bridge.buildSwapTokenCatalog === 'function' && typeof bridge.evaluateSwapButtonState === 'function') return (_swapDomainCache = bridge);
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.buildSwapTokenCatalog === 'function' && typeof fw.evaluateSwapButtonState === 'function') return (_swapDomainCache = fw);
    const merged = {};
    _SWAP_DOMAIN_MODULES.forEach((rel) => { const mod = safeRequire(rel); if (mod) Object.assign(merged, mod); });
    return (_swapDomainCache = typeof merged.buildSwapTokenCatalog === 'function' ? merged : {});
  }
  function getSwapControllers() {
    if (_swapCtrlCache !== undefined) return _swapCtrlCache;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.swap) || null;
    if (bridge && typeof bridge.createSwapQuoteController === 'function' && typeof bridge.createSwapOrderController === 'function' && typeof bridge.resolveCachedSwapCatalog === 'function') return (_swapCtrlCache = bridge);
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.createSwapQuoteController === 'function' && typeof fw.createSwapOrderController === 'function' && typeof fw.resolveCachedSwapCatalog === 'function') return (_swapCtrlCache = fw);
    const merged = {};
    ['./domain/swap/catalog-controller.mjs', './domain/swap/quote-controller.mjs', './domain/swap/order-controller.mjs'].forEach((rel) => {
      const mod = safeRequire(rel); if (mod) Object.assign(merged, mod);
    });
    return (_swapCtrlCache = merged);
  }
  function getSwapTokenCatalog() {
    const st = getState(), tokens = getTokens();
    return getSwapControllers().resolveCachedSwapCatalog(_swapCatalogCacheState, {
      coreTokens: tokens.UNIFIED_CORE_TOKENS || [], prlPrice: getSymbolPrice('PRL'),
      dexTokens: Object.values(tokens.DEX_CHAIN_TOKENS || {}).flat(), dynamicTokens: st.dynamicSolTokens || [], liveTokens: st.liveTokens || []
    });
  }
  function resolveSwapToken(assetId, fallbackIdx = 0) { return getSwapDomain().findSwapCatalogToken(getSwapTokenCatalog(), assetId, fallbackIdx); }
  function getSwapTokenAvailableBalance(token) {
    const wallet = getState().getActiveWallet();
    return (!wallet || !token) ? null : getWalletNativeBalanceForToken(wallet, token.blockchain, token.symbol, token.contractAddress);
  }
  function isSameChainContractSwap(fromToken, toToken) { return getSwapDomain().isSameChainContractSwap(fromToken, toToken, EVM_CHAIN_KEYS); }
  function isPrlSwapToken(tok) { return getSwapDomain().isPrlSwapToken(tok); }
  function isSwapOriginSupported(token) { return getSwapDomain().isSwapOriginSupported(token, EVM_CHAIN_KEYS); }
  const SWAP_LIVE_GAS_TTL_MS = 15_000;
  function getSwapExecutionModule() {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.getTargetChainGasReserveInfo === 'function') return fw;
    const mod = safeRequire('./domain/swap/execution.mjs');
    return mod && typeof mod.getTargetChainGasReserveInfo === 'function' ? mod : null;
  }
  function getSwapExecutionBridge() {
    const mod = getSwapExecutionModule();
    if (!mod) throw new Error('Swap execution Domain module unavailable (src/domain/swap/execution.mjs)');
    return mod;
  }
  function getSwapExecutionDeps() {
    const contracts = getContracts(), intents = getIntents();
    return {
      evmChainKeys: EVM_CHAIN_KEYS, destGasTtlMs: SWAP_LIVE_GAS_TTL_MS, now: () => Date.now(),
      gasBuffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {}, t,
      fromBaseUnits: intents && typeof intents.fromBaseUnits === 'function' ? (r, d) => intents.fromBaseUnits(r, d) : null,
      getDestDexLiveGas: () => (getState().swap && getState().swap._destDexLiveGas) || null,
      isNativeSwapToken: isSwapTokenNative, isSameChainContractSwap, isPrlSwapToken, isDirectOneClickQuote,
      buildLiveGasCacheKey: buildSwapLiveGasCacheKey, getFreshLiveGas: getFreshSwapLiveGas, resolveNearPlan: resolveSwapNearGasRequirementPlan
    };
  }
  function resolveSwapNearRouteNeeds(opts = {}) { return getSwapDomain().resolveSwapNearRouteNeeds(opts, getSwapExecutionDeps()); }
  function buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken = null, toToken = null, quoteData = null) { return getSwapDomain().buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData, getSwapExecutionDeps()); }
  function getFreshSwapLiveGas(cacheKey) {
    const c = getState().swap && getState().swap._liveGas;
    return (c && c.key === cacheKey && (Date.now() - c.ts) < SWAP_LIVE_GAS_TTL_MS && c.data) ? c.data : null;
  }
  function resolveSwapNearGasRequirementPlan(opts = {}) { return getSwapDomain().resolveSwapNearGasRequirementPlan(opts, getSwapExecutionDeps()); }
  function validateSwapNearGasRequirement(options = {}) { return getSwapExecutionBridge().validateSwapNearGasRequirement(options, getSwapExecutionDeps()); }
  function resolveWalletEvmAddress(wallet) {
    if (!wallet) return '';
    const contracts = getContracts();
    if (contracts && typeof contracts.resolveWalletEvmSender === 'function') return contracts.resolveWalletEvmSender(wallet) || '';
    return wallet.evmPrivateKey ? (wallet.evmAddress || wallet.mpcEvmAddress || '') : (wallet.mpcEvmAddress || wallet.evmAddress || '');
  }
  function getWalletDefaultRecipientForChain(wallet, blockchain) { return getSwapDomain().resolveDefaultRecipientForChain(wallet, blockchain, { resolveEvmAddress: resolveWalletEvmAddress }); }
  function getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode = 'auto', quoteData = null) { return getSwapExecutionBridge().getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode, quoteData, getSwapExecutionDeps()); }
  function computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride = null) { return getSwapExecutionBridge().computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride, getSwapExecutionDeps()); }
  function updateSwapDetailsSummary() {
    const sumEl = $('swap-details-summary');
    if (sumEl) sumEl.textContent = `${t('滑点', 'Slippage')} ${(Number(getState().swap.slippageBps || 100) / 100).toString()}%`;
  }
  function toggleSwapDetails() {
    const body = $('swap-details-body'), btn = $('swap-details-toggle');
    if (body && btn) btn.setAttribute('aria-expanded', body.classList.toggle('hidden') ? 'false' : 'true');
  }
  function renderSwapGasReserveRow(wallet, fromToken, toToken) {
    const view = getSwapControllers().buildSwapGasReserveView({ wallet, fromToken, toToken, swapState: getState().swap }, { t, getGasReserveInfo: getTargetChainGasReserveInfo });
    if ($('swap-details-summary')) $('swap-details-summary').textContent = view.summaryText;
    const row = $('swap-gas-reserve-row');
    if (!row) return;
    row.classList.toggle('hidden', !view.showSelector);
    if (!view.showSelector) return;
    if ($('swap-gas-reserve-label')) $('swap-gas-reserve-label').textContent = view.labelText;
    const autoBtn = row.querySelector('[data-gas-mode="auto"]'), extraBtn = row.querySelector('[data-gas-mode="extra"]');
    if (autoBtn) autoBtn.textContent = view.autoText;
    if (extraBtn) extraBtn.textContent = view.extraText;
    row.querySelectorAll('[data-gas-mode]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-gas-mode') === view.activeMode));
  }
  function setSwapGasReserveMode(mode) {
    const st = getState();
    st.swap.gasReserveMode = mode === 'extra' ? 'extra' : 'auto';
    const wallet = st.getActiveWallet(), fromToken = resolveSwapToken(st.swap.fromAssetId, 0), toToken = resolveSwapToken(st.swap.toAssetId, 1);
    renderSwapGasReserveRow(wallet, fromToken, toToken);
    const netUpdate = getSwapControllers().computeGasReserveNetUpdate(
      { wallet, fromToken, toToken, gasReserveMode: st.swap.gasReserveMode, quoteData: st.swap.quoteData },
      { getGasReserveInfo: getTargetChainGasReserveInfo, computeNetOut: computeNetSwapOutput, formatBal, formatUsd, getTokenUnitPrice }
    );
    if (netUpdate) {
      st.swap.amountOut = netUpdate.amountOut; st.swap._usdOutVal = netUpdate.usdOutVal;
      if ($('swap-amount-out')) $('swap-amount-out').value = netUpdate.amountOut;
      if ($('swap-usd-out')) $('swap-usd-out').textContent = netUpdate.usdOutText;
    }
    updateSwapPrimaryButtonState();
  }
  function isSwapTokenNative(tok) { return getSwapDomain().isSwapTokenNative(tok); }
  function isDirectOneClickQuote(quoteData) { return getSwapDomain().isOneClickBestQuote(quoteData); }
  function isCustomThirdPartySwapRecipient(wallet, toToken) {
    return getSwapControllers().isCustomThirdPartySwapRecipient(wallet, toToken, getState().swap.recipientAddress || '', { getDefaultRecipient: getWalletDefaultRecipientForChain });
  }
  function doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData = null) {
    const intents = getIntents();
    return getSwapControllers().doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData, {
      evmChainKeys: EVM_CHAIN_KEYS,
      resolveOneClickAssetId: intents && typeof intents.resolveOneClickAssetId === 'function' ? (tok, bc) => intents.resolveOneClickAssetId(tok, bc) : null
    });
  }
  function syncSwapRecipientInputState(wallet, fromToken, toToken, quoteData = null, opts = {}) {
    const st = getState(), recInput = $('swap-recipient-input'), contactsBtn = $('swap-recipient-contacts-btn');
    if (!recInput) return false;
    const intents = getIntents();
    const plan = getSwapControllers().planSwapRecipientInputState(
      { wallet, fromToken, toToken, quoteData, recipientAddress: st.swap.recipientAddress || '', opts },
      { evmChainKeys: EVM_CHAIN_KEYS, getDefaultRecipient: getWalletDefaultRecipientForChain, resolveOneClickAssetId: intents && typeof intents.resolveOneClickAssetId === 'function' ? (tok, bc) => intents.resolveOneClickAssetId(tok, bc) : null }
    );
    if (plan.autoFill) st.swap.recipientAddress = plan.nextRecipientAddress;
    recInput.disabled = plan.locked;
    if (contactsBtn) contactsBtn.disabled = plan.locked;
    if ((typeof document !== 'undefined' ? document.activeElement : null) !== recInput) recInput.value = plan.displayValue;
    return plan.locked;
  }
  function computeSwapPriceImpact(usdIn, usdOut) { return getSwapDomain().computeSwapPriceImpact(usdIn, usdOut); }
  function updateSwapPriceImpactUI() {
    const st = getState(), banner = $('swap-price-impact-banner');
    if (!banner) return null;
    const view = getSwapControllers().buildSwapPriceImpactView(
      { hasQuote: Boolean(st.swap.quoteData && Number(st.swap.amountOut) > 0), usdInVal: st.swap._usdInVal, usdOutVal: st.swap._usdOutVal },
      { t, formatUsd }
    );
    banner.classList.toggle('hidden', !view.warn);
    banner.classList.toggle('is-critical', Boolean(view.warn && view.isCritical));
    banner.classList.toggle('is-high', Boolean(view.warn && !view.isCritical));
    banner.textContent = view.message;
    return view.impact;
  }
  function updateSwapUsdEstimates() {
    const st = getState();
    const plan = getSwapControllers().computeSwapUsdEstimatesPlan(
      { swapState: st.swap, wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1) },
      { formatUsd, getTokenUnitPrice, getGasReserveInfo: getTargetChainGasReserveInfo, computeNetOut: computeNetSwapOutput }
    );
    st.swap._usdInVal = plan.usdInVal;
    if ($('swap-usd-in')) $('swap-usd-in').textContent = plan.usdInText;
    if (plan.updateUsdOut) { st.swap._usdOutVal = plan.usdOutVal; if ($('swap-usd-out')) $('swap-usd-out').textContent = plan.usdOutText; }
  }
