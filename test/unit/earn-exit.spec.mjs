import { describe, expect, it } from 'vitest';
import {
  JUPITER_DAO_LOCKER_ADDRESS,
  assertNearLstGas,
  normalizeRheaReleaseTimestampMs,
  planJupiterDaoExit,
  planLiquidStakeExit,
  planNearLstAction,
  planNearLstQuote,
  planRheaClaim,
  resolveRheaClaimableIds
} from '../../src/domain/earn/exit.mjs';

describe('earn exit · NEAR LST actions', () => {
  it('maps unstake to 24-decimal base units on the LST contract', () => {
    const plan = planNearLstAction({ contractId: 'meta-pool.near', action: 'unstake', amount: 1.5 });
    expect(plan.methodName).toBe('unstake');
    expect(plan.argsJson).toBe('{"amount":"1500000000000000000000000"}');
    expect(plan.gas).toBe('80000000000000');
    expect(plan.depositYocto).toBe('0');
  });

  it('keeps withdraw_all / unstake_all argument-free', () => {
    const withdraw = planNearLstAction({ contractId: 'linear-protocol.near', action: 'withdraw_all' });
    expect(withdraw.argsJson).toBe('{}');
    const unstakeAll = planNearLstAction({ contractId: 'linear-protocol.near' });
    expect(unstakeAll.methodName).toBe('unstake_all');
    expect(unstakeAll.argsJson).toBe('{}');
  });

  it('applies the 2% min-out floor to Meta Pool liquid_unstake quotes', () => {
    const plan = planNearLstAction({
      contractId: 'meta-pool.near',
      action: 'liquid_unstake',
      amount: 2,
      estimateNearRaw: '1000000000000000000000000'
    });
    expect(JSON.parse(plan.argsJson)).toEqual({
      st_near_to_burn: '2000000000000000000000000',
      min_expected_near: '980000000000000000000000'
    });
    expect(plan.minExpectedNearRaw).toBe('980000000000000000000000');
  });

  it('falls back to a 1 yoctoNEAR min out when no quote is available', () => {
    const plan = planNearLstAction({
      contractId: 'meta-pool.near',
      action: 'liquid_unstake',
      amount: 2,
      estimateNearRaw: null
    });
    expect(plan.minExpectedNearRaw).toBe('1');
  });

  it('asks for a Meta Pool quote only when liquid_unstake is requested', () => {
    const quote = planNearLstQuote({ contractId: 'meta-pool.near', action: 'liquid_unstake', amount: 2 });
    expect(quote).toEqual({
      receiverId: 'meta-pool.near',
      methodName: 'get_near_amount_sell_st_near',
      argsObj: { st_near_amount: '2000000000000000000000000' },
      contractId: 'meta-pool.near',
      action: 'liquid_unstake'
    });
    expect(planNearLstQuote({ contractId: 'meta-pool.near', action: 'unstake', amount: 2 })).toBe(null);
    expect(planNearLstQuote({ contractId: 'xtoken.rhealab.near', action: 'unstake_all' })).toBe(null);
  });

  it('routes xRHEA claim_unstake by request id and unstake by 18-decimal amount', () => {
    const claim = planNearLstAction({ contractId: 'xtoken.rhealab.near', action: 'claim_unstake', requestId: 42 });
    expect(claim.methodName).toBe('claim_unstake');
    expect(claim.argsJson).toBe('{"request_id":"42"}');
    expect(claim.depositYocto).toBe('1');
    expect(claim.gas).toBe('100000000000000');

    const unstake = planNearLstAction({ contractId: 'xtoken.rhealab.near', action: 'unstake', amount: '0.5' });
    expect(unstake.argsJson).toBe('{"amount":"500000000000000000","client_echo":null}');

    expect(() => planNearLstAction({ contractId: 'xtoken.rhealab.near', action: 'claim_unstake' }))
      .toThrowError(/Missing xRHEA unstake request ID/);
  });

  it('rejects unknown contracts, unknown actions and liquid_unstake off Meta Pool', () => {
    expect(() => planNearLstAction({ contractId: 'evil.near', action: 'unstake_all' }))
      .toThrowError(/Unsupported NEAR LST contract/);
    expect(() => planNearLstAction({ contractId: 'meta-pool.near', action: 'drain' }))
      .toThrowError(/Unsupported action: drain/);
    expect(() => planNearLstAction({ contractId: 'lst.rhealab.near', action: 'liquid_unstake', amount: 1 }))
      .toThrowError(/Only Meta Pool supports liquid_unstake/);
  });

  it('gates LST unstake on 0.03 NEAR of gas', () => {
    expect(assertNearLstGas(0.5)).toBe(0.5);
    expect(() => assertNearLstGas(0.029)).toThrowError(/Insufficient NEAR/);
  });
});

describe('earn exit · liquid staking tokens', () => {
  const nearPool = { id: 'rhea_rnear', chain: 'near', decimals: 24, outSymbol: 'NEAR' };
  const solPool = { id: 'jito_sol', chain: 'sol', mintOut: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', decimals: 9 };
  const evmPool = { id: 'lido_steth', chain: 'eth', contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', decimals: 18 };

  it('selects Ref / Jupiter / EVM DEX per chain', () => {
    expect(planLiquidStakeExit({ pool: nearPool, amount: 3 })).toMatchObject({
      venue: 'near-ref',
      tokenIn: 'lst.rhealab.near',
      tokenOut: 'wrap.near',
      amountRaw: '3000000000000000000000000',
      decimals: 24
    });
    expect(planLiquidStakeExit({ pool: solPool, amount: 1 })).toMatchObject({
      venue: 'sol-jupiter',
      inputMint: solPool.mintOut,
      amountRaw: '1000000000',
      decimals: 9
    });
    expect(planLiquidStakeExit({ pool: evmPool, amount: 1, slippageBps: 50 })).toMatchObject({
      venue: 'evm-dex',
      chain: 'eth',
      srcToken: evmPool.contract,
      amountRaw: '1000000000000000000',
      slippageBps: 50
    });
  });

  it('rejects unsupported NEAR pools and non-positive amounts', () => {
    expect(() => planLiquidStakeExit({ pool: { id: 'unknown_near', chain: 'near' }, amount: 1 }))
      .toThrowError(/Instant swap exit unsupported/);
    expect(() => planLiquidStakeExit({ pool: nearPool, amount: 0 }))
      .toThrowError(/valid positive exit amount/);
    expect(() => planLiquidStakeExit({ pool: { id: 'x', chain: 'bsc' }, amount: 1 }))
      .toThrowError(/Exit not supported for this pool/);
  });
});

describe('earn exit · Jupiter DAO', () => {
  it('starts the cooldown while max lock is on', () => {
    expect(planJupiterDaoExit({ action: 'auto', amountRaw: '1000', isMaxLock: true, escrowEndsAtSec: 0, nowSec: 10 }))
      .toMatchObject({ step: 'cooldown_started', instruction: 'toggle_max_lock' });
  });

  it('withdraws once the escrow end time has passed', () => {
    expect(planJupiterDaoExit({ action: 'auto', amountRaw: '1000', isMaxLock: false, escrowEndsAtSec: 1_000, nowSec: 1_001 }))
      .toMatchObject({ step: 'withdrawn', instruction: 'withdraw' });
  });

  it('reports remaining days while the 30-day cooldown is still running', () => {
    let error = null;
    try {
      planJupiterDaoExit({ action: 'auto', amountRaw: '1000', isMaxLock: false, escrowEndsAtSec: 1_000 + 3 * 86_400, nowSec: 1_000 });
    } catch (err) {
      error = err;
    }
    expect(error && error.code).toBe('EARN_JUP_COOLDOWN');
    expect(error.details.remainDays).toBe(3);
  });

  it('rejects an empty escrow and a redundant max-lock toggle', () => {
    expect(() => planJupiterDaoExit({ action: 'auto', amountRaw: '0', isMaxLock: true }))
      .toThrowError(/No locked JUP/);
    expect(() => planJupiterDaoExit({ action: 'toggle_max_lock', amountRaw: '10', isMaxLock: false }))
      .toThrowError(/Max lock is already disabled/);
    expect(JUPITER_DAO_LOCKER_ADDRESS).toBe('CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN');
  });
});

describe('earn exit · Rhea oRHEA claim', () => {
  it('normalizes release timestamps in seconds, milliseconds and nanoseconds', () => {
    expect(normalizeRheaReleaseTimestampMs('1700000000')).toBe(1700000000000);
    expect(normalizeRheaReleaseTimestampMs('1700000000000')).toBe(1700000000000);
    expect(normalizeRheaReleaseTimestampMs('1700000000000000000')).toBe(1700000000000);
    expect(normalizeRheaReleaseTimestampMs('0')).toBe(0);
  });

  it('picks only matured, unclaimed conversions and skips withdrawn/filled ones', () => {
    const nowMs = 1_700_000_000_000;
    const account = {
      conversions: [
        { conversion_id: 'matured-lock', conversion_strategy: { Oneshot: { lock_period_days: 15 } }, conversion_detail: { start_time_ms: nowMs - 16 * 86_400_000, source_amount: '100', claimed_amount: '0' } },
        { conversion_id: 'still-locked', conversion_strategy: { Oneshot: { lock_period_days: 30 } }, conversion_detail: { start_time_ms: nowMs - 2 * 86_400_000, source_amount: '100', claimed_amount: '0' } },
        { conversion_id: 'withdrawn', status: 'withdrawn', conversion_detail: { start_time_ms: 0, source_amount: '100', claimed_amount: '0' } },
        { conversion_id: 'fully-claimed', conversion_detail: { start_time_ms: 0, source_amount: '100', claimed_amount: '100' } },
        { conversion_id: 'matured-seconds', conversion_detail: { release_timestamp: '1700000000', source_amount: '5', claimed_amount: '0' } },
        { conversion_id: 'pending-ns', conversion_detail: { release_timestamp: '1800000000000000000', source_amount: '5', claimed_amount: '0' } }
      ]
    };
    expect(resolveRheaClaimableIds({ account, nowMs })).toEqual(['matured-lock', 'matured-seconds']);
  });

  it('plans claim vs batch_claim with matching gas budgets', () => {
    const single = planRheaClaim({ accountId: 'bob.near', conversionIds: ['7'] });
    expect(single.methodName).toBe('claim');
    expect(single.argsJson).toBe('{"account_id":"bob.near","conversion_id":"7"}');
    expect(single.gas).toBe('100000000000000');

    const batch = planRheaClaim({ accountId: 'bob.near', conversionIds: ['7', '8'] });
    expect(batch.methodName).toBe('batch_claim');
    expect(batch.argsJson).toBe('{"account_id":"bob.near","conversion_ids":["7","8"]}');
    expect(batch.gas).toBe('150000000000000');
    expect(batch.claimedCount).toBe(2);

    expect(() => planRheaClaim({ accountId: 'bob.near', conversionIds: [] }))
      .toThrowError(/No matured oRHEA conversions/);
  });
});
