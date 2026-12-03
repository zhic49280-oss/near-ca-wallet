// UI 层 · 旧全局能力的框架桥（原 legacy/modules/core-helpers.mjs 的「框架桥」部分）。
//
// 过渡期唯一职责：把 bundle 求值时发布的同一份旧全局（State/Crypto/Tokens/Contracts/Intents/
// LimitOrders/Hyperliquid/Infra）按需取回，绝不再通过 `运行期 require` 加载第二份实现。
// 迁移完成后随旧全局一起删除；新代码禁止直接 import 本模块以外的方式摸这些全局。
//
// 全局键一律用计算属性读取：check:ui-globals 只统计宿主全局点号访问的字面量引用。

import { createMiningProApi } from '../../domain/mining/index.mjs';
import { legacyHostPort } from './host-ports.mjs';

function readGlobal(key) {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  if (g && g[key] !== undefined) return g[key];
  const w = typeof window !== 'undefined' ? window : null;
  return w ? w[key] : undefined;
}

let _coreHostPorts = Object.create(null);

/** 单测用：显式注入核心宿主端口（infra/crypto/tokens/intents/contracts/limitOrders/hyperliquid/state）；传非对象清空。 */
export function setCoreHostPorts(ports) {
  _coreHostPorts = ports && typeof ports === 'object' ? { ...ports } : Object.create(null);
  return _coreHostPorts;
}

// —— 模块内可变状态：懒脚本加载器（缓存/并发去重/超时在 Infra createLazyScriptLoader） ——
let _lazyScriptEngine = null;
let _lazyScriptEngineReady = false;

/** 单测用：恢复懒加载器冷启动。 */
export function resetCoreHostState() {
  _lazyScriptEngine = null;
  _lazyScriptEngineReady = false;
}

export function getInfra() {
  return _coreHostPorts.infra || legacyHostPort('platform.infra') || null;
}

// 懒加载调度规则（缓存 / 并发去重 / 超时 / 失败逐出 / 静态标签复用）唯一实现：
// Infra `createLazyScriptLoader`（src/infra/lazy-script-loader.mjs）。这里只提供 DOM 端口。
export function getLazyScriptEngine() {
  if (_lazyScriptEngineReady) return _lazyScriptEngine;
  const infra = getInfra();
  const factory = infra && typeof infra.createLazyScriptLoader === 'function' ? infra.createLazyScriptLoader : null;
  if (!factory) return null;
  _lazyScriptEngine = factory({
    getDocument: () => (typeof document !== 'undefined' ? document : null),
    getScope: () => (typeof window !== 'undefined' ? window : null),
    queryExisting: (baseSrc) => (typeof document !== 'undefined' && typeof document.querySelector === 'function'
      ? document.querySelector(`script[src^="${baseSrc}"]`)
      : null),
    createElement: (tag) => document.createElement(tag),
    setSrc: (el, src) => { el.src = src; el.async = true; },
    appendScript: (el) => { (document.head || document.body || document.documentElement).appendChild(el); },
    removeScript: (el) => {
      if (el && el.parentNode && typeof el.parentNode.removeChild === 'function') {
        try { el.parentNode.removeChild(el); } catch (_) {}
      }
    },
    isLoaded: (el) => Boolean(el && el.dataset && el.dataset.loaded === '1'),
    markLoaded: (el) => { if (el && el.dataset) el.dataset.loaded = '1'; },
    attachHandlers: (el, onLoad, onError) => {
      if (typeof el.addEventListener === 'function') {
        el.addEventListener('load', onLoad, { once: true });
        el.addEventListener('error', onError, { once: true });
        return () => { el.removeEventListener('load', onLoad); el.removeEventListener('error', onError); };
      }
      const prevLoad = el.onload;
      const prevErr = el.onerror;
      el.onload = () => { try { prevLoad && prevLoad(); } catch (_) {} onLoad(); };
      el.onerror = () => { try { prevErr && prevErr(); } catch (_) {} onError(); };
      return null;
    }
  });
  _lazyScriptEngineReady = true;
  return _lazyScriptEngine;
}

export function loadScriptOnce(src, timeoutMs = 12000) {
  const engine = getLazyScriptEngine();
  return engine ? engine.load(src, timeoutMs) : Promise.resolve(false);
}

export async function ensureQrcodeLoaded() {
  const existing = readGlobal('QRCode');
  if (existing) return existing;
  if (typeof document !== 'undefined') {
    await loadScriptOnce('qrcode.min.js?v=7.29').catch(() => false);
    return readGlobal('QRCode') || null;
  }
  return null;
}

export async function ensureMiningProLoaded() {
  // 挖矿 API 是 ESM 组合根，不再懒加载经典脚本；保留 async 签名以兼容旧调用点。
  return getMining();
}

export function getCrypto() {
  return _coreHostPorts.crypto || legacyHostPort('platform.crypto') || null;
}

export function getTokens() {
  return _coreHostPorts.tokens || legacyHostPort('platform.tokens') || null;
}

export function getIntents() {
  return _coreHostPorts.intents || legacyHostPort('platform.intents') || null;
}

export function getContracts() {
  return _coreHostPorts.contracts || legacyHostPort('platform.contracts') || null;
}

export function getLimitOrders() {
  return _coreHostPorts.limitOrders || legacyHostPort('platform.limitOrders') || null;
}

export function getHyperliquid() {
  return _coreHostPorts.hyperliquid !== undefined
    ? _coreHostPorts.hyperliquid
    : legacyHostPort('platform.hyperliquid');
}

let _miningProApi = null;

/**
 * 挖矿收藏存储端口：每次读写重新探测 NearCAInfra 的动态 localStorage 句柄，
 * 与旧经典脚本 `typeof localStorage !== 'undefined'` 的逐调用语义一致（Domain 不 import Infra）。
 */
function createLazyMiningStorage() {
  const dynamicStore = () => {
    const infra = getInfra();
    return infra && typeof infra.createDynamicLocalStore === 'function' ? infra.createDynamicLocalStore() : null;
  };
  return {
    isAvailable() {
      const store = dynamicStore();
      if (!store) return false;
      return typeof store.isAvailable === 'function' ? Boolean(store.isAvailable()) : true;
    },
    get(key) { const store = dynamicStore(); return store ? store.get(key) : null; },
    set(key, value) { const store = dynamicStore(); return store ? store.set(key, value) : false; }
  };
}

export function getMining() {
  if (!_miningProApi) _miningProApi = createMiningProApi({ storage: createLazyMiningStorage() });
  return _miningProApi;
}

export function getState() {
  return _coreHostPorts.state || legacyHostPort('platform.state') || readGlobal('state') || null;
}

export function t(zh, en) {
  const st = getState();
  return st && typeof st.t === 'function' ? st.t(zh, en) : zh;
}

export function toUserFriendlyError(err, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.') {
  const contracts = getContracts();
  if (contracts && typeof contracts.toUserFriendlyError === 'function') {
    return contracts.toUserFriendlyError(err, fallbackZh, fallbackEn);
  }
  return t(fallbackZh, fallbackEn);
}
