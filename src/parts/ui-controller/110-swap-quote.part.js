  // ==================== C3-SWAP-EXEC：Domain 桥 ====================
  // 报价/路由纯逻辑在 src/domain/swap/*；这里只注入能力并显式回退留痕。
  // 浏览器走 window.NearCAFramework（调度方接线后生效），Node 单测直接 require 真实 Domain 模块。
  let _swapPlanDomainCache;
  const _swapDomainWarned = {};
  function getSwapPlanDomain() {
    if (_swapPlanDomainCache !== undefined) return _swapPlanDomainCache;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.buildSwapQuoteView === 'function') return (_swapPlanDomainCache = fw);
    const merged = {};
    ['./domain/swap/quote-select.mjs', './domain/swap/quote-view.mjs', './domain/swap/preflight.mjs',
      './domain/swap/stage-amount.mjs', './domain/swap/route-plan.mjs', './domain/swap/recovery.mjs',
      './domain/swap/origin-deposit.mjs'].forEach((rel) => { const mod = safeRequire(rel); if (mod) Object.assign(merged, mod); });
    return (_swapPlanDomainCache = typeof merged.buildSwapQuoteView === 'function' ? merged : null);
  }
  function warnSwapDomainFallback(feature) {
    if (_swapDomainWarned[feature]) return;
    _swapDomainWarned[feature] = true;
    console.warn(`[swap] Domain ${feature} unavailable; using legacy fallback`);
  }

  function renderSwapView() {
    const st = getState();
    const tokens = getTokens();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    const amtInputEl = $('swap-amount-in');
    const fromPickerBtn = $('swap-from-token-btn');
    const toPickerBtn = $('swap-to-token-btn');
    const isExec = Boolean(st.swap._executing);
    if (amtInputEl) amtInputEl.disabled = isExec;
    if (fromPickerBtn) fromPickerBtn.disabled = isExec;
    if (toPickerBtn) toPickerBtn.disabled = isExec;

    const errBanner = $('swap-error-banner');
    if (errBanner) {
      errBanner.classList.add('hidden');
      errBanner.textContent = '';
    }

    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    if (fromToken) st.swap.fromAssetId = fromToken.assetId;
    if (toToken) st.swap.toAssetId = toToken.assetId;

    const renderBtn = (elId, tok) => {
      const btn = $(elId);
      if (!btn || !tok) return;
      btn.innerHTML = `${tokens.renderTokenIconWithBadge(tok, 24, true)}<span>${escapeHtml(tok.symbol)}</span><span style="opacity:0.55;font-size:10px;">▾</span>`;
    };
    renderBtn('swap-from-token-btn', fromToken);
    renderBtn('swap-to-token-btn', toToken);

    const fromBal = getSwapTokenAvailableBalance(fromToken);
    const toBal = getSwapTokenAvailableBalance(toToken);
    if ($('swap-from-balance')) $('swap-from-balance').textContent = `${formatBal(fromBal, 6)} ${fromToken ? fromToken.symbol : ''}`;
    if ($('swap-to-balance')) $('swap-to-balance').textContent = `${formatBal(toBal, 6)} ${toToken ? toToken.symbol : ''}`;
    const formatNetAndPrice = (tok) => {
      if (!tok) return '--';
      const net = tok.networkName || tok.blockchain || '--';
      const px = getTokenUnitPrice(tok);
      const pxStr = formatTokenPrice(px);
      return pxStr !== '--' ? `${net} · ${pxStr}` : net;
    };
    if ($('swap-from-net-label')) $('swap-from-net-label').textContent = formatNetAndPrice(fromToken);
    if ($('swap-to-net-label')) $('swap-to-net-label').textContent = formatNetAndPrice(toToken);
    renderSwapRateDisplay(fromToken, toToken);

    const sameChainDex = isSameChainContractSwap(fromToken, toToken);
    const routeBadge = $('swap-auto-route-badge');
    if (routeBadge && fromToken && toToken) {
      const domain = getSwapPlanDomain();
      let badgeText;
      if (domain && typeof domain.resolveSwapRouteBadgeText === 'function') {
        badgeText = domain.resolveSwapRouteBadgeText({ fromToken, toToken, sameChainDex }, { t, shortNameOf: (bc) => (tokens.getChainMeta(bc) || {}).shortName });
      } else {
        warnSwapDomainFallback('resolveSwapRouteBadgeText');
        const fromName = tokens.getChainMeta(fromToken.blockchain).shortName, toName = tokens.getChainMeta(toToken.blockchain).shortName;
        badgeText = sameChainDex
          ? (fromToken.blockchain === 'near' ? t('NEAR 最优路由', 'NEAR Best Route') : fromToken.blockchain === 'sol' ? t('Solana 最优路由', 'Solana Best Route') : fromToken.blockchain === 'arc' ? t('Arc 最优路由', 'Arc Best Route') : `${fromName} ${t('多池聚合', 'Multi-Pool DEX')}`)
          : (toToken.category === 'xstock' || fromToken.category === 'xstock' ? `${fromName} ➔ ${toName} · ${t('xStocks 跨链聚合', 'xStocks Cross-Chain')}` : isPrlSwapToken(fromToken) !== isPrlSwapToken(toToken) ? t('多池跨链聚合', 'Multi-Pool Cross-Chain') : `${fromName} ➔ ${toName} · ${t('跨链最优聚合', 'Best Cross-Chain')}`);
      }
      routeBadge.textContent = badgeText;
      routeBadge.title = badgeText || '';
    }

    const pairKey = `${fromToken?.assetId || ''}|${toToken?.assetId || ''}`;
    const pairChanged = st.swap._recipientPairKey !== pairKey;
    st.swap._recipientPairKey = pairKey;
    syncSwapRecipientInputState(wallet, fromToken, toToken, st.swap.quoteData || null, { autoFillDefault: pairChanged });

    const amtInp = $('swap-amount-in');
    if (amtInp && amtInp.value !== String(st.swap.amountIn || '')) {
      amtInp.value = st.swap.amountIn || '';
    }
    if ($('swap-amount-out')) {
      $('swap-amount-out').value = st.swap.amountOut || '';
    }
    renderSwapGasReserveRow(wallet, fromToken, toToken);
    updateSwapUsdEstimates();
    updateSwapPrimaryButtonState();

    if (typeof document !== 'undefined') {
      document.querySelectorAll('#swap-quote-meta [data-bps]').forEach((b) => {
        b.classList.toggle('active', Number(b.getAttribute('data-bps')) === Number(st.swap.slippageBps));
      });
    }

    renderSwapOrderCard();
    if (typeof renderSwapHistoryCard === 'function') renderSwapHistoryCard();
    if (isSwapTokenNative(fromToken)) {
      prefetchSwapLiveGasAsync(false).catch(() => {});
    }
    if (st.swap.panelMode === 'limit') {
      renderLimitOrderView();
    }
  }

  function setSwapSlippage(bps) {
    const st = getState();
    st.swap.slippageBps = Number(bps) || 100;
    renderSwapView();
    if (st.swap.amountIn) scheduleSwapQuote();
  }

  function handleSwapRecipientInput() {
    const st = getState();
    st.swap.recipientAddress = ($('swap-recipient-input')?.value || '').trim();
    if (Number(st.swap.amountIn) > 0) {
      scheduleSwapQuote();
    }
  }

  function renderSwapRouteDisplay(routeText = '--', quoting = false, errorText = '') {
    const routeEl = $('swap-quote-route');
    if (!routeEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountSwapRouteInfoPanel === 'function') {
      fw.mountSwapRouteInfoPanel(routeEl, {
        routeText,
        quoting,
        errorText,
        isEn: getState().lang === 'en'
      });
      return;
    }
    routeEl.textContent = errorText || (quoting ? t('多池比价中...', 'Comparing pools...') : (routeText || '--'));
  }

  function resetSwapQuoteDisplay() {
    const st = getState();
    st.swap.amountOut = '';
    st.swap.quoteData = null;
    st.swap._quoteRateOutPerIn = null;
    if ($('swap-amount-out')) $('swap-amount-out').value = '';
    renderSwapRouteDisplay('--', false, '');
    if ($('swap-quote-fee')) $('swap-quote-fee').textContent = '--';
    if ($('swap-usd-out')) $('swap-usd-out').textContent = '--';
    const wallet = st.getActiveWallet();
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    renderSwapRateDisplay(fromToken, toToken, null);
    if (wallet && fromToken && toToken) {
      syncSwapRecipientInputState(wallet, fromToken, toToken, null);
      renderSwapGasReserveRow(wallet, fromToken, toToken);
    }
    updateSwapUsdEstimates();
  }

  let _swapMaxSeq = 0;

  function handleSwapAmountInput(opts = {}) {
    const st = getState();
    const amtEl = $('swap-amount-in');
    if (amtEl) {
      st.swap.amountIn = String(amtEl.value || '').trim();
    } else {
      st.swap.amountIn = String(st.swap.amountIn || '').trim();
    }
    if (!opts || !opts.preserveMaxSweep) {
      st.swap._isMaxSweep = false;
      st.swap._maxSweepAssetId = '';
      st.swap._maxSweepAmount = '';
    }
    st.swap._lastError = '';
    st.swap._quoting = false;
    resetSwapQuoteDisplay();
    updateSwapPrimaryButtonState();
    scheduleSwapQuote();
  }

  async function setSwapMaxAmount() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    const bal = getSwapTokenAvailableBalance(fromToken);
    if (!fromToken || bal === null || bal <= 0) return;
    const maxSeq = ++_swapMaxSeq;

    const isNative = isSwapTokenNative(fromToken);
    if (!isNative) {
      const rawUnits = getWalletTokenRawBaseUnits(wallet, fromToken.blockchain, fromToken.contractAddress);
      st.swap.amountIn = formatMaxDecimalString(bal, fromToken.decimals || 6, rawUnits);
      st.swap._isMaxSweep = true;
      st.swap._maxSweepAssetId = fromToken.assetId;
      st.swap._maxSweepAmount = st.swap.amountIn;
      const amtEl = $('swap-amount-in');
      if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) {
        amtEl.value = st.swap.amountIn;
      }
      handleSwapAmountInput({ preserveMaxSweep: true });
      return;
    }

    const tokenIdAtStart = fromToken.assetId;
    const liveGas = await prefetchSwapLiveGasAsync(false).catch(() => null);
    const curFrom = resolveSwapToken(st.swap.fromAssetId, 0);
    const curTo = resolveSwapToken(st.swap.toAssetId, 1);
    if (maxSeq !== _swapMaxSeq || !curFrom || curFrom.assetId !== tokenIdAtStart) return;

    const plan = resolveEffectiveSwapGasPlan(wallet, curFrom, curTo, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
    let effectiveBal = bal;
    let rawUnits = null;
    const activeLiveGas = plan.liveGas || liveGas;
    const scaledGas = scaleSwapLiveGasUnits(curFrom, activeLiveGas && activeLiveGas.liveBalanceBaseUnits, plan.exactFeeBaseUnits);
    if (activeLiveGas && activeLiveGas.liveBalanceBaseUnits && contracts && typeof contracts.fromBaseUnits === 'function') {
      const scaledLiveRaw = scaledGas.balanceUnits;
      const liveNum = Number(contracts.fromBaseUnits(scaledLiveRaw, curFrom.decimals || 18));
      if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= bal + 1e-12) {
        effectiveBal = liveNum;
        rawUnits = scaledLiveRaw;
      }
    }
    const effFeeBaseUnits = scaledGas.feeUnits;
    const maxInfo = computeExactMaxSpendable({
      balance: effectiveBal,
      rawBaseUnits: rawUnits,
      decimals: curFrom.decimals || 6,
      isNative: true,
      gasReserve: plan.gasBuffer || 0,
      exactFeeBaseUnits: effFeeBaseUnits
    });
    st.swap.amountIn = maxInfo.maxAmountStr || '0';
    st.swap._isMaxSweep = Boolean(maxInfo.maxAmountStr && maxInfo.maxAmountStr !== '0');
    st.swap._maxSweepAssetId = st.swap._isMaxSweep ? curFrom.assetId : '';
    st.swap._maxSweepAmount = st.swap._isMaxSweep ? st.swap.amountIn : '';
    const amtEl = $('swap-amount-in');
    if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) {
      amtEl.value = st.swap.amountIn;
    }
    handleSwapAmountInput({ preserveMaxSweep: st.swap._isMaxSweep });
  }

  function cancelPendingSwapQuote() {
    if (_swapQuoteTimer) {
      clearTimeout(_swapQuoteTimer);
      _swapQuoteTimer = null;
    }
    const st = getState();
    if (st && st.swap) {
      if (st.swap._quoteAbortCtrl) {
        try { st.swap._quoteAbortCtrl.abort(); } catch (_) {}
        st.swap._quoteAbortCtrl = null;
      }
      st.swap._quotePending = false;
      st.swap._quoting = false;
    }
  }

  function clearSwapAmountAndQuote() {
    const st = getState();
    cancelPendingSwapQuote();
    st.swap._isMaxSweep = false;
    st.swap._maxSweepAssetId = '';
    st.swap._maxSweepAmount = '';
    resetFormFields(['swap-amount-in'], st.swap, { amountIn: '', _lastError: '' });
    resetSwapQuoteDisplay();
    updateSwapPrimaryButtonState();
  }

  function flipSwapTokens() {
    const st = getState();
    cancelPendingSwapQuote();
    const tmp = st.swap.fromAssetId;
    st.swap.fromAssetId = st.swap.toAssetId;
    st.swap.toAssetId = tmp;
    st.swap.recipientAddress = '';
    st.swap.rateInverted = false;
    st.swap._quoteRateOutPerIn = null;
    st.swap._quoting = false;
    st.swap._lastError = '';
    st.swap._liveGas = null;
    st.swap._destDexLiveGas = null;
    st.swap._isMaxSweep = false;
    st.swap._maxSweepAssetId = '';
    st.swap._maxSweepAmount = '';
    resetFormFields(['swap-amount-in'], st.swap, { amountIn: '' });
    if (typeof st.saveSwapPair === 'function') st.saveSwapPair();
    setSwapError('');
    resetSwapQuoteDisplay();
    renderSwapView();
  }

  const _swapQuoteCache = new Map();

  function scheduleSwapQuote() {
    cancelPendingSwapQuote();
    const st = getState();
    const amtNum = Number(st.swap.amountIn);
    st.swap._quotePending = Number.isFinite(amtNum) && amtNum > 0;
    st.swap._lastError = '';
    resetSwapQuoteDisplay();
    updateSwapPrimaryButtonState();
    _swapQuoteTimer = setTimeout(() => { fetchLiveSwapQuoteAsync(); }, 350);
  }

  function setSwapError(msg) {
    const st = getState();
    const el = $('swap-error-banner');
    const routeEl = $('swap-quote-route');
    const text = msg ? toUserFriendlyError(msg, '暂无可用报价，请稍后重试', 'No quote available. Please try again.') : '';
    if (el) {
      el.textContent = text;
      el.classList.toggle('hidden', !text);
    }
    st.swap._lastError = text;
    if (text && routeEl && (!routeEl.textContent || routeEl.textContent === '--' || routeEl.textContent.includes('比价') || routeEl.textContent.includes('Comparing'))) {
      renderSwapRouteDisplay('--', false, text);
    }
    updateSwapPrimaryButtonState();
  }

  async function fetchLiveSwapQuoteAsync() {
    const st = getState();
    const intents = getIntents();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    st.swap._quotePending = false;
    const domain = getSwapPlanDomain();

    const amtRaw = Number(st.swap.amountIn);
    if (!Number.isFinite(amtRaw) || amtRaw <= 0) {
      st.swap._quoting = false;
      setSwapError('');
      return;
    }

    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    if (!fromToken || !toToken || fromToken.assetId === toToken.assetId) return;

    updateSwapUsdEstimates();

    if (!isSwapOriginSupported(fromToken)) {
      const unsupMsg = t(`暂不支持从 ${String(fromToken.blockchain || '').toUpperCase()} 发起闪兑`, `Swaps from ${String(fromToken.blockchain || '').toUpperCase()} are not supported yet`);
      st.swap._quoting = false;
      resetSwapQuoteDisplay();
      setSwapError(unsupMsg);
      return;
    }

    const amt = amtRaw;
    const amtInputStr = String(st.swap.amountIn);

    const sameChainDex = isSameChainContractSwap(fromToken, toToken);
    // Domain 判定源链/目标链实时 Gas 预取；桥接缺失时用旧表达式回退并留痕。
    const triggerPostQuoteGasSync = (activeQuoteData) => {
      const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
      const kind = sameChainDex ? 'dex_swap' : 'transfer';
      const qKey = buildSwapLiveGasCacheKey(wallet, fromBc, kind, fromToken, toToken, activeQuoteData);
      const destInfo = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', activeQuoteData);
      const domain = getSwapPlanDomain();
      let plan;
      if (domain && typeof domain.planSwapLiveGasPrefetch === 'function') {
        plan = domain.planSwapLiveGasPrefetch({
          fromToken,
          isNative: isSwapTokenNative(fromToken),
          hasFreshFromGas: Boolean(getFreshSwapLiveGas(qKey)),
          destShowSelector: Boolean(destInfo && destInfo.showSelector)
        });
      } else {
        warnSwapDomainFallback('planSwapLiveGasPrefetch');
        plan = {
          fromGas: isSwapTokenNative(fromToken) && (fromBc === 'near' || fromBc === 'sol') && !getFreshSwapLiveGas(qKey),
          destGas: Boolean(destInfo && destInfo.showSelector)
        };
      }
      if (plan.fromGas && typeof prefetchSwapLiveGasAsync === 'function') prefetchSwapLiveGasAsync(false).catch(() => {});
      if (plan.destGas && typeof prefetchDestDexLiveGasAsync === 'function') prefetchDestDexLiveGasAsync(false).catch(() => {});
    };
    const amountRaw = intents.toBaseUnits(amtInputStr, fromToken.decimals);
    if (amountRaw === '0') {
      st.swap._quoting = false;
      setSwapError(t('输入金额过小', 'Amount too small'));
      return;
    }

    st.swap._quoteReqSeq = (st.swap._quoteReqSeq || 0) + 1;
    const reqSeq = st.swap._quoteReqSeq;
    const reqSnapshot = {
      seq: reqSeq,
      amountIn: st.swap.amountIn,
      fromId: fromToken.assetId,
      toId: toToken.assetId,
      slippageBps: st.swap.slippageBps || 100,
      recipientAddress: st.swap.recipientAddress || '',
      gasReserveMode: st.swap.gasReserveMode || 'auto'
    };
    const isStaleReq = () => (
      st.swap._quoteReqSeq !== reqSnapshot.seq ||
      st.swap.amountIn !== reqSnapshot.amountIn ||
      st.swap.fromAssetId !== reqSnapshot.fromId ||
      st.swap.toAssetId !== reqSnapshot.toId ||
      (st.swap.slippageBps || 100) !== reqSnapshot.slippageBps ||
      (st.swap.recipientAddress || '') !== reqSnapshot.recipientAddress ||
      (st.swap.gasReserveMode || 'auto') !== reqSnapshot.gasReserveMode
    );

    // 报价展示数值（净值/汇率/USD/服务费）统一走 Domain buildSwapQuoteView；缺失时显式回退并留痕。
    const renderQuoteView = (quoteData, quoteSource, outHumanNum, usdInRaw, usdOutRaw, preferredRate = null, feeBpsFallback = null) => {
      const gInfo = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', quoteData);
      const unitIn = getTokenUnitPrice(fromToken), outPrice = getTokenUnitPrice(toToken);
      const args = { quote: quoteData, toToken, gasReserveInfo: gInfo, amountIn: amt, grossOutNum: outHumanNum, usdInRaw, usdOutRaw, fromPrice: unitIn, toPrice: outPrice, preferredRate, feeBpsFallback, fromSymbol: fromToken.symbol };
      const domain = getSwapPlanDomain();
      let view = domain && typeof domain.buildSwapQuoteView === 'function'
        ? domain.buildSwapQuoteView(args, { fromBaseUnits: intents.fromBaseUnits, formatBal, formatUsd })
        : null;
      if (!view) {
        warnSwapDomainFallback('buildSwapQuoteView');
        const { netOutNum, ratio } = computeNetSwapOutput(quoteData, toToken, gInfo, outHumanNum);
        const rate = Number(preferredRate) > 0 ? Number(preferredRate) : (amt > 0 && outHumanNum > 0 ? outHumanNum / amt : null);
        const usdIn = Number(usdInRaw) > 0 ? Number(usdInRaw) : (unitIn !== null ? amt * unitIn : null);
        const usdOut = Number(usdOutRaw) > 0 ? Number(usdOutRaw) * ratio : (outPrice !== null ? netOutNum * outPrice : null);
        const feeBps = Number(quoteData?.serviceFeeBps ?? feeBpsFallback ?? 0);
        view = { netOutNum, ratio, amountOutText: formatBal(netOutNum, 6), rateOutPerIn: rate,
          rateText: rate ? `1 ${fromToken.symbol} ≈ ${formatBal(rate, 5)} ${toToken.symbol}` : '',
          usdIn, usdOut, usdInText: usdIn !== null ? formatUsd(usdIn) : '--', usdOutText: usdOut !== null ? formatUsd(usdOut) : '--',
          feeBps, feeText: feeBps > 0 ? `${(feeBps / 100).toString()}%` : '0%' };
      }
      st.swap._usdInVal = view.usdIn;
      st.swap._usdOutVal = view.usdOut;
      st.swap.amountOut = view.amountOutText;
      st.swap._quoteRateOutPerIn = view.rateOutPerIn;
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
      return view;
    };

    const cacheKey = `${wallet.id || ''}|${fromToken.assetId}|${toToken.assetId}|${amountRaw}|${st.swap.slippageBps || 100}|${st.swap.recipientAddress || ''}|${st.swap.gasReserveMode || 'auto'}`;
    const cached = _swapQuoteCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts < 15000)) {
      st.swap._quoting = false;
      st.swap._lastError = '';
      setSwapError('');
      st.swap.quoteData = cached.quoteData ? { ...cached.quoteData, quotedAt: cached.ts } : null;
      st.swap.quoteSource = cached.quoteSource;
      const view = renderQuoteView(cached.quoteData, cached.quoteSource, cached.grossOutNum, cached.usdInRaw, cached.usdOutRaw, cached.rateOutPerIn, cached.feeBps);
      if (view.usdOut === null && cached.usdOut && cached.usdOut !== '--' && $('swap-usd-out')) $('swap-usd-out').textContent = cached.usdOut;
      triggerPostQuoteGasSync(cached.quoteData);
      return;
    }

    if (st.swap._quoteAbortCtrl) {
      try { st.swap._quoteAbortCtrl.abort(); } catch (_) {}
    }
    const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    st.swap._quoteAbortCtrl = abortCtrl;
    const reqSignal = abortCtrl ? abortCtrl.signal : null;
    const isCancelledOrStale = () => Boolean((reqSignal && reqSignal.aborted) || isStaleReq());

    const applyAndCacheQuote = (quoteData, quoteSource, outHumanNum, usdInRaw, usdOutRaw) => {
      st.swap._quoting = false;
      st.swap._lastError = '';
      setSwapError('');
      st.swap.quoteData = quoteData ? { ...quoteData, quotedAt: Date.now() } : quoteData;
      st.swap.quoteSource = quoteSource;
      const view = renderQuoteView(quoteData, quoteSource, outHumanNum, usdInRaw, usdOutRaw);
      triggerPostQuoteGasSync(quoteData);
      if (_swapQuoteCache.size > 40) _swapQuoteCache.clear();
      _swapQuoteCache.set(cacheKey, { ts: Date.now(), quoteData, quoteSource, feeBps: view.feeBps, grossOutNum: outHumanNum, rateOutPerIn: view.rateOutPerIn, amountOut: view.amountOutText, rateText: view.rateText, usdInRaw: usdInRaw || null, usdOutRaw, usdOut: view.usdOutText });
    };

    st.swap._quoting = true;
    st.swap._lastError = '';
    renderSwapRouteDisplay('--', true, '');
    updateSwapPrimaryButtonState();

    try {

      if (sameChainDex && fromToken.blockchain !== 'near') {
        if (fromToken.blockchain === 'sol') {
          const jQuote = await contracts.quoteSolanaJupiterSwap({
            inputMint: fromToken.contractAddress,
            outputMint: toToken.contractAddress,
            amountRaw,
            slippageBps: st.swap.slippageBps,
            platformFeeBps: 0,
            signal: reqSignal
          });
          if (isCancelledOrStale()) return;
          const outHuman = contracts.fromBaseUnits(jQuote.outAmount, toToken.decimals);
          const routeText = jQuote.routeLabel || jQuote.bestSource || 'Solana Jupiter V1';
          applyAndCacheQuote({ serviceFeeBps: 0, ...jQuote }, routeText, Number(outHuman), null, null);
          return;
        }

        const evmQuote = await contracts.quoteEvmDexSwap({
          chainKey: fromToken.blockchain,
          srcToken: fromToken.contractAddress,
          destToken: toToken.contractAddress,
          amountRaw,
          srcDecimals: fromToken.decimals,
          destDecimals: toToken.decimals,
          slippageBps: st.swap.slippageBps,
          feeBps: 0,
          fromAddress: resolveWalletEvmAddress(wallet),
          signal: reqSignal
        });
        if (isCancelledOrStale()) return;
        if (!evmQuote.ok) {
          st.swap._quoting = false;
          resetSwapQuoteDisplay();
          setSwapError(toUserFriendlyError(evmQuote.error, '暂无可用报价，请稍后重试', 'No quote available. Please try again.'));
          return;
        }
        const routeText = evmQuote.routeLabel || evmQuote.label;
        applyAndCacheQuote({ serviceFeeBps: 0, ...evmQuote }, routeText, Number(evmQuote.amountOutFormatted), evmQuote.amountInUsd, evmQuote.amountOutUsd);
        return;
      }

      // Super-Aggregator: NEAR multi-pool (Ref V2 + Rhea CLMM + 1Click), PRL composite, Direct 1Click & 2-Stage Cross-Chain + DEX Relay
      const nearId = wallet.nearNamedAccount || wallet.nearAddress;
      const isThirdParty = isCustomThirdPartySwapRecipient(wallet, toToken);
      const defaultSelf = getWalletDefaultRecipientForChain(wallet, toToken.blockchain);
      const recipient = isThirdParty
        ? st.swap.recipientAddress
        : (doesSwapRouteRequireSelfRecipient(fromToken, toToken, null)
            ? (defaultSelf || nearId)
            : (st.swap.recipientAddress || defaultSelf || nearId));
      const refundTo = getWalletDefaultRecipientForChain(wallet, fromToken.blockchain) || nearId;

      const q = await intents.quoteCrossChainWithDexRelay({
        fromToken,
        toToken,
        amountRaw,
        slippageBps: st.swap.slippageBps,
        recipient,
        refundTo,
        nearAccountId: nearId,
        nearImplicitAddress: wallet.nearAddress,
        nearPrivateSeedHex: wallet.nearPrivateSeedHex,
        nearPublicKey: wallet.nearPublicKey,
        availNearBalance: Number(wallet.nativeBalances?.near ?? wallet.nearBalance ?? 0),
        solAddress: wallet.solAddress,
        evmAddress: resolveWalletEvmAddress(wallet),
        requireThirdPartyRecipient: isThirdParty,
        signal: reqSignal
      });
      if (isCancelledOrStale()) return;
      if (!q || !q.ok) {
        st.swap._quoting = false;
        resetSwapQuoteDisplay();
        setSwapError(toUserFriendlyError(q && q.error, '暂无可用报价，请稍后重试', 'No quote available. Please try again.'));
        return;
      }
      const outHuman = q.amountOutFormatted || intents.fromBaseUnits(q.amountOut || '0', toToken.decimals);
      const routeText = domain && typeof domain.resolveCompositeRouteLabel === 'function'
        ? domain.resolveCompositeRouteLabel(q, t)
        : (q.routeLabel || (q.compositeType === 'PRL_TO_NEAR_DCL' || q.compositeType === 'PRL_TO_NEAR_REF' || q.compositeType === 'NEAR_TO_PRL_REF'
            ? (q.bridgeQuote ? t('跨链聚合 + 链上流动性池', 'Cross-Chain + Liquidity Pool') : t('链上流动性池', 'On-Chain Liquidity Pool'))
            : (q.compositeType === 'PRL_TO_EXTERNAL' || q.compositeType === 'EXTERNAL_TO_PRL' ? t('链上流动性 + 跨链聚合路由', 'Liquidity + Cross-Chain Route') : t('跨链聚合路由', 'Cross-Chain Route'))));
      applyAndCacheQuote(q, routeText, Number(outHuman), q.amountInUsd, q.amountOutUsd);
    } catch (e) {
      if (isCancelledOrStale()) return;
      st.swap._quoting = false;
      resetSwapQuoteDisplay();
      const isTimeout = e && (e.name === 'AbortError' || /abort|timeout|超时/i.test(String(e.message || '')));
      setSwapError(isTimeout
        ? t('获取报价超时，请稍后重试', 'Quote request timed out. Please try again.')
        : toUserFriendlyError(e, '获取报价失败，请稍后重试', 'Failed to fetch quote. Please try again.'));
    } finally {
      if (st.swap._quoteAbortCtrl === abortCtrl) st.swap._quoteAbortCtrl = null;
    }
  }

