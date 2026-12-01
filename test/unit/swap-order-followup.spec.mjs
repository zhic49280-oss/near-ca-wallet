import { describe, expect, it } from 'vitest';
import {
  SWAP_FOLLOWUP_SPEND_CODES,
  SWAP_FOLLOWUP_STEP_ORDER,
  describeFollowUpStageUnchanged,
  pickFollowUpLiveGasReserve,
  planFollowUpNativeSpend,
  planSwapFollowUpSteps,
  resolveFollowUpGasReserveMode,
  resolveFollowUpSpendAmount,
  resolveFollowUpTokenBalance
} from '../../src/domain/swap/order-followup.mjs';

const zhT = (zh) => zh;
const enT = (zh, en) => en;

describe('planSwapFollowUpSteps', () => {
  it('returns the highest-priority pending step in legacy if-chain order', () => {
    expect(SWAP_FOLLOWUP_STEP_ORDER.slice(0, 3)).toEqual(['followUpConfidentialSwap', 'followUpRefSwap', 'followUpDclSwap']);
    const both = planSwapFollowUpSteps({ followUpSolDexSwap: {}, followUpBridgeOut: {} });
    expect(both.hasFollowUp).toBe(true);
    // bridgeOut 在 if-chain 中先于 solDexSwap
    expect(both.primary).toBe('followUpBridgeOut');
    expect(both.steps).toEqual(['followUpBridgeOut', 'followUpSolDexSwap']);

    expect(planSwapFollowUpSteps({ followUpBaseOneClick: {} }).primary).toBe('followUpBaseOneClick');
    expect(planSwapFollowUpSteps({})).toEqual({ hasFollowUp: false, steps: [], primary: null });
    expect(planSwapFollowUpSteps(null).hasFollowUp).toBe(false);
    expect(planSwapFollowUpSteps({ followUpExecuted: true, followUpBridgeOut: {} }).hasFollowUp).toBe(false);
  });
});

describe('resolveFollowUpSpendAmount', () => {
  it('takes the arrival delta and reports hasPre metadata', () => {
    const first = resolveFollowUpSpendAmount({ availableRaw: '1000', preRaw: null, expectedRaw: '0' });
    expect(first).toEqual({
      ok: true,
      code: SWAP_FOLLOWUP_SPEND_CODES.OK,
      hasPre: false,
      deltaRaw: '1000',
      maxSpendableRaw: '1000',
      expectedRaw: '0',
      amountRaw: '1000'
    });
    const delta = resolveFollowUpSpendAmount({ availableRaw: '1500', preRaw: '1000', expectedRaw: '0' });
    expect(delta.hasPre).toBe(true);
    expect(delta.deltaRaw).toBe('500');
    expect(delta.amountRaw).toBe('500');
  });

  it('fails closed when the stage-1 balance never increased', () => {
    const same = resolveFollowUpSpendAmount({ availableRaw: '1000', preRaw: '1000', expectedRaw: '900' });
    expect(same.ok).toBe(false);
    expect(same.code).toBe(SWAP_FOLLOWUP_SPEND_CODES.NOT_ARRIVED);
    expect(same.amountRaw).toBe('0');
    const lower = resolveFollowUpSpendAmount({ availableRaw: '800', preRaw: '1000', expectedRaw: '900' });
    expect(lower.code).toBe(SWAP_FOLLOWUP_SPEND_CODES.NOT_ARRIVED);
  });

  it('refuses to guess an amount when both delta and expectation are missing', () => {
    const unknown = resolveFollowUpSpendAmount({ availableRaw: '0', preRaw: '', expectedRaw: '0' });
    expect(unknown.hasPre).toBe(false);
    expect(unknown.code).toBe(SWAP_FOLLOWUP_SPEND_CODES.AMOUNT_UNKNOWN);
    expect(unknown.amountRaw).toBe('0');
  });

  it('caps by expected amount and by available-after-reserve', () => {
    const cappedByExpected = resolveFollowUpSpendAmount({ availableRaw: '1500', preRaw: '1000', expectedRaw: '300' });
    expect(cappedByExpected.amountRaw).toBe('300');
    expect(cappedByExpected.deltaRaw).toBe('500');

    const cappedByReserve = resolveFollowUpSpendAmount({ availableRaw: '1000', preRaw: '0', expectedRaw: '2000', reserveRaw: '400' });
    expect(cappedByReserve.maxSpendableRaw).toBe('600');
    expect(cappedByReserve.amountRaw).toBe('600');
    expect(cappedByReserve.ok).toBe(true);
  });

  it('reports insufficiency when the reserve eats the whole balance', () => {
    const drained = resolveFollowUpSpendAmount({ availableRaw: '100', preRaw: null, expectedRaw: '50', reserveRaw: '200' });
    expect(drained.maxSpendableRaw).toBe('0');
    expect(drained.amountRaw).toBe('0');
    expect(drained.code).toBe(SWAP_FOLLOWUP_SPEND_CODES.INSUFFICIENT);
  });

  it('parses invalid raw values as 0 instead of throwing', () => {
    const bad = resolveFollowUpSpendAmount({ availableRaw: 'oops', preRaw: null, expectedRaw: '' });
    expect(bad.deltaRaw).toBe('0');
    expect(bad.code).toBe(SWAP_FOLLOWUP_SPEND_CODES.AMOUNT_UNKNOWN);
    const badPre = resolveFollowUpSpendAmount({ availableRaw: 'oops', preRaw: 'nope', expectedRaw: '900' });
    expect(badPre.code).toBe(SWAP_FOLLOWUP_SPEND_CODES.NOT_ARRIVED);
  });
});

describe('resolveFollowUpGasReserveMode', () => {
  it('honours explicit mode over the reserve threshold', () => {
    expect(resolveFollowUpGasReserveMode({ mode: 'extra', reserveHuman: 0.001, extraThreshold: 0.008 })).toMatchObject({
      isExtraMode: true, hasExplicit: true, reserveHuman: 0.001
    });
    expect(resolveFollowUpGasReserveMode({ mode: 'auto', reserveHuman: 1, extraThreshold: 0.008 })).toMatchObject({
      isExtraMode: false, hasExplicit: true, reserveHuman: 1
    });
  });

  it('infers extra mode from reserve >= chain threshold and falls back to defaults', () => {
    expect(resolveFollowUpGasReserveMode({ reserveHuman: 0.008, extraThreshold: 0.008 }).isExtraMode).toBe(true);
    expect(resolveFollowUpGasReserveMode({ reserveHuman: 0.0079, extraThreshold: 0.008 }).isExtraMode).toBe(false);
    expect(resolveFollowUpGasReserveMode({ reserveHuman: 0.002, extraThreshold: 0.002 }).isExtraMode).toBe(true);
    expect(resolveFollowUpGasReserveMode({ reserveHuman: null, defaultReserve: 0.0035, extraThreshold: 0.008 })).toMatchObject({
      isExtraMode: false, reserveHuman: 0.0035
    });
    expect(resolveFollowUpGasReserveMode({ reserveHuman: 'abc', defaultReserve: 0.0005 }).reserveHuman).toBe(0.0005);
  });
});

describe('pickFollowUpLiveGasReserve', () => {
  it('prefers exactFeeBaseUnits, then human gasReserve, then fallback', () => {
    expect(pickFollowUpLiveGasReserve({
      fallbackRaw: '555', decimals: 9, liveDest: { exactFeeBaseUnits: '9000', gasReserve: 0.02 }, toBaseUnits: (v, d) => String(Number(v) * 10 ** d)
    })).toEqual({ reserveRaw: '9000', source: 'exact' });

    expect(pickFollowUpLiveGasReserve({
      fallbackRaw: '555', decimals: 9, liveDest: { exactFeeBaseUnits: '0', gasReserve: '0.02' }, toBaseUnits: (v, d) => String(Math.round(Number(v) * 10 ** d))
    })).toEqual({ reserveRaw: '20000000', source: 'estimate' });

    expect(pickFollowUpLiveGasReserve({ fallbackRaw: '555', liveDest: null })).toEqual({ reserveRaw: '555', source: 'fallback' });
    expect(pickFollowUpLiveGasReserve({ fallbackRaw: '555', liveDest: { exactFeeBaseUnits: 'abc', gasReserve: 0 } })).toEqual({
      reserveRaw: '555', source: 'fallback'
    });
    expect(pickFollowUpLiveGasReserve({ fallbackRaw: '', liveDest: null })).toEqual({ reserveRaw: '0', source: 'fallback' });
  });
});

describe('planFollowUpNativeSpend', () => {
  it('converts the human reserve with the injected base-unit converter', () => {
    const plan = planFollowUpNativeSpend({
      availableRaw: '1000000000', preRaw: '0', expectedRaw: '400000000',
      reserveHuman: 0.0035, decimals: 9, toBaseUnits: (v, d) => String(Math.round(Number(v) * 10 ** d))
    });
    expect(plan.reserveRaw).toBe('3500000');
    expect(plan.reserveSource).toBe('fallback');
    expect(plan.maxSpendableRaw).toBe('996500000');
    expect(plan.amountRaw).toBe('400000000');
    expect(plan.ok).toBe(true);
  });

  it('lets an explicit reserveRaw win and applies live gas override', () => {
    const explicit = planFollowUpNativeSpend({ availableRaw: '1000', reserveRaw: '250', expectedRaw: '0', preRaw: '0' });
    expect(explicit.reserveRaw).toBe('250');
    expect(explicit.maxSpendableRaw).toBe('750');
    expect(explicit.amountRaw).toBe('750');

    const withLive = planFollowUpNativeSpend({
      availableRaw: '1000000000', reserveRaw: '1', liveDest: { exactFeeBaseUnits: '7000000' }, expectedRaw: '0'
    });
    expect(withLive.reserveRaw).toBe('7000000');
    expect(withLive.reserveSource).toBe('exact');
    expect(withLive.maxSpendableRaw).toBe('993000000');
  });

  it('propagates the fail-closed code for the stage-1 delta guard', () => {
    const plan = planFollowUpNativeSpend({ availableRaw: '5', preRaw: '5', expectedRaw: '5', reserveRaw: '0' });
    expect(plan.code).toBe(SWAP_FOLLOWUP_SPEND_CODES.NOT_ARRIVED);
    expect(plan.hasPre).toBe(true);
  });
});

describe('describeFollowUpStageUnchanged', () => {
  it('keeps the bilingual wording and appends the optional tx hash', () => {
    expect(describeFollowUpStageUnchanged({}, zhT)).toBe('第一阶段兑换后余额未增加，已暂停第二阶段以保护既有余额');
    expect(describeFollowUpStageUnchanged({ txHash: '0xabc' }, zhT)).toBe('第一阶段兑换后余额未增加，已暂停第二阶段以保护既有余额 (Tx: 0xabc)');
    expect(describeFollowUpStageUnchanged({ txHash: '0xabc' }, enT)).toBe(
      'Balance did not increase after Stage 1 swap; Stage 2 paused to protect existing balance (Tx: 0xabc)'
    );
  });
});

describe('resolveFollowUpTokenBalance', () => {
  it('prefers the live balance, falls back to the wallet cache, else null', () => {
    expect(resolveFollowUpTokenBalance({
      liveMap: { 'usdc.near': { formatted: '12.5' } },
      tokenContract: 'usdc.near',
      walletBalances: { 'usdc.near': { formatted: '9' } }
    })).toBe(12.5);

    expect(resolveFollowUpTokenBalance({
      liveMap: {},
      tokenContract: 'usdc.near',
      walletBalances: { 'usdc.near': { formatted: '9' } }
    })).toBe(9);

    expect(resolveFollowUpTokenBalance({ liveMap: null, tokenContract: 'usdc.near', walletBalances: null })).toBeNull();
    expect(resolveFollowUpTokenBalance({ liveMap: { 'x': { formatted: '1' } }, tokenContract: '' })).toBeNull();
    // 0 是有效余额，不能当成“缺失”
    expect(resolveFollowUpTokenBalance({ liveMap: { 'usdc.near': { formatted: '0' } }, tokenContract: 'usdc.near' })).toBe(0);
  });
});
