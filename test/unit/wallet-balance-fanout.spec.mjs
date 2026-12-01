// 真实行为测试：余额扇出的并发上限（mock 计数）与单飞去重全部走 infra/rpc-pool 的实现。
import { describe, it, expect } from 'vitest';
import {
  BALANCE_FANOUT_CONCURRENCY,
  createBalanceFanout,
  createBalanceTimeoutError,
  settleFetch
} from '../../src/infra/balance-fanout.mjs';

const tick = (ms = 1) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createBalanceFanout · 并发上限', () => {
  it('9 条链、上限 3：同时在途不超过 3，结果顺序与输入一致', async () => {
    let inFlight = 0;
    let peak = 0;
    const order = [];
    const targets = Array.from({ length: 9 }, (_, i) => ({ key: `evm:chain${i}` }));
    const fanout = createBalanceFanout({ concurrency: 3 });
    const results = await fanout.run(targets, async (target, index) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      order.push(target.key);
      await tick(2);
      inFlight -= 1;
      return { index, key: target.key };
    });
    expect(peak).toBe(3);
    expect(results.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(results.map((r) => r.key)).toEqual(targets.map((t) => t.key));
    expect(order).toHaveLength(9);
  });

  it('默认并发上限是 4，且小于目标数时生效', async () => {
    expect(BALANCE_FANOUT_CONCURRENCY).toBe(4);
    let inFlight = 0;
    let peak = 0;
    const fanout = createBalanceFanout();
    await fanout.run(Array.from({ length: 14 }, (_, i) => ({ key: `k${i}` })), async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await tick(1);
      inFlight -= 1;
      return null;
    });
    expect(peak).toBe(4);
  });

  it('worker 抛错会让 run 整体 reject（失败降级由调用方显式处理）', async () => {
    const fanout = createBalanceFanout({ concurrency: 2 });
    await expect(fanout.run([{ key: 'a' }, { key: 'b' }], async () => {
      throw new Error('rpc down');
    })).rejects.toThrowError('rpc down');
  });
});

describe('createBalanceFanout · 单飞', () => {
  it('同一 key 的并发请求只打一次网络，两个调用得到同一结果', async () => {
    let calls = 0;
    const fanout = createBalanceFanout({ concurrency: 4 });
    const loader = async () => {
      calls += 1;
      await tick(5);
      return { nativeFormatted: 1.5 };
    };
    const [a, b] = await Promise.all([
      fanout.run([{ key: 'evm:eth:0xabc' }], loader),
      fanout.run([{ key: 'evm:eth:0xabc' }], loader)
    ]);
    expect(calls).toBe(1);
    expect(a).toEqual([{ nativeFormatted: 1.5 }]);
    expect(b).toEqual([{ nativeFormatted: 1.5 }]);
  });

  it('不同 key 并行，且不会被单飞串成一条', async () => {
    let calls = 0;
    const fanout = createBalanceFanout({ concurrency: 4 });
    await fanout.run([{ key: 'eth' }, { key: 'base' }, { key: 'arb' }], async (target) => {
      calls += 1;
      await tick(2);
      return target.key;
    });
    expect(calls).toBe(3);
  });

  it('一次 run 内同一 key 只执行一次（结果仍然按位返回）', async () => {
    let calls = 0;
    const fanout = createBalanceFanout({ concurrency: 4 });
    const results = await fanout.run([{ key: 'same' }, { key: 'same' }], async (target, index) => {
      calls += 1;
      await tick(1);
      return `${target.key}:${index}`;
    });
    expect(calls).toBe(1);
    expect(results).toEqual(['same:0', 'same:0']);
  });
});

describe('settleFetch / 超时错误', () => {
  it('成功与失败都转成信封，调用方不再写 .catch(() => null)', async () => {
    expect(await settleFetch(Promise.resolve(7))).toEqual({ ok: true, value: 7 });
    const err = new Error('boom');
    expect(await settleFetch(Promise.reject(err))).toEqual({ ok: false, error: err });
  });

  it('超时错误的 code 固定为 TIMEOUT（供失败分类识别）', () => {
    const err = createBalanceTimeoutError(3000);
    expect(err.code).toBe('TIMEOUT');
    expect(err.message).toContain('3000');
  });
});
