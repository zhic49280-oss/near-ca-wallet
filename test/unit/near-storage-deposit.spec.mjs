// Domain tools · NEAR 存储押金换算真实行为测试（135-near-storage-misc 的存储押金计算下沉）。
// 已知答案来自协议口径：1 字节 = 10^19 yoctoNEAR（storage_byte_cost）。
import { describe, it, expect } from 'vitest';
import {
  NEAR_STORAGE_BYTE_COST_YOCTO,
  storageDepositYoctoForBytes,
  planStorageKeyDeposits,
  minNearGasForReclaim,
  normalizeReclaimContracts
} from '../../src/domain/tools/near-storage.mjs';

describe('字节 → 存储押金（1 字节 = 1e19 yocto）', () => {
  it('单价常量与逐字节换算', () => {
    expect(NEAR_STORAGE_BYTE_COST_YOCTO).toBe(10n ** 19n);
    expect(storageDepositYoctoForBytes(1)).toBe('10000000000000000000');
    expect(storageDepositYoctoForBytes(0)).toBe('0');
    expect(storageDepositYoctoForBytes('65')).toBe('650000000000000000000');
    // 0.00001 NEAR/字节 × 2400 字节 ≈ 0.024 NEAR
    expect(storageDepositYoctoForBytes(2400)).toBe('24000000000000000000000');
  });

  it('非法/负数字节返回 null（不返回 0 冒充免费）', () => {
    for (const bad of [null, undefined, '', 'abc', -1, '-5']) {
      expect(storageDepositYoctoForBytes(bad), String(bad)).toBeNull();
    }
  });
});

describe('批量 key 押金计划（100 条 key 的增量已知答案）', () => {
  const keys = Array.from({ length: 100 }, (_, i) => `key-${i}`);

  it('100 条新 key × 64 字节 = 6400 字节 → 6.4e22 yocto（0.064 NEAR）', () => {
    const plan = planStorageKeyDeposits({ keys, bytesPerKey: 64 });
    expect(plan).toEqual({
      addedKeys: 100,
      addedBytes: 6400,
      depositYocto: '64000000000000000000000'
    });
    expect(BigInt(plan.depositYocto) / 10n ** 24n).toBe(0n); // 0.064 NEAR，整数部分为 0
    expect(Number(BigInt(plan.depositYocto)) / 1e24).toBeCloseTo(0.064, 12);
  });

  it('已存在的 key 去重后只算增量；重复入参不重复计费', () => {
    const plan = planStorageKeyDeposits({
      keys: [...keys, 'KEY-1', 'key-1'],
      bytesPerKey: 64,
      existingKeys: ['key-0', 'key-1', 'key-2']
    });
    expect(plan.addedKeys).toBe(97);
    expect(plan.addedBytes).toBe(6208);
    expect(plan.depositYocto).toBe('62080000000000000000000');
    expect(planStorageKeyDeposits({ keys, bytesPerKey: 0 })).toBeNull();
    expect(planStorageKeyDeposits({ keys, bytesPerKey: null })).toBeNull();
  });

  it('空 key 列表得到 0 押金（幂等，不抛错）', () => {
    expect(planStorageKeyDeposits({ keys: [], bytesPerKey: 64 })).toEqual({
      addedKeys: 0, addedBytes: 0, depositYocto: '0'
    });
  });
});

describe('回收计划前置校验（既有行为不变）', () => {
  it('回收 Gas 随合约数增长（0.002 起，每份 0.0005）', () => {
    expect(minNearGasForReclaim(1)).toBeCloseTo(0.002, 12);
    expect(minNearGasForReclaim(4)).toBeCloseTo(0.002, 12);
    expect(minNearGasForReclaim(10)).toBeCloseTo(0.005, 12);
    expect(minNearGasForReclaim('abc')).toBeCloseTo(0.002, 12);
  });

  it('归一化合约入参：字符串/对象混合、去空、空选择抛 NO_CONTRACTS', () => {
    expect(normalizeReclaimContracts(['a.near', { contractId: ' b.near ' }, { contractId: '  ' }]))
      .toEqual([{ contractId: 'a.near' }, { contractId: 'b.near' }]);
    expect(() => normalizeReclaimContracts([])).toThrow(/Select at least one contract/);
    try {
      normalizeReclaimContracts([]);
    } catch (err) {
      expect(err.code).toBe('NEAR_STORAGE_NO_CONTRACTS');
    }
  });
});
