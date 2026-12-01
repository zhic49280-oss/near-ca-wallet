// Domain · Earn 指标纯计算真实行为测试：奖励年化、APY 边界、锁仓档位、DeFiLlama 兜底选择、精度换算。
import { describe, it, expect } from 'vitest';
import {
  SECONDS_PER_YEAR,
  apyFromDailyApySeries,
  apyFromLidoApr,
  apyFromRatio,
  apyFromRewardPerSecond,
  apyFromSupplyApr,
  apyFromValidatorMetrics,
  boundedApy,
  filterAndSortLlamaPools,
  lockTierRates,
  pickTopLlamaPool,
  rateFromUnitPrice,
  rawToAmount,
  resolveLlamaApy,
  resolveLlamaTvlUsd,
  roundApy,
  scaledRawToAmount,
  toPositiveNumber
} from '../../src/domain/earn/metrics.mjs';

describe('基础口径', () => {
  it('toPositiveNumber / roundApy 拒绝缺失与负值（不把缺值伪装成 0）', () => {
    expect(toPositiveNumber(null)).toBeNull();
    expect(toPositiveNumber('abc')).toBeNull();
    expect(toPositiveNumber(0)).toBeNull();
    expect(toPositiveNumber(-1)).toBeNull();
    expect(toPositiveNumber('7.318')).toBe(7.318);
    expect(roundApy(7.318)).toBe(7.32);
    expect(roundApy(null)).toBeNull();
  });

  it('boundedApy 对超出上限的脏数据返回 null', () => {
    expect(boundedApy(7.318)).toBe(7.32);
    expect(boundedApy(600, { maxPercent: 500 })).toBeNull();
    expect(boundedApy(49, { maxPercent: 50 })).toBe(49);
  });

  it('rateFromUnitPrice 是价格倒数', () => {
    expect(rateFromUnitPrice(2)).toBe(0.5);
    expect(rateFromUnitPrice(0)).toBeNull();
  });
});

describe('奖励率 → 年化（xRHEA 口径已知答案）', () => {
  it('每秒 1e9 奖励 / 锁仓 1e18 → 3.1536%', () => {
    const apy = apyFromRewardPerSecond({ rewardPerSec: 1e9, lockedAmount: 1e18 });
    expect(apy).toBe(3.15); // ((1e9 * 31536000) / 1e18) * 100 = 3.1536 → 2 位小数
    expect(SECONDS_PER_YEAR).toBe(31_536_000);
  });

  it('缺参与除零返回 null', () => {
    expect(apyFromRewardPerSecond({ rewardPerSec: 0, lockedAmount: 1e24 })).toBeNull();
    expect(apyFromRewardPerSecond({ rewardPerSec: 1e12, lockedAmount: 0 })).toBeNull();
    expect(apyFromRewardPerSecond({})).toBeNull();
  });

  it('异常高值（>500%）判为上游数据错误', () => {
    expect(apyFromRewardPerSecond({ rewardPerSec: 1e20, lockedAmount: 1e18 })).toBeNull();
    expect(apyFromRewardPerSecond({ rewardPerSec: 1e20, lockedAmount: 1e18, maxPercent: Number.MAX_VALUE })).not.toBeNull();
  });
});

describe('各协议 APY 口径', () => {
  it('Jito 日度序列取最后一期并 ×100（超过 50% 判脏）', () => {
    const series = [{ data: 0.07 }, { data: 0.0731 }];
    expect(apyFromDailyApySeries(series)).toBe(7.31);
    expect(apyFromDailyApySeries([])).toBeNull();
    expect(apyFromDailyApySeries([{ data: 0.9 }])).toBeNull();
  });

  it('Marinade 比例值 ×100，上限 50%', () => {
    expect(apyFromRatio(0.0731, { maxPercent: 50 })).toBe(7.31);
    expect(apyFromRatio(0.51, { maxPercent: 50 })).toBeNull();
  });

  it('Burrow supply_apr 直接转百分比', () => {
    expect(apyFromSupplyApr(0.0512)).toBe(5.12);
    expect(apyFromSupplyApr(undefined)).toBeNull();
  });

  it('Lido 优先 smaApr，其次 aprs 末项', () => {
    expect(apyFromLidoApr({ data: { smaApr: 2.71, aprs: [{ apr: 9 }] } })).toBe(2.71);
    expect(apyFromLidoApr({ data: { aprs: [{ apr: 2.5 }, { apr: 2.71 }] } })).toBe(2.71);
    expect(apyFromLidoApr({ data: {} })).toBeNull();
  });

  it('验证人指标：30 日优先、缺 30 日退 7 日，汇率取价格倒数', () => {
    const vm = apyFromValidatorMetrics({ st_near_30_day_apy: 7.318, st_near_price: 1.05, linear_3_day_apy: 6.5 });
    expect(vm.stNearApy).toBe(7.32);
    expect(vm.stNearRate).toBeCloseTo(1 / 1.05, 10);
    expect(vm.linearApy).toBe(6.5);

    const fallback = apyFromValidatorMetrics({ st_near_7_day_apy: 6.1 });
    expect(fallback.stNearApy).toBe(6.1);
    expect(fallback.stNearRate).toBeNull();

    expect(apyFromValidatorMetrics(null)).toEqual({ stNearApy: null, stNearRate: null, linearApy: null });
  });
});

describe('Rhea oRHEA 锁仓档位（1e26 精度换算）', () => {
  const strategies = {
    '{"Oneshot":{"lock_period_days":91}}': { conversion_rate: '1200000000000000000000000000000' },
    '{"Oneshot":{"lock_period_days":15}}': { conversion_rate: '1030000000000000000000000000000' },
    '{"Oneshot":{"lock_period_days":45}}': { conversion_rate: '1110000000000000000000000000000' }
  };

  it('按天数排序并给出 min/max 费率', () => {
    const info = lockTierRates(strategies);
    expect(info.tiers.map((t) => t.days)).toEqual([15, 45, 91]);
    expect(info.minRate).toBeCloseTo(1.03, 10);
    expect(info.maxRate).toBeCloseTo(1.2, 10);
  });

  it('非法键/零费率被跳过；全空返回 null', () => {
    expect(lockTierRates({ 'not-json': { conversion_rate: '1' } })).toBeNull();
    expect(lockTierRates({ '{"Oneshot":{"lock_period_days":15}}': { conversion_rate: '0' } })).toBeNull();
    expect(lockTierRates(null)).toBeNull();
  });
});

describe('DeFiLlama 池筛选与兜底选择', () => {
  const pools = [
    { project: 'jito-liquid-staking', chain: 'Solana', symbol: 'JitoSOL', apy: 7.1, tvlUsd: 100 },
    { project: 'jito-liquid-staking', chain: 'Solana', symbol: 'JitoSOL', apy: 9.9, tvlUsd: 500 },
    { project: 'aave-v3', chain: 'Base', symbol: 'USDC', apy: 4.2, tvlUsd: 900 },
    { project: 'noise-project', chain: 'Ethereum', symbol: 'XYZ', apy: 99, tvlUsd: 1 },
    { project: 'burrow-finance', chain: 'Near', symbol: 'NEAR', apy: 3.3, tvlUsd: 50 },
    { project: 'something', chain: 'Arc', symbol: 'STEAKUSDC', apy: 5.5, tvlUsd: 10 }
  ];

  it('保留白名单项目 / NEAR / Arc / burrow，并按 TVL 降序', () => {
    const filtered = filterAndSortLlamaPools(pools);
    expect(filtered.map((p) => p.tvlUsd)).toEqual([900, 500, 100, 50, 10]);
    expect(filtered.some((p) => p.project === 'noise-project')).toBe(false);
  });

  it('非数组输入返回空数组（不抛错、不造数据）', () => {
    expect(filterAndSortLlamaPools(null)).toEqual([]);
    expect(filterAndSortLlamaPools('nope')).toEqual([]);
  });

  it('resolveLlamaApy 取 TVL 最高的有效 APY 并保留 2 位', () => {
    const filtered = filterAndSortLlamaPools(pools);
    expect(resolveLlamaApy(filtered, (p) => p.project === 'jito-liquid-staking')).toBe(9.9);
    expect(resolveLlamaApy(filtered, (p) => p.project === 'nope')).toBeNull();
  });

  it('resolveLlamaTvlUsd 只接受有限正 TVL', () => {
    const filtered = filterAndSortLlamaPools(pools);
    expect(resolveLlamaTvlUsd(filtered, (p) => p.project === 'aave-v3')).toBe(900);
    expect(resolveLlamaTvlUsd([{ project: 'x', tvlUsd: 0 }], () => true)).toBeNull();
  });

  it('pickTopLlamaPool 可要求必须有正 APY / 正 TVL', () => {
    const list = [{ project: 'a', apy: null, tvlUsd: 10 }, { project: 'b', apy: 3, tvlUsd: 5 }];
    expect(pickTopLlamaPool(list, () => true)).toEqual(list[0]);
    expect(pickTopLlamaPool(list, () => true, { requireApy: true })).toEqual(list[1]);
    expect(pickTopLlamaPool(list, () => true, { requireTvl: true })).toEqual(list[0]);
    expect(pickTopLlamaPool(null, () => true)).toBeNull();
  });
});

describe('精度换算', () => {
  it('rawToAmount：按精度还原人类数量', () => {
    expect(rawToAmount('1500000', 6)).toBe(1.5);
    expect(rawToAmount('0', 9)).toBe(0);
    expect(rawToAmount('oops', 6)).toBeNull();
  });

  it('scaledRawToAmount：两级精度（/10^12 再 /1e6）已知答案', () => {
    expect(scaledRawToAmount('1500000000000000000', 12, 6)).toBe(1.5);
    expect(scaledRawToAmount('1030000000000000000000000', 12, 12)).toBeCloseTo(1.03, 10);
    expect(scaledRawToAmount('nope', 12, 6)).toBeNull();
  });
});
