  // ==================== Multi-Chain Limit Orders UI Controller ====================

  // 限价单的纯逻辑全部在 Domain（src/domain/limit/*）：
  // - price.mjs / selection.mjs / eligibility.mjs：价格方向、币种目录、可用性判定；
  // - form-model.mjs：表单视图模型、劣于市价提示、下单按钮 code→文案、动作闸门、清理补丁；
  // - dcl-tuning.mjs：池子点价上下文、档位步进、偏移价对齐；
  // - market-context.mjs：各链实时参考价取数策略（端口注入）；
  // - action-runner.mjs：下单/授权的交易生命周期（预览→生物识别→步骤条→授权轮询→下单）。
  // 本分片只留取数、State 落笔、DOM 通道与端口注入：表单与挂单列表的 DOM 落笔归 Preact
  // （src/app/components/LimitOrder*.jsx），浏览器读 NearCAExecution.limitUi，Node 单测 safeRequire 真实模块；
  // 都缺失时显式回退（留空态 / 不提示），并一次性 console.warn，绝不伪造价格或余额。
  let _limitDomainModules = null;
  const _limitUiWarned = new Set();
  function limitDomainModules() {
    if (!_limitDomainModules) {
      _limitDomainModules = [
        safeRequire('./domain/limit/price.mjs'),
        safeRequire('./domain/limit/selection.mjs'),
        safeRequire('./domain/limit/form-model.mjs'),
        safeRequire('./domain/limit/dcl-tuning.mjs'),
        safeRequire('./domain/limit/market-context.mjs'),
        safeRequire('./domain/limit/action-runner.mjs'),
        safeRequire('./domain/limit/submit-view.mjs'),
        safeRequire('./domain/limit/panel-model.mjs')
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
  const limitText = (pair, fallback = '') => (pair ? t(pair.zh, pair.en) : fallback);

  const limitExpiry = (days) => limitCall('resolveLimitExpiry', { days }, { days: Number(days) || 7, expiresAt: Math.floor(Date.now() / 1000) + (Number(days) || 7) * 86400 });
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

  // 代币可卖余额：NEAR 走 wrap.near 的「wNEAR + 原生 NEAR − Gas/押金」口径，其余链用钱包余额。
  function getLimitTokenBalance(wallet, token) {
    const lo = getLimitOrders();
    const st = getState();
    return limitCall('resolveLimitTokenBalance', {
      wallet,
      token,
      nearChainBalance: Number(getContracts()?.resolveWalletChainBalance(wallet, 'near') || 0),
      gasReserve: Number(lo?.DCL_GAS_RESERVE_NEAR ?? 0.05),
      storageDeposit: Number(lo?.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
      storageRegistered: st.limit?.dclStorageRegistered === true,
      nativeBalanceOf: getWalletNativeBalanceForToken
    }, null);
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
    [['swap-market-panel', next !== 'market'], ['swap-limit-panel', next !== 'limit']].forEach(([id, hidden]) => $(id)?.classList.toggle('hidden', hidden));
    [['swap-mode-market-btn', next === 'market'], ['swap-mode-limit-btn', next === 'limit']].forEach(([id, active]) => $(id)?.classList.toggle('active', active));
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
    // 委托价的显示方向由 Preact（LimitOrderFormPanel）按视图模型重写 value，旧层不再直写输入框。
    st.limit.priceInverted = !inverted;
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
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const plan = limitCall('planLimitRateOffset', {
      baseRate: st.limit.liveMarketRate || st.limit.targetRate,
      inverted,
      pct,
      tick: st.limit.chain === 'near' ? limitTickContext(sellToken, buyToken) : null
    }, null);
    if (!plan) {
      showToast(t('暂无实时参考价', 'Live reference price unavailable'));
      return;
    }
    st.limit.snappedPoint = plan.point;
    st.limit.targetRate = plan.targetRate;
    if ($('limit-target-rate')) $('limit-target-rate').value = toLimitDisplayPrice(plan.rate, inverted);
    renderLimitOrderCalculations();
  }

  function applyLimitRateOffsetByIndex(idx) {
    const mag = limitCall('limitRateOffsetMagnitude', idx, [0, 0.02, 0.05, 0.10][Number(idx)] ?? 0);
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    return applyLimitRateOffset(inverted && mag > 0 ? -mag : mag);
  }

  // NEAR DCL 点价上下文：池子 id 解析一次，point↔rate 两个换算端口一起交给 Domain。
  function limitTickContext(sellToken, buyToken) {
    const lo = getLimitOrders();
    if (!lo || !sellToken || !buyToken) return null;
    return limitCall('buildLimitTick', {
      sellToken,
      buyToken,
      poolInfo: getState().limit.poolInfo,
      resolvePoolId: (sell, buy) => lo.resolveNearLimitPoolId(sell, buy),
      ports: {
        pointToPrice: (args) => lo.dclPointToPrice(args),
        priceToPoint: (args) => lo.priceToDclPoint(args)
      }
    }, null);
  }

  function stepLimitDclPoint(dir) {
    const st = getState();
    const lo = getLimitOrders();
    if (!lo || st.limit.chain !== 'near') return;
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const tick = limitTickContext(sellToken, buyToken);
    if (!tick) return;
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const geometry = limitCall('resolveLimitTickGeometry', { poolId: tick.poolId, poolInfo: st.limit.poolInfo }, { pointDelta: 40, tokenX: String(tick.poolId).split('|')[0] });
    const sellIsX = lo.normalizeNearContract(sellToken.contractAddress) === geometry.tokenX;
    const plan = limitCall('planLimitTickStep', {
      direction: dir,
      inverted,
      sellIsX,
      pointDelta: geometry.pointDelta,
      point: st.limit.snappedPoint,
      targetRate: st.limit.targetRate,
      liveMarketRate: st.limit.liveMarketRate,
      tick
    }, null);
    if (!plan) return;
    st.limit.snappedPoint = plan.point;
    st.limit.targetRate = plan.targetRate;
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

  // 限价单 Domain 端口的公共底座（150/151 共用）：把链适配器的方法批量绑成端口。
  // `bind` 只在适配器真的提供该函数时才产出端口（缺失保持 null），Domain 侧 `typeof p.x === 'function'`
  // 的缺端口判断仍然有效；这样既不必抄 30 行箭头函数，也不会把缺失方法伪装成可用。
  function limitBindPorts(target, pairs) {
    return Object.fromEntries(pairs.map(([port, method]) => [
      port,
      target && typeof target[method] === 'function' ? (...args) => target[method](...args) : null
    ]));
  }

  function limitChainPorts(chain) {
    const lo = getLimitOrders();
    const contracts = getContracts();
    const ownerOf = (w) => (w ? ((contracts && contracts.resolveWalletEvmSender && contracts.resolveWalletEvmSender(w)) || w.mpcEvmAddress || w.evmAddress) : null);
    return {
      ...limitBindPorts(lo, [
        ['resolvePoolId', 'resolveNearLimitPoolId'], ['pointToPrice', 'dclPointToPrice'], ['priceToPoint', 'priceToDclPoint'],
        ['fetchPool', 'fetchNearDclPoolInfo'], ['checkStorage', 'checkNearDclStorage'], ['checkEvmAllowance', 'checkEvmCowAllowance'],
        ['approveEvm', 'approveEvmCowToken'], ['placeNear', 'placeNearDclLimitOrder'], ['placeSol', 'placeSolanaLimitOrder'],
        ['placeEvm', 'placeEvmCowLimitOrder'], ['wrapNear', 'wrapNearForLimit'], ['wrapEvm', 'wrapEvmNativeForLimit'],
        ['claimNear', 'claimNearDclOrder'], ['cancelNear', 'cancelNearDclOrder'], ['cancelSolana', 'cancelSolanaLimitOrder'],
        ['cancelEvm', 'cancelEvmCowOrder'], ['fetchNear', 'fetchNearDclOrders'], ['fetchSolana', 'fetchSolanaLimitOrders'],
        ['fetchEvm', 'fetchEvmCowOrders']
      ]),
      ...limitBindPorts(contracts, [
        ['toBaseUnits', 'toBaseUnits'], ['fromBaseUnits', 'fromBaseUnits'], ['chainBalance', 'resolveWalletChainBalance'],
        ['quoteNearRef', 'quoteNearRefFinanceSwap'], ['quoteSolana', 'quoteSolanaJupiterSwap'], ['quoteEvm', 'quoteEvmDexSwap']
      ]),
      supportsEvm: Boolean(lo && lo.isEvmChainLimitSupported(chain)),
      ensureEthers: () => ensureEthersLoaded(),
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

  function limitOrderLimits(lo) {
    return {
      dclStorageDeposit: Number(lo?.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
      dclGasReserve: Number(lo?.DCL_GAS_RESERVE_NEAR ?? 0.05),
      solMinUsd: Number(lo?.SOL_LIMIT_MIN_USD ?? 5),
      solGasReserve: Number(lo?.SOL_LIMIT_GAS_RESERVE ?? 0.005)
    };
  }

  // 下单按钮读面：取数与文案都在 Domain（submit-view.mjs + panel-model.mjs），旧层只做语言选择。
  function evaluateLimitOrderState() {
    const st = getState();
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

  // 挂单列表与下单表单派生读面在浏览器里由 Preact 独占（LimitOrdersPanel / LimitOrderFormPanel）：
  // 本分片只算一次视图模型推给框架（fw.setPanelProps），不再逐节点写 textContent / innerHTML / className。
  // 阈值与可用性判定仍走 Domain（src/domain/limit/*），这里只做取数、格式化与中英文案。
  let _limitPanelBridgeWarned = false;

  function getLimitFrameworkBridge() {
    return (typeof window !== 'undefined' && window.NearCAFramework)
      || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
  }

  function buildLimitFormViewModel() {
    const st = getState();
    const lo = getLimitOrders();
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
      ports: { ...limitChainPorts(chain), t, formatBal, formatTokenPrice, formatUsd, unitPriceOf: getTokenUnitPrice, solMinUsd: lo ? lo.SOL_LIMIT_MIN_USD : 5 }
    }, null);
    if (!view) return {};
    // 首个预览档位回写 State：后续刷新沿用链上对齐后的 point（缺失才写，不覆盖用户手动步进）。
    if ((st.limit.snappedPoint === null || st.limit.snappedPoint === undefined) && view.snappedPoint !== null && view.snappedPoint !== undefined) {
      st.limit.snappedPoint = view.snappedPoint;
    }
    return view.form;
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
    fw.setPanelProps('limit-orders-list', limitCall('buildLimitOrdersPanelProps', {
      chain,
      lang: st.lang,
      limitState: st.limit,
      tokenList: getLimitTokenListForChain(chain),
      form: formVm || buildLimitFormViewModel(),
      ports: { ...limitChainPorts(chain), formatBal }
    }, null));
    return true;
  }

  function renderLimitOrderCalculations() {
    // 预计获得的输入框（#limit-amount-out）、金额与目标价都由 Preact 按视图模型落笔。
    pushLimitPanelProps(buildLimitFormViewModel());
  }
