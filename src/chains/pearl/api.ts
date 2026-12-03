// Chains 层 · Pearl (blockbook) 节点地址构造：直连 / 本地代理两种形态的唯一实现。
// 旧分片（050-pearl）只判断宿主环境（原生 App / 本地 dev 服务）并把 URL 拼装交给这里。

export const PEARL_API_BASE = 'https://blockbook.pearlresearch.ai';
export const PEARL_DEV_PROXY_PATH = '/pearl-proxy';
export const PEARL_API_TIMEOUT_MS = 10_000;

/**
 * @param args 请求参数
 * @param args.apiPath blockbook 路径（如 `/api/v2/address/xxx`）
 * @param args.isDevServer 是否本地 dev（走 `/pearl-proxy?path=`，绕开浏览器 CORS）
 * @param args.apiBase 直连前缀（测试注入）
 * @returns 完整请求 URL
 */
export interface PearlApiUrlArgs {
  apiPath?: unknown;
  isDevServer?: boolean;
  apiBase?: string;
}

export function buildPearlApiUrl({
  apiPath,
  isDevServer = false,
  apiBase = PEARL_API_BASE
}: PearlApiUrlArgs = {}): string {
  const path = String(apiPath || '');
  if (isDevServer) return `${PEARL_DEV_PROXY_PATH}?path=${encodeURIComponent(path)}`;
  return `${apiBase}${path}`;
}

/** `/api/v2/address/:addr` 路径（地址做 URL 编码）；地址为空返回空串。 */
export function pearlAddressApiPath(address: unknown): string {
  const addr = String(address || '').trim();
  return addr ? `/api/v2/address/${encodeURIComponent(addr)}` : '';
}
