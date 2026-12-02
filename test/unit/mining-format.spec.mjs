import { describe, it, expect } from 'vitest';
import {
  toFiniteNumberOrNull,
  toPositiveOrZeroNumber,
  grainsToPrl,
  normalizeTimestampIso,
  normalizeHeroHashrateHps,
  formatHashrate,
  toBaseUnits,
  computePayoutProgressPct,
  computeShareAcceptRate,
  normalizePayoutStatus,
  buildExplorerTxUrl,
  computeAvgBlockTimeSec,
  parseHeroNetworkHistory,
  normalizeHeroDifficulty
} from '../../src/domain/mining/format.mjs';

describe('Domain · 挖矿格式化口径（已知答案）', () => {
  it('数字归一：缺失/非法一律 null，负数不算有效值，0 保留', () => {
    expect(toFiniteNumberOrNull(null)).toBe(null);
    expect(toFiniteNumberOrNull('')).toBe(null);
    expect(toFiniteNumberOrNull('12.5')).toBe(12.5);
    expect(toFiniteNumberOrNull(NaN)).toBe(null);
    expect(toPositiveOrZeroNumber(-1)).toBe(null);
    expect(toPositiveOrZeroNumber(0)).toBe(0);
    expect(toPositiveOrZeroNumber('3')).toBe(3);
  });

  it('grains → PRL：1 PRL = 1e8 grains，保留 8 位', () => {
    expect(grainsToPrl('2500000000')).toBe(25);
    expect(grainsToPrl(1)).toBe(0.00000001);
    expect(grainsToPrl(123456789)).toBe(1.23456789);
    expect(grainsToPrl(null)).toBe(null);
  });

  it('时间戳归一：秒/毫秒/ISO 同一输出，0 与非法值 null', () => {
    const iso = '2024-10-27T03:33:20.000Z';
    expect(normalizeTimestampIso(1730000000)).toBe(iso);
    expect(normalizeTimestampIso(1730000000000)).toBe(iso);
    expect(normalizeTimestampIso('2024-10-27T03:33:20Z')).toBe(iso);
    expect(normalizeTimestampIso(0)).toBe(null);
    expect(normalizeTimestampIso('0')).toBe(null);
    expect(normalizeTimestampIso('not-a-date')).toBe(null);
  });

  it('HeroMiners 算力 2^32 缩放：小值还原、大值不重复放大、0 保持 0', () => {
    expect(normalizeHeroHashrateHps(65243.80279964209)).toBeCloseTo(280.22e12, -8);
    expect(formatHashrate(normalizeHeroHashrateHps(65243.80279964209))).toBe('280.22 TH/s');
    expect(normalizeHeroHashrateHps(250000000000)).toBe(250000000000);
    expect(normalizeHeroHashrateHps(0)).toBe(0);
    expect(normalizeHeroHashrateHps(-1)).toBe(null);
  });

  it('formatHashrate 量级与缺值', () => {
    expect(formatHashrate(null)).toBe('--');
    expect(formatHashrate(undefined)).toBe('--');
    expect(formatHashrate(NaN)).toBe('--');
    expect(formatHashrate(-5)).toBe('--');
    expect(formatHashrate(999)).toBe('999.00 H/s');
    expect(formatHashrate(1500)).toBe('1.50 KH/s');
    expect(formatHashrate(1e6)).toBe('1.00 MH/s');
    expect(formatHashrate(280.22e12)).toBe('280.22 TH/s');
    expect(formatHashrate(1e18)).toBe('1.00 EH/s');
  });

  it('PRL 金额 → grains：严格十进制/科学计数法，低于精度返回 0', () => {
    expect(toBaseUnits(5, 8)).toBe('500000000');
    expect(toBaseUnits('1.5', 8)).toBe('150000000');
    expect(toBaseUnits('1e3', 8)).toBe('100000000000');
    expect(toBaseUnits('0.00000001', 8)).toBe('1');
    expect(toBaseUnits('0.000000001', 8)).toBe('0');
    expect(toBaseUnits('.5', 8)).toBe('0');
    expect(toBaseUnits('-1', 8)).toBe('0');
    expect(toBaseUnits('abc', 8)).toBe('0');
  });

  it('打款进度与份额接受率', () => {
    expect(computePayoutProgressPct(12.5, 50)).toBe(25);
    expect(computePayoutProgressPct(60, 50)).toBe(100);
    expect(computePayoutProgressPct(-1, 50)).toBe(0);
    expect(computePayoutProgressPct(null, 50)).toBe(null);
    expect(computePayoutProgressPct(1, 0)).toBe(null);
    expect(computeShareAcceptRate(800, 3)).toBe(99.63);
    expect(computeShareAcceptRate(0, 0)).toBe(null);
    expect(computeShareAcceptRate(null, 3)).toBe(null);
  });

  it('打款状态归一与浏览器链接', () => {
    expect(normalizePayoutStatus(undefined)).toBe('confirmed');
    expect(normalizePayoutStatus('FINISHED')).toBe('confirmed');
    expect(normalizePayoutStatus('paid')).toBe('confirmed');
    expect(normalizePayoutStatus('unconfirmed')).toBe('pending');
    expect(normalizePayoutStatus('weird')).toBe('weird');
    expect(buildExplorerTxUrl('a b')).toBe('https://prlscan.com/tx/a%20b');
    expect(buildExplorerTxUrl('')).toBe(null);
  });

  it('出块时间：2 块 4 分钟 → 240s；少于 2 块或倒挂返回 null', () => {
    expect(computeAvgBlockTimeSec([
      { time: '2026-11-20T14:14:00Z' },
      { time: '2026-11-20T14:10:00Z' }
    ])).toBe(240);
    expect(computeAvgBlockTimeSec([{ time: '2026-11-20T14:14:00Z' }])).toBe(null);
    expect(computeAvgBlockTimeSec([
      { time: '2026-11-20T14:10:00Z' },
      { time: '2026-11-20T14:14:00Z' }
    ])).toBe(null);
  });

  it('Hero 网络算力历史：最多 24 点，UTC HH:mm，2^32 还原', () => {
    const pts = parseHeroNetworkHistory({ network_hashrate: [[1730000000, 65243.80279964209]] });
    expect(pts).toHaveLength(1);
    expect(pts[0].time).toBe("03:33");
    expect(pts[0].hashrateHps).toBeCloseTo(280.22e12, -8);
    expect(pts[0].hashrateEh).toBe(0);
    expect(parseHeroNetworkHistory(null)).toEqual([]);
    expect(normalizeHeroDifficulty(655360000)).toBe(10000);
    expect(normalizeHeroDifficulty(0)).toBe(null);
  });
});
