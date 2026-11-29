// 基础设施层真实行为测试：RPC 节点池与 HTTP 请求。全部调用真实代码，不读源码文本。
import { describe, it, expect, vi } from 'vitest';
import { createRpcPool, success, retry, fatal } from '../../src/infra/rpc-pool.mjs';
import { requestJson, ERR_ABORTED, ERR_TIMEOUT } from '../../src/infra/http.mjs';

const A = 'https://rpc-a.test';
const B = 'https://rpc-b.test';
const C = 'https://rpc-c.test';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

describe('RpcPool 故障切换', () => {
  it('主节点正常时只用主节点', async () => {
    const pool = createRpcPool({ endpoints: [A, B] });
    const calls = [];
    const v = await pool.run(async (u) => (calls.push(u), success('ok')));
    expect(v).toBe('ok');
    expect(calls).toEqual([A]);
  });

  it('主节点挂了（抛错）自动切到备用节点', async () => {
    const pool = createRpcPool({ endpoints: [A, B] });
    const calls = [];
    const v = await pool.run(async (u) => {
      calls.push(u);
      if (u === A) throw new Error('ECONNRESET');
      return success('from-b');
    });
    expect(v).toBe('from-b');
    expect(calls).toEqual([A, B]);
  });

  it('节点返回 retry（如 HTTP 429/5xx）也会切换', async () => {
    const pool = createRpcPool({ endpoints: [A, B] });
    const v = await pool.run(async (u) => (u === A ? retry(30_000) : success('b')));
    expect(v).toBe('b');
  });

  it('失败的节点进入冷却，下次直接跳过', async () => {
    const c = clock();
    const pool = createRpcPool({ endpoints: [A, B], now: c.now });
    await pool.run(async (u) => (u === A ? retry(90_000) : success('b')));
    expect(pool.isCooling(A)).toBe(true);
    const calls = [];
    await pool.run(async (u) => (calls.push(u), success('x')));
    expect(calls).toEqual([B]);
  });

  it('冷却到期后恢复使用主节点', async () => {
    const c = clock();
    const pool = createRpcPool({ endpoints: [A, B], now: c.now });
    await pool.run(async (u) => (u === A ? retry(90_000) : success('b')));
    c.advance(90_001);
    expect(pool.isCooling(A)).toBe(false);
    const calls = [];
    await pool.run(async (u) => (calls.push(u), success('x')));
    expect(calls).toEqual([A]);
  });

  it('所有节点都在冷却时，宁可重试也不直接失败', async () => {
    const c = clock();
    const pool = createRpcPool({ endpoints: [A, B], now: c.now });
    pool.cooldown(A, 60_000);
    pool.cooldown(B, 60_000);
    expect(pool.order()).toEqual([A, B]);
    const v = await pool.run(async () => success('still-works'));
    expect(v).toBe('still-works');
  });

  it('全部节点失败时抛出最后一个错误', async () => {
    const pool = createRpcPool({ endpoints: [A, B, C] });
    await expect(
      pool.run(async (u) => {
        throw new Error(`down:${u}`);
      })
    ).rejects.toThrow(`down:${C}`);
  });

  it('shouldCooldown 返回 false 的错误不会让节点进入冷却', async () => {
    const pool = createRpcPool({ endpoints: [A, B], shouldCooldown: (e) => !/client/.test(e.message) });
    await pool.run(async (u) => {
      if (u === A) throw new Error('client error');
      return success('b');
    });
    expect(pool.isCooling(A)).toBe(false);
  });

  it('调用方取消请求时立即中止，不再尝试后续节点', async () => {
    const pool = createRpcPool({ endpoints: [A, B] });
    const ac = new AbortController();
    const calls = [];
    const p = pool.run(
      async (u) => {
        calls.push(u);
        ac.abort();
        throw new Error('aborted by caller');
      },
      { signal: ac.signal }
    );
    await expect(p).rejects.toMatchObject({ name: 'AbortError', code: 'ABORTED' });
    expect(calls).toEqual([A]);
    expect(pool.isCooling(A)).toBe(false);
  });

  it('attempt 返回非法值是编程错误，必须抛出而不是被当成节点故障吞掉', async () => {
    const pool = createRpcPool({ endpoints: [A, B] });
    await expect(pool.run(async () => 'oops')).rejects.toThrow(/must return success\(\), retry\(\), or fatal\(\)/);
    expect(pool.isCooling(A)).toBe(false);
  });

  it('fatal 返回确定性业务错误：立即抛出，不冷却当前节点，也不请求备用节点', async () => {
    const pool = createRpcPool({ endpoints: [A, B] });
    const calls = [];
    await expect(
      pool.run(async (u) => {
        calls.push(u);
        return fatal(new Error('execution reverted'));
      })
    ).rejects.toThrow('execution reverted');
    expect(calls).toEqual([A]);
    expect(pool.isCooling(A)).toBe(false);
  });

  it('延迟对冲竞速（hedgeDelayMs）：主节点慢时自动并发备用，慢节点被取消后不被误冷却', async () => {
    const pool = createRpcPool({ endpoints: [A, B, C] });
    const calls = [];
    const v = await pool.run(
      async (u, sig) => {
        calls.push(u);
        if (u === A) {
          await new Promise((_r, rej) => sig.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
        }
        return success('fast-backup');
      },
      { hedgeDelayMs: 15 }
    );
    expect(v).toBe('fast-backup');
    expect(calls).toEqual([A, B]);
    expect(pool.isCooling(A)).toBe(false);
  });

  it('延迟对冲竞速：前两个节点都失败时，自动顺序回退到第 3 个节点', async () => {
    const pool = createRpcPool({ endpoints: [A, B, C] });
    const v = await pool.run(
      async (u) => (u === C ? success('from-c') : retry(30_000, new Error(`fail:${u}`))),
      { hedgeDelayMs: 10 }
    );
    expect(v).toBe('from-c');
    expect(pool.isCooling(A)).toBe(true);
    expect(pool.isCooling(B)).toBe(true);
  });

  it('preferFirstAlone：本地代理优先单独尝试，成功即返回，不触发公共节点', async () => {
    const LOCAL = 'http://127.0.0.1:8080/solana-rpc';
    const pool = createRpcPool({ endpoints: [LOCAL, A, B] });
    const calls = [];
    const v = await pool.run(
      async (u) => (calls.push(u), success('local-ok')),
      { hedgeDelayMs: 5, preferFirstAlone: (u) => u.endsWith('/solana-rpc') }
    );
    expect(v).toBe('local-ok');
    expect(calls).toEqual([LOCAL]);
  });

  it('支持共享外部 cooldownStore 与 allCooling 检测', () => {
    const shared = {};
    const p1 = createRpcPool({ endpoints: [A, B], cooldownStore: shared });
    const p2 = createRpcPool({ endpoints: [A, B], cooldownStore: shared });
    expect(p1.allCooling()).toBe(false);
    p1.cooldown(A, 60_000);
    expect(p2.isCooling(A)).toBe(true);
    expect(p2.allCooling()).toBe(false);
    p2.cooldown(B, 60_000);
    expect(p1.allCooling()).toBe(true);
  });

  it('节点列表为空时创建失败', () => {
    expect(() => createRpcPool({ endpoints: [] })).toThrow();
  });
});

describe('requestJson', () => {
  const res = (body, status = 200, statusText = 'OK') => ({
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  });

  it('成功返回解析后的 JSON', async () => {
    const r = await requestJson(A, {}, 1000, { fetch: async () => res({ result: 42 }) });
    expect(r).toMatchObject({ ok: true, status: 200, data: { result: 42 } });
  });

  it('HTTP 错误不抛出，返回 ok=false 与状态码，由调用方决定如何处理', async () => {
    const r = await requestJson(A, {}, 1000, {
      fetch: async () => res({ error: 'rate limited' }, 429, 'Too Many Requests')
    });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(429);
    expect(r.data).toEqual({ error: 'rate limited' });
  });

  it('返回非 JSON 时 data 为 null，rawText 保留原文', async () => {
    const r = await requestJson(A, {}, 1000, { fetch: async () => res('<html>502</html>', 502, 'Bad Gateway') });
    expect(r.data).toBeNull();
    expect(r.rawText).toBe('<html>502</html>');
  });

  it('默认带 Accept 头，调用方的头会合并', async () => {
    const fetch = vi.fn(async () => res({}));
    await requestJson(A, { headers: { 'X-Test': '1' } }, 1000, { fetch });
    expect(fetch.mock.calls[0][1].headers).toEqual({ Accept: 'application/json', 'X-Test': '1' });
  });

  it('超时抛出 TIMEOUT', async () => {
    const hang = (_u, o) =>
      new Promise((_r, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    await expect(requestJson(A, {}, 20, { fetch: hang })).rejects.toMatchObject({ code: ERR_TIMEOUT });
  });

  it('调用方取消抛出 ABORTED（而不是 TIMEOUT）', async () => {
    const hang = (_u, o) =>
      new Promise((_r, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    const ac = new AbortController();
    const p = requestJson(A, { signal: ac.signal }, 5000, { fetch: hang });
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toMatchObject({ code: ERR_ABORTED });
  });

  it('请求发起前信号已取消，则不发出请求', async () => {
    const fetch = vi.fn();
    const ac = new AbortController();
    ac.abort();
    await expect(requestJson(A, { signal: ac.signal }, 1000, { fetch })).rejects.toMatchObject({ code: ERR_ABORTED });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('网络错误原样抛出（不被误判成超时）', async () => {
    await expect(
      requestJson(A, {}, 1000, {
        fetch: async () => {
          throw new Error('ECONNREFUSED');
        }
      })
    ).rejects.toThrow('ECONNREFUSED');
  });
});
