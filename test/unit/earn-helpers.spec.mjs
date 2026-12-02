// 真实行为测试：Earn 池/可用额展示口径（迁移自 legacy/modules/earn-helpers.mjs）。
import { describe, it, expect } from 'vitest';
import {
  getEarnPoolAvailableBalance,
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText,
  formatPoolStakersText,
  DEFAULT_EARN_LOCK_DAYS
} from '../../src/domain/earn/ui-helpers.mjs';

const t = (zh, en) => en || zh;

const POOLS = [
  { id: 'near_stake', name: 'NEAR Validators', chain: 'near', category: 'staking', featured: true, stakersCount: 1234 },
  { id: 'sol_lst', name: 'Solana LST', chain: 'sol', category: 'staking', featured: false, stakersCount: 0 },
  { id: 'aave_base', name: 'Aave Base', chain: 'base', category: 'lending', isAaveV3: true, featured: false, stakersCount: -1 },
  { id: 'burrow', name: 'Burrow', chain: 'near', category: 'lending', isBurrowSupply: true, featured: true }
];

describe('earn-helpers · 池筛选（真实 Domain 规则）', () => {
  it('featured 为默认筛选，只返回 featured 池', () => {
    expect(getFilteredStakingPools(POOLS, '', '').map((p) => p.id)).toEqual(['near_stake', 'burrow']);
  });

  it('search 跨名称/链/协议匹配，且优先于筛选键', () => {
    expect(getFilteredStakingPools(POOLS, 'featured', 'solana').map((p) => p.id)).toEqual(['sol_lst']);
    expect(getFilteredStakingPools(POOLS, 'featured', 'base').map((p) => p.id)).toEqual(['aave_base']);
  });

  it('all / staking / lending / 链筛选各自已知答案', () => {
    expect(getFilteredStakingPools(POOLS, 'all', '').length).toBe(4);
    expect(getFilteredStakingPools(POOLS, 'staking', '').map((p) => p.id)).toEqual(['near_stake', 'sol_lst']);
    expect(getFilteredStakingPools(POOLS, 'lending', '').map((p) => p.id)).toEqual(['aave_base', 'burrow']);
    expect(getFilteredStakingPools(POOLS, 'near', '').map((p) => p.id)).toEqual(['near_stake', 'burrow']);
    expect(getFilteredStakingPools(POOLS, 'evm', '').map((p) => p.id)).toEqual(['aave_base']);
  });

  it('非数组输入返回空数组', () => {
    expect(getFilteredStakingPools(null, 'all', '')).toEqual([]);
  });
});

describe('earn-helpers · 分类/费率/文案', () => {
  it('getPoolCategoryMeta 走双语标签', () => {
    expect(getPoolCategoryMeta({ isAaveV3: true }, t)).toEqual({ label: 'Lending', cls: 'cat-lending' });
    expect(getPoolCategoryMeta({ isErc4626: true }, t)).toEqual({ label: 'Vault', cls: 'cat-vault' });
    expect(getPoolCategoryMeta({}, t)).toEqual({ label: 'Staking', cls: 'cat-staking' });
    expect(getPoolCategoryMeta(null, t)).toEqual({ label: '', cls: 'cat-staking' });
  });

  it('getEffectivePoolRate 按 lockDays 命中档位，否则取最后一档；缺值 null', () => {
    const pool = { isLockConvert: true, rate: 0.02, lockTiers: [{ days: 30, rate: 0.05 }, { days: 90, rate: 0.12 }] };
    expect(getEffectivePoolRate(pool, 90)).toBe(0.12);
    expect(getEffectivePoolRate(pool, 30)).toBe(0.05);
    expect(getEffectivePoolRate(pool, 181)).toBe(0.12);
    expect(getEffectivePoolRate({ rate: 0.04 }, 3)).toBe(0.04);
    expect(getEffectivePoolRate(null, 3)).toBeNull();
    expect(DEFAULT_EARN_LOCK_DAYS).toBe(181);
  });

  it('formatLockTierLabel 已知答案与非法档位 --', () => {
    expect(formatLockTierLabel({ days: 15, rate: 0.05 }, t)).toBe('2W (15d · 5%)');
    expect(formatLockTierLabel({ days: 90, rate: 0.12 }, t)).toBe('90d · 12%');
    expect(formatLockTierLabel({ days: 90, rate: 'bad' }, t)).toBe('--');
  });

  it('formatPoolApyText 覆盖兑换档位/ASR/普通值/缺值', () => {
    expect(formatPoolApyText({ isLockConvert: true, lockTiers: [{ rate: 0.12 }, { rate: 0.05 }] }, t)).toBe('5%~12%');
    expect(formatPoolApyText({ isLockConvert: true, lockTiers: [] }, t)).toBe('--');
    expect(formatPoolApyText({ apy: 17.02, isJupiterDao: true, isAsrEstimated: true }, t)).toBe('ASR Est. ~17.02%');
    expect(formatPoolApyText({ apy: 9.12 }, t)).toBe('9.12%');
    expect(formatPoolApyText({ apy: 'bad' }, t)).toBe('--');
    expect(formatPoolApyText(null, t)).toBe('--');
  });

  it('formatPoolStakersText 只展示真实正数，0/负数/缺值一律 --', () => {
    expect(formatPoolStakersText({ stakersCount: 1234567 })).toBe('1,234,567');
    expect(formatPoolStakersText({ stakersCount: 0 })).toBe('--');
    expect(formatPoolStakersText({ stakersCount: -1 })).toBe('--');
    expect(formatPoolStakersText({})).toBe('--');
  });
});

describe('earn-helpers · 可用余额（含合约分支）', () => {
  it('原生 NEAR 取 nativeBalances.near', () => {
    expect(getEarnPoolAvailableBalance({ nativeBalances: { near: 12.5 } }, { chain: 'near' })).toBe(12.5);
  });

  it('Burrow 原生+wrap 合计；两值都缺失返回 null', () => {
    const pool = { isBurrowSupply: true, isNativeWrapSupply: true, tokenContract: 'wrap.near' };
    const wallet = { nativeBalances: { near: 3 }, nearNep141Balances: { 'wrap.near': { formatted: 2 } } };
    expect(getEarnPoolAvailableBalance(wallet, pool)).toBe(5);
    expect(getEarnPoolAvailableBalance({}, pool)).toBeNull();
  });

  it('代币质押走注入 contracts 的余额查询', () => {
    const contracts = { resolveWalletPoolTokenBalance: (w, p) => (p.id === 'usdc_pool' ? 42 : null) };
    expect(getEarnPoolAvailableBalance({}, { id: 'usdc_pool', isTokenStake: true }, contracts)).toBe(42);
  });

  it('缺钱包/池返回 null（不伪造 0）', () => {
    expect(getEarnPoolAvailableBalance(null, { chain: 'near' })).toBeNull();
    expect(getEarnPoolAvailableBalance({ nativeBalances: {} }, null)).toBeNull();
  });
});
