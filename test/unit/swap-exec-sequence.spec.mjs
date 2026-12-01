import { describe, expect, it } from 'vitest';
import {
  planSwapExecSequence,
  createSwapExecJournal,
  planStageSweep,
  reconcileStageConservation,
  SWAP_TRANSIT_STAGES
} from '../../src/domain/swap/exec-sequence.mjs';

function catchError(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected the call to throw');
}

const HUB_QUOTE = {
  compositeType: 'SMART_HUB_ROUTE',
  stages: [
    { type: 'ORIGIN_DEX', chain: 'sol' },
    { type: 'BRIDGE_IN', originAsset: 'nep141:sol.omft.near' },
    { type: 'NEAR_SWAP', tokenIn: 'nep141:usdc', tokenOut: 'near:prl' },
    { type: 'BRIDGE_OUT', destinationAsset: 'prl:prl' }
  ]
};

describe('swap 执行序列（阶段划分与依赖顺序）', () => {
  it('智能路由按 origin_dex → bridge_in → near_swap → bridge_out 划分，并标注跨链移交点', () => {
    const plan = planSwapExecSequence({ quote: HUB_QUOTE });
    expect(plan.kind).toBe('smart_hub');
    expect(plan.supported).toBe(true);
    expect(plan.stages.map((stage) => stage.key)).toEqual(['origin_dex', 'bridge_in', 'near_swap', 'bridge_out']);
    expect(plan.stages.map((stage) => stage.dependsOn)).toEqual([null, 'origin_dex', 'bridge_in', 'near_swap']);
    expect(plan.inTransitAfter.key).toBe('bridge_in');
    expect(SWAP_TRANSIT_STAGES).toContain(plan.inTransitAfter.key);
  });

  it('Arc 多段路由顺序固定：源链出金 → Base 中继 → Arc 兑换', () => {
    const plan = planSwapExecSequence({ quote: { compositeType: 'CROSS_CHAIN_TO_ARC_MAINNET' } });
    expect(plan.stages.map((stage) => stage.key)).toEqual(['origin_deposit', 'base_relay', 'arc_dex_swap']);
    expect(plan.inTransitAfter.key).toBe('origin_deposit');

    const arcOut = planSwapExecSequence({ quote: { compositeType: 'ARC_MAINNET_TO_CROSS_CHAIN' } });
    expect(arcOut.stages.map((stage) => stage.key)).toEqual(['arc_dex_swap', 'arc_relay', 'base_1click']);
    expect(arcOut.inTransitAfter.key).toBe('arc_relay');

    const evmToArc = planSwapExecSequence({ quote: { compositeType: 'EVM_TO_ARC_MAINNET' } });
    expect(evmToArc.stages.map((stage) => stage.key)).toEqual(['evm_bridge', 'arc_dex_swap']);
  });

  it('阶段顺序被调换或类型未知时，在任何链上调用之前就中止', () => {
    const swapped = catchError(() => planSwapExecSequence({
      quote: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_IN' }, { type: 'ORIGIN_DEX' }] }
    }));
    expect(swapped.code).toBe('SWAP_STAGE_OUT_OF_ORDER');
    expect(swapped.stageIndex).toBe(1);

    const unknownType = catchError(() => planSwapExecSequence({
      quote: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'MYSTERY_LEG' }] }
    }));
    expect(unknownType.code).toBe('SWAP_STAGE_UNSUPPORTED');
    expect(unknownType.stageIndex).toBe(0);

    const empty = catchError(() => planSwapExecSequence({ quote: { compositeType: 'SMART_HUB_ROUTE', stages: [] } }));
    expect(empty.code).toBe('SWAP_STAGE_UNKNOWN');
  });

  it('未知复合路由按单段源链转出处理（supported=false），直连 1Click 也是单段', () => {
    const other = planSwapExecSequence({ quote: { compositeType: 'SOMETHING_NEW' } });
    expect(other.kind).toBe('composite_other');
    expect(other.supported).toBe(false);
    expect(other.stages.map((stage) => stage.key)).toEqual(['origin_deposit']);

    const direct = planSwapExecSequence({ quote: { routeSource: 'NEAR_INTENTS_1CLICK' } });
    expect(direct.kind).toBe('direct_1click');
    expect(direct.supported).toBe(true);
  });
});

describe('swap 执行日志（顺序、中止、已完成段不重放）', () => {
  it('按序推进时才允许进入下一段', () => {
    const journal = createSwapExecJournal({ stages: ['origin_deposit', 'bridge_in', 'near_swap'] });
    journal.mark(0, 'active');
    journal.mark(0, 'done', { txHash: '0xaaa', chain: 'base' });
    journal.mark(1, 'active');
    const snap = journal.mark(1, 'done');
    expect(snap.nextIndex).toBe(2);
    expect(snap.stages[0]).toMatchObject({ key: 'origin_deposit', status: 'done', txHash: '0xaaa', chain: 'base' });
    expect(snap.aborted).toBeNull();
  });

  it('已完成的段重放会被拒绝，侧记（side effect 计数器）不会被再次触发', () => {
    const journal = createSwapExecJournal({ stages: ['origin_deposit', 'bridge_in'] });
    const executions = { origin_deposit: 0, bridge_in: 0 };
    const run = (index, key) => {
      journal.mark(index, 'active');
      executions[key] += 1;
      journal.mark(index, 'done');
    };
    run(0, 'origin_deposit');
    expect(catchError(() => journal.mark(0, 'active')).code).toBe('SWAP_STAGE_REPLAY');
    expect(catchError(() => journal.mark(0, 'done')).code).toBe('SWAP_STAGE_REPLAY');
    expect(executions.origin_deposit).toBe(1);
    expect(executions.bridge_in).toBe(0);
  });

  it('跳段直接被拒（不能先跑 bridge_in 再补 origin_deposit）', () => {
    const journal = createSwapExecJournal({ stages: ['origin_deposit', 'bridge_in'] });
    const skip = catchError(() => journal.mark(1, 'active'));
    expect(skip).toMatchObject({ code: 'SWAP_STAGE_OUT_OF_ORDER', expectedIndex: 0, stageKey: 'bridge_in' });
    expect(journal.canRun(0)).toBe(true);
    expect(journal.canRun(1)).toBe(false);
  });

  it('任一段失败后永久中止：后续段一律 blocked，日志记录失败阶段', () => {
    const journal = createSwapExecJournal({ stages: ['origin_deposit', 'bridge_in', 'near_swap'] });
    journal.mark(0, 'active');
    journal.mark(0, 'done', { txHash: '0xaaa' });
    const failedSnap = journal.fail(1, 'bridge quote failed');
    expect(failedSnap.aborted).toEqual({ index: 1, key: 'bridge_in', error: 'bridge quote failed' });
    const snap = journal.snapshot();
    expect(snap.aborted).toEqual({ index: 1, key: 'bridge_in', error: 'bridge quote failed' });
    expect(snap.stages[1].status).toBe('error');
    expect(catchError(() => journal.mark(2, 'active')).code).toBe('SWAP_STAGE_BLOCKED_AFTER_ABORT');
    expect(journal.canRun(2)).toBe(false);
  });

  it('未知索引（步数与计划不一致）立即报错，不静默吞掉', () => {
    const journal = createSwapExecJournal({ stages: ['stage_0'] });
    expect(catchError(() => journal.mark(1, 'active'))).toMatchObject({ code: 'SWAP_STAGE_UNKNOWN', stageCount: 1 });
    const padded = createSwapExecJournal({ stages: ['stage_0'], minStages: 3 });
    expect(catchError(() => padded.mark(2, 'active')).code).toBe('SWAP_STAGE_OUT_OF_ORDER');
  });
});

describe('阶段金额守恒（发送 + 留存 = 预期增量）', () => {
  it('已知答案：增量 150000、预期 200000 → 发送 150000，留存 50000', () => {
    const sweep = planStageSweep({ preRaw: '5000000', postRaw: '5150000', expectedRaw: '200000' });
    expect(sweep).toMatchObject({ ok: true, sendRaw: '150000', expectedRaw: '200000', retainedRaw: '50000', deltaRaw: '150000' });
  });

  it('增量超过预期时只发送预期额度，多余部分留在账户（不重复发送）', () => {
    const sweep = planStageSweep({ preRaw: '1000', postRaw: '9000', expectedRaw: '2500' });
    expect(sweep).toMatchObject({ ok: true, sendRaw: '2500', retainedRaw: '0', deltaRaw: '8000' });
  });

  it('阶段快照缺失时按预期全额发送；增量为零或为负一律失败', () => {
    expect(planStageSweep({ preRaw: null, postRaw: null, expectedRaw: '777' }))
      .toMatchObject({ ok: true, sendRaw: '777', retainedRaw: '0' });
    expect(planStageSweep({ preRaw: '100', postRaw: '100', expectedRaw: '50' }))
      .toMatchObject({ ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', sendRaw: '0' });
    expect(planStageSweep({ preRaw: '100', postRaw: '90', expectedRaw: '50' }))
      .toMatchObject({ ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED' });
  });

  it('发送 + 费用超过预期被判超额，负数/不可解析输入被判无效', () => {
    expect(reconcileStageConservation({ expectedRaw: '1000', sentRaw: '997', feeRaw: '3' }))
      .toMatchObject({ ok: true, retainedRaw: '0' });
    expect(reconcileStageConservation({ expectedRaw: '1000', sentRaw: '1001', feeRaw: '0' }))
      .toMatchObject({ ok: false, code: 'SWAP_AMOUNT_OVERSPEND', overspendRaw: '1' });
    expect(reconcileStageConservation({ expectedRaw: 1000n, sentRaw: 900n, feeRaw: '50' }))
      .toMatchObject({ ok: true, retainedRaw: '50' });
    expect(reconcileStageConservation({ expectedRaw: '1000', sentRaw: '-1', feeRaw: '0' }))
      .toMatchObject({ ok: false, code: 'SWAP_AMOUNT_INVALID' });
    expect(reconcileStageConservation({ expectedRaw: 'not-a-number', sentRaw: '1' }))
      .toMatchObject({ ok: false, code: 'SWAP_AMOUNT_INVALID' });
  });
});
