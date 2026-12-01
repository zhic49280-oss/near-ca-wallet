// 真实行为测试：src/infra/cache.mjs（单飞去重 / 取消引用计数 / 结算后释放键位）。
import { describe, expect, it, vi } from 'vitest';
import { createInFlightDeduper } from '../../src/infra/cache.mjs';

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

describe('createInFlightDeduper', () => {
  it('同键并发只执行一次工厂，所有 waiter 得到同一结果', async () => {
    let calls = 0;
    let release;
    const deduper = createInFlightDeduper({ makeAbortError: abortError });
    const factory = () => {
      calls += 1;
      return new Promise((resolve) => { release = resolve; });
    };
    const a = deduper.run('k', factory);
    const b = deduper.run('k', factory);
    expect(calls).toBe(1);
    release({ ok: true, id: 7 });
    await expect(a).resolves.toEqual({ ok: true, id: 7 });
    await expect(b).resolves.toEqual({ ok: true, id: 7 });
    expect(deduper.size()).toBe(0);
  });

  it('不同键互不合并；结算后再次调用会重新执行', async () => {
    let calls = 0;
    const deduper = createInFlightDeduper({ makeAbortError: abortError });
    const factory = async (key) => { calls += 1; return key; };
    expect(await deduper.run('a', () => factory('a'))).toBe('a');
    expect(await deduper.run('b', () => factory('b'))).toBe('b');
    expect(await deduper.run('a', () => factory('a'))).toBe('a');
    expect(calls).toBe(3);
  });

  it('一个 waiter 取消只 reject 自己，不 abort 共享请求；最后一个取消才 abort', async () => {
    const ctrl = new AbortController();
    const deduper = createInFlightDeduper({ createAbortController: () => ctrl, makeAbortError: abortError });
    let factoryStarted = 0;
    const factory = (sig) => {
      factoryStarted += 1;
      return new Promise((_resolve, reject) => {
        sig.addEventListener('abort', () => reject(abortError()), { once: true });
      });
    };
    const w1 = new AbortController();
    const w2 = new AbortController();
    const p1 = deduper.run('k', factory, { signal: w1.signal });
    const p2 = deduper.run('k', factory, { signal: w2.signal });
    expect(factoryStarted).toBe(1);

    w1.abort();
    await expect(p1).rejects.toThrow(/aborted/);
    expect(ctrl.signal.aborted).toBe(false);
    expect(deduper.size()).toBe(1);

    w2.abort();
    await expect(p2).rejects.toThrow(/aborted/);
    expect(ctrl.signal.aborted).toBe(true);
    expect(deduper.size()).toBe(0);
  });

  it('已经取消的 signal 不触发工厂；同步抛错会传播并释放键位', async () => {
    const deduper = createInFlightDeduper({ makeAbortError: abortError });
    const pre = new AbortController();
    pre.abort();
    const factory = vi.fn(() => Promise.resolve('never'));
    await expect(deduper.run('k', factory, { signal: pre.signal })).rejects.toThrow(/aborted/);
    expect(factory).not.toHaveBeenCalled();

    await expect(deduper.run('boom', () => { throw new Error('sync-boom'); })).rejects.toThrow('sync-boom');
    expect(deduper.size()).toBe(0);
    expect(await deduper.run('boom', async () => 'recovered')).toBe('recovered');
  });
});
