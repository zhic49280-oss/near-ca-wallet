import { describe, expect, it } from 'vitest';
import {
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText
} from '../../src/domain/earn/pools.mjs';

const t = (zh) => zh;

const pools = [
  { id: 'near-stake', name: 'NEAR Staking', chain: 'near', category: 'staking', featured: true, apy: 9.12 },
  { id: 'sol-pool', name: 'SOL Pool', chain: 'sol', featured: false, apy: 7.5 },
  { id: 'aave-eth', name: 'Aave ETH', chain: 'eth', isAaveV3: true, protocol: 'Aave' },
  { id: 'burrow-near', name: 'Burrow NEAR', chain: 'near', isBurrowSupply: true },
  { id: 'vault-erc', name: 'ERC4626 Vault', chain: 'base', isErc4626: true },
  { id: 'lock-convert', name: 'Lock Convert', chain: 'near', isLockConvert: true, lockTiers: [{ days: 15, rate: 0.05 }, { days: 181, rate: 0.12 }] }
];

describe('earn pools', () => {
  it('filters by search across id/name/protocol/symbols/chain fields', () => {
    expect(getFilteredStakingPools(pools, 'all', 'aave').map((p) => p.id)).toEqual(['aave-eth']);
    expect(getFilteredStakingPools(pools, 'all', 'NEAR').map((p) => p.id)).toEqual(['near-stake', 'burrow-near', 'lock-convert']);
    expect(getFilteredStakingPools(pools, 'all', '  ').length).toBe(pools.length);
  });

  it('filters lending, staking, chain and featured groups', () => {
    expect(getFilteredStakingPools(pools, 'lending', '').map((p) => p.id)).toEqual(['aave-eth', 'burrow-near', 'vault-erc', 'lock-convert']);
    expect(getFilteredStakingPools(pools, 'staking', '').map((p) => p.id)).toEqual(['near-stake', 'sol-pool']);
    expect(getFilteredStakingPools(pools, 'near', '').map((p) => p.id)).toEqual(['near-stake', 'burrow-near', 'lock-convert']);
    expect(getFilteredStakingPools(pools, 'evm', '').map((p) => p.id)).toEqual(['aave-eth', 'vault-erc']);
    expect(getFilteredStakingPools(pools, 'featured', '').map((p) => p.id)).toEqual(['near-stake']);
  });

  it('maps pool categories to stable label/class pairs', () => {
    expect(getPoolCategoryMeta({ isAaveV3: true }, t)).toEqual({ label: '借贷 Lending', cls: 'cat-lending' });
    expect(getPoolCategoryMeta({ isErc4626: true }, t)).toEqual({ label: '金库 Vault', cls: 'cat-vault' });
    expect(getPoolCategoryMeta({ category: 'lending' }, t)).toEqual({ label: '金库 Vault', cls: 'cat-vault' });
    expect(getPoolCategoryMeta({}, t)).toEqual({ label: '质押 Staking', cls: 'cat-staking' });
    expect(getPoolCategoryMeta(null, t)).toEqual({ label: '', cls: 'cat-staking' });
  });

  it('uses the selected lock tier and falls back to the last tier', () => {
    const lockPool = pools.find((p) => p.id === 'lock-convert');
    expect(getEffectivePoolRate(lockPool, 15)).toBe(0.05);
    expect(getEffectivePoolRate(lockPool, 999)).toBe(0.12);
    expect(getEffectivePoolRate({ rate: 3 }, 181)).toBe(3);
    expect(getEffectivePoolRate(null)).toBeNull();
  });

  it('formats lock tier labels and APY text', () => {
    expect(formatLockTierLabel({ days: 15, rate: 0.05 }, t)).toBe('2周 (15天 · 5%)');
    expect(formatLockTierLabel({ days: 45, rate: 0.06 }, t)).toBe('1.5个月 (45天 · 6%)');
    expect(formatLockTierLabel({ days: 30, rate: 0.04 }, t)).toBe('30天 · 4%');
    expect(formatPoolApyText({ isLockConvert: true, lockTiers: [{ rate: 0.05 }, { rate: 0.12 }] }, t)).toBe('5%~12% 兑换');
    expect(formatPoolApyText({ isLockConvert: true, lockTiers: [] }, t)).toBe('--');
    expect(formatPoolApyText({ apy: 17.02, isJupiterDao: true, isAsrEstimated: true }, t)).toBe('ASR 估算 ~17.02%');
    expect(formatPoolApyText({ apy: 9.12 }, t)).toBe('9.12%');
    expect(formatPoolApyText({ apy: 'bad' }, t)).toBe('--');
  });
});
