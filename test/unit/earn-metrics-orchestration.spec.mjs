// Domain · Earn 抓取编排纯函数真实行为测试：并发限流、超时竞速、快照新鲜度、DeFiLlama 快照合并。
// 全部调用真实函数并断言运行结果（不读源码文本）；已知答案来自手算的固定数值。
import { describe, it, expect } from 'vitest';
import {
  isSnapshotFresh,
  mergeLlamaPoolsSnapshot,
  runTasksWithLimit,
  settleWithin
} from '../../src/domain/earn/metrics.mjs';

const delay = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

describe('runTasksWithLimit（并发限流）', () => {
  it('结果按入参顺序返回，且同时运行不超过 limit 个任务', async () => {
    let running = 0;
    let peak = 0;
    const taskFns = Array.from({ length: 12 }, (_, i) => async () => {
      running += 1;
      peak = Math.max(peak, running);
      await delay(5);
      running -= 1;
      return i * 10;
    });

    const results = await runTasksWithLimit(taskFns, 3);

    expect(peak).toBe(3);
    expect(results).toHaveLength(12);
    expect(results.map((r) => r.status)).toEqual(Array(12).fill('fulfilled'));
    expect(results.map((r) => r.value)).toEqual(taskFns.map((_, i) => i * 10));
  });

  it('单个任务抛错只标记该条 rejected，其余照常 fulfilled', async () => {
    const boom = new Error('rpc down');
    const results = await runTasksWithLimit(
      [async () => 'a', async () => { throw boom; }, async () => 'c'],
      2
    );
    expect(results[0]).toEqual({ status: 'fulfilled', value: 'a' });
    expect(results[1]).toEqual({ status: 'rejected', reason: boom });
    expect(results[2]).toEqual({ status: 'fulfilled', value: 'c' });
  });

  it('空数组返回空结果；limit 非数字时按 1 个并发执行', async () => {
    expect(await runTasksWithLimit([], 6)).toEqual([]);
    const order = [];
    const results = await runTasksWithLimit(
      [async () => { order.push(1); return 1; }, async () => { order.push(2); return 2; }],
      Number.NaN
    );
    expect(order).toEqual([1, 2]);
    expect(results.map((r) => r.value)).toEqual([1, 2]);
  });
});

describe('settleWithin（超时竞速）', () => {
  it('按时落地时返回真实值（不被 fallback 覆盖）', async () => {
    await expect(settleWithin(delay(1, 'live'), 50, 'fallback')).resolves.toBe('live');
  });

  it('超时未落地时返回 fallback，且不伪造数据', async () => {
    const never = new Promise(() => {});
    await expect(settleWithin(never, 10, { done: false })).resolves.toEqual({ done: false });
    await expect(settleWithin(never, 10)).resolves.toBeNull();
  });

  it('拒绝错误照常向上抛（调用方决定是否吞掉）', async () => {
    await expect(settleWithin(Promise.reject(new Error('429')), 50, 'x')).rejects.toThrow('429');
  });
});

describe('isSnapshotFresh（快照新鲜度）', () => {
  const now = 1_700_000_000_000;
  it('未超过 ttl 才算新鲜；边界相等即过期', () => {
    expect(isSnapshotFresh(now - 999, 1_000, now)).toBe(true);
    expect(isSnapshotFresh(now - 1_000, 1_000, now)).toBe(false);
    expect(isSnapshotFresh(now - 1_001, 1_000, now)).toBe(false);
    expect(isSnapshotFresh(now + 5, 1_000, now)).toBe(true); // 时钟回拨不算过期
  });

  it('时间戳/ttl 缺失或非法一律视为不新鲜', () => {
    for (const bad of [null, undefined, 0, -1, Number.NaN, 'abc']) {
      expect(isSnapshotFresh(bad, 1_000, now)).toBe(false);
    }
    expect(isSnapshotFresh(now, Number.NaN, now)).toBe(false);
  });
});

describe('mergeLlamaPoolsSnapshot（网络优先 · 旧快照回退）', () => {
  const now = 1_700_000_000_000;
  const freshPool = [{ project: 'aave-v3', tvlUsd: 900 }];
  const stalePool = [{ project: 'jito-liquid-staking', tvlUsd: 100 }];

  it('网络结果优先并要求落盘', () => {
    const out = mergeLlamaPoolsSnapshot({
      pools: freshPool,
      fromNetwork: true,
      cachedPools: stalePool,
      cacheTs: now - 1,
      staleTtlMs: 1_000,
      now
    });
    expect(out).toEqual({ pools: freshPool, source: 'network', persist: true });
  });

  it('命中新缓存（useCache）时不覆盖、不落盘', () => {
    const out = mergeLlamaPoolsSnapshot({ pools: freshPool, fromNetwork: false, cachedPools: stalePool, cacheTs: now, staleTtlMs: 1_000, now });
    expect(out).toEqual({ pools: freshPool, source: 'cache', persist: false });
  });

  it('网络失败（空数组）回退未过期旧快照', () => {
    const out = mergeLlamaPoolsSnapshot({ pools: [], fromNetwork: false, cachedPools: stalePool, cacheTs: now - 500, staleTtlMs: 1_000, now });
    expect(out).toEqual({ pools: stalePool, source: 'stale-cache', persist: false });
  });

  it('网络失败且旧快照过期则返回空数组（绝不编造池子）', () => {
    const out = mergeLlamaPoolsSnapshot({ pools: [], fromNetwork: false, cachedPools: stalePool, cacheTs: now - 2_000, staleTtlMs: 1_000, now });
    expect(out).toEqual({ pools: [], source: 'empty', persist: false });
    expect(mergeLlamaPoolsSnapshot()).toEqual({ pools: [], source: 'empty', persist: false });
  });
});
