// Domain 层 · 限价单端口组装、档位步进与面板视图模型构建。
export function createLimitCoreActions({
  host,
  state,
  peer,
  t,
  limitCall,
  limitText,
  limitTokenPrice,
  getLimitTokenListForChain,
  getLimitTokenBalance,
  resolveLimitSelectedTokens,
  resolveLimitPriceOrientation,
  toLimitDisplayPrice
}) {
  function limitTickContext(sellToken, buyToken) {
    const lo = host().getLimitOrders();
    if (!lo || !sellToken || !buyToken) return null;
    return limitCall('buildLimitTick', {
      sellToken,
      buyToken,
      poolInfo: state().limit.poolInfo,
      resolvePoolId: (sell, buy) => lo.resolveNearLimitPoolId(sell, buy),
      ports: {
        pointToPrice: (args) => lo.dclPointToPrice(args),
        priceToPoint: (args) => lo.priceToDclPoint(args)
      }
    }, null);
  }

  function applyLimitRateOffset(pct) {
    const st = state();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const plan = limitCall('planLimitRateOffset', {
      baseRate: st.limit.liveMarketRate || st.limit.targetRate,
      inverted,
      pct,
      tick: st.limit.chain === 'near' ? limitTickContext(sellToken, buyToken) : null
    }, null);
    if (!plan) {
      host().showToast(t('暂无实时参考价', 'Live reference price unavailable'));
      return;
    }
    st.limit.snappedPoint = plan.point;
    st.limit.targetRate = plan.targetRate;
    if (host().$('limit-target-rate')) host().$('limit-target-rate').value = toLimitDisplayPrice(plan.rate, inverted);
    renderLimitOrderCalculations();
  }

  function applyLimitRateOffsetByIndex(idx) {
    const mag = limitCall('limitRateOffsetMagnitude', idx, [0, 0.02, 0.05, 0.10][Number(idx)] ?? 0);
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    return applyLimitRateOffset(inverted && mag > 0 ? -mag : mag);
  }

  function stepLimitDclPoint(dir) {
    const st = state();
    const lo = host().getLimitOrders();
    if (!lo || st.limit.chain !== 'near') return;
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const tick = limitTickContext(sellToken, buyToken);
    if (!tick) return;
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const plan = limitCall('planLimitTickStepFromState', {
      direction: dir,
      inverted,
      sellToken,
      tick,
      poolInfo: st.limit.poolInfo,
      point: st.limit.snappedPoint,
      targetRate: st.limit.targetRate,
      liveMarketRate: st.limit.liveMarketRate,
      normalizeContract: (addr) => lo.normalizeNearContract(addr)
    }, null);
    if (!plan) return;
    st.limit.snappedPoint = plan.point;
    st.limit.targetRate = plan.targetRate;
    renderLimitOrderCalculations();
  }

  function toggleLimitSplitTicks(checked) {
    state().limit.splitTwoTicks = Boolean(checked);
    renderLimitOrderCalculations();
  }

  function setLimitExpiryDays(days) {
    const st = state();
    st.limit.expiryDays = limitCall('normalizeLimitExpiryDays', days, Number(days) || 7);
    renderLimitOrderCalculations();
  }

  function setLimitOrdersTab(tab) {
    const st = state();
    st.limit.ordersTab = tab === 'history' ? 'history' : 'active';
    peer('renderLimitOrdersList')?.();
  }

  function limitBindPorts(target, pairs) {
    return Object.fromEntries((pairs || []).map(([port, method]) => [
      port,
      target && typeof target[method] === 'function' ? (...args) => target[method](...args) : null
    ]));
  }

  function limitOrderLimits(lo) {
    return limitCall('resolveLimitOrderLimits', lo, {});
  }

  function limitChainPorts(chain) {
    const h = host();
    const lo = h.getLimitOrders();
    const contracts = h.getContracts();
    const ownerOf = (w) => (w ? ((contracts && contracts.resolveWalletEvmSender && contracts.resolveWalletEvmSender(w)) || w.mpcEvmAddress || w.evmAddress) : null);
    return {
      ...limitBindPorts(lo, h.adapterPortPairs),
      ...limitBindPorts(contracts, h.contractPortPairs),
      supportsEvm: Boolean(lo && lo.isEvmChainLimitSupported(chain)),
      ensureEthers: () => h.ensureEthersLoaded(),
      tokenBalance: (w, token) => getLimitTokenBalance(w, token),
      tokenPrice: (token) => limitTokenPrice(token),
      evmConfig: lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null,
      isEvmNativeSentinel: (addr) => Boolean(lo && lo.isEvmNativeSentinel(addr)),
      solNativeMint: lo ? lo.SOL_NATIVE_MINT : '',
      limits: limitOrderLimits(lo),
      resolveEvmOwner: ownerOf,
      evmOwner: ownerOf
    };
  }

  function evaluateLimitOrderState() {
    const st = state();
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const view = limitCall('buildLimitSubmitState', {
      chain,
      limitState: st.limit,
      wallet: st.getActiveWallet(),
      sellToken,
      buyToken,
      ports: limitChainPorts(chain)
    }, null);
    if (!view || !view.text) return { disabled: true, action: 'submit', text: t('当前链不支持限价单', 'Unsupported chain'), error: '' };
    return { disabled: Boolean(view.disabled), action: view.action, text: limitText(view.text), error: '' };
  }

  function buildLimitFormViewModel() {
    const h = host();
    const st = h.getState();
    const lo = h.getLimitOrders();
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted, baseSymbol, quoteSymbol } = resolveLimitPriceOrientation(sellToken, buyToken);
    const view = limitCall('buildLimitFormPanel', {
      ...st.limit,
      chain,
      lang: st.lang,
      limitState: st.limit,
      wallet: st.getActiveWallet(),
      sellToken,
      buyToken,
      inverted,
      baseSymbol,
      quoteSymbol,
      tick: chain === 'near' ? limitTickContext(sellToken, buyToken) : null,
      evmConfig: lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null,
      ports: { ...limitChainPorts(chain), t: h.t, formatBal: h.formatBal, formatTokenPrice: h.formatTokenPrice, formatUsd: h.formatUsd, unitPriceOf: h.getTokenUnitPrice, solMinUsd: lo ? lo.SOL_LIMIT_MIN_USD : 5 }
    }, null);
    if (!view) return {};
    if ((st.limit.snappedPoint === null || st.limit.snappedPoint === undefined) && view.snappedPoint !== null && view.snappedPoint !== undefined) {
      st.limit.snappedPoint = view.snappedPoint;
    }
    return view.form;
  }

  function buildLimitPanelProps(formVm = null) {
    const h = host();
    const st = h.getState();
    if (!h.getLimitOrders() || !h.getContracts()) return null;
    const chain = st.limit.chain || 'near';
    return limitCall('buildLimitOrdersPanelProps', {
      chain,
      lang: st.lang,
      limitState: st.limit,
      tokenList: getLimitTokenListForChain(chain),
      form: formVm || buildLimitFormViewModel(),
      ports: { ...limitChainPorts(chain), formatBal: h.formatBal }
    }, null);
  }

  function renderLimitOrderCalculations() {
    const push = typeof host().pushPanel === 'function' ? host().pushPanel : null;
    if (push) push(buildLimitFormViewModel());
  }

  return {
    limitTickContext,
    applyLimitRateOffset,
    applyLimitRateOffsetByIndex,
    stepLimitDclPoint,
    toggleLimitSplitTicks,
    setLimitExpiryDays,
    setLimitOrdersTab,
    limitBindPorts,
    limitChainPorts,
    limitOrderLimits,
    evaluateLimitOrderState,
    buildLimitFormViewModel,
    buildLimitPanelProps,
    renderLimitOrderCalculations
  };
}
