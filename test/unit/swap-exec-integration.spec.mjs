import { describe, expect, it } from 'vitest';
import { planSwapExecSequence, createSwapExecJournal, planStageSweep } from '../../src/domain/swap/exec-sequence.mjs';
import { decideSwapOrderPolling } from '../../src/domain/swap/exec-order.mjs';

// 用真实的 plan/journal/sweep/polling 跑一遍多段执行循环，模拟旧分片 advanceStep 的调用顺序。
// 旧分片里每次链上调用前 mark('active')、拿到 txHash 后 mark('done')，失败时 fail(idx, msg)。

const QUOTE = {
  compositeType: 'SMART_HUB_ROUTE',
  stages: [
    { type: 'ORIGIN_DEX', chain: 'sol' },
    { type: 'BRIDGE_IN', originAsset: 'nep141:sol.omft.near' },
    { type: 'NEAR_SWAP', tokenIn: 'nep141:usdc', tokenOut: 'near:prl' }
  ]
};

function makeRunner({ failAt = -1, balances = {} } = {}) {
  const plan = planSwapExecSequence({ quote: QUOTE });
  const journal = createSwapExecJournal({ stages: plan.stages.map((stage) => stage.key), minStages: 1 });
  const calls = [];
  const executeStage = (index, expectedRaw, view = {}) => {
    const stage = plan.stages[index];
    journal.mark(index, 'active');
    calls.push(stage.key);
    if (index === failAt) {
      journal.fail(index, `stage ${stage.key} failed`);
      const err = new Error(`stage ${stage.key} failed`);
      err.code = 'SWAP_STAGE_FAILED';
      throw err;
    }
    // 阶段余额增量：pre/post 从 balances 读，缺失时按 expected 全额。
    const sweep = planStageSweep({
      preRaw: view.preRaw === undefined ? null : view.preRaw,
      postRaw: view.postRaw === undefined ? null : view.postRaw,
      expectedRaw
    });
    if (!sweep.ok) {
      journal.fail(index, sweep.code);
      throw new Error(sweep.code);
    }
    journal.mark(index, 'done', { txHash: `0x${stage.key}`, chain: view.chain || 'near' });
    return sweep;
  };
  return { plan, journal, calls, executeStage };
}

describe('多段兑换执行闭环（顺序 / 中止 / 不重放 / 轮询停止）', () => {
  it('三段全部成功：调用顺序与计划一致，阶段金额逐段守恒', () => {
    const runner = makeRunner();
    const first = runner.executeStage(0, '1000000', { preRaw: '5000', postRaw: '1005000', chain: 'sol' });
    expect(first).toMatchObject({ ok: true, sendRaw: '1000000' });
    const second = runner.executeStage(1, String(first.sendRaw || '1000000'));
    const third = runner.executeStage(2, String(second.sendRaw || '1000000'));

    expect(runner.calls).toEqual(['origin_dex', 'bridge_in', 'near_swap']);
    expect(third.ok).toBe(true);
    expect(runner.journal.snapshot().nextIndex).toBe(-1);
    expect(runner.journal.snapshot().aborted).toBeNull();

    const order = { walletId: 'w', depositAddress: '0xdep', status: 'PENDING_DEPOSIT' };
    expect(decideSwapOrderPolling(order).poll).toBe(true);
    const settled = { ...order, status: 'SUCCESS' };
    expect(decideSwapOrderPolling(settled).poll).toBe(false);
  });

  it('第二段失败：第三段永不执行，第一段不重放（重放直接报错且不触发链上调用）', () => {
    const runner = makeRunner({ failAt: 1 });
    runner.executeStage(0, '1000000');
    expect(() => runner.executeStage(1, '1000000')).toThrowError();
    expect(() => runner.executeStage(2, '1000000')).toThrowError();
    expect(runner.calls).toEqual(['origin_dex', 'bridge_in']);

    const replayCalls = runner.calls.length;
    let replayError = null;
    try {
      runner.journal.mark(0, 'active');
    } catch (err) {
      replayError = err;
    }
    expect(replayError && replayError.code).toBe('SWAP_STAGE_REPLAY');
    expect(runner.calls.length).toBe(replayCalls);
    expect(runner.journal.snapshot().aborted).toMatchObject({ key: 'bridge_in', error: 'stage bridge_in failed' });

    // 第一段已成交但后续失败 → 订单停在本阶段、不再自动轮询，等待手动续跑。
    const order = {
      walletId: 'w',
      depositAddress: '0xorigin',
      status: 'SUCCESS',
      followUpFailed: true,
      followUpBridgeOut: { recipient: 'alice.near', expectedInRaw: '1000000' }
    };
    expect(decideSwapOrderPolling(order)).toMatchObject({ poll: false, reason: 'terminal' });
  });

  it('阶段余额未增加时判定失败并中止后续段（不会把同一笔增量当成新余额再发一次）', () => {
    const runner = makeRunner();
    runner.executeStage(0, '1000000');
    let error = null;
    try {
      runner.executeStage(1, '1000000', { preRaw: '900000', postRaw: '900000' });
    } catch (err) {
      error = err;
    }
    expect(error && error.message).toBe('SWAP_STAGE_BALANCE_UNCHANGED');
    expect(() => runner.executeStage(2, '1000000')).toThrowError();
    expect(runner.calls).toEqual(['origin_dex', 'bridge_in']);
    expect(runner.journal.snapshot().stages[1].status).toBe('error');
  });

  it('金额守恒：增量小于预期时只发送实际增量，留存部分不会进入下一段', () => {
    const runner = makeRunner();
    const sweep = runner.executeStage(0, '1000000', { preRaw: '300000', postRaw: '900000' });
    expect(sweep).toMatchObject({ ok: true, sendRaw: '600000', retainedRaw: '400000' });
    const next = runner.executeStage(1, sweep.sendRaw);
    expect(next).toMatchObject({ ok: true, sendRaw: '600000' });
  });
});
