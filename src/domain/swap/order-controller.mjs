// Domain 层 · Swap 活动订单轮询、状态刷新、凭证提交、二阶段续接与关闭控制器。
// 依赖规则：只依赖同层纯模块；网络/链上/存储/定时器/Toast 与面板通知均由调用方注入。

import {
  SWAP_ORDER_POLL_BASE_MS,
  describeSwapOrderNoUpdateToast,
  describeSwapOrderStatusToast,
  planSwapOrderDismiss,
  planSwapOrderPollTick,
  planSwapOrderPollingStart
} from './order-view.mjs';

const TERMINAL_ORDER_STATUSES = ['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED'];
const CONFIDENTIAL_TERMINAL_STATUSES = ['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED', 'FAILED_EXECUTION'];
const STAGE1_DONE_STATUSES = ['SUCCESS', 'COMPLETED'];

/**
 * 创建 Swap 活动订单控制器：收口轮询定时器、并发锁、过期守卫、
 * 多段状态刷新、手动凭证提交、Follow-up 续接与二段关闭确认。
 */
export function createSwapOrderController(deps = {}) {
  let pollTimer = null;
  let pollCount = 0;
  let pollInFlight = false;
  let manualPollInFlight = false;
  let pollSeq = 0;
  let pollLastAt = 0;
  let clearWarnedAt = 0;

  const setInt = (fn, ms) => (typeof deps.setInterval === 'function' ? deps.setInterval(fn, ms) : globalThis.setInterval(fn, ms));
  const clrInt = (id) => (typeof deps.clearInterval === 'function' ? deps.clearInterval(id) : globalThis.clearInterval(id));
  const nowFn = () => (typeof deps.now === 'function' ? deps.now() : Date.now());
  const tr = () => (typeof deps.t === 'function' ? deps.t : (zh) => zh);
  const getSwapState = () => (typeof deps.getSwapState === 'function' ? deps.getSwapState() : null);
  const getActiveOrder = () => {
    const swap = getSwapState();
    return swap ? swap.activeOrder : null;
  };
  const renderCard = () => { if (typeof deps.renderOrderCard === 'function') deps.renderOrderCard(); };
  const toast = (msg) => { if (msg && typeof deps.showToast === 'function') deps.showToast(msg); };
  const friendlyErr = (err, zh, en) => (
    typeof deps.toUserFriendlyError === 'function' ? deps.toUserFriendlyError(err, zh, en) : tr()(zh, en)
  );

  function stopPolling() {
    if (pollTimer) {
      clrInt(pollTimer);
      pollTimer = null;
    }
  }

  async function refreshStatus(manual = false) {
    if (pollInFlight && !manual) return;
    if (manual && manualPollInFlight) return;
    const tFn = tr();
    const swap = getSwapState();
    const order = swap && swap.activeOrder;
    const activeWallet = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
    if (!order || !order.depositAddress || (order.walletId && activeWallet && order.walletId !== activeWallet.id)) {
      if (manual) toast(tFn('当前没有进行中的跨链订单', 'No active cross-chain order'));
      return;
    }
    const statusToast = () => toast(describeSwapOrderStatusToast({ status: order.status, t: tFn }));
    const noUpdateToast = (err, showCurrent) => toast(describeSwapOrderNoUpdateToast({
      status: order.status, error: err || null, t: tFn, toUserFriendlyError: deps.toUserFriendlyError, showCurrent
    }));
    const persistOrder = () => {
      if (typeof deps.saveActiveOrder === 'function') deps.saveActiveOrder(order, order.walletId || '');
    };
    const continueFollowUp = async (toastMsg) => {
      stopPolling();
      order.status = 'SUCCESS';
      order.pollTimedOut = false;
      persistOrder();
      renderCard();
      if (typeof deps.runActiveFollowUp === 'function') await deps.runActiveFollowUp(order);
      if (!isStalePoll() && typeof deps.refreshBalances === 'function') deps.refreshBalances(false);
      if (toastMsg && manual && !isStalePoll()) toast(toastMsg);
    };

    const mySeq = ++pollSeq;
    pollInFlight = true;
    if (manual) {
      manualPollInFlight = true;
      swap.orderRefreshing = true;
      renderCard();
    }
    const isStalePoll = () => {
      const curActive = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
      return mySeq !== pollSeq ||
        (getSwapState() && getSwapState().activeOrder) !== order ||
        Boolean(order.walletId && curActive && curActive.id !== order.walletId);
    };
    const resolveOwnerWallet = () => (
      order.walletId && typeof deps.findWalletById === 'function'
        ? deps.findWalletById(order.walletId)
        : (typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null)
    );

    try {
      if (order.followUpBaseOneClick && !order.followUpExecuted && !order.followUpFailed && ['PENDING_BASE_BRIDGE', 'SUCCESS'].includes(order.status)) {
        if (order.status === 'SUCCESS') {
          stopPolling();
          if (typeof deps.runActiveFollowUp === 'function') await deps.runActiveFollowUp(order);
          if (!isStalePoll() && typeof deps.refreshBalances === 'function') deps.refreshBalances(false);
          return;
        }
        const evmAddr = typeof deps.resolveEvmAddress === 'function' ? deps.resolveEvmAddress(resolveOwnerWallet()) : '';
        if (evmAddr && typeof deps.fetchBaseUsdcBalance === 'function') {
          const baseBalRes = await deps.fetchBaseUsdcBalance(evmAddr).catch(() => null);
          if (isStalePoll()) return;
          if (BigInt(baseBalRes?.tokenRaw || '0') > BigInt(order.followUpBaseOneClick.preBaseRaw || '0')) {
            await continueFollowUp(`✅ ${tFn('Base 跨链已到账', 'Base bridge arrived')}`);
            return;
          }
        }
        if (manual) statusToast();
        return;
      }

      if (order.followUpArcDexSwap && !order.followUpExecuted && !order.followUpFailed && ['PENDING_ARC_BRIDGE', 'SUCCESS'].includes(order.status)) {
        if (order.status === 'SUCCESS') {
          stopPolling();
          if (typeof deps.runActiveFollowUp === 'function') await deps.runActiveFollowUp(order);
          if (!isStalePoll() && typeof deps.refreshBalances === 'function') deps.refreshBalances(false);
          return;
        }
        const evmAddr = typeof deps.resolveEvmAddress === 'function' ? deps.resolveEvmAddress(resolveOwnerWallet()) : '';
        if (evmAddr && typeof deps.fetchArcNativeBalance === 'function') {
          const arcBalRes = await deps.fetchArcNativeBalance(evmAddr).catch(() => null);
          if (isStalePoll()) return;
          const availWei = BigInt(arcBalRes?.nativeRaw || '0');
          const reserveWei = BigInt(deps.toBaseUnits('0.02', 18));
          if (availWei > BigInt(order.followUpArcDexSwap.preArcUsdcRaw || '0') && availWei > reserveWei) {
            await continueFollowUp(`✅ ${tFn('Arc 跨链已到账', 'Arc bridge arrived')}`);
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
        if (typeof deps.fetchConfidentialDepositStatus === 'function') {
          const ownerWallet = resolveOwnerWallet();
          if (ownerWallet) {
            const depRes = await deps.fetchConfidentialDepositStatus({
              wallet: ownerWallet,
              proof: order.followUpConfidentialSwap.depositProof
            }).catch((e) => ({ ok: false, error: e }));
            if (isStalePoll()) return;
            if (depRes && depRes.ok && depRes.status) {
              order.status = depRes.status;
              order.pollTimedOut = false;
              persistOrder();
              renderCard();
              const upper = String(depRes.status).toUpperCase();
              if (CONFIDENTIAL_TERMINAL_STATUSES.includes(upper)) {
                stopPolling();
                if (STAGE1_DONE_STATUSES.includes(upper) && typeof deps.runActiveFollowUp === 'function') {
                  await deps.runActiveFollowUp(order);
                }
                if (!isStalePoll() && typeof deps.refreshBalances === 'function') deps.refreshBalances(false);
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

      const res = await deps.fetchSwapOrderStatus(order.depositAddress).catch((e) => ({ ok: false, error: e }));
      if (isStalePoll()) return;
      if (res && res.ok && res.status) {
        order.status = res.status;
        order.pollTimedOut = false;
        persistOrder();
        renderCard();
        const upper = String(res.status).toUpperCase();
        if (TERMINAL_ORDER_STATUSES.includes(upper)) {
          stopPolling();
          if (STAGE1_DONE_STATUSES.includes(upper) && !order.followUpExecuted && !order.followUpFailed && typeof deps.runActiveFollowUp === 'function') {
            await deps.runActiveFollowUp(order);
          }
          if (!isStalePoll() && typeof deps.refreshBalances === 'function') deps.refreshBalances(false);
        }
        if (manual && !isStalePoll()) statusToast();
      } else if (manual) {
        noUpdateToast(res && res.error, false);
      }
    } finally {
      if (mySeq === pollSeq) {
        pollInFlight = false;
        if (manual) {
          manualPollInFlight = false;
          const curSwap = getSwapState();
          if (curSwap && curSwap.orderRefreshing) {
            curSwap.orderRefreshing = false;
            renderCard();
          }
        }
      }
    }
  }

  function startPolling(immediate = true) {
    stopPolling();
    const order = getActiveOrder();
    const appInBackground = typeof deps.isAppInBackground === 'function' ? deps.isAppInBackground() : false;
    const plan = planSwapOrderPollingStart({ order, appInBackground, immediate });
    if (!plan.start) return plan;
    if (plan.clearTimedOut && order) {
      order.pollTimedOut = false;
      if (typeof deps.saveActiveOrder === 'function') deps.saveActiveOrder(order);
      renderCard();
    }
    pollCount = 0;
    pollLastAt = 0;
    if (plan.immediateRefresh) refreshStatus(false);
    pollTimer = setInt(() => {
      if (typeof deps.isAppInBackground === 'function' && deps.isAppInBackground()) {
        stopPolling();
        return;
      }
      const tick = planSwapOrderPollTick({ pollCount, lastPolledAt: pollLastAt, nowMs: nowFn() });
      pollCount = tick.pollCount;
      if (tick.stop) {
        stopPolling();
        const activeOrder = getActiveOrder();
        const curWid = (typeof deps.getActiveWallet === 'function' && deps.getActiveWallet()?.id) || '';
        if (activeOrder && (!activeOrder.walletId || !curWid || activeOrder.walletId === curWid)) {
          activeOrder.pollTimedOut = true;
          if (typeof deps.saveActiveOrder === 'function') deps.saveActiveOrder(activeOrder, activeOrder.walletId || '');
        }
        renderCard();
        return;
      }
      if (!tick.due) return;
      pollLastAt = nowFn();
      refreshStatus(false);
    }, SWAP_ORDER_POLL_BASE_MS);
    if (pollTimer && typeof pollTimer.unref === 'function') pollTimer.unref();
    return plan;
  }

  async function submitTxHash(rawHash = '') {
    const tFn = tr();
    const swap = getSwapState();
    const wallet = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
    const order = swap && swap.activeOrder;
    const hash = String(rawHash || '').trim();
    if (!order || !order.depositAddress || !hash) {
      toast(tFn('请输入有效的交易哈希', 'Enter a valid Transaction ID'));
      return { ok: false };
    }
    swap.orderTxSubmitPending = true;
    renderCard();
    try {
      const res = await deps.submitExternalDepositTxHash({
        depositAddress: order.depositAddress,
        txHash: hash,
        nearSenderAccount: wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : undefined
      });
      if (res && res.ok) {
        toast(tFn('已提交充值凭证，加速确认中', 'Deposit hash submitted'));
        refreshStatus(false);
        return { ok: true };
      }
      toast(friendlyErr(res && res.error, '提交失败，请稍后重试', 'Submit failed. Please try again.'));
      return { ok: false, error: res && res.error };
    } finally {
      if (swap) swap.orderTxSubmitPending = false;
      renderCard();
    }
  }

  function dismissOrder(force = false) {
    const tFn = tr();
    const swap = getSwapState();
    const order = swap && swap.activeOrder;
    if (!force && order) {
      const plan = planSwapOrderDismiss({ order, nowMs: nowFn(), warnedAt: clearWarnedAt });
      if (plan.block) {
        clearWarnedAt = plan.warnedAt;
        if (swap) {
          swap.orderDismissHint = plan.code === 'SWAP_ORDER_FOLLOWUP_IN_FLIGHT'
            ? tFn('第二阶段跨链正在执行中，请勿关闭订单', 'Stage 2 execution in progress; please wait')
            : tFn('该订单仍有后续步骤未完成，再次点击“完成”将放弃自动跟进', 'Order has pending steps; tap Done again to dismiss');
        }
        renderCard();
        return { dismissed: false, blocked: true, code: plan.code };
      }
    }
    clearWarnedAt = 0;
    if (swap) {
      swap.orderDismissHint = '';
      swap.orderRefreshing = false;
      swap.orderTxSubmitPending = false;
      swap.activeOrder = null;
    }
    stopPolling();
    if (typeof deps.clearSavedOrder === 'function') deps.clearSavedOrder(order ? order.walletId : null);
    renderCard();
    return { dismissed: true, blocked: false };
  }

  async function resumeFollowUp() {
    const swap = getSwapState();
    const order = swap && swap.activeOrder;
    const activeWallet = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
    if (!order || order.followUpExecuted) return false;
    if (order.walletId && activeWallet && order.walletId !== activeWallet.id) return false;
    order.followUpFailed = false;
    if (swap) swap.orderDismissHint = '';
    renderCard();
    if (typeof deps.runActiveFollowUp === 'function') await deps.runActiveFollowUp(order);
    const curActive = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
    if ((!order.walletId || (curActive && curActive.id === order.walletId)) && typeof deps.refreshBalances === 'function') {
      deps.refreshBalances(false);
    }
    return true;
  }

  async function executeFollowUpBridgeOut(wallet, order, outFollow, bridgeInRaw, fallbackContract = '') {
    const tFn = tr();
    const swap = getSwapState();
    const nearId = wallet.nearNamedAccount || wallet.nearAddress;
    if (BigInt(bridgeInRaw) <= 0n) {
      throw new Error(tFn('兑换后余额不足以发起后续跨链', 'Insufficient balance after swap for follow-up bridge'));
    }
    const liveOut = await deps.quoteIntentSwapOrWithdraw({
      originAsset: outFollow.originAsset,
      destinationAsset: outFollow.destinationAsset,
      amountRaw: String(bridgeInRaw),
      slippageBps: outFollow.slippageBps || order.followUpRefSwap?.slippageBps || swap?.slippageBps || 100,
      recipient: outFollow.recipient,
      refundTo: nearId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      appFeeBps: 25,
      dry: false
    });
    if (!liveOut.ok || !liveOut.depositAddress) {
      throw new Error(liveOut.error || tFn('获取后续跨链桥路由失败', 'Failed to get follow-up bridge route'));
    }
    const bDec = outFollow.hubDecimals || 8;
    const bSym = outFollow.hubSymbol || 'PRL';
    const bHuman = deps.fromBaseUnits(String(bridgeInRaw), bDec);
    const bContract = outFollow.hubContract || fallbackContract;
    const bBalMap = await deps.fetchNearNep141Balances(nearId, { [bContract]: bDec }).catch(() => null);
    const realBBal = (bBalMap && bBalMap[bContract] && bBalMap[bContract].formatted !== undefined)
      ? Number(bBalMap[bContract].formatted)
      : (wallet.nearNep141Balances && wallet.nearNep141Balances[bContract]
          ? Number(wallet.nearNep141Balances[bContract].formatted)
          : null);
    const sendB = await deps.executeNearNep141Transfer({
      wallet,
      tokenContract: bContract,
      receiverId: liveOut.depositAddress,
      amount: bHuman,
      decimals: bDec,
      tokenSymbol: bSym,
      tokenBalance: realBBal
    });
    await deps.submitExternalDepositTxHash({
      depositAddress: liveOut.depositAddress,
      txHash: sendB.txHash,
      nearSenderAccount: nearId
    }).catch(() => {});
    const ownerId = order.walletId || wallet.id;
    const nextOrder = {
      walletId: ownerId, depositAddress: liveOut.depositAddress, memo: liveOut.memo || null,
      status: 'PENDING_DEPOSIT', fromSymbol: order.fromSymbol, toSymbol: order.toSymbol,
      originTxHash: sendB.txHash, autoBroadcasted: true, createdAt: nowFn(),
      followUpSolDexSwap: outFollow.followUpSolDexSwap || null,
      followUpEvmDexSwap: outFollow.followUpEvmDexSwap || null
    };
    if (typeof deps.saveActiveOrder === 'function') deps.saveActiveOrder(nextOrder, ownerId);
    const activeWallet = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
    if (activeWallet && activeWallet.id === wallet.id && (!ownerId || activeWallet.id === ownerId)) {
      if (swap) swap.activeOrder = nextOrder;
      renderCard();
      startPolling(true);
      toast(`✅ ${tFn('后续跨链交付已发起', 'Follow-up bridge sent')}`);
    }
    return nextOrder;
  }

  return {
    stopPolling,
    startPolling,
    refreshStatus,
    submitTxHash,
    dismissOrder,
    resumeFollowUp,
    executeFollowUpBridgeOut
  };
}
