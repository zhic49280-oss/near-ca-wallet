// Domain 层 · Swap 活动订单轮询、状态刷新、凭证提交、二阶段续接与关闭控制器。
// 依赖规则：只依赖同层纯模块；网络/链上/存储/定时器/Toast 与面板通知均由调用方注入。
//
// 类型口径：OrderRecord 是持久化订单的真实字段集（未知扩展字段原样透传，不丢字段）；
// 轮询/续接端口只声明本层读取的结果字段，金额依旧以「最小单位字符串 + 人性化 number」两套口径传递。

import {
  SWAP_ORDER_POLL_BASE_MS,
  describeSwapOrderNoUpdateToast as describeSwapOrderNoUpdateToastRaw,
  describeSwapOrderStatusToast as describeSwapOrderStatusToastRaw,
  planSwapOrderDismiss as planSwapOrderDismissRaw,
  planSwapOrderPollTick as planSwapOrderPollTickRaw,
  planSwapOrderPollingStart as planSwapOrderPollingStartRaw
} from './order-view.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import type { SwapStateView, WalletView } from './catalog.ts';

// 同层纯函数的真实调用契约（.mjs 导出在本层按实际参数形状收窄；运行期实现与签名不变）。
const describeSwapOrderStatusToast = describeSwapOrderStatusToastRaw as unknown as (args: { status: string | undefined; t: (zh: string, en: string) => string }) => string;
const describeSwapOrderNoUpdateToast = describeSwapOrderNoUpdateToastRaw as unknown as (args: { status: string | undefined; error: unknown; t: (zh: string, en: string) => string; toUserFriendlyError?: (error: unknown, zh: string, en: string) => string; showCurrent: boolean }) => string;
const planSwapOrderDismiss = planSwapOrderDismissRaw as unknown as (args: { order: OrderRecord | null | undefined; nowMs: number; warnedAt: number }) => { block: boolean; code: string; warnedAt: number };
const planSwapOrderPollingStart = planSwapOrderPollingStartRaw as unknown as (args: { order: OrderRecord | null | undefined; appInBackground: boolean; immediate: boolean }) => { start: boolean; immediateRefresh: boolean; clearTimedOut: boolean; resetCount: boolean; reason: string };
const planSwapOrderPollTick = planSwapOrderPollTickRaw as unknown as (args: { pollCount: number; lastPolledAt: number; nowMs: number }) => { pollCount: number; intervalMs: number; due: boolean; stop: boolean; timedOut: boolean; tier: string };

const TERMINAL_ORDER_STATUSES = ['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED'];
const CONFIDENTIAL_TERMINAL_STATUSES = ['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED', 'FAILED_EXECUTION'];
const STAGE1_DONE_STATUSES = ['SUCCESS', 'COMPLETED'];

/** 订单上的二阶段（follow-up）子计划：字段按真实使用声明，其余透传。 */
export interface SwapOrderFollowUpPlan {
  preBaseRaw?: string;
  preArcUsdcRaw?: string;
  depositProof?: string;
  slippageBps?: number;
  originAsset?: string;
  destinationAsset?: string;
  recipient?: string;
  hubDecimals?: number;
  hubSymbol?: string;
  hubContract?: string;
  followUpSolDexSwap?: unknown;
  followUpEvmDexSwap?: unknown;
  [field: string]: unknown;
}

/** 跨链订单记录（localStorage 持久化形状；状态字段保持大写原样）。 */
export interface OrderRecord {
  walletId?: string;
  depositAddress?: string;
  memo?: string | null;
  status?: string;
  fromSymbol?: string;
  toSymbol?: string;
  originTxHash?: string;
  autoBroadcasted?: boolean;
  createdAt?: number;
  pollTimedOut?: boolean;
  followUpExecuted?: boolean;
  followUpFailed?: boolean;
  _followUpInFlight?: boolean;
  followUpBaseOneClick?: SwapOrderFollowUpPlan | null;
  followUpArcDexSwap?: SwapOrderFollowUpPlan | null;
  followUpConfidentialSwap?: SwapOrderFollowUpPlan | null;
  followUpRefSwap?: SwapOrderFollowUpPlan | null;
  followUpSolDexSwap?: unknown;
  followUpEvmDexSwap?: unknown;
  [field: string]: unknown;
}

/** 代币余额读取结果（Base USDC / Arc 原生）。 */
export interface SwapOrderChainBalance {
  tokenRaw?: string;
  nativeRaw?: string;
  [field: string]: unknown;
}

/** 加密存款状态查询结果。 */
export interface ConfidentialDepositResult {
  ok?: boolean;
  status?: string;
  error?: unknown;
  [field: string]: unknown;
}

/** 订单状态轮询结果（1Click/Relay 状态接口）。 */
export interface SwapOrderStatusResult {
  ok?: boolean;
  status?: string;
  error?: unknown;
  [field: string]: unknown;
}

/** follow-up 桥出报价（1Click intent swap/withdraw）。 */
export interface IntentBridgeQuote {
  ok?: boolean;
  error?: string;
  depositAddress?: string;
  memo?: string | null;
  [field: string]: unknown;
}

/** NEAR NEP-141 转账结果。 */
export interface NearNep141TransferResult {
  txHash: string;
  [field: string]: unknown;
}

/** NEP-141 余额表（key 是合约地址）。 */
export type NearNep141BalanceMap = Record<string, { formatted?: number | string | null; raw?: string } | null | undefined>;

/** 定时器句柄（浏览器是 number，Node 是带 unref 的 Timeout）。 */
export type SwapTimerHandle = ReturnType<typeof setInterval> & { unref?: () => void };

/** 订单控制器依赖（全部端口由 UI 组合根注入；核心读端口必选）。 */
export interface SwapOrderControllerDeps {
  getSwapState?: () => (SwapStateView & { activeOrder?: OrderRecord | null }) | null;
  getActiveWallet?: () => WalletView | null;
  findWalletById?: (walletId: string) => WalletView | null;
  saveActiveOrder?: (order: OrderRecord, walletId?: string) => void;
  clearSavedOrder?: (walletId: string | null | undefined) => void;
  runActiveFollowUp?: (order: OrderRecord) => Promise<unknown> | unknown;
  refreshBalances?: (silent: boolean) => void;
  renderOrderCard?: () => void;
  showToast?: (message: string) => void;
  t?: (zh: string, en: string) => string;
  toUserFriendlyError?: (error: unknown, zh: string, en: string) => string;
  resolveEvmAddress?: (wallet: WalletView | null) => string;
  fetchBaseUsdcBalance?: (address: string) => Promise<SwapOrderChainBalance | null>;
  fetchArcNativeBalance?: (address: string) => Promise<SwapOrderChainBalance | null>;
  fetchConfidentialDepositStatus?: (args: { wallet: WalletView; proof: string }) => Promise<ConfidentialDepositResult>;
  fetchSwapOrderStatus?: (depositAddress: string) => Promise<SwapOrderStatusResult>;
  submitExternalDepositTxHash?: (args: { depositAddress: string; txHash: string; nearSenderAccount?: string }) => Promise<{ ok?: boolean; error?: unknown }>;
  quoteIntentSwapOrWithdraw?: (args: Record<string, unknown>) => Promise<IntentBridgeQuote>;
  fromBaseUnits: (raw: string | number, decimals?: number) => string;
  toBaseUnits: (amount: string | number, decimals?: number) => string;
  fetchNearNep141Balances?: (nearId: string | undefined, contracts: Record<string, number>) => Promise<NearNep141BalanceMap | null>;
  executeNearNep141Transfer?: (args: Record<string, unknown>) => Promise<NearNep141TransferResult>;
  isAppInBackground?: () => boolean;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => SwapTimerHandle;
  clearInterval?: (id: SwapTimerHandle) => void;
  [field: string]: unknown;
}

/** 订单控制器对外 API（与迁移前 createSwapOrderController 同形）。 */
export interface SwapOrderControllerApi {
  stopPolling: () => void;
  startPolling: (immediate?: boolean) => unknown;
  refreshStatus: (manual?: boolean) => Promise<unknown>;
  submitTxHash: (rawHash?: string) => Promise<{ ok: boolean; error?: unknown }>;
  dismissOrder: (force?: boolean) => { dismissed: boolean; blocked: boolean; code?: string };
  resumeFollowUp: () => Promise<boolean>;
  executeFollowUpBridgeOut: (
    wallet: WalletView,
    order: OrderRecord,
    outFollow: SwapOrderFollowUpPlan,
    bridgeInRaw: string | number | bigint,
    fallbackContract?: string
  ) => Promise<OrderRecord>;
}

/**
 * 创建 Swap 活动订单控制器：收口轮询定时器、并发锁、过期守卫、
 * 多段状态刷新、手动凭证提交、Follow-up 续接与二段关闭确认。
 */
export function createSwapOrderController(deps: SwapOrderControllerDeps = {} as SwapOrderControllerDeps): SwapOrderControllerApi {
  let pollTimer: SwapTimerHandle | null = null;
  let pollCount = 0;
  let pollInFlight = false;
  let manualPollInFlight = false;
  let pollSeq = 0;
  let pollLastAt = 0;
  let clearWarnedAt = 0;

  const setInt = (fn: () => void, ms: number) => (typeof deps.setInterval === 'function' ? deps.setInterval(fn, ms) : globalThis.setInterval(fn, ms));
  const clrInt = (id: SwapTimerHandle) => (typeof deps.clearInterval === 'function' ? deps.clearInterval(id) : globalThis.clearInterval(id));
  const nowFn = () => (typeof deps.now === 'function' ? deps.now() : Date.now());
  const tr = () => (typeof deps.t === 'function' ? deps.t : (zh: string) => zh);
  const getSwapState = (): (SwapStateView & { activeOrder?: OrderRecord | null }) | null => (typeof deps.getSwapState === 'function' ? deps.getSwapState() : null);
  const getActiveOrder = () => {
    const swap = getSwapState();
    return swap ? swap.activeOrder : null;
  };
  const renderCard = () => { if (typeof deps.renderOrderCard === 'function') deps.renderOrderCard(); };
  const toast = (msg: string | undefined) => { if (msg && typeof deps.showToast === 'function') deps.showToast(msg); };
  const friendlyErr = (err: unknown, zh: string, en: string) => (
    typeof deps.toUserFriendlyError === 'function' ? deps.toUserFriendlyError(err, zh, en) : tr()(zh, en)
  );

  function stopPolling(): void {
    if (pollTimer) {
      clrInt(pollTimer);
      pollTimer = null;
    }
  }

  async function refreshStatus(manual = false): Promise<unknown> {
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
    const noUpdateToast = (err: unknown, showCurrent: boolean) => toast(describeSwapOrderNoUpdateToast({
      status: order.status, error: err || null, t: tFn, toUserFriendlyError: deps.toUserFriendlyError, showCurrent
    }));
    const persistOrder = () => {
      if (typeof deps.saveActiveOrder === 'function') deps.saveActiveOrder(order, order.walletId || '');
    };
    const continueFollowUp = async (toastMsg?: string) => {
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
      swap!.orderRefreshing = true;
      renderCard();
    }
    const isStalePoll = () => {
      const curActive = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
      return mySeq !== pollSeq ||
        (getSwapState() && getSwapState()!.activeOrder) !== order ||
        Boolean(order.walletId && curActive && curActive.id !== order.walletId);
    };
    const resolveOwnerWallet = () => (
      order.walletId && typeof deps.findWalletById === 'function'
        ? deps.findWalletById(order.walletId)
        : (typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null)
    );

    try {
      if (order.followUpBaseOneClick && !order.followUpExecuted && !order.followUpFailed && ['PENDING_BASE_BRIDGE', 'SUCCESS'].includes(order.status as string)) {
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

      if (order.followUpArcDexSwap && !order.followUpExecuted && !order.followUpFailed && ['PENDING_ARC_BRIDGE', 'SUCCESS'].includes(order.status as string)) {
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
            }).catch((e) => ({ ok: false, error: e })) as ConfidentialDepositResult;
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

      const res = await deps.fetchSwapOrderStatus!(order.depositAddress).catch((e) => ({ ok: false, error: e })) as SwapOrderStatusResult;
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

  function startPolling(immediate = true): unknown {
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

  async function submitTxHash(rawHash = ''): Promise<{ ok: boolean; error?: unknown }> {
    const tFn = tr();
    const swap = getSwapState();
    const wallet = typeof deps.getActiveWallet === 'function' ? deps.getActiveWallet() : null;
    const order = swap && swap.activeOrder;
    const hash = String(rawHash || '').trim();
    if (!order || !order.depositAddress || !hash) {
      toast(tFn('请输入有效的交易哈希', 'Enter a valid Transaction ID'));
      return { ok: false };
    }
    swap!.orderTxSubmitPending = true;
    renderCard();
    try {
      const res = await deps.submitExternalDepositTxHash!({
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

  function dismissOrder(force = false): { dismissed: boolean; blocked: boolean; code?: string } {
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

  async function resumeFollowUp(): Promise<boolean> {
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

  async function executeFollowUpBridgeOut(wallet: WalletView, order: OrderRecord, outFollow: SwapOrderFollowUpPlan, bridgeInRaw: string | number | bigint, fallbackContract = ''): Promise<OrderRecord> {
    const tFn = tr();
    const swap = getSwapState();
    const nearId = wallet.nearNamedAccount || wallet.nearAddress;
    if (BigInt(bridgeInRaw) <= 0n) {
      throw new Error(tFn('兑换后余额不足以发起后续跨链', 'Insufficient balance after swap for follow-up bridge'));
    }
    const liveOut = await deps.quoteIntentSwapOrWithdraw!({
      originAsset: outFollow.originAsset,
      destinationAsset: outFollow.destinationAsset,
      amountRaw: String(bridgeInRaw),
      slippageBps: outFollow.slippageBps || order.followUpRefSwap?.slippageBps || swap?.slippageBps || 100,
      recipient: outFollow.recipient,
      refundTo: nearId,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      appFeeBps: PLATFORM_FEE_BPS,
      dry: false
    });
    if (!liveOut.ok || !liveOut.depositAddress) {
      throw new Error(liveOut.error || tFn('获取后续跨链桥路由失败', 'Failed to get follow-up bridge route'));
    }
    const bDec = outFollow.hubDecimals || 8;
    const bSym = outFollow.hubSymbol || 'PRL';
    const bHuman = deps.fromBaseUnits(String(bridgeInRaw), bDec);
    const bContract = outFollow.hubContract || fallbackContract;
    const bBalMap = await deps.fetchNearNep141Balances!(nearId, { [bContract]: bDec }).catch(() => null);
    const realBBal = (bBalMap && bBalMap[bContract] && bBalMap[bContract].formatted !== undefined)
      ? Number(bBalMap[bContract].formatted)
      : (wallet.nearNep141Balances && wallet.nearNep141Balances[bContract]
          ? Number(wallet.nearNep141Balances[bContract].formatted)
          : null);
    const sendB = await deps.executeNearNep141Transfer!({
      wallet,
      tokenContract: bContract,
      receiverId: liveOut.depositAddress,
      amount: bHuman,
      decimals: bDec,
      tokenSymbol: bSym,
      tokenBalance: realBBal
    });
    await deps.submitExternalDepositTxHash!({
      depositAddress: liveOut.depositAddress,
      txHash: sendB.txHash,
      nearSenderAccount: nearId
    }).catch(() => {});
    const ownerId = order.walletId || wallet.id;
    const nextOrder: OrderRecord = {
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
