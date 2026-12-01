  function floorToDecimals(val, decimals = 6) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return fw && typeof fw.floorToDecimals === 'function' ? fw.floorToDecimals(val, decimals) : 0;
  }

  function formatMaxDecimalString(amountNum, decimals = 6, rawBaseUnits = null) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return fw && typeof fw.formatMaxDecimalString === 'function'
      ? fw.formatMaxDecimalString(amountNum, decimals, rawBaseUnits, getContracts())
      : '0';
  }

  function getWalletTokenRawBaseUnits(wallet, chain, contractAddress) {
    if (!wallet || !chain || !contractAddress) return null;
    if (String(chain).toLowerCase() === 'near' && wallet.nearNep141Balances) {
      const entry = wallet.nearNep141Balances[String(contractAddress)];
      if (entry && entry.raw !== undefined && /^\d+$/.test(String(entry.raw))) {
        return String(entry.raw);
      }
    }
    return null;
  }

  function computeExactMaxSpendable({
    balance,
    rawBaseUnits = null,
    decimals = 6,
    isNative = false,
    gasReserve = 0,
    exactFeeBaseUnits = null
  } = {}) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return fw && typeof fw.computeExactMaxSpendable === 'function'
      ? fw.computeExactMaxSpendable({
        balance,
        rawBaseUnits,
        decimals,
        isNative,
        gasReserve,
        exactFeeBaseUnits,
        contracts: getContracts()
      })
      : { maxAmountStr: '0', maxAmountNum: 0, gasReserve: 0 };
  }

  /**
   * Resolve single pure-external ("extra") gas validation & exact max-spendable plan.
   * Entered / quoted / broadcasted amount always match 1:1 (1Click EXACT_INPUT safe).
   */
  function resolveNativeFeeDeductPlan({
    wallet,
    chain,
    amount,
    avail,
    isNative = false,
    gasBuffer = null,
    decimals = 6,
    rawBaseUnits = null,
    exactFeeBaseUnits = null
  } = {}) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return fw && typeof fw.resolveNativeFeeDeductPlan === 'function'
      ? fw.resolveNativeFeeDeductPlan({
        wallet,
        chain,
        amount,
        avail,
        isNative,
        gasBuffer,
        decimals,
        rawBaseUnits,
        exactFeeBaseUnits,
        contracts: getContracts(),
        getWalletChainNativeBalance: typeof getWalletChainNativeBalance === 'function' ? getWalletChainNativeBalance : null
      })
      : { mode: 'extra', effectiveAmount: 0, totalInputAmount: 0, gasReserve: 0, maxSpendable: 0, maxSpendableStr: '0', avail: 0 };
  }

  // Arc 18 位 Gas → 6 位代币的取整规则在 Domain（src/domain/swap/amounts.mjs）；这里保留同名薄 delegate。
  function scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw) {
    return getSwapDomain().scaleLiveGasUnits(token, liveBalanceRaw, feeRaw);
  }

  function resolveChainGasSymbol(chain) {
    return getSwapDomain().resolveChainGasSymbol(chain);
  }

  function resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode = 'auto', quoteData = null) {
    return getSwapExecutionBridge().resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode, quoteData, getSwapExecutionDeps());
  }

  async function prefetchSwapLiveGasAsync(force = false) {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    if (!wallet || !fromToken || !contracts || typeof contracts.estimateLiveNativeGasAsync !== 'function') return null;
    if (!isSwapTokenNative(fromToken)) return null;

    const chain = String(fromToken.blockchain || '').toLowerCase();
    const kind = isSameChainContractSwap(fromToken, toToken) ? 'dex_swap' : 'transfer';
    const quoteData = st.swap.quoteData || null;
    const cacheKey = buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData);
    if (!force) {
      const existing = getFreshSwapLiveGas(cacheKey);
      if (existing) return existing;
    }

    const res = await contracts.estimateLiveNativeGasAsync({
      wallet,
      chain,
      kind,
      fromToken,
      toToken,
      quoteData
    }).catch(() => null);
    if (res) {
      const curFrom = resolveSwapToken(st.swap.fromAssetId, 0);
      const curTo = resolveSwapToken(st.swap.toAssetId, 1);
      const curKind = isSameChainContractSwap(curFrom, curTo) ? 'dex_swap' : 'transfer';
      const curKey = buildSwapLiveGasCacheKey(wallet, chain, curKind, curFrom, curTo, st.swap.quoteData || null);
      if (curKey === cacheKey || (curFrom && curFrom.assetId === fromToken.assetId)) {
        st.swap._liveGas = { key: cacheKey, ts: Date.now(), data: res };
        updateSwapPrimaryButtonState();
      }
    }
    return res;
  }

  async function prefetchDestDexLiveGasAsync(force = false) {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    if (!wallet || !fromToken || !toToken || !contracts || typeof contracts.estimateDestDexGasAsync !== 'function') return null;
    const info = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
    if (!info || !info.showSelector || !info.chainKey) return null;

    const destKey = `${info.chainKey}:${info.chainKey === 'sol' ? (info.isNewSolAta ? 1 : 0) : 0}`;
    const cached = st.swap && st.swap._destDexLiveGas;
    if (!force && cached && cached.key === destKey && (Date.now() - cached.ts) < SWAP_LIVE_GAS_TTL_MS && cached.data) {
      return cached.data;
    }

    const res = await contracts.estimateDestDexGasAsync({
      chainKey: info.chainKey,
      wallet,
      isNewSolAta: info.isNewSolAta
    }).catch(() => null);
    if (res && res.isLive) {
      const curFrom = resolveSwapToken(st.swap.fromAssetId, 0);
      const curTo = resolveSwapToken(st.swap.toAssetId, 1);
      const curInfo = getTargetChainGasReserveInfo(wallet, curFrom, curTo, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
      const curDestKey = curInfo && curInfo.chainKey ? `${curInfo.chainKey}:${curInfo.chainKey === 'sol' ? (curInfo.isNewSolAta ? 1 : 0) : 0}` : '';
      if (curDestKey === destKey) {
        st.swap._destDexLiveGas = { key: destKey, ts: Date.now(), data: res };
        renderSwapGasReserveRow(wallet, curFrom, curTo);
        if (st.swap.quoteData && curFrom && curTo) {
          const updatedInfo = getTargetChainGasReserveInfo(wallet, curFrom, curTo, st.swap.gasReserveMode || 'auto', st.swap.quoteData);
          const { netOutNum, ratio } = computeNetSwapOutput(st.swap.quoteData, curTo, updatedInfo);
          const amtOutText = formatBal(netOutNum, 6);
          st.swap.amountOut = amtOutText;
          if ($('swap-amount-out')) $('swap-amount-out').value = amtOutText;
          const outPrice = getTokenUnitPrice(curTo);
          const numUsdOut = st.swap.quoteData.amountOutUsd && Number(st.swap.quoteData.amountOutUsd) > 0
            ? Number(st.swap.quoteData.amountOutUsd) * ratio
            : (outPrice !== null && Number.isFinite(netOutNum) ? netOutNum * outPrice : null);
          st.swap._usdOutVal = numUsdOut;
          if ($('swap-usd-out')) $('swap-usd-out').textContent = numUsdOut !== null ? formatUsd(numUsdOut) : '--';
        }
        updateSwapPrimaryButtonState();
      }
    }
    return res;
  }

  function isSwapMaxSweepActive(st, fromToken, amtStr) {
    return getSwapDomain().isSwapMaxSweepActive(st && st.swap ? st.swap : st, fromToken, amtStr);
  }

  async function reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, amtStr, quoteData = null, forceRefresh = false } = {}) {
    const st = getState();
    const contracts = getContracts();
    const isNative = Boolean(fromToken && isSwapTokenNative(fromToken));
    const prePlan = resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, (st.swap && st.swap.gasReserveMode) || 'auto', quoteData);
    if (!wallet || !fromToken || !isNative) {
      return { ok: true, trimmed: false, amtStr: String(amtStr || ''), amt: Number(amtStr || 0), gasPlan: prePlan };
    }

    const chain = String(fromToken.blockchain || '').toLowerCase();
    const kind = isSameChainContractSwap(fromToken, toToken) ? 'dex_swap' : 'transfer';
    const cacheKey = buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData);
    const cached = st.swap && st.swap._liveGas;
    const hadSameKeyCache = Boolean(cached && cached.key === cacheKey && cached.data);
    const isFresh = Boolean(hadSameKeyCache && (Date.now() - cached.ts) < SWAP_LIVE_GAS_TTL_MS);
    const isMax = isSwapMaxSweepActive(st, fromToken, amtStr);
    const availBase = getWalletNativeBalanceForToken(wallet, fromToken.blockchain, fromToken.symbol, fromToken.contractAddress) ?? 0;
    const amt = Number(amtStr || 0);
    const prevGas = Number(prePlan.gasBuffer || 0);
    const isTight = Number.isFinite(amt) && amt > 0 && (amt + prevGas * 1.5 >= availBase - 1e-12);

    if (!isFresh && (forceRefresh || isMax || hadSameKeyCache || isTight)) {
      await prefetchSwapLiveGasAsync(true).catch(() => null);
    }

    const newPlan = resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, (st.swap && st.swap.gasReserveMode) || 'auto', quoteData);
    const arcScaled = scaleSwapLiveGasUnits(fromToken, newPlan.liveGas && newPlan.liveGas.liveBalanceBaseUnits, newPlan.exactFeeBaseUnits);
    let effectiveAvail = availBase;
    let checkedRawUnits = arcScaled && arcScaled.balanceUnits ? arcScaled.balanceUnits : null;
    if (checkedRawUnits && contracts && typeof contracts.fromBaseUnits === 'function') {
      const liveNum = Number(contracts.fromBaseUnits(checkedRawUnits, fromToken.decimals || 18));
      if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= effectiveAvail + 1e-12) {
        effectiveAvail = liveNum;
      } else {
        checkedRawUnits = null;
      }
    }

    const feePlan = resolveNativeFeeDeductPlan({
      wallet,
      chain: fromToken.blockchain,
      amount: amt,
      avail: effectiveAvail,
      isNative: true,
      gasBuffer: newPlan.gasBuffer,
      decimals: fromToken.decimals || 6,
      rawBaseUnits: checkedRawUnits,
      exactFeeBaseUnits: arcScaled ? arcScaled.feeUnits : newPlan.exactFeeBaseUnits
    });
    const nearReq = chain === 'near'
      ? resolveSwapNearGasRequirementPlan({ wallet, fromToken, toToken, quoteData, amountIn: amt })
      : { requiredNear: 0, availNearForGas: 0 };
    const nearGasShort = Boolean(nearReq.requiredNear > 0 && nearReq.availNearForGas + 1e-12 < nearReq.requiredNear);

    if (feePlan.mode !== 'insufficient_gas' && !nearGasShort) {
      return {
        ok: true,
        trimmed: false,
        amtStr: String(amtStr),
        amt,
        gasPlan: newPlan,
        effectiveAvail
      };
    }

    const newGas = Number(newPlan.gasBuffer || nearReq.requiredNear || 0);
    const gasSym = resolveChainGasSymbol(chain);
    if (!isMax) {
      updateSwapPrimaryButtonState();
      return {
        ok: false,
        trimmed: false,
        reason: 'insufficient_gas',
        gasPlan: newPlan,
        error: t(
          `${gasSym} 网络 Gas 上涨（需约 ${formatBal(newGas, 6)} ${gasSym}），当前金额会导致余额不足，请减少数量或使用全部(Max)`,
          `${gasSym} network gas increased (~${formatBal(newGas, 6)} ${gasSym} needed). Reduce amount or tap Max.`
        )
      };
    }

    const maxOutNum = Number(feePlan.maxSpendable || 0);
    const deficit = Math.max(0, amt - maxOutNum);
    const ratioOk = !(prevGas > 0 && newGas > prevGas * 3 && deficit > amt * 0.01);
    const magOk = (deficit <= amt * 0.05) || (prevGas > 0 && deficit <= prevGas * 0.5);
    if (maxOutNum > 0 && feePlan.maxSpendableStr && feePlan.maxSpendableStr !== '0' && magOk && ratioOk) {
      st.swap.amountIn = feePlan.maxSpendableStr;
      st.swap._maxSweepAmount = feePlan.maxSpendableStr;
      const amtEl = $('swap-amount-in');
      if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) {
        amtEl.value = feePlan.maxSpendableStr;
      }
      updateSwapPrimaryButtonState();
      return {
        ok: true,
        trimmed: true,
        amtStr: feePlan.maxSpendableStr,
        amt: Number(feePlan.maxSpendableStr),
        gasPlan: newPlan,
        effectiveAvail,
        toastMsg: t(
          `Gas 略有上涨，已自动将兑换数量微调为 ${feePlan.maxSpendableStr} ${fromToken.symbol}`,
          `Gas increased slightly; auto-adjusted amount to ${feePlan.maxSpendableStr} ${fromToken.symbol}`
        )
      };
    }

    updateSwapPrimaryButtonState();
    return {
      ok: false,
      trimmed: false,
      reason: 'gas_spike_too_large',
      gasPlan: newPlan,
      error: maxOutNum <= 0
        ? t(`当前 ${gasSym} Gas 暴涨（需约 ${formatBal(newGas, 6)} ${gasSym}），余额已不足支付手续费`, `${gasSym} gas spiked (~${formatBal(newGas, 6)} ${gasSym}); balance cannot cover fee`)
        : t(`当前 ${gasSym} Gas 突然大幅上涨（需约 ${formatBal(newGas, 6)} ${gasSym}），已超出自动微调范围，请重新确认金额`, `${gasSym} gas spiked sharply (~${formatBal(newGas, 6)} ${gasSym}), exceeding safe auto-trim limit. Please re-confirm amount.`)
    };
  }

  // 实时余额取小 / 主体校验顺序在 Domain；这里只补旧分片作用域的钱包与合约能力。
  function resolveSwapLiveBalance({ wallet, fromToken, gasPlan, isNative, avail }) {
    const domain = getSwapDomain();
    const activeWallet = wallet || getState().getActiveWallet();
    if (!isNative) {
      return { available: avail, rawBaseUnits: getWalletTokenRawBaseUnits(activeWallet, fromToken.blockchain, fromToken.contractAddress) || null };
    }
    const contracts = getContracts();
    const arcScaled = domain.scaleLiveGasUnits(
      fromToken,
      gasPlan && gasPlan.liveGas ? gasPlan.liveGas.liveBalanceBaseUnits : null,
      gasPlan ? gasPlan.exactFeeBaseUnits : null
    );
    const rawUnits = arcScaled && arcScaled.balanceUnits ? arcScaled.balanceUnits : null;
    const clamped = domain.resolveEffectiveAvailableBalance({
      available: avail,
      rawBaseUnits: rawUnits,
      decimals: fromToken.decimals || 18,
      fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function'
        ? (raw, dec) => contracts.fromBaseUnits(raw, dec)
        : null
    });
    return Object.assign(clamped, { feeBaseUnits: arcScaled ? arcScaled.feeUnits : (gasPlan ? gasPlan.exactFeeBaseUnits : null) });
  }

  function getSwapButtonDeps() {
    const contracts = getContracts();
    return {
      t,
      evmChainKeys: EVM_CHAIN_KEYS,
      formatAmount: (val, decimals) => formatBal(val, decimals == null ? 6 : decimals),
      getAvailable: (token, walletArg) => {
        const wallet = walletArg || getState().getActiveWallet();
        if (!wallet || !token) return null;
        return getWalletNativeBalanceForToken(wallet, token.blockchain, token.symbol, token.contractAddress);
      },
      resolveGasPlan: ({ wallet, fromToken, toToken, gasReserveMode, quoteData }) => resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode || 'auto', quoteData),
      resolveLiveBalance: (args) => resolveSwapLiveBalance(args),
      resolveFeePlan: (args) => resolveNativeFeeDeductPlan(args),
      getMinNativeGas: (chainKey) => (contracts && typeof contracts.getNativeGasReserve === 'function'
        ? contracts.getNativeGasReserve(chainKey)
        : Number((contracts && contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[chainKey]) || 0)),
      getNativeBalance: (wallet, chainKey) => Number((wallet && wallet.nativeBalances && wallet.nativeBalances[chainKey]) ?? 0),
      validateChainBalance: (args) => {
        if (contracts && typeof contracts.validateSufficientChainBalance === 'function') {
          contracts.validateSufficientChainBalance(args);
        }
      },
      validateNearGas: (args) => validateSwapNearGasRequirement(args),
      getGasReserveInfo: (wallet, fromToken, toToken, mode, quoteData) => getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode || 'auto', quoteData),
      computeNetOut: (quoteData, toToken, gasReserveInfo, grossOutNumOverride) => computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride)
    };
  }

  function evaluateSwapButtonState(opts = {}) {
    return getSwapDomain().evaluateSwapButtonState(opts, getSwapButtonDeps());
  }

  function updateSwapPrimaryButtonState() {
    const st = getState();
    const btn = $('btn-execute-swap');
    const impact = updateSwapPriceImpactUI();
    const wallet = st.getActiveWallet();
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    const view = evaluateSwapButtonState({
      wallet,
      fromToken,
      toToken,
      amountIn: st.swap.amountIn,
      quoteData: st.swap.quoteData || null,
      quoteError: st.swap._lastError || '',
      isQuoting: Boolean(st.swap._quoting || st.swap._quotePending),
      isExecuting: Boolean(st.swap._executing),
      gasReserveMode: st.swap.gasReserveMode || 'auto',
      priceImpact: impact
    });

    const fixBanner = $('swap-gas-fix-banner');
    const fixText = $('swap-gas-fix-text');
    if (fixBanner) {
      const canFix = Boolean(
        view &&
        view.reason === 'insufficient_gas' &&
        view.maxSpendable > 0 &&
        view.maxSpendableStr &&
        view.maxSpendableStr !== '0'
      );
      fixBanner.classList.toggle('hidden', !canFix);
      if (canFix && fixText) {
        fixText.textContent = t(
          `需预留约 ${formatBal(view.gasReserve, 6)} ${view.gasSymbol} Gas，最大可换 ${view.maxSpendableStr} ${view.tokenSymbol}`,
          `Reserve ~${formatBal(view.gasReserve, 6)} ${view.gasSymbol} for gas. Max: ${view.maxSpendableStr} ${view.tokenSymbol}`
        );
      } else if (fixText) {
        fixText.textContent = '';
      }
    }

    if (!btn) return view;
    btn.disabled = Boolean(view.disabled);
    if (btn.classList) {
      btn.classList.toggle('is-error', Boolean(view.isError));
      btn.classList.toggle('is-warning', Boolean(view.isWarning));
    }
    btn.textContent = view.text;
    return view;
  }

  function applySwapMaxSpendableFix() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    if (!wallet || !fromToken) return;
    const view = evaluateSwapButtonState({
      wallet,
      fromToken,
      toToken,
      amountIn: st.swap.amountIn,
      quoteData: st.swap.quoteData || null,
      quoteError: '',
      isQuoting: false,
      isExecuting: false,
      gasReserveMode: st.swap.gasReserveMode || 'auto',
      priceImpact: null
    });
    if (view && view.maxSpendableStr && view.maxSpendableStr !== '0') {
      st.swap.amountIn = view.maxSpendableStr;
      st.swap._isMaxSweep = true;
      st.swap._maxSweepAssetId = fromToken.assetId;
      st.swap._maxSweepAmount = view.maxSpendableStr;
      const amtEl = $('swap-amount-in');
      if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) {
        amtEl.value = view.maxSpendableStr;
      }
      $('swap-gas-fix-banner')?.classList.add('hidden');
      handleSwapAmountInput({ preserveMaxSweep: true });
    }
  }

  const STABLECOIN_SYMBOLS = new Set([
    'USDC', 'USDT', 'DAI', 'USDG', 'USDE', 'EURC', 'FDUSD', 'TUSD', 'USDS', 'PYUSD', 'FRAX', 'USD1', 'USDC.E', 'USDT.E'
  ]);

  function isStablecoinSymbol(sym) {
    return STABLECOIN_SYMBOLS.has(String(sym || '').trim().replace(/^\$/, '').toUpperCase());
  }

  function renderSwapRateDisplay(fromToken, toToken, rawOutPerIn = null) {
    const st = getState();
    const rateEl = $('swap-quote-rate');
    if (!rateEl) return '';
    if (!fromToken || !toToken) {
      rateEl.textContent = '--';
      return '--';
    }
    let rateOutPerIn = Number(rawOutPerIn);
    if (!Number.isFinite(rateOutPerIn) || rateOutPerIn <= 0) {
      rateOutPerIn = Number(st.swap._quoteRateOutPerIn);
    }
    if (!Number.isFinite(rateOutPerIn) || rateOutPerIn <= 0) {
      const pIn = getTokenUnitPrice(fromToken);
      const pOut = getTokenUnitPrice(toToken);
      if (pIn > 0 && pOut > 0) rateOutPerIn = pIn / pOut;
    }
    if (!Number.isFinite(rateOutPerIn) || rateOutPerIn <= 0) {
      rateEl.textContent = '--';
      return '--';
    }
    const text = st.swap.rateInverted
      ? `1 ${toToken.symbol} ≈ ${formatBal(1 / rateOutPerIn, 5)} ${fromToken.symbol} ⇄`
      : `1 ${fromToken.symbol} ≈ ${formatBal(rateOutPerIn, 5)} ${toToken.symbol} ⇄`;
    rateEl.textContent = text;
    return text;
  }

  function toggleSwapRateOrientation() {
    const st = getState();
    st.swap.rateInverted = !st.swap.rateInverted;
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    renderSwapRateDisplay(fromToken, toToken);
  }
