import { describe, expect, it } from 'vitest';
import {
  ARC_GAS_RESERVE_HUMAN,
  computeBridgeAmountAfterReserve,
  computeSolBridgeAmount,
  computeStageDelta,
  describeStageBalanceError,
  describeStageUnconfirmedError,
  planArcUsdcBridgeAmount,
  scaleArcUsdc6ToWei18,
  shiftArcNativeToUsdc6
} from '../../src/domain/swap/stage-amount.mjs';

const zhT = (zh) => zh;
const enT = (zh, en) => en;

describe('computeStageDelta', () => {
  it('uses the measured increase and clamps it to the expected amount', () => {
    expect(computeStageDelta({ preRaw: '100', postRaw: '150', expectedRaw: '60' }))
      .toEqual({ ok: true, code: null, hasPre: true, deltaRaw: '50', sendRaw: '50' });
    expect(computeStageDelta({ preRaw: '0', postRaw: '100', expectedRaw: '60' }))
      .toEqual({ ok: true, code: null, hasPre: true, deltaRaw: '60', sendRaw: '60' });
    expect(computeStageDelta({ preRaw: '100', postRaw: '101', expectedRaw: '0' }))
      .toEqual({ ok: true, code: null, hasPre: true, deltaRaw: '1', sendRaw: '1' });
  });

  it('trusts the expected amount when no pre-snapshot exists', () => {
    expect(computeStageDelta({ preRaw: null, postRaw: '100', expectedRaw: '70' }))
      .toEqual({ ok: true, code: null, hasPre: false, deltaRaw: '70', sendRaw: '70' });
  });

  it('fails closed when the balance did not grow (unchanged or decreased)', () => {
    expect(computeStageDelta({ preRaw: '100', postRaw: '100', expectedRaw: '50' }))
      .toEqual({ ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', hasPre: true, deltaRaw: '0', sendRaw: '0' });
    expect(computeStageDelta({ preRaw: '100', postRaw: '90', expectedRaw: '50' }).ok).toBe(false);
    expect(computeStageDelta({ preRaw: '100', postRaw: null, expectedRaw: '50' }).ok).toBe(false);
  });

  it('does BigInt math beyond Number precision', () => {
    const big = '123456789012345678901234567890';
    const result = computeStageDelta({ preRaw: '0', postRaw: big, expectedRaw: big });
    expect(result.sendRaw).toBe(big);
    expect(computeStageDelta({ preRaw: '1', postRaw: '100000000000000000001', expectedRaw: '0' }).deltaRaw)
      .toBe('100000000000000000000');
  });
});

describe('computeSolBridgeAmount', () => {
  it('takes the smaller of the measured delta and balance-minus-reserve', () => {
    expect(computeSolBridgeAmount({
      preLamports: '1000', postLamports: '2000', expectedLamports: '900', reserveLamports: '500'
    })).toMatchObject({ ok: true, sendLamports: '900', deltaLamports: '900', maxSendable: '1500' });

    expect(computeSolBridgeAmount({
      preLamports: '1000', postLamports: '1400', expectedLamports: '1200', reserveLamports: '500'
    })).toMatchObject({ ok: true, sendLamports: '400', deltaLamports: '400', maxSendable: '900' });

    expect(computeSolBridgeAmount({
      preLamports: '1000', postLamports: '2000', expectedLamports: '1500', reserveLamports: '1200'
    })).toMatchObject({ ok: true, sendLamports: '800', deltaLamports: '1000', maxSendable: '800' });
  });

  it('reports unchanged balance and insufficient-for-bridge separately', () => {
    expect(computeSolBridgeAmount({ preLamports: '1000', postLamports: '1000', expectedLamports: '10' }))
      .toMatchObject({ ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', sendLamports: '0' });
    expect(computeSolBridgeAmount({ preLamports: '1000', postLamports: '1400', expectedLamports: '300', reserveLamports: '1400' }))
      .toMatchObject({ ok: false, code: 'SWAP_STAGE_INSUFFICIENT_FOR_BRIDGE', sendLamports: '0', maxSendable: '0' });
  });
});

describe('computeBridgeAmountAfterReserve', () => {
  it('subtracts the destination gas reserve and fails closed when nothing is left', () => {
    expect(computeBridgeAmountAfterReserve({ stageAmtRaw: '1000', reserveRaw: '80' }))
      .toEqual({ ok: true, bridgeAmtRaw: '920', stageAmtRaw: '1000' });
    expect(computeBridgeAmountAfterReserve({ stageAmtRaw: '50', reserveRaw: '80' }))
      .toEqual({ ok: false, bridgeAmtRaw: '0', stageAmtRaw: '50' });
  });
});

describe('Arc 18/6 decimals', () => {
  it('shifts native 18-decimals to USDC 6-decimals with integer division', () => {
    expect(ARC_GAS_RESERVE_HUMAN).toBe('0.02');
    expect(shiftArcNativeToUsdc6('1500000000000000000')).toBe('1500000');
    expect(shiftArcNativeToUsdc6('1999999999999')).toBe('1');
    expect(shiftArcNativeToUsdc6('0')).toBe('0');
    expect(scaleArcUsdc6ToWei18('1500000')).toBe(1500000000000000000n);
  });
});

describe('planArcUsdcBridgeAmount', () => {
  it('uses the raw amount directly when no Arc stage-1 swap happened', () => {
    expect(planArcUsdcBridgeAmount({ amountRaw: '1500000000000000000', decimals: 18, isArcSwapStage1: false }))
      .toMatchObject({ ok: true, arcUsdcRaw: '1500000' });
    expect(planArcUsdcBridgeAmount({ amountRaw: '2500000', decimals: 6, isArcSwapStage1: false }))
      .toMatchObject({ ok: true, arcUsdcRaw: '2500000' });
  });

  it('clamps the measured delta to expected and to balance-minus-reserve', () => {
    // 50 USDC 增量（18 位表示 5e19），预期 60 USDC，Gas 预留 0.02（2e16）。
    expect(planArcUsdcBridgeAmount({
      isArcSwapStage1: true, preArcWei: '50000000000000000000', postArcWei: '100000000000000000000',
      expectedOutUsdc6: '60000000', reserveWei: '20000000000000000'
    })).toMatchObject({ ok: true, bridgeUsdc6: '50000000', arcUsdcRaw: '50000000', bridgeWei: '50000000000000000000' });

    // 增量 100 USDC 但预期只有 60 USDC → 截断到 60。
    expect(planArcUsdcBridgeAmount({
      isArcSwapStage1: true, preArcWei: '0', postArcWei: '100000000000000000000',
      expectedOutUsdc6: '60000000', reserveWei: '20000000000000000'
    })).toMatchObject({ ok: true, bridgeUsdc6: '60000000' });
  });

  it('fails closed on unchanged balance or when gas reserve eats the whole balance', () => {
    expect(planArcUsdcBridgeAmount({
      isArcSwapStage1: true, preArcWei: '100000000000000000000', postArcWei: '100000000000000000000',
      expectedOutUsdc6: '60000000', reserveWei: '20000000000000000'
    })).toMatchObject({ ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', bridgeUsdc6: '0' });

    expect(planArcUsdcBridgeAmount({
      isArcSwapStage1: true, preArcWei: '0', postArcWei: '10000000000000',
      expectedOutUsdc6: '60000000', reserveWei: '20000000000000000'
    })).toMatchObject({ ok: false, code: 'SWAP_STAGE_INSUFFICIENT_FOR_BRIDGE', maxSpendableWei: '0' });
  });
});

describe('stage error copy', () => {
  it('keeps the legacy zh/en text (with and without a subject)', () => {
    expect(describeStageBalanceError({ subject: 'SOL', txHash: 'abc123' }, zhT))
      .toBe('第一阶段兑换后 SOL 余额未增加，已暂停第二阶段以保护既有余额 (Tx: abc123)');
    expect(describeStageBalanceError({ subject: 'USDC' }, zhT))
      .toBe('第一阶段兑换后 USDC 余额未增加，已暂停第二阶段以保护既有余额');
    expect(describeStageBalanceError({}, zhT))
      .toBe('第一阶段兑换后余额未增加，已暂停第二阶段以保护既有余额');
    expect(describeStageBalanceError({ subject: 'Arc USDC', txHash: '0xdead' }, enT))
      .toBe('Arc USDC balance did not increase after Stage 1 swap; Stage 2 paused to protect existing balance (Tx: 0xdead)');
    expect(describeStageUnconfirmedError({ txHash: 'sig1' }, zhT))
      .toBe('第一阶段交易尚未确认，已暂停第二阶段以保护既有余额 (Tx: sig1)');
  });
});
