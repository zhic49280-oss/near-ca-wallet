  function renderLimitOrderView() {
    const st = getState();
    if (!st.getActiveWallet()) return;

    // 表单（币种按钮品类/图标、金额、目标价、预计获得、拆档开关）的 DOM 落笔已全部交给 Preact
    // （LimitOrderFormPanel.applyLimitFormPanel）；本函数只刷新 State 派生值并把视图模型推过去。
    st.limit.expiryDays = limitCall('normalizeLimitExpiryDays', st.limit.expiryDays || 7, Number(st.limit.expiryDays) || 7);
    renderLimitOrderCalculations();
  }

  let _limitCtxSeq = 0;
  let _limitOrdSeq = 0;
  let _limitOrderActionInFlight = false;

  // 限价表单固定节点的唯一写入者是 src/app/components/LimitOrderFormPanel.jsx（`applyLimitFormPanel`）。
  // 经典脚本不能 import ESM，按 HomePanel / TokenDetailPanel 的既有约定读全局通道；
  // 「刷新 / 封装」按钮必须同帧反馈（AGENTS §4 移动端必查第 1 条），所以走桥的同步落笔，不等 Preact 微任务。
  function limitFormPanelBridge() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g.__NEARCA_LIMIT_FORM_PANEL__ : null;
    return bridge && typeof bridge.apply === 'function' ? bridge : null;
  }

  // 文案（中英）唯一来源仍是本层，Preact 只负责禁用与落字。
  function setLimitButtonBusy(kind, busy) {
    const bridge = limitFormPanelBridge();
    const apply = bridge && typeof bridge[kind] === 'function' ? bridge[kind] : null;
    if (!apply) return;
    apply(kind === 'setRefreshBusy'
      ? { busy, busyText: t('刷新中...', 'Refreshing...'), idleText: t('刷新', 'Refresh') }
      : { busy, busyText: t('封装中...', 'Wrapping...'), idleText: t('封装', 'Wrap') });
  }

  async function refreshLimitMarketContextAsync() {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!lo || !contracts || !wallet) return;

    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;
    const reqSeq = ++_limitCtxSeq;
    const activeWalletId = wallet.id;
    const sellContract = sellToken.contractAddress;
    const isStaleCtx = () => {
      const curWallet = st.getActiveWallet();
      const curSell = resolveLimitSelectedTokens().sellToken;
      return reqSeq !== _limitCtxSeq
        || (st.limit.chain || 'near') !== chain
        || !curWallet
        || curWallet.id !== activeWalletId
        || !curSell
        || curSell.contractAddress !== sellContract;
    };

    if (lo.isEvmChainLimitSupported(chain)) {
      await ensureEthersLoaded().catch(() => {});
      if (isStaleCtx()) return;
    }

    let liveRate = null;
    if (chain === 'near') {
      const sender = wallet.nearNamedAccount || wallet.nearAddress;
      const poolId = lo.resolveNearLimitPoolId(sellToken.contractAddress, buyToken.contractAddress);
      const [poolInfo, storageState] = await Promise.all([
        poolId ? lo.fetchNearDclPoolInfo(poolId).catch(() => null) : Promise.resolve(null),
        sender ? lo.checkNearDclStorage(sender).catch(() => null) : Promise.resolve(null)
      ]);
      if (isStaleCtx()) return;
      if (poolInfo) st.limit.poolInfo = poolInfo;
      if (storageState) st.limit.dclStorageRegistered = Boolean(storageState.registered);
      if (poolInfo && Number.isFinite(Number(poolInfo.currentPoint))) {
        try {
          const dclRate = lo.dclPointToPrice({
            point: poolInfo.currentPoint,
            sellToken: sellToken.contractAddress,
            poolId,
            poolInfo,
            sellDecimals: sellToken.decimals,
            buyDecimals: buyToken.decimals
          });
          if (Number.isFinite(dclRate) && dclRate > 0) liveRate = dclRate;
        } catch (_) {}
      }
      if (liveRate === null) {
        const oneUnit = contracts.toBaseUnits('1', sellToken.decimals);
        const refQuote = await contracts.quoteNearRefFinanceSwap({
          tokenIn: sellToken.contractAddress,
          tokenOut: buyToken.contractAddress,
          amountRaw: oneUnit,
          slippageBps: 100
        }).catch(() => null);
        if (refQuote && refQuote.ok && refQuote.amountOut) {
          const outNum = Number(contracts.fromBaseUnits(refQuote.amountOut, buyToken.decimals));
          if (Number.isFinite(outNum) && outNum > 0) liveRate = outNum;
        }
      }
    } else if (chain === 'sol') {
      const oneUnit = contracts.toBaseUnits('1', sellToken.decimals);
      const q = await contracts.quoteSolanaJupiterSwap({
        inputMint: sellToken.contractAddress,
        outputMint: buyToken.contractAddress,
        amountRaw: oneUnit,
        slippageBps: 100
      }).catch(() => null);
      if (q && q.outAmount) {
        const outNum = Number(contracts.fromBaseUnits(String(q.outAmount), buyToken.decimals));
        if (Number.isFinite(outNum) && outNum > 0) liveRate = outNum;
      }
    } else if (lo.isEvmChainLimitSupported(chain)) {
      const owner = (contracts.resolveWalletEvmSender && contracts.resolveWalletEvmSender(wallet)) || wallet.mpcEvmAddress || wallet.evmAddress;
      const oneUnit = contracts.toBaseUnits('1', sellToken.decimals);
      const [allowance, q] = await Promise.all([
        owner ? lo.checkEvmCowAllowance({ chainKey: chain, owner, tokenAddress: sellToken.contractAddress }).catch(() => null) : Promise.resolve(null),
        contracts.quoteEvmDexSwap({
          chainKey: chain,
          srcToken: sellToken.contractAddress,
          destToken: buyToken.contractAddress,
          srcDecimals: sellToken.decimals,
          destDecimals: buyToken.decimals,
          amountRaw: oneUnit,
          fromAddress: owner
        }).catch(() => null)
      ]);
      if (isStaleCtx()) return;
      if (allowance !== null) {
        st.limit.evmAllowanceRaw = allowance.toString();
        st.limit.evmAllowanceFailed = false;
      } else if (owner) {
        st.limit.evmAllowanceFailed = true;
      }
      const evmOutRaw = q && (q.destAmountRaw || q.amountOut);
      if (evmOutRaw) {
        const outNum = Number(contracts.fromBaseUnits(String(evmOutRaw), buyToken.decimals));
        if (Number.isFinite(outNum) && outNum > 0) liveRate = outNum;
      }
    }

    if (liveRate === null) {
      const sp = limitTokenPrice(sellToken);
      const bp = limitTokenPrice(buyToken);
      if (sp && bp && bp > 0) liveRate = sp / bp;
    }

    if (isStaleCtx()) return;
    // 只记录实时参考价；目标价必须由用户显式设定（点「现价」偏移胶囊或手输），
    // 不再静默预填 —— 否则关闭面板再打开会把上一次的草稿「复活」成非空目标价（AGENTS §4 双清红线）。
    if (liveRate !== null && Number.isFinite(liveRate) && liveRate > 0) st.limit.liveMarketRate = liveRate;
    renderLimitOrderCalculations();
  }

  async function refreshLimitOrdersAsync(showFeedback = false) {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!lo || !wallet) return;
    const reqSeq = ++_limitOrdSeq;
    const activeWalletId = wallet.id;
    const chain = st.limit.chain || 'near';
    st.limit.ordersLoading = true;
    st.limit.rateLimited = false;
    if ((!Array.isArray(st.limit.ordersActive) || st.limit.ordersActive.length === 0)
      && (!Array.isArray(st.limit.ordersHistory) || st.limit.ordersHistory.length === 0)) {
      renderLimitOrdersList();
    }
    // 刷新按钮的禁用与 loading 文案由 Preact（LimitOrderFormPanel.setRefreshBusy）同帧落笔。
    if (showFeedback) setLimitButtonBusy('setRefreshBusy', true);
    try {
      let res;
      if (chain === 'near') {
        const sender = wallet.nearNamedAccount || wallet.nearAddress;
        res = await lo.fetchNearDclOrders(sender);
      } else if (chain === 'sol') {
        res = await lo.fetchSolanaLimitOrders(wallet.solAddress);
      } else if (lo.isEvmChainLimitSupported(chain)) {
        const owner = (contracts && contracts.resolveWalletEvmSender && contracts.resolveWalletEvmSender(wallet)) || wallet.mpcEvmAddress || wallet.evmAddress;
        res = await lo.fetchEvmCowOrders(chain, owner);
      }
      if (reqSeq !== _limitOrdSeq || (st.limit.chain || 'near') !== chain || st.getActiveWallet()?.id !== activeWalletId) return;
      if (res) {
        st.limit.ordersActive = res.active || [];
        st.limit.ordersHistory = res.history || [];
        st.limit.rateLimited = Boolean(res.rateLimited);
        if (chain === 'sol') st.limit.solUnavailable = Boolean(res.unavailable);
        if (res.unavailable && showFeedback) {
          showToast(toUserFriendlyError(res.error, '当前链限价单服务暂不可用', 'Limit order service unavailable on this chain'));
        }
      }
      if (reqSeq === _limitOrdSeq && st.getActiveWallet()?.id === activeWalletId) st.limit.ordersLoading = false;
      if (typeof st.emitStateTopic === 'function') st.emitStateTopic('limit');
      renderLimitOrdersList();
      if (showFeedback && !(res && res.unavailable)) {
        const rateLimitMsg = chain === 'bsc'
          ? t('BSC 限价单服务当前请求频繁，请稍后刷新', 'BSC limit order service rate limited; refresh shortly')
          : t('限价单服务请求频繁，请稍后刷新', 'Limit order service rate limited; refresh shortly');
        showToast(st.limit.rateLimited ? rateLimitMsg : t('已刷新挂单列表', 'Orders refreshed'));
      }
    } catch (_) {
      if (reqSeq !== _limitOrdSeq || (st.limit.chain || 'near') !== chain || st.getActiveWallet()?.id !== activeWalletId) return;
      if (showFeedback) showToast(t('获取挂单失败', 'Failed to load orders'));
    } finally {
      if (reqSeq === _limitOrdSeq) {
        const wasLoading = Boolean(st.limit.ordersLoading);
        st.limit.ordersLoading = false;
        if (wasLoading) renderLimitOrdersList();
        // 请求结束必定恢复按钮（并发刷新里只有最后一次序列号负责收尾，杜绝死锁）。
        setLimitButtonBusy('setRefreshBusy', false);
      }
    }
  }

  // 列表 DOM 由 Preact LimitOrdersPanel 独占：这里只推视图模型，不再拼 HTML（杜绝第二份列表）。
  function renderLimitOrdersList() {
    return pushLimitPanelProps();
  }

  async function wrapNativeForLimitUI() {
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !contracts) return;
    const chain = st.limit.chain || 'near';
    const { sellToken } = resolveLimitSelectedTokens();
    if (!sellToken) return;

    const wnearEntry = wallet.nearNep141Balances && wallet.nearNep141Balances['wrap.near'];
    const targetAmt = limitCall('planLimitWrapAmount', {
      chain,
      sellContract: sellToken.contractAddress,
      entered: st.limit.amountIn,
      sellBalance: getLimitTokenBalance(wallet, sellToken),
      wrappedOnly: Number((wnearEntry && typeof wnearEntry === 'object') ? (wnearEntry.formatted ?? 0) : (wnearEntry || 0))
    }, { amount: 0 }).amount;

    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    // 封装按钮的即时反馈同样交给 Preact 落笔（同步禁用 + loading 文案）。
    setLimitButtonBusy('setWrapBusy', true);
    st.limit.submitting = true;
    renderLimitOrderCalculations();
    try {
      const authed = await verifySecurityAuthAsync(wallet, t(`封装 ${targetAmt} 原生代币`, `Wrap ${targetAmt} native coin`));
      if (!authed) return;

      if (chain !== 'near' && chain !== 'sol') await ensureEthersLoaded();
      const amountRaw = contracts.toBaseUnits(String(targetAmt), sellToken.decimals);
      if (chain === 'near') {
        await lo.wrapNearForLimit({ wallet, amountRaw });
      } else {
        await lo.wrapEvmNativeForLimit({ wallet, chainKey: chain, amountRaw });
      }
      showToast(t('封装成功，正在同步余额', 'Wrapped successfully'));
      await refreshAllBalancesAsync(true);
      await refreshLimitMarketContextAsync();
      renderLimitOrderView();
    } catch (err) {
      st.limit.errorMsg = toUserFriendlyError(err, '封装失败，请稍后重试', 'Wrap failed. Please try again.');
      showToast(st.limit.errorMsg);
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.submitting = false;
      setLimitButtonBusy('setWrapBusy', false);
      renderLimitOrderCalculations();
    }
  }

  // 终态订单不可撤销：先在本地用 Domain 判定，命中就直接提示，零签名、零网络请求。
  function findLimitOrderRecord(orderId) {
    const st = getState();
    const key = String(orderId);
    const matches = (order) => Boolean(order) && [order.orderKey, order.uid, order.orderId, order.order_id, order.id]
      .some((value) => value !== undefined && value !== null && String(value) === key);
    const active = (st.limit.ordersActive || []).find(matches);
    if (active) return { order: active, isHistory: false };
    const history = (st.limit.ordersHistory || []).find(matches);
    if (history) return { order: history, isHistory: true };
    return { order: null, isHistory: false };
  }

  function blockClosedLimitOrder(orderId, action) {
    const { order, isHistory } = findLimitOrderRecord(orderId);
    const decision = limitCall('decideLimitOrderAction', { order, isHistory, action }, { allowed: true, code: 'LIMIT_ACTION_ALLOWED' });
    if (decision.allowed) return false;
    showToast(action === 'claim'
      ? t('该挂单已结束，无可领取资产', 'Nothing left to claim for this order')
      : t('该挂单已结束，无法撤销', 'Order already closed; cannot cancel'));
    return true;
  }

  // 劣于市价提示（方向感知）：卖单提示「卖单价低于市价」，反向显示时提示「买单价高于市价」。
  function limitWorsePromptSuffix({ chain, sellToken, buyToken, rate }) {
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const tick = chain === 'near' ? limitTickContext(sellToken, buyToken) : null;
    const effRate = chain === 'near'
      ? limitCall('resolveLimitEffectiveRate', { rate, snappedPoint: getState().limit.snappedPoint, pointToRate: tick ? tick.pointToPrice : null }, Number(rate))
      : Number(rate);
    const notice = limitPriceNotice({ rate: effRate, marketRate: limitWorseMarketRate(chain, tick), inverted, warnPct: 5 });
    if (notice.level === 'none') return '';
    return notice.side === 'buy'
      ? ` (⚠️ ${t(`买单价高于市价 +${notice.displayPct.toFixed(1)}%`, `Buy price +${notice.displayPct.toFixed(1)}% above market`)})`
      : ` (⚠️ ${t(`卖单价低于市价 -${notice.pct.toFixed(1)}%`, `Sell price -${notice.pct.toFixed(1)}% below market`)})`;
  }

  async function executeLimitOrderAction() {
    if (_limitOrderActionInFlight) return;
    const st = getState();
    const lo = getLimitOrders();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !contracts) return;

    // 本地前置校验（余额 / 授权 / Gas / 最低额）全部在 Domain，未通过就不发任何网络请求。
    const btnState = evaluateLimitOrderState();
    if (btnState.disabled) {
      showToast(btnState.text);
      return;
    }
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;

    const worsePromptSuffix = btnState.action === 'approve'
      ? ''
      : limitWorsePromptSuffix({ chain, sellToken, buyToken, rate: st.limit.targetRate });

    if (btnState.action === 'retry_allowance') {
      st.limit.evmAllowanceFailed = false;
      st.limit.evmAllowanceRaw = null;
      renderLimitOrderCalculations();
      await refreshLimitMarketContextAsync();
      return;
    }

    const actionTitle = btnState.action === 'approve'
      ? t(`授权 ${sellToken.symbol}`, `Approve ${sellToken.symbol}`)
      : `${t(`提交 ${sellToken.symbol} → ${buyToken.symbol} 限价单`, `Place ${sellToken.symbol} → ${buyToken.symbol} Limit Order`)}${worsePromptSuffix}`;
    const sellAmtNum = Number(st.limit.amountIn);
    const rateNum = Number(st.limit.targetRate);
    const sellPrice = limitTokenPrice(sellToken);
    const sellUsd = sellPrice ? sellAmtNum * sellPrice : null;
    const buyPrice = limitTokenPrice(buyToken);
    const buyAmtNum = sellAmtNum > 0 && rateNum > 0 ? sellAmtNum * rateNum : 0;
    const buyUsd = buyPrice && buyAmtNum > 0 ? buyAmtNum * buyPrice : null;
    const chainName = typeof getTxFlowChainName === 'function' ? getTxFlowChainName(chain) : String(chain || '').toUpperCase();
    const limitFeeText = chain === 'near'
      ? '< 0.02 NEAR'
      : (chain === 'sol' ? '≈ 0.0005 SOL' : t('由网络自动扣除', 'Network auto-calculated'));
    const expiryLabel = chain === 'near'
      ? t('长期有效（成交或撤单前）', 'Good til cancelled')
      : `${limitExpiry(st.limit.expiryDays).days} ${t('天', 'days')}`;
    const flowSteps = btnState.action === 'approve'
      ? [
          { title: t(`授权 ${sellToken.symbol} 交易额度`, `Approve ${sellToken.symbol} allowance`), chain },
          { title: t('确认链上授权生效', 'Confirm allowance on-chain'), chain }
        ]
      : [
          { title: t(`提交 ${sellToken.symbol} → ${buyToken.symbol} 限价单`, `Submit ${sellToken.symbol} → ${buyToken.symbol} limit order`), chain }
        ];
    const previewConfig = btnState.action === 'approve'
      ? {
          title: t('确认授权代币', 'Confirm Token Approval'),
          subtitle: `${sellToken.symbol} · ${chainName}`,
          networkPath: chainName,
          feeText: limitFeeText,
          detailRows: [
            { label: t('授权代币', 'Token'), value: sellToken.symbol },
            { label: t('所属网络', 'Network'), value: chainName }
          ],
          confirmLabel: t('确认授权', 'Confirm Approve'),
          steps: flowSteps
        }
      : {
          title: t('确认限价单', 'Confirm Limit Order'),
          subtitle: `${sellToken.symbol} → ${buyToken.symbol}`,
          rateLabel: t('目标限价', 'Limit Price'),
          rateText: `1 ${sellToken.symbol} = ${typeof formatTxFlowNum === 'function' ? formatTxFlowNum(rateNum, 6) : rateNum} ${buyToken.symbol}`,
          payLabel: t('卖出数量', 'Sell Amount'),
          payAmountText: `${st.limit.amountIn} ${sellToken.symbol}`,
          payUsdText: typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd(sellUsd) : '',
          receiveLabel: t('目标获得', 'Target Receive'),
          receiveAmountText: `${typeof formatTxFlowNum === 'function' ? formatTxFlowNum(buyAmtNum, 6) : buyAmtNum} ${buyToken.symbol}`,
          receiveUsdText: typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd(buyUsd) : '',
          networkPath: chainName,
          feeText: limitFeeText,
          detailRows: [
            { label: t('有效期', 'Expiry'), value: expiryLabel },
            ...(worsePromptSuffix ? [{ label: t('价格提示', 'Price Notice'), value: worsePromptSuffix.replace(/^\s*\(|\)\s*$/g, ''), tone: 'amber' }] : [])
          ],
          confirmLabel: t('确认下单', 'Place Order'),
          steps: flowSteps
        };

    _limitOrderActionInFlight = true;
    st.limit.submitting = true;
    st.limit.errorMsg = '';
    renderLimitOrderCalculations();
    let stepper = null;
    let activeStepIdx = 0;
    try {
      if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(previewConfig))) return;
      const authed = await verifySecurityAuthAsync(wallet, actionTitle);
      if (!authed) {
        if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
        return;
      }

      stepper = typeof createTxStepperController === 'function'
        ? createTxStepperController(
            btnState.action === 'approve' ? t('正在授权代币', 'Approving Token') : t('正在提交限价单', 'Placing Limit Order'),
            flowSteps
          )
        : null;
      if (stepper) stepper.setStep(0, 'active');

      if (lo.isEvmChainLimitSupported(chain)) await ensureEthersLoaded();
      if (btnState.action === 'approve') {
        const appRes = await lo.approveEvmCowToken({ wallet, chainKey: chain, tokenAddress: sellToken.contractAddress });
        if (stepper) {
          stepper.setStep(0, 'done', { txHash: (appRes && appRes.txHash) || '', chain });
          activeStepIdx = 1;
          stepper.setStep(1, 'active');
        }
        showToast(t(`${sellToken.symbol} 授权已提交，正在确认额度...`, `${sellToken.symbol} approval submitted, confirming...`));
        const owner = (contracts.resolveWalletEvmSender && contracts.resolveWalletEvmSender(wallet)) || wallet.mpcEvmAddress || wallet.evmAddress;
        let sellBaseNeeded = 1n;
        try { sellBaseNeeded = BigInt(contracts.toBaseUnits(String(st.limit.amountIn || '0'), sellToken.decimals)); } catch (_) { sellBaseNeeded = 1n; }
        let allowanceConfirmed = false;
        if (owner && typeof lo.checkEvmCowAllowance === 'function') {
          const pollDelays = [250, 350, 1000, 1500, 2000, 2000, 2000, 2000];
          for (let i = 0; i < pollDelays.length; i++) {
            await new Promise((r) => setTimeout(r, pollDelays[i]));
            const nextAllow = await lo.checkEvmCowAllowance({
              chainKey: chain,
              owner,
              tokenAddress: sellToken.contractAddress
            }).catch(() => null);
            if (nextAllow !== null) {
              st.limit.evmAllowanceRaw = nextAllow.toString();
              st.limit.evmAllowanceFailed = false;
              renderLimitOrderCalculations();
              // 额度是否已覆盖本次卖出量由 Domain 判定（BigInt 比较，0 需要量按 1 wei 兜底）。
              const confirmed = limitCall('isLimitAllowanceConfirmed', { allowanceRaw: nextAllow, neededRaw: sellBaseNeeded }, false);
              if (confirmed) {
                allowanceConfirmed = true;
                showToast(t(`${sellToken.symbol} 授权已确认`, `${sellToken.symbol} allowance confirmed`));
                break;
              }
            }
          }
        }
        if (stepper) {
          stepper.setStep(1, 'done');
          stepper.finish(
            true,
            allowanceConfirmed
              ? t(`${sellToken.symbol} 授权已确认`, `${sellToken.symbol} allowance confirmed`)
              : t('授权交易已提交，请稍后刷新确认', 'Approval tx submitted; refresh shortly to confirm')
          );
        }
        if (!allowanceConfirmed) {
          showToast(t('授权交易已提交，请稍后刷新确认', 'Approval tx submitted; refresh shortly to confirm'));
        }
        await refreshLimitMarketContextAsync();
        return;
      }

      const sellRaw = contracts.toBaseUnits(String(st.limit.amountIn), sellToken.decimals);
      const buyRawRes = limitExactBuyRaw({ amount: st.limit.amountIn, rate: st.limit.targetRate, outDecimals: buyToken.decimals });
      if (!buyRawRes.ok) throw new Error(t('请输入有效的数量和目标价格', 'Enter a valid amount and target price'));
      const buyRaw = buyRawRes.raw;
      const sellBal = getLimitTokenBalance(wallet, sellToken);

      let orderRes = null;
      if (chain === 'near') {
        const poolId = (st.limit.poolInfo && st.limit.poolInfo.poolId) || lo.resolveNearLimitPoolId(sellToken.contractAddress, buyToken.contractAddress);
        const point = (st.limit.snappedPoint !== null && st.limit.snappedPoint !== undefined)
          ? st.limit.snappedPoint
          : lo.priceToDclPoint({
              rateOutPerIn: rateNum,
              sellToken: sellToken.contractAddress,
              buyToken: buyToken.contractAddress,
              poolId,
              poolInfo: st.limit.poolInfo,
              sellDecimals: sellToken.decimals,
              buyDecimals: buyToken.decimals
            });
        orderRes = await lo.placeNearDclLimitOrder({
          wallet,
          poolId,
          sellToken: sellToken.contractAddress,
          buyToken: buyToken.contractAddress,
          amountRaw: sellRaw,
          point,
          splitTwoTicks: Boolean(st.limit.splitTwoTicks),
          rateOutPerIn: rateNum,
          poolInfo: st.limit.poolInfo,
          sellDecimals: sellToken.decimals,
          buyDecimals: buyToken.decimals,
          sellSymbol: sellToken.symbol,
          tokenBalance: sellBal
        });
      } else if (chain === 'sol') {
        const expSec = limitExpiry(st.limit.expiryDays).expiresAt;
        orderRes = await lo.placeSolanaLimitOrder({
          wallet,
          inputMint: sellToken.contractAddress,
          outputMint: buyToken.contractAddress,
          makingAmount: sellRaw,
          takingAmount: buyRaw,
          expiredAt: expSec,
          inputUsdValue: sellUsd,
          sellBalance: sellBal,
          sellDecimals: sellToken.decimals,
          sellSymbol: sellToken.symbol
        });
      } else {
        const validTo = limitExpiry(st.limit.expiryDays).expiresAt;
        orderRes = await lo.placeEvmCowLimitOrder({
          wallet,
          chainKey: chain,
          sellToken: sellToken.contractAddress,
          buyToken: buyToken.contractAddress,
          sellAmount: sellRaw,
          buyAmount: buyRaw,
          validTo,
          sellUsdValue: sellUsd,
          sellBalance: sellBal,
          sellDecimals: sellToken.decimals,
          sellSymbol: sellToken.symbol
        });
      }

      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (orderRes && orderRes.txHash) || '', chain });
        stepper.finish(true, t('限价单已提交', 'Limit order placed'));
      }

      // 下单成功后清空金额 + 委托价（AGENTS §4：不允许跨单残留）。
      clearLimitDraft();
      showToast(t('限价单已提交', 'Limit order placed'));
      await refreshAllBalancesAsync(true).catch(() => {});
      await refreshLimitMarketContextAsync().catch(() => {});
      await refreshLimitOrdersAsync(false).catch(() => {});
    } catch (err) {
      st.limit.errorMsg = toUserFriendlyError(err, '限价单提交失败，请稍后重试', 'Limit order failed. Please try again.');
      if (stepper) {
        stepper.setStep(activeStepIdx, 'error', { error: st.limit.errorMsg });
        stepper.finish(false, st.limit.errorMsg);
      }
      showToast(st.limit.errorMsg);
      if (err && Array.isArray(err.partialTxHashes) && err.partialTxHashes.length > 0) {
        clearLimitDraft();
        refreshAllBalancesAsync(true).catch(() => {});
        refreshLimitOrdersAsync(false).catch(() => {});
      }
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.submitting = false;
      renderLimitOrderCalculations();
    }
  }

  async function claimLimitOrderUI(orderId, buyToken) {
    if (_limitOrderActionInFlight) return;
    const st = getState();
    const lo = getLimitOrders();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !orderId) return;
    if (blockClosedLimitOrder(orderId, 'claim')) return;
    _limitOrderActionInFlight = true;
    st.limit.claimingOrderId = String(orderId);
    renderLimitOrdersList();
    let stepper = null;
    try {
      const claimSteps = [{ title: t('链上领取已成交资产', 'Claim filled order on NEAR'), chain: 'near' }];
      if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync({
        title: t('确认领取资产', 'Confirm Claim'),
        subtitle: buyToken || '',
        networkPath: 'NEAR',
        feeText: '< 0.01 NEAR',
        detailRows: [{ label: t('订单编号', 'Order ID'), value: shortenAddr(orderId, 8, 6), mono: true }],
        confirmLabel: t('确认领取', 'Claim'),
        steps: claimSteps
      }))) return;
      const authed = await verifySecurityAuthAsync(wallet, t('领取已成交限价单资产', 'Claim filled limit order'));
      if (!authed) {
        if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
        return;
      }
      stepper = typeof createTxStepperController === 'function'
        ? createTxStepperController(t('正在领取资产', 'Claiming Order'), claimSteps)
        : null;
      if (stepper) stepper.setStep(0, 'active');
      const res = await lo.claimNearDclOrder({ wallet, orderId, buyToken });
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', chain: 'near' });
        stepper.finish(true, t('已领取至钱包', 'Claimed to wallet'));
      }
      showToast(t('已领取至钱包', 'Claimed to wallet'));
      await refreshAllBalancesAsync(true).catch(() => {});
      await refreshLimitOrdersAsync(false).catch(() => {});
    } catch (err) {
      const msg = toUserFriendlyError(err, '领取失败，请稍后重试', 'Claim failed. Please try again.');
      if (stepper) {
        stepper.setStep(0, 'error', { error: msg });
        stepper.finish(false, msg);
      }
      showToast(msg);
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.claimingOrderId = '';
      renderLimitOrdersList();
    }
  }

  async function cancelLimitOrderUI(chain, orderId, remainAmount, sellToken, buyToken) {
    if (_limitOrderActionInFlight) return;
    const st = getState();
    const lo = getLimitOrders();
    const wallet = st.getActiveWallet();
    if (!wallet || !lo || !orderId) return;
    if (blockClosedLimitOrder(orderId, 'cancel')) return;
    _limitOrderActionInFlight = true;
    st.limit.cancellingOrderId = String(orderId);
    renderLimitOrdersList();
    let stepper = null;
    try {
      const chainName = typeof getTxFlowChainName === 'function' ? getTxFlowChainName(chain) : String(chain || '').toUpperCase();
      const cancelSteps = [{ title: t('提交撤单请求', 'Submit order cancellation'), chain }];
      if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync({
        title: t('确认撤销限价单', 'Confirm Cancel Order'),
        subtitle: sellToken && buyToken ? `${sellToken} → ${buyToken}` : '',
        networkPath: chainName,
        feeText: chain === 'near' ? '< 0.01 NEAR' : t('由网络自动扣除', 'Network auto-calculated'),
        detailRows: [{ label: t('订单编号', 'Order ID'), value: shortenAddr(orderId, 8, 6), mono: true }],
        confirmLabel: t('确认撤单', 'Cancel Order'),
        steps: cancelSteps
      }))) return;
      const authed = await verifySecurityAuthAsync(wallet, t('撤销限价单', 'Cancel limit order'));
      if (!authed) {
        if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
        return;
      }
      stepper = typeof createTxStepperController === 'function'
        ? createTxStepperController(t('正在撤销限价单', 'Cancelling Limit Order'), cancelSteps)
        : null;
      if (stepper) stepper.setStep(0, 'active');
      let res = null;
      if (chain === 'near') {
        res = await lo.cancelNearDclOrder({ wallet, orderId, remainAmount, sellToken, buyToken });
      } else if (chain === 'sol') {
        res = await lo.cancelSolanaLimitOrder({ wallet, orderPubkey: orderId });
      } else {
        await ensureEthersLoaded();
        res = await lo.cancelEvmCowOrder({ wallet, chainKey: chain, orderUid: orderId });
      }
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', chain });
        stepper.finish(true, t('限价单已撤销', 'Order cancelled'));
      }
      showToast(t('已撤单', 'Order cancelled'));
      await refreshAllBalancesAsync(true).catch(() => {});
      await refreshLimitOrdersAsync(false).catch(() => {});
    } catch (err) {
      const msg = toUserFriendlyError(err, '撤单失败，请稍后重试', 'Cancel failed. Please try again.');
      if (stepper) {
        stepper.setStep(0, 'error', { error: msg });
        stepper.finish(false, msg);
      }
      showToast(msg);
    } finally {
      _limitOrderActionInFlight = false;
      st.limit.cancellingOrderId = '';
      renderLimitOrdersList();
    }
  }
