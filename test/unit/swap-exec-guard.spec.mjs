import { describe, expect, it } from 'vitest';
import {
  SWAP_EXEC_CODES,
  describeSwapExecError,
  requireSwapTxHash,
  requireBridgeDeposit
} from '../../src/domain/swap/exec-guard.mjs';
import {
  planSwapExecSequence,
  resolveExecStageKeys,
  createSwapExecJournal
} from '../../src/domain/swap/exec-sequence.mjs';
import {
  planOriginDeposit,
  planOriginDepositDispatch
} from '../../src/domain/swap/origin-deposit.mjs';
import { planBridgeStageAmount } from '../../src/domain/swap/stage-amount.mjs';
import { buildSwapActivityRecord } from '../../src/domain/swap/execution.mjs';

// 真实行为测试：120 分片下沉到 Domain 的执行阶段准入（txHash 终态 / 桥订单准入 / 阶段 key 口径 /
// 转出端口可用性 / 阶段金额预留 / 活动记录载荷）。断言的都是运行结果，不读源码文本。

function catchError(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected the call to throw');
}

const t = (zh, en) => en;
const tZh = (zh) => zh;

const HUB_QUOTE = {
  compositeType: 'SMART_HUB_ROUTE',
  stages: [
    { type: 'BRIDGE_IN', originAsset: 'nep141:eth.omft.near' },
    { type: 'NEAR_SWAP', tokenIn: 'nep141:usdc', tokenOut: 'near:prl' },
    { type: 'BRIDGE_OUT', destinationAsset: 'prl:prl' }
  ]
};

describe('广播结果终态判定（txHash 缺失不得当成功）', () => {
  it('有 txHash 时原样返回，并去掉首尾空白', () => {
    expect(requireSwapTxHash({ ok: true, txHash: '  0xabc  ' })).toBe('0xabc');
    expect(requireSwapTxHash({ txHash: 'near-tx-hash-1' })).toBe('near-tx-hash-1');
  });

  it('空 txHash / 空结果 / undefined 一律抛 SWAP_TX_HASH_MISSING，并带阶段索引', () => {
    const missingHash = catchError(() => requireSwapTxHash({ ok: true, txHash: '' }, { t, stageKey: 'bridge_in' }));
    expect(missingHash.code).toBe(SWAP_EXEC_CODES.TX_HASH_MISSING);
    expect(missingHash.code).toBe('SWAP_TX_HASH_MISSING');
    expect(missingHash.stageKey).toBe('bridge_in');
    expect(missingHash.message).toBe('Transfer failed. Please check balance and network.');

    expect(catchError(() => requireSwapTxHash(null)).code).toBe('SWAP_TX_HASH_MISSING');
    expect(catchError(() => requireSwapTxHash(undefined)).code).toBe('SWAP_TX_HASH_MISSING');
    expect(catchError(() => requireSwapTxHash({ txHash: '   ' })).code).toBe('SWAP_TX_HASH_MISSING');
  });

  it('文案跟随注入的 t：中文环境给旧分片逐字一致的中文', () => {
    const err = catchError(() => requireSwapTxHash({}, { t: tZh }));
    expect(err.message).toBe('转出失败，请检查余额与网络后重试');
  });
});

describe('桥订单准入（没有充值地址不得发源链交易）', () => {
  it('拿到充值地址时返回地址与 memo', () => {
    expect(requireBridgeDeposit({ ok: true, depositAddress: '0xdep', memo: 'm1' })).toEqual({ depositAddress: '0xdep', memo: 'm1' });
    expect(requireBridgeDeposit({ depositAddress: 'near-dep' })).toEqual({ depositAddress: 'near-dep', memo: null });
  });

  it('缺地址时抛 SWAP_BRIDGE_DEPOSIT_MISSING，并优先透出上游 error', () => {
    const upstream = catchError(() => requireBridgeDeposit({ ok: false, error: 'quote 403' }, { t }));
    expect(upstream.code).toBe(SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING);
    expect(upstream.code).toBe('SWAP_BRIDGE_DEPOSIT_MISSING');
    expect(upstream.message).toBe('quote 403');

    const fallback = catchError(() => requireBridgeDeposit({ ok: false }, { t }));
    expect(fallback.message).toBe('Failed to create Stage 1 cross-chain order');

    const stage2 = catchError(() => requireBridgeDeposit({ ok: false }, {
      t: tZh,
      stageKey: 'near_swap',
      zhMessage: '获取第二阶段跨链桥路由失败',
      enMessage: 'Failed to get Stage 2 bridge route'
    }));
    expect(stage2.message).toBe('获取第二阶段跨链桥路由失败');
    expect(stage2.stageKey).toBe('near_swap');
    expect(catchError(() => requireBridgeDeposit({ depositAddress: '  ' })).code).toBe('SWAP_BRIDGE_DEPOSIT_MISSING');
  });

  it('describeSwapExecError 覆盖已知 code 与未知 code', () => {
    expect(describeSwapExecError({ code: 'SWAP_TX_HASH_MISSING' }, t)).toBe('Transfer failed. Please check balance and network.');
    expect(describeSwapExecError({ code: 'SWAP_BRIDGE_DEPOSIT_MISSING' }, tZh)).toBe('创建第一阶段跨链订单失败');
    expect(describeSwapExecError({ code: 'OTHER', message: 'boom' }, t)).toBe('boom');
    expect(describeSwapExecError(null, t)).toBe('');
  });
});

describe('执行阶段序列（阶段 key 与步数兜底）', () => {
  it('3 阶段智能路由 → [bridge_in, near_swap, bridge_out]，顺序即依赖顺序', () => {
    const plan = planSwapExecSequence({ quote: HUB_QUOTE });
    expect(plan.stages.map((stage) => stage.key)).toEqual(['bridge_in', 'near_swap', 'bridge_out']);

    const resolved = resolveExecStageKeys({ quote: HUB_QUOTE, minSteps: 3, fallbackSteps: ['s0', 's1', 's2'] });
    expect(resolved.stages).toEqual(['bridge_in', 'near_swap', 'bridge_out']);
    expect(resolved.keys).toEqual(['bridge_in', 'near_swap', 'bridge_out']);
    expect(resolved.source).toBe('quote');
    expect(resolved.kind).toBe('smart_hub');
  });

  it('报价阶段数少于展示步数时退回展示步，避免日志索引越界', () => {
    const direct = resolveExecStageKeys({ quote: {}, minSteps: 0, fallbackSteps: [] });
    expect(direct.stages).toEqual(['origin_deposit']);
    expect(direct.kind).toBe('direct_1click');

    const short = resolveExecStageKeys({ quote: {}, minSteps: 2, fallbackSteps: ['step_a', 'step_b'] });
    expect(short.stages).toEqual(['step_a', 'step_b']);
    expect(short.source).toBe('fallback');
  });

  it('未知阶段 / 顺序错乱在发网络前抛稳定错误码', () => {
    const unknown = catchError(() => resolveExecStageKeys({
      quote: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_IN' }, { type: 'TELEPORT' }] }
    }));
    expect(unknown.code).toBe('SWAP_STAGE_UNSUPPORTED');
    expect(unknown.stageIndex).toBe(1);

    const outOfOrder = catchError(() => resolveExecStageKeys({
      quote: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'NEAR_SWAP' }, { type: 'BRIDGE_IN' }] }
    }));
    expect(outOfOrder.code).toBe('SWAP_STAGE_OUT_OF_ORDER');

    const empty = catchError(() => resolveExecStageKeys({ quote: { compositeType: 'SMART_HUB_ROUTE', stages: [] } }));
    expect(empty.code).toBe('SWAP_STAGE_UNKNOWN');
  });

  it('第 2 阶段失败后第 3 阶段不得继续（失败传播 + 中止态）', () => {
    const resolved = resolveExecStageKeys({ quote: HUB_QUOTE, minSteps: 3, fallbackSteps: [] });
    const journal = createSwapExecJournal({ stages: resolved.stages });
    const executed = [];
    const runStage = (index, call) => {
      journal.mark(index, 'active');
      executed.push(resolved.stages[index]);
      let result;
      try {
        result = call();
      } catch (err) {
        journal.fail(index, err.message);
        throw err;
      }
      journal.mark(index, 'done', { txHash: '0xdone' });
      return result;
    };

    runStage(0, () => requireSwapTxHash({ txHash: '0xstage1' }, { t }));
    const stage2Error = catchError(() => runStage(1, () => requireSwapTxHash({ ok: false }, { t, stageKey: 'near_swap' })));
    expect(stage2Error.code).toBe('SWAP_TX_HASH_MISSING');

    expect(executed).toEqual(['bridge_in', 'near_swap']);
    expect(journal.snapshot().aborted).toMatchObject({ index: 1, key: 'near_swap' });
    expect(journal.canRun(2)).toBe(false);
    const blocked = catchError(() => journal.mark(2, 'active'));
    expect(blocked.code).toBe('SWAP_STAGE_BLOCKED_AFTER_ABORT');
    expect(executed).toEqual(['bridge_in', 'near_swap']);
  });
});

describe('转出端口可用性（缺端口不得假执行）', () => {
  it('planOriginDeposit 的 kind 与 dispatch 判定一致：已接通才放行', () => {
    const evmToken = { blockchain: 'base', symbol: 'USDC', contractAddress: '0xusdc', decimals: 6 };
    const plan = planOriginDeposit({ fromToken: evmToken, evmChainKeys: ['base', 'eth'] });
    expect(plan.kind).toBe('evm');
    expect(planOriginDepositDispatch({ kind: plan.kind, chain: 'base', hasRunner: true, hasNearNep141Transfer: true, evmChainKeys: ['base', 'eth'] }))
      .toMatchObject({ available: true, code: null, reason: null });
  });

  it('EVM 链未注册 / near_nep141 端口缺失 / 未知 kind 都判不可用并给原因', () => {
    expect(planOriginDepositDispatch({ kind: 'evm', chain: 'zeta', hasRunner: true, evmChainKeys: ['base', 'eth'] }))
      .toMatchObject({ available: false, code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED', reason: 'evm_chain_unsupported' });
    expect(planOriginDepositDispatch({ kind: 'near_nep141', chain: 'near', hasRunner: true, hasNearNep141Transfer: false }))
      .toMatchObject({ available: false, reason: 'near_nep141_runner_missing' });
    expect(planOriginDepositDispatch({ kind: 'near_native', chain: 'near', hasRunner: false }))
      .toMatchObject({ available: false, reason: 'runner_missing' });
    expect(planOriginDepositDispatch({ kind: 'unsupported', chain: 'zeta' }))
      .toMatchObject({ available: false, reason: 'unknown_kind' });
    expect(planOriginDepositDispatch()).toMatchObject({ available: false, code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED' });
  });
});

describe('跨链阶段入口金额（Gas 预留后的可发送量）', () => {
  it('源链兑换后的段：扣预留，预留吃满即失败', () => {
    const ok = planBridgeStageAmount({ stageAmtRaw: '1000', reserveRaw: '200', isPostOriginDex: true, amountIn: 0.000001 });
    expect(ok).toMatchObject({ ok: true, code: null, bridgeAmtRaw: '800', quoteAmtRaw: '800', reserveRaw: '200' });

    const short = planBridgeStageAmount({ stageAmtRaw: '200', reserveRaw: '200', isPostOriginDex: true, amountIn: 1 });
    expect(short).toMatchObject({ ok: false, code: 'SWAP_BRIDGE_AMOUNT_INSUFFICIENT', bridgeAmtRaw: '0' });
  });

  it('首段：用用户输入金额判 > 0，报价金额保留原阶段金额', () => {
    const first = planBridgeStageAmount({ stageAmtRaw: '1000000', reserveRaw: '2000', isPostOriginDex: false, amountIn: 1.5 });
    expect(first).toMatchObject({ ok: true, bridgeAmtRaw: '998000', quoteAmtRaw: '1000000' });

    expect(planBridgeStageAmount({ stageAmtRaw: '1000', reserveRaw: '10', amountIn: 0 }).ok).toBe(false);
    expect(planBridgeStageAmount({ stageAmtRaw: '1000', amountIn: Number.NaN }).ok).toBe(false);
    expect(planBridgeStageAmount({ stageAmtRaw: 'not-a-number', reserveRaw: '1', isPostOriginDex: true, amountIn: 1 }).ok).toBe(false);
  });
});

describe('兑换活动记录载荷（wallet.activityHistory 字段）', () => {
  it('标题统一 FROM ➔ TO，分段附 (Stage 1)，符号/链大小写归一', () => {
    expect(buildSwapActivityRecord({ fromSymbol: 'usdc', toSymbol: 'eth', chain: 'BASE', amount: 1.5, txHash: ' 0xaa ' })).toEqual({
      type: 'swap',
      symbol: 'USDC',
      toSymbol: 'ETH',
      chain: 'base',
      amount: 1.5,
      txHash: '0xaa',
      title: 'usdc ➔ eth'
    });
    expect(buildSwapActivityRecord({ fromSymbol: 'PRL', toSymbol: 'SOL', chain: 'sol', amount: 2, txHash: 'sig', stageLabel: 'Stage 1' }).title)
      .toBe('PRL ➔ SOL (Stage 1)');
  });

  it('金额非法时给 null，不伪造 0', () => {
    expect(buildSwapActivityRecord({ fromSymbol: 'a', toSymbol: 'b', amount: undefined }).amount).toBeNull();
    expect(buildSwapActivityRecord({ fromSymbol: 'a', toSymbol: 'b', amount: 'x' }).amount).toBeNull();
    expect(buildSwapActivityRecord({ fromSymbol: 'a', toSymbol: 'b', amount: '0.25' }).amount).toBe(0.25);
  });
});
