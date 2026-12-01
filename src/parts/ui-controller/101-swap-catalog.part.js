  function getNearCAFramework() {
    return (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
  }
  function floorToDecimals(val, decimals = 6) {
    const fw = getNearCAFramework();
    return fw && typeof fw.floorToDecimals === 'function' ? fw.floorToDecimals(val, decimals) : 0;
  }
  function formatMaxDecimalString(amountNum, decimals = 6, rawBaseUnits = null) {
    const fw = getNearCAFramework();
    return fw && typeof fw.formatMaxDecimalString === 'function' ? fw.formatMaxDecimalString(amountNum, decimals, rawBaseUnits, getContracts()) : '0';
  }
  function getWalletTokenRawBaseUnits(wallet, chain, contractAddress) {
    return getSwapControllers().getWalletTokenRawBaseUnits(wallet, chain, contractAddress);
  }
  function computeExactMaxSpendable(opts = {}) {
    const fw = getNearCAFramework();
    return fw && typeof fw.computeExactMaxSpendable === 'function'
      ? fw.computeExactMaxSpendable({ ...opts, contracts: getContracts() })
      : { maxAmountStr: '0', maxAmountNum: 0, gasReserve: 0 };
  }
  function resolveNativeFeeDeductPlan(opts = {}) {
    const fw = getNearCAFramework();
    return fw && typeof fw.resolveNativeFeeDeductPlan === 'function'
      ? fw.resolveNativeFeeDeductPlan({ ...opts, contracts: getContracts(), getWalletChainNativeBalance: typeof getWalletChainNativeBalance === 'function' ? getWalletChainNativeBalance : null })
      : { mode: 'extra', effectiveAmount: 0, totalInputAmount: 0, gasReserve: 0, maxSpendable: 0, maxSpendableStr: '0', avail: 0 };
  }
  function scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw) { return getSwapDomain().scaleLiveGasUnits(token, liveBalanceRaw, feeRaw); }
  function resolveChainGasSymbol(chain) { return getSwapDomain().resolveChainGasSymbol(chain); }
  function resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode = 'auto', quoteData = null) {
    return getSwapExecutionBridge().resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode, quoteData, getSwapExecutionDeps());
  }
  async function prefetchSwapLiveGasAsync(force = false) {
    const st = getState(), contracts = getContracts();
    return getSwapControllers().prefetchSwapLiveGas(
      { swapState: st.swap, wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1), force, ttlMs: SWAP_LIVE_GAS_TTL_MS },
      {
        isSameChainContractSwap, buildLiveGasCacheKey: buildSwapLiveGasCacheKey,
        estimateLiveNativeGasAsync: contracts && typeof contracts.estimateLiveNativeGasAsync === 'function' ? contracts.estimateLiveNativeGasAsync : null,
        resolveCurrentTokens: () => ({ fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1) }),
        onButtonRefresh: updateSwapPrimaryButtonState
      }
    );
  }
  async function prefetchDestDexLiveGasAsync(force = false) {
    const st = getState(), contracts = getContracts();
    return getSwapControllers().prefetchDestDexLiveGas(
      { swapState: st.swap, wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1), force, ttlMs: SWAP_LIVE_GAS_TTL_MS },
      {
        getGasReserveInfo: getTargetChainGasReserveInfo,
        estimateDestDexGasAsync: contracts && typeof contracts.estimateDestDexGasAsync === 'function' ? contracts.estimateDestDexGasAsync : null,
        resolveCurrentTokens: () => ({ fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1) }),
        onDestGasUpdated: (wallet, curFrom, curTo) => {
          renderSwapGasReserveRow(wallet, curFrom, curTo);
          const netUpdate = getSwapControllers().computeGasReserveNetUpdate(
            { wallet, fromToken: curFrom, toToken: curTo, gasReserveMode: st.swap.gasReserveMode || 'auto', quoteData: st.swap.quoteData },
            { getGasReserveInfo: getTargetChainGasReserveInfo, computeNetOut: computeNetSwapOutput, formatBal, formatUsd, getTokenUnitPrice }
          );
          if (netUpdate) {
            st.swap.amountOut = netUpdate.amountOut; st.swap._usdOutVal = netUpdate.usdOutVal;
            if ($('swap-amount-out')) $('swap-amount-out').value = netUpdate.amountOut;
            if ($('swap-usd-out')) $('swap-usd-out').textContent = netUpdate.usdOutText;
          }
          updateSwapPrimaryButtonState();
        }
      }
    );
  }
  function isSwapMaxSweepActive(st, fromToken, amtStr) { return getSwapDomain().isSwapMaxSweepActive(st && st.swap ? st.swap : st, fromToken, amtStr); }
  async function reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, amtStr, quoteData = null, forceRefresh = false } = {}) {
    const st = getState(), contracts = getContracts();
    return getSwapControllers().reconcileSwapLiveGasBeforeSign(
      { swapState: st.swap, wallet, fromToken, toToken, amtStr, quoteData, forceRefresh, ttlMs: SWAP_LIVE_GAS_TTL_MS },
      {
        t, formatBal, isSameChainContractSwap, resolveEffectiveGasPlan: resolveEffectiveSwapGasPlan, buildLiveGasCacheKey: buildSwapLiveGasCacheKey,
        getAvailable: (tok, w) => getWalletNativeBalanceForToken(w, tok.blockchain, tok.symbol, tok.contractAddress),
        prefetchLiveGas: prefetchSwapLiveGasAsync,
        fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (r, d) => contracts.fromBaseUnits(r, d) : null,
        resolveFeePlan: resolveNativeFeeDeductPlan, resolveNearGasPlan: resolveSwapNearGasRequirementPlan, onButtonRefresh: updateSwapPrimaryButtonState,
        onTrimmedAmount: (val) => { const amtEl = $('swap-amount-in'); if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) amtEl.value = val; }
      }
    );
  }
  function resolveSwapLiveBalance({ wallet, fromToken, gasPlan, isNative, avail }) {
    const contracts = getContracts();
    return getSwapControllers().resolveSwapLiveBalance(
      { wallet: wallet || getState().getActiveWallet(), fromToken, gasPlan, isNative, avail },
      { fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (raw, dec) => contracts.fromBaseUnits(raw, dec) : null }
    );
  }
  function getSwapButtonDeps() {
    const contracts = getContracts();
    return {
      t, evmChainKeys: EVM_CHAIN_KEYS, formatAmount: (val, d) => formatBal(val, d == null ? 6 : d),
      getAvailable: (tok, wArg) => { const w = wArg || getState().getActiveWallet(); return (!w || !tok) ? null : getWalletNativeBalanceForToken(w, tok.blockchain, tok.symbol, tok.contractAddress); },
      resolveGasPlan: ({ wallet, fromToken, toToken, gasReserveMode, quoteData }) => resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode || 'auto', quoteData),
      resolveLiveBalance: (args) => resolveSwapLiveBalance(args), resolveFeePlan: (args) => resolveNativeFeeDeductPlan(args),
      getMinNativeGas: (ck) => (contracts && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(ck) : Number((contracts && contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[ck]) || 0)),
      getNativeBalance: (w, ck) => Number((w && w.nativeBalances && w.nativeBalances[ck]) ?? 0),
      validateChainBalance: (args) => { if (contracts && typeof contracts.validateSufficientChainBalance === 'function') contracts.validateSufficientChainBalance(args); },
      validateNearGas: (args) => validateSwapNearGasRequirement(args),
      getGasReserveInfo: (w, f, to, m, q) => getTargetChainGasReserveInfo(w, f, to, m || 'auto', q),
      computeNetOut: (q, to, info, ov) => computeNetSwapOutput(q, to, info, ov)
    };
  }
  function evaluateSwapButtonState(opts = {}) { return getSwapDomain().evaluateSwapButtonState(opts, getSwapButtonDeps()); }
  function updateSwapPrimaryButtonState() {
    const st = getState(), btn = $('btn-execute-swap'), impact = updateSwapPriceImpactUI();
    const plan = getSwapControllers().buildSwapButtonRenderPlan(
      { wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1), swapState: st.swap, impact },
      getSwapButtonDeps()
    );
    const fixBanner = $('swap-gas-fix-banner'), fixText = $('swap-gas-fix-text');
    if (fixBanner) { fixBanner.classList.toggle('hidden', !plan.showFixBanner); if (fixText) fixText.textContent = plan.fixText; }
    if (!btn) return plan.view;
    btn.disabled = Boolean(plan.view.disabled);
    if (btn.classList) { btn.classList.toggle('is-error', Boolean(plan.view.isError)); btn.classList.toggle('is-warning', Boolean(plan.view.isWarning)); }
    btn.textContent = plan.view.text;
    return plan.view;
  }
  function applySwapMaxSpendableFix() {
    const st = getState();
    const plan = getSwapControllers().planSwapMaxSpendableFix(
      { wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1), swapState: st.swap },
      getSwapButtonDeps()
    );
    if (!plan.apply) return;
    Object.assign(st.swap, plan.patch);
    const amtEl = $('swap-amount-in');
    if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) amtEl.value = plan.amountIn;
    $('swap-gas-fix-banner')?.classList.add('hidden');
    handleSwapAmountInput({ preserveMaxSweep: true });
  }
  function isStablecoinSymbol(sym) { return getSwapControllers().isStablecoinSymbol(sym); }
  function renderSwapRateDisplay(fromToken, toToken, rawOutPerIn = null) {
    const rateEl = $('swap-quote-rate');
    if (!rateEl) return '';
    const res = getSwapControllers().buildSwapRateDisplayState(
      { fromToken, toToken, rawOutPerIn, storedRate: getState().swap._quoteRateOutPerIn, rateInverted: Boolean(getState().swap.rateInverted) },
      { formatBal, getTokenUnitPrice }
    );
    rateEl.textContent = res.text;
    return res.text;
  }
  function toggleSwapRateOrientation() {
    const st = getState();
    st.swap.rateInverted = !st.swap.rateInverted;
    renderSwapRateDisplay(resolveSwapToken(st.swap.fromAssetId, 0), resolveSwapToken(st.swap.toAssetId, 1));
  }
