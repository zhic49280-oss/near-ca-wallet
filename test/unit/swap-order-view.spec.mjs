import { describe, expect, it } from 'vitest';
import {
  SWAP_HISTORY_LIMIT,
  SWAP_ORDER_POLL_BASE_MS,
  SWAP_ORDER_POLL_MAX_COUNT,
  buildSwapActiveOrderView,
  buildSwapHistoryRow,
  describeSwapOrderNoUpdateToast,
  describeSwapOrderStatusToast,
  planSwapOrderDismiss,
  planSwapOrderPollTick,
  planSwapOrderPollingStart,
  selectSwapHistoryItems
} from '../../src/domain/swap/order-view.mjs';

const zhT = (zh) => zh;
const enT = (zh, en) => en;

const swapItem = (over = {}) => ({
  type: 'swap',
  symbol: 'NEAR',
  toSymbol: 'USDC',
  chain: 'near',
  amount: 12.5,
  txHash: '0xaaa',
  timestamp: 1_700_000_000,
  ...over
});

describe('selectSwapHistoryItems', () => {
  it('keeps only swap activity, preserves order and caps at 15', () => {
    const history = [
      swapItem({ txHash: 'first' }),
      { type: 'send', symbol: 'NEAR' },
      null,
      swapItem({ txHash: 'third' })
    ];
    const picked = selectSwapHistoryItems(history);
    expect(picked.map((x) => x.txHash)).toEqual(['first', 'third']);
    expect(selectSwapHistoryItems(null)).toEqual([]);
    expect(selectSwapHistoryItems('not-an-array')).toEqual([]);
    expect(SWAP_HISTORY_LIMIT).toBe(15);

    const many = Array.from({ length: 20 }, (_, i) => swapItem({ txHash: `h${i}` }));
    expect(selectSwapHistoryItems(many)).toHaveLength(15);
    expect(selectSwapHistoryItems(many, 3).map((x) => x.txHash)).toEqual(['h0', 'h1', 'h2']);
  });
});

describe('buildSwapHistoryRow', () => {
  const deps = {
    shortNameOf: (bc) => (bc === 'near' ? 'NEAR' : ''),
    formatAmount: (n) => Number(n).toFixed(2),
    shorten: (h) => `${h.slice(0, 4)}…`,
    relTime: '3m ago'
  };

  it('formats pair, amount and chain tag with injected formatters', () => {
    const row = buildSwapHistoryRow({ item: swapItem(), t: zhT }, deps);
    expect(row.pairLabel).toBe('NEAR ➔ USDC');
    expect(row.amountText).toBe('12.50 NEAR');
    expect(row.netTag).toBe('NEAR');
    expect(row.statusText).toBe('已发出');
    expect(row.relTimeText).toBe('3m ago');
    expect(row.shortTx).toBe('0xaa…');
  });

  it('renders `--` for missing amounts instead of inventing a value', () => {
    expect(buildSwapHistoryRow({ item: swapItem({ amount: null }), t: zhT }, deps).amountText).toBe('--');
    expect(buildSwapHistoryRow({ item: swapItem({ amount: '12.5' }), t: zhT }, deps).amountText).toBe('--');
    expect(buildSwapHistoryRow({ item: swapItem({ amount: NaN }), t: zhT }, deps).amountText).toBe('--');
  });

  it('falls back to title/uppercase chain and maps the active order status', () => {
    const noPair = buildSwapHistoryRow({ item: swapItem({ toSymbol: '', title: '闪兑' }), t: zhT }, deps);
    expect(noPair.pairLabel).toBe('闪兑');
    const noMeta = buildSwapHistoryRow({ item: swapItem({ chain: 'base' }), t: zhT }, {});
    expect(noMeta.netTag).toBe('BASE');

    const active = { originTxHash: '0xaaa', status: 'PENDING_DEPOSIT' };
    expect(buildSwapHistoryRow({ item: swapItem(), activeOrder: active, t: zhT }, deps).statusText).toBe('等待源链充值');
    expect(buildSwapHistoryRow({ item: swapItem(), activeOrder: active, t: enT }, deps).statusText).toBe('Awaiting Deposit');
    // txHash 不匹配或订单缺失状态时保持“已发出”
    expect(buildSwapHistoryRow({ item: swapItem({ txHash: '0xbbb' }), activeOrder: active, t: zhT }, deps).statusText).toBe('已发出');
    expect(buildSwapHistoryRow({ item: swapItem(), activeOrder: { originTxHash: '0xaaa' }, t: zhT }, deps).statusText).toBe('已发出');
  });
});

describe('buildSwapActiveOrderView', () => {
  it('is hidden without an order and exposes deposit/tx fields', () => {
    expect(buildSwapActiveOrderView({ order: null, t: zhT })).toEqual({ visible: false });
    const view = buildSwapActiveOrderView({
      order: { status: 'PENDING_DEPOSIT', depositAddress: '0xdep', originTxHash: '0xtx', autoBroadcasted: true },
      t: zhT
    });
    expect(view.visible).toBe(true);
    expect(view.statusLabel).toBe('等待源链充值');
    expect(view.statusText).toBe('等待源链充值');
    expect(view.depositAddress).toBe('0xdep');
    expect(view.originTxHash).toBe('0xtx');
    expect(view.isAuto).toBe(true);
    expect(view.showManualBox).toBe(false);
    expect(view.showQr).toBe(false);
    expect(view.showResume).toBe(false);
  });

  it('maps PENDING / DONE / FAILED statuses to their bilingual labels', () => {
    const label = (status, t) => buildSwapActiveOrderView({ order: { status, depositAddress: 'd' }, t }).statusLabel;
    expect(label('PENDING_DEPOSIT', zhT)).toBe('等待源链充值');
    expect(label('PROCESSING', zhT)).toBe('跨链处理中');
    expect(label('SUCCESS', zhT)).toBe('已完成');
    expect(label('FAILED', zhT)).toBe('失败');
    expect(label('FAILED', enT)).toBe('Failed');
    expect(label('REFUNDED', enT)).toBe('Refunded');
  });

  it('applies the status text priority: timeout > follow-up error > stage 1 done > stage 1/2 > raw', () => {
    const base = { depositAddress: 'd', originTxHash: 't', followUpSolDexSwap: { outputMint: 'm' } };
    const timedOut = buildSwapActiveOrderView({ order: { ...base, status: 'PENDING_DEPOSIT', pollTimedOut: true }, t: zhT });
    expect(timedOut.statusText).toBe('仍在确认中 · 点击刷新');
    expect(timedOut.pollTimedOut).toBe(true);

    const failed = buildSwapActiveOrderView({
      order: { ...base, status: 'SUCCESS', followUpFailed: true, followUpError: '路由失败' },
      t: zhT
    });
    expect(failed.statusText).toBe('已完成 · ⚠️ 路由失败 (请点击下方按钮继续完成第二阶段兑换)');
    expect(failed.showResume).toBe(true);

    const stage1 = buildSwapActiveOrderView({ order: { ...base, status: 'SUCCESS' }, t: zhT });
    expect(stage1.pendingFollow).toBe(true);
    expect(stage1.isStage1Done).toBe(true);
    expect(stage1.statusText).toBe('阶段 1 已到账 · 正在自动执行阶段 2 兑换...');
    expect(stage1.showResume).toBe(true);

    const inFlight = buildSwapActiveOrderView({ order: { ...base, status: 'SUCCESS', _followUpInFlight: true }, t: zhT });
    expect(inFlight.showResume).toBe(false);

    const pending = buildSwapActiveOrderView({ order: { ...base, status: 'PROCESSING' }, t: zhT });
    expect(pending.statusText).toBe('阶段 1/2: 跨链处理中 (请保持页面开启，到账后自动执行阶段 2)');
  });
});

describe('planSwapOrderDismiss', () => {
  const pendingFollowOrder = {
    status: 'PROCESSING',
    followUpBridgeOut: { destinationAsset: 'base:USDC' }
  };

  it('always blocks while stage 2 is in flight', () => {
    const plan = planSwapOrderDismiss({ order: { ...pendingFollowOrder, _followUpInFlight: true }, nowMs: 1000 });
    expect(plan).toEqual({ block: true, code: 'SWAP_ORDER_FOLLOWUP_IN_FLIGHT', warnedAt: 0 });
  });

  it('requires a second tap within the 6s window when follow-up steps remain', () => {
    const first = planSwapOrderDismiss({ order: pendingFollowOrder, nowMs: 10_000, warnedAt: 0 });
    expect(first.block).toBe(true);
    expect(first.code).toBe('SWAP_ORDER_NEEDS_CONFIRM');
    expect(first.warnedAt).toBe(10_000);

    const second = planSwapOrderDismiss({ order: pendingFollowOrder, nowMs: 12_000, warnedAt: first.warnedAt });
    expect(second.block).toBe(false);
    expect(second.code).toBe('SWAP_ORDER_CONFIRMED_DISMISS');
    expect(second.warnedAt).toBe(0);

    const expired = planSwapOrderDismiss({ order: pendingFollowOrder, nowMs: 20_000, warnedAt: first.warnedAt });
    expect(expired.block).toBe(true);
    expect(expired.warnedAt).toBe(20_000);
  });

  it('lets terminal or already-executed orders close immediately', () => {
    expect(planSwapOrderDismiss({ order: { status: 'FAILED', followUpFailed: true }, nowMs: 1 }).block).toBe(false);
    expect(planSwapOrderDismiss({ order: { status: 'REFUNDED', followUpBridgeOut: {} }, nowMs: 1 }).block).toBe(false);
    expect(planSwapOrderDismiss({ order: { status: 'SUCCESS', followUpBridgeOut: {} }, nowMs: 1 }).block).toBe(false);
    expect(planSwapOrderDismiss({ order: { status: 'PROCESSING', followUpExecuted: true, followUpBridgeOut: {} }, nowMs: 1 }).block).toBe(false);
    expect(planSwapOrderDismiss({ order: null }).block).toBe(false);
  });
});

describe('planSwapOrderPollingStart', () => {
  it('never polls in background and clears the timeout flag when resuming', () => {
    expect(planSwapOrderPollingStart({ order: { pollTimedOut: true }, appInBackground: true })).toEqual({
      start: false, immediateRefresh: false, clearTimedOut: false, resetCount: false, reason: 'background'
    });
    const fresh = planSwapOrderPollingStart({ order: { pollTimedOut: false }, appInBackground: false, immediate: true });
    expect(fresh).toEqual({ start: true, immediateRefresh: true, clearTimedOut: false, resetCount: true, reason: 'start' });
    const resume = planSwapOrderPollingStart({ order: { pollTimedOut: true }, appInBackground: false, immediate: false });
    expect(resume.start).toBe(true);
    expect(resume.clearTimedOut).toBe(true);
    expect(resume.immediateRefresh).toBe(false);
    expect(resume.reason).toBe('resume_after_timeout');
  });
});

describe('planSwapOrderPollTick', () => {
  it('backs off 6s → 12s → 30s by poll count (known answers)', () => {
    expect(SWAP_ORDER_POLL_BASE_MS).toBe(6000);
    expect(SWAP_ORDER_POLL_MAX_COUNT).toBe(240);
    const at = (pollCount) => planSwapOrderPollTick({ pollCount, lastPolledAt: 0, nowMs: 0 }).intervalMs;
    expect(at(0)).toBe(6000);
    expect(at(9)).toBe(6000);
    expect(at(10)).toBe(12000);
    expect(at(29)).toBe(12000);
    expect(at(30)).toBe(30000);
    expect(at(200)).toBe(30000);
  });

  it('marks a tick due only after the tier interval elapsed', () => {
    expect(planSwapOrderPollTick({ pollCount: 0, lastPolledAt: 0, nowMs: 0 })).toMatchObject({ pollCount: 1, due: true, tier: 'fast' });
    expect(planSwapOrderPollTick({ pollCount: 1, lastPolledAt: 1000, nowMs: 6999 })).toMatchObject({ pollCount: 2, due: false, intervalMs: 6000 });
    expect(planSwapOrderPollTick({ pollCount: 1, lastPolledAt: 1000, nowMs: 7000 })).toMatchObject({ pollCount: 2, due: true });
    expect(planSwapOrderPollTick({ pollCount: 11, lastPolledAt: 1000, nowMs: 12_500 })).toMatchObject({ pollCount: 12, due: false, intervalMs: 12000 });
    expect(planSwapOrderPollTick({ pollCount: 31, lastPolledAt: 1000, nowMs: 30_500 })).toMatchObject({ pollCount: 32, due: false, intervalMs: 30000 });
  });

  it('stops and reports timeout after 240 polls', () => {
    expect(planSwapOrderPollTick({ pollCount: 239, lastPolledAt: 0 })).toMatchObject({
      pollCount: 240, stop: false, timedOut: false
    });
    expect(planSwapOrderPollTick({ pollCount: 240, lastPolledAt: 0 })).toMatchObject({
      pollCount: 241, stop: true, timedOut: true, due: false, tier: 'timeout'
    });
  });
});

describe('order status toasts', () => {
  it('builds the status/no-update texts from Domain labels', () => {
    expect(describeSwapOrderStatusToast({ status: 'PROCESSING', t: zhT })).toBe('当前状态: 跨链处理中');
    expect(describeSwapOrderStatusToast({ status: 'SUCCESS', t: enT })).toBe('Status: Completed');
    expect(describeSwapOrderNoUpdateToast({ status: 'PROCESSING', t: zhT })).toBe('当前状态: 跨链处理中');
    expect(describeSwapOrderNoUpdateToast({ status: 'PROCESSING', t: zhT, showCurrent: false })).toBe('暂未获取到新状态，当前: 跨链处理中');
  });

  it('prefers the injected error mapper when an error exists', () => {
    const mapped = describeSwapOrderNoUpdateToast({
      status: 'PROCESSING',
      error: { code: 'TIMEOUT' },
      t: zhT,
      toUserFriendlyError: (err, zh) => `${zh}:${err.code}`
    });
    expect(mapped).toBe('暂未获取到新状态，请稍后重试:TIMEOUT');
    const noMapper = describeSwapOrderNoUpdateToast({ status: 'PROCESSING', error: { code: 'TIMEOUT' }, t: enT });
    expect(noMapper).toBe('No update yet. Please try again.');
  });
});
