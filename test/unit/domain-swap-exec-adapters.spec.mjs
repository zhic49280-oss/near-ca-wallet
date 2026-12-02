// 真实行为测试：兑换执行器链端口适配下沉 Domain（src/domain/swap/exec-adapters.mjs）。
//
// 覆盖：
// 1) PRL 端口按 contracts 真实能力暴露 hasNearDclPoolSwap，并注入 wallet；
// 2) 缺方法时能力标志为 false（绝不假装可用）；
// 3) 第二阶段失败提示走注入的双语文案；未注入时回退 err.message；
// 4) Domain 缺 runPrlSwapRoutes / runRelaySwapRoutes 时抛双语错误，存在时原样转发；
// 5) 工厂实例互不串味：两个实例的宿主端口不互相覆盖（旧模块级单例的缺陷）。
import { describe, expect, it, vi } from 'vitest';
import { createSwapExecAdapters } from '../../src/domain/swap/exec-adapters.mjs';

const tZh = (zh) => zh;
const tEn = (zh, en) => en;

describe('domain/swap/exec-adapters · PRL 端口', () => {
  it('按 contracts 真实能力暴露 hasNearDclPoolSwap，并把 wallet 注入 executeNearDclPoolSwap', () => {
    const adapters = createSwapExecAdapters({ t: tZh, getSwapExecDomain: () => null });
    const ports = adapters.buildSwapPrlPorts({
      wallet: { id: 'w1' },
      contracts: {
        executeNearDclPoolSwap: (args) => ({ ok: true, args }),
        quoteNearDclPoolSwap: (args) => ({ quote: args })
      },
      basePorts: { sentinel: 1 }
    });
    expect(ports.sentinel).toBe(1);
    expect(ports.hasNearDclPoolSwap).toBe(true);
    expect(ports.executeNearDclPoolSwap({ amount: 3 }).args.wallet).toEqual({ id: 'w1' });
    expect(ports.quoteNearDclPoolSwap({ amount: 5 })).toEqual({ quote: { amount: 5 } });
  });

  it('缺 executeNearDclPoolSwap 时 hasNearDclPoolSwap=false（不假装可用）', () => {
    const adapters = createSwapExecAdapters({ t: tZh });
    expect(adapters.buildSwapPrlPorts({ wallet: {}, contracts: {}, basePorts: {} }).hasNearDclPoolSwap).toBe(false);
  });

  it('第二阶段失败提示优先用注入的双语文案，未注入时回退 err.message', () => {
    const injected = createSwapExecAdapters({ t: tZh, describeStage2PrlBridgeFailure: (err) => `zh-stage2:${err.message}` });
    expect(injected.buildSwapPrlPorts({ wallet: {}, contracts: {}, basePorts: {} })
      .describeStage2PrlBridgeFailure(new Error('bridge down'))).toBe('zh-stage2:bridge down');

    const plain = createSwapExecAdapters({ t: tZh });
    expect(plain.buildSwapPrlPorts({ wallet: {}, contracts: {}, basePorts: {} })
      .describeStage2PrlBridgeFailure(new Error('timeout'))).toBe('timeout');
    expect(plain.buildSwapPrlPorts({ wallet: {}, contracts: {}, basePorts: {} })
      .describeStage2PrlBridgeFailure('boom')).toBe('boom');
  });
});

describe('domain/swap/exec-adapters · 中继端口', () => {
  it('按 contracts/intents 真实能力暴露 hasExecuteEvmRawSteps，并注入 wallet 与原文参数', () => {
    const adapters = createSwapExecAdapters({ t: tZh });
    const ports = adapters.buildSwapRelayPorts({
      wallet: { id: 'w9' },
      contracts: {
        executeEvmRawSteps: (args) => ({ steps: args }),
        executeSolanaNativeTransfer: (args) => ({ sol: args })
      },
      intents: { quoteRelayBridge: (args) => ({ relay: args }) },
      basePorts: { keep: true }
    });
    expect(ports.keep).toBe(true);
    expect(ports.hasExecuteEvmRawSteps).toBe(true);
    expect(ports.executeEvmRawSteps({ n: 1 }).steps.wallet).toEqual({ id: 'w9' });
    expect(ports.executeSolanaNativeTransfer({ amount: '2' }).sol.wallet).toEqual({ id: 'w9' });
    expect(ports.quoteRelayBridge({ from: 'near' })).toEqual({ relay: { from: 'near' } });
  });

  it('缺 executeEvmRawSteps 时 hasExecuteEvmRawSteps=false', () => {
    const adapters = createSwapExecAdapters({ t: tZh });
    expect(adapters.buildSwapRelayPorts({ wallet: {}, intents: {}, contracts: {}, basePorts: {} })
      .hasExecuteEvmRawSteps).toBe(false);
  });
});

describe('domain/swap/exec-adapters · Domain 编排转发', () => {
  it('Domain 缺失时抛注入语言的错误，存在时原样转发 ctx/ports', () => {
    const missing = createSwapExecAdapters({ t: tEn, getSwapExecDomain: () => null });
    expect(() => missing.runPrlSwapRoutesViaDomain({}, {})).toThrow('Swap execution module unavailable; please reload');
    expect(() => missing.runRelaySwapRoutesViaDomain({}, {})).toThrow('Swap execution module unavailable; please reload');

    const domain = {
      runPrlSwapRoutes: vi.fn((ctx, ports) => ({ via: 'prl', ctx, ports })),
      runRelaySwapRoutes: vi.fn((ctx, ports) => ({ via: 'relay', ctx, ports }))
    };
    const adapters = createSwapExecAdapters({ t: tZh, getSwapExecDomain: () => domain });
    expect(adapters.runPrlSwapRoutesViaDomain({ id: 1 }, { p: 2 })).toMatchObject({ via: 'prl', ports: { p: 2 } });
    expect(adapters.runRelaySwapRoutesViaDomain({ id: 3 }, { p: 4 })).toMatchObject({ via: 'relay', ports: { p: 4 } });
    expect(domain.runPrlSwapRoutes).toHaveBeenCalledTimes(1);
    expect(domain.runRelaySwapRoutes).toHaveBeenCalledTimes(1);
  });

  it('Domain 实例缺对应方法时仍 fail-closed（不静默跳过执行）', () => {
    const adapters = createSwapExecAdapters({ t: tZh, getSwapExecDomain: () => ({ runPrlSwapRoutes: () => null }) });
    expect(() => adapters.runRelaySwapRoutesViaDomain({}, {})).toThrow('兑换执行模块未加载');
  });
});

describe('domain/swap/exec-adapters · 工厂实例隔离', () => {
  it('两个实例的宿主端口互不覆盖（旧模块级单例的缺陷已消除）', () => {
    const zh = createSwapExecAdapters({ t: tZh, describeStage2PrlBridgeFailure: (err) => `zh:${err.message}` });
    const en = createSwapExecAdapters({ t: tEn, describeStage2PrlBridgeFailure: (err) => `en:${err.message}` });
    const args = { wallet: {}, contracts: {}, basePorts: {} };
    expect(zh.buildSwapPrlPorts(args).describeStage2PrlBridgeFailure(new Error('x'))).toBe('zh:x');
    expect(en.buildSwapPrlPorts(args).describeStage2PrlBridgeFailure(new Error('x'))).toBe('en:x');
  });
});
