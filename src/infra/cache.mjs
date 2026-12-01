// 基础设施层 · 请求去重（单飞）：同一键的并发调用共享一次真实请求，取消按 waiter 引用计数。
// 依赖规则：本目录不得依赖 UI / Domain / Chains；不做国际化，取消错误由调用方注入 makeAbortError。
// 红线：去重只共享「同一次请求」，不缓存结果；失败/成功后立即释放键位，绝不把旧结果当新结果返回。

/**
 * 创建单飞去重器。
 *
 * deps:
 * - makeAbortError(): 生成调用方期望的取消错误（旧层注入带 i18n 文案的 AbortError）。
 * - createAbortController(): 默认真实 AbortController；测试可注入记录用替身。
 *
 * 行为：
 * - run(key, factory, { signal }) 第一次调用创建底层 controller，factory 收到 controller.signal；
 * - 相同 key 的并发调用共享同一 promise，不重复执行 factory；
 * - 任一 waiter 取消只让自己 reject；最后一个 waiter 取消时才 abort 底层请求；
 * - promise 结算（成功或失败）后立即删除键位，下一次调用重新执行 factory。
 */
export function createInFlightDeduper({
  makeAbortError = () => {
    const err = new Error('Request aborted');
    err.name = 'AbortError';
    return err;
  },
  createAbortController = () => (typeof AbortController !== 'undefined' ? new AbortController() : null)
} = {}) {
  const inflight = new Map();

  function run(key, factory, { signal = null } = {}) {
    if (typeof factory !== 'function') throw new Error('INFLIGHT_FACTORY_REQUIRED');
    if (signal && signal.aborted) return Promise.reject(makeAbortError());

    let entry = inflight.get(key);
    if (!entry) {
      const ctrl = createAbortController();
      let source;
      try {
        source = Promise.resolve(factory(ctrl ? ctrl.signal : null));
      } catch (err) {
        source = Promise.reject(err);
      }
      const promise = source.finally(() => {
        if (inflight.get(key) === entry) inflight.delete(key);
      });
      entry = { promise, ctrl, waiters: 0 };
      inflight.set(key, entry);
    }
    entry.waiters += 1;

    if (!signal) {
      return entry.promise.finally(() => {
        entry.waiters = Math.max(0, entry.waiters - 1);
      });
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        try { signal.removeEventListener('abort', onAbort); } catch (_) {}
      };
      const finish = () => {
        entry.waiters = Math.max(0, entry.waiters - 1);
        cleanup();
      };
      function onAbort() {
        if (settled) return;
        settled = true;
        finish();
        if (entry.waiters === 0 && entry.ctrl && !entry.ctrl.signal.aborted) {
          try { entry.ctrl.abort(); } catch (_) {}
        }
        reject(makeAbortError());
      }
      signal.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          finish();
          resolve(value);
        },
        (err) => {
          if (settled) return;
          settled = true;
          finish();
          reject(err);
        }
      );
    });
  }

  return {
    run,
    size: () => inflight.size,
    clear: () => inflight.clear()
  };
}
