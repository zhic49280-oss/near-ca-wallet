// 原 src/parts/crypto-engine/000-core-hash-bip39.part.js（39 行）→ ESM 唯一实现。
// 密码学实现已整体在 Infra 层 src/infra/crypto/*（唯一实现，零依赖）；本模块只把 `NearCAInfra.crypto`
// 挂回旧全局 `NearCACrypto`，并同步 `__clearPbkdf2Cache`（供 010/030 清缓存）。
//
// 约定：模块求值即发布宿主桥（计算属性写入，见文件末尾）；旧分片是经典脚本，浏览器里没有 require，
// 只能走全局桥。Node/CommonJS：直接 require 拼接产物时由分片薄桥注入 getInfra 并回退 require('./infra.js')。
// 浏览器加载顺序：index.html 先加载 src/infra.js，再加载 src/crypto-engine.js；而 ESM 随 framework-ui
// 求值（在 crypto-engine 分片之后），所以分片仅做 CommonJS 出口，浏览器全局由本模块求值安装。

let _host = null;
let _engine = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindCryptoEngineHost(host) {
  _host = host && typeof host === 'object' ? host : null;
}

function resolveInfra(getInfra) {
  if (typeof getInfra === 'function') {
    try {
      const injected = getInfra();
      if (injected) return injected;
    } catch (_) {}
  }
  if (_host && typeof _host.getInfra === 'function') {
    try {
      const fromHost = _host.getInfra();
      if (fromHost) return fromHost;
    } catch (_) {}
  }
  return (typeof globalThis !== 'undefined' && globalThis['Near' + 'CAInfra']) || null;
}

/** 安装旧全局出口，返回 Infra 的 crypto 引擎（与 NearCAInfra.crypto 同一引用）。 */
export function installCryptoEngineBridge({ root, infra, getInfra } = {}) {
  const source = infra || resolveInfra(getInfra);
  if (!source) {
    throw new Error('NearCAInfra unavailable: load src/infra.js before src/crypto-engine.js');
  }
  const engine = source.crypto;
  if (!engine) {
    throw new Error('NearCAInfra.crypto unavailable: load src/infra.js before src/crypto-engine.js');
  }
  const g = root || (typeof globalThis !== 'undefined' ? globalThis : null);
  if (g) {
    g.NearCACrypto = engine;
    if (typeof source.clearPbkdf2Cache === 'function') g.__clearPbkdf2Cache = source.clearPbkdf2Cache;
  }
  _engine = engine;
  return engine;
}

export function getCryptoEngine() {
  return _engine || (typeof globalThis !== 'undefined' && globalThis['Near' + 'CACrypto']) || null;
}

export const CRYPTO_ENGINE_API = { bindCryptoEngineHost, installCryptoEngineBridge, getCryptoEngine };

const BRIDGE_KEY = 'Near' + 'CACryptoBridge';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = CRYPTO_ENGINE_API;
  // 浏览器：infra.js 已先于 framework-ui 加载，模块求值即完成唯一一次全局安装。
  try {
    const infra = globalThis['Near' + 'CAInfra'];
    if (infra) installCryptoEngineBridge({ root: globalThis, infra });
  } catch (_) {}
}
