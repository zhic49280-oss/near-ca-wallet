  // ==================== Multi-Chain Limit Orders UI Controller ====================

  // 限价单的纯逻辑全部在 Domain（src/domain/limit/*）：
  // - price.mjs：价格方向/有效期/订单状态码/进度/排序/撤单领取判定；
  // - selection.mjs：币种目录、选择器过滤、默认币对、wrap.near 可卖余额、Max 计划；
  // - form-model.mjs：档位预览、劣于市价提示、封装数量、动作闸门、表单清理补丁。
  // 本分片只留 DOM 与中英文案：浏览器读 NearCAExecution.limitUi，Node 单测 safeRequire 真实模块；
  // 都缺失时显式回退（留空态 / 不提示），并一次性 console.warn，绝不伪造价格或余额。
  let _limitDomainModules = null;
  const _limitUiWarned = new Set();
  function limitDomainModules() {
    if (!_limitDomainModules) {
      _limitDomainModules = [
        safeRequire('./domain/limit/price.mjs'),
        safeRequire('./domain/limit/selection.mjs'),
        safeRequire('./domain/limit/form-model.mjs')
      ].filter((mod) => mod && typeof mod === 'object');
    }
    return _limitDomainModules;
  }
  function limitUiFn(name) {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const sources = [host?.NearCAExecution?.limitUi, ...limitDomainModules(), host?.NearCAFramework];
    for (const source of sources) {
      if (source && typeof source[name] === 'function') return source[name];
    }
    if (!_limitUiWarned.has(name)) { _limitUiWarned.add(name); console.warn(`[limit] Domain ${name} unavailable; using legacy fallback`); }
    return null;
  }
  const limitCall = (name, args, fallback) => { const fn = limitUiFn(name); return fn ? fn(args) : fallback; };

  const limitExpiry = (days) => limitCall('resolveLimitExpiry', { days }, { days: Number(days) || 7, expiresAt: Math.floor(Date.now() / 1000) + (Number(days) || 7) * 86400 });
  const limitPlainRate = (value) => limitCall('formatPlainRate', value, '');
  const limitExactBuyRaw = (input) => limitCall('computeExactBuyRaw', input, { ok: false, raw: null });

  function limitSymbolPrice(symbol) {
    return getSymbolPrice(symbol === 'wNEAR' ? 'NEAR' : symbol);
  }
  function limitTokenIcon(symbol) {
    const tokens = getTokens();
    return (tokens && tokens.TOKEN_ICON_MAP && tokens.TOKEN_ICON_MAP[String(symbol).toUpperCase()]) || '';
  }
  function limitTokenPrice(token) {
    return limitCall('resolveLimitTokenPrice', { token, fallbackOf: limitSymbolPrice }, null);
  }
  function limitPriceNotice(args) {
    return limitCall('evaluateLimitPriceNotice', args, { level: 'none', tone: '', pct: 0, side: args && args.inverted ? 'buy' : 'sell' });
  }

  function getLimitTokenListForChain(chainKey) {
    const lo = getLimitOrders();
    const chain = String(chainKey || 'near').toLowerCase();
    return limitCall('buildLimitTokenListForChain', {
      chain,
      catalog: getSwapTokenCatalog(),
      nearAllowed: lo ? lo.getNearLimitSellTokens() : [],
      nearMeta: (lo && lo.NEAR_LIMIT_TOKEN_META) || null,
      evmFallbacks: (lo && lo.LIMIT_EVM_FALLBACK_TOKENS && lo.LIMIT_EVM_FALLBACK_TOKENS[chain]) || [],
      priceOf: limitSymbolPrice,
      iconOf: limitTokenIcon,
      isSolanaEligible: (item) => Boolean(lo && lo.isSolanaTokenEligibleForLimit(item))
    }, []);
  }

  function getLimitTokenBalance(wallet, token) {
    if (!wallet || !token) return null;
    const bc = String(token.blockchain || '').toLowerCase();
    if (bc === 'near') {
      const cid = String(token.contractAddress || '').trim();
      const entry = wallet.nearNep141Balances && wallet.nearNep141Balances[cid];
      const ftBal = entry && typeof entry.formatted === 'number' && Number.isFinite(entry.formatted) ? entry.formatted : 0;
      if (cid !== 'wrap.near') return ftBal;
      const st = getState();
      const lo = getLimitOrders();
      return limitCall('computeLimitNearTokenBalance', {
        wrappedFormatted: ftBal,
        nativeNear: Number(getContracts()?.resolveWalletChainBalance(wallet, 'near') || 0),
        gasReserve: Number(lo?.DCL_GAS_RESERVE_NEAR ?? 0.05),
        storageDeposit: Number(lo?.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
        storageRegistered: st.limit?.dclStorageRegistered === true
      }, ftBal);
    }
    return getWalletNativeBalanceForToken(wallet, bc, token.symbol, token.contractAddress);
  }

  function getLimitPickerCatalog(side) {
    const st = getState();
    const lo = getLimitOrders();
    const chain = st.limit.chain || 'near';
    const list = getLimitTokenListForChain(chain);
    return limitCall('selectLimitPickerTokens', {
      side,
      chain,
      list,
      limitState: st.limit,
      counterTokens: lo && chain === 'near' ? lo.getNearLimitCounterTokens(st.limit.sellContract) : [],
      isEvmNativeSentinel: (addr) => Boolean(lo && lo.isEvmNativeSentinel(addr))
    }, list);
  }

  function resolveLimitSelectedTokens() {
    const st = getState();
    const lo = getLimitOrders();
    const chain = st.limit.chain || 'near';
    const list = getLimitTokenListForChain(chain);
    if (list.length === 0) return { sellToken: null, buyToken: null };
    const resolved = limitCall('resolveLimitDefaultPair', {
      chain,
      list,
      limitState: st.limit,
      counterTokens: lo && chain === 'near' ? lo.getNearLimitCounterTokens(st.limit.sellContract) : [],
      wrappedNative: (lo && lo.COW_CHAINS && lo.COW_CHAINS[chain] && lo.COW_CHAINS[chain].wrappedNative) || '',
      solNativeMint: lo ? lo.SOL_NATIVE_MINT : '',
      isEvmNativeSentinel: (addr) => Boolean(lo && lo.isEvmNativeSentinel(addr))
    }, null);
    // 缺桥不做默认币对推断：宁可空态也不猜币对。
    if (!resolved) return { sellToken: null, buyToken: null };
    if (resolved.sellToken) st.limit.sellContract = resolved.sellToken.contractAddress;
    if (resolved.buyToken) st.limit.buyContract = resolved.buyToken.contractAddress;
    return resolved;
  }

  // 关闭限价面板（切回市价）时清空草稿：State + DOM 双清（AGENTS §4），只保留币对偏好。
  function clearLimitDraft() {
    const st = getState();
    resetFormFields(['limit-amount-in', 'limit-target-rate'], st.limit,
      limitCall('buildLimitDraftClearPatch', undefined, { amountIn: '', targetRate: '', snappedPoint: null, errorMsg: '' }));
  }

  function setSwapPanelMode(mode) {
    const st = getState();
    const next = mode === 'limit' ? 'limit' : 'market';
    const leavingLimit = st.swap.panelMode === 'limit' && next !== 'limit';
    st.swap.panelMode = next;
    const marketPanel = $('swap-market-panel');
    const limitPanel = $('swap-limit-panel');
    const marketBtn = $('swap-mode-market-btn');
    const limitBtn = $('swap-mode-limit-btn');
    if (marketPanel) marketPanel.classList.toggle('hidden', next !== 'market');
    if (limitPanel) limitPanel.classList.toggle('hidden', next !== 'limit');
    if (marketBtn) marketBtn.classList.toggle('active', next === 'market');
    if (limitBtn) limitBtn.classList.toggle('active', next === 'limit');
    if (next === 'limit') {
      renderLimitOrderView();
      refreshLimitMarketContextAsync().catch(() => {});
      refreshLimitOrdersAsync(false).catch(() => {});
    } else {
      if (leavingLimit) clearLimitDraft();
      renderSwapView();
    }
  }

  function setLimitChain(chainKey) {
    const st = getState();
    st.limit.chain = String(chainKey || 'near').toLowerCase();
    resetFormFields(['limit-amount-in', 'limit-target-rate'], st.limit,
      limitCall('buildLimitChainResetPatch', undefined, { sellContract: '', buyContract: '', amountIn: '', targetRate: '' }));
    renderLimitOrderView();
    refreshLimitMarketContextAsync().catch(() => {});
    refreshLimitOrdersAsync(false).catch(() => {});
  }

  function resolveLimitPriceOrientation(sellToken, buyToken) {
    const st = getState();
    const fw = getLimitFrameworkBridge();
    return fw && typeof fw.resolveLimitPriceOrientation === 'function'
      ? fw.resolveLimitPriceOrientation({
        sellSymbol: sellToken && sellToken.symbol,
        buySymbol: buyToken && buyToken.symbol,
        priceInverted: st.limit.priceInverted,
        isStablecoin: isStablecoinSymbol
      })
      : { inverted: false, baseSymbol: sellToken?.symbol || '--', quoteSymbol: buyToken?.symbol || '--' };
  }

  function toLimitDisplayPrice(canonicalRateOutPerIn, inverted) {
    const fw = getLimitFrameworkBridge();
    return fw && typeof fw.toLimitDisplayPrice === 'function'
      ? fw.toLimitDisplayPrice(canonicalRateOutPerIn, inverted)
      : '';
  }

  function toggleLimitPriceOrientation() {
    const st = getState();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const nextInverted = !inverted;
    st.limit.priceInverted = nextInverted;
    const rateEl = $('limit-target-rate');
    if (rateEl && (typeof document === 'undefined' || document.activeElement !== rateEl)) {
      rateEl.value = toLimitDisplayPrice(st.limit.targetRate, nextInverted);
    }
    renderLimitOrderView();
  }

  function handleLimitInput() {
    const st = getState();
    st.limit.amountIn = ($('limit-amount-in')?.value || '').trim();
    st.limit.errorMsg = '';
    renderLimitOrderCalculations();
  }

  function handleLimitRateInput() {
    const st = getState();
    const raw = ($('limit-target-rate')?.value || '').trim();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const num = Number(raw);
    if (!raw) {
      st.limit.targetRate = '';
    } else if (inverted) {
      st.limit.targetRate = Number.isFinite(num) && num > 0 ? Number((1 / num).toPrecision(8)).toString() : '';
    } else {
      st.limit.targetRate = raw;
    }
    st.limit.snappedPoint = null;
    st.limit.errorMsg = '';
    renderLimitOrderCalculations();
  }

  function setLimitMaxAmount() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const { sellToken } = resolveLimitSelectedTokens();
    if (!wallet || !sellToken) return;
    const lo = getLimitOrders();
    const plan = limitCall('planLimitMaxAmount', {
      chain: st.limit.chain,
      sellContract: sellToken.contractAddress,
      sellBalance: getLimitTokenBalance(wallet, sellToken) || 0,
      solNativeMint: lo?.SOL_NATIVE_MINT,
      solGasReserve: lo?.SOL_LIMIT_GAS_RESERVE
    }, { amount: 0, preferRawUnits: true });
    const rawUnits = plan.preferRawUnits ? getWalletTokenRawBaseUnits(wallet, st.limit.chain, sellToken.contractAddress) : null;
    st.limit.amountIn = plan.amount > 0 ? formatMaxDecimalString(plan.amount, sellToken.decimals || 6, rawUnits) : '0';
    st.limit.errorMsg = '';
    if ($('limit-amount-in')) $('limit-amount-in').value = st.limit.amountIn;
    renderLimitOrderCalculations();
  }

  function flipLimitTokens() {
    const st = getState();
    const lo = getLimitOrders();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;
    if (st.limit.chain !== 'near' && st.limit.chain !== 'sol' && lo && lo.isEvmNativeSentinel(buyToken.contractAddress)) {
      showToast(t('原生 Gas 币不可直接挂单卖出', 'Native gas coin cannot be sold directly'));
      return;
    }
    st.limit.sellContract = buyToken.contractAddress;
    st.limit.buyContract = sellToken.contractAddress;
    resetFormFields(['limit-amount-in', 'limit-target-rate'], st.limit,
      limitCall('buildLimitFlipPatch', undefined, { amountIn: '', targetRate: '' }));
    st.limit.liveMarketRate = st.limit.liveMarketRate && st.limit.liveMarketRate > 0 ? (1 / st.limit.liveMarketRate) : null;
    renderLimitOrderView();
    refreshLimitMarketContextAsync().catch(() => {});
  }

  function applyLimitRateOffset(pct) {
    const st = getState();
    const lo = getLimitOrders();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const nextRate = limitCall('computeLimitRateOffset', { baseRate: st.limit.liveMarketRate || st.limit.targetRate, inverted, pct }, null);
    if (nextRate === null) {
      showToast(t('暂无实时参考价', 'Live reference price unavailable'));
      return;
    }
    let snappedRate = nextRate;
    let nextPt = null;
    if (st.limit.chain === 'near' && lo) {
      const poolId = sellToken && buyToken
        ? ((st.limit.poolInfo && st.limit.poolInfo.poolId) || lo.resolveNearLimitPoolId(sellToken.contractAddress, buyToken.contractAddress))
        : null;
      if (poolId) {
        try {
          nextPt = lo.priceToDclPoint({
            rateOutPerIn: nextRate,
            sellToken: sellToken.contractAddress,
            buyToken: buyToken.contractAddress,
            poolId,
            poolInfo: st.limit.poolInfo,
            sellDecimals: sellToken.decimals,
            buyDecimals: buyToken.decimals
          });
          snappedRate = lo.dclPointToPrice({
            point: nextPt,
            sellToken: sellToken.contractAddress,
            poolId,
            poolInfo: st.limit.poolInfo,
            sellDecimals: sellToken.decimals,
            buyDecimals: buyToken.decimals
          });
        } catch (_) {}
      }
    }
    st.limit.snappedPoint = nextPt;
    st.limit.targetRate = Number(snappedRate.toPrecision(6)).toString();
    if ($('limit-target-rate')) {
      $('limit-target-rate').value = toLimitDisplayPrice(snappedRate, inverted);
    }
    renderLimitOrderCalculations();
  }

  function applyLimitRateOffsetByIndex(idx) {
    const mag = limitCall('limitRateOffsetMagnitude', idx, [0, 0.02, 0.05, 0.10][Number(idx)] ?? 0);
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    return applyLimitRateOffset(inverted && mag > 0 ? -mag : mag);
  }

  // NEAR DCL 的点价上下文：池子 id 解析一次，把 point↔rate 两个换算端口一起交给 Domain。
  function limitTickContext(sellToken, buyToken) {
    const st = getState();
    const lo = getLimitOrders();
    if (!lo || !sellToken || !buyToken) return null;
    const poolId = (st.limit.poolInfo && st.limit.poolInfo.poolId)
      || lo.resolveNearLimitPoolId(sellToken.contractAddress, buyToken.contractAddress);
    if (!poolId) return null;
    const tickCtx = {
      sellToken: sellToken.contractAddress,
      buyToken: buyToken.contractAddress,
      poolId,
      poolInfo: st.limit.poolInfo,
      sellDecimals: sellToken.decimals,
      buyDecimals: buyToken.decimals
    };
    return {
      poolId,
      tickCtx,
      pointToPrice: (point) => lo.dclPointToPrice({ point, ...tickCtx }),
      priceToPoint: (rateOutPerIn) => lo.priceToDclPoint({ rateOutPerIn, ...tickCtx })
    };
  }

  function stepLimitDclPoint(dir) {
    const st = getState();
    const lo = getLimitOrders();
    if (!lo || st.limit.chain !== 'near') return;
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const tick = limitTickContext(sellToken, buyToken);
    if (!tick) return;
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const desc = typeof lo.parsePoolDescriptor === 'function' ? lo.parsePoolDescriptor(tick.poolId, st.limit.poolInfo) : null;
    const delta = (st.limit.poolInfo && st.limit.poolInfo.pointDelta)
      || (desc && desc.pointDelta)
      || (typeof lo.feeToPointDelta === 'function' ? lo.feeToPointDelta(String(tick.poolId).split('|')[2]) : 40);
    const tokenX = (st.limit.poolInfo && st.limit.poolInfo.tokenX) || (desc && desc.tokenX) || String(tick.poolId).split('|')[0];
    const sellIsX = lo.normalizeNearContract(sellToken.contractAddress) === tokenX;
    let curPt = st.limit.snappedPoint;
    if (curPt === null || curPt === undefined) {
      const ref = Number(st.limit.targetRate || st.limit.liveMarketRate);
      if (!Number.isFinite(ref) || ref <= 0) return;
      curPt = tick.priceToPoint(ref);
    }
    if (!Number.isFinite(Number(curPt))) return;
    const visualDir = inverted ? -Number(dir) : Number(dir);
    const rawNextPt = Number(curPt) + (visualDir >= 0 ? 1 : -1) * (sellIsX ? delta : -delta);
    const nextPt = typeof lo.clampDclPoint === 'function'
      ? lo.clampDclPoint(rawNextPt, delta)
      : Math.max(-800000, Math.min(800000, rawNextPt));
    const nextRate = tick.pointToPrice(nextPt);
    st.limit.snappedPoint = nextPt;
    st.limit.targetRate = Number(nextRate.toPrecision(6)).toString();
    if ($('limit-target-rate')) {
      $('limit-target-rate').value = toLimitDisplayPrice(nextRate, inverted);
    }
    renderLimitOrderCalculations();
  }

  function toggleLimitSplitTicks(checked) {
    getState().limit.splitTwoTicks = Boolean(checked);
    renderLimitOrderCalculations();
  }

  function setLimitExpiryDays(days) {
    const st = getState();
    st.limit.expiryDays = limitCall('normalizeLimitExpiryDays', days, Number(days) || 7);
    // 有效期胶囊的 active 态由 Preact（LimitOrderFormPanel）按视图模型渲染，旧分片不再二次切 class。
    renderLimitOrderCalculations();
  }

  function setLimitOrdersTab(tab) {
    const st = getState();
    st.limit.ordersTab = tab === 'history' ? 'history' : 'active';
    // 标签页 active 态同样由 Preact 按视图模型渲染。
    renderLimitOrdersList();
  }

  function evaluateLimitOrderState() {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const evaluate = limitUiFn('evaluateLimitSubmitState');
    if (!evaluate) return { disabled: true, action: 'submit', text: t('当前链不支持限价单', 'Unsupported chain'), error: '' };
    let evmSellBaseRaw = null;
    if (lo && sellToken && lo.isEvmChainLimitSupported(chain)) {
      try { evmSellBaseRaw = contracts.toBaseUnits(String(st.limit.amountIn || '0').trim(), sellToken.decimals); } catch (_) {}
    }
    const wnearEntry = wallet && wallet.nearNep141Balances && wallet.nearNep141Balances['wrap.near'];
    const resolved = evaluate({
      chain,
      submitting: Boolean(st.limit.submitting),
      hasWallet: Boolean(wallet),
      hasSellToken: Boolean(sellToken),
      hasBuyToken: Boolean(buyToken),
      amountIn: st.limit.amountIn,
      targetRate: st.limit.targetRate,
      sellBalance: wallet && sellToken ? getLimitTokenBalance(wallet, sellToken) : null,
      sellPrice: sellToken ? limitTokenPrice(sellToken) : null,
      sellSymbol: sellToken && sellToken.symbol,
      sellContract: sellToken && sellToken.contractAddress,
      nearChainBalance: wallet ? contracts?.resolveWalletChainBalance(wallet, 'near') : null,
      nearWrappedBalance: Number((wnearEntry && typeof wnearEntry === 'object') ? (wnearEntry.formatted ?? 0) : (wnearEntry || 0)),
      dclStorageRegistered: st.limit.dclStorageRegistered,
      nearPoolAvailable: !(lo && sellToken && buyToken) || Boolean(lo.resolveNearLimitPoolId(sellToken.contractAddress, buyToken.contractAddress)),
      solUnavailable: Boolean(st.limit.solUnavailable),
      evmAllowanceRaw: st.limit.evmAllowanceRaw,
      evmAllowanceFailed: Boolean(st.limit.evmAllowanceFailed),
      evmSellBaseRaw,
      nativeGasBalance: wallet ? contracts?.resolveWalletChainBalance(wallet, chain) : null,
      supportsEvm: Boolean(lo && lo.isEvmChainLimitSupported(chain)),
      evmConfig: lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null,
      sellIsNative: Boolean(lo && sellToken && (chain === 'sol' ? sellToken.contractAddress === lo.SOL_NATIVE_MINT : lo.isEvmNativeSentinel(sellToken.contractAddress))),
      limits: {
        dclStorageDeposit: Number(lo?.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
        dclGasReserve: Number(lo?.DCL_GAS_RESERVE_NEAR ?? 0.05),
        solMinUsd: Number(lo?.SOL_LIMIT_MIN_USD ?? 5),
        solGasReserve: Number(lo?.SOL_LIMIT_GAS_RESERVE ?? 0.005)
      }
    });
    const params = resolved.params || {};
    const symbol = params.symbol || (sellToken && sellToken.symbol);
    switch (resolved.code) {
      case 'submitting': return { disabled: true, action: 'submit', text: t('提交中...', 'Submitting...'), error: '' };
      case 'no_pair': return { disabled: true, action: 'submit', text: t('请选择挂单币对', 'Select limit pair'), error: '' };
      case 'no_pool': return { disabled: true, action: 'submit', text: t('该币对暂无流动性池', 'No pool for pair'), error: '' };
      case 'need_input': return { disabled: true, action: 'submit', text: t('请输入数量与目标价', 'Enter amount & target price'), error: '' };
      case 'insufficient_sell': return { disabled: true, action: 'submit', text: t(`${symbol} 余额不足`, `Insufficient ${symbol}`), error: '' };
      case 'need_near_for_wrap': return { disabled: true, action: 'submit', text: t(`NEAR 余额不足 (需 ${params.required.toFixed(2)} NEAR)`, `Need ${params.required.toFixed(2)} NEAR`), error: '' };
      case 'auto_wrap': return { disabled: false, action: 'submit', text: t(`自动封装 ${formatBal(params.wrapShortfall, 4)} NEAR 并提交限价单`, `Auto-Wrap ${formatBal(params.wrapShortfall, 4)} NEAR & Place Limit Order`), error: '' };
      case 'sol_unavailable': return { disabled: true, action: 'submit', text: t('Solana 限价单服务暂不可用', 'Solana limit service unavailable'), error: '' };
      case 'below_min_usd': return { disabled: true, action: 'submit', text: t(`低于最低限额 ($${params.minUsd})`, `Below $${params.minUsd} min`), error: '' };
      case 'insufficient_sol': return { disabled: true, action: 'submit', text: t('SOL 余额不足 (含可退租金)', 'Insufficient SOL (+ rent)'), error: '' };
      case 'insufficient_sol_rent': return { disabled: true, action: 'submit', text: t(`SOL 租金不足 (需 ${params.needed} SOL)`, `Need ${params.needed} SOL`), error: '' };
      case 'wrap_native': return { disabled: true, action: 'submit', text: t(`请先封装为 ${params.wrappedSymbol}`, `Wrap to ${params.wrappedSymbol} first`), error: '' };
      case 'checking_allowance': return { disabled: true, action: 'submit', text: t('正在检查授权...', 'Checking allowance...'), error: '' };
      case 'retry_allowance': return { disabled: false, action: 'retry_allowance', text: t('授权检查失败 · 点击重试', 'Allowance check failed · Retry'), error: '' };
      case 'insufficient_gas': return { disabled: true, action: 'approve', text: t(`${String(chain).toUpperCase()} Gas 不足 (需 >= ${params.gasReserve})`, `Insufficient ${String(chain).toUpperCase()} gas (>= ${params.gasReserve})`), error: '' };
      case 'approve': return { disabled: false, action: 'approve', text: t(`授权 ${symbol}`, `Approve ${symbol}`), error: '' };
      case 'ready': return { disabled: false, action: 'submit', text: t('提交限价单', 'Place Limit Order'), error: '' };
      default: return { disabled: true, action: 'submit', text: t('当前链不支持限价单', 'Unsupported chain'), error: '' };
    }
  }

  // 挂单列表与下单表单派生读面在浏览器里由 Preact 独占（LimitOrdersPanel / LimitOrderFormPanel）：
  // 本分片只算一次视图模型推给框架（fw.setPanelProps），不再逐节点写 textContent / innerHTML / className。
  // 阈值与可用性判定仍走 Domain（src/domain/limit/*），这里只做取数、格式化与中英文案。
  let _limitPanelBridgeWarned = false;

  function getLimitFrameworkBridge() {
    return (typeof window !== 'undefined' && window.NearCAFramework)
      || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
  }

  // 劣于市价的参照价：NEAR 优先用池子当前点，其余链用实时报价。
  function limitWorseMarketRate(chain, tick) {
    const st = getState();
    return limitCall('resolveLimitMarketRate', {
      poolInfo: st.limit.poolInfo,
      liveMarketRate: st.limit.liveMarketRate,
      pointToRate: chain === 'near' && tick ? tick.pointToPrice : null
    }, st.limit.liveMarketRate);
  }

  function buildLimitFormViewModel() {
    const st = getState();
    const lo = getLimitOrders();
    const wallet = st.getActiveWallet();
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted, baseSymbol, quoteSymbol } = resolveLimitPriceOrientation(sellToken, buyToken);
    const amt = Number(st.limit.amountIn);
    const tick = chain === 'near' ? limitTickContext(sellToken, buyToken) : null;
    const preview = limitCall('planLimitTickPreview', {
      rate: st.limit.targetRate,
      snappedPoint: st.limit.snappedPoint,
      splitTwoTicks: Boolean(st.limit.splitTwoTicks),
      amount: st.limit.amountIn,
      ports: tick
    }, null);
    if (preview && (st.limit.snappedPoint === null || st.limit.snappedPoint === undefined)) st.limit.snappedPoint = preview.point;
    const rate = preview ? preview.appliedRate : Number(st.limit.targetRate);

    // 展示方向：反转时把 canonical 汇率取倒数再格式化（文案属 UI）。
    const asDisplay = (value) => (inverted && value > 0 ? 1 / value : value);
    let snappedTick = '--';
    let splitPreview = '';
    if (preview && sellToken && buyToken) {
      snappedTick = `1 ${baseSymbol} = ${formatBal(asDisplay(preview.exactRate), 4)} ${quoteSymbol}`;
      if (preview.legs) {
        const unit = inverted ? sellToken.symbol : buyToken.symbol;
        const legs = preview.legs.map((leg) => (leg.amount === null
          ? `50% @ ${formatBal(asDisplay(leg.rate), 4)} ${unit}`
          : `${formatBal(leg.amount, 4)} ${sellToken.symbol} @ ${formatBal(asDisplay(leg.rate), 4)} ${unit}`));
        splitPreview = `${t('将拆分为', 'Splits into')}: ${legs.join('  +  ')}`;
      }
    }

    const estOut = (Number.isFinite(amt) && amt > 0 && Number.isFinite(rate) && rate > 0) ? (amt * rate) : null;
    const feeRaw = tick ? Number((st.limit.poolInfo && st.limit.poolInfo.fee) || String(tick.poolId).split('|')[2] || 0) : 0;
    const showPoolFee = chain === 'near' && Number.isFinite(feeRaw) && feeRaw > 0;

    const notice = limitPriceNotice({ rate, marketRate: limitWorseMarketRate(chain, tick), inverted });
    const mkt = Number(st.limit.liveMarketRate);

    const sellPrice = limitTokenPrice(sellToken);
    const buyPrice = limitTokenPrice(buyToken);
    const dispRate = (inverted && Number(st.limit.targetRate) > 0) ? (1 / Number(st.limit.targetRate)) : Number(st.limit.targetRate);
    const quoteUnitUsd = inverted ? sellPrice : buyPrice;
    const equivUsd = (sellToken && buyToken && Number.isFinite(dispRate) && dispRate > 0 && quoteUnitUsd && quoteUnitUsd > 0)
      ? formatTokenPrice(dispRate * quoteUnitUsd) : '--';

    const sellBal = sellToken ? getLimitTokenBalance(wallet, sellToken) : null;
    const buyBal = buyToken ? getLimitTokenBalance(wallet, buyToken) : null;
    const netLabelOf = (tok) => {
      if (!tok) return '--';
      const net = tok.networkName || chain.toUpperCase();
      const pxStr = formatTokenPrice(getTokenUnitPrice(tok));
      return pxStr !== '--' ? `${net} · ${pxStr}` : net;
    };

    const evmCfg = lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null;
    const showWrapBtn = Boolean(wallet && sellToken) && limitCall('shouldShowLimitWrapButton', {
      chain,
      sellContract: sellToken.contractAddress,
      nativeBalance: Number(wallet.nativeBalances?.[chain] || 0),
      evmConfig: evmCfg
    }, false);

    const btnState = evaluateLimitOrderState();
    return {
      chain,
      isEn: st.lang === 'en',
      expiryDays: st.limit.expiryDays || 7,
      ordersTab: st.limit.ordersTab === 'history' ? 'history' : 'active',
      offsetLabels: inverted ? ['-2%', '-5%', '-10%'] : ['+2%', '+5%', '+10%'],
      sellBalance: sellToken ? `${formatBal(sellBal, 6)} ${sellToken.symbol}` : '--',
      buyBalance: buyToken ? `${formatBal(buyBal, 6)} ${buyToken.symbol}` : '--',
      sellNet: netLabelOf(sellToken),
      buyNet: netLabelOf(buyToken),
      ratePrefix: sellToken && buyToken ? `1 ${baseSymbol} =` : '1 -- =',
      rateSuffix: sellToken && buyToken ? quoteSymbol : '--',
      marketRate: (Number.isFinite(mkt) && mkt > 0 && sellToken && buyToken)
        ? `1 ${baseSymbol} = ${formatBal(inverted ? (1 / mkt) : mkt, 5)} ${quoteSymbol}` : '--',
      targetUsdHint: equivUsd !== '--' ? `1 ${baseSymbol} ≈ ${equivUsd}` : '',
      snappedTick,
      splitPreview,
      estOut: estOut !== null && buyToken ? `${formatBal(estOut, 6)} ${buyToken.symbol}` : '--',
      estOutValue: estOut !== null ? formatBal(estOut, 6) : '',
      poolFee: showPoolFee ? `${Number((feeRaw / 10000).toFixed(4))}%` : '--',
      gas: chain === 'near' ? '~0.005 NEAR' : (chain === 'sol' ? '~0.0001 SOL' : t('0 Gas (离线签名)', '0 Gas (Off-chain)')),
      deposit: chain === 'near'
        ? (st.limit.dclStorageRegistered === true ? '0 NEAR'
          : (st.limit.dclStorageRegistered === false ? t('0.5 NEAR (首次可退)', '0.5 NEAR (Refundable)') : t('首次 0.5 NEAR / 已注册 0', '0.5 NEAR once / 0')))
        : (chain === 'sol' ? t('~0.0025 SOL (退回)', '~0.0025 SOL (Refundable)') : '0'),
      minOrder: chain === 'near' ? t('无限制', 'None')
        : (chain === 'sol' ? `$${lo ? lo.SOL_LIMIT_MIN_USD : 5}` : (evmCfg ? `$${evmCfg.minUsd}` : '--')),
      usdIn: (Number.isFinite(amt) && amt > 0 && sellPrice) ? formatUsd(amt * sellPrice) : '--',
      usdOut: (estOut !== null && buyPrice) ? formatUsd(estOut * buyPrice) : '--',
      warning: notice.level === 'none'
        ? ''
        : (notice.side === 'buy'
          ? t(
            `⚠️ 买单价高于市价 +${notice.displayPct.toFixed(1)}%，可能按更差价格立即成交，请核对目标价`,
            `⚠️ Buy price is +${notice.displayPct.toFixed(1)}% above market and may fill immediately at a worse rate`
          )
          : t(
            `⚠️ 卖单价低于市价 -${notice.pct.toFixed(1)}%，可能按更差价格立即成交，请核对目标价`,
            `⚠️ Sell price is -${notice.pct.toFixed(1)}% below market and may fill immediately at a worse rate`
          )),
      warningTone: notice.tone,
      error: st.limit.errorMsg || '',
      submitText: btnState.text,
      submitDisabled: Boolean(btnState.disabled),
      showNearTickControls: chain === 'near',
      showSplitRow: chain === 'near',
      showExpiryRow: chain !== 'near',
      showWrapBtn,
      showPoolFee
    };
  }

  /**
   * 把「挂单列表 + 表单读面」一次性推给 Preact 岛（#limit-orders-list 的 PanelSlot）。
   * 桥接缺失（旧 bundle / 未加载框架）时显式留痕，且不再回退到旧分片自绘列表，杜绝第二份 DOM。
   */
  function pushLimitPanelProps(formVm = null) {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const fw = getLimitFrameworkBridge();
    if (!lo || !contracts || !fw || typeof fw.setPanelProps !== 'function') {
      if (!_limitPanelBridgeWarned) {
        _limitPanelBridgeWarned = true;
        console.warn('[limit] Preact panel bridge unavailable; order list/form readouts are not rendered');
      }
      return false;
    }
    const chain = st.limit.chain || 'near';
    const ordersView = limitCall('selectLimitOrdersView', { active: st.limit.ordersActive, history: st.limit.ordersHistory, tab: st.limit.ordersTab }, {
      isHistory: st.limit.ordersTab === 'history',
      items: ((st.limit.ordersTab === 'history' ? st.limit.ordersHistory : st.limit.ordersActive) || []).slice(0, 20)
    });
    fw.setPanelProps('limit-orders-list', {
      chain,
      isHistory: ordersView.isHistory,
      items: ordersView.items,
      tokenList: getLimitTokenListForChain(chain),
      rateLimited: Boolean(st.limit.rateLimited),
      ordersLoading: Boolean(st.limit.ordersLoading),
      cancellingOrderId: st.limit.cancellingOrderId || '',
      claimingOrderId: st.limit.claimingOrderId || '',
      isEn: st.lang === 'en',
      formatBal,
      fromBaseUnits: contracts.fromBaseUnits,
      dclPointToPrice: lo.dclPointToPrice,
      form: formVm || buildLimitFormViewModel()
    });
    return true;
  }

  function renderLimitOrderCalculations() {
    const vm = buildLimitFormViewModel();
    const amountOutEl = $('limit-amount-out');
    if (amountOutEl && amountOutEl.value !== vm.estOutValue) amountOutEl.value = vm.estOutValue;
    pushLimitPanelProps(vm);
  }
