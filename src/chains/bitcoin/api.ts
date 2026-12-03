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
} from '../../infra/rpc-pool.ts';

export const BTC_API_ENDPOINTS: readonly string[] = Object.freeze([
  'https://mempool.space/api',
  'https://blockstream.info/api'
]);
export const BTC_API_COOLDOWN_MS = 90_000;
export const BTC_TXID_RE = /^[0-9a-fA-F]{64}$/;

/** 注入的 JSON 传输（抛错带 `.status`；400 视为共识拒绝）。 */
export type BitcoinSendJson = (
  url: string,
  options: Record<string, unknown>,
  timeoutMs: number
) => Promise<unknown>;

/** 注入的广播传输（POST text/plain，返回节点原始响应体）。 */
export type BitcoinSendText = (url: string, rawHex: string, timeoutMs: number) => Promise<string>;

/** `createBitcoinApiClient` 配置。 */
export interface BitcoinApiClientOptions {
  /** API 前缀列表（按优先级）。 */
  endpoints?: readonly string[];
  /** 传输层（抛错带 `.status`）。 */
  sendJson?: BitcoinSendJson;
  /** 广播传输（POST text/plain）。 */
  sendText?: BitcoinSendText | null;
  /** 共享冷却表（Infra 池持有）。 */
  cooldownStore?: Record<string, number> | null;
  /** 可注入时钟（测试）。 */
  now?: () => number;
  /** 节点冷却时长（默认 90s）。 */
  cooldownMs?: number;
}

/** 节点客户端端口。 */
export interface BitcoinApiClient {
  pool: ReturnType<typeof createRpcPool>;
  requestJson(apiPath: string, options?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  broadcastRawTx(rawHex: string, timeoutMs?: number): Promise<string>;
}

export class BitcoinApiError extends Error {
  code: string;
  status?: number;
  isConsensusReject?: boolean;
  [field: string]: unknown;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'BitcoinApiError';
    this.code = code;
    Object.assign(this, details);
  }
}

export function createBitcoinApiClient({
  endpoints = BTC_API_ENDPOINTS,
  sendJson,
  sendText = null,
  cooldownStore = null,
  now = () => Date.now(),
  cooldownMs = BTC_API_COOLDOWN_MS
}: BitcoinApiClientOptions = {}): BitcoinApiClient {
  if (typeof sendJson !== 'function') {
    throw new BitcoinApiError('BTC_TRANSPORT_REQUIRED', 'Bitcoin JSON transport is required');
  }
  const send: BitcoinSendJson = sendJson;
  const sendBroadcast: BitcoinSendText | null = typeof sendText === 'function' ? sendText : null;
  const pool = createRpcPool({
    endpoints: endpoints as string[],
    defaultCooldownMs: cooldownMs,
    now,
    shouldCooldown: shouldCooldownHttpError,
    cooldownStore
  });

  function retryVerdict(err: unknown) {
    const cool = shouldCooldownHttpError(err) ? cooldownMs : 0;
    return retry(cool, err);
  }

  /** 只读 JSON 请求：任一节点成功即返回；确定性错误（共识拒绝）不冷却也不换节点。 */
  async function requestJson(
    apiPath: string,
    options: Record<string, unknown> = {},
    timeoutMs = 8000
  ): Promise<unknown> {
    return pool.run(async (base) => {
      try {
        return success(await send(`${base}${apiPath}`, options, timeoutMs));
      } catch (err) {
        if (err && (err as { isConsensusReject?: unknown }).isConsensusReject) return fatal(err);
        return retryVerdict(err);
      }
    });
  }

  /**
   * 广播原始交易：节点必须回 64 位 txid 才算成功；
   * 400 = 共识拒绝（余额不足/双花/脚本失败），立即抛出且不冷却节点。
   */
  async function broadcastRawTx(rawHex: string, timeoutMs = 10_000): Promise<string> {
    if (!sendBroadcast) {
      throw new BitcoinApiError('BTC_BROADCAST_REQUIRED', 'Bitcoin broadcast transport is required');
    }
    const broadcastSend: BitcoinSendText = sendBroadcast;
    const raw = String(rawHex || '');
    if (!raw) throw new BitcoinApiError('BTC_BROADCAST_EMPTY', 'Raw transaction hex is required');
    return pool.run(async (base) => {
      try {
        const text = String(await broadcastSend(`${base}/tx`, raw, timeoutMs)).trim();
        if (BTC_TXID_RE.test(text)) return success(text);
        return retry(0, new BitcoinApiError(
          'BTC_BROADCAST_INVALID_RESPONSE',
          `Bitcoin node returned a non-txid response: ${text.slice(0, 120)}`
        ));
      } catch (err) {
        if (err && Number((err as { status?: unknown }).status) === 400) {
          const e = err as { isConsensusReject?: boolean };
          if (!e.isConsensusReject) e.isConsensusReject = true;
          return fatal(err);
        }
        return retryVerdict(err);
      }
    });
  }

  return { pool, requestJson, broadcastRawTx };
}
