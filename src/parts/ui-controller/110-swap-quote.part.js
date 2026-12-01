  // ==================== C3-SWAP-EXEC：Domain 桥 ====================
  let _swapPlanDomainCache;
  const _swapDomainWarned = {};
  function getSwapPlanDomain() {
    if (_swapPlanDomainCache !== undefined) return _swapPlanDomainCache;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.buildSwapQuoteView === 'function') return (_swapPlanDomainCache = fw);
    const merged = {};
    _SWAP_DOMAIN_MODULES.forEach((rel) => { const mod = safeRequire(rel); if (mod) Object.assign(merged, mod); });
    return (_swapPlanDomainCache = typeof merged.buildSwapQuoteView === 'function' ? merged : null);
  }
  function warnSwapDomainFallback(feature) {
    if (_swapDomainWarned[feature]) return;
    _swapDomainWarned[feature] = true;
    console.warn(`[swap] Domain ${feature} unavailable; using legacy fallback`);
  }
  let _swapQuoteCtrl = null;
  let _swapMaxSeq = 0;
  function getSwapQuoteCtrl() {
    if (_swapQuoteCtrl) return _swapQuoteCtrl;
    _swapQuoteCtrl = getSwapControllers().createSwapQuoteController({
      getSwapState: () => getState().swap, getWallet: () => getState().getActiveWallet(),
      resolveTokens: () => ({ fromToken: resolveSwapToken(getState().swap.fromAssetId, 0), toToken: resolveSwapToken(getState().swap.toAssetId, 1) }),
      isSameChainContractSwap, isOriginSupported: isSwapOriginSupported, isTokenNative: isSwapTokenNative,
      toBaseUnits: (...a) => getIntents().toBaseUnits(...a), fromBaseUnits: (...a) => getIntents().fromBaseUnits(...a),
      buildLiveGasCacheKey: buildSwapLiveGasCacheKey, getFreshLiveGas: getFreshSwapLiveGas, getGasReserveInfo: getTargetChainGasReserveInfo,
      prefetchFromGas: prefetchSwapLiveGasAsync, prefetchDestGas: prefetchDestDexLiveGasAsync,
      getTokenUnitPrice, formatBal, formatUsd, t, toUserFriendlyError, getPlanDomain: getSwapPlanDomain, warnFallback: warnSwapDomainFallback,
      resolveWalletEvmAddress, isCustomThirdPartySwapRecipient, getDefaultRecipient: getWalletDefaultRecipientForChain, doesSwapRouteRequireSelfRecipient,
      quoteSolanaJupiterSwap: (a) => getContracts().quoteSolanaJupiterSwap(a), quoteEvmDexSwap: (a) => getContracts().quoteEvmDexSwap(a),
      quoteCrossChainWithDexRelay: (a) => { const w = getState().getActiveWallet(); return getIntents().quoteCrossChainWithDexRelay({ ...a, nearPrivateSeedHex: w ? w.nearPrivateSeedHex : undefined }); },
      onUpdateUsdEstimates: updateSwapUsdEstimates, onResetDisplay: resetSwapQuoteDisplay, onUpdateButton: updateSwapPrimaryButtonState, onSetError: setSwapError,
      onQuotingStart: () => { renderSwapRouteDisplay('--', true, ''); updateSwapPrimaryButtonState(); },
      onFallbackUsdOut: (txt) => { if ($('swap-usd-out')) $('swap-usd-out').textContent = txt; },
      onRenderQuoteView: ({ view, quoteSource, quoteData, wallet, fromToken, toToken }) => {
        if ($('swap-amount-out')) $('swap-amount-out').value = view.amountOutText;
        renderSwapRouteDisplay(quoteSource, false, '');
        if ($('swap-auto-route-badge')) $('swap-auto-route-badge').textContent = $('swap-auto-route-badge').title = quoteSource;
        if ($('swap-quote-fee')) $('swap-quote-fee').textContent = view.feeText;
        renderSwapRateDisplay(fromToken, toToken, view.rateOutPerIn);
        if ($('swap-usd-in')) $('swap-usd-in').textContent = view.usdInText;
        if ($('swap-usd-out')) $('swap-usd-out').textContent = view.usdOutText;
        syncSwapRecipientInputState(wallet, fromToken, toToken, quoteData);
        renderSwapGasReserveRow(wallet, fromToken, toToken);
        updateSwapPrimaryButtonState();
      },
      onClearForm: () => { resetFormFields(['swap-amount-in'], getState().swap, { amountIn: '', _lastError: '' }); resetSwapQuoteDisplay(); updateSwapPrimaryButtonState(); },
      onAfterFlip: () => { const st = getState(); resetFormFields(['swap-amount-in'], st.swap, { amountIn: '' }); if (typeof st.saveSwapPair === 'function') st.saveSwapPair(); setSwapError(''); resetSwapQuoteDisplay(); renderSwapView(); }
    });
    return _swapQuoteCtrl;
  }
  function renderSwapView() {
    const st = getState(), tokens = getTokens(), wallet = st.getActiveWallet();
    if (!wallet) return;
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0), toToken = resolveSwapToken(st.swap.toAssetId, 1);
    if (fromToken) st.swap.fromAssetId = fromToken.assetId;
    if (toToken) st.swap.toAssetId = toToken.assetId;
    const model = getSwapControllers().buildSwapRenderModel(
      { swapState: st.swap, fromToken, toToken, sameChainDex: isSameChainContractSwap(fromToken, toToken), planDomain: getSwapPlanDomain(), warnFallback: warnSwapDomainFallback },
      { t, formatBal, formatTokenPrice, getTokenUnitPrice, getAvailableBalance: getSwapTokenAvailableBalance, shortNameOf: (bc) => (tokens.getChainMeta(bc) || {}).shortName }
    );
    ['swap-amount-in', 'swap-from-token-btn', 'swap-to-token-btn'].forEach((id) => { if ($(id)) $(id).disabled = model.isExec; });
    const errBanner = $('swap-error-banner');
    if (errBanner) { errBanner.classList.add('hidden'); errBanner.textContent = ''; }
    [['swap-from-token-btn', fromToken], ['swap-to-token-btn', toToken]].forEach(([elId, tok]) => {
      const btn = $(elId);
      if (btn && tok) btn.innerHTML = `${tokens.renderTokenIconWithBadge(tok, 24, true)}<span>${escapeHtml(tok.symbol)}</span><span style="opacity:0.55;font-size:10px;">▾</span>`;
    });
    if ($('swap-from-balance')) $('swap-from-balance').textContent = model.fromBalText;
    if ($('swap-to-balance')) $('swap-to-balance').textContent = model.toBalText;
    if ($('swap-from-net-label')) $('swap-from-net-label').textContent = model.fromNetLabel;
    if ($('swap-to-net-label')) $('swap-to-net-label').textContent = model.toNetLabel;
    renderSwapRateDisplay(fromToken, toToken);
    const routeBadge = $('swap-auto-route-badge');
    if (routeBadge && fromToken && toToken) { routeBadge.textContent = model.routeBadgeText; routeBadge.title = model.routeBadgeText || ''; }
    syncSwapRecipientInputState(wallet, fromToken, toToken, st.swap.quoteData || null, { autoFillDefault: model.pairChanged });
    const amtInp = $('swap-amount-in');
    if (amtInp && amtInp.value !== String(st.swap.amountIn || '')) amtInp.value = st.swap.amountIn || '';
    if ($('swap-amount-out')) $('swap-amount-out').value = st.swap.amountOut || '';
    renderSwapGasReserveRow(wallet, fromToken, toToken);
    updateSwapUsdEstimates();
    updateSwapPrimaryButtonState();
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#swap-quote-meta [data-bps]').forEach((b) => b.classList.toggle('active', Number(b.getAttribute('data-bps')) === Number(st.swap.slippageBps)));
    }
    renderSwapOrderCard();
    if (typeof renderSwapHistoryCard === 'function') renderSwapHistoryCard();
    if (isSwapTokenNative(fromToken)) prefetchSwapLiveGasAsync(false).catch(() => {});
    if (st.swap.panelMode === 'limit') renderLimitOrderView();
  }
  function setSwapSlippage(bps) { const st = getState(); st.swap.slippageBps = getSwapDomain().normalizeSwapSlippageBps(bps); renderSwapView(); if (st.swap.amountIn) scheduleSwapQuote(); }
  function handleSwapRecipientInput() { const st = getState(); st.swap.recipientAddress = ($('swap-recipient-input')?.value || '').trim(); if (Number(st.swap.amountIn) > 0) scheduleSwapQuote(); }
  function renderSwapRouteDisplay(routeText = '--', quoting = false, errorText = '') {
    const routeEl = $('swap-quote-route');
    if (!routeEl) return;
    const fw = getNearCAFramework();
    if (fw && typeof fw.mountSwapRouteInfoPanel === 'function') { fw.mountSwapRouteInfoPanel(routeEl, { routeText, quoting, errorText, isEn: getState().lang === 'en' }); return; }
    routeEl.textContent = errorText || (quoting ? t('多池比价中...', 'Comparing pools...') : (routeText || '--'));
  }
  function resetSwapQuoteDisplay() {
    const st = getState();
    Object.assign(st.swap, getSwapDomain().buildSwapQuoteClearedPatch());
    if ($('swap-amount-out')) $('swap-amount-out').value = '';
    renderSwapRouteDisplay('--', false, '');
    if ($('swap-quote-fee')) $('swap-quote-fee').textContent = '--';
    if ($('swap-usd-out')) $('swap-usd-out').textContent = '--';
    const wallet = st.getActiveWallet(), fromToken = resolveSwapToken(st.swap.fromAssetId, 0), toToken = resolveSwapToken(st.swap.toAssetId, 1);
    renderSwapRateDisplay(fromToken, toToken, null);
    if (wallet && fromToken && toToken) { syncSwapRecipientInputState(wallet, fromToken, toToken, null); renderSwapGasReserveRow(wallet, fromToken, toToken); }
    updateSwapUsdEstimates();
  }
  function handleSwapAmountInput(opts = {}) {
    const st = getState(), amtEl = $('swap-amount-in');
    Object.assign(st.swap, getSwapDomain().planSwapAmountInput({ rawInput: amtEl ? amtEl.value : st.swap.amountIn, preserveMaxSweep: Boolean(opts && opts.preserveMaxSweep) }));
    resetSwapQuoteDisplay(); updateSwapPrimaryButtonState(); scheduleSwapQuote();
  }
  async function setSwapMaxAmount() {
    const st = getState(), contracts = getContracts();
    return getSwapControllers().executeSetSwapMaxAmount(
      { swapState: st.swap, wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1), nextMaxSeq: () => ++_swapMaxSeq },
      {
        getAvailableBalance: getSwapTokenAvailableBalance, isTokenNative: isSwapTokenNative, getRawBaseUnits: getWalletTokenRawBaseUnits,
        formatMaxDecimalString, prefetchLiveGas: prefetchSwapLiveGasAsync,
        resolveCurrentTokens: () => ({ fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1) }),
        getCurrentMaxSeq: () => _swapMaxSeq, resolveEffectiveGasPlan: resolveEffectiveSwapGasPlan, scaleLiveGasUnits: scaleSwapLiveGasUnits,
        fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (r, d) => contracts.fromBaseUnits(r, d) : null, computeExactMaxSpendable,
        onApplyMax: (amountIn, isMaxSweep) => { const amtEl = $('swap-amount-in'); if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) amtEl.value = amountIn; handleSwapAmountInput({ preserveMaxSweep: isMaxSweep }); }
      }
    );
  }
  function cancelPendingSwapQuote() { getSwapQuoteCtrl().cancelPendingQuote(); }
  function clearSwapAmountAndQuote() { getSwapQuoteCtrl().clearAmountAndQuote(); }
  function flipSwapTokens() { getSwapQuoteCtrl().flipTokens(); }
  function scheduleSwapQuote() { getSwapQuoteCtrl().scheduleQuote(); }
  function setSwapError(msg) {
    const st = getState(), el = $('swap-error-banner'), routeEl = $('swap-quote-route');
    const text = msg ? toUserFriendlyError(msg, '暂无可用报价，请稍后重试', 'No quote available. Please try again.') : '';
    if (el) { el.textContent = text; el.classList.toggle('hidden', !text); }
    st.swap._lastError = text;
    if (text && routeEl && (!routeEl.textContent || routeEl.textContent === '--' || routeEl.textContent.includes('比价') || routeEl.textContent.includes('Comparing'))) renderSwapRouteDisplay('--', false, text);
    updateSwapPrimaryButtonState();
  }
  async function fetchLiveSwapQuoteAsync() { return getSwapQuoteCtrl().fetchLiveQuote(); }
