// Chains 层 · Bitcoin 网络费率：mempool.space 优先、blockstream 兜底，60s TTL + 单飞去重。
// 旧分片（060-bitcoin）手写的 `_btcFeeRateCache` / `_btcFeeRateInFlight` 已删除，复用 Infra 的 createSingleFlight。
// 不产生假费率：两源都拿不到时返回 0（或上次成功值），由调用方抛 BTC_FEE_RATE_UNAVAILABLE。

import { createSingleFlight } from '../../infra/rpc-pool.ts';

export const BTC_FEE_RATE_TTL_MS = 60_000;
export const BTC_FEE_MEMPOOL_URL = 'https://mempool.space/api/v1/fees/recommended';
export const BTC_FEE_BLOCKSTREAM_URL = 'https://blockstream.info/api/fee-estimates';

/** 注入的费率请求端口（Infra requestJson 或宿主传输）。 */
export type BtcFeeFetchJson = (
  url: string,
  init: Record<string, unknown>,
  timeoutMs?: number
) => Promise<unknown>;

/** `createBtcFeeRateService` 配置。 */
export interface BtcFeeRateServiceOptions {
  fetchJson?: BtcFeeFetchJson;
  now?: () => number;
  ttlMs?: number;
}

/** 费率服务端口。 */
export interface BtcFeeRateService {
  getSatPerVb(args?: { timeoutMs?: number }): Promise<number>;
  readonly lastRate: number;
}

/** fetchJsonWithTimeout 可能返回 { data } 或裸 JSON；两种都接受。 */
export function unwrapFeePayload(res: unknown): unknown {
  const boxed = res as { data?: unknown } | null;
  return boxed && boxed.data !== undefined ? boxed.data : res;
}

/** mempool.space `/v1/fees/recommended` → sat/vB（halfHourFee 优先，缺失用 fastestFee），向上取整。 */
export function pickMempoolFeeRateSatVb(fees: unknown): number {
  if (!fees || typeof fees !== 'object') return 0;
  const record = fees as { halfHourFee?: unknown; fastestFee?: unknown };
  const half = Number(record.halfHourFee);
  const fast = Number(record.fastestFee);
  const rate = half > 0 ? half : fast > 0 ? fast : 0;
  return rate > 0 ? Math.ceil(rate) : 0;
}

/** blockstream `/fee-estimates` → sat/vB（2 区块目标优先，其次 3 / 1），向上取整。 */
export function pickBlockstreamFeeRateSatVb(estimates: unknown): number {
  if (!estimates || typeof estimates !== 'object') return 0;
  const record = estimates as Record<string, unknown>;
  for (const target of ['2', '3', '1']) {
    const value = Number(record[target]);
    if (value > 0) return Math.ceil(value);
  }
  return 0;
}

/**
 * 费率服务：
 * - 60s 内命中缓存；并发调用只发一次请求（Infra 单飞）；
 * - 本次抓取失败 → 返回上次成功的费率（0 表示从未成功），并清掉失败缓存以便下次重试。
 */
export function createBtcFeeRateService({
  fetchJson,
  now = () => Date.now(),
  ttlMs = BTC_FEE_RATE_TTL_MS
}: BtcFeeRateServiceOptions = {}): BtcFeeRateService {
  if (typeof fetchJson !== 'function') {
    throw new Error('createBtcFeeRateService: fetchJson must be a function');
  }
  const fetchFeeJson: BtcFeeFetchJson = fetchJson;
  const flight = createSingleFlight({ ttlMs, maxEntries: 4, now });
  let lastRate = 0;

  async function load(timeoutMs: number | undefined): Promise<number> {
    const mempool = await Promise.resolve()
      .then(() => fetchFeeJson(BTC_FEE_MEMPOOL_URL, {}, timeoutMs))
      .then(unwrapFeePayload)
      .catch(() => null);
    let rate = pickMempoolFeeRateSatVb(mempool);
    if (!rate) {
      const estimates = await Promise.resolve()
        .then(() => fetchFeeJson(BTC_FEE_BLOCKSTREAM_URL, {}, timeoutMs))
        .then(unwrapFeePayload)
        .catch(() => null);
      rate = pickBlockstreamFeeRateSatVb(estimates);
    }
    return rate > 0 ? rate : 0;
  }

  return {
    async getSatPerVb({ timeoutMs = 5000 }: { timeoutMs?: number } = {}) {
      const rate = await flight.run('btc-fee-rate', () => load(timeoutMs));
      if (rate > 0) {
        lastRate = rate;
        return rate;
      }
      flight.clear();
      return lastRate;
    },
    get lastRate() {
      return lastRate;
    }
  };
}
