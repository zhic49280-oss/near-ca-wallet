// Domain · Earn 错误文案整形真实行为测试（135-near-storage-misc 的 code→文案表下沉）。
// 断言 code 命中、数字/地址注入、未知 code 返回 null（调用方保留原错误），并验证旧分片真实接线。
import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import { describeEarnError } from '../../src/domain/earn/errors.mjs';

const require = createRequire(import.meta.url);
const contracts = require('../../src/app-bundle.js').contracts;

const zh = (zhText) => zhText;
const en = (unusedZh, enText) => enText;

describe('describeEarnError：已知 code → 文案', () => {
  it('Gas 不足分 NEAR / EVM 两种口径，金额按 4/5 位小数', () => {
    expect(describeEarnError({ code: 'EARN_GAS_INSUFFICIENT', details: { available: 0.01234 } }, zh))
      .toBe('NEAR 余额不足以支付 Gas (当前: 0.0123 NEAR)');
    expect(describeEarnError(
      { code: 'EARN_GAS_INSUFFICIENT', details: { available: 0.012345 } },
      zh,
      { evm: true, chainLabel: 'Base' }
    )).toBe('Base 原生 Gas 不足 (当前: 0.01235)');
    expect(describeEarnError({ code: 'EARN_GAS_INSUFFICIENT', details: {} }, en))
      .toBe('Insufficient NEAR for gas (Available: 0.0000 NEAR)');
  });

  it('金额/合约/动作类错误带上 details 片段', () => {
    expect(describeEarnError({ code: 'EARN_AMOUNT_INVALID' }, zh)).toBe('数量必须大于 0');
    expect(describeEarnError({ code: 'EARN_AMOUNT_INVALID' }, zh, { amountMessage: '请输入有效的提取数量' }))
      .toBe('请输入有效的提取数量');
    expect(describeEarnError({ code: 'EARN_LST_UNSUPPORTED', details: { contractId: 'evil.near' } }, zh))
      .toBe('不支持的 NEAR 质押合约: evil.near');
    expect(describeEarnError({ code: 'EARN_LST_ACTION_UNSUPPORTED', details: { action: 'stake' } }, en))
      .toBe('Unsupported action: stake');
    expect(describeEarnError({ code: 'EARN_UNSTAKE_UNSUPPORTED' }, zh, { unsupportedMessage: '该池不支持一键退出' }))
      .toBe('该池不支持一键退出');
  });

  it('冷却剩余时间至少显示 1（不出现 0 小时/0 天）', () => {
    expect(describeEarnError({ code: 'EARN_COOLDOWN_ACTIVE', details: { remainHours: 0 } }, zh))
      .toBe('sUSDe 仍在冷却期中，预计约 1 小时后可领取 USDe');
    expect(describeEarnError({ code: 'EARN_COOLDOWN_ACTIVE', details: { remainHours: 5.4 } }, zh))
      .toBe('sUSDe 仍在冷却期中，预计约 5.4 小时后可领取 USDe'); // 与迁移前一致：原样带出小数
    expect(describeEarnError({ code: 'EARN_JUP_COOLDOWN', details: { remainDays: 12 } }, en))
      .toBe('JUP unstaking cooldown active (~12 days remaining)');
  });

  it('未知 code / 缺 code / 缺 t 一律返回 null（保留调用方原错误）', () => {
    expect(describeEarnError({ code: 'SOMETHING_ELSE' }, zh)).toBeNull();
    expect(describeEarnError(new Error('plain'), zh)).toBeNull();
    expect(describeEarnError(null, zh)).toBeNull();
    expect(describeEarnError({ code: 'EARN_AMOUNT_INVALID' }, null)).toBeNull();
  });
});

describe('旧分片真实接线：135 的错误映射来自 Domain（不是第二份表）', () => {
  it('不支持的 LST 合约 → 中文文案由 describeEarnError 生成', async () => {
    await expect(contracts.unstakeFromNearLst({ wallet: {}, contractId: 'evil.near' }))
      .rejects.toThrowError('不支持的 NEAR 质押合约: evil.near');
  });

  it('验证节点缺失 → 稳定文案（不再由旧层各自拼）', async () => {
    await expect(contracts.unstakeFromNearValidator({ wallet: {}, validatorId: '  ' }))
      .rejects.toThrowError('缺少验证节点合约地址');
    await expect(contracts.withdrawFromNearValidator({ wallet: null, validatorId: 'v.near' }))
      .rejects.toThrowError('钱包对象不可用');
  });
});
