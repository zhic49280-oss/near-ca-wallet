// 特征测试（Characterization Tests）：钉住“迁移前”各链 RPC 故障切换的现有行为。
// 目的：把重复的故障切换/冷却逻辑统一到 src/infra 时，证明对外行为没有变化。
// 只通过模块对外导出的函数 + 模拟网络响应进行，不读源码文本。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const chain = require('../../src/app-bundle.js').contracts;

const NEAR_URLS = ['https://free.rpc.fastnear.com', 'https://near.drpc.org', 'https://rpc.mainnet.near.org'];
const SOL_URLS = chain.SOLANA_RPC_ENDPOINTS.slice();

const res = (body, status = 200, statusText = 'OK') => ({
  ok: status >= 200 && status < 300,
  status,
  statusText,
  text: async () => JSON.stringify(body),
  json: async () => body
});

let realFetch;
let calls;
function mockFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push(String(url));
    return handler(String(url), options);
  };
}

beforeEach(() => {
  realFetch = globalThis.fetch;
  // 只伪造 Date，不伪造 setTimeout：这样可以“快进”90 秒冷却而不影响超时定时器
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 10 * 60_000 * (globalThis.__charTick = (globalThis.__charTick || 0) + 1));
  for (const k of Object.keys(globalThis.__nearRpc429Until || {})) delete globalThis.__nearRpc429Until[k];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

describe('[旧行为] EVM callEvmRpc', () => {
  const urls = (key) => chain.EVM_CHAINS[key].rpcs;
  const payload = { jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] };

  it('主节点正常：返回其结果，只请求一次', async () => {
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: '0x10' }));
    const r = await chain.callEvmRpc('base', payload);
    expect(r).toMatchObject({ result: '0x10' });
    expect(calls).toEqual([urls('base')[0]]);
  });

  it('主节点网络错误：自动用备用节点，主节点随后被冷却跳过，冷却到期后恢复', async () => {
    const [primary, backup] = urls('arb');
    mockFetch((u) => {
      if (u === primary) throw new TypeError('Failed to fetch');
      return res({ jsonrpc: '2.0', id: 1, result: '0x20' });
    });
    expect(await chain.callEvmRpc('arb', payload)).toMatchObject({ result: '0x20' });
    expect(calls).toContain(primary);
    expect(calls).toContain(backup);

    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: '0x21' }));
    await chain.callEvmRpc('arb', payload);
    expect(calls[0]).not.toBe(primary); // 冷却中，直接跳过

    vi.setSystemTime(Date.now() + 91_000);
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: '0x22' }));
    await chain.callEvmRpc('arb', payload);
    expect(calls[0]).toBe(primary); // 冷却结束，恢复使用主节点
  });

  it('确定性错误（如合约 revert）：返回 null，且不再尝试其他节点', async () => {
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'execution reverted' } }));
    expect(await chain.callEvmRpc('op', payload)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('所有节点都失败：返回 null（不抛错）', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await chain.callEvmRpc('bsc', payload)).toBeNull();
    expect(calls.length).toBeGreaterThanOrEqual(urls('bsc').length);
  });

  it('发送交易（非只读）：按顺序依次尝试，主节点 HTTP 500 后用下一个', async () => {
    const [primary, second] = urls('pol');
    const send = { jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: ['0xabc'] };
    mockFetch((u) => (u === primary ? res({ error: 'boom' }, 500, 'Server Error') : res({ jsonrpc: '2.0', id: 1, result: '0xhash' })));
    expect(await chain.callEvmRpc('pol', send)).toMatchObject({ result: '0xhash' });
    expect(calls).toEqual([primary, second]);
  });

  it('只配置了一个节点的链：失败返回 null', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await chain.callEvmRpc('hype', payload)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('未知链：返回 null，不发请求', async () => {
    mockFetch(() => res({}));
    expect(await chain.callEvmRpc('nope', payload)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe('[旧行为] Solana callSolanaRpc', () => {
  const [primary, backup] = SOL_URLS;

  it('主节点正常：返回 result，只请求一次', async () => {
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: 123 }));
    expect(await chain.callSolanaRpc('getSlot', [])).toBe(123);
    expect(calls).toEqual([primary]);
  });

  it('主节点网络错误：用备用节点；主节点被冷却，冷却到期后恢复', async () => {
    mockFetch((u) => {
      if (u === primary) throw new TypeError('Failed to fetch');
      return res({ jsonrpc: '2.0', id: 1, result: 7 });
    });
    expect(await chain.callSolanaRpc('getSlot', [])).toBe(7);
    expect(calls).toContain(backup);

    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: 8 }));
    await chain.callSolanaRpc('getSlot', []);
    expect(calls).toEqual([backup]); // 主节点冷却中

    vi.setSystemTime(Date.now() + 91_000);
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: 9 }));
    await chain.callSolanaRpc('getSlot', []);
    expect(calls[0]).toBe(primary);
  });

  it('发送交易遇到确定性错误（参数无效）：立即抛出，不浪费备用节点请求，也不误冷却健康主节点', async () => {
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid params' } }));
    await expect(chain.callSolanaRpc('sendTransaction', ['tx'])).rejects.toThrow('invalid params');
    expect(calls).toEqual([primary]);

    // 紧接着下一次正常请求仍优先走主节点（证明主节点没被误冷却）
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: 99 }));
    expect(await chain.callSolanaRpc('getSlot', [])).toBe(99);
    expect(calls).toEqual([primary]);
  });

  it('发送交易遇到“余额不足/模拟失败”类错误：立即抛出，不再尝试备用节点', async () => {
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, error: { code: -32002, message: 'Transaction simulation failed: insufficient funds' } }));
    await expect(chain.callSolanaRpc('sendTransaction', ['tx'])).rejects.toThrow(/insufficient/i);
    expect(calls).toEqual([primary]);
  });

  it('发送交易时主节点 HTTP 429：改用备用节点', async () => {
    mockFetch((u) => (u === primary ? res({ error: 'rate limited' }, 429, 'Too Many') : res({ jsonrpc: '2.0', id: 1, result: 'sig' })));
    expect(await chain.callSolanaRpc('sendTransaction', ['tx'])).toBe('sig');
    expect(calls).toEqual([primary, backup]);
  });

  it('所有节点都失败：抛出错误', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(chain.callSolanaRpc('getSlot', [])).rejects.toThrow();
  });

  it('所有节点都在冷却：仍会重试（不会直接失败）', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    await chain.callSolanaRpc('getSlot', []).catch(() => null); // 两个节点都进入冷却
    mockFetch(() => res({ jsonrpc: '2.0', id: 1, result: 5 }));
    expect(await chain.callSolanaRpc('getSlot', [])).toBe(5);
  });
});

describe('[旧行为] NEAR nearRpcPostAsync', () => {
  const payload = { jsonrpc: '2.0', id: 'x', method: 'query', params: {} };

  it('第一个节点正常：返回结果，只请求一次', async () => {
    mockFetch(() => res({ jsonrpc: '2.0', id: 'x', result: { ok: 1 } }));
    const r = await chain.nearRpcPostAsync(payload);
    expect(r.result).toEqual({ ok: 1 });
    expect(calls).toEqual([NEAR_URLS[0]]);
  });

  it('第一个节点网络错误：切到第二个，并冷却第一个', async () => {
    mockFetch((u) => {
      if (u === NEAR_URLS[0]) throw new TypeError('Failed to fetch');
      return res({ jsonrpc: '2.0', id: 'x', result: 'b' });
    });
    expect((await chain.nearRpcPostAsync(payload)).result).toBe('b');
    expect(calls).toEqual([NEAR_URLS[0], NEAR_URLS[1]]);

    mockFetch(() => res({ jsonrpc: '2.0', id: 'x', result: 'c' }));
    await chain.nearRpcPostAsync(payload);
    expect(calls).toEqual([NEAR_URLS[1]]); // 第一个冷却中
  });

  it('账户不存在（确定性错误）：直接返回错误响应，不再尝试其他节点', async () => {
    mockFetch(() => res({ jsonrpc: '2.0', id: 'x', error: { cause: { name: 'UNKNOWN_ACCOUNT' }, message: 'x' } }));
    const r = await chain.nearRpcPostAsync(payload);
    expect(r.error.cause.name).toBe('UNKNOWN_ACCOUNT');
    expect(calls).toHaveLength(1);
  });

  it('限流类错误：冷却该节点并换下一个', async () => {
    mockFetch((u) =>
      u === NEAR_URLS[0]
        ? res({ jsonrpc: '2.0', id: 'x', error: { message: 'rate limit exceeded' } })
        : res({ jsonrpc: '2.0', id: 'x', result: 'ok2' })
    );
    expect((await chain.nearRpcPostAsync(payload)).result).toBe('ok2');
    expect(calls).toEqual([NEAR_URLS[0], NEAR_URLS[1]]);
  });

  it('所有节点都失败：抛出错误', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(chain.nearRpcPostAsync(payload)).rejects.toThrow();
    expect(calls).toEqual(NEAR_URLS);
  });

  it('调用方取消：抛出 AbortError，不再尝试后续节点', async () => {
    const ac = new AbortController();
    mockFetch(() => {
      ac.abort();
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    });
    await expect(chain.nearRpcPostAsync(payload, 8000, ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(1);
  });
});
