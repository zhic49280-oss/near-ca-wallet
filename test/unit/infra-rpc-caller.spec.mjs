// Infra · JSON-RPC 节点池真实行为测试：确定性错误不冷却、网络错误才换节点、冷却时长与竞速窗口。
import { describe, it, expect } from 'vitest';
import {
  RETRYABLE_HTTP_STATUSES,
  createJsonRpcCaller,
  createRpcPool,
  raceWithGraceWindow,
  shouldCooldownHttpError
} from '../../src/infra/rpc-pool.mjs';

const A = 'https://rpc-a.test';
const B = 'https://rpc-b.test';

function httpError(status) {
  const err = new Error(`HTTP ${status}`);
  err.status = status;
  return err;
}

describe('shouldCooldownHttpError：传输层冷却判定', () => {
  it('网络错误（无 status）/ AbortError 冷却', () => {
    const net = new Error('Failed to fetch');
    expect(shouldCooldownHttpError(net)).toBe(true);
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(shouldCooldownHttpError(abort)).toBe(true);
  });

  it('限流/鉴权/网关状态冷却', () => {
    for (const status of RETRYABLE_HTTP_STATUSES) expect(shouldCooldownHttpError(httpError(status))).toBe(true);
    expect(shouldCooldownHttpError(httpError(500))).toBe(true);
    expect(shouldCooldownHttpError(httpError(503))).toBe(true);
  });

  it('确定性 4xx 不冷却节点', () => {
    expect(shouldCooldownHttpError(httpError(400))).toBe(false);
    expect(shouldCooldownHttpError(httpError(404))).toBe(false);
    expect(shouldCooldownHttpError(httpError(422))).toBe(false);
  });
});

describe('createJsonRpcCaller：确定性错误 vs 节点故障', () => {
  it('确定性错误：立即抛、不冷却、不再尝试第二个节点', async () => {
    const attempts = [];
    const cooldownStore = {};
    let clock = 1_000_000;
    const caller = createJsonRpcCaller({
      endpoints: [A, B],
      now: () => clock,
      cooldownStore,
      send: async (url) => {
        attempts.push(url);
        return { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Transaction simulation failed: custom program error' } };
      },
      classifyError: ({ message }) => (/simulation/i.test(message) ? 'fatal' : 'retry')
    });

    await expect(caller.call('sendTransaction', ['base64tx'])).rejects.toThrow(/simulation failed/i);
    expect(attempts).toEqual([A]);
    expect(cooldownStore[A]).toBeUndefined();
  });

  it('网络错误：换下一个节点并冷却坏节点 90s', async () => {
    const attempts = [];
    const cooldownStore = {};
    let clock = 2_000_000;
    const caller = createJsonRpcCaller({
      endpoints: [A, B],
      now: () => clock,
      cooldownStore,
      send: async (url) => {
        attempts.push(url);
        if (url === A) throw httpError(429);
        return { jsonrpc: '2.0', id: 1, result: { value: 42 } };
      }
    });

    const result = await caller.call('getBalance', ['addr']);
    expect(result).toEqual({ value: 42 });
    expect(attempts).toEqual([A, B]);
    expect(cooldownStore[A]).toBe(clock + 90_000);
    expect(cooldownStore[B]).toBeUndefined();
  });

  it('确定性 4xx 换节点但不冷却（参数错误不该熔断健康节点）', async () => {
    const attempts = [];
    const cooldownStore = {};
    const caller = createJsonRpcCaller({
      endpoints: [A, B],
      now: () => 3_000_000,
      cooldownStore,
      send: async (url) => {
        attempts.push(url);
        if (url === A) throw httpError(400);
        return { jsonrpc: '2.0', id: 1, result: 'ok' };
      }
    });
    expect(await caller.call('getAccountInfo', [])).toBe('ok');
    expect(attempts).toEqual([A, B]);
    expect(cooldownStore[A]).toBeUndefined();
  });

  it('可重试响应：按默认冷却时长冷却后换节点', async () => {
    const attempts = [];
    const cooldownStore = {};
    const clock = 4_000_000;
    const caller = createJsonRpcCaller({
      endpoints: [A, B],
      now: () => clock,
      cooldownStore,
      defaultCooldownMs: 45_000,
      send: async (url) => {
        attempts.push(url);
        if (url === A) return { error: { message: 'rate limit exceeded' } };
        return { result: 'ok' };
      }
    });
    expect(await caller.call('getEpochInfo', [])).toBe('ok');
    expect(attempts).toEqual([A, B]);
    expect(cooldownStore[A]).toBe(clock + 45_000);
  });

  it('冷却中的节点被跳过', async () => {
    const attempts = [];
    const cooldownStore = { [A]: 5_000_000 + 60_000 };
    const caller = createJsonRpcCaller({
      endpoints: [A, B],
      now: () => 5_000_000,
      cooldownStore,
      send: async (url) => {
        attempts.push(url);
        return { result: 'ok' };
      }
    });
    expect(await caller.call('getBalance', [])).toBe('ok');
    expect(attempts).toEqual([B]);
  });
});

describe('raceWithGraceWindow：首个有效结果后放弃慢分支', () => {
  it('只等待 graceMs 便返回，未完成项为 null', async () => {
    const slow = new Promise((resolve) => setTimeout(() => resolve('slow'), 200));
    const fast = Promise.resolve('fast');
    const started = Date.now();
    const results = await raceWithGraceWindow([fast, slow], (v) => Boolean(v), 20, 500, null);
    expect(Date.now() - started).toBeLessThan(150);
    expect(results[0]).toEqual({ status: 'fulfilled', value: 'fast' });
    expect(results[1]).toBeNull();
  });

  it('空列表返回空数组', async () => {
    expect(await raceWithGraceWindow([], () => true, 10, 10, null)).toEqual([]);
  });
});

describe('createRpcPool 仍保持原有语义（回归）', () => {
  it('fatal 立即抛出且不冷却', async () => {
    const cooldownStore = {};
    const pool = createRpcPool({ endpoints: [A, B], cooldownStore, now: () => 1 });
    const attempts = [];
    await expect(
      pool.run(async (url) => {
        attempts.push(url);
        return { type: 'fatal', error: new Error('revert') };
      })
    ).rejects.toThrow(/revert/);
    expect(attempts).toEqual([A]);
    expect(cooldownStore[A]).toBeUndefined();
  });
});
