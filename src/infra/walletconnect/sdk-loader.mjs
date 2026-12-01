// Infra · WalletConnect SDK / 二维码解码库的按需加载。
// 只负责「读全局 → 必要时注入 <script> → 再读全局」，不碰业务状态；加载失败返回 null 交由调用方显式报错。
export function readWcSdk(globalObj = typeof globalThis !== 'undefined' ? globalThis : null) {
  if (!globalObj) return null;
  const sdk = globalObj.PearlWalletConnect || null;
  return sdk && sdk.Core && sdk.Web3Wallet ? sdk : null;
}

export async function loadWcSdk({
  scriptUrl,
  timeoutMs = 12000,
  loadScript = null,
  globalObj = typeof globalThis !== 'undefined' ? globalThis : null,
  onLoading = null
} = {}) {
  const existing = readWcSdk(globalObj);
  if (existing) return existing;
  if (typeof document === 'undefined' || typeof loadScript !== 'function' || !scriptUrl) return null;
  if (typeof onLoading === 'function') onLoading();
  await loadScript(scriptUrl, timeoutMs).catch(() => false);
  return readWcSdk(globalObj);
}

/** jsQR 懒加载（扫码解析用）：已存在直接返回，否则注入脚本后再取；失败返回 null。 */
export async function loadWcQrModule({
  scriptUrl = 'src/jsqr-lazy.js?v=7.19',
  loadScript = null,
  globalObj = typeof globalThis !== 'undefined' ? globalThis : null
} = {}) {
  const read = () => (globalObj && globalObj.jsQR) || null;
  const existing = read();
  if (existing) return existing;
  if (typeof document === 'undefined' || typeof loadScript !== 'function') return null;
  await loadScript(scriptUrl).catch(() => false);
  return read();
}
