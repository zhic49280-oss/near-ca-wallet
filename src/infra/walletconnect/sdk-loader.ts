// Infra · WalletConnect SDK / 二维码解码库的按需加载。
// 只负责「读全局 → 必要时注入 <script> → 再读全局」，不碰业务状态；加载失败返回 null 交由调用方显式报错。
//
// 类型口径：第三方全局（PearlWalletConnect/jsQR）在编译期只声明「存在性」，形状由调用方按端口断言；
// 全局对象按 GlobalBag 收窄，不做任何默认值兜底。

/** 宿主全局对象的最小面（浏览器/WebView 由宿主注入 SDK 与解码器）。 */
export interface GlobalBag {
  [key: string]: unknown;
}

function readGlobalBag(): GlobalBag | null {
  return typeof globalThis !== 'undefined' ? (globalThis as unknown as GlobalBag) : null;
}

/** 注入 <script> 的宿主能力（由组合根注入，Infra 不自己写 DOM 加载逻辑）。 */
export type LoadScriptFn = (url: string, timeoutMs?: number) => Promise<unknown>;

export function readWcSdk(globalObj: GlobalBag | null = readGlobalBag()): GlobalBag | null {
  if (!globalObj) return null;
  const sdk = (globalObj.PearlWalletConnect || null) as GlobalBag | null;
  return sdk && sdk.Core && sdk.Web3Wallet ? sdk : null;
}

export async function loadWcSdk({
  scriptUrl,
  timeoutMs = 12000,
  loadScript = null,
  globalObj = readGlobalBag(),
  onLoading = null
}: {
  scriptUrl?: string;
  timeoutMs?: number;
  loadScript?: LoadScriptFn | null;
  globalObj?: GlobalBag | null;
  onLoading?: (() => void) | null;
} = {}): Promise<GlobalBag | null> {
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
  globalObj = readGlobalBag()
}: {
  scriptUrl?: string;
  loadScript?: LoadScriptFn | null;
  globalObj?: GlobalBag | null;
} = {}): Promise<unknown> {
  const read = (): unknown => (globalObj && globalObj.jsQR) || null;
  const existing = read();
  if (existing) return existing;
  if (typeof document === 'undefined' || typeof loadScript !== 'function') return null;
  await loadScript(scriptUrl).catch(() => false);
  return read();
}
