// Chains 层 · Bitcoin 节点客户端：主备端点（mempool.space → blockstream.info）、冷却/故障切换与交易广播。
// 取代旧 060 分片手写的 `for (const base of candidates)` + `_btcApiCooldownUntil`（统一走 Infra createRpcPool）。
// 链特有判据只有两条：广播 400 = 共识拒绝（不冷却、不换节点）；响应不是 64 位 txid = 本节点异常（换节点）。
// 依赖规则：Chains 可以依赖 Infra；不依赖 UI / Domain；不做国际化。

import {
  createRpcPool,
  fatal,
  retry,
  shouldCooldownHttpError,
  success
} from '../../infra/rpc-pool.mjs';

export const BTC_API_ENDPOINTS = Object.freeze([
  'https://mempool.space/api',
  'https://blockstream.info/api'
]);
export const BTC_API_COOLDOWN_MS = 90_000;
export const BTC_TXID_RE = /^[0-9a-fA-F]{64}$/;

export class BitcoinApiError extends Error {
  constructor(code, message, details = {}) {
    super(message || code);
    this.name = 'BitcoinApiError';
    this.code = code;
    Object.assign(this, details);
  }
}

/**
 * @param {object} config
 * @param {string[]} [config.endpoints] API 前缀列表（按优先级）
 * @param {(url: string, options: object, timeoutMs: number) => Promise<any>} config.sendJson 传输（抛错带 `.status`）
 * @param {(url: string, rawHex: string, timeoutMs: number) => Promise<string>} [config.sendText] 广播传输（POST text/plain）
 * @param {Record<string, number>} [config.cooldownStore] 共享冷却表（Infra 池持有）
 * @param {() => number} [config.now] 可注入时钟（测试）
 */
export function createBitcoinApiClient({
  endpoints = BTC_API_ENDPOINTS,
  sendJson,
  sendText = null,
  cooldownStore = null,
  now = () => Date.now(),
  cooldownMs = BTC_API_COOLDOWN_MS
} = {}) {
  if (typeof sendJson !== 'function') {
    throw new BitcoinApiError('BTC_TRANSPORT_REQUIRED', 'Bitcoin JSON transport is required');
  }
  const pool = createRpcPool({
    endpoints,
    defaultCooldownMs: cooldownMs,
    now,
    shouldCooldown: shouldCooldownHttpError,
    cooldownStore
  });

  function retryVerdict(err) {
    const cool = shouldCooldownHttpError(err) ? cooldownMs : 0;
    return retry(cool, err);
  }

  /** 只读 JSON 请求：任一节点成功即返回；确定性错误（共识拒绝）不冷却也不换节点。 */
  async function requestJson(apiPath, options = {}, timeoutMs = 8000) {
    return pool.run(async (base) => {
      try {
        return success(await sendJson(`${base}${apiPath}`, options, timeoutMs));
      } catch (err) {
        if (err && err.isConsensusReject) return fatal(err);
        return retryVerdict(err);
      }
    });
  }

  /**
   * 广播原始交易：节点必须回 64 位 txid 才算成功；
   * 400 = 共识拒绝（余额不足/双花/脚本失败），立即抛出且不冷却节点。
   */
  async function broadcastRawTx(rawHex, timeoutMs = 10_000) {
    if (typeof sendText !== 'function') {
      throw new BitcoinApiError('BTC_BROADCAST_REQUIRED', 'Bitcoin broadcast transport is required');
    }
    const raw = String(rawHex || '');
    if (!raw) throw new BitcoinApiError('BTC_BROADCAST_EMPTY', 'Raw transaction hex is required');
    return pool.run(async (base) => {
      try {
        const text = String(await sendText(`${base}/tx`, raw, timeoutMs)).trim();
        if (BTC_TXID_RE.test(text)) return success(text);
        return retry(0, new BitcoinApiError(
          'BTC_BROADCAST_INVALID_RESPONSE',
          `Bitcoin node returned a non-txid response: ${text.slice(0, 120)}`
        ));
      } catch (err) {
        if (err && Number(err.status) === 400) {
          if (!err.isConsensusReject) err.isConsensusReject = true;
          return fatal(err);
        }
        return retryVerdict(err);
      }
    });
  }

  return { pool, requestJson, broadcastRawTx };
}
