// 真实行为测试：src/domain/swap/amounts.mjs（科学计数法展开 / 十进制↔最小单位已知答案）。
import { describe, expect, it } from 'vitest';
import { normalizeDecimalInput, toBaseUnits, fromBaseUnits } from '../../src/domain/swap/amounts.mjs';

describe('十进制输入规范化', () => {
  it.each([
    ['1.5', '1.5'],
    ['1e-7', '0.0000001'],
    ['1E+3', '1000'],
    ['+1.25', '+1.25'],
    ['001.20', '001.20'],
    ['', ''],
    ['-2.5e2', '-250']
  ])('%s → %s', (input, expected) => {
    expect(normalizeDecimalInput(input)).toBe(expected);
  });
});

describe('toBaseUnits 已知答案', () => {
  it('NEAR 24 位 / USDC 6 位 / 0 位', () => {
    expect(toBaseUnits('1.5', 24)).toBe('1500000000000000000000000');
    expect(toBaseUnits('0.000001', 6)).toBe('1');
    expect(toBaseUnits('12', 0)).toBe('12');
    expect(toBaseUnits('0.123456789', 6)).toBe('123456');
  });

  it('科学计数法先展开再换算（1e-7 不能当成 1）', () => {
    expect(toBaseUnits('1e-7', 8)).toBe('10');
    expect(toBaseUnits('2.5E+2', 2)).toBe('25000');
  });

  it('负数/零/非法输入一律 0，不返回 NaN', () => {
    expect(toBaseUnits('-1', 24)).toBe('0');
    expect(toBaseUnits('0', 24)).toBe('0');
    expect(toBaseUnits('abc', 24)).toBe('0');
    expect(toBaseUnits(null, 24)).toBe('0');
    expect(toBaseUnits(undefined, 24)).toBe('0');
  });

  it('多余小数位截断而不是四舍五入', () => {
    expect(toBaseUnits('0.0000009', 6)).toBe('0');
    expect(toBaseUnits('0.0000019', 6)).toBe('1');
  });
});

describe('fromBaseUnits 已知答案', () => {
  it('去掉末尾 0，保留有效小数', () => {
    expect(fromBaseUnits('1500000000000000000000000', 24)).toBe('1.5');
    expect(fromBaseUnits('2500000', 6)).toBe('2.5');
    expect(fromBaseUnits('12345678', 6)).toBe('12.345678');
    expect(fromBaseUnits('1', 6)).toBe('0.000001');
  });

  it('零/前导零/非法输入返回 0，0 位小数原样去前导零', () => {
    expect(fromBaseUnits('0', 24)).toBe('0');
    expect(fromBaseUnits('0000', 6)).toBe('0');
    expect(fromBaseUnits('12.5', 6)).toBe('0');
    expect(fromBaseUnits('000123', 0)).toBe('123');
    expect(fromBaseUnits(null, 6)).toBe('0');
  });

  it('与 toBaseUnits 往返一致（1.5 NEAR ↔ yocto）', () => {
    const raw = toBaseUnits('1.5', 24);
    expect(fromBaseUnits(raw, 24)).toBe('1.5');
  });
});
