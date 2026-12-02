// 真实行为测试：发送回执视图模型（Domain）与回执面板适配器（UI）。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { composeSendReceiptViewModel, buildSendReceiptModel } from '../../src/domain/send/receipt.mjs';
import { createSendReceipt } from '../../src/app/store/send-receipt.mjs';

function makeEl(id) {
  const classes = new Set();
  if (id !== 'btn-confirm-send') classes.add('hidden');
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
    }
  };
}

let els;
let panelPushes;
let closedSheets;
let txDetailArgs;

function makeAdapter(overrides = {}) {
  const deps = {
    $: (id) => els.get(id) || null,
    t: (zh, en) => en || zh,
    formatBal: (v, d) => `${v}/${d}`,
    shortenAddr: (a, head = 6, tail = 4) => (a ? `${a}:${head}/${tail}` : ''),
    pushPanelProps: (slotId, props) => { panelPushes.push({ slotId, props }); return true; },
    closeAllSheets: () => { closedSheets = true; },
    getExplorerTxUrl: (chain, hash) => `https://explorer.test/${chain}/${hash}`,
    isValidHttpsUrl: (u) => String(u).startsWith('https://'),
    openTxDetailSheet: (item, sheetId) => { txDetailArgs = { item, sheetId }; },
    getSymbolPrice: () => 0,
    getTxFlowChainName: (c) => String(c || '').toUpperCase(),
    formatTxFlowNum: (v) => String(v),
    formatTxFlowUsd: (v) => `$${v}`,
    ...overrides
  };
  return createSendReceipt(deps);
}

beforeEach(() => {
  els = new Map();
  for (const id of ['send-tx-receipt', 'btn-confirm-send']) els.set(id, makeEl(id));
  panelPushes = [];
  closedSheets = false;
  txDetailArgs = null;
});

describe('send-receipt · Domain 视图模型（纯函数）', () => {
  it('只放行 https 浏览器链接，其余返回空串（不给伪链接）', () => {
    const ports = { isValidHttpsUrl: (u) => u.startsWith('https://') };
    expect(composeSendReceiptViewModel(
      { chain: 'near', symbol: 'NEAR', amount: 1, recipient: 'bob.near', txHash: '0xtx', statusText: '成功' },
      { ...ports, getExplorerTxUrl: () => 'https://explorer.near.org/tx/0xtx', t: (zh) => zh, formatAmount: (v) => String(v), shortenAddress: (a) => a }
    ).explorerUrl).toBe('https://explorer.near.org/tx/0xtx');
    expect(composeSendReceiptViewModel(
      { chain: 'near', symbol: 'NEAR', amount: 1, recipient: 'bob.near', txHash: '0xtx', statusText: '成功' },
      { ...ports, getExplorerTxUrl: () => 'http://insecure.test/x', t: (zh) => zh }
    ).explorerUrl).toBe('');
  });

  it('无 url 校验端口时不给链接（fail-closed）', () => {
    const model = composeSendReceiptViewModel(
      { chain: 'near', symbol: 'NEAR', amount: 2, recipient: 'bob.near', txHash: '0xtx', statusText: '完成' },
      { getExplorerTxUrl: () => 'https://explorer.near.org/tx/0xtx', t: (zh) => zh }
    );
    expect(model.explorerUrl).toBe('');
    expect(model.rows.map((r) => r.key)).toEqual(['status', 'amount', 'recipient', 'txHash']);
  });

  it('行文案/标签走注入的 t 与格式化端口（已知答案）', () => {
    const model = composeSendReceiptViewModel(
      { chain: 'near', symbol: 'NEAR', amount: 1, recipient: 'bob.near', txHash: '0xabc', statusText: '成功' },
      {
        t: (zh) => zh,
        formatAmount: (v, d) => `${v}/${d}`,
        shortenAddress: (a, head = 6, tail = 4) => `${a}[${head}/${tail}]`,
        getExplorerTxUrl: () => '',
        isValidHttpsUrl: () => false
      }
    );
    expect(model.labels).toEqual({ status: '状态', amount: '数量', recipient: '收款地址', txHash: '交易哈希' });
    expect(model.rows[0].value).toBe('✅ 成功');
    expect(model.rows[1].value).toBe('1/6 NEAR');
    expect(model.rows[2].value).toBe('bob.near[6/4]');
    expect(model.rows[3].value).toBe('0xabc[10/8]');
  });

  it('底层 buildSendReceiptModel 仍可独立使用（不重复实现）', () => {
    const m = buildSendReceiptModel({ symbol: 'USDC', amount: 3, statusText: 'ok' }, { t: (zh) => zh });
    expect(m.rows[1].value).toBe('3 USDC');
  });
});

describe('send-receipt · 面板适配器（DOM 显隐 + PanelSlot props）', () => {
  it('renderSendTxReceipt 推送 props、显示回执并隐藏确认按钮', () => {
    const adapter = makeAdapter();
    adapter.renderSendTxReceipt({
      chain: 'near', symbol: 'NEAR', amount: 1, recipient: 'bob.near', txHash: '0xtx', statusText: '成功',
      activityItem: { txHash: '0xtx' }
    });
    const push = panelPushes.find((p) => p.slotId === 'send-tx-receipt');
    expect(push.props.visible).toBe(true);
    expect(push.props.explorerUrl).toBe('https://explorer.test/near/0xtx');
    expect(push.props.rows.length).toBe(4);
    expect(push.props.labels.amount).toBe('Amount');
    expect(els.get('send-tx-receipt').classList.contains('hidden')).toBe(false);
    expect(els.get('btn-confirm-send').classList.contains('hidden')).toBe(true);

    push.props.onDetail();
    expect(txDetailArgs).toEqual({ item: { txHash: '0xtx' }, sheetId: 'sheet-send' });
    push.props.onDone();
    expect(closedSheets).toBe(true);
  });

  it('缺少回执节点时关闭全部 sheet，不推假 props', () => {
    els.delete('send-tx-receipt');
    const adapter = makeAdapter();
    adapter.renderSendTxReceipt({ chain: 'near', symbol: 'NEAR', amount: 1, recipient: 'bob', txHash: 'x', statusText: 'ok' });
    expect(closedSheets).toBe(true);
    expect(panelPushes).toEqual([]);
  });

  it('resetSendTxReceipt 推送 visible:false 并复原确认按钮', () => {
    const adapter = makeAdapter();
    els.get('btn-confirm-send').classList.add('hidden');
    adapter.resetSendTxReceipt();
    expect(panelPushes[0]).toEqual({ slotId: 'send-tx-receipt', props: { visible: false } });
    expect(els.get('send-tx-receipt').classList.contains('hidden')).toBe(true);
    expect(els.get('btn-confirm-send').classList.contains('hidden')).toBe(false);
  });
});

describe('send-receipt · buildSendTxFlowPlan 走真实 Domain preview', () => {
  const asset = { symbol: 'NEAR', blockchain: 'near', decimals: 24 };

  it('同链计划：1 NEAR + 收款人 + 单步骤', () => {
    const adapter = makeAdapter();
    const plan = adapter.buildSendTxFlowPlan({
      asset, exactAmt: '1', amountNum: 1, recipient: 'bob.near', isSameChain: true, detectedNet: 'near', targetEvmChain: 'eth'
    });
    expect(plan.previewConfig.subtitle).toBe('1 NEAR');
    expect(plan.previewConfig.recipientText).toBe('bob.near:6/4');
    expect(plan.previewConfig.title).toBe('Confirm Transfer');
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].chain).toBe('near');
  });

  it('跨链计划：目标链名与两步步骤', () => {
    const adapter = makeAdapter();
    const plan = adapter.buildSendTxFlowPlan({
      asset, exactAmt: '2', amountNum: 2, recipient: '0xabc', isSameChain: false, detectedNet: 'base', targetEvmChain: 'base'
    });
    expect(plan.previewConfig.title).toBe('Confirm Cross-Chain Transfer');
    expect(plan.steps.map((s) => s.chain)).toEqual(['near', 'base']);
    expect(plan.previewConfig.networkPath).toBe('NEAR → BASE');
  });

  it('无资产返回 null（不伪造预览）', () => {
    const adapter = makeAdapter();
    expect(adapter.buildSendTxFlowPlan({ asset: null })).toBeNull();
  });
});
