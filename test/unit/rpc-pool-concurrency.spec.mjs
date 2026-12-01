import { describe, expect, it, vi } from 'vitest';
import {
  createRpcPool,
  createSingleFlight,
  mapWithConcurrency,
  shouldCooldownHttpError,
  success,
  retry,
  fatal
} from '../../src/infra/rpc-pool.mjs';

describe('mapWithConcurrency：只读扇出的并发阀', () => {
  it('并发上限生效、结果顺序与输入一致、worker 收到下标', async () => {
    let active = 0;
    let peak = 0;
    const seen = [];
    const items = [5, 4, 3, 2, 1, 0, 7, 8, 9];
    const out = await mapWithConcurrency(items, 3, async (item, index) => {
      active += 1;
      peak = Math.max(peak, active);
      seen.push(index);
      await new Promise((r) => setTimeout(r, item === 0 ? 1 : 2));
      active -= 1;
      return item * 10;
    });
    expect(out).toEqual(items.map((n) => n * 10));
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(0);
    expect(new Set(seen).size).toBe(items.length);
  });

  it('空列表/非法 limit 不炸：空返回 []，limit 0 按 1 串行', async () => {
    expect(await mapWithConcurrency([], 3, async () => 1)).toEqual([]);
    const out = await mapWithConcurrency([1, 2], 0, async (n) => n);
    expect(out).toEqual([1, 2]);
  });

  it('worker 抛错原样上抛（由调用方决定降级）', async () => {
    await expect(mapWithConcurrency([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error('boom');
      return n;
    })).rejects.toThrow('boom');
  });
});

describe('createSingleFlight：单飞 + TTL + scope 隔离', () => {
  it('并发同 key 只执行一次 loader，结果共享', async () => {
    const flight = createSingleFlight({ ttlMs: 10000 });
    const loader = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return { value: 42 };
    });
    const [a, b, c] = await Promise.all([flight.run('k', loader), flight.run('k', loader), flight.run('k', loader)]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it('TTL 边界：9999ms 命中、10000ms 重新加载（注入时钟）', async () => {
    let clock = 5000;
    const flight = createSingleFlight({ ttlMs: 10000, now: () => clock });
    const loader = vi.fn(async () => ({ n: 1 }));
    await flight.run('k', loader);
    clock += 9999;
    await flight.run('k', loader);
    expect(loader).toHaveBeenCalledTimes(1);
    clock += 1;
    await flight.run('k', loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('scope 改变视为未命中（隔离测试替换的 fetch 实现）', async () => {
    const flight = createSingleFlight({ ttlMs: 10000 });
    const loader = vi.fn(async () => 1);
    const fetchA = () => {};
    const fetchB = () => {};
    await flight.run('k', loader, { scope: fetchA });
    await flight.run('k', loader, { scope: fetchA });
    expect(loader).toHaveBeenCalledTimes(1);
    await flight.run('k', loader, { scope: fetchB });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('loader 失败不入缓存，后续调用重试', async () => {
    const flight = createSingleFlight({ ttlMs: 10000 });
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error('net'))
      .mockResolvedValueOnce('ok');
    await expect(flight.run('k', loader)).rejects.toThrow('net');
    expect(await flight.run('k', loader)).toBe('ok');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('ttlMs=0 只做单飞不缓存；maxEntries 超出后淘汰最旧条目', async () => {
    const dedupeOnly = createSingleFlight({ ttlMs: 0 });
    const loader = vi.fn(async () => 'v');
    await dedupeOnly.run('k', loader);
    await dedupeOnly.run('k', loader);
    expect(loader).toHaveBeenCalledTimes(2);

    const capped = createSingleFlight({ ttlMs: 60000, maxEntries: 2 });
    await capped.run('a', async () => 'a');
    await capped.run('b', async () => 'b');
    await capped.run('c', async () => 'c');
    expect(capped.size).toBe(2);
    const reload = vi.fn(async () => 'a2');
    await capped.run('a', reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('节点冷却矩阵（mock 节点 + 注入时钟）', () => {
  const NODES = ['https://a', 'https://b', 'https://c'];

  async function runMatrix(outcomeFor) {
    let clock = 0;
    const calls = [];
    const pool = createRpcPool({
      endpoints: NODES,
      now: () => clock,
      shouldCooldown: shouldCooldownHttpError
    });
    let value = null;
    let error = null;
    try {
      value = await pool.run(async (url) => {
        calls.push(url);
        const outcome = outcomeFor(url);
        if (outcome instanceof Error) throw outcome;
        return outcome;
      });
    } catch (err) {
      error = err;
    }
    return { pool, calls, value, error, advance: (ms) => { clock += ms; }, clock: () => clock };
  }

  it('429：冷却该节点 90s 并换下一个，冷却期内跳过', async () => {
    const m = await runMatrix((url) => (url === 'https://a' ? Object.assign(new Error('rate'), { status: 429 }) : success('ok')));
    expect(m.value).toBe('ok');
    expect(m.calls).toEqual(['https://a', 'https://b']);
    expect(m.pool.isCooling('https://a')).toBe(true);
    expect(m.pool.isCooling('https://b')).toBe(false);
    m.calls.length = 0;
    await m.pool.run(async (url) => { m.calls.push(url); return success('again'); });
    expect(m.calls).toEqual(['https://b']);
  });

  it('400：换节点但不冷却（参数错误不熔断健康节点）', async () => {
    const m = await runMatrix((url) => (url === 'https://a' ? Object.assign(new Error('bad params'), { status: 400 }) : success('ok')));
    expect(m.value).toBe('ok');
    expect(m.calls).toEqual(['https://a', 'https://b']);
    expect(m.pool.isCooling('https://a')).toBe(false);
  });

  it('网络错误：冷却并继续第 2/3 个节点', async () => {
    const m = await runMatrix((url) => (url === 'https://c' ? success('third') : new TypeError('network down')));
    expect(m.value).toBe('third');
    expect(m.calls).toEqual(['https://a', 'https://b', 'https://c']);
    expect(m.pool.isCooling('https://a')).toBe(true);
    expect(m.pool.allCooling()).toBe(false);
  });

  it('retry(5000)：按调用方给的冷却时长，而不是默认 90s', async () => {
    let clock = 0;
    const pool = createRpcPool({ endpoints: NODES, now: () => clock });
    const value = await pool.run(async (url) => (url === 'https://a' ? retry(5000, new Error('busy')) : success('ok')));
    expect(value).toBe('ok');
    clock += 4999;
    expect(pool.isCooling('https://a')).toBe(true);
    clock += 1;
    expect(pool.isCooling('https://a')).toBe(false);
  });

  it('fatal：立即抛、不冷却、不再请求其他节点', async () => {
    const m = await runMatrix((url) => (url === 'https://a' ? fatal(new Error('revert')) : success('should-not-run')));
    expect(m.error).toBeInstanceOf(Error);
    expect(m.error.message).toBe('revert');
    expect(m.calls).toEqual(['https://a']);
    expect(m.pool.isCooling('https://a')).toBe(false);
  });

  it('全部节点冷却：退回完整列表重试，而不是直接失败', async () => {
    let clock = 0;
    const pool = createRpcPool({ endpoints: NODES, now: () => clock });
    pool.cooldown('https://a', 90000);
    pool.cooldown('https://b', 90000);
    pool.cooldown('https://c', 90000);
    expect(pool.allCooling()).toBe(true);
    const calls = [];
    const value = await pool.run(async (url) => { calls.push(url); return success('recovered'); });
    expect(value).toBe('recovered');
    expect(calls).toEqual(['https://a']);
  });
});
