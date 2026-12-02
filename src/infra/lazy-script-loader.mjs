// Infra · 浏览器脚本懒加载调度（零 DOM：所有宿主操作由 ports 注入）。
// 规则（原 ui-controller/000-core 内联实现，唯一实现集中在这里）：
// 1. 同一 src 并发去重：第二次调用返回同一个 Promise，只注入一个 <script>；
// 2. 成功缓存：成功后保留 Promise，后续调用直接复用；
// 3. 失败/超时逐出：从缓存删除并移除本次注入的 <script>（原本就存在的静态标签不删），允许重试；
// 4. 复用静态标签：按 baseSrc 找到已存在的 <script>，已执行（dataset.loaded / 已知全局）直接成功；
// 5. 超时下限 1s、默认 12s；Node 定时器若有 unref 则 unref。
// 旧分片 000-core 只提供 DOM 端口（createElement/append/监听/标记），Node 单测直接调用本模块。

export const DEFAULT_SCRIPT_TIMEOUT_MS = 12000;
export const MIN_SCRIPT_TIMEOUT_MS = 1000;

/** 静态 <script> 已执行但没打 dataset.loaded 时，用这些全局判定（与旧实现一致）。 */
export const SCRIPT_GLOBAL_SENTINELS = Object.freeze([
  Object.freeze({ srcPart: 'ethers', globalName: 'ethers' }),
  Object.freeze({ srcPart: 'qrcode', globalName: 'QRCode' }),
  Object.freeze({ srcPart: 'mining-pro', globalName: 'NearCAMining' }),
  Object.freeze({ srcPart: 'walletconnect', globalName: 'PearlWalletConnect' }),
  Object.freeze({ srcPart: 'jsqr-lazy', globalName: 'jsQR' })
]);

/** 去掉 query/hash 后的脚本路径，用于匹配已存在的静态标签。 */
export function scriptSrcBase(src) {
  return String(src === null || src === undefined ? '' : src).split('?')[0];
}

/** 超时归一：非法/0 → 默认 12s；小于 1s 抬到 1s。 */
export function resolveScriptTimeoutMs(timeoutMs) {
  return Math.max(MIN_SCRIPT_TIMEOUT_MS, Number(timeoutMs) || DEFAULT_SCRIPT_TIMEOUT_MS);
}

/** 已存在的静态脚本是否已经执行（全局存在对应库）。scope 为 window（无 window 时不判定）。 */
export function hasScriptGlobalSentinel(baseSrc, scope) {
  if (!scope) return false;
  const src = String(baseSrc || '');
  return SCRIPT_GLOBAL_SENTINELS.some(
    ({ srcPart, globalName }) => src.includes(srcPart) && Boolean(scope[globalName])
  );
}

/**
 * 创建脚本懒加载器。
 * ports:
 * - getDocument() -> document | null          无 document 直接 resolve(false)（旧行为）
 * - getScope() -> window | null               全局哨兵判定作用域
 * - queryExisting(baseSrc) -> script | null   查找已存在的 <script src^=baseSrc>
 * - createElement(tag) -> script
 * - setSrc(script, src)                       设置 src/async
 * - appendScript(script) / removeScript(script)
 * - isLoaded(script) -> boolean               dataset.loaded === '1'
 * - markLoaded(script)                        标记 dataset.loaded = '1'
 * - attachHandlers(script, onLoad, onError) -> detach | null
 * - setTimeout(fn, ms) / clearTimeout(id)     默认取宿主定时器
 */
export function createLazyScriptLoader(ports = {}) {
  const cache = new Map();
  const call = (name, ...args) => (typeof ports[name] === 'function' ? ports[name](...args) : undefined);
  const setTimeoutFn = typeof ports.setTimeout === 'function'
    ? ports.setTimeout
    : (typeof setTimeout === 'function' ? setTimeout : null);
  const clearTimeoutFn = typeof ports.clearTimeout === 'function'
    ? ports.clearTimeout
    : (typeof clearTimeout === 'function' ? clearTimeout : null);

  function load(src, timeoutMs = DEFAULT_SCRIPT_TIMEOUT_MS) {
    if (!call('getDocument')) return Promise.resolve(false);
    if (cache.has(src)) return cache.get(src);

    const baseSrc = scriptSrcBase(src);
    const existing = call('queryExisting', baseSrc) || null;
    if (existing) {
      if (call('isLoaded', existing)) return Promise.resolve(true);
      if (hasScriptGlobalSentinel(baseSrc, call('getScope'))) {
        call('markLoaded', existing);
        return Promise.resolve(true);
      }
    }

    const promise = new Promise((resolve, reject) => {
      const targetScript = existing || call('createElement', 'script');
      let settled = false;
      let timer = null;
      let detach = null;
      const cleanup = () => {
        if (timer && clearTimeoutFn) {
          clearTimeoutFn(timer);
          timer = null;
        }
        if (typeof detach === 'function') {
          const fn = detach;
          detach = null;
          try { fn(); } catch (_) {}
        }
      };
      const removeInjectedTag = () => {
        if (!existing) call('removeScript', targetScript);
      };
      const handleLoadSuccess = () => {
        if (settled) return;
        settled = true;
        cleanup();
        call('markLoaded', targetScript);
        resolve(true);
      };
      const handleLoadError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        cache.delete(src);
        removeInjectedTag();
        reject(new Error(`Failed to load ${src}`));
      };
      const handleTimeout = () => {
        if (settled) return;
        settled = true;
        cleanup();
        cache.delete(src);
        removeInjectedTag();
        reject(new Error(`Timed out loading ${src}`));
      };

      if (setTimeoutFn) {
        timer = setTimeoutFn(handleTimeout, resolveScriptTimeoutMs(timeoutMs));
        if (timer && typeof timer.unref === 'function') timer.unref();
      }
      detach = call('attachHandlers', targetScript, handleLoadSuccess, handleLoadError) || null;
      if (!existing) {
        call('setSrc', targetScript, src);
        call('appendScript', targetScript);
      }
    });

    cache.set(src, promise);
    return promise;
  }

  return {
    load,
    /** 只供测试/诊断：主动逐出某条缓存（正常路径由失败/超时自动逐出）。 */
    clear(src) { cache.delete(src); },
    pendingCount() { return cache.size; }
  };
}
