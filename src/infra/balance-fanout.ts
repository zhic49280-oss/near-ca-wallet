// Infra 层 · 多链余额扇出编排（只做并发/单飞/超时信封，不含任何链特判定与 UI）。
// 统一复用 rpc-pool 的 `mapWithConcurrency`（并发上限、结果按输入顺序）与
// `createSingleFlight`（同一 key 的在途请求只发一次），不再手写信号量或 `_xxxInFlight` 表。
//
// 类型口径：并发上限 4、单飞键构造、TTL 0 与信封形状逐字不变；类型只做编译期收窄。

import { createSingleFlight, mapWithConcurrency } from './rpc-pool.ts';

/** 首屏并发上限：14 条链读全并发会挤满移动端连接池，4 条足够让首屏在 1 个往返组内完成。 */
export const BALANCE_FANOUT_CONCURRENCY = 4;

/** 超时错误（code 与 `classifyBalanceFetchFailure` 对齐）。 */
export interface BalanceTimeoutError extends Error {
  code: string;
}

/** 余额读取超时错误的唯一构造入口（code 与 `classifyBalanceFetchFailure` 对齐）。 */
export function createBalanceTimeoutError(timeoutMs = 0): BalanceTimeoutError {
  const err = new Error(`balance fetch timed out after ${Number(timeoutMs) || 0}ms`) as BalanceTimeoutError;
  err.code = 'TIMEOUT';
  return err;
}

/** 抓取信封（调用方不再写 `.catch(() => null)`）。 */
export type SettledFetch<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** 把可能 reject 的抓取包成信封：`{ ok:true, value }` / `{ ok:false, error }`。 */
export async function settleFetch<T>(promiseLike: PromiseLike<T> | T): Promise<SettledFetch<T>> {
  try {
    return { ok: true, value: await promiseLike };
  } catch (error) {
    return { ok: false, error };
  }
}

/** 扇出目标的键位来源（任一字段缺失时退化为下标键）。 */
export interface BalanceFanoutTarget {
  key?: unknown;
  id?: unknown;
  chain?: unknown;
  scope?: unknown;
}

/** createBalanceFanout 选项。 */
export interface BalanceFanoutOptions {
  concurrency?: number;
  singleFlightTtlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/** runOne 选项（透传单飞 scope）。 */
export interface BalanceFanoutRunOneOptions {
  scope?: unknown;
}

/** 余额扇出器对外表面。 */
export interface BalanceFanout {
  concurrency: number;
  run<T, R>(targets: readonly T[] | null | undefined, worker: (target: T, index: number) => R | Promise<R>): Promise<R[]>;
  runOne<T>(key: unknown, loader: () => T | Promise<T>, options?: BalanceFanoutRunOneOptions): Promise<T>;
  clear(): void;
  readonly size: number;
}

function keyOf(target: unknown, index: number): string {
  if (!target) return `target:${index}`;
  if (typeof target === 'string') return target;
  const ref = target as BalanceFanoutTarget;
  return String(ref.key || ref.id || ref.chain || `target:${index}`);
}

/**
 * 余额扇出器：
 * - `run(targets, worker)`：按并发上限执行，结果顺序与 targets 一致，worker 抛错会让 run reject；
 * - 同一 key 的在途请求共享同一个 promise（用户下拉刷新与后台刷新撞车时不重复打节点）；
 * - `ttlMs` 默认 0：只做在途去重，不缓存余额（余额必须每次真实读链）。
 */
export function createBalanceFanout({
  concurrency = BALANCE_FANOUT_CONCURRENCY,
  singleFlightTtlMs = 0,
  maxEntries = 200,
  now = () => Date.now()
}: BalanceFanoutOptions = {}): BalanceFanout {
  const width = Math.max(1, Math.floor(Number(concurrency) || 1));
  const flight = createSingleFlight({ ttlMs: singleFlightTtlMs, maxEntries, now });
  return {
    concurrency: width,
    async run<T, R>(targets: readonly T[] | null | undefined, worker: (target: T, index: number) => R | Promise<R>): Promise<R[]> {
      const list: readonly T[] = Array.isArray(targets) ? targets : [];
      if (typeof worker !== 'function') throw new TypeError('createBalanceFanout.run: worker must be a function');
      return mapWithConcurrency(list, width, (target, index) =>
        flight.run(keyOf(target, index), () => worker(target, index), {
          scope: target && typeof target === 'object' && 'scope' in target ? target.scope : null
        })
      );
    },
    runOne<T>(key: unknown, loader: () => T | Promise<T>, options?: BalanceFanoutRunOneOptions): Promise<T> {
      return flight.run(key, loader, options);
    },
    clear() {
      flight.clear();
    },
    get size() {
      return flight.size;
    }
  };
}
