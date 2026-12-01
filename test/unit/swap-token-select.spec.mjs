// Domain 纯函数 · 换币（选择器）状态补丁：swap 与 limit 两条链路
// 红线（AGENTS §4）：切币必须清空金额与旧报价，禁止跨币种残留。
import { describe, it, expect } from 'vitest';
import { planSwapTokenSelect, buildSwapQuoteClearedPatch } from '../../src/domain/swap/form-state.mjs';
import { planLimitTokenSelect, buildLimitTokenSelectClearedPatch } from '../../src/domain/limit/token-select.mjs';

const NEAR_ID = 'nep141:wrap.near';
const SOL_ID = 'nep141:sol.omft.near';

describe('Domain · planSwapTokenSelect', () => {
  it('切源币：写入源币并必清金额 + 旧报价 + Max 快照', () => {
    const plan = planSwapTokenSelect({
      side: 'from',
      assetId: SOL_ID,
      swapState: { fromAssetId: NEAR_ID, toAssetId: 'nep141:usdc', amountIn: '12', quoteData: { out: 5 }, _isMaxSweep: true, _maxSweepAssetId: NEAR_ID, _maxSweepAmount: '12' }
    });
    expect(plan.ok).toBe(true);
    expect(plan.nextFromAssetId).toBe(SOL_ID);
    expect(plan.nextToAssetId).toBe('nep141:usdc');
    expect(plan.amountCleared).toBe(true);
    expect(plan.domIds).toEqual(['swap-amount-in']);
    expect(plan.patch.amountIn).toBe('');
    expect(plan.patch.quoteData).toBeNull();
    expect(plan.patch.amountOut).toBe('');
    expect(plan.patch.rateInverted).toBe(false);
    expect(plan.patch._isMaxSweep).toBe(false);
    expect(plan.patch._quoting).toBe(false);
  });

  it('切源币且正是当前目标币：目标币回退为旧源币（自动翻转）', () => {
    const plan = planSwapTokenSelect({
      side: 'from',
      assetId: SOL_ID,
      swapState: { fromAssetId: NEAR_ID, toAssetId: SOL_ID, amountIn: '1' }
    });
    expect(plan.nextFromAssetId).toBe(SOL_ID);
    expect(plan.nextToAssetId).toBe(NEAR_ID);
    expect(plan.patch.amountIn).toBe('');
  });

  it('切目标币（非翻转）：保留金额但清收款地址与旧报价', () => {
    const plan = planSwapTokenSelect({
      side: 'to',
      assetId: 'nep141:usdc',
      swapState: { fromAssetId: NEAR_ID, toAssetId: SOL_ID, amountIn: '7', recipientAddress: 'bob.near', quoteData: { out: 1 } }
    });
    expect(plan.nextToAssetId).toBe('nep141:usdc');
    expect(plan.nextFromAssetId).toBe(NEAR_ID);
    expect(plan.amountCleared).toBe(false);
    expect(plan.domIds).toEqual([]);
    expect(plan.patch.recipientAddress).toBe('');
    expect(plan.patch.quoteData).toBeNull();
    expect('amountIn' in plan.patch).toBe(false);
  });

  it('切目标币且正是当前源币：下移到目标侧并清金额', () => {
    const plan = planSwapTokenSelect({
      side: 'to',
      assetId: NEAR_ID,
      swapState: { fromAssetId: NEAR_ID, toAssetId: SOL_ID, amountIn: '7' }
    });
    expect(plan.nextFromAssetId).toBe(SOL_ID);
    expect(plan.nextToAssetId).toBe(NEAR_ID);
    expect(plan.amountCleared).toBe(true);
    expect(plan.domIds).toEqual(['swap-amount-in']);
    expect(plan.patch.amountIn).toBe('');
    expect(plan.patch.recipientAddress).toBe('');
  });

  it('空 assetId 一律拒绝，不产出补丁（不静默切到空币）', () => {
    const plan = planSwapTokenSelect({ side: 'from', assetId: '', swapState: { fromAssetId: NEAR_ID, toAssetId: SOL_ID } });
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('SWAP_TOKEN_SELECT_EMPTY');
    expect(plan.patch).toEqual({});
    expect(plan.domIds).toEqual([]);
  });

  it('quote 清空补丁与既有 buildSwapQuoteClearedPatch 保持一致（单一来源）', () => {
    const plan = planSwapTokenSelect({ side: 'from', assetId: SOL_ID, swapState: { fromAssetId: NEAR_ID, toAssetId: 'x' } });
    for (const [k, v] of Object.entries(buildSwapQuoteClearedPatch())) {
      expect(plan.patch[k]).toEqual(v);
    }
  });
});

describe('Domain · planLimitTokenSelect', () => {
  const base = { sellContract: 'wrap.near', buyContract: 'usdc.near', amountIn: '5', targetRate: '1.1', poolInfo: { id: 7 }, evmAllowanceFailed: true, solUnavailable: true, errorMsg: 'stale' };

  it('切卖出币且正是当前买入币：买入币回退，清金额 + 目标价 + 派生缓存', () => {
    const plan = planLimitTokenSelect({ side: 'from', assetId: 'usdc.near', limitState: base });
    expect(plan.ok).toBe(true);
    expect(plan.sellContract).toBe('usdc.near');
    expect(plan.buyContract).toBe('wrap.near');
    expect(plan.domIds).toEqual(['limit-amount-in', 'limit-target-rate']);
    expect(plan.defaults.amountIn).toBe('');
    expect(plan.defaults.targetRate).toBe('');
    expect(plan.defaults.poolInfo).toBeNull();
    expect(plan.defaults.evmAllowanceFailed).toBe(false);
    expect(plan.defaults.solUnavailable).toBe(false);
    expect(plan.defaults.errorMsg).toBe('');
  });

  it('切买入币（非翻转）：只清目标价，不动金额与卖出币', () => {
    const plan = planLimitTokenSelect({ side: 'to', assetId: 'dai.near', limitState: base });
    expect(plan.sellContract).toBe('wrap.near');
    expect(plan.buyContract).toBe('dai.near');
    expect(plan.domIds).toEqual(['limit-target-rate']);
    expect('amountIn' in plan.defaults).toBe(false);
    expect(plan.defaults.targetRate).toBe('');
  });

  it('切买入币且正是当前卖出币：卖出币回退为旧买入币，并清金额', () => {
    const plan = planLimitTokenSelect({ side: 'to', assetId: 'wrap.near', limitState: base });
    expect(plan.sellContract).toBe('usdc.near');
    expect(plan.buyContract).toBe('wrap.near');
    expect(plan.domIds).toEqual(['limit-amount-in', 'limit-target-rate']);
    expect(plan.defaults.amountIn).toBe('');
  });

  it('空 assetId 拒绝且不清空表单', () => {
    const plan = planLimitTokenSelect({ side: 'from', assetId: '', limitState: base });
    expect(plan.ok).toBe(false);
    expect(plan.domIds).toEqual([]);
    expect(plan.defaults).toEqual({});
  });

  it('派生缓存清单是唯一来源（与 buildLimitTokenSelectClearedPatch 一致）', () => {
    const cleared = buildLimitTokenSelectClearedPatch();
    const plan = planLimitTokenSelect({ side: 'from', assetId: 'x', limitState: base });
    for (const [k, v] of Object.entries(cleared)) {
      expect(plan.defaults[k]).toEqual(v);
    }
  });
});
