import { describe, it, expect } from 'vitest';
import { createRpcPool, shouldCooldownHttpError } from '../../src/infra/rpc-pool.mjs';
import {
  EVM_RPC_COOLDOWN_MS,
  callEvmJsonRpc,
  callEvmRpcMethod,
  classifyEvmRpcResult,
  isDeterministicEvmBatchError,
  isDeterministicEvmRpcError,
  isReadOnlyEvmPayload
} from '../../src/chains/evm/rpc.mjs';
import {
  createEvmRpcPoolForChain,
  findEvmChainKeyByChainId,
  normalizeEvmChainId,
  resolveEvmChainConfig,
  resolveEvmRpcEndpoints
} from '../../src/chains/evm/chain-config.mjs';

const NODE_A = 'https://node-a.example/rpc';
const NODE_B = 'https://node-b.example/rpc';

function makeClock(start = 1_000_000) {
  const state = { now: start };
  return { state, now: () => state.now, advance: (ms) => { state.now += ms; } };
}

function httpError(status) {
  const err = new Error(`HTTP ${status}`);
  err.status = status;
  return err;
}

describe('EVM JSON-RPC 执行器：确定性错误 vs 网络错误', () => {
  it('revert（-32000）不冷却节点、不换节点，直接返回 null', async () => {
    const clock = makeClock();
    const cooldownStore = {};
    const pool = createRpcPool({
      endpoints: [NODE_A, NODE_B],
      shouldCooldown: shouldCooldownHttpError,
      cooldownStore,
      now: clock.now
    });
    const calls = [];
    const send = async (url) => {
      calls.push(url);
      return { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted: erc20: transfer amount exceeds balance' } };
    };
    const res = await callEvmJsonRpc({
      pool,
      send,
      payload: { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0xabc' }, 'latest'] }
    });
    expect(res).toBeNull();
    expect(calls).toEqual([NODE_A]);
    expect(pool.isCooling(NODE_A)).toBe(false);
    expect(pool.isCooling(NODE_B)).toBe(false);
  });

  it('网络错误（503）冷却当前节点并切到下一个节点', async () => {
    const clock = makeClock();
    const pool = createRpcPool({
      endpoints: [NODE_A, NODE_B],
      shouldCooldown: shouldCooldownHttpError,
      cooldownStore: {},
      now: clock.now
    });
    const calls = [];
    const send = async (url, init, timeoutMs) => {
      calls.push({ url, timeoutMs });
      if (url === NODE_A) throw httpError(503);
      return { jsonrpc: '2.0', id: 1, result: '0x2a' };
    };
    const res = await callEvmJsonRpc({
      pool,
      send,
      payload: { jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: ['0xabc', 'latest'] },
      timeoutMs: 99_999
    });
    expect(res).toEqual({ jsonrpc: '2.0', id: 1, result: '0x2a' });
    expect(calls.map((c) => c.url)).toEqual([NODE_A, NODE_B]);
    // 超时按 5s 封顶（旧行为）
    expect(calls[0].timeoutMs).toBe(5000);
    expect(pool.isCooling(NODE_A)).toBe(true);
    expect(pool.isCooling(NODE_B)).toBe(false);
  });

  it('参数错误（-32602）同样不冷却节点', async () => {
    const clock = makeClock();
    const pool = createRpcPool({ endpoints: [NODE_A, NODE_B], shouldCooldown: shouldCooldownHttpError, now: clock.now });
    const send = async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid argument 0: hex string has length 38' } });
    expect(await callEvmJsonRpc({ pool, send, payload: { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [] } })).toBeNull();
    expect(pool.allCooling()).toBe(false);
  });

  it('callEvmRpcMethod 只返回 result；确定性错误返回 null', async () => {
    const clock = makeClock();
    const okPool = createRpcPool({ endpoints: [NODE_A], now: clock.now });
    const okSend = async () => ({ jsonrpc: '2.0', id: 7, result: '0x1' });
    expect(await callEvmRpcMethod({ pool: okPool, send: okSend, method: 'eth_chainId', params: [] })).toBe('0x1');

    const badPool = createRpcPool({ endpoints: [NODE_B], now: clock.now });
    const badSend = async () => ({ jsonrpc: '2.0', id: 7, error: { code: 3, message: 'execution reverted' } });
    expect(await callEvmRpcMethod({ pool: badPool, send: badSend, method: 'eth_call', params: [] })).toBeNull();
  });

  it('批量响应：全错误且确定性 → null；含 result → 原样返回数组', () => {
    const deterministic = classifyEvmRpcResult([
      { id: 0, error: { code: -32000, message: 'execution reverted' } },
      { id: 1, error: { code: -32000, message: 'execution reverted' } }
    ]);
    expect(deterministic).toEqual({ type: 'success', value: null });

    const mixed = classifyEvmRpcResult([{ id: 0, result: '0x1' }, { id: 1, error: { code: -32000, message: 'execution reverted' } }]);
    expect(mixed.type).toBe('success');
    expect(Array.isArray(mixed.value)).toBe(true);

    const network = classifyEvmRpcResult([{ id: 0, error: { code: -32005, message: 'rate limit exceeded' } }]);
    expect(network).toEqual({ type: 'retry', cooldownMs: EVM_RPC_COOLDOWN_MS, error: expect.any(Error) });
  });

  it('错误分类与只读判定的已知答案', () => {
    expect(isDeterministicEvmRpcError({ code: -32000, message: 'execution reverted' })).toBe(true);
    expect(isDeterministicEvmRpcError({ code: 3, message: 'execution reverted: INSUFFICIENT_OUTPUT_AMOUNT' })).toBe(true);
    expect(isDeterministicEvmRpcError({ code: -32005, message: 'rate limit exceeded' })).toBe(false);
    expect(isDeterministicEvmRpcError({ code: -32603, message: 'timeout while waiting for node' })).toBe(false);
    expect(isDeterministicEvmRpcError(null)).toBe(false);

    expect(isDeterministicEvmBatchError([{ error: { code: -32000, message: 'execution reverted' } }])).toBe(true);
    expect(isDeterministicEvmBatchError([{ result: '0x1' }])).toBe(false);

    expect(isReadOnlyEvmPayload([{ method: 'eth_sendRawTransaction' }])).toBe(true);
    expect(isReadOnlyEvmPayload({ method: 'eth_sendRawTransaction' })).toBe(false);
    expect(isReadOnlyEvmPayload({ method: 'eth_call' })).toBe(true);
  });
});

function expectErrorCode(fn, code) {
  let caught = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught.code).toBe(code);
}

describe('EVM 链配置与 RPC 端点选择', () => {
  const chains = {
    eth: { chainId: 1, symbol: 'ETH', explorer: 'https://etherscan.io/tx/', rpcs: [NODE_A, NODE_B] },
    base: { chainId: 8453, symbol: 'ETH', rpc: 'https://base.example/rpc' },
    arc: { chainId: 5042, symbol: 'USDC', rpcs: [] }
  };

  it('端点选择：rpcs[] 优先，退回单条 rpc，空列表返回 []', () => {
    expect(resolveEvmRpcEndpoints(chains.eth)).toEqual([NODE_A, NODE_B]);
    expect(resolveEvmRpcEndpoints(chains.base)).toEqual(['https://base.example/rpc']);
    expect(resolveEvmRpcEndpoints(chains.arc)).toEqual([]);
    expect(resolveEvmRpcEndpoints(null)).toEqual([]);
  });

  it('未知链 / 无节点都是确定性错误（code 可被旧层映射）', () => {
    expect(() => resolveEvmChainConfig(chains, 'nope')).toThrow(/Unsupported EVM chain/);
    expectErrorCode(() => resolveEvmChainConfig(chains, 'nope'), 'EVM_UNSUPPORTED_CHAIN');
    expectErrorCode(() => resolveEvmChainConfig(chains, 'arc'), 'EVM_RPC_ENDPOINTS_MISSING');
    expectErrorCode(() => createEvmRpcPoolForChain({ cfg: chains.arc }), 'EVM_RPC_ENDPOINTS_MISSING');
    const ok = resolveEvmChainConfig(chains, 'ETH');
    expect(ok.key).toBe('eth');
    expect(ok.chainId).toBe(1);
    expect(ok.endpoints).toEqual([NODE_A, NODE_B]);
  });

  it('chainId 反查与参数归一', () => {
    expect(findEvmChainKeyByChainId(chains, 8453)).toBe('base');
    expect(findEvmChainKeyByChainId(chains, '5042')).toBe('arc');
    expect(findEvmChainKeyByChainId(chains, 999)).toBeNull();
    expect(normalizeEvmChainId('0x1')).toBe(1);
    expect(normalizeEvmChainId('5042')).toBe(5042);
    expect(normalizeEvmChainId(8453.9)).toBe(null);
    expect(normalizeEvmChainId('abc')).toBeNull();
  });

  it('节点池按链冷却表共享（冷却后 order() 把该节点排到后面）', () => {
    let now = 0;
    const store = {};
    const pool = createEvmRpcPoolForChain({ cfg: chains.eth, cooldownStore: store, now: () => now });
    pool.cooldown(NODE_A, 1000);
    expect(pool.isCooling(NODE_A)).toBe(true);
    expect(pool.order()).toEqual([NODE_B]);
    now = 2000;
    expect(pool.order()).toEqual([NODE_A, NODE_B]);
  });
});
