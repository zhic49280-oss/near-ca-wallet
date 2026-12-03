// 基础设施层 · RPC 节点池：多节点故障切换 + 延迟对冲竞速（Hedged Request）+ 冷却。
// 取代各链各写一遍的 `for (const url of endpoints)`、hedged race 与 `*CooldownUntil` 模式。
// 本层只负责“选哪个节点、何时并发备用、失败后换谁、冷却多久”；业务错误判定由调用方的 attempt 决定。
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
//
// 类型口径：冷却表/超时/退避与迁移前逐字一致；类型只做编译期收窄，不改任何缓存键、时长与竞速时序。

// NEAR JSON-RPC 错误归类（确定性错误不换节点/不重试）独立成文件；从本模块转出，避免改动 infra/index.mjs。
export { isUnknownNearAccountError, isDeterministicNearRpcError, classifyNearRpcResponse } from './near-rpc-errors.mjs';

/** 节点地址（裸 URL 字符串）。 */
export type RpcEndpoint = string;

/** 节点来源：静态数组（调用方可原地增删）或动态函数（每次现取）。 */
export type RpcEndpointSource = RpcEndpoint[] | (() => RpcEndpoint[]);

/** attempt 返回值：成功，直接把 value 交还给调用方。 */
export interface RpcSuccess<T> {
  readonly type: 'success';
  readonly value: T;
}

/** attempt 返回值：当前节点暂不可用（限流/超时/5xx），冷却后换下一个节点。 */
export interface RpcRetry {
  readonly type: 'retry';
  readonly cooldownMs?: number;
  readonly error?: unknown;
}

/** attempt 返回值：确定性业务错误（如合约 revert、参数无效、余额不足），不冷却当前节点，也不再重试其他节点，直接抛出。 */
export interface RpcFatal {
  readonly type: 'fatal';
  readonly error?: unknown;
}

/** attempt 的三态判别联合。 */
export type RpcAttemptResult<T> = RpcSuccess<T> | RpcRetry | RpcFatal;

/** 单个节点的尝试函数：返回 success()/retry()/fatal()，抛错按传输层错误处理。 */
export type RpcAttempt<T> = (url: RpcEndpoint, signal?: AbortSignal) => Promise<RpcAttemptResult<T>>;

/** 冷却判定入参（可注入以便测试）。 */
export type RpcShouldCooldown = (err: unknown) => boolean;

/** createRpcPool 选项。 */
export interface RpcPoolOptions {
  /** 节点列表（支持动态数组引用或函数），按优先级排序。 */
  endpoints: RpcEndpointSource;
  /** attempt 抛错或未指定时长时的默认冷却时间（默认 90000ms）。 */
  defaultCooldownMs?: number;
  /** 可注入时钟（默认每次现取 Date.now()，不固定函数引用）。 */
  now?: () => number;
  /** 抛错时是否冷却节点（默认都冷却）。 */
  shouldCooldown?: RpcShouldCooldown;
  /** 可选外部冷却表，便于跨模块共享同一链节点状态。 */
  cooldownStore?: Record<string, number> | null;
}

/** pool.run 选项。 */
export interface RpcRunOptions {
  signal?: AbortSignal;
  hedgeDelayMs?: number;
  preferFirstAlone?: ((url: RpcEndpoint) => boolean) | null;
}

/** 节点池对外表面。 */
export interface RpcPool {
  order(): RpcEndpoint[];
  cooldown(url: RpcEndpoint, ms?: number): void;
  isCooling(url: RpcEndpoint): boolean;
  allCooling(): boolean;
  run<T>(attempt: RpcAttempt<T>, opts?: RpcRunOptions): Promise<T>;
  readonly endpoints: RpcEndpoint[];
}

/** 这些 HTTP 状态表示「这个节点暂时不可用」（限流/鉴权/网关），应冷却并换节点；4xx 参数类错误不冷却。 */
export const RETRYABLE_HTTP_STATUSES: readonly number[] = Object.freeze([401, 403, 408, 410, 429]);

/** 带 name/code 的错误形状（旧实现直接给 Error 挂字段）。 */
interface NamedError extends Error {
  code?: string;
}

/** 断言成功结果。 */
export const success = <T>(value: T): RpcSuccess<T> => ({ type: 'success', value });

/** 断言当前节点应冷却并换节点。 */
export const retry = (cooldownMs: number | undefined, error?: unknown): RpcRetry => ({ type: 'retry', cooldownMs, error });

/** 断言确定性业务错误（不冷却、不换节点、直接抛出）。 */
export const fatal = (error: unknown): RpcFatal => ({ type: 'fatal', error });

/**
 * 传输层通用判定：是否应该冷却这个节点。
 * - 抛错且没有 status（网络/CORS/DNS/TypeError）或 AbortError → 冷却；
 * - 401/403/408/410/429 与 5xx → 冷却；
 * - 其余（400/404 等确定性请求错误）→ 不冷却，但仍会交给下一个节点。
 * 只看传输层信号；"响应内容算不算业务失败"由链适配器用 classify 决定（见 createJsonRpcCaller）。
 */
export function shouldCooldownHttpError(err: unknown): boolean {
  if (!err) return true;
  const record = err as { name?: unknown; status?: unknown };
  if (record.name === 'AbortError') return true;
  const status = Number(record.status || 0);
  if (!status) return true;
  return RETRYABLE_HTTP_STATUSES.includes(status) || status >= 500;
}

function abortError(): NamedError {
  const err: NamedError = new Error('Request aborted');
  err.name = 'AbortError';
  err.code = 'ABORTED';
  return err;
}

/** 顺序尝试的返回值（done=false 表示全部未成功，错误已记入 lastErrorRef）。 */
interface SequentialResult<T> {
  done: boolean;
  value: T | undefined;
}

/**
 * @param config 节点池配置
 */
export function createRpcPool({
  endpoints,
  defaultCooldownMs = 90_000,
  now = () => Date.now(),
  shouldCooldown = () => true,
  cooldownStore = null
}: RpcPoolOptions): RpcPool {
  const readList: () => unknown = typeof endpoints === 'function' ? endpoints : () => endpoints;
  const initial = readList();
  if (!Array.isArray(initial) || initial.length === 0) {
    throw new Error('createRpcPool: endpoints must be a non-empty array');
  }

  const coolUntil: Record<string, number> = cooldownStore && typeof cooldownStore === 'object' ? cooldownStore : {};

  function getEndpoints(): RpcEndpoint[] {
    const cur = readList();
    return Array.isArray(cur) ? (cur as RpcEndpoint[]).slice() : [];
  }

  const isCooling = (url: RpcEndpoint): boolean => (coolUntil[url] || 0) > now();

  function allCooling(): boolean {
    const list = getEndpoints();
    return list.length > 0 && list.every((u) => isCooling(u));
  }

  /** 当前健康节点；若全部在冷却中，则退回完整列表（宁可重试，也不直接失败）。 */
  function order(): RpcEndpoint[] {
    const list = getEndpoints();
    const active = list.filter((u) => !isCooling(u));
    return active.length > 0 ? active : list;
  }

  function cooldown(url: RpcEndpoint, ms: number = defaultCooldownMs): void {
    coolUntil[url] = now() + (Number.isFinite(ms) ? ms : defaultCooldownMs);
  }

  async function runSequential<T>(
    urls: RpcEndpoint[],
    attempt: RpcAttempt<T>,
    signal: AbortSignal | null | undefined,
    lastErrorRef: { error: unknown }
  ): Promise<SequentialResult<T>> {
    for (const url of urls) {
      if (signal && signal.aborted) throw abortError();
      let outcome: RpcAttemptResult<T>;
      try {
        outcome = await attempt(url, signal || undefined);
      } catch (err) {
        if (signal && signal.aborted) throw abortError();
        if (shouldCooldown(err)) cooldown(url, defaultCooldownMs);
        lastErrorRef.error = err;
        continue;
      }
      if (outcome && outcome.type === 'success') return { done: true, value: outcome.value };
      if (outcome && outcome.type === 'fatal') {
        throw outcome.error || new Error('Fatal RPC error');
      }
      if (outcome && outcome.type === 'retry') {
        cooldown(url, outcome.cooldownMs);
        if (outcome.error) lastErrorRef.error = outcome.error;
        continue;
      }
      throw new Error('RPC attempt must return success(), retry(), or fatal()');
    }
    return { done: false, value: undefined };
  }

  /** 对冲竞速单腿的结果。 */
  interface HedgeLeg<T> {
    kind: 'success' | 'fatal';
    value?: T;
    error?: unknown;
  }

  /**
   * 依次（或带延迟对冲竞速）尝试节点，直到某个节点返回 success 或遇到 fatal。
   */
  async function run<T>(attempt: RpcAttempt<T>, { signal, hedgeDelayMs = 0, preferFirstAlone = null }: RpcRunOptions = {}): Promise<T> {
    let candidates = order();
    if (candidates.length === 0) throw new Error('All RPC endpoints failed');
    const lastErrorRef: { error: unknown } = { error: null };

    // 本地代理等高优节点可先单独尝试一次，成功即返回，避免对冲触发公共节点请求
    if (typeof preferFirstAlone === 'function' && preferFirstAlone(candidates[0])) {
      const firstRes = await runSequential([candidates[0]], attempt, signal, lastErrorRef);
      if (firstRes.done) return firstRes.value as T;
      candidates = candidates.slice(1);
    }

    // 延迟对冲竞速（Hedged Request）：主节点先发，超过 hedgeDelayMs 未返回或提前失败时立即并发第 2 节点
    if (hedgeDelayMs > 0 && candidates.length >= 2) {
      if (signal && signal.aborted) throw abortError();
      const raceCtrl = new AbortController();
      let onExtAbort: (() => void) | null = null;
      if (signal) {
        onExtAbort = () => raceCtrl.abort();
        signal.addEventListener('abort', onExtAbort, { once: true });
      }
      let raceSettled = false;
      let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

      const execLeg = async (url: RpcEndpoint): Promise<HedgeLeg<T>> => {
        let outcome: RpcAttemptResult<T>;
        try {
          outcome = await attempt(url, raceCtrl.signal);
        } catch (err) {
          if (signal && signal.aborted) throw abortError();
          if (!raceSettled && shouldCooldown(err)) cooldown(url, defaultCooldownMs);
          if (!raceSettled) lastErrorRef.error = err;
          throw err;
        }
        if (outcome && outcome.type === 'success') {
          raceSettled = true;
          if (!raceCtrl.signal.aborted) raceCtrl.abort();
          return { kind: 'success', value: outcome.value };
        }
        if (outcome && outcome.type === 'fatal') {
          raceSettled = true;
          if (!raceCtrl.signal.aborted) raceCtrl.abort();
          return { kind: 'fatal', error: outcome.error || new Error('Fatal RPC error') };
        }
        if (outcome && outcome.type === 'retry') {
          if (!raceSettled) {
            cooldown(url, outcome.cooldownMs);
            if (outcome.error) lastErrorRef.error = outcome.error;
          }
          throw outcome.error || new Error('RPC retry');
        }
        const progErr = new Error('RPC attempt must return success(), retry(), or fatal()') as Error & {
          __programmingError?: boolean;
        };
        progErr.__programmingError = true;
        throw progErr;
      };

      const p0 = execLeg(candidates[0]);
      let triggerBackup: (() => void) | null = null;
      const fireTriggerBackup = (): void => {
        if (triggerBackup) triggerBackup();
      };
      const p1 = new Promise<HedgeLeg<T>>((resolve, reject) => {
        let started = false;
        triggerBackup = () => {
          if (started) return;
          started = true;
          if (hedgeTimer) {
            clearTimeout(hedgeTimer);
            hedgeTimer = null;
          }
          if (raceSettled || raceCtrl.signal.aborted) {
            reject(abortError());
            return;
          }
          execLeg(candidates[1]).then(resolve, reject);
        };
        hedgeTimer = setTimeout(triggerBackup, hedgeDelayMs);
        p0.catch(fireTriggerBackup);
      });
      p1.catch(() => {});

      try {
        const winner = await Promise.any([p0, p1]);
        if (winner.kind === 'fatal') throw winner.error;
        return winner.value as T;
      } catch (err) {
        if (signal && signal.aborted) throw abortError();
        const aggregate = err as { errors?: unknown[] };
        if (err && Array.isArray(aggregate.errors)) {
          const prog = aggregate.errors.find((e) =>
            Boolean(e && (e as { __programmingError?: boolean }).__programmingError)
          );
          if (prog) throw prog;
          // 两个节点都未返回 success，继续顺序尝试第 3 个及之后的节点
        } else {
          // winner.kind === 'fatal' 抛出的确定性错误：直接透传，不再尝试后续节点
          throw err;
        }
      } finally {
        raceSettled = true;
        if (hedgeTimer) {
          clearTimeout(hedgeTimer);
          hedgeTimer = null;
        }
        if (!raceCtrl.signal.aborted) raceCtrl.abort();
        fireTriggerBackup();
        if (signal && onExtAbort) {
          try {
            signal.removeEventListener('abort', onExtAbort);
          } catch (_) {
            /* ignore */
          }
        }
      }
      candidates = candidates.slice(2);
    }

    const seqRes = await runSequential(candidates, attempt, signal, lastErrorRef);
    if (seqRes.done) return seqRes.value as T;
    throw lastErrorRef.error || new Error('All RPC endpoints failed');
  }

  return {
    order,
    cooldown,
    isCooling,
    allCooling,
    run,
    get endpoints() {
      return getEndpoints();
    }
  };
}

/** JSON-RPC 传输层响应形状（各链 send 的公共可读面）。 */
export interface RpcResponseEnvelope {
  ok?: boolean;
  status?: number;
  statusText?: string;
  aborted?: boolean;
  data?: unknown;
  error?: unknown;
  result?: unknown;
  [field: string]: unknown;
}

/** 传输函数：抛错表示节点不可用；返回非 ok/带 error 表示响应层失败。 */
export type RpcSend = (url: RpcEndpoint, init: RequestInit, timeoutMs: number) => Promise<RpcResponseEnvelope | null | undefined>;

/** classifyError 入参。 */
export interface RpcClassificationInfo {
  error: unknown;
  message: string;
  method: string;
}

/** createJsonRpcCaller 配置。 */
export interface JsonRpcCallerConfig {
  endpoints: RpcEndpointSource;
  send: RpcSend;
  defaultCooldownMs?: number;
  cooldownStore?: Record<string, number> | null;
  classifyError?: ((info: RpcClassificationInfo) => 'fatal' | 'retry') | null;
  hedgeDelayMs?: number | ((method: string) => number);
  preferFirstAlone?: ((url: RpcEndpoint) => boolean) | null;
  now?: () => number;
  shouldCooldown?: RpcShouldCooldown;
  requestId?: number;
}

/** 带 RPC 上下文的错误（旧实现直接挂 method/rpcError）。 */
interface RpcCallError extends Error {
  method?: string;
  rpcError?: unknown;
}

/** JSON-RPC 调用选项。 */
export interface JsonRpcCallOptions {
  signal?: AbortSignal;
}

/** createJsonRpcCaller 表面。 */
export interface JsonRpcCaller {
  pool: RpcPool;
  call(method: string, params: unknown, timeoutMs: number, options?: JsonRpcCallOptions): Promise<unknown>;
}

/**
 * JSON-RPC 节点池 executor：把「构造请求体 → 选节点 → 成功/重试/失败判定」收敛成一处，
 * 各链只提供传输函数（send）与链特有的失败分类（classifyError）。
 *
 * 冷却与换节点仍由 createRpcPool 负责：传输层错误走 shouldCooldown（默认 shouldCooldownHttpError），
 * 响应内容由 classifyError({ error, message }) 返回 'fatal'（确定性错误：不冷却、不换节点、立即抛）或 'retry'。
 */
export function createJsonRpcCaller({
  endpoints,
  send,
  defaultCooldownMs = 90_000,
  cooldownStore = null,
  classifyError = null,
  hedgeDelayMs = 0,
  preferFirstAlone = null,
  now = () => Date.now(),
  shouldCooldown = shouldCooldownHttpError,
  requestId = 1
}: JsonRpcCallerConfig): JsonRpcCaller {
  if (typeof send !== 'function') throw new Error('createJsonRpcCaller: send must be a function');
  const pool = createRpcPool({ endpoints, defaultCooldownMs, now, shouldCooldown, cooldownStore });
  const classify = typeof classifyError === 'function' ? classifyError : () => 'retry' as const;

  async function call(method: string, params: unknown, timeoutMs: number, options: JsonRpcCallOptions = {}): Promise<unknown> {
    const body = JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params });
    const hedge = typeof hedgeDelayMs === 'function' ? Number(hedgeDelayMs(method)) || 0 : hedgeDelayMs;
    return pool.run(
      async (url, signal) => {
        const res = await send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal }, timeoutMs);
        if (res && !res.error && res.result !== undefined) return success(res.result);
        const rpcError: unknown = res ? res.error : null;
        const rpcErrorRecord = rpcError as { message?: unknown } | null;
        const rawMessage: unknown =
          (rpcErrorRecord && rpcErrorRecord.message) || JSON.stringify(rpcError || 'RPC error');
        const message = String(rawMessage ?? '');
        const err: RpcCallError = new Error(message);
        err.method = method;
        if (rpcError) err.rpcError = rpcError;
        if (classify({ error: rpcError, message, method }) === 'fatal') return fatal(err);
        return retry(defaultCooldownMs, err);
      },
      { signal: options.signal, hedgeDelayMs: hedge, preferFirstAlone }
    );
  }

  return { pool, call };
}

/**
 * 并发阀：按 limit 分批并发执行 worker，结果按输入顺序返回。
 * 用于「一次要打 N 个只读请求」的编排（例如节点/合约扇出），避免每个调用方各写一套手写信号量与
 * Promise.all 分片；worker 抛错会中断并把错误交给调用方（调用方自己决定降级）。
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const width = Math.max(1, Math.min(Math.floor(Number(limit) || 1), list.length));
  const results = new Array<R>(list.length);
  let cursor = 0;
  const runners = Array.from({ length: width }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= list.length) return;
      results[index] = await worker(list[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

/** createSingleFlight 配置。 */
export interface SingleFlightOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/** createSingleFlight.run 选项。 */
export interface SingleFlightRunOptions {
  scope?: unknown;
}

/** 单飞 + TTL 缓存表面。 */
export interface SingleFlight {
  run<T>(key: unknown, loader: () => Promise<T> | T, opts?: SingleFlightRunOptions): Promise<T>;
  clear(): void;
  readonly size: number;
}

/** 缓存条目。 */
interface SingleFlightEntry {
  ts: number;
  scope: unknown;
  value: unknown;
}

/** 进行中的请求。 */
interface SingleFlightInflight {
  scope: unknown;
  promise: Promise<unknown>;
}

/**
 * 单飞 + TTL 缓存：同一个 key 的并发请求只发一次，短时间内的重复请求命中缓存。
 * 取代旧分片里手写的 `_xxxInFlight` / `_xxxCache`（含 fetch 身份隔离、条目上限）。
 * - ttlMs<=0 时只做单飞去重，不缓存结果；
 * - scope 用来隔离「不同的 fetch 实现」（例如测试替换 globalThis.fetch），scope 不一致视为未命中；
 * - loader 抛错不会写入缓存，错误原样交给调用方。
 */
export function createSingleFlight({ ttlMs = 0, maxEntries = 100, now = () => Date.now() }: SingleFlightOptions = {}): SingleFlight {
  const entries = new Map<string, SingleFlightEntry>();
  const inflight = new Map<string, SingleFlightInflight>();
  const ttl = Number(ttlMs) > 0 ? Number(ttlMs) : 0;
  const cap = Number(maxEntries) > 0 ? Math.floor(Number(maxEntries)) : 100;

  const isFresh = (entry: SingleFlightEntry | undefined, scope: unknown): boolean =>
    entry !== undefined && entry.scope === scope && ttl > 0 && now() - entry.ts < ttl;

  async function run<T>(key: unknown, loader: () => Promise<T> | T, { scope = null }: SingleFlightRunOptions = {}): Promise<T> {
    if (typeof loader !== 'function') throw new Error('createSingleFlight: loader must be a function');
    const cacheKey = String(key);
    const hit = entries.get(cacheKey);
    if (hit && isFresh(hit, scope)) return hit.value as T;
    const active = inflight.get(cacheKey);
    if (active && active.scope === scope) return active.promise as Promise<T>;
    const promise: Promise<T> = Promise.resolve()
      .then(loader)
      .then((value) => {
        if (ttl > 0) {
          entries.set(cacheKey, { ts: now(), scope, value });
          if (entries.size > cap) {
            const oldest = entries.keys().next();
            if (!oldest.done) entries.delete(oldest.value);
          }
        }
        return value;
      })
      .finally(() => {
        const current = inflight.get(cacheKey);
        if (current && current.promise === (promise as Promise<unknown>)) inflight.delete(cacheKey);
      });
    inflight.set(cacheKey, { scope, promise });
    return promise;
  }

  return {
    run,
    clear() {
      entries.clear();
      inflight.clear();
    },
    get size() {
      return entries.size;
    }
  };
}

/** raceWithGraceWindow 的单条结果（与 Promise.allSettled 形状兼容）。 */
export type RaceSettled<T> = { status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown };

/**
 * 通用竞速聚合器：并发发起多个异步请求，一旦首个有效结果到达，仅再等待 graceMs 让更快的候选参与比价，
 * 超时立即返回当前已到达的结果数组（未完成项为 null），并在结束时主动 abort 未完成分支。
 * 返回值与 Promise.allSettled 形状兼容：每项 { status: 'fulfilled' | 'rejected', value | reason }。
 */
export async function raceWithGraceWindow<T>(
  promises: ReadonlyArray<Promise<T> | T>,
  isValidFn: (value: T | null) => boolean = (v) => Boolean(v),
  graceMs = 600,
  maxWaitMs = 8000,
  abortCtrl: AbortController | null = null
): Promise<Array<RaceSettled<T> | null>> {
  const list = Array.isArray(promises) ? promises : [];
  if (list.length === 0) return [];
  return new Promise((resolve) => {
    const results = new Array<RaceSettled<T> | null>(list.length).fill(null);
    let remaining = list.length;
    let done = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let globalTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (graceTimer) clearTimeout(graceTimer);
      if (globalTimer) clearTimeout(globalTimer);
      if (abortCtrl && abortCtrl.signal && !abortCtrl.signal.aborted) {
        try {
          abortCtrl.abort();
        } catch (_) {
          /* ignore */
        }
      }
      resolve(results);
    };

    if (maxWaitMs > 0) globalTimer = setTimeout(finish, maxWaitMs);

    list.forEach((p, idx) => {
      Promise.resolve(p)
        .then((val) => {
          results[idx] = { status: 'fulfilled', value: val };
          if (!done && isValidFn(val) && !graceTimer && remaining > 1) graceTimer = setTimeout(finish, graceMs);
        })
        .catch((err) => {
          results[idx] = { status: 'rejected', reason: err };
        })
        .finally(() => {
          remaining -= 1;
          if (remaining <= 0) finish();
        });
    });
  });
}
