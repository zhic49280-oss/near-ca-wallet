/**
 * Chains · Hyperliquid HTTP 传输（Info / Exchange 请求）。
 * 依赖规则：Chains 不依赖 UI / Domain / Infra；curl 端口由适配器注入，缺省读宿主 NearCAInfra。
 */
import { HL_API_URL, HL_DEFAULT_TIMEOUT_MS } from './constants.mjs';

function readInfra() {
  return (
    (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) ||
    (typeof window !== 'undefined' && window.NearCAInfra) ||
    null
  );
}

function defaultTranslate(zh) {
  return zh;
}

export function createHyperliquidTransport({ requestJson = null } = {}) {
  function resolveRequestJson() {
    if (typeof requestJson === 'function') return requestJson;
    const infra = readInfra();
    if (!infra || typeof infra.requestJson !== 'function') return null;
    return infra.requestJson.bind(infra);
  }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = HL_DEFAULT_TIMEOUT_MS, translate = defaultTranslate) {
    const request = resolveRequestJson();
    if (!request) throw new Error('fetch API unavailable');
    try {
      return await request(url, options, timeoutMs);
    } catch (err) {
      const infra = readInfra();
      if (infra && err && err.code === infra.ERR_TIMEOUT) {
        throw new Error(translate('网络请求超时', 'Request timed out'));
      }
      if (infra && err && err.code === infra.ERR_ABORTED) {
        throw new Error(translate('请求已取消', 'Request cancelled'));
      }
      throw err;
    }
  }

  async function postHlInfo(body, timeoutMs = HL_DEFAULT_TIMEOUT_MS, signal = null, translate = defaultTranslate) {
    const res = await fetchJsonWithTimeout(`${HL_API_URL}/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal || undefined
    }, timeoutMs, translate);
    if (!res.ok) {
      throw new Error(`Hyperliquid info HTTP ${res.status}`);
    }
    return res.data;
  }

  async function postHlExchange(
    { action, nonce, signature, vaultAddress = undefined, throwOnSubOrderError = true },
    translate = defaultTranslate
  ) {
    const body = { action, nonce, signature };
    if (vaultAddress) body.vaultAddress = vaultAddress;
    const res = await fetchJsonWithTimeout(`${HL_API_URL}/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, 12_000, translate);
    const json = res.data;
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
