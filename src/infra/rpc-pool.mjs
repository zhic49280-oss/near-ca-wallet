// 基础设施层 · RPC 节点池：多节点故障切换 + 冷却。
// 取代各链各写一遍的 `for (const url of endpoints)` + `_xxxCooldownUntil` 模式。
// 本层只负责“选哪个节点、失败后换谁、冷却多久”；如何判断一次响应是否成功由调用方的 attempt 决定。
// 依赖规则：本目录不得依赖 UI / Domain / Chains。

/** attempt 的返回值：成功，直接把 value 交还给调用方。 */
export const success = (value) => ({ type: 'success', value });

/** attempt 的返回值：此节点不可用，冷却后换下一个。 */
export const retry = (cooldownMs, error) => ({ type: 'retry', cooldownMs, error });

function abortError() {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  err.code = 'ABORTED';
  return err;
}

/**
 * @param {Object} config
 * @param {string[]} config.endpoints                节点列表，按优先级排序
 * @param {number}  [config.defaultCooldownMs=90000] attempt 抛错时的默认冷却时间
 * @param {() => number} [config.now=Date.now]       可注入时钟，便于测试
 * @param {(err: any) => boolean} [config.shouldCooldown] 抛错时是否冷却节点（默认都冷却）
 */
export function createRpcPool({
  endpoints,
  defaultCooldownMs = 90_000,
  now = Date.now,
  shouldCooldown = () => true
}) {
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    throw new Error('createRpcPool: endpoints must be a non-empty array');
  }
  const list = endpoints.slice();
  /** @type {Record<string, number>} */
  const coolUntil = {};

  const isCooling = (url) => (coolUntil[url] || 0) > now();

  /** 当前可用节点；若全部在冷却中，则退回完整列表（宁可重试，也不直接失败）。 */
  function order() {
    const active = list.filter((u) => !isCooling(u));
    return active.length > 0 ? active : list.slice();
  }

  function cooldown(url, ms) {
    coolUntil[url] = now() + ms;
  }

  /**
   * 依次尝试节点，直到某个节点返回 success。
   * @template T
   * @param {(url: string) => Promise<{type:'success', value:T} | {type:'retry', cooldownMs:number, error?:any}>} attempt
   * @param {{ signal?: AbortSignal }} [opts]
   * @returns {Promise<T>}
   */
  async function run(attempt, { signal } = {}) {
    let lastError = null;
    for (const url of order()) {
      if (signal && signal.aborted) throw abortError();
      let outcome;
      try {
        outcome = await attempt(url);
      } catch (err) {
        if (signal && signal.aborted) throw abortError();
        if (shouldCooldown(err)) cooldown(url, defaultCooldownMs);
        lastError = err;
        continue;
      }
      if (outcome && outcome.type === 'success') return outcome.value;
      if (outcome && outcome.type === 'retry') {
        cooldown(url, outcome.cooldownMs);
        if (outcome.error) lastError = outcome.error;
        continue;
      }
      // 编程错误：不能当作节点故障吞掉
      throw new Error('RPC attempt must return success() or retry()');
    }
    const final = lastError || new Error('All RPC endpoints failed');
    throw final;
  }

  return { order, cooldown, isCooling, run, endpoints: list };
}
