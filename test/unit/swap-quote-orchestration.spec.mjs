// Domain 层 swap 报价编排真实行为测试：防抖/路由选择/异常分类/价格影响阈值（已知答案）。
import { describe, expect, it } from 'vitest';
import {
  SWAP_QUOTE_DEBOUNCE_MS,
  classifySwapQuoteFailure,
  describeSwapQuoteFailure,
  planSwapQuoteSchedule,
  resolveSwapQuoteRouteKind
} from '../../src/domain/swap/quote-select.mjs';
import {
  computeSwapPriceImpact,
  describeSwapImpactMessage,
  evaluateSwapImpactGate
} from '../../src/domain/swap/price-impact.mjs';

const zh = (z) => z;
const en = (_z, e) => e;
const fmtUsd = (n) => `$${Number(n).toFixed(2)}`;

describe('planSwapQuoteSchedule（防抖）', () => {
  it('金额有效时排队，防抖窗口固定 350ms', () => {
    const plan = planSwapQuoteSchedule({ amountIn: '2.5' });
    expect(plan.pending).toBe(true);
    expect(plan.delayMs).toBe(SWAP_QUOTE_DEBOUNCE_MS);
    expect(SWAP_QUOTE_DEBOUNCE_MS).toBe(350);
  });

  it('空/非法/零金额不发起报价', () => {
    expect(planSwapQuoteSchedule({ amountIn: '' }).pending).toBe(false);
    expect(planSwapQuoteSchedule({ amountIn: '0' }).pending).toBe(false);
    expect(planSwapQuoteSchedule({ amountIn: 'abc' }).pending).toBe(false);
    expect(planSwapQuoteSchedule({}).pending).toBe(false);
    expect(planSwapQuoteSchedule(null).pending).toBe(false);
  });
});

describe('resolveSwapQuoteRouteKind（同链 vs 跨链）', () => {
  const sol = { blockchain: 'sol', contractAddress: 'MintA' };
  const evm = { blockchain: 'base', contractAddress: '0x1' };
  const near = { blockchain: 'near', contractAddress: 'a.near' };

  it('同链 SOL 走 Jupiter，同链 EVM 走聚合器', () => {
    expect(resolveSwapQuoteRouteKind({ fromToken: sol, toToken: sol, sameChainDex: true })).toEqual({ kind: 'sol_dex', chainKey: 'sol' });
    expect(resolveSwapQuoteRouteKind({ fromToken: evm, toToken: evm, sameChainDex: true })).toEqual({ kind: 'evm_dex', chainKey: 'base' });
  });

  it('同链 NEAR 与所有跨链都走 1Click/复合聚合', () => {
    expect(resolveSwapQuoteRouteKind({ fromToken: near, toToken: near, sameChainDex: true }).kind).toBe('near_aggregator');
    expect(resolveSwapQuoteRouteKind({ fromToken: near, toToken: sol, sameChainDex: false }).kind).toBe('near_aggregator');
    expect(resolveSwapQuoteRouteKind({ fromToken: sol, toToken: evm, sameChainDex: false }).kind).toBe('near_aggregator');
  });

  it('缺少币种时仍然返回聚合器（不抛错、不猜链）', () => {
    expect(resolveSwapQuoteRouteKind({}).kind).toBe('near_aggregator');
    expect(resolveSwapQuoteRouteKind({}).chainKey).toBe('');
  });
});

describe('classifySwapQuoteFailure / describeSwapQuoteFailure', () => {
  it('AbortError 与超时关键字都按超时处理', () => {
    const abort = new Error('aborted by user');
    abort.name = 'AbortError';
    expect(classifySwapQuoteFailure(abort).isTimeoutLike).toBe(true);
    expect(classifySwapQuoteFailure(new Error('request timeout')).kind).toBe('timeout');
    expect(classifySwapQuoteFailure(new Error('请求超时')).isTimeoutLike).toBe(true);
  });

  it('普通错误归类为 error', () => {
    const cls = classifySwapQuoteFailure(new Error('HTTP 400'));
    expect(cls.kind).toBe('error');
    expect(cls.isTimeoutLike).toBe(false);
    expect(classifySwapQuoteFailure(null).kind).toBe('error');
  });

  it('超时文案中英双语，其它错误走注入的归并函数', () => {
    const timeoutErr = new Error('timeout');
    expect(describeSwapQuoteFailure(timeoutErr, { t: zh })).toBe('获取报价超时，请稍后重试');
    expect(describeSwapQuoteFailure(timeoutErr, { t: en })).toBe('Quote request timed out. Please try again.');
    const friendly = (err, z, e) => `${z}|${e}|${err.message}`;
    expect(describeSwapQuoteFailure(new Error('boom'), { t: zh, toUserFriendlyError: friendly }))
      .toBe('获取报价失败，请稍后重试|Failed to fetch quote. Please try again.|boom');
  });
});

describe('价格影响阈值（>=5% 警告 / >=15% 拦截直接执行）', () => {
  it('4% 不警告，5% 起警告但可执行', () => {
    const low = computeSwapPriceImpact(100, 96);
    expect(low.pct).toBe(4);
    expect(low.level).toBe('none');
    expect(evaluateSwapImpactGate(low)).toEqual({ level: 'none', pct: 4, warn: false, requiresConfirm: false });

    const high = computeSwapPriceImpact(100, 95);
    expect(high.pct).toBe(5);
    expect(high.level).toBe('high');
    expect(evaluateSwapImpactGate(high)).toEqual({ level: 'high', pct: 5, warn: true, requiresConfirm: false });
  });

  it('15% 起进入 critical：必须二次确认才能继续', () => {
    const crit = computeSwapPriceImpact(100, 85);
    expect(crit.pct).toBe(15);
    expect(evaluateSwapImpactGate(crit)).toEqual({ level: 'critical', pct: 15, warn: true, requiresConfirm: true });

    const severe = computeSwapPriceImpact(100, 78);
    expect(severe.pct).toBe(22);
    expect(evaluateSwapImpactGate(severe).requiresConfirm).toBe(true);
  });

  it('缺失/非法估值不产生假警告', () => {
    expect(evaluateSwapImpactGate(computeSwapPriceImpact(0, 10))).toEqual({ level: 'none', pct: null, warn: false, requiresConfirm: false });
    expect(evaluateSwapImpactGate(null).warn).toBe(false);
  });

  it('横幅文案带一位小数价差与注入的美元格式', () => {
    const text = describeSwapImpactMessage(computeSwapPriceImpact(100, 85), { t: zh, formatUsd: fmtUsd });
    expect(text).toContain('-15.0%');
    expect(text).toContain('$100.00');
    expect(text).toContain('$85.00');
    const enText = describeSwapImpactMessage(computeSwapPriceImpact(100, 95), { t: en, formatUsd: fmtUsd });
    expect(enText).toContain('High price impact (-5.0%)');
    expect(describeSwapImpactMessage(computeSwapPriceImpact(100, 99.9), { t: zh })).toBe('');
  });
});
