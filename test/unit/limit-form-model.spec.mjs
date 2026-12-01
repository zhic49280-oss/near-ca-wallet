// 限价单表单预览 / 价格提示 / 动作闸门（Domain form-model.mjs）真实行为测试。
// 直接调用真实函数断言运行结果：劣于市价的方向与阈值、DCL 档位预览、封装缺口、终态闸门、授权确认。
import { describe, expect, it } from 'vitest';
import {
  LIMIT_PRICE_CRITICAL_PCT,
  LIMIT_PRICE_WARN_PCT,
  evaluateLimitPriceNotice,
  resolveLimitMarketRate,
  resolveLimitEffectiveRate,
  planLimitTickPreview,
  planLimitWrapAmount,
  decideLimitOrderAction,
  isLimitAllowanceConfirmed,
  buildLimitFlipPatch,
  buildLimitChainResetPatch,
  buildLimitDraftClearPatch
} from '../../src/domain/limit/form-model.mjs';

// 与 DCL 相同的单调点价：point = round(100·ln(rate))，rate = e^(point/100)。
const TICK_PORTS = {
  priceToPoint: (rate) => Math.round(100 * Math.log(rate)),
  pointToPrice: (point) => Math.exp(point / 100)
};

describe('劣于市价提示（方向感知）', () => {
  it('warns a seller when the sell price is below market', () => {
    const notice = evaluateLimitPriceNotice({ rate: 95, marketRate: 100, inverted: false });
    expect(notice).toMatchObject({ level: 'critical', tone: 'critical', pct: 5, side: 'sell' });
    // 卖单文案直接用 canonical 百分比（与旧口径一致）
    expect(notice.displayPct).toBeCloseTo(5.263157, 5);
  });

  it('warns a buyer (inverted display) when the buy price is above market', () => {
    // canonical：1 USDC = 0.95 SOL，界面反向显示成 1 SOL = 1.0526 USDC（高于市价 1 SOL = 1 USDC）
    const notice = evaluateLimitPriceNotice({ rate: 0.95, marketRate: 1, inverted: true });
    expect(notice.side).toBe('buy');
    expect(notice.level).toBe('critical');
    // 阈值用 canonical 口径（5%），文案用显示口径（+5.3%）
    expect(notice.pct).toBeCloseTo(5, 6);
    expect(notice.displayPct).toBeCloseTo(5.263157, 5);
  });

  it('uses the 0.5% warn and 5% critical thresholds, and stays silent at or above market', () => {
    expect(LIMIT_PRICE_WARN_PCT).toBe(0.5);
    expect(LIMIT_PRICE_CRITICAL_PCT).toBe(5);
    expect(evaluateLimitPriceNotice({ rate: 99.8, marketRate: 100 })).toMatchObject({ level: 'none', tone: '', side: 'sell' });
    expect(evaluateLimitPriceNotice({ rate: 99.8, marketRate: 100 }).pct).toBeCloseTo(0.2, 6);
    expect(evaluateLimitPriceNotice({ rate: 99.5, marketRate: 100 })).toMatchObject({ level: 'warn', tone: 'high', pct: 0.5 });
    expect(evaluateLimitPriceNotice({ rate: 99.6, marketRate: 100 })).toMatchObject({ level: 'none' });
    expect(evaluateLimitPriceNotice({ rate: 100, marketRate: 100 })).toMatchObject({ level: 'none' });
    expect(evaluateLimitPriceNotice({ rate: 110, marketRate: 100 })).toMatchObject({ level: 'none' });
  });

  it('honours a caller-provided higher threshold (submit prompt only warns above 5%)', () => {
    expect(evaluateLimitPriceNotice({ rate: 97, marketRate: 100, warnPct: 5 })).toMatchObject({ level: 'none' });
    expect(evaluateLimitPriceNotice({ rate: 95, marketRate: 100, warnPct: 5 })).toMatchObject({ level: 'critical', pct: 5 });
  });

  it('never warns when market price is missing (no fake reference price)', () => {
    expect(evaluateLimitPriceNotice({ rate: 95, marketRate: null })).toMatchObject({ level: 'none', pct: 0 });
    expect(evaluateLimitPriceNotice({ rate: 'abc', marketRate: 100 })).toMatchObject({ level: 'none', pct: 0 });
  });
});

describe('NEAR 参照价与实际生效价', () => {
  it('prefers the pool current point and falls back to the live quote', () => {
    expect(resolveLimitMarketRate({
      poolInfo: { currentPoint: 100 }, liveMarketRate: 2, pointToRate: (point) => Math.exp(point / 100)
    })).toBeCloseTo(Math.E, 10);
    expect(resolveLimitMarketRate({ poolInfo: null, liveMarketRate: 1.9347 })).toBeCloseTo(1.9347, 10);
    // 没有池子状态时必须回落实时价：不能把 `null` 当成 point 0 换算出 1.0 的假市价
    expect(resolveLimitMarketRate({ poolInfo: null, liveMarketRate: 100, pointToRate: () => 1 })).toBe(100);
    expect(resolveLimitMarketRate({ poolInfo: {}, liveMarketRate: 100, pointToRate: () => 1 })).toBe(100);
    expect(resolveLimitMarketRate({
      poolInfo: { currentPoint: 100 }, liveMarketRate: 2, pointToRate: () => { throw new Error('rpc'); }
    })).toBe(2);
    expect(resolveLimitMarketRate({ poolInfo: null, liveMarketRate: null })).toBeNull();
  });

  it('uses the snapshotted DCL point for the effective rate, else the typed target price', () => {
    expect(resolveLimitEffectiveRate({ rate: 1.44, snappedPoint: 69, pointToRate: (p) => Math.exp(p / 100) }))
      .toBeCloseTo(Math.exp(0.69), 10);
    expect(resolveLimitEffectiveRate({ rate: 1.44, snappedPoint: null, pointToRate: () => 0 })).toBe(1.44);
    expect(resolveLimitEffectiveRate({ rate: 1.44, snappedPoint: 5, pointToRate: () => { throw new Error('x'); } })).toBe(1.44);
    expect(resolveLimitEffectiveRate({ rate: 0 })).toBeNull();
  });
});

describe('DCL 档位预览', () => {
  it('snaps the typed rate to the pool grid (point 69 → 1.99372) and reports the exact rate', () => {
    const preview = planLimitTickPreview({ rate: 2, ports: TICK_PORTS });
    expect(preview.point).toBe(69);
    expect(preview.exactRate).toBeCloseTo(Math.exp(0.69), 10);
    expect(preview.appliedRate).toBe(preview.exactRate);
    expect(preview.legs).toBeNull();
  });

  it('keeps an existing snapped point instead of re-deriving it from the input', () => {
    const preview = planLimitTickPreview({ rate: 2, snappedPoint: 100, ports: TICK_PORTS });
    expect(preview.point).toBe(100);
    expect(preview.exactRate).toBeCloseTo(Math.E, 10);
  });

  it('splits into two ticks at 50/50 with the average rate as the applied rate', () => {
    const ports = {
      ...TICK_PORTS,
      resolveSplitTwoTickPoints: (rate) => { const p = TICK_PORTS.priceToPoint(rate); return [p - 1, p + 1]; }
    };
    const preview = planLimitTickPreview({ rate: 2, splitTwoTicks: true, amount: 10, ports });
    expect(preview.point).toBe(69);
    expect(preview.legs).toHaveLength(2);
    expect(preview.legs[0].amount).toBe(5);
    expect(preview.legs[1].amount).toBe(5);
    expect(preview.legs[0].rate).toBeCloseTo(Math.exp(0.68), 10);
    expect(preview.legs[1].rate).toBeCloseTo(Math.exp(0.70), 10);
    expect(preview.appliedRate).toBeCloseTo((Math.exp(0.68) + Math.exp(0.70)) / 2, 10);
  });

  it('returns null (UI shows --) when the tick ports are missing, invalid or throwing', () => {
    expect(planLimitTickPreview({ rate: 2, ports: null })).toBeNull();
    expect(planLimitTickPreview({ rate: 0, ports: TICK_PORTS })).toBeNull();
    expect(planLimitTickPreview({ rate: 2, ports: { priceToPoint: () => { throw new Error('boom'); }, pointToPrice: () => 1 } })).toBeNull();
    expect(planLimitTickPreview({ rate: 2, ports: { priceToPoint: () => 69, pointToPrice: () => 0 } })).toBeNull();
  });
});

describe('封装数量计划', () => {
  it('wraps exactly the shortfall of a typed amount, and the default amount otherwise', () => {
    expect(planLimitWrapAmount({ chain: 'near', entered: '3', sellBalance: 5 }).amount).toBe(3);
    expect(planLimitWrapAmount({ chain: 'near', entered: '3', sellBalance: 1 }).amount).toBe(2);
    expect(planLimitWrapAmount({ chain: 'near' }).amount).toBe(1);
    expect(planLimitWrapAmount({ chain: 'base' }).amount).toBe(0.01);
  });

  it('uses the wNEAR-only balance for the native wrap flow', () => {
    expect(planLimitWrapAmount({
      chain: 'near', sellContract: 'wrap.near', entered: '3', sellBalance: 5, wrappedOnly: 1
    }).amount).toBe(2);
    expect(planLimitWrapAmount({
      chain: 'near', sellContract: 'wrap.near', entered: '3', sellBalance: 5, wrappedOnly: 5
    }).amount).toBe(3);
  });

  it('floors at 0.0001 and rounds to 6 decimals', () => {
    expect(planLimitWrapAmount({ chain: 'near', entered: '0.00001', sellBalance: 0 }).amount).toBe(0.0001);
    expect(planLimitWrapAmount({ chain: 'near', entered: '1.2345678', sellBalance: 0 }).amount).toBe(1.234568);
  });
});

describe('订单动作闸门', () => {
  it('blocks cancelling terminal orders but still allows claiming a filled one', () => {
    expect(decideLimitOrderAction({ order: { status: 'Fulfilled' } })).toEqual({ allowed: false, code: 'LIMIT_ORDER_FILLED' });
    expect(decideLimitOrderAction({ order: { status: 'Fulfilled' }, action: 'claim' })).toEqual({ allowed: true, code: 'LIMIT_ACTION_ALLOWED' });
    expect(decideLimitOrderAction({ order: { status: 'Cancelled' } })).toEqual({ allowed: false, code: 'LIMIT_ORDER_CANCELLED' });
    expect(decideLimitOrderAction({ order: { status: 'Expired' } })).toEqual({ allowed: false, code: 'LIMIT_ORDER_EXPIRED' });
  });

  it('allows open orders, unknown/missing orders and blocks in-flight requests', () => {
    expect(decideLimitOrderAction({ order: { status: 'Open' } })).toEqual({ allowed: true, code: 'LIMIT_ACTION_ALLOWED' });
    expect(decideLimitOrderAction({ order: { status: 'presignaturepending' } })).toEqual({ allowed: true, code: 'LIMIT_ACTION_ALLOWED' });
    expect(decideLimitOrderAction({ order: null })).toEqual({ allowed: true, code: 'LIMIT_ACTION_ALLOWED' });
    expect(decideLimitOrderAction({ order: { status: 'Open' }, inFlight: true })).toEqual({ allowed: false, code: 'LIMIT_ACTION_IN_FLIGHT' });
  });

  it('treats an empty status on the history page as finished', () => {
    expect(decideLimitOrderAction({ order: { status: '' }, isHistory: true })).toEqual({ allowed: false, code: 'LIMIT_ORDER_DONE' });
    expect(decideLimitOrderAction({ order: { status: '' }, isHistory: false })).toEqual({ allowed: true, code: 'LIMIT_ACTION_ALLOWED' });
  });
});

describe('授权额度确认', () => {
  it('compares allowance against the needed base units with a 1 wei floor', () => {
    expect(isLimitAllowanceConfirmed({ allowanceRaw: '1000', neededRaw: '500' })).toBe(true);
    expect(isLimitAllowanceConfirmed({ allowanceRaw: '499', neededRaw: '500' })).toBe(false);
    expect(isLimitAllowanceConfirmed({ allowanceRaw: '1', neededRaw: '0' })).toBe(true);
    expect(isLimitAllowanceConfirmed({ allowanceRaw: '0', neededRaw: '0' })).toBe(false);
    expect(isLimitAllowanceConfirmed({ allowanceRaw: null, neededRaw: '1' })).toBe(false);
    expect(isLimitAllowanceConfirmed({ allowanceRaw: '5', neededRaw: 'not-a-number' })).toBe(true);
  });
});

describe('表单清理补丁（双清红线）', () => {
  it('flip clears amount + target price and invalidates derived caches', () => {
    expect(buildLimitFlipPatch()).toMatchObject({
      amountIn: '', targetRate: '', priceInverted: null, snappedPoint: null,
      evmAllowanceRaw: null, evmAllowanceFailed: false, dclStorageRegistered: null,
      solUnavailable: false, rateLimited: false, errorMsg: ''
    });
  });

  it('chain switch also drops contracts, pool info and stale order lists', () => {
    expect(buildLimitChainResetPatch()).toMatchObject({
      amountIn: '', targetRate: '', sellContract: '', buyContract: '',
      liveMarketRate: null, poolInfo: null, ordersActive: [], ordersHistory: []
    });
  });

  it('closing the panel clears only the draft and keeps the pair preference', () => {
    const patch = buildLimitDraftClearPatch();
    expect(patch).toEqual({ amountIn: '', targetRate: '', snappedPoint: null, errorMsg: '' });
    expect('sellContract' in patch).toBe(false);
    expect('buyContract' in patch).toBe(false);
  });
});
