// Chains · Solana RPC 适配器真实行为测试：链特有失败分类、读写方法对冲策略、签名状态解释。
import { describe, it, expect } from 'vitest';
import {
  SOLANA_RPC_COOLDOWN_MS,
  SOLANA_RPC_HEDGE_MS,
  classifySolanaRpcResponse,
  createSolanaRpcCaller,
  interpretSignatureStatuses,
  isLocalSolanaProxy,
  isSolanaReadOnlyMethod,
  isSolanaDeterministicRpcError
} from '../../src/chains/solana/rpc.mjs';

const A = 'https://solana-a.test';
const B = 'http://127.0.0.1:8899/solana-rpc';

describe('Solana 失败判定：确定性错误 vs 节点抖动', () => {
  it('模拟失败 / blockhash 过期 / 余额不足 都是确定性错误', () => {
    expect(isSolanaDeterministicRpcError({ message: 'Transaction simulation failed: Error processing Instruction 0' })).toBe(true);
    expect(isSolanaDeterministicRpcError({ message: 'Blockhash not found' })).toBe(true);
    expect(isSolanaDeterministicRpcError({ message: 'insufficient lamports 123, need 456' })).toBe(true);
    expect(isSolanaDeterministicRpcError({ code: -32602, message: 'Invalid params' })).toBe(true);
    expect(isSolanaDeterministicRpcError({ code: -32000, message: 'custom program error: 0x1' })).toBe(true);
  });

  it('限流 / 超时 / 节点不可用 视为抖动（应换节点而不是判死）', () => {
    expect(isSolanaDeterministicRpcError({ message: 'rate limit exceeded' })).toBe(false);
    expect(isSolanaDeterministicRpcError({ message: 'Too many requests' })).toBe(false);
    expect(isSolanaDeterministicRpcError({ message: 'Gateway timeout' })).toBe(false);
    expect(isSolanaDeterministicRpcError({ message: 'node is unavailable' })).toBe(false);
    // 即便带了 -32000，只要消息是限流就不能判死
    expect(isSolanaDeterministicRpcError({ code: -32000, message: 'rate limit exceeded' })).toBe(false);
  });

  it('响应分类：有 result 无 error 才是 ok', () => {
    expect(classifySolanaRpcResponse({ result: { value: 1 } })).toBe('ok');
    expect(classifySolanaRpcResponse({ result: undefined })).toBe('retry');
    expect(classifySolanaRpcResponse({ error: { message: 'Transaction simulation failed' } })).toBe('fatal');
    expect(classifySolanaRpcResponse({ error: { message: 'rate limit exceeded' } })).toBe('retry');
  });
});

describe('读写方法与本地代理策略', () => {
  it('只有只读方法允许对冲', () => {
    expect(isSolanaReadOnlyMethod('getBalance')).toBe(true);
    expect(isSolanaReadOnlyMethod('getTokenAccountsByOwner')).toBe(true);
    expect(isSolanaReadOnlyMethod('sendTransaction')).toBe(false);
    expect(isSolanaReadOnlyMethod('simulateTransaction')).toBe(false);
  });

  it('本地代理节点识别与常量口径', () => {
    expect(isLocalSolanaProxy('http://127.0.0.1:8899/solana-rpc')).toBe(true);
    expect(isLocalSolanaProxy('https://api.mainnet-beta.solana.com')).toBe(false);
    expect(SOLANA_RPC_HEDGE_MS).toBe(800);
    expect(SOLANA_RPC_COOLDOWN_MS).toBe(90_000);
  });
});

describe('createSolanaRpcCaller：真实执行路径', () => {
  it('确定性错误只打一个节点、不冷却', async () => {
    const calls = [];
    const cooldownStore = {};
    const caller = createSolanaRpcCaller({
      endpoints: [A, B],
      cooldownStore,
      now: () => 1_000,
      send: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Transaction simulation failed' } };
      }
    });

    await expect(caller.call('simulateTransaction', ['tx'])).rejects.toThrow(/simulation failed/i);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(A);
    expect(calls[0].body).toEqual({ jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: ['tx'] });
    expect(cooldownStore[A]).toBeUndefined();
  });

  it('节点抖动：换节点并按 90s 冷却（请求体 id/method 保真）', async () => {
    const calls = [];
    const cooldownStore = {};
    const clock = 2_000;
    const caller = createSolanaRpcCaller({
      endpoints: [A, B],
      cooldownStore,
      now: () => clock,
      send: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        if (url === A) return { error: { message: 'Too many requests' } };
        return { result: { value: 0 } };
      }
    });

    const res = await caller.call('getBalance', ['addr'], 5000);
    expect(res).toEqual({ value: 0 });
    expect(calls.map((c) => c.url)).toEqual([A, B]);
    expect(calls[1].body.method).toBe('getBalance');
    expect(cooldownStore[A]).toBe(clock + SOLANA_RPC_COOLDOWN_MS);
  });

  it('传输层抛错（429）也会冷却并换节点', async () => {
    const urls = [];
    const cooldownStore = {};
    const caller = createSolanaRpcCaller({
      endpoints: [A, B],
      cooldownStore,
      now: () => 3_000,
      send: async (url) => {
        urls.push(url);
        if (url === A) {
          const err = new Error('HTTP 429');
          err.status = 429;
          throw err;
        }
        return { result: 'ok' };
      }
    });
    expect(await caller.call('getEpochInfo', [])).toBe('ok');
    expect(urls).toEqual([A, B]);
    expect(cooldownStore[A]).toBe(3_000 + SOLANA_RPC_COOLDOWN_MS);
  });
});

describe('interpretSignatureStatuses', () => {
  it('查不到 → pending', () => {
    expect(interpretSignatureStatuses({ value: [null] })).toEqual({ state: 'pending', status: null, error: null });
    expect(interpretSignatureStatuses(null)).toEqual({ state: 'pending', status: null, error: null });
  });

  it('err 非空 → failed（带链上错误）', () => {
    const verdict = interpretSignatureStatuses({
      value: [{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'Custom'] } }]
    });
    expect(verdict.state).toBe('failed');
    expect(verdict.error).toEqual({ InstructionError: [0, 'Custom'] });
  });

  it('processed/confirmed/finalized 的区分', () => {
    expect(interpretSignatureStatuses({ value: [{ confirmationStatus: 'processed', err: null }] }).state).toBe('pending');
    expect(interpretSignatureStatuses({ value: [{ confirmationStatus: 'confirmed', err: null }] }).state).toBe('confirmed');
    expect(interpretSignatureStatuses({ value: [{ confirmationStatus: 'finalized', err: null }] }).state).toBe('confirmed');
  });

  it('meta.err 同样判失败', () => {
    const verdict = interpretSignatureStatuses({ value: [{ confirmationStatus: 'confirmed', meta: { err: { Custom: 1 } } }] });
    expect(verdict.state).toBe('failed');
    expect(verdict.error).toEqual({ Custom: 1 });
  });
});
