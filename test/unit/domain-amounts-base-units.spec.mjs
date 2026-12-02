// Domain 层 · 金额换算：toBaseUnits / fromBaseUnits 的已知答案 + 旧分片 020 的导出必须指向同一实现。
// 全部真实调用；期望值用 BigInt 独立手算，不复用被测函数的逻辑。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  baseUnitsToNumber,
  decimalToBaseUnits,
  fromBaseUnits,
  normalizeDecimalInput,
  toBaseUnits
} from '../../src/domain/amounts/base-units.mjs';

const require = createRequire(import.meta.url);
const chain = require('../../src/app-bundle.js').contracts;

describe('Domain · 十进制 ↔ 最小单位（已知答案）', () => {
  it('normalizeDecimalInput 展开科学计数法且不做浮点运算', () => {
    expect(normalizeDecimalInput('1e-7')).toBe('0.0000001');
    expect(normalizeDecimalInput('1.23e3')).toBe('1230');
    expect(normalizeDecimalInput('1.234e2')).toBe('123.4');
    expect(normalizeDecimalInput('  2.5  ')).toBe('2.5');
    expect(normalizeDecimalInput('')).toBe('');
    expect(normalizeDecimalInput(null)).toBe('');
    expect(normalizeDecimalInput('-5e-3')).toBe('-0.005');
  });

  it('toBaseUnits 按 decimals 截断（不四舍五入）', () => {
    expect(toBaseUnits('1', 18)).toBe('1' + '0'.repeat(18));
    expect(toBaseUnits('0.12345678', 8)).toBe('12345678');
    expect(toBaseUnits('0.123456789', 8)).toBe('12345678'); // 第 9 位被截断
    expect(toBaseUnits('12.345678', 6)).toBe('12345678');
    expect(toBaseUnits('1e-7', 8)).toBe('10');
    expect(toBaseUnits('+1.5', 6)).toBe('1500000');
    expect(toBaseUnits('1000', 0)).toBe('1000');
  });

  it('toBaseUnits 非法/零/负数返回 "0"（调用方必须自己判定过小）', () => {
    for (const bad of [null, undefined, '', 'abc', '-1', '-0.5', '0', '0.0', '0.000000001']) {
      expect(toBaseUnits(bad, 6)).toBe('0');
    }
  });

  it('fromBaseUnits 去掉尾随 0、非法输入返回 "0"', () => {
    expect(fromBaseUnits('1500000', 6)).toBe('1.5');
    expect(fromBaseUnits('1000000000000000000', 18)).toBe('1');
    expect(fromBaseUnits('1', 6)).toBe('0.000001');
    expect(fromBaseUnits('12345678', 8)).toBe('0.12345678');
    expect(fromBaseUnits('0', 6)).toBe('0');
    expect(fromBaseUnits('abc', 6)).toBe('0');
    expect(fromBaseUnits('-1', 6)).toBe('0');
  });

  it('toBaseUnits → fromBaseUnits 往返与 BigInt 手算一致', () => {
    const cases = [
      ['0.000001', 6],
      ['12.345678', 6],
      ['0.000000000000000001', 18],
      ['1000', 8],
      ['1234.5678', 18],
      ['999999.999999', 12]
    ];
    for (const [amount, decimals] of cases) {
      const raw = toBaseUnits(amount, decimals);
      const [whole, frac = ''] = amount.split('.');
      const expected = BigInt(whole + frac.padEnd(decimals, '0').slice(0, decimals));
      expect(BigInt(raw)).toBe(expected);
      expect(Number(fromBaseUnits(raw, decimals))).toBeCloseTo(Number(amount), 10);
    }
  });
});

describe('Domain · 旧接口 decimalToBaseUnits 共用同一套换算', () => {
  it('正数结果与 toBaseUnits 一致（千分位逗号先去掉）', () => {
    const cases = [
      ['0.00829954', 8],
      ['5', 8],
      [1e-7, 8],
      ['1,000.5', 8],
      ['0.123456789', 8]
    ];
    for (const [amount, decimals] of cases) {
      const legacy = decimalToBaseUnits(amount, decimals);
      const text = String(amount).replace(/,/g, '');
      const canonical = toBaseUnits(text, decimals);
      expect(legacy).toBe(canonical === '0' ? null : canonical);
      expect(legacy).not.toBeNull();
    }
    expect(decimalToBaseUnits('0.00829954', 8)).toBe('829954');
    expect(decimalToBaseUnits('5', 8)).toBe('500000000');
    expect(decimalToBaseUnits(1e-7, 8)).toBe('10');
    expect(decimalToBaseUnits('1,000.5', 8)).toBe('100050000000');
  });

  it('非法/零返回 null（旧契约不变）', () => {
    for (const bad of ['0', '-1', 'abc', '', null]) {
      expect(decimalToBaseUnits(bad, 8)).toBeNull();
    }
  });

  it('baseUnitsToNumber 是展示用换算（不参与签名）', () => {
    expect(baseUnitsToNumber('1500000', 6)).toBe(1.5);
    expect(baseUnitsToNumber('1', 18)).toBe(1e-18);
    expect(baseUnitsToNumber('abc', 6)).toBe(0);
    expect(baseUnitsToNumber(null, 0)).toBe(0);
  });
});

describe('旧分片 020 的换算导出 = Domain 唯一实现（重复实现一致性）', () => {
  it('toBaseUnits / fromBaseUnits 对同一批输入给出完全相同结果', () => {
    const amounts = ['0', '0.000001', '1', '1.5', '12.345678', '123456789.987654321', '1e-7', 'abc', '-2'];
    for (const amount of amounts) {
      for (const decimals of [0, 6, 8, 18]) {
        expect(chain.toBaseUnits(amount, decimals)).toBe(toBaseUnits(amount, decimals));
        expect(chain.fromBaseUnits(toBaseUnits(amount, decimals), decimals)).toBe(
          fromBaseUnits(toBaseUnits(amount, decimals), decimals)
        );
      }
    }
  });

  it('旧层导出的换算结果与手算已知答案一致（防止桥接把参数顺序接反）', () => {
    expect(chain.toBaseUnits('1.5', 6)).toBe('1500000');
    expect(chain.toBaseUnits('1.5', 18)).toBe('1500000000000000000');
    expect(chain.fromBaseUnits('1500000000000000000', 18)).toBe('1.5');
    expect(chain.fromBaseUnits('1', 6)).toBe('0.000001');
    expect(chain.toBaseUnits('abc', 6)).toBe('0');
  });
});
