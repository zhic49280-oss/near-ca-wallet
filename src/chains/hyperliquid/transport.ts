/**
 * Chains · Hyperliquid HTTP 传输（Info / Exchange 请求）。
 * 依赖规则：Chains 不依赖 UI / Domain；HTTP 传输支持端口注入，默认回退同层以下 Infra http.mjs。
 */
import { requestJson as infraRequestJson, ERR_TIMEOUT, ERR_ABORTED } from '../../infra/http.mjs';
import { HL_API_URL, HL_DEFAULT_TIMEOUT_MS } from './constants.ts';

/** 用户文案注入端口（默认原样返回中文）。 */
export type HlTranslate = (zh: string, en: string) => string;

/** 注入的 HTTP 响应（Infra requestJson 的形状；data 由各 method 自行收窄）。 */
export interface HlHttpResponse {
  ok: boolean;
  status: number;
  statusText?: string;
  data: unknown;
  rawText?: string;
}

/** 注入的 JSON 请求端口（Infra RPC 池 / 测试桩）。 */
export type HlRequestJson = (
  url: string,
  options?: Record<string, unknown>,
  timeoutMs?: number
) => Promise<HlHttpResponse>;

/** exchange 返回的逐单状态（只声明本层读取的字段）。 */
export interface HlExchangeStatusItem {
  error?: string;
  resting?: { oid?: number | string };
  filled?: unknown;
}

/** exchange 响应（其余字段原样透传）。 */
export interface HlExchangeResult {
  status?: string;
  response?: { data?: { statuses?: HlExchangeStatusItem[] } };
  error?: unknown;
  [field: string]: unknown;
}

/** `postHlExchange` 入参。 */
export interface HlExchangeRequest {
  action: unknown;
  nonce: number;
  signature: unknown;
  vaultAddress?: string | undefined;
  throwOnSubOrderError?: boolean;
}

/** 传输端口构造参数。 */
export interface HyperliquidTransportOptions {
  requestJson?: HlRequestJson | null;
}

/** 传输端口：Info / Exchange。 */
export interface HyperliquidTransport {
  fetchJsonWithTimeout(
    url: string,
    options?: Record<string, unknown>,
    timeoutMs?: number,
    translate?: HlTranslate
  ): Promise<HlHttpResponse>;
  postHlInfo(
    body: Record<string, unknown>,
    timeoutMs?: number,
    signal?: unknown,
    translate?: HlTranslate
  ): Promise<unknown>;
  postHlExchange(request: HlExchangeRequest, translate?: HlTranslate): Promise<HlExchangeResult>;
}

function defaultTranslate(zh: string): string {
  return zh;
}

export function createHyperliquidTransport({
  requestJson = null
}: HyperliquidTransportOptions = {}): HyperliquidTransport {
  function resolveRequestJson(): HlRequestJson | null {
    if (typeof requestJson === 'function') return requestJson;
    return infraRequestJson as unknown as HlRequestJson;
  }

  async function fetchJsonWithTimeout(
    url: string,
    options: Record<string, unknown> = {},
    timeoutMs = HL_DEFAULT_TIMEOUT_MS,
    translate: HlTranslate = defaultTranslate
  ): Promise<HlHttpResponse> {
    const request = resolveRequestJson();
    if (!request) throw new Error('fetch API unavailable');
    try {
      return await request(url, options, timeoutMs);
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code === ERR_TIMEOUT) {
        throw new Error(translate('网络请求超时', 'Request timed out'));
      }
      if (code === ERR_ABORTED) {
        throw new Error(translate('请求已取消', 'Request cancelled'));
      }
      throw err;
    }
  }

  async function postHlInfo(
    body: Record<string, unknown>,
    timeoutMs = HL_DEFAULT_TIMEOUT_MS,
    signal: unknown = null,
    translate: HlTranslate = defaultTranslate
  ): Promise<unknown> {
    const res = await fetchJsonWithTimeout(`${HL_API_URL}/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: (signal as AbortSignal | null) || undefined
    }, timeoutMs, translate);
    if (!res.ok) {
      throw new Error(`Hyperliquid info HTTP ${res.status}`);
    }
    return res.data;
  }

  async function postHlExchange(
    { action, nonce, signature, vaultAddress = undefined, throwOnSubOrderError = true }: HlExchangeRequest,
    translate: HlTranslate = defaultTranslate
  ): Promise<HlExchangeResult> {
    const body: Record<string, unknown> = { action, nonce, signature };
    if (vaultAddress) body.vaultAddress = vaultAddress;
    const res = await fetchJsonWithTimeout(`${HL_API_URL}/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, 12_000, translate);
    const json = res.data as HlExchangeResult | null;
    if (!res.ok || !json || json.status !== 'ok') {
      const msg = (json && (json.response || json.error)) || res.rawText || `Hyperliquid HTTP ${res.status}`;
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    const statuses = json.response && json.response.data && Array.isArray(json.response.data.statuses)
      ? json.response.data.statuses
      : [];
    if (throwOnSubOrderError) {
      const errItem = statuses.find((s) => s && s.error);
      if (errItem) {
        throw new Error(String(errItem.error));
      }
    }
    return json;
  }

  return { fetchJsonWithTimeout, postHlInfo, postHlExchange };
}
