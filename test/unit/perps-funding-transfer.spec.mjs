import { describe, expect, it, vi } from 'vitest';
import {
  createPerpDepositPoller,
  createPerpQuoteScheduler,
  planPerpOneClickMaxAmount,
  runPerpOneClickQuote,
  buildPerpFundingQuoteResetPatch,
  buildPerpQuoteResultPatch,
  resolvePerpOneClickQuoteRequest,
  buildPerpOneClickGasCache
} from '../../src/domain/perps/funding-transfer.mjs';

const tr = (zh, en) => en || zh;

function makeQuotePort(impl) {
  return vi.fn(impl);
}

describe('perps 1Click quote (Domain)', () => {
  it('报价：端口恰好调用一次，wallet/entry/amount/dry 原样透传', async () => {
    const quoteDeposit = makeQuotePort(async () => ({ ok: true, amountOutFormatted: '9.9' }));
    const wallet = { id: 'w1' };
    const entry = { key: 'near:native', symbol: 'NEAR', blockchain: 'near' };
    const res = await runPerpOneClickQuote({ quoteDeposit, wallet, entry, amount: '5.5', dry: false, tr });
    expect(quoteDeposit).toHaveBeenCalledTimes(1);
    expect(quoteDeposit.mock.calls[0][0]).toEqual({ wallet, originToken: entry, amount: 5.5, dry: false });
    expect(res).toEqual({ status: 'quoted', quote: { ok: true, amountOutFormatted: '9.9' } });
  });

  it('报价：空数量 / 缺端口 0 次网络调用，且不误报成功', async () => {
    const quoteDeposit = makeQuotePort(async () => ({ ok: true }));
    expect(await runPerpOneClickQuote({ quoteDeposit, entry: { symbol: 'NEAR' }, amount: 0, tr })).toEqual({ status: 'skipped', reason: 'empty-amount' });
    expect(await runPerpOneClickQuote({ quoteDeposit, entry: null, amount: 1, tr })).toEqual({ status: 'skipped', reason: 'no-context' });
    expect(await runPerpOneClickQuote({ entry: { symbol: 'NEAR' }, amount: 1, tr })).toEqual({ status: 'skipped', reason: 'no-port' });
    expect(quoteDeposit).not.toHaveBeenCalled();
  });

  it('报价：端口抛错与 {ok:false} 都归一成 failed 文案，不向调用方抛错', async () => {
    const formatError = (err, zh, en) => `${en || zh}:${(err && err.message) || err}`;
    const throwing = makeQuotePort(async () => { throw new Error('boom'); });
    const thrown = await runPerpOneClickQuote({ quoteDeposit: throwing, entry: { symbol: 'NEAR' }, amount: 1, tr, formatError });
    expect(thrown.status).toBe('failed');
    expect(thrown.code).toBe('perp_funding_quote_failed');
    expect(thrown.error).toBe('Quote failed. Please try again.:boom');

    const thrownNoFmt = await runPerpOneClickQuote({ quoteDeposit: throwing, entry: { symbol: 'NEAR' }, amount: 1, tr });
    expect(thrownNoFmt).toEqual({ status: 'failed', code: 'perp_funding_quote_failed', error: 'Quote failed. Please try again.' });

    const rejected = makeQuotePort(async () => ({ ok: false, error: 'route not found' }));
    const res = await runPerpOneClickQuote({ quoteDeposit: rejected, entry: { symbol: 'NEAR' }, amount: 1, tr });
    expect(res).toEqual({ status: 'failed', code: 'perp_funding_quote_failed', error: 'Quote unavailable' });
  });
});

describe('perps quote scheduler (Domain)', () => {
  it('防抖：只保留最后一次输入，过期结果被丢弃', async () => {
    const pending = [];
    const seen = [];
    const scheduler = createPerpQuoteScheduler({
      quote: async ({ amount }) => ({ status: 'quoted', quote: { amount } }),
      onResult: (res, args) => seen.push(args.amount),
      setTimer: (fn) => { pending.push(fn); return { unref() {} }; },
      clearTimer: () => {}
    });
    scheduler.schedule({ amount: '1' });
    scheduler.schedule({ amount: '2' });
    scheduler.schedule({ amount: '3' });
    expect(pending).toHaveLength(3);
    await pending[0]();
    await pending[1]();
    expect(seen).toEqual([]);
    await pending[2]();
    expect(seen).toEqual(['3']);
  });

  it('取消：cancel 后即使定时器仍被触发也不再回写', async () => {
    const pending = [];
    const seen = [];
    const scheduler = createPerpQuoteScheduler({
      quote: async () => ({ status: 'quoted', quote: {} }),
      onResult: () => seen.push('x'),
      setTimer: (fn) => { pending.push(fn); return { unref() {} }; },
      clearTimer: () => {}
    });
    scheduler.schedule({ amount: '1' });
    scheduler.cancel();
    await pending[0]();
    expect(seen).toEqual([]);
    expect(scheduler.pending()).toBe(false);
  });
});

describe('perps deposit poller (Domain)', () => {
  function makePoller(statuses, overrides = {}) {
    const timers = [];
    const toasts = [];
    const states = [];
    const fetched = [];
    const refreshes = [];
    const poller = createPerpDepositPoller({
      fetchStatus: async (addr) => {
        fetched.push(addr);
        const next = statuses.shift();
        if (next === undefined) return null;
        if (next instanceof Error) throw next;
        return next === null ? null : { ok: true, status: next };
      },
      toast: (msg) => toasts.push(msg),
      refreshPerp: () => refreshes.push('perp'),
      refreshBalances: () => refreshes.push('balances'),
      onState: (status, addr) => states.push([status, addr]),
      tr,
      setTimer: (fn) => { timers.push(fn); return { unref() {} }; },
      clearTimer: () => {},
      ...overrides
    });
    return { poller, timers, toasts, states, fetched, refreshes };
  }

  it('终态 SUCCESS：到账提示 + 刷新 + 立即停轮询（不再发请求）', async () => {
    const { poller, timers, toasts, states, fetched, refreshes } = makePoller(['PROCESSING', 'SUCCESS']);
    expect(poller.start('dep-addr')).toEqual({ ok: true, started: true });
    expect(states[0]).toEqual(['PENDING_DEPOSIT', 'dep-addr']);
    await timers[0]();
    expect(toasts.filter((m) => m.startsWith('⏳'))).toHaveLength(1);
    await timers[1]();
    expect(toasts.filter((m) => m.startsWith('✅'))).toHaveLength(1);
    expect(refreshes).toEqual(['perp', 'balances']);
    expect(poller.isActive()).toBe(false);
    expect(fetched).toEqual(['dep-addr', 'dep-addr']);
    expect(timers).toHaveLength(2);
    expect(states.map((s) => s[0])).toEqual(['PENDING_DEPOSIT', 'PROCESSING', 'SUCCESS']);
  });

  it('终态 REFUNDED：失败提示、不刷余额、不再轮询', async () => {
    const { poller, timers, toasts, refreshes } = makePoller(['REFUNDED']);
    poller.start('dep-addr');
    await timers[0]();
    expect(toasts.filter((m) => m.startsWith('⚠️'))).toHaveLength(1);
    expect(refreshes).toEqual([]);
    expect(poller.isActive()).toBe(false);
  });

  it('处理中同一状态只提示一次；空状态/异常不改变活动任务', async () => {
    const { poller, timers, toasts, fetched } = makePoller(['KNOWN_DEPOSIT_TX', 'KNOWN_DEPOSIT_TX', new Error('rpc'), null]);
    poller.start('dep-addr');
    await timers[0]();
    await timers[1]();
    expect(toasts.filter((m) => m.startsWith('⏳'))).toHaveLength(1);
    await timers[2]();
    await timers[3]();
    expect(fetched).toHaveLength(4);
    expect(poller.isActive()).toBe(true);
  });

  it('达到 maxAttempts 后自动失活，不再排下一次', async () => {
    const { poller, timers } = makePoller([null, null, null], { maxAttempts: 2 });
    poller.start('dep-addr');
    await timers[0]();
    await timers[1]();
    expect(timers).toHaveLength(2);
    expect(poller.isActive()).toBe(false);
    expect(poller.snapshot().attempts).toBe(0);
  });

  it('空地址不启动；切换钱包使任务失效', async () => {
    let wallet = 'w1';
    const { poller, timers, fetched } = makePoller(['PROCESSING', 'PROCESSING'], { getWalletKey: () => wallet });
    expect(poller.start('   ')).toEqual({ ok: false, reason: 'empty-address' });
    poller.start('dep-addr', { walletKey: 'w1' });
    wallet = 'w2';
    await timers[0]();
    expect(fetched).toEqual([]);
    expect(poller.isActive()).toBe(false);
  });

  it('后台暂停：tick 不探测（保留任务），resume 后继续探测', async () => {
    let pausedNow = true;
    const { poller, timers, fetched } = makePoller(['PROCESSING', 'PROCESSING'], { isPaused: () => pausedNow });
    expect(poller.start('dep-addr')).toEqual({ ok: true, started: false, reason: 'paused' });
    expect(timers).toHaveLength(0);
    expect(poller.isActive()).toBe(true);
    expect(poller.snapshot().paused).toBe(true);
    pausedNow = false;
    poller.resume();
    expect(timers).toHaveLength(1);
    await timers[0]();
    expect(fetched).toEqual(['dep-addr']);
  });
});

describe('perps one-click Max plan (Domain)', () => {
  const entry = { symbol: 'NEAR', blockchain: 'near', balance: 10, decimals: 6 };
  it('非原生资产按余额截断，原生资产扣 Gas 预留', () => {
    expect(planPerpOneClickMaxAmount({ entry, isNative: false }).text).toBe('10');
    expect(planPerpOneClickMaxAmount({ entry, isNative: true, liveGas: { gasReserve: 0.5 } })).toEqual({ text: '9.5', gasReserve: 0.5 });
    expect(planPerpOneClickMaxAmount({ entry, isNative: true, defaultBuffers: { near: 0.25 } })).toEqual({ text: '9.75', gasReserve: 0.25 });
  });

  it('零余额返回空串（绝不填 0 冒充可用）', () => {
    expect(planPerpOneClickMaxAmount({ entry: { ...entry, balance: 0 }, isNative: true })).toEqual({ text: '', gasReserve: 0 });
    expect(planPerpOneClickMaxAmount({ entry: null })).toEqual({ text: '', gasReserve: 0 });
  });
});

describe('perps quote state patches (Domain)', () => {
  it('clears the quote and the in-flight flag when the sheet reopens', () => {
    expect(buildPerpFundingQuoteResetPatch()).toEqual({ fundingQuote: null, fundingQuoteError: '', fundingQuoting: false });
  });

  it('only overwrites the quote on success and clears it on failure', () => {
    expect(buildPerpQuoteResultPatch({ status: 'quoted', quote: { amountOutFormatted: '9.9' } }))
      .toEqual({ fundingQuote: { amountOutFormatted: '9.9' }, fundingQuoteError: '', fundingQuoting: false });
    expect(buildPerpQuoteResultPatch({ status: 'failed', error: 'Route unavailable' }))
      .toEqual({ fundingQuote: null, fundingQuoteError: 'Route unavailable', fundingQuoting: false });
    // skipped 只结束 quoting，不动上一次的报价，也不伪造错误
    expect(buildPerpQuoteResultPatch({ status: 'skipped' })).toEqual({ fundingQuoting: false });
    expect(buildPerpQuoteResultPatch(null)).toEqual({ fundingQuoting: false });
  });

  it('gates the quote request locally: no asset / empty amount / amount above balance', () => {
    const entries = [{ key: 'near-usdc', balance: '5' }, { key: 'arb-usdc', balance: 0 }];
    expect(resolvePerpOneClickQuoteRequest({ entries: [], amount: '1' }))
      .toMatchObject({ status: 'skip', entry: null, reason: 'no-entry' });
    expect(resolvePerpOneClickQuoteRequest({ entries, amount: '' }))
      .toMatchObject({ status: 'skip', entry: { key: 'near-usdc' }, reason: 'empty-amount' });
    expect(resolvePerpOneClickQuoteRequest({ entries, amount: '0' }))
      .toMatchObject({ status: 'skip', reason: 'empty-amount' });
    // 超过余额：不发询价
    expect(resolvePerpOneClickQuoteRequest({ entries, amount: '6' }))
      .toMatchObject({ status: 'skip', amount: 6, reason: 'amount-exceeds' });
    // 余额缺失（NaN）与超余额同处理，避免无余额校验就发请求
    expect(resolvePerpOneClickQuoteRequest({ entries: [{ key: 'x' }], amount: '1' }))
      .toMatchObject({ status: 'skip', reason: 'amount-exceeds' });
    // 用户选中的资产优先，否则第一项
    expect(resolvePerpOneClickQuoteRequest({ entries: [{ key: 'near-usdc', balance: 5 }, { key: 'arb-usdc', balance: 5 }], selKey: 'arb-usdc', amount: '2' }))
      .toMatchObject({ status: 'ready', entry: { key: 'arb-usdc' }, amount: 2, reason: '' });
    expect(resolvePerpOneClickQuoteRequest({ entries, amount: '5' }))
      .toMatchObject({ status: 'ready', amount: 5 });
  });

  it('caches live gas per wallet:chain:kind and refuses to cache nothing', () => {
    const liveGas = { gasReserve: 0.002, liveBalanceBaseUnits: '123' };
    expect(buildPerpOneClickGasCache({ walletKey: 'w1', chain: 'ARB', liveGas, now: () => 1700000000000 }))
      .toEqual({ key: 'w1:arb:transfer', ts: 1700000000000, data: liveGas });
    expect(buildPerpOneClickGasCache({ walletKey: '', chain: 'near', liveGas })).toMatchObject({ key: 'default:near:transfer' });
    expect(buildPerpOneClickGasCache({ walletKey: 'w1', chain: 'near', liveGas: null })).toBeNull();
  });
});
