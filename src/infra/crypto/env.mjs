// Infra 层 · 运行时环境探测（Node CommonJS / 浏览器）。
// 规则：浏览器里 `require` 不存在，nodeRequire() 一律返回 null，调用方自动走 WebCrypto 或纯 JS 实现；
// Node 里保留原生实现（速度），但绝不把 Node 内置模块当依赖声明，零新增 dependency。

/** 安全 require：浏览器或缺少该内置模块时返回 null，绝不抛错、不静默替换为空实现。 */
export function nodeRequire(spec) {
  if (typeof require !== 'function') return null;
  try {
    return require(spec);
  } catch (_) {
    return null;
  }
}

/** Node 原生 crypto（createHash/HMAC/PBKDF2/randomBytes）；浏览器为 null。 */
export const nodeCrypto = nodeRequire('crypto');

/** Node 下的模块目录（拼接后的 src/ 或打包产物目录）；ESM/浏览器为 null。 */
export function nodeDirname() {
  return typeof __dirname === 'string' ? __dirname : null;
}
