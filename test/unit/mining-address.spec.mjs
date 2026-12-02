import { describe, it, expect } from 'vitest';
import { cleanMinerAddress, validatePearlAddress } from '../../src/chains/pearl/mining-address.mjs';

const VALID = 'prl1pr6yuq8u2r95wjzzgpdy8cpnncpl7l8zgy6x5q0367pnc53s2famqg7pt74';

describe('Chains · Pearl 矿工地址清洗/校验', () => {
  it('清洗 solo: 前缀与 :worker / /worker 后缀，保留大小写', () => {
    expect(cleanMinerAddress(`solo:${VALID}:rig-01`)).toBe(VALID);
    expect(cleanMinerAddress(`  ${VALID}/rig`)).toBe(VALID);
    expect(cleanMinerAddress(null)).toBe('');
    expect(cleanMinerAddress(123)).toBe('');
  });

  it('已知 prl1p Taproot 地址有效并返回解码结果', () => {
    const res = validatePearlAddress(VALID);
    expect(res.valid).toBe(true);
    expect(res.decoded.hrp).toBe('prl');
    expect(res.decoded.witnessVersion).toBe(1);
    expect(res.decoded.programBytes).toHaveLength(32);
  });

  it('带 worker 后缀的地址先清洗再校验（不误判混合大小写）', () => {
    expect(validatePearlAddress(`solo:${VALID}:worker`).valid).toBe(true);
  });

  it('空输入文案与旧实现一致；非法地址不泄露 HRP/witness 术语', () => {
    expect(validatePearlAddress('')).toEqual({ valid: false, error: 'Pearl address is empty' });
    const bad = validatePearlAddress('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    expect(bad.valid).toBe(false);
    expect(/HRP|witness/i.test(bad.error)).toBe(false);
    expect(validatePearlAddress(`${VALID.slice(0, -1)}5`).valid).toBe(false);
  });
});
