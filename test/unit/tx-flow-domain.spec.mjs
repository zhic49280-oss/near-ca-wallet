// Domain · tx-flow 弹窗状态机 / 步骤条终态守卫 / 兑换预览计划（真调用断言）。
import { describe, it, expect } from 'vitest';
import * as txFlow from '../../src/domain/wallet/tx-flow.mjs';
import { buildSwapTxFlowPlan } from '../../src/domain/wallet/tx-flow-plan.mjs';

const MODES = txFlow.TX_FLOW_MODES;
const zh = (z) => z;

function stepper(title = 'T', steps = [{ title: 's1' }, { title: 's2' }]) {
  return txFlow.createTxFlowStepperState({ title, steps });
}

describe('tx-flow · 链名与金额格式化', () => {
  it('已知链给展示名，未知链大写原样，空值 --', () => {
    expect(txFlow.resolveTxFlowChainName('near')).toBe('NEAR');
    expect(txFlow.resolveTxFlowChainName('HOOD')).toBe('Robinhood Chain');
    expect(txFlow.resolveTxFlowChainName('hype')).toBe('Hyperliquid');
    expect(txFlow.resolveTxFlowChainName('foo')).toBe('FOO');
    expect(txFlow.resolveTxFlowChainName('')).toBe('--');
    expect(txFlow.resolveTxFlowChainName(undefined)).toBe('--');
  });

  it('USD/金额格式化保留旧口径（0/NaN 不伪造）', () => {
    expect(txFlow.formatTxFlowUsd(12.345)).toBe('≈ $12.35');
    expect(txFlow.formatTxFlowUsd(0.004)).toBe('≈ $0.0040');
    expect(txFlow.formatTxFlowUsd(0)).toBe('');
    expect(txFlow.formatTxFlowUsd('abc')).toBe('');
    expect(txFlow.formatTxFlowNum(1234.567)).toBe('1234.57');
    expect(txFlow.formatTxFlowNum(4.95)).toBe('4.95');
    expect(txFlow.formatTxFlowNum(0.0001234)).toBe('0.000123');
    expect(txFlow.formatTxFlowNum(0)).toBe('--');
    expect(txFlow.formatTxFlowNum(NaN)).toBe('--');
  });
});

describe('tx-flow · 弹窗模式状态机', () => {
  it('关闭 → 预览 → 步骤条 → 终态 → 关闭', () => {
    let state = txFlow.createTxFlowState();
    expect(state.mode).toBe(MODES.CLOSED);
    state = txFlow.transitionTxFlow(state, 'open_preview');
    expect(state.mode).toBe(MODES.PREVIEW);
    state = txFlow.transitionTxFlow(state, 'start_stepper');
    expect(state.mode).toBe(MODES.STEPPER);
    expect(txFlow.isTxFlowBusy(state)).toBe(true);
    state = txFlow.transitionTxFlow(state, 'finish_stepper');
    expect(state.mode).toBe(MODES.STEPPER_FINISHED);
    expect(txFlow.isTxFlowBusy(state)).toBe(false);
    state = txFlow.transitionTxFlow(state, 'close');
    expect(state.mode).toBe(MODES.CLOSED);
  });

  it('终态后可以再开新预览/新步骤条（上一笔已结束）', () => {
    let state = txFlow.transitionTxFlow(txFlow.createTxFlowState(), 'start_stepper');
    state = txFlow.transitionTxFlow(state, 'finish_stepper');
    expect(txFlow.transitionTxFlow(state, 'open_preview').mode).toBe(MODES.PREVIEW);
    expect(txFlow.transitionTxFlow(state, 'start_stepper').mode).toBe(MODES.STEPPER);
  });

  it('非法转换拒绝：执行中开预览 / 预览期收尾 / 未知动作 / 脏状态', () => {
    const running = txFlow.transitionTxFlow(txFlow.createTxFlowState(), 'start_stepper');
    const preview = txFlow.transitionTxFlow(txFlow.createTxFlowState(), 'open_preview');
    const cases = [
      [running, 'open_preview'],
      [preview, 'finish_stepper'],
      [txFlow.createTxFlowState(), 'finish_stepper'],
      [preview, 'bogus_action'],
      [{ mode: 'weird' }, 'close']
    ];
    for (const [state, action] of cases) {
      let err = null;
      try { txFlow.transitionTxFlow(state, action); } catch (e) { err = e; }
      expect(err, `${state && state.mode} -> ${action} 应被拒绝`).toBeTruthy();
      expect(err.code).toBe('TX_FLOW_ILLEGAL_TRANSITION');
      expect(err.action).toBe(action);
    }
  });

  it('关闭可从任意状态调用（幂等）', () => {
    for (const mode of [MODES.CLOSED, MODES.PREVIEW, MODES.STEPPER, MODES.STEPPER_FINISHED]) {
      expect(txFlow.transitionTxFlow({ mode }, 'close').mode).toBe(MODES.CLOSED);
    }
  });

  it('isTxFlowBusy 只在执行中为真', () => {
    expect(txFlow.isTxFlowBusy({ mode: MODES.STEPPER })).toBe(true);
    expect(txFlow.isTxFlowBusy({ mode: MODES.PREVIEW })).toBe(false);
    expect(txFlow.isTxFlowBusy(null)).toBe(false);
  });
});

describe('tx-flow · 步骤条状态与终态守卫', () => {
  it('步骤归一：缺省字段补空，status 默认 pending', () => {
    const s = stepper('标题', [{ title: 'a' }, { title: 'b', status: 'active', desc: 'd', chain: 'sol' }]);
    expect(s.title).toBe('标题');
    expect(s.steps[0]).toEqual({ title: 'a', desc: '', chain: '', status: 'pending', txHash: '', explorerUrl: '', error: '' });
    expect(s.steps[1]).toMatchObject({ status: 'active', desc: 'd', chain: 'sol' });
    expect(s.finished).toBe(false);
  });

  it('setStep 写入状态/哈希与 explorer 链接（不修改入参）', () => {
    const before = stepper();
    const after = txFlow.applyTxFlowStepUpdate(before, 0, 'done', { txHash: '0xabc', chain: 'eth' }, {
      getExplorerUrl: (chain, hash) => `https://${chain}.io/tx/${hash}`
    });
    expect(after.steps[0]).toMatchObject({ status: 'done', txHash: '0xabc', explorerUrl: 'https://eth.io/tx/0xabc' });
    expect(before.steps[0].status).toBe('pending');
    expect(after).not.toBe(before);
    expect(after.steps).not.toBe(before.steps);
  });

  it('显式 explorerUrl 优先于注入生成器；error 文本透传', () => {
    const after = txFlow.applyTxFlowStepUpdate(stepper(), 1, 'error', { txHash: '0x1', explorerUrl: 'https://x', error: 'boom' }, {
      getExplorerUrl: () => 'https://wrong'
    });
    expect(after.steps[1].explorerUrl).toBe('https://x');
    expect(after.steps[1].error).toBe('boom');
  });

  it('越界索引静默忽略（旧行为），未知 status 抛错', () => {
    const before = stepper();
    expect(txFlow.applyTxFlowStepUpdate(before, 9, 'done')).toBe(before);
    expect(txFlow.applyTxFlowStepUpdate(before, -1, 'done')).toBe(before);
    expect(txFlow.applyTxFlowStepUpdate(before, 0.5, 'done')).toBe(before);
    let err = null;
    try { txFlow.applyTxFlowStepUpdate(before, 0, 'finished'); } catch (e) { err = e; }
    expect(err && err.code).toBe('TX_FLOW_STEP_STATUS_UNKNOWN');
  });

  it('终态后禁止再改步骤（TX_FLOW_STEP_AFTER_FINISH）', () => {
    const done = txFlow.applyTxFlowFinish(stepper(), true, 'ok');
    let err = null;
    try { txFlow.applyTxFlowStepUpdate(done, 0, 'active'); } catch (e) { err = e; }
    expect(err && err.code).toBe('TX_FLOW_STEP_AFTER_FINISH');
  });

  it('finish 支持字符串与对象两种形态；视图模型深拷贝步骤', () => {
    const text = txFlow.applyTxFlowFinish(stepper(), false, '失败了');
    expect(text).toMatchObject({ finished: true, ok: false, summary: '失败了', resumable: false, inTransit: false, doneTitle: '' });
    const obj = txFlow.applyTxFlowFinish(stepper(), true, { text: '已转出', resumable: true, inTransit: true, doneTitle: '等待到账' });
    expect(obj).toMatchObject({ summary: '已转出', resumable: true, inTransit: true, doneTitle: '等待到账' });
    const view = txFlow.buildTxFlowStepperView(obj);
    view.steps[0].title = '被改坏';
    expect(obj.steps[0].title).toBe('s1');
    expect(view.finished).toBe(true);
  });
});

describe('tx-flow · 兑换预览计划', () => {
  const deps = {
    t: zh,
    shortenAddr: (a) => `${String(a).slice(0, 6)}…`,
    resolveRecipient: () => '0xabc123def456',
    isDirectOneClickQuote: () => false
  };
  const NEAR = { symbol: 'NEAR', blockchain: 'near' };
  const USDC = { symbol: 'USDC', blockchain: 'near' };

  it('同链普通兑换：1 步、NEAR 手续费档、滑点百分比', () => {
    const plan = buildSwapTxFlowPlan({
      wallet: { name: 'Main', nearAddress: 'near1' },
      fromToken: NEAR, toToken: USDC, amtStr: '10', amountOut: 5, slippageBps: 100
    }, deps);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]).toMatchObject({ title: '兑换 NEAR → USDC', chain: 'near', status: 'pending', txHash: '', error: '' });
    expect(plan.previewConfig).toMatchObject({
      subtitle: 'NEAR → USDC',
      networkPath: 'NEAR',
      payAmountText: '10 NEAR',
      slippageText: '1.00%',
      feeText: '< 0.01 NEAR',
      accountText: 'Main (0xabc1…)'
    });
    expect(plan.previewConfig.rateText).toBe('1 NEAR ≈ 0.5 USDC');
    expect(plan.previewConfig.receiveAmountText).toBe('4.95 USDC');
  });

  it('SOL DEX 跨链 3 步；跨链 EVM 2 步；目标链名出现在标题里', () => {
    const solPlan = buildSwapTxFlowPlan({
      fromToken: { symbol: 'BONK', blockchain: 'sol' }, toToken: { symbol: 'USDC', blockchain: 'base' },
      amtStr: '100', quoteData: { compositeType: 'SOL_DEX_TO_CROSS_CHAIN' }
    }, deps);
    expect(solPlan.steps.map((s) => s.title)).toEqual([
      '在 Solana 将 BONK 兑换为 SOL',
      '跨链汇出至 Base',
      '目标链 USDC 到账'
    ]);
    const evmPlan = buildSwapTxFlowPlan({
      fromToken: { symbol: 'ETH', blockchain: 'eth' }, toToken: { symbol: 'USDC', blockchain: 'base' },
      amtStr: '1', quoteData: { compositeType: 'CROSS_CHAIN_TO_EVM_DEX' }
    }, deps);
    expect(evmPlan.steps.map((s) => s.chain)).toEqual(['eth', 'base']);
  });

  it('价格影响 ≥15% 才显示百分比；收款地址只在第三方收款时展示', () => {
    const plan = buildSwapTxFlowPlan({
      fromToken: NEAR, toToken: USDC, amtStr: '10', quoteData: { gasCostUsd: 0.02 },
      usdInVal: 100, usdOutVal: 80, isThirdParty: true, recipient: '0xdead'
    }, deps);
    expect(plan.previewConfig.impactText).toBe('-20.0%');
    expect(plan.previewConfig.recipientText).toBe('0xdead');
    expect(plan.previewConfig.feeText).toBe('≈ $0.020');
    const small = buildSwapTxFlowPlan({ fromToken: NEAR, toToken: USDC, amtStr: '10', usdInVal: 100, usdOutVal: 98 }, deps);
    expect(small.previewConfig.impactText).toBe('');
    expect(small.previewConfig.recipientText).toBe('');
  });

  it('缺报价/缺金额时不伪造数值（-- 与空串）', () => {
    const plan = buildSwapTxFlowPlan({ wallet: null, fromToken: NEAR, toToken: USDC, amtStr: '' }, deps);
    expect(plan.previewConfig.receiveAmountText).toBe('-- USDC');
    expect(plan.previewConfig.rateText).toBe('');
    expect(plan.previewConfig.accountText).toBe('');
    expect(plan.previewConfig.payUsdText).toBe('');
  });

  it('预览计划不含钱包助记词/私钥字段', () => {
    const wallet = { name: 'Main', nearAddress: 'near1', mnemonic: 'abandon abandon abandon', nearPrivateKey: 'ed25519:secret', evmPrivateKey: '0xdead' };
    const plan = buildSwapTxFlowPlan({ wallet, fromToken: NEAR, toToken: USDC, amtStr: '1' }, deps);
    const serialized = JSON.stringify(plan);
    expect(serialized).not.toContain('abandon');
    expect(serialized).not.toContain('ed25519:secret');
    expect(serialized).not.toContain('0xdead');
  });
});
