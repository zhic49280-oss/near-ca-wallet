// Domain · Earn 页纯逻辑（真实调用 + 已知答案）：快照合并、APY 口径、金额分区、Max 可花上限。
import { describe, expect, it } from 'vitest';
import {
  mergeStakingPoolSnapshot,
  resolveEarnPoolMinStake,
  computeEarnOutputAmount,
  resolvePoolUnitRate,
  resolvePoolApyPercent,
  formatPoolApyText,
  resolveLockTierPercent,
  formatLockTierLabel,
  getEarnPoolLockupKind
} from '../../src/domain/earn/pools.mjs';
import {
  resolveEarnMaxSpend,
  partitionStakingPositionAmounts,
  EARN_POSITION_MODE
} from '../../src/domain/earn/available.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;
const t = (zh) => zh;

describe('mergeStakingPoolSnapshot · 冷启动 SWR 只补缺值', () => {
  const pools = () => [
    { id: 'near_stake', apy: 9.12, rate: null, tvlText: null, tvlUsd: null, name: 'NEAR' },
    { id: 'sol_stake', apy: null, rate: 0.97, name: 'SOL' }
  ];

  it('fills only the fields the live pool is missing', () => {
    const snapshot = {
      updatedAt: NOW - 60_000,
      pools: { near_stake: { apy: 1.23, rate: 1.02, tvlText: '1.2M' }, sol_stake: { apy: 7.5 } }
    };
    const merged = mergeStakingPoolSnapshot({ pools: pools(), snapshot, now: () => NOW });
    expect(merged[0]).toMatchObject({ apy: 9.12, rate: 1.02, tvlText: '1.2M' });
    expect(merged[1]).toMatchObject({ apy: 7.5, rate: 0.97 });
  });

  it('ignores snapshots older than 24h and keeps missing fields missing', () => {
    const input = pools();
    const stale = { updatedAt: NOW - DAY - 1, pools: { near_stake: { apy: 1.23 } } };
    expect(mergeStakingPoolSnapshot({ pools: input, snapshot: stale, now: () => NOW })).toBe(input);
    expect(input[0].apy).toBe(9.12);
  });

  it('never mutates the live pool objects and tolerates junk snapshots', () => {
    const input = pools();
    const merged = mergeStakingPoolSnapshot({
      pools: input,
      snapshot: { pools: { near_stake: { tvlUsd: 12_345 }, ghost: { apy: 99 } } },
      now: () => NOW
    });
    expect(merged[0].tvlUsd).toBe(12_345);
    expect(input[0].tvlUsd).toBeNull();
    expect(merged).toHaveLength(2);
    expect(mergeStakingPoolSnapshot({ pools: input, snapshot: null })).toBe(input);
    expect(mergeStakingPoolSnapshot({ pools: null, snapshot: { pools: {} } })).toEqual([]);
  });
});

describe('APY / 汇率口径 · 缺值一律 -- 不回退默认值', () => {
  it('converts lock tier ratios to integer percent and orders min/max', () => {
    expect(resolveLockTierPercent({ rate: 0.05 })).toBe(5);
    expect(resolveLockTierPercent({ rate: 0.1234 })).toBe(12);
    expect(resolveLockTierPercent({ rate: null })).toBeNull();
    expect(resolveLockTierPercent(undefined)).toBeNull();
  });

  it('formats lock-convert ranges from valid tiers only', () => {
    expect(formatPoolApyText({ isLockConvert: true, lockTiers: [{ rate: 0.12 }, { rate: 0.05 }] }, t)).toBe('5%~12% 兑换');
    expect(formatPoolApyText({ isLockConvert: true, lockTiers: [{ rate: null }] }, t)).toBe('--');
    expect(formatPoolApyText({ isLockConvert: true, lockTiers: [] }, t)).toBe('--');
    expect(formatLockTierLabel({ days: 181, rate: null }, t)).toBe('--');
    expect(formatLockTierLabel({ days: 181, rate: 0.07 }, t)).toBe('6个月 (181天 · 7%)');
  });

  it('never shows 0% for a missing APY and keeps a real 0% as 0.00%', () => {
    expect(resolvePoolApyPercent({ apy: 9.123 })).toBe(9.123);
    expect(resolvePoolApyPercent({ apy: '9.1' })).toBeNull();
    expect(resolvePoolApyPercent({ apy: -1 })).toBeNull();
    expect(resolvePoolApyPercent({})).toBeNull();
    expect(formatPoolApyText({ apy: 9.123 }, t)).toBe('9.12%');
    expect(formatPoolApyText({ apy: 0 }, t)).toBe('0.00%');
    expect(formatPoolApyText({ apy: undefined }, t)).toBe('--');
  });

  it('treats a zero/NaN unit rate as missing data', () => {
    expect(resolvePoolUnitRate({ rate: 0 })).toBeNull();
    expect(resolvePoolUnitRate({ rate: undefined })).toBeNull();
    expect(resolvePoolUnitRate({ rate: 1.02 })).toBe(1.02);
    const lockPool = { isLockConvert: true, rate: 0.5, lockTiers: [{ days: 15, rate: 0.3 }, { days: 181, rate: 0.7 }] };
    expect(resolvePoolUnitRate(lockPool, 15)).toBe(0.3);
    expect(resolvePoolUnitRate(lockPool, 999)).toBe(0.7);
  });

  it('computes expected output only when both sides are real numbers', () => {
    expect(computeEarnOutputAmount({ amount: 10, rate: 0.97 })).toBeCloseTo(9.7, 12);
    expect(computeEarnOutputAmount({ amount: 10, rate: 0 })).toBeNull();
    expect(computeEarnOutputAmount({ amount: 'abc', rate: 1 })).toBeNull();
    expect(computeEarnOutputAmount({})).toBeNull();
  });
});

describe('Earn 金额分区与 Max 上限', () => {
  it('splits staked / unstaking / withdrawable with the cooldown gate', () => {
    const cooling = partitionStakingPositionAmounts({ stakedNear: 2, unstakedNear: 3, totalNear: 5, canWithdraw: false });
    expect(cooling).toMatchObject({ staked: 2, unstaking: 3, withdrawable: 0, total: 5, ready: false, hasPosition: true });
    expect(cooling.mode).toBe(EARN_POSITION_MODE.MIXED);

    const ready = partitionStakingPositionAmounts({ stakedNear: 0, unstakedNear: 3, totalNear: 3, canWithdraw: true });
    expect(ready).toMatchObject({ withdrawable: 3, unstaking: 0, ready: true });
    expect(ready.mode).toBe(EARN_POSITION_MODE.WITHDRAWABLE);

    expect(partitionStakingPositionAmounts({ stakedNear: 1.5, totalNear: 1.5 }).mode).toBe(EARN_POSITION_MODE.STAKED);
    expect(partitionStakingPositionAmounts({}).mode).toBe(EARN_POSITION_MODE.NONE);
    expect(partitionStakingPositionAmounts({}).hasPosition).toBe(false);
  });

  it('reserves the chain gas buffer and floors to 6 decimals (1.28456789 → 1.234567)', () => {
    const nearPool = { chain: 'near', isTokenStake: false };
    expect(resolveEarnMaxSpend({ pool: nearPool, available: 1.28456789 })).toEqual({
      ok: true,
      reserve: 0.05,
      maxAmount: 1.23456789,
      floored: 1.234567,
      value: '1.234567'
    });
    expect(resolveEarnMaxSpend({ pool: { chain: 'near', isBurrowSupply: true, isNativeWrapSupply: true }, available: 2 }).reserve).toBe(0.12);
    expect(resolveEarnMaxSpend({ pool: { chain: 'sol', isTokenStake: true, isNativeWrapSupply: true }, available: 1 }).reserve).toBe(0.002);
    expect(resolveEarnMaxSpend({ pool: { chain: 'eth', isTokenStake: true }, available: 1 }).reserve).toBe(0);
  });

  it('refuses to invent a Max amount when the balance is missing or zero', () => {
    expect(resolveEarnMaxSpend({ pool: { chain: 'near' }, available: null }).ok).toBe(false);
    expect(resolveEarnMaxSpend({ pool: { chain: 'near' }, available: 0 }).ok).toBe(false);
    expect(resolveEarnMaxSpend({ pool: null, available: 5 }).ok).toBe(false);
    expect(resolveEarnMaxSpend({ pool: { chain: 'near' }, available: 0.01 }).value).toBe('0');
  });

  it('keeps the legacy minimum stake thresholds', () => {
    expect(resolveEarnPoolMinStake({ chain: 'near', inSymbol: 'NEAR' })).toBe(1);
    expect(resolveEarnPoolMinStake({ chain: 'near', id: 'metapool_stnear' })).toBe(1);
    expect(resolveEarnPoolMinStake({ chain: 'near', inSymbol: 'NEAR', id: 'burrow_near_wnear', isBurrowSupply: true })).toBe(0.05);
    expect(resolveEarnPoolMinStake({ chain: 'sol', inSymbol: 'SOL' })).toBe(0);
    expect(resolveEarnPoolMinStake(null)).toBe(0);
  });

  it('maps lockup notices to codes and leaves other pools without a notice', () => {
    expect(getEarnPoolLockupKind({ id: 'jupiter_jup' })).toBe('jupiter_lock');
    expect(getEarnPoolLockupKind({ id: 'ethena_susde' })).toBe('susde_cooldown');
    expect(getEarnPoolLockupKind({ chain: 'near', id: 'metapool_stnear' })).toBe('near_lst_cooldown');
    expect(getEarnPoolLockupKind({ id: 'rhea_orhea_convert', chain: 'near' })).toBe('orhea_lock');
    expect(getEarnPoolLockupKind({ chain: 'near', id: 'burrow_near_wnear', isBurrowSupply: true })).toBe('');
    expect(getEarnPoolLockupKind(null)).toBe('');
  });
});
