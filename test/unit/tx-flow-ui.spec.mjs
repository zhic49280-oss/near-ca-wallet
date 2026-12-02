// 真实行为测试：交易预览/步骤条 UI 装配（迁移自 legacy/modules/tx-flow-ui.mjs）。
// 重点：无 DOM 不挂载 Preact（Node 依赖此约定）；有挂载端口时真实委托 Domain 状态机。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createTxFlowUi } from '../../src/app/store/tx-flow-ui.mjs';
import { registerPanelSlot } from '../../src/app/store/useWalletStore.js';

function makeEl(id) {
  const classes = new Set();
  const attrs = new Map();
  return {
    id,
    _classes: classes,
    classList: {
      add: (...n) => n.forEach((x) => classes.add(x)),
      remove: (...n) => n.forEach((x) => classes.delete(x)),
      toggle: (n, force) => {
        const on = force === undefined ? !classes.has(n) : Boolean(force);
        if (on) classes.add(n); else classes.delete(n);
        return on;
      },
      contains: (n) => classes.has(n)
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    _attrs: attrs,
    addEventListener: (type, fn) => { (fn._bound = true); }
  };
}

let els;
let mounts;
let unregisterSlot = () => {};
const state = {
  swap: { amountOut: '5', slippageBps: 100 },
  txFlow: {}
};

function makeUi(overrides = {}) {
  return createTxFlowUi({
    $: (id) => els.get(id) || null,
    getState: () => state,
    t: (zh, en) => en || zh,
    shortenAddr: (a) => String(a || ''),
    getWalletDefaultRecipientForChain: () => '',
    isDirectOneClickQuote: () => false,
    getExplorerTxUrl: (chain, hash) => `https://explorer.test/${chain}/${hash}`,
    toUserFriendlyError: (err) => String((err && err.message) || err || ''),
    pushPanelProps: (slotId, props) => { mounts.push({ slotId, props }); return true; },
    ...overrides
  });
}

beforeEach(() => {
  els = new Map();
  for (const id of ['sheet-tx-flow', 'tx-flow-backdrop']) els.set(id, makeEl(id));
  mounts = [];
});

afterEach(() => {
  unregisterSlot();
  unregisterSlot = () => {};
  delete globalThis.document;
  vi.restoreAllMocks();
});

describe('tx-flow-ui · sheet 属性切换', () => {
  it('setTxFlowSheetOpen 同步 open/hidden 与 aria-hidden', () => {
    globalThis.document = { hidden: false };
    const ui = makeUi();
    ui.setTxFlowSheetOpen(true);
    expect(els.get('sheet-tx-flow').classList.contains('open')).toBe(true);
    expect(els.get('sheet-tx-flow').getAttribute('aria-hidden')).toBe('false');
    expect(els.get('tx-flow-backdrop').classList.contains('hidden')).toBe(false);
    expect(els.get('tx-flow-backdrop').getAttribute('aria-hidden')).toBe('false');
    ui.setTxFlowSheetOpen(false);
    expect(els.get('sheet-tx-flow').classList.contains('open')).toBe(false);
    expect(els.get('sheet-tx-flow').getAttribute('aria-hidden')).toBe('true');
    expect(els.get('tx-flow-backdrop').classList.contains('hidden')).toBe(true);
  });

  it('无 document 时 setTxFlowSheetOpen 直接返回（不触碰 DOM）', () => {
    const ui = makeUi();
    expect(() => ui.setTxFlowSheetOpen(true)).not.toThrow();
    expect(els.get('sheet-tx-flow').classList.contains('open')).toBe(false);
  });
});

describe('tx-flow-ui · 无真实 DOM 不挂载（Node 约定）', () => {
  it('只有 element 能力桩、无 createElement 时 hasMountTarget=false', () => {
    const ui = makeUi();
    expect(ui.hasMountTarget()).toBe(false);
    const stepper = ui.createTxStepperController('正在执行', [{ title: 'a' }]);
    expect(stepper.setStep(0, 'done')).toBeUndefined();
    expect(stepper.finish(true)).toBeUndefined();
    expect(stepper.close()).toBeUndefined();
    expect(mounts).toEqual([]);
  });

  it('有 document 但未注册 PanelSlot 且节点非真实 DOM 时也不挂载', () => {
    globalThis.document = { createElement: () => makeEl(''), createElementNS: () => makeEl('') };
    const ui = makeUi();
    expect(ui.hasMountTarget()).toBe(false);
    expect(mounts).toEqual([]);
  });
});

describe('tx-flow-ui · 有挂载端口时真实委托 Domain', () => {
  function enableMounting() {
    globalThis.document = { hidden: false, createElement: () => makeEl(''), createElementNS: () => makeEl('') };
    unregisterSlot = registerPanelSlot('sheet-tx-flow');
  }

  it('步骤条：初始 push、setStep 走 Domain 更新并生成 explorer 链接', () => {
    enableMounting();
    const ui = makeUi();
    expect(ui.hasMountTarget()).toBe(true);
    const stepper = ui.createTxStepperController('正在执行兑换', [{ title: 'a' }, { title: 'b' }]);
    expect(mounts).toHaveLength(1);
    expect(mounts[0].slotId).toBe('sheet-tx-flow');
    expect(mounts[0].props).toMatchObject({ open: true, mode: 'stepper' });
    expect(mounts[0].props.stepper.steps.map((s) => s.title)).toEqual(['a', 'b']);
    expect(ui.isTxFlowBusy()).toBe(true);

    stepper.setStep(0, 'done', { txHash: '0xabc', chain: 'eth' });
    const last = mounts[mounts.length - 1].props.stepper;
    expect(last.steps[0].status).toBe('done');
    expect(last.steps[0].explorerUrl).toBe('https://explorer.test/eth/0xabc');
    expect(els.get('sheet-tx-flow').classList.contains('open')).toBe(true);
  });

  it('越界索引被忽略；终态后 setStep 不再改状态', () => {
    enableMounting();
    const ui = makeUi();
    const stepper = ui.createTxStepperController('T', [{ title: 'a' }]);
    const before = mounts[mounts.length - 1].props.stepper.steps[0].status;
    expect(() => stepper.setStep(5, 'done')).not.toThrow();
    expect(mounts[mounts.length - 1].props.stepper.steps[0].status).toBe(before);
    stepper.finish(false, { text: 'fail' });
    expect(ui.isTxFlowBusy()).toBe(false);
    expect(() => stepper.setStep(0, 'active')).not.toThrow();
    expect(mounts[mounts.length - 1].props.stepper.steps[0].status).toBe(before);
  });

  it('执行中的步骤条不被新预览顶掉（Domain 拒绝 → 按取消处理）', async () => {
    enableMounting();
    const ui = makeUi();
    ui.createTxStepperController('运行中', [{ title: 'a' }]);
    expect(await ui.openTxPreviewModalAsync({ title: '新交易' })).toBe(false);
    expect(ui.isTxFlowBusy()).toBe(true);
    expect(mounts[mounts.length - 1].props.mode).toBe('stepper');
    ui.closeTxFlowModal();
    expect(ui.isTxFlowBusy()).toBe(false);
  });

  it('预览弹窗：取消 / 确认分别 resolve(false) / resolve(true)', async () => {
    enableMounting();
    const ui = makeUi();
    const cancelled = ui.openTxPreviewModalAsync({ title: '确认兑换' });
    let last = mounts[mounts.length - 1].props;
    expect(last).toMatchObject({ open: true, mode: 'preview' });
    last.onCancel();
    expect(await cancelled).toBe(false);

    const confirmed = ui.openTxPreviewModalAsync({ title: '确认兑换' });
    last = mounts[mounts.length - 1].props;
    last.onConfirm();
    expect(await confirmed).toBe(true);
    ui.closeTxFlowModal();
  });

  it('链名/金额格式化与兑换计划来自真实 Domain', () => {
    enableMounting();
    const ui = makeUi();
    expect(ui.getTxFlowChainName('hood')).toBe('Robinhood Chain');
    expect(ui.formatTxFlowUsd(3.5)).toBe('≈ $3.50');
    expect(ui.formatTxFlowNum(0)).toBe('--');
    expect(ui.isTxFlowBusy()).toBe(false);
    const plan = ui.buildSwapTxFlowPlan({
      wallet: { name: 'Main', nearAddress: 'near1' },
      fromToken: { symbol: 'NEAR', blockchain: 'near' },
      toToken: { symbol: 'USDC', blockchain: 'near' },
      amtStr: '10'
    });
    expect(plan.steps).toHaveLength(1);
    expect(plan.previewConfig.subtitle).toBe('NEAR → USDC');
    expect(plan.previewConfig.slippageText).toBe('1.00%');
  });
});
