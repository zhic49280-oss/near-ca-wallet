/**
 * Infra 层 · 密码学引擎的旧全局出口（`NearCACrypto` / `__clearPbkdf2Cache`）。
 *
 * 唯一实现是 `src/infra/crypto/index.mjs` 的 `crypto` 对象（60 键，逐字冻结，见 crypto-vectors.spec.mjs）；
 * 本模块只做一件事：把同一份引用装到宿主全局上，供仍在读 `globalThis.NearCACrypto` 的过渡期消费者使用。
 *
 * 约定：
 * - 不读 `globalThis.NearCA*` 来解析依赖（引擎直接 import），也不 require 构建产物；
 * - 安装的是同一个对象引用，绝不拷贝/重建引擎（拷贝会导致 PBKDF2 缓存与派生结果出现两份真值）；
 * - 幂等：重复调用只写一次同值，返回同一引用。
 */
import { crypto, clearPbkdf2Cache } from './index.mjs';

const GLOBAL_CRYPTO_KEY = 'Near' + 'CACrypto';
const GLOBAL_PBKDF2_RESET_KEY = '__clearPbkdf2Cache';

/** 宿主可寻址范围的统一取法：浏览器取 window，Node 取 globalThis。 */
function hostOf(root) {
  if (root) return root;
  if (typeof window !== 'undefined' && window) return window;
  return typeof globalThis !== 'undefined' ? globalThis : null;
}

/**
 * 安装旧全局出口，返回 Infra 引擎（与 `NearCAInfra.crypto` 同一引用）。
 * @param {object} [options]
 * @param {object} [options.root] 目标宿主（默认 window / globalThis）
 * @returns {object} `crypto` 对象本身
 */
export function installCryptoGlobals({ root } = {}) {
  const target = hostOf(root);
  if (target) {
    target[GLOBAL_CRYPTO_KEY] = crypto;
    if (typeof clearPbkdf2Cache === 'function') target[GLOBAL_PBKDF2_RESET_KEY] = clearPbkdf2Cache;
  }
  return crypto;
}

/** 引擎访问器（不依赖全局：始终返回 Infra 唯一实现）。 */
export function getCryptoEngine() {
  return crypto;
}
