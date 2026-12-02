// Infra · 脚本懒加载调度真实行为测试（不读源码、不用假数据）：
// ① 同一 src 并发去重（同 Promise、只注入一个 <script>）；
// ② 超时拒绝并按旧行为逐出缓存、移除本次注入的标签；
// ③ 失败拒绝可重试；成功缓存；静态标签 / 全局哨兵复用；
// ④ 超时归一（下限 1s、默认 12s）与真实 Infra 出口可用。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCRIPT_TIMEOUT_MS,
  MIN_SCRIPT_TIMEOUT_MS,
  SCRIPT_GLOBAL_SENTINELS,
  createLazyScriptLoader,
  hasScriptGlobalSentinel,
  resolveScriptTimeoutMs,
  scriptSrcBase
} from '../../src/infra/lazy-script-loader.mjs';
import * as infra from '../../src/infra/index.mjs';

function createHarness({ existingScript = null, scope = {}, autoTimer = false } = {}) {
  const appended = [];
  const removed = [];
  const timers = [];
  const cleared = [];
  let timerId = 0;
  const doc = { head: null };
  const ports = {
    getDocument: () => doc,
    getScope: () => scope,
    queryExisting: () => existingScript,
    createElement: (tag) => {
      const el = { tagName: tag, dataset: {}, listeners: {} };
      el.addEventListener = (ev, fn) => { el.listeners[ev] = fn; };
      el.removeEventListener = (ev) => { delete el.listeners[ev]; };
      return el;
    },
    setSrc: (el, src) => { el.src = src; el.async = true; },
    appendScript: (el) => { el.parentNode = doc.head; appended.push(el); },
    removeScript: (el) => { el.parentNode = null; removed.push(el); },
    isLoaded: (el) => Boolean(el && el.dataset && el.dataset.loaded === '1'),
    markLoaded: (el) => { if (el && el.dataset) el.dataset.loaded = '1'; },
    attachHandlers: (el, onLoad, onError) => {
      el.addEventListener('load', onLoad);
      el.addEventListener('error', onError);
      return () => { el.removeEventListener('load'); el.removeEventListener('error'); };
    },
    setTimeout: (fn, ms) => {
      if (autoTimer) return setTimeout(fn, ms);
      timerId += 1;
      timers.push({ id: timerId, fn, ms });
      return timerId;
    },
    clearTimeout: (id) => { cleared.push(id); }
  };
  return { ports, appended, removed, timers, cleared, doc };
}

describe('Infra · lazy-script-loader 常量与归一', () => {
  it('超时归一：非法/0 → 默认 12s，小于 1s 抬到 1s', () => {
    expect(DEFAULT_SCRIPT_TIMEOUT_MS).toBe(12000);
    expect(MIN_SCRIPT_TIMEOUT_MS).toBe(1000);
    expect(resolveScriptTimeoutMs(undefined)).toBe(12000);
    expect(resolveScriptTimeoutMs(0)).toBe(12000);
    expect(resolveScriptTimeoutMs('2500')).toBe(2500);
    expect(resolveScriptTimeoutMs(10)).toBe(1000);
    expect(resolveScriptTimeoutMs(-500)).toBe(1000);
  });

  it('baseSrc 去掉 query；全局哨兵按旧五条规则判定', () => {
    expect(scriptSrcBase('ethers.umd.min.js?v=7.24')).toBe('ethers.umd.min.js');
    expect(scriptSrcBase(undefined)).toBe('');
    expect(SCRIPT_GLOBAL_SENTINELS.map((s) => s.globalName)).toEqual([
      'ethers', 'QRCode', 'NearCAMining', 'PearlWalletConnect', 'jsQR'
    ]);
    expect(hasScriptGlobalSentinel('walletconnect.umd.min.js', { PearlWalletConnect: {} })).toBe(true);
    expect(hasScriptGlobalSentinel('walletconnect.umd.min.js', {})).toBe(false);
    expect(hasScriptGlobalSentinel('other.js', { ethers: {} })).toBe(false);
    expect(hasScriptGlobalSentinel('ethers.umd.min.js', null)).toBe(false);
  });

  it('Infra 统一出口导出了调度器（浏览器 NearCAInfra 同一实现）', () => {
    expect(typeof infra.createLazyScriptLoader).toBe('function');
    expect(typeof infra.createSheetRegistry).toBe('function');
    expect(typeof infra.planSheetOpen).toBe('function');
  });
});

describe('Infra · createLazyScriptLoader 运行时行为', () => {
  it('① 同一 src 并发只注入一个 <script>，两次调用返回同一个 Promise', async () => {
    const h = createHarness();
    const loader = createLazyScriptLoader(h.ports);
    const p1 = loader.load('https://cdn.example/lib.js?v=1', 3000);
    const p2 = loader.load('https://cdn.example/lib.js?v=1', 3000);
    expect(p1).toBe(p2);
    expect(h.appended).toHaveLength(1);
    expect(h.appended[0].src).toBe('https://cdn.example/lib.js?v=1');
    expect(h.appended[0].async).toBe(true);
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0].ms).toBe(3000);
    h.appended[0].listeners.load();
    await expect(p1).resolves.toBe(true);
    expect(h.appended[0].dataset.loaded).toBe('1');
    expect(h.cleared).toEqual([1]);
    // 成功后缓存复用：不再新增标签
    expect(loader.load('https://cdn.example/lib.js?v=1', 3000)).toBe(p1);
    expect(h.appended).toHaveLength(1);
  });

  it('不同 src 各自注入；query 不同视为不同缓存键（与旧实现一致）', () => {
    const h = createHarness();
    const loader = createLazyScriptLoader(h.ports);
    const a = loader.load('lib.js?v=1');
    const b = loader.load('lib.js?v=2');
    expect(a).not.toBe(b);
    expect(h.appended).toHaveLength(2);
  });

  it('② 超时拒绝「Timed out loading」，逐出缓存并移除本次注入的标签', async () => {
    const h = createHarness();
    const loader = createLazyScriptLoader(h.ports);
    const p = loader.load('https://cdn.example/slow.js', 1000);
    const pending = expect(p).rejects.toThrow(/Timed out loading/);
    expect(loader.pendingCount()).toBe(1);
    h.timers[0].fn();
    await pending;
    expect(loader.pendingCount()).toBe(0);
    expect(h.removed).toHaveLength(1);
    expect(h.removed[0].src).toBe('https://cdn.example/slow.js');
    // 逐出后可重试（重新注入）
    loader.load('https://cdn.example/slow.js', 1000);
    expect(h.appended).toHaveLength(2);
  });

  it('③ 失败拒绝「Failed to load」，逐出缓存、移除标签后允许重试', async () => {
    const h = createHarness();
    const loader = createLazyScriptLoader(h.ports);
    const p = loader.load('https://cdn.example/broken.js');
    const pending = expect(p).rejects.toThrow(/Failed to load/);
    h.appended[0].listeners.error();
    await pending;
    expect(loader.pendingCount()).toBe(0);
    expect(h.removed).toHaveLength(1);
    loader.load('https://cdn.example/broken.js');
    expect(h.appended).toHaveLength(2);
  });

  it('超时最小值真的落到 1s（传入 10ms 也不会立即超时）', () => {
    const h = createHarness();
    const loader = createLazyScriptLoader(h.ports);
    loader.load('https://cdn.example/clamp.js', 10);
    expect(h.timers[0].ms).toBe(1000);
  });

  it('已存在且已执行的静态标签直接成功，不重复注入', async () => {
    const h = createHarness({ existingScript: { dataset: { loaded: '1' } } });
    const loader = createLazyScriptLoader(h.ports);
    await expect(loader.load('ethers.umd.min.js?v=7.24')).resolves.toBe(true);
    expect(h.appended).toHaveLength(0);
    expect(loader.pendingCount()).toBe(0);
  });

  it('已存在的静态标签 + 对应全局存在时标记 loaded 并直接成功', async () => {
    const existing = { dataset: {} };
    const h = createHarness({ existingScript: existing, scope: { ethers: { Contract: function () {} } } });
    const loader = createLazyScriptLoader(h.ports);
    await expect(loader.load('ethers.umd.min.js?v=7.24')).resolves.toBe(true);
    expect(existing.dataset.loaded).toBe('1');
    expect(h.appended).toHaveLength(0);
  });

  it('复用已存在但未执行的静态标签：不重复 append，仍挂监听并等待 load', async () => {
    const existing = { dataset: {}, listeners: {}, addEventListener: (ev, fn) => { existing.listeners[ev] = fn; }, removeEventListener: (ev) => { delete existing.listeners[ev]; } };
    const h = createHarness({ existingScript: existing });
    const loader = createLazyScriptLoader(h.ports);
    const p = loader.load('ethers.umd.min.js?v=7.24');
    expect(h.appended).toHaveLength(0);
    existing.listeners.load();
    await expect(p).resolves.toBe(true);
    expect(existing.dataset.loaded).toBe('1');
  });

  it('无 document 时按旧行为 resolve(false)', async () => {
    const loader = createLazyScriptLoader({ getDocument: () => null });
    await expect(loader.load('x.js')).resolves.toBe(false);
  });
});
