import { describe, it, expect } from 'vitest';
import { resolveSwapOrderStage } from '../../src/app/components/SwapOrdersPanel.jsx';
import { buildSwapActiveOrderView } from '../../src/domain/swap/order-view.mjs';

// 阶段进度只做「Domain 视图模型 → 展示标记」的映射，不另造判定。
// 这些用例同时用真实 Domain 视图模型交叉验证，防止面板与 Domain 口径漂移。

const zh = (zhText) => zhText;
const en = (zhText, enText) => enText || zhText;

function viewOf(order, t = zh) {
  return buildSwapActiveOrderView({ order, t });
}

describe('SwapOrdersPanel · 阶段进度映射', () => {
  it('无订单 / 不可见视图：不显示任何阶段', () => {
    expect(resolveSwapOrderStage(viewOf(null))).toEqual({ stage1: 'pending', stage2: 'none', tone: 'amber' });
  });

  it('等第一阶段成交（PENDING_DEPOSIT + 后续跨链）：stage1 pending / stage2 pending', () => {
    const order = {
      depositAddress: 'intents_deposit_1',
      status: 'PENDING_DEPOSIT',
      followUpBridgeOut: { destinationAsset: 'nep141:prl.omft.near', hubContract: 'prl.omft.near' }
    };
    const view = viewOf(order);
    expect(view.pendingFollow).toBe(true);
    expect(view.isStage1Done).toBe(false);
    expect(resolveSwapOrderStage(view)).toEqual({ stage1: 'pending', stage2: 'pending', tone: 'amber' });
  });

  it('第一阶段成交且仍有后续：stage1 done / stage2 active（文案来自 Domain）', () => {
    const order = {
      depositAddress: 'intents_deposit_2',
      status: 'SUCCESS',
      followUpBridgeOut: { destinationAsset: 'nep141:prl.omft.near', hubContract: 'prl.omft.near' }
    };
    const view = viewOf(order);
    expect(view.statusText).toBe('阶段 1 已到账 · 正在自动执行阶段 2 兑换...');
    expect(resolveSwapOrderStage(view)).toEqual({ stage1: 'done', stage2: 'active', tone: 'amber' });
  });

  it('无后续步骤的已完成订单：stage2 none', () => {
    const order = { depositAddress: 'intents_deposit_3', status: 'COMPLETED' };
    const view = viewOf(order);
    expect(view.pendingFollow).toBe(false);
    expect(resolveSwapOrderStage(view)).toEqual({ stage1: 'done', stage2: 'none', tone: 'amber' });
  });

  it('第二阶段失败：stage2 failed + rose 色调', () => {
    const order = {
      depositAddress: 'intents_deposit_4',
      status: 'SUCCESS',
      followUpBridgeOut: { destinationAsset: 'nep141:prl.omft.near', hubContract: 'prl.omft.near' },
      followUpFailed: true,
      followUpError: 'cross-chain route failed'
    };
    const view = viewOf(order);
    expect(view.showResume).toBe(true);
    expect(view.statusText).toContain('cross-chain route failed');
    expect(resolveSwapOrderStage(view)).toEqual({ stage1: 'done', stage2: 'failed', tone: 'rose' });
  });

  it('源链失败 / 退款：rose 色调，stage1 未完成', () => {
    const failed = viewOf({ depositAddress: 'intents_deposit_5', status: 'FAILED' }, en);
    expect(resolveSwapOrderStage(failed, 'FAILED')).toEqual({ stage1: 'pending', stage2: 'none', tone: 'rose' });
    const refunded = viewOf({ depositAddress: 'intents_deposit_6', status: 'REFUNDED' }, en);
    expect(resolveSwapOrderStage(refunded, 'REFUNDED')).toEqual({ stage1: 'pending', stage2: 'none', tone: 'rose' });
  });

  it('轮询超时：状态文案换成 Domain 的「仍在确认中 · 点击刷新」且阶段标记不变', () => {
    const order = {
      depositAddress: 'intents_deposit_7',
      status: 'PENDING_DEPOSIT',
      followUpBridgeOut: { destinationAsset: 'nep141:prl.omft.near', hubContract: 'prl.omft.near' },
      pollTimedOut: true
    };
    const view = viewOf(order);
    expect(view.statusText).toBe('仍在确认中 · 点击刷新');
    expect(resolveSwapOrderStage(view)).toEqual({ stage1: 'pending', stage2: 'pending', tone: 'amber' });

    const enView = viewOf({ ...order }, en);
    expect(enView.statusText).toBe('Still confirming · Tap Refresh');
  });

  it('后续执行中（_followUpInFlight）：即使有问题也不显示继续按钮，stage2 仍是 active', () => {
    const order = {
      depositAddress: 'intents_deposit_8',
      status: 'SUCCESS',
      followUpBridgeOut: { destinationAsset: 'nep141:prl.omft.near', hubContract: 'prl.omft.near' },
      _followUpInFlight: true
    };
    const view = viewOf(order);
    expect(view.showResume).toBe(false);
    expect(view.statusText).toBe('阶段 1 已到账 · 正在自动执行阶段 2 兑换...');
    expect(resolveSwapOrderStage(view)).toEqual({ stage1: 'done', stage2: 'active', tone: 'amber' });
  });
});
