import { describe, expect, it } from 'vitest';
import {
  findPerpPosition,
  planPerpPositionExit,
  summarizePerpBatchAction,
  resolvePerpLeverageUpdate,
  resolvePerpPositionLeveragePrefs
} from '../../src/domain/perps/positions.mjs';
import { resolvePerpTpSlRefPx, validatePerpPositionTpSl, validatePerpTpSlPrices } from '../../src/domain/perps/tpsl.mjs';
import {
  resolvePerpFundingOpenTarget,
  resolvePerpFundingSheetView,
  classifyPerpDepositStatus,
  parsePerpAmountInput,
  floorPerpMaxAmount
} from '../../src/domain/perps/funding.mjs';

describe('perps position exit / batch plan (163 trade slice)', () => {
  const positions = [
    { coin: 'BTC', szi: '-0.5', isLong: false, unrealizedPnl: '12.5', leverageValue: 20, leverageType: 'cross' },
    { coin: 'ETH', szi: '2', isLong: true, unrealizedPnl: -8, leverageValue: 10, leverageType: 'isolated' }
  ];

  it('finds a position by exact coin and never invents one', () => {
    expect(findPerpPosition(positions, 'BTC').szi).toBe('-0.5');
    expect(findPerpPosition(positions, 'ETH').isLong).toBe(true);
    expect(findPerpPosition(positions, 'SOL')).toBeNull();
    expect(findPerpPosition(positions, '')).toBeNull();
    expect(findPerpPosition(null, 'BTC')).toBeNull();
    expect(findPerpPosition([null, { coin: null }], 'BTC')).toBeNull();
  });

  it('abs() the exchange szi for close previews and keeps direction/pnl', () => {
    const short = planPerpPositionExit({ position: positions[0] });
    expect(short.size).toBeCloseTo(0.5, 12);          // szi=-0.5 平仓数量必须是正数
    expect(short.isLong).toBe(false);
    expect(short.direction).toBe('close_short');
    expect(short.nextIsLong).toBe(false);
    expect(short.pnl).toBeCloseTo(12.5, 12);
    expect(short.coin).toBe('BTC');

    const long = planPerpPositionExit({ position: positions[1] });
    expect(long.size).toBe(2);
    expect(long.direction).toBe('close_long');
    expect(long.pnl).toBeCloseTo(-8, 12);
  });

  it('flips the direction for reverse orders and reports -- (null) instead of 0 for junk', () => {
    const flipped = planPerpPositionExit({ position: positions[0], reverse: true });
    expect(flipped.direction).toBe('short_to_long');
    expect(flipped.nextIsLong).toBe(true);
    expect(flipped.isLong).toBe(false);

    const junk = planPerpPositionExit({ position: { coin: 'BTC', szi: 'abc', isLong: true, unrealizedPnl: 'n/a' } });
    expect(junk.size).toBeNull();   // UI 显示 --，不写 0 伪造成交量
    expect(junk.pnl).toBeNull();
    expect(planPerpPositionExit({ position: null })).toBeNull();
  });

  it('summarizes batch actions by tab with the real target count', () => {
    expect(summarizePerpBatchAction({ tab: 'orders', openOrders: [{ oid: 1 }, { oid: 2 }], positions }))
      .toEqual({ kind: 'orders', count: 2, empty: false });
    expect(summarizePerpBatchAction({ tab: 'positions', openOrders: [{ oid: 1 }], positions }))
      .toEqual({ kind: 'positions', count: 2, empty: false });
    expect(summarizePerpBatchAction({ tab: 'orders', openOrders: [] })).toEqual({ kind: 'orders', count: 0, empty: true });
    expect(summarizePerpBatchAction({ tab: 'weird', positions: null })).toEqual({ kind: 'positions', count: 0, empty: true });
  });

  it('only sends a leverage update when it differs from the open position', () => {
    const same = resolvePerpLeverageUpdate({ positions, coin: 'BTC', leverage: 20, marginMode: 'cross' });
    expect(same.leverage).toBeNull();          // 杠杆/模式未变 → 不下发杠杆更新
    expect(same.currentLeverage).toBe(20);
    expect(same.isCross).toBe(true);
    expect(same.openPosition.coin).toBe('BTC');

    const changed = resolvePerpLeverageUpdate({ positions, coin: 'BTC', leverage: 15, marginMode: 'cross' });
    expect(changed.leverage).toBe(15);
    const modeChanged = resolvePerpLeverageUpdate({ positions, coin: 'BTC', leverage: 20, marginMode: 'isolated' });
    expect(modeChanged.leverage).toBe(20);
    expect(modeChanged.isCross).toBe(false);

    const noPos = resolvePerpLeverageUpdate({ positions: [], coin: 'SOL', leverage: 5, marginMode: 'cross' });
    expect(noPos.openPosition).toBeNull();
    expect(noPos.currentLeverage).toBeNull();
    expect(noPos.leverage).toBe(5);
    expect(resolvePerpLeverageUpdate({ positions: [], coin: 'SOL', leverage: 'x' }).leverage).toBeNull();
  });

  it('reuses an existing position leverage/mode when switching coins', () => {
    expect(resolvePerpPositionLeveragePrefs(positions[0])).toEqual({ marginMode: 'cross', leverage: 20 });
    expect(resolvePerpPositionLeveragePrefs(positions[1])).toEqual({ marginMode: 'isolated', leverage: 10 });
    expect(resolvePerpPositionLeveragePrefs({ leverageType: 'weird', leverageValue: 0 })).toEqual({ marginMode: null, leverage: null });
    expect(resolvePerpPositionLeveragePrefs(null)).toBeNull();
  });
});

describe('perps TP/SL reference price and position-card validation (163 trade slice)', () => {
  it('uses the limit price for limit-like orders and falls back to mark price', () => {
    expect(resolvePerpTpSlRefPx({ isLimitLike: true, limitPrice: '59000', markPx: 60000 })).toBe(59000);
    expect(resolvePerpTpSlRefPx({ isLimitLike: true, limitPrice: '', markPx: 60000 })).toBe(60000);
    expect(resolvePerpTpSlRefPx({ isLimitLike: true, limitPrice: '0', markPx: '60000' })).toBe(60000);
    expect(resolvePerpTpSlRefPx({ isLimitLike: false, limitPrice: '59000', markPx: 60000 })).toBe(60000);
    expect(resolvePerpTpSlRefPx({ isLimitLike: true, limitPrice: '', markPx: '' })).toBe(0);
    expect(resolvePerpTpSlRefPx()).toBe(0);
  });

  it('lets a clear-only submission through with null prices, and validates otherwise', () => {
    expect(validatePerpPositionTpSl({ clearOnly: true, tp: '-1', sl: 'x', refPx: 60000, isLong: true }))
      .toEqual({ ok: true, code: 'cleared', params: {}, tpPrice: null, slPrice: null });

    const bad = validatePerpPositionTpSl({ tp: '59000', sl: '', refPx: 60000, isLong: true });
    expect(bad).toMatchObject({ ok: false, code: 'tp_direction', tpPrice: 59000, slPrice: null });
    const ok = validatePerpPositionTpSl({ tp: '62000', sl: '58000', refPx: 60000, isLong: true });
    expect(ok).toMatchObject({ ok: true, code: 'ready', tpPrice: 62000, slPrice: 58000 });
    // 与底层校验同源（不是第二套实现）
    expect(ok).toEqual(validatePerpTpSlPrices({ tp: '62000', sl: '58000', refPx: 60000, isLong: true }));
  });
});

describe('perps funding sheet model (164 funding slice)', () => {
  it('normalizes the open target into mode + tab', () => {
    expect(resolvePerpFundingOpenTarget('withdraw')).toEqual({ mode: 'withdraw', tab: null });
    expect(resolvePerpFundingOpenTarget('transfer')).toEqual({ mode: 'withdraw', tab: null });
    expect(resolvePerpFundingOpenTarget('arbitrum')).toEqual({ mode: 'deposit', tab: 'arbitrum' });
    expect(resolvePerpFundingOpenTarget('oneclick')).toEqual({ mode: 'deposit', tab: 'oneclick' });
    expect(resolvePerpFundingOpenTarget(undefined)).toEqual({ mode: 'deposit', tab: 'oneclick' });
    expect(resolvePerpFundingOpenTarget('junk')).toEqual({ mode: 'deposit', tab: 'oneclick' });
  });

  it('derives every hidden flag for the funding sheet', () => {
    const depositEmpty = resolvePerpFundingSheetView({ mode: 'deposit', tab: 'oneclick', entriesCount: 0, spotUsd: 0 });
    expect(depositEmpty).toMatchObject({ mode: 'deposit', tab: 'oneclick' });
    expect(depositEmpty.hidden).toEqual({
      modeDeposit: false,
      modeWithdraw: true,
      oneclickPanel: false,
      arbitrumPanel: true,
      oneclickEmpty: false,
      oneclickForm: true,
      spotBanner: true
    });

    const withdrawArb = resolvePerpFundingSheetView({ mode: 'withdraw', tab: 'arbitrum', entriesCount: 3, spotUsd: 0.01 });
    expect(withdrawArb.hidden).toEqual({
      modeDeposit: true,
      modeWithdraw: false,
      oneclickPanel: true,
      arbitrumPanel: false,
      oneclickEmpty: true,
      oneclickForm: false,
      spotBanner: false      // 恰好 0.01 时不隐藏横幅（阈值是严格小于）
    });
    // 非法 mode/tab 回落默认，绝不出现两个面板同时显示
    expect(resolvePerpFundingSheetView({ mode: 'x', tab: 'y' })).toMatchObject({ mode: 'deposit', tab: 'oneclick' });
  });

  it('classifies 1Click deposit statuses into terminal vs still-polling', () => {
    expect(classifyPerpDepositStatus('SUCCESS')).toEqual({ kind: 'success', terminal: true, refreshBalances: true, notify: true });
    expect(classifyPerpDepositStatus('failed')).toMatchObject({ kind: 'failure', terminal: true, refreshBalances: false, notify: true });
    expect(classifyPerpDepositStatus('REFUNDED').kind).toBe('failure');
    expect(classifyPerpDepositStatus('INCOMPLETE_DEPOSIT').kind).toBe('failure');
    const processing = classifyPerpDepositStatus('PROCESSING');
    expect(processing).toEqual({ kind: 'processing', terminal: false, refreshBalances: false, notify: true });
    expect(classifyPerpDepositStatus('KNOWN_DEPOSIT_TX').kind).toBe('processing');
    expect(classifyPerpDepositStatus('PENDING_DEPOSIT')).toEqual({ kind: 'pending', terminal: false, refreshBalances: false, notify: false });
    expect(classifyPerpDepositStatus('')).toEqual({ kind: 'unknown', terminal: false, refreshBalances: false, notify: false });
    expect(classifyPerpDepositStatus(null).kind).toBe('unknown');
  });

  it('parses amount input keeping the exact decimal string', () => {
    expect(parsePerpAmountInput(' 12.345 ')).toEqual({ text: '12.345', amount: 12.345, exact: '12.345' });
    expect(parsePerpAmountInput('10')).toEqual({ text: '10', amount: 10, exact: '10' });
    const leadingDot = parsePerpAmountInput('.5');
    expect(leadingDot.amount).toBe(0.5);
    expect(leadingDot.exact).toBe(0.5);          // 非十进制字面量 → 回落数值
    expect(parsePerpAmountInput('')).toEqual({ text: '', amount: 0, exact: 0 });
    expect(Number.isNaN(parsePerpAmountInput('abc').amount)).toBe(true);
    expect(parsePerpAmountInput('1,5').exact).toBe(NaN);
  });

  it('floors the Max button amount to 2 decimals and never fills 0', () => {
    expect(floorPerpMaxAmount(123.456)).toEqual({ value: 123.45, text: '123.45' });
    expect(floorPerpMaxAmount('50.129')).toEqual({ value: 50.12, text: '50.12' });
    expect(floorPerpMaxAmount(2)).toEqual({ value: 2, text: '2.00' });
    expect(floorPerpMaxAmount(0)).toEqual({ value: 0, text: '' });
    expect(floorPerpMaxAmount(-5)).toEqual({ value: 0, text: '' });
    expect(floorPerpMaxAmount('x')).toEqual({ value: 0, text: '' });
    expect(floorPerpMaxAmount(9.99, 0)).toEqual({ value: 9, text: '9' });
  });
});
