  function getSwapOrderStatusLabel(rawStatus) {
    return getSwapExecutionBridge().getSwapOrderStatusLabel(rawStatus, t);
  }

  // 订单列表/活动订单面板/关闭确认/轮询节奏的纯规则在 Domain（src/domain/swap/order-view.mjs）；
  // 这里只做「订单落盘 + 轮询 + 链上调用」。卡片与列表内容由 Preact 面板独占渲染
  // （SwapOrdersPanel / SwapHistoryPanel），本片不再写 innerHTML / textContent / classList。
  let _swapOrderViewDomainCache;
  function getSwapOrderViewDomain() {
    if (_swapOrderViewDomainCache) return _swapOrderViewDomainCache;
    const exec = typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.swap;
    if (exec && typeof exec.buildSwapActiveOrderView === 'function') return (_swapOrderViewDomainCache = exec);
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.buildSwapActiveOrderView === 'function') return (_swapOrderViewDomainCache = fw);
    const mod = safeRequire('./domain/swap/order-view.mjs');
    return (_swapOrderViewDomainCache = mod && typeof mod.buildSwapActiveOrderView === 'function' ? mod : null);
  }

  function getSwapHistoryItems(wallet) {
    return getSwapOrderViewDomain().selectSwapHistoryItems(wallet && wallet.activityHistory);
  }

  // 二维码画布仍由旧层注入（000-core 的 renderQrInto，与 090 收款共用同一套画布组件）：
  // Preact 面板在挂载 effect 里回调，保证画布节点已存在。
  if (typeof globalThis !== 'undefined') {
    globalThis.__NEARCA_SWAP_QR__ = (containerId, text, size) => renderQrInto(containerId, text, size);
  }

  function renderSwapHistoryCard() {
    const listEl = $('swap-history-list');
    if (!listEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || globalThis.NearCAFramework;
    if (fw && typeof fw.mountSwapHistory === 'function') {
      fw.mountSwapHistory(listEl, { getStatusLabel: getSwapOrderStatusLabel });
    }
  }

  // Preact 面板（SwapOrdersPanel / SwapHistoryPanel）订阅 `nexus:state-updated`（与 useWalletStore 同格式）。
  // 框架命名空间只导出预置 mount*/Domain 函数（main.jsx 在禁改清单内），
  // 而 `emitStateTopic` 依赖的 `NearCAFramework.notifyFrameworkState` 在 IIFE 产物里会被命名空间覆盖，
  // 所以这里直接派发同一主题事件——只推 State，不碰任何 DOM。
  function notifySwapPanels() {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
    try {
      window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topics: ['swap'] } }));
    } catch (_) {}
  }

  // 唯一渲染入口：把「订单已变」推给 Preact 面板（列表 + 卡片按 State 重算），本片不碰 DOM。
  function renderSwapOrderCard() {
    renderSwapHistoryCard();
    notifySwapPanels();
  }

  function copySwapOrderDeposit() {
    const addr = getState().swap.activeOrder?.depositAddress;
    if (addr) copyText(addr, t('充值地址', 'Deposit Address'));
  }

  async function executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract = '') {
    const st = getState();
    const intents = getIntents();
    const contracts = getContracts();
    const nearId = wallet.nearNamedAccount || wallet.nearAddress;
    if (BigInt(bridgeInRaw) <= 0n) {
      throw new Error(t('兑换后余额不足以发起后续跨链', 'Insufficient balance after swap for follow-up bridge'));
    }
    const liveOut = await intents.quoteIntentSwapOrWithdraw({
      originAsset: outFollow.originAsset,
      destinationAsset: outFollow.destinationAsset,
      amountRaw: String(bridgeInRaw),
      slippageBps: outFollow.slippageBps || order.followUpRefSwap?.slippageBps || st.swap?.slippageBps || 100,
      recipient: outFollow.recipient,
      refundTo: nearId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      appFeeBps: 25,
      dry: false
    });
    if (!liveOut.ok || !liveOut.depositAddress) {
      throw new Error(liveOut.error || t('获取后续跨链桥路由失败', 'Failed to get follow-up bridge route'));
    }
    const bDec = outFollow.hubDecimals || 8;
    const bSym = outFollow.hubSymbol || 'PRL';
    const bHuman = intents.fromBaseUnits(String(bridgeInRaw), bDec);
    const bContract = outFollow.hubContract || fallbackContract;
    const bBalMap = await intents.fetchNearNep141Balances(nearId, { [bContract]: bDec }).catch(() => null);
    const realBBal = (bBalMap && bBalMap[bContract] && bBalMap[bContract].formatted !== undefined)
      ? Number(bBalMap[bContract].formatted)
      : (wallet.nearNep141Balances && wallet.nearNep141Balances[bContract]
          ? Number(wallet.nearNep141Balances[bContract].formatted)
          : null);
    const sendB = await contracts.executeNearNep141Transfer({
      wallet,
      tokenContract: bContract,
      receiverId: liveOut.depositAddress,
      amount: bHuman,
      decimals: bDec,
      tokenSymbol: bSym,
      tokenBalance: realBBal
    });
    await intents.submitExternalDepositTxHash({
      depositAddress: liveOut.depositAddress,
      txHash: sendB.txHash,
      nearSenderAccount: nearId
    }).catch(() => {});
    const ownerId = order.walletId || wallet.id;
    const nextOrder = {
      walletId: ownerId, depositAddress: liveOut.depositAddress, memo: liveOut.memo || null,
      status: 'PENDING_DEPOSIT', fromSymbol: order.fromSymbol, toSymbol: order.toSymbol,
      originTxHash: sendB.txHash, autoBroadcasted: true, createdAt: Date.now(),
      followUpSolDexSwap: outFollow.followUpSolDexSwap || null,
      followUpEvmDexSwap: outFollow.followUpEvmDexSwap || null
    };
    if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(nextOrder, ownerId);
    const activeWallet = st.getActiveWallet();
    if (activeWallet && activeWallet.id === wallet.id && (!ownerId || activeWallet.id === ownerId)) {
      st.swap.activeOrder = nextOrder;
      renderSwapOrderCard();
      startOrderStatusPolling();
      showToast(`✅ ${t('后续跨链交付已发起', 'Follow-up bridge sent')}`);
    }
  }

  function hasPendingSwapFollowUp(order) {
    return getSwapExecutionBridge().hasPendingSwapFollowUp(order);
  }

  async function resumeActiveSwapFollowUp() {
    const st = getState();
    const order = st.swap.activeOrder;
    const activeWallet = st.getActiveWallet();
    if (!order || order.followUpExecuted) return;
    if (order.walletId && activeWallet && order.walletId !== activeWallet.id) return;
    order.followUpFailed = false;
    st.swap.orderDismissHint = '';
    renderSwapOrderCard();
    await runActiveSwapFollowUp(order);
    if (!order.walletId || st.getActiveWallet()?.id === order.walletId) {
      refreshAllBalancesAsync(false);
    }
  }

  let _orderPollInFlight = false;
  let _manualOrderPollInFlight = false;
  let _orderPollSeq = 0;
  let _orderPollLastAt = 0;

  async function refreshActiveSwapOrderStatus(manual = false) {
    if (_orderPollInFlight && !manual) return;
    if (manual && _manualOrderPollInFlight) return;
    const st = getState();
    const order = st.swap.activeOrder;
    const activeWallet = st.getActiveWallet();
    const intents = getIntents();
    const contracts = getContracts();
    if (!order || !order.depositAddress || (order.walletId && activeWallet && order.walletId !== activeWallet.id)) {
      if (manual) showToast(t('当前没有进行中的跨链订单', 'No active cross-chain order'));
      return;
    }
    const domain = getSwapOrderViewDomain();
    const statusToast = () => showToast(domain.describeSwapOrderStatusToast({ status: order.status, t }));
    const noUpdateToast = (err, showCurrent) => showToast(domain.describeSwapOrderNoUpdateToast({
      status: order.status, error: err || null, t, toUserFriendlyError, showCurrent
    }));
    const stopPolling = () => { if (_orderPollTimer) { clearInterval(_orderPollTimer); _orderPollTimer = null; } };
    const persistOrder = () => {
      if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(order, order.walletId || '');
    };
    const continueFollowUp = async (toastMsg) => {
      stopPolling();
      order.status = 'SUCCESS';
      order.pollTimedOut = false;
      persistOrder();
      renderSwapOrderCard();
      await runActiveSwapFollowUp(order);
      if (!isStalePoll()) refreshAllBalancesAsync(false);
      if (toastMsg && manual && !isStalePoll()) showToast(toastMsg);
    };
    const mySeq = ++_orderPollSeq;
    _orderPollInFlight = true;
    if (manual) {
      _manualOrderPollInFlight = true;
      // 刷新按钮的 loading 态由 Preact 面板按 State 渲染（不再写按钮 textContent / disabled）。
      st.swap.orderRefreshing = true;
      renderSwapOrderCard();
    }
    const isStalePoll = () => mySeq !== _orderPollSeq || st.swap.activeOrder !== order || Boolean(order.walletId && st.getActiveWallet()?.id !== order.walletId);
    const resolveOrderOwnerWallet = () => (
      order.walletId
        ? (Array.isArray(st.wallets) ? st.wallets.find((w) => w.id === order.walletId) : null)
        : st.getActiveWallet()
    );
    try {
      if (order.followUpBaseOneClick && !order.followUpExecuted && !order.followUpFailed && ['PENDING_BASE_BRIDGE', 'SUCCESS'].includes(order.status)) {
        if (order.status === 'SUCCESS') {
          stopPolling();
          await runActiveSwapFollowUp(order);
          if (!isStalePoll()) refreshAllBalancesAsync(false);
          return;
        }
        const evmAddr = resolveWalletEvmAddress(resolveOrderOwnerWallet());
        if (evmAddr && contracts) {
          const baseBalRes = await contracts.fetchEvmNativeAndErc20Balance('base', evmAddr, intents.BASE_USDC_EVM, 6).catch(() => null);
          if (isStalePoll()) return;
          if (BigInt(baseBalRes?.tokenRaw || '0') > BigInt(order.followUpBaseOneClick.preBaseRaw || '0')) {
            await continueFollowUp(`✅ ${t('Base 跨链已到账', 'Base bridge arrived')}`);
            return;
          }
        }
        if (manual) statusToast();
        return;
      }
      if (order.followUpArcDexSwap && !order.followUpExecuted && !order.followUpFailed && ['PENDING_ARC_BRIDGE', 'SUCCESS'].includes(order.status)) {
        if (order.status === 'SUCCESS') {
          stopPolling();
          await runActiveSwapFollowUp(order);
          if (!isStalePoll()) refreshAllBalancesAsync(false);
          return;
        }
        const evmAddr = resolveWalletEvmAddress(resolveOrderOwnerWallet());
        if (evmAddr && contracts) {
          const arcBalRes = await contracts.fetchEvmNativeAndErc20Balance('arc', evmAddr).catch(() => null);
          if (isStalePoll()) return;
          const availWei = BigInt(arcBalRes?.nativeRaw || '0');
          const reserveWei = BigInt(intents.toBaseUnits('0.02', 18));
          if (availWei > BigInt(order.followUpArcDexSwap.preArcUsdcRaw || '0') && availWei > reserveWei) {
            await continueFollowUp(`✅ ${t('Arc 跨链已到账', 'Arc bridge arrived')}`);
            return;
          }
        }
        if (manual) statusToast();
        return;
      }
      if (order.followUpConfidentialSwap && order.followUpConfidentialSwap.depositProof) {
        if (order.followUpExecuted || order.followUpFailed) {
          if (manual) statusToast();
          return;
        }
        if (typeof intents.fetchNearcomConfidentialDepositStatus === 'function') {
          const wallet = resolveOrderOwnerWallet();
          if (wallet) {
            const depRes = await intents.fetchNearcomConfidentialDepositStatus({ wallet, proof: order.followUpConfidentialSwap.depositProof }).catch((e) => ({ ok: false, error: e }));
            if (isStalePoll()) return;
            if (depRes && depRes.ok && depRes.status) {
              order.status = depRes.status;
              order.pollTimedOut = false;
              persistOrder();
              renderSwapOrderCard();
              const upper = String(depRes.status).toUpperCase();
              if (['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED', 'FAILED_EXECUTION'].includes(upper)) {
                stopPolling();
                if (['SUCCESS', 'COMPLETED'].includes(upper)) {
                  await runActiveSwapFollowUp(order);
                }
                if (!isStalePoll()) refreshAllBalancesAsync(false);
              }
              if (manual && !isStalePoll()) statusToast();
              return;
            }
            if (manual) noUpdateToast(depRes && depRes.error, true);
            return;
          }
        }
        if (manual) statusToast();
        return;
      }
      const res = await intents.fetchSwapOrderStatus(order.depositAddress).catch((e) => ({ ok: false, error: e }));
      if (isStalePoll()) return;
      if (res && res.ok && res.status) {
        order.status = res.status;
        order.pollTimedOut = false;
        persistOrder();
        renderSwapOrderCard();
        const upper = String(res.status).toUpperCase();
        if (['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED'].includes(upper)) {
          stopPolling();
          if (['SUCCESS', 'COMPLETED'].includes(upper) && !order.followUpExecuted && !order.followUpFailed) {
            await runActiveSwapFollowUp(order);
          }
          if (!isStalePoll()) refreshAllBalancesAsync(false);
        }
        if (manual && !isStalePoll()) statusToast();
      } else if (manual) {
        noUpdateToast(res && res.error, false);
      }
    } finally {
      if (mySeq === _orderPollSeq) {
        _orderPollInFlight = false;
        if (manual) {
          _manualOrderPollInFlight = false;
          if (st.swap.orderRefreshing) {
            st.swap.orderRefreshing = false;
            renderSwapOrderCard();
          }
        }
      }
    }
  }

  function stopOrderStatusPolling() {
    if (_orderPollTimer) {
      clearInterval(_orderPollTimer);
      _orderPollTimer = null;
    }
  }

  function startOrderStatusPolling(immediate = true) {
    stopOrderStatusPolling();
    const domain = getSwapOrderViewDomain();
    const st = getState();
    const plan = domain.planSwapOrderPollingStart({
      order: st && st.swap ? st.swap.activeOrder : null,
      appInBackground: typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden),
      immediate
    });
    if (!plan.start) return;
    if (plan.clearTimedOut) {
      st.swap.activeOrder.pollTimedOut = false;
      if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
      renderSwapOrderCard();
    }
    _orderPollCount = 0;
    _orderPollLastAt = 0;
    if (plan.immediateRefresh) refreshActiveSwapOrderStatus();
    _orderPollTimer = setInterval(() => {
      if (typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden)) {
        stopOrderStatusPolling();
        return;
      }
      const tick = domain.planSwapOrderPollTick({ pollCount: _orderPollCount, lastPolledAt: _orderPollLastAt, nowMs: Date.now() });
      _orderPollCount = tick.pollCount;
      if (tick.stop) {
        stopOrderStatusPolling();
        const curSt = getState();
        const activeOrder = curSt && curSt.swap && curSt.swap.activeOrder;
        const curWid = curSt.getActiveWallet()?.id || '';
        if (activeOrder && (!activeOrder.walletId || !curWid || activeOrder.walletId === curWid)) {
          activeOrder.pollTimedOut = true;
          if (typeof curSt.saveActiveSwapOrder === 'function') curSt.saveActiveSwapOrder(activeOrder, activeOrder.walletId || '');
        }
        // 超时后的「仍在确认中 · 点击刷新」由 Domain 视图模型给出（order.pollTimedOut），Preact 面板渲染。
        renderSwapOrderCard();
        return;
      }
      if (!tick.due) return;
      _orderPollLastAt = Date.now();
      refreshActiveSwapOrderStatus();
    }, 6000);
    if (_orderPollTimer && typeof _orderPollTimer.unref === 'function') _orderPollTimer.unref();
  }

  async function submitSwapOrderTxHash() {
    const st = getState();
    const intents = getIntents();
    const wallet = st.getActiveWallet();
    const order = st.swap.activeOrder;
    const hash = ($('swap-order-txhash-input')?.value || '').trim();
    if (!order || !order.depositAddress || !hash) {
      showToast(t('请输入有效的交易哈希', 'Enter a valid Transaction ID'));
      return;
    }
    st.swap.orderTxSubmitPending = true;
    renderSwapOrderCard();
    try {
      const res = await intents.submitExternalDepositTxHash({
        depositAddress: order.depositAddress,
        txHash: hash,
        nearSenderAccount: wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : undefined
      });
      if (res.ok) {
        showToast(t('已提交充值凭证，加速确认中', 'Deposit hash submitted'));
        refreshActiveSwapOrderStatus();
      } else {
        showToast(toUserFriendlyError(res && res.error, '提交失败，请稍后重试', 'Submit failed. Please try again.'));
      }
    } finally {
      st.swap.orderTxSubmitPending = false;
      renderSwapOrderCard();
    }
  }

  function clearActiveSwapOrder(force = false) {
    const st = getState();
    const order = st.swap.activeOrder;
    if (!force && order) {
      const plan = getSwapOrderViewDomain().planSwapOrderDismiss({ order, nowMs: Date.now(), warnedAt: _clearOrderWarnedAt });
      if (plan.block) {
        _clearOrderWarnedAt = plan.warnedAt;
        // 二次确认提示在卡片内由 Preact 面板渲染（与 Domain 判定同源，不再另发 toast）。
        st.swap.orderDismissHint = plan.code === 'SWAP_ORDER_FOLLOWUP_IN_FLIGHT'
          ? t('第二阶段跨链正在执行中，请勿关闭订单', 'Stage 2 execution in progress; please wait')
          : t('该订单仍有后续步骤未完成，再次点击“完成”将放弃自动跟进', 'Order has pending steps; tap Done again to dismiss');
        renderSwapOrderCard();
        return;
      }
    }
    _clearOrderWarnedAt = 0;
    st.swap.orderDismissHint = '';
    st.swap.orderRefreshing = false;
    st.swap.orderTxSubmitPending = false;
    if (_orderPollTimer) { clearInterval(_orderPollTimer); _orderPollTimer = null; }
    st.swap.activeOrder = null;
    if (typeof st.clearSavedSwapOrder === 'function') st.clearSavedSwapOrder(order ? order.walletId : null);
    renderSwapOrderCard();
  }
  let _clearOrderWarnedAt = 0;
