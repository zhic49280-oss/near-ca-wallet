import { describe, it, expect } from 'vitest';
import { buildHubCombinations, buildHubStages, isDirectHubBridge } from '../../src/domain/swap/smart-hub.mjs';

const USDC = { contract: 'nep141:usdc.near', asset: 'nep141:usdc.near', decimals: 6, symbol: 'USDC' };
const WNEAR = { contract: 'nep141:wrap.near', asset: 'nep141:wrap.near', decimals: 24, symbol: 'wNEAR' };

describe('smart-hub 组合剪枝：同币跨链必须保留直桥组合', () => {
  it('入口资产与出口资产相同时，同枢纽组合必须保留（直桥，不是 round trip）', () => {
    const combos = buildHubCombinations({
      entries: [{ ...USDC, bridgeIn: { amountOut: '1000000' } }],
      exits: [{ ...USDC, isFinal: false }],
      fromBc: 'base',
      // 关键：两侧资产 id 完全一致（链中立写法）时，旧条件会把直桥剪掉
      bridgeInOriginAsset: 'usdc',
      bridgeOutDestAsset: 'usdc',
      maxCombos: 6
    });
    expect(combos.length).toBe(1);
    expect(combos[0].e.contract).toBe(USDC.contract);
    expect(combos[0].x.contract).toBe(USDC.contract);
  });

  it('直桥候选经 buildHubStages 只产出 BRIDGE_IN/BRIDGE_OUT，不插 NEAR_SWAP', () => {
    const e = { ...USDC, bridgeIn: { amountOut: '1000000' } };
    const x = { ...USDC, isFinal: false };
    const stages = buildHubStages({
      best: { e, x, midOut: '1000000', bridgeOut: { amountOut: '999000' }, swapQ: null },
      fromBc: 'base',
      toBc: 'arb',
      bridgeInOriginAsset: 'nep141:usdc.base',
      bridgeOutDestAsset: 'nep141:usdc.arb',
      bridgeOutRecipient: '0xabc'
    });
    const types = stages.map((s) => s.type);
    expect(types).not.toContain('NEAR_SWAP');
    expect(types).toEqual(['BRIDGE_IN', 'BRIDGE_OUT']);
  });

  it('不同资产仍生成两腿组合（经 NEAR 内部兑换）', () => {
    const combos = buildHubCombinations({
      entries: [{ ...USDC, bridgeIn: { amountOut: '1000000' } }, { ...WNEAR, bridgeIn: { amountOut: '1' } }],
      exits: [{ ...USDC, isFinal: false }],
      fromBc: 'base',
      bridgeInOriginAsset: 'nep141:usdc.base',
      bridgeOutDestAsset: 'nep141:usdc.arb',
      maxCombos: 6
    });
    expect(combos.length).toBe(2);
  });

  it('终态出口无条件保留（即便是同资产）', () => {
    const combos = buildHubCombinations({
      entries: [{ ...USDC, bridgeIn: { amountOut: '1000000' } }],
      exits: [{ ...USDC, isFinal: true }],
      fromBc: 'base',
      bridgeInOriginAsset: 'a',
      bridgeOutDestAsset: 'b',
      maxCombos: 6
    });
    expect(combos.length).toBe(1);
  });

  it('完全重复的 (entry, exit) 对只保留一份', () => {
    const e = { ...USDC, bridgeIn: { amountOut: '1' } };
    const x = { ...USDC, isFinal: false };
    const combos = buildHubCombinations({
      entries: [e, e], exits: [x, x], fromBc: 'base',
      bridgeInOriginAsset: 'a', bridgeOutDestAsset: 'b', maxCombos: 10
    });
    expect(combos.length).toBe(1);
  });

  it('isDirectHubBridge 对同枢纽候选返回 true（该函数不应再是死代码）', () => {
    const best = { e: { ...USDC, bridgeIn: { amountOut: '1' } }, x: { ...USDC }, swapQ: null, bridgeOut: null, destDexQ: null };
    expect(isDirectHubBridge(best)).toBe(true);
  });
});
