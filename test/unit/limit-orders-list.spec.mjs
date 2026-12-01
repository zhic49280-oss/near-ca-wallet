// Domain · Limit 订单列表纯逻辑（真实调用 + 已知答案）：状态码/文案、进度、分组排序、撤单与领取判定、有效期、下单可用性、精确买入量。
import { describe, expect, it } from 'vitest';
import {
  resolveLimitOrderStatus,
  formatLimitOrderStatusLabel,
  computeLimitOrderProgress,
  limitOrderLifecycleRank,
  sortLimitOrdersForView,
  selectLimitOrdersView,
  canCancelLimitOrder,
  canClaimLimitOrder,
  normalizeLimitExpiryDays,
  resolveLimitExpiry,
  limitRateOffsetMagnitude,
  computeLimitRateOffset,
  computeLimitWorseMarketPct
} from '../../src/domain/limit/price.mjs';
import { evaluateLimitSubmitState } from '../../src/domain/limit/eligibility.mjs';
import { computeExactBuyRaw, toPlainDecimalString, formatPlainRate } from '../../src/domain/limit/amounts.mjs';

const t = (zh) => zh;

describe('订单状态 → 码 → 文案', () => {
  it('maps upstream statuses case-insensitively and keeps unknown raw text', () => {
    expect(resolveLimitOrderStatus('open').code).toBe('open');
    expect(resolveLimitOrderStatus('PresignaturePending').code).toBe('open');
    expect(resolveLimitOrderStatus(' fulfilled ').code).toBe('filled');
    expect(resolveLimitOrderStatus('Filled').code).toBe('filled');
    expect(resolveLimitOrderStatus('canceled').code).toBe('cancelled');
    expect(resolveLimitOrderStatus('expired').code).toBe('expired');
    expect(resolveLimitOrderStatus('weird-state')).toEqual({ code: 'unknown', raw: 'weird-state' });
  });

  it('treats an empty status as open on the active tab and done on history', () => {
    expect(resolveLimitOrderStatus('').code).toBe('open');
    expect(resolveLimitOrderStatus(undefined, { isHistory: true }).code).toBe('done');
    expect(formatLimitOrderStatusLabel('', { isHistory: true, t })).toBe('已结束');
    expect(formatLimitOrderStatusLabel('', { t })).toBe('挂单中');
  });

  it('renders localized labels and falls back to raw for unknown states', () => {
    expect(formatLimitOrderStatusLabel('fulfilled', { t })).toBe('已成交');
    expect(formatLimitOrderStatusLabel('cancelled', { t: (zh, en) => en })).toBe('Cancelled');
    expect(formatLimitOrderStatusLabel('mystery', { t })).toBe('mystery');
  });
});

describe('成交进度', () => {
  it('derives progress from remaining or executed amounts', () => {
    expect(computeLimitOrderProgress({ total: 100, remaining: 30 })).toBe(70);
    expect(computeLimitOrderProgress({ total: 3, executed: 0.75 })).toBe(25);
    expect(computeLimitOrderProgress({ total: 100, executed: 99.96 })).toBe(100);
    expect(computeLimitOrderProgress({ total: 100, executed: 0 })).toBe(0);
  });

  it('clamps junk input to 0 instead of NaN in the DOM width', () => {
    expect(computeLimitOrderProgress({ total: 0, remaining: 0 })).toBe(0);
    expect(computeLimitOrderProgress({ total: null, remaining: 1 })).toBe(0);
    expect(computeLimitOrderProgress({ total: 10, remaining: 25 })).toBe(0);
    expect(computeLimitOrderProgress()).toBe(0);
  });
});

describe('列表分组排序与标签页选表', () => {
  const orders = [
    { id: 'filled-1', status: 'fulfilled' },
    { id: 'open-1', status: 'open' },
    { id: 'weird-1', status: 'mystery' },
    { id: 'cancelled-1', status: 'cancelled' }
  ];

  it('ranks open first, unknown second, terminal states last (stable inside each group)', () => {
    expect(orders.map(limitOrderLifecycleRank)).toEqual([2, 0, 1, 2]);
    expect(sortLimitOrdersForView(orders, { isHistory: true }).map((o) => o.id)).toEqual([
      'open-1', 'weird-1', 'filled-1', 'cancelled-1'
    ]);
  });

  it('does not reorder the active tab and never mutates the input array', () => {
    const active = [{ id: 'a', status: 'open' }, { id: 'b', status: 'fulfilled' }];
    const sorted = sortLimitOrdersForView(active, { isHistory: false });
    expect(sorted.map((o) => o.id)).toEqual(['a', 'b']);
    expect(sorted).not.toBe(active);
  });

  it('selects the tab, slices to the view limit, and reports the real totals', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: `o${i}`, status: 'open' }));
    const view = selectLimitOrdersView({ active: many, history: orders, tab: 'active' });
    expect(view.isHistory).toBe(false);
    expect(view.items).toHaveLength(20);
    expect(view.total).toBe(25);
    expect(view.hiddenCount).toBe(5);
    const historyView = selectLimitOrdersView({ active: many, history: orders, tab: 'history' });
    expect(historyView.isHistory).toBe(true);
    expect(historyView.items[0].id).toBe('open-1');
    expect(selectLimitOrdersView({ active: null, history: undefined }).items).toEqual([]);
  });
});

describe('撤单 / 领取可用性', () => {
  it('hides cancel on history, in-flight requests, missing ids and empty remaining amount', () => {
    expect(canCancelLimitOrder({ orderId: 'o1' })).toBe(true);
    expect(canCancelLimitOrder({ orderId: 'o1', isHistory: true })).toBe(false);
    expect(canCancelLimitOrder({ orderId: 'o1', inFlight: true })).toBe(false);
    expect(canCancelLimitOrder({ orderId: '' })).toBe(false);
    expect(canCancelLimitOrder({ orderId: 'o1', hasRemaining: false })).toBe(false);
  });

  it('shows claim only for a positive unclaimed amount on the active tab', () => {
    expect(canClaimLimitOrder({ orderId: 'o1', claimableAmount: 0.5 })).toBe(true);
    expect(canClaimLimitOrder({ orderId: 'o1', claimableAmount: 0 })).toBe(false);
    expect(canClaimLimitOrder({ orderId: 'o1', claimableAmount: -1 })).toBe(false);
    expect(canClaimLimitOrder({ orderId: 'o1', claimableAmount: 0.5, isHistory: true })).toBe(false);
  });
});

describe('有效期校验', () => {
  it('normalizes invalid day counts to the product default and caps at 90', () => {
    expect(normalizeLimitExpiryDays(7)).toBe(7);
    expect(normalizeLimitExpiryDays('15')).toBe(15);
    expect(normalizeLimitExpiryDays(7.9)).toBe(7);
    expect(normalizeLimitExpiryDays(0)).toBe(7);
    expect(normalizeLimitExpiryDays(-3)).toBe(7);
    expect(normalizeLimitExpiryDays('abc')).toBe(7);
    expect(normalizeLimitExpiryDays(999)).toBe(90);
    expect(normalizeLimitExpiryDays(0, { fallback: 30 })).toBe(30);
  });

  it('turns days into an absolute expiry timestamp from an injected clock', () => {
    const now = () => 1_700_000_000_000;
    expect(resolveLimitExpiry({ days: 7, now })).toEqual({ days: 7, seconds: 604_800, expiresAt: 1_700_000_000 + 604_800 });
    expect(resolveLimitExpiry({ days: 999, now }).expiresAt).toBe(1_700_000_000 + 90 * 86_400);
  });
});

describe('价格偏移与劣于市价提示', () => {
  it('applies signed offsets in display direction and inverts back', () => {
    expect(limitRateOffsetMagnitude(2)).toBe(0.05);
    expect(limitRateOffsetMagnitude(99)).toBe(0);
    expect(computeLimitRateOffset({ baseRate: 2, inverted: false, pct: 0.05 })).toBeCloseTo(2.1, 12);
    expect(computeLimitRateOffset({ baseRate: 2, inverted: true, pct: 0.05 })).toBeCloseTo(1 / (0.5 * 1.05), 12);
    expect(computeLimitRateOffset({ baseRate: 0, pct: 0.05 })).toBeNull();
    expect(computeLimitRateOffset({ baseRate: null })).toBeNull();
  });

  it('reports worse-than-market only when the target is below the market price', () => {
    expect(computeLimitWorseMarketPct({ rate: 95, marketRate: 100 })).toBeCloseTo(5, 12);
    expect(computeLimitWorseMarketPct({ rate: 100, marketRate: 100 })).toBe(0);
    expect(computeLimitWorseMarketPct({ rate: 110, marketRate: 100 })).toBe(0);
    expect(computeLimitWorseMarketPct({ rate: 95, marketRate: null })).toBe(0);
  });
});

describe('下单可用性判定（本地前置校验）', () => {
  const base = { chain: 'near', amountIn: '3', targetRate: '4.5', sellBalance: 5, sellSymbol: 'wNEAR', sellContract: 'wrap.near' };

  it('requires amount + target price and a pool on NEAR', () => {
    expect(evaluateLimitSubmitState({ ...base, amountIn: '' }).code).toBe('need_input');
    expect(evaluateLimitSubmitState({ ...base, targetRate: '0' }).code).toBe('need_input');
    expect(evaluateLimitSubmitState({ ...base, nearPoolAvailable: false }).code).toBe('no_pool');
    expect(evaluateLimitSubmitState({ ...base, hasWallet: false }).code).toBe('no_pair');
    expect(evaluateLimitSubmitState({ ...base, submitting: true })).toMatchObject({ code: 'submitting', disabled: true });
  });

  it('blocks when the sell balance is short and reports the symbol', () => {
    const res = evaluateLimitSubmitState({ ...base, sellBalance: 1 });
    expect(res.code).toBe('insufficient_sell');
    expect(res.params.symbol).toBe('wNEAR');
  });

  it('asks for auto-wrap of the exact shortfall, including storage + gas when unregistered', () => {
    const unregistered = evaluateLimitSubmitState({ ...base, nearChainBalance: 10, nearWrappedBalance: 1, dclStorageRegistered: false });
    expect(unregistered.code).toBe('auto_wrap');
    expect(unregistered.params.wrapShortfall).toBe(2);
    const registered = evaluateLimitSubmitState({ ...base, nearChainBalance: 10, nearWrappedBalance: 3, dclStorageRegistered: true });
    expect(registered).toMatchObject({ code: 'ready', disabled: false });
    const tooPoor = evaluateLimitSubmitState({ ...base, nearChainBalance: 1, nearWrappedBalance: 1, dclStorageRegistered: false });
    expect(tooPoor.code).toBe('need_near_for_wrap');
    expect(tooPoor.params.required).toBeCloseTo(2.55, 12);
  });

  it('checks Solana service state, USD minimum and native SOL gas', () => {
    const sol = { chain: 'sol', amountIn: '10', targetRate: '0.1', sellBalance: 100, sellPrice: 0.5, sellSymbol: 'USDC' };
    expect(evaluateLimitSubmitState({ ...sol, solUnavailable: true }).code).toBe('sol_unavailable');
    expect(evaluateLimitSubmitState({ ...sol, amountIn: '1' }).code).toBe('below_min_usd');
    expect(evaluateLimitSubmitState({ ...sol, nativeGasBalance: 0.001 }).code).toBe('insufficient_sol_rent');
    expect(evaluateLimitSubmitState({ ...sol, nativeGasBalance: 1 })).toMatchObject({ code: 'ready', disabled: false });
    expect(evaluateLimitSubmitState({ ...sol, sellIsNative: true, nativeGasBalance: 5 }).code).toBe('insufficient_sol');
  });

  it('walks the EVM allowance path: wrap -> min usd -> allowance -> approve -> gas', () => {
    const evm = {
      chain: 'eth',
      amountIn: '10',
      targetRate: '3000',
      sellBalance: 100,
      sellPrice: 1,
      sellSymbol: 'USDC',
      supportsEvm: true,
      evmConfig: { wrappedSymbol: 'WETH', minUsd: 5, gasReserve: 0.0015 }
    };
    expect(evaluateLimitSubmitState({ ...evm, sellIsNative: true }).code).toBe('wrap_native');
    expect(evaluateLimitSubmitState({ ...evm, amountIn: '1' }).code).toBe('below_min_usd');
    expect(evaluateLimitSubmitState({ ...evm, evmAllowanceRaw: null }).code).toBe('checking_allowance');
    expect(evaluateLimitSubmitState({ ...evm, evmAllowanceFailed: true })).toMatchObject({ code: 'retry_allowance', action: 'retry_allowance', disabled: false });
    expect(evaluateLimitSubmitState({ ...evm, evmAllowanceRaw: '1', evmSellBaseRaw: '10000000', nativeGasBalance: 0.01 }))
      .toMatchObject({ code: 'approve', action: 'approve', disabled: false });
    expect(evaluateLimitSubmitState({ ...evm, evmAllowanceRaw: '1', evmSellBaseRaw: '10000000', nativeGasBalance: 0 }))
      .toMatchObject({ code: 'insufficient_gas', disabled: true });
    expect(evaluateLimitSubmitState({ ...evm, evmAllowanceRaw: '99999999', evmSellBaseRaw: '10000000' }))
      .toMatchObject({ code: 'ready', disabled: false });
    expect(evaluateLimitSubmitState({ chain: 'doge' }).code).toBe('unsupported_chain');
  });
});

describe('精确买入量 / 汇率展示串', () => {
  it('multiplies decimals as integers (no float drift)', () => {
    expect(computeExactBuyRaw({ amount: '3', rate: '4.5', outDecimals: 8 }).raw).toBe('1350000000');
    expect(computeExactBuyRaw({ amount: '0.1', rate: '0.29', outDecimals: 6 }).raw).toBe('29000');
    expect(computeExactBuyRaw({ amount: '1e-7', rate: '3', outDecimals: 8 }).raw).toBe('30');
    expect(computeExactBuyRaw({ amount: 'x', rate: '1', outDecimals: 6 })).toEqual({ ok: false, raw: null });
  });

  it('normalizes scientific notation and rejects junk', () => {
    expect(toPlainDecimalString('1e-7')).toBe('0.0000001');
    expect(toPlainDecimalString('1.5e3')).toBe('1500');
    expect(toPlainDecimalString('  0.5 ')).toBe('0.5');
    expect(toPlainDecimalString('abc')).toBeNull();
    expect(toPlainDecimalString('')).toBeNull();
  });

  it('renders plain rates and returns empty string for missing prices', () => {
    expect(formatPlainRate(1234.5678901)).toBe('1234.57');
    expect(formatPlainRate(0.0000123456789)).toBe('0.0000123457');
    expect(formatPlainRate(0)).toBe('');
    expect(formatPlainRate('bad')).toBe('');
  });
});
