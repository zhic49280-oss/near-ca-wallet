// Domain 层 · Swap 多段订单后续交付执行引擎真实行为测试（src/domain/swap/orders.mjs）。
// 覆盖：描述符驱动的「读链 → 调子 → 落盘 → 轮询」、失败恢复、skip 换步、4 跳上限、skipPersist 交还。
import { describe, expect, it, vi } from 'vitest';
import {
  SWAP_FOLLOWUP_DOMAIN,
  SWAP_FOLLOWUP_MAX_HOPS,
  createSwapFollowUpRunner
} from '../../src/domain/swap/orders.mjs';
import { planSwapFollowUpSteps } from '../../src/domain/swap/order-followup.mjs';

const WALLET = {
  id: 'w1',
  nearNamedAccount: 'alice.near',
  nearAddress: 'a'.repeat(64),
  solAddress: 'SolAlice1111',
  evmAddress: '0x1111111111111111111111111111111111111111'
};

const t = (zh) => zh;
const shortenAddr = (addr) => `${String(addr).slice(0, 4)}…${String(addr).slice(-3)}`;

/** 两条后续步骤的假 Domain：只声明描述符，判断逻辑由用例给定。 */
function makeDomain(actions, { keys = ['followUpBridgeOut', 'followUpSolDexSwap'] } = {}) {
  const seenExcludes = [];
  return {
    seenExcludes,
    planSwapFollowUpSteps: (order) => {
      const steps = keys.filter((k) => order && order[k]);
      return { hasFollowUp: steps.length > 0, steps, primary: steps[0] || null };
    },
    planSwapFollowUpStep: ({ order, exclude = [] }) => {
      seenExcludes.push(exclude.slice());
      const key = keys.find((k) => order[k] && !exclude.includes(k));
      return key ? { key, chain: 'near', needsEthers: false } : null;
    },
    planSwapFollowUpReads: ({ key }) => (key === 'followUpBridgeOut'
      ? [{ kind: 'near', label: 'hub', token: 'prl.omft.near', decimals: 8 }]
      : []),
    resolveSwapFollowUpAction: ({ key, reads }) => (typeof actions[key] === 'function' ? actions[key](reads) : null)
  };
}

function makeHarness({ domain, order, wallets = [{ ...WALLET }], intents = {}, contracts = {} } = {}) {
  const events = [];
  const state = {
    wallets,
    swap: { activeOrder: null },
    getActiveWallet: () => wallets[0] || null,
    saveActiveSwapOrder: vi.fn((o, ownerId) => events.push(['save', ownerId, o.status || null])),
    syncWalletCompatBalances: vi.fn()
  };
  const intentsApi = Object.assign({
    toBaseUnits: (v, d) => String(Math.round(Number(v) * (10 ** d))),
    fromBaseUnits: (r, d) => String(Number(r) / (10 ** d)),
    fetchNearNep141Balances: vi.fn(async () => ({ 'prl.omft.near': { raw: '600000000', formatted: 6 } })),
    executeNearNep141Transfer: vi.fn(async () => ({ txHash: 'near_tx_1' }))
  }, intents);
  const contractsApi = Object.assign({ CHAIN_MIN_GAS_RESERVES: { near: '0.01' } }, contracts);
  const ports = {
    getState: () => state,
    getContracts: () => contractsApi,
    getIntents: () => intentsApi,
    t,
    shortenAddr,
    showToast: (msg) => events.push(['toast', msg]),
    toUserFriendlyError: (err, zh) => `${zh}: ${err.message}`,
    ensureEthersLoaded: vi.fn(async () => {}),
    renderOrderCard: () => events.push(['render']),
    startOrderStatusPolling: () => events.push(['poll']),
    resolveWalletEvmAddress: () => WALLET.evmAddress,
    executeFollowUpBridgeOut: vi.fn(async () => events.push(['bridgeOut'])),
    domain
  };
  const runner = createSwapFollowUpRunner(ports);
  return { runner, state, intents: intentsApi, contracts: contractsApi, events, ports, order };
}

const okAction = () => ({
  chain: 'near',
  calls: [{ source: 'intents', method: 'executeNearNep141Transfer', args: () => ({ amount: '600000000' }) }],
  patch: ({ results }) => ({ status: 'BRIDGED', bridgeTx: results[0].txHash }),
  toast: { zh: '后续跨链已发起', en: 'Follow-up bridge sent' },
  toastTx: ({ results }) => (results[0] && results[0].txHash) || '',
  startPolling: true
});

describe('createSwapFollowUpRunner · 正常路径', () => {
  it('按描述符读链 → 调子 → patch → 落盘 → 重启轮询 → toast 带交易哈希', async () => {
    const order = { depositAddress: 'dep_1', followUpBridgeOut: { destinationAsset: 'nep141:prl.omft.near' } };
    const env = makeHarness({ domain: makeDomain({ followUpBridgeOut: okAction }), order });

    await env.runner.runActiveSwapFollowUp(order);

    expect(env.intents.fetchNearNep141Balances).toHaveBeenCalledWith('alice.near', { 'prl.omft.near': 8 });
    expect(env.intents.executeNearNep141Transfer).toHaveBeenCalledTimes(1);
    expect(env.intents.executeNearNep141Transfer.mock.calls[0][0]).toMatchObject({ wallet: WALLET, amount: '600000000' });
    expect(order.status).toBe('BRIDGED');
    expect(order.bridgeTx).toBe('near_tx_1');
    expect(order.walletId).toBe('w1');
    expect(env.state.saveActiveSwapOrder).toHaveBeenCalledTimes(1);
    expect(env.state.saveActiveSwapOrder.mock.calls[0][1]).toBe('w1');
    expect(env.state.swap.activeOrder).toBe(order);
    expect(env.events.some((e) => e[0] === 'render')).toBe(true);
    expect(env.events.some((e) => e[0] === 'poll')).toBe(true);
    expect(env.events).toContainEqual(['toast', '✅ 后续跨链已发起: near…x_1']);
    expect('_followUpInFlight' in order).toBe(false);
    expect(order.followUpFailed).toBe(false);
  });

  it('无后续步骤时不读链、不落盘、不轮询', async () => {
    const order = { depositAddress: 'dep_2' };
    const env = makeHarness({ domain: makeDomain({}), order });

    await env.runner.runActiveSwapFollowUp(order);

    expect(env.intents.fetchNearNep141Balances).not.toHaveBeenCalled();
    expect(env.state.saveActiveSwapOrder).not.toHaveBeenCalled();
    expect(env.events).toHaveLength(0);
  });

  it('找不到订单归属钱包时直接放弃，不执行任何链上调用', async () => {
    const order = { depositAddress: 'dep_3', walletId: 'w_missing', followUpBridgeOut: {} };
    const env = makeHarness({ domain: makeDomain({ followUpBridgeOut: okAction }), order });

    await env.runner.runActiveSwapFollowUp(order);

    expect(env.intents.fetchNearNep141Balances).not.toHaveBeenCalled();
    expect(env.state.saveActiveSwapOrder).not.toHaveBeenCalled();
  });

  it('walletPatch + syncWallet 回写钱包并在同一轮继续落盘', async () => {
    const order = { depositAddress: 'dep_4', followUpBridgeOut: {} };
    const env = makeHarness({
      domain: makeDomain({
        followUpBridgeOut: () => ({ chain: 'near', walletPatch: { solAddress: 'SolPatched' }, syncWallet: true, patch: { status: 'PATCHED' } })
      }),
      order
    });

    await env.runner.runActiveSwapFollowUp(order);

    expect(env.state.wallets[0].solAddress).toBe('SolPatched');
    expect(env.state.syncWalletCompatBalances).toHaveBeenCalledTimes(1);
    expect(order.status).toBe('PATCHED');
  });
});

describe('createSwapFollowUpRunner · 失败与恢复', () => {
  it('链上失败：followUpExecuted=false / followUpFailed=true / 用户可读原因 + toast，且已落盘', async () => {
    const order = { depositAddress: 'dep_5', followUpBridgeOut: {} };
    const env = makeHarness({
      domain: makeDomain({ followUpBridgeOut: okAction }),
      order,
      intents: { executeNearNep141Transfer: vi.fn(async () => { throw new Error('broadcast rejected'); }) }
    });

    await env.runner.runActiveSwapFollowUp(order);

    expect(order.followUpExecuted).toBe(false);
    expect(order.followUpFailed).toBe(true);
    expect(order.followUpError).toBe('后续自动兑换执行失败，请稍后重试: broadcast rejected');
    expect(env.events).toContainEqual(['toast', '后续自动兑换执行失败，请稍后重试: broadcast rejected']);
    expect(env.state.saveActiveSwapOrder).toHaveBeenCalled();
    expect('_followUpInFlight' in order).toBe(false);
  });

  it('失败后「继续」重试可以恢复到成功态', async () => {
    const order = { depositAddress: 'dep_6', followUpBridgeOut: {} };
    const env = makeHarness({
      domain: makeDomain({ followUpBridgeOut: okAction }),
      order,
      intents: { executeNearNep141Transfer: vi.fn(async () => { throw new Error('rpc down'); }) }
    });
    await env.runner.runActiveSwapFollowUp(order);
    expect(order.followUpFailed).toBe(true);

    env.intents.executeNearNep141Transfer.mockImplementation(async () => ({ txHash: 'near_tx_retry' }));
    await env.runner.runActiveSwapFollowUp(order);

    expect(order.followUpFailed).toBe(false);
    expect(order.status).toBe('BRIDGED');
    expect(order.bridgeTx).toBe('near_tx_retry');
  });

  it('CONFIDENTIAL_SWAP_PENDING 保留机密兑换的 depositAddress / intentHash 供下次续接', async () => {
    const order = { depositAddress: 'dep_7', followUpConfidentialSwap: {} };
    const err = Object.assign(new Error('confidential pending'), {
      code: 'CONFIDENTIAL_SWAP_PENDING', swapDepositAddress: 'conf_dep', swapIntentHash: 'intent_1'
    });
    const env = makeHarness({
      domain: makeDomain({}, { keys: ['followUpConfidentialSwap'] }),
      order,
      intents: { executeNearNep141Transfer: vi.fn(async () => { throw err; }) }
    });
    env.runner = createSwapFollowUpRunner({
      ...env.ports,
      domain: {
        planSwapFollowUpSteps: (o) => ({ hasFollowUp: Boolean(o.followUpConfidentialSwap), steps: ['followUpConfidentialSwap'] }),
        planSwapFollowUpStep: () => ({ key: 'followUpConfidentialSwap', chain: 'near', needsEthers: false }),
        planSwapFollowUpReads: () => [],
        resolveSwapFollowUpAction: () => ({
          chain: 'near',
          calls: [{ source: 'intents', method: 'executeNearNep141Transfer', args: {} }]
        })
      }
    });

    await env.runner.runActiveSwapFollowUp(order);

    expect(order.followUpConfidentialSwap.swapDepositAddress).toBe('conf_dep');
    expect(order.followUpConfidentialSwap.swapIntentHash).toBe('intent_1');
    expect(order.followUpFailed).toBe(true);
  });
});

describe('createSwapFollowUpRunner · 步骤调度', () => {
  it('skip 的步骤被排除后继续选下一步', async () => {
    const order = { depositAddress: 'dep_8', followUpBridgeOut: {}, followUpSolDexSwap: {} };
    const domain = makeDomain({
      followUpBridgeOut: () => ({ skip: true }),
      followUpSolDexSwap: () => ({ chain: 'sol', patch: { status: 'SOL_DONE' } })
    });
    const env = makeHarness({ domain, order });

    await env.runner.runActiveSwapFollowUp(order);

    expect(order.status).toBe('SOL_DONE');
    expect(domain.seenExcludes[1]).toEqual(['followUpBridgeOut']);
  });

  it('单轮最多 4 跳，避免表驱动步骤无限自旋', async () => {
    const order = { depositAddress: 'dep_9', followUpBridgeOut: {} };
    const hops = [];
    const domain = makeDomain({
      followUpBridgeOut: () => {
        hops.push(hops.length + 1);
        return { chain: 'near', patch: { hopCount: hops.length }, next: 'followUpBridgeOut' };
      }
    });
    const env = makeHarness({ domain, order });

    await env.runner.runActiveSwapFollowUp(order);

    expect(hops).toHaveLength(SWAP_FOLLOWUP_MAX_HOPS);
    expect(order.hopCount).toBe(SWAP_FOLLOWUP_MAX_HOPS);
    expect(env.state.saveActiveSwapOrder).toHaveBeenCalledTimes(SWAP_FOLLOWUP_MAX_HOPS);
  });

  it('skipPersist 的步骤（二段跨链自己落盘）不再二次覆盖也不 toast', async () => {
    const order = { depositAddress: 'dep_10', followUpBridgeOut: {} };
    const env = makeHarness({
      domain: makeDomain({
        followUpBridgeOut: () => ({
          chain: 'near',
          calls: [{ source: 'legacy', method: 'executeFollowUpBridgeOut', legacyArgs: () => ['w', order, {}, '100000000'] }],
          skipPersist: true,
          toast: { zh: '不应出现', en: 'nope' }
        })
      }),
      order
    });

    await env.runner.runActiveSwapFollowUp(order);

    expect(env.ports.executeFollowUpBridgeOut).toHaveBeenCalledTimes(1);
    expect(env.state.saveActiveSwapOrder).not.toHaveBeenCalled();
    expect(env.events.some((e) => e[0] === 'toast')).toBe(false);
    expect(env.events.some((e) => e[0] === 'render')).toBe(false);
  });

  it('写回回调 onStepASettled 会把 Step A 结果写进订单并落盘', async () => {
    const order = { depositAddress: 'dep_11', followUpBridgeOut: {}, followUpConfidentialSwap: {} };
    const env = makeHarness({
      domain: makeDomain({
        followUpBridgeOut: () => ({
          chain: 'near',
          calls: [{
            source: 'intents',
            method: 'executeNearNep141Transfer',
            writeBack: { path: 'followUpConfidentialSwap', fields: ['depositProof', 'swapIntentHash'] }
          }],
          patch: { status: 'STEP_A' }
        })
      }),
      order,
      intents: {
        executeNearNep141Transfer: vi.fn(async ({ onStepASettled }) => {
          onStepASettled({ depositProof: 'proof_1', swapIntentHash: 'intent_2' });
          return { txHash: 'near_tx_2' };
        })
      }
    });

    await env.runner.runActiveSwapFollowUp(order);

    expect(order.followUpConfidentialSwap.depositProof).toBe('proof_1');
    expect(order.followUpConfidentialSwap.swapIntentHash).toBe('intent_2');
    // 写回与最终 patch 各落盘一次（与迁移前一致）
    expect(env.state.saveActiveSwapOrder.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('SWAP_FOLLOWUP_DOMAIN', () => {
  it('合并 followup-actions 与 order-followup 的真实导出，且步骤清单与 order-followup 同源', () => {
    expect(typeof SWAP_FOLLOWUP_DOMAIN.planSwapFollowUpStep).toBe('function');
    expect(typeof SWAP_FOLLOWUP_DOMAIN.planSwapFollowUpReads).toBe('function');
    expect(typeof SWAP_FOLLOWUP_DOMAIN.resolveSwapFollowUpAction).toBe('function');
    expect(SWAP_FOLLOWUP_DOMAIN.planSwapFollowUpSteps).toBe(planSwapFollowUpSteps);
    expect(planSwapFollowUpSteps({ followUpBridgeOut: {} }).hasFollowUp).toBe(true);
  });
});

