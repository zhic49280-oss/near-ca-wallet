// Domain · Earn 展示格式化真实行为测试：已知答案（亿/万 · K/M/B · TVL 文本 · 费率区间），
// 并钉住“缺值不伪造”：非有限/非正数一律 null（调用方显示 --）。
import { describe, it, expect } from 'vitest';
import {
  formatCompactNumber,
  formatRateRange,
  formatTvlToken,
  formatUsdCompact
} from '../../src/domain/earn/format-metrics.mjs';

describe('formatCompactNumber：中文 亿/万 口径（已知答案）', () => {
  it('1e8 起用 亿（两位小数），1e4 起用 万（整数 + 千分位），以下四舍五入带千分位', () => {
    expect(formatCompactNumber(1e8)).toBe('1.00亿');
    expect(formatCompactNumber(123_456_789)).toBe('1.23亿');
    expect(formatCompactNumber(1e4)).toBe('1万');
    expect(formatCompactNumber(15_000)).toBe('2万'); // Math.round(1.5) = 2，与旧口径一致
    expect(formatCompactNumber(9_999)).toBe('9,999');
    expect(formatCompactNumber(1_234.6)).toBe('1,235');
  });

  it('英文口径用 B/M/K（B/M 两位、K 一位）', () => {
    expect(formatCompactNumber(1e9, 'en')).toBe('1.00B');
    expect(formatCompactNumber(2.5e9, 'en')).toBe('2.50B');
    expect(formatCompactNumber(1_500_000, 'en')).toBe('1.50M');
    expect(formatCompactNumber(1_234, 'en')).toBe('1.2K');
    expect(formatCompactNumber(999, 'en')).toBe('999');
    expect(formatCompactNumber(1_234_567, 'en')).toBe('1.23M');
  });

  it('缺值/零/负值/非数字返回 null（绝不当成 0 展示）', () => {
    for (const bad of [null, undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 'abc', '']) {
      expect(formatCompactNumber(bad)).toBeNull();
      expect(formatCompactNumber(bad, 'en')).toBeNull();
    }
  });
});

describe('formatUsdCompact / formatTvlToken', () => {
  it('USD 文本带 $ 前缀；缺值返回 null', () => {
    expect(formatUsdCompact(1_234_567)).toBe('$123万');
    expect(formatUsdCompact(1_500_000, 'en')).toBe('$1.50M');
    expect(formatUsdCompact(0)).toBeNull();
    expect(formatUsdCompact(null)).toBeNull();
  });

  it('TVL 文本：数量 + 符号，可选 USD 括号（USD 无效时退化）', () => {
    expect(formatTvlToken(1_500_000, 'NEAR')).toBe('150万 NEAR');
    expect(formatTvlToken(1_500_000, 'NEAR', 3_000_000)).toBe('150万 NEAR ($300万)');
    expect(formatTvlToken(1_500_000, 'NEAR', null, 'en')).toBe('1.50M NEAR');
    expect(formatTvlToken(1_500_000, 'NEAR', 3_000_000, 'en')).toBe('1.50M NEAR ($3.00M)');
    expect(formatTvlToken(0, 'NEAR')).toBeNull();
    expect(formatTvlToken(null, 'NEAR', 1e6)).toBeNull();
  });
});

describe('formatRateRange（oRHEA 锁仓档位区间）', () => {
  it('两位小数 + 符号', () => {
    expect(formatRateRange(1.03, 1.2, 'RHEA')).toBe('1.03 ~ 1.20 RHEA');
    expect(formatRateRange(1, 1.5)).toBe('1.00 ~ 1.50');
  });

  it('任一端非有限返回 null（不拼出 NaN 文本）', () => {
    expect(formatRateRange(null, 1.2, 'RHEA')).toBeNull();
    expect(formatRateRange(1.03, undefined, 'RHEA')).toBeNull();
    expect(formatRateRange(Number.NaN, Number.NaN, 'RHEA')).toBeNull();
  });
});
