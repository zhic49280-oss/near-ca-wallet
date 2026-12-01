// 真实行为测试：BTC / PRL 链层节点客户端、费率估算与余额整形（C-BTC/PRL-NODE-02）。
// 全部调用真实函数；费率用已知 sat/vB 与 vB 向量对拍，广播/换节点用注入传输而不是字符串断言。
import { describe, it, expect, vi } from 'vitest';
import {
  BTC_DUST_SATS,
  computeBitcoinFeeSats,
  planBitcoinTransferFees
} from '../../src/chains/bitcoin/transfer.mjs';
import { createBitcoinApiClient, BTC_TXID_RE } from '../../src/chains/bitcoin/api.mjs';
import {
  BTC_FEE_RATE_TTL_MS,
  createBtcFeeRateService,
  pickBlockstreamFeeRateSatVb,
  pickMempoolFeeRateSatVb
} from '../../src/chains/bitcoin/fees.mjs';
import { shapeBitcoinAddressBalance } from '../../src/chains/bitcoin/balances.mjs';
import { computePearlFeeGrains, planPearlTransferFees } from '../../src/chains/pearl/transfer.mjs';
import { buildPearlApiUrl, pearlAddressApiPath, PEARL_API_BASE } from '../../src/chains/pearl/api.mjs';
import { shapePearlAddressBalance } from '../../src/chains/pearl/balances.mjs';

const TXID = 'aa'.repeat(32);

function httpError(status, message = `HTTP ${status}`) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function makeClient({ sendJson, sendText = null, now = () => 0 } = {}) {
  return createBitcoinApiClient({
    endpoints: ['https://a.example/api', 'https://b.example/api'],
    sendJson,
    sendText,
    now
  });
}

describe('BTC 手续费估算（已知 sat/vB 向量）', () => {
  it('mempool 费率：halfHourFee 优先，向上取整；缺失回退 fastestFee', () => {
    expect(pickMempoolFeeRateSatVb({ halfHourFee: 1.2, fastestFee: 5 })).toBe(2);
    expect(pickMempoolFeeRateSatVb({ halfHourFee: 0, fastestFee: 7.1 })).toBe(8);
    expect(pickMempoolFeeRateSatVb({})).toBe(0);
    expect(pickMempoolFeeRateSatVb(null)).toBe(0);
  });

  it('blockstream 费率：2 → 3 → 1 区块目标回退，向上取整', () => {
    expect(pickBlockstreamFeeRateSatVb({ '2': 3.4, '3': 2.1, '1': 1.5 })).toBe(4);
    expect(pickBlockstreamFeeRateSatVb({ '3': 2.2 })).toBe(3);
    expect(pickBlockstreamFeeRateSatVb({ '1': 2.5 })).toBe(3);
    expect(pickBlockstreamFeeRateSatVb({})).toBe(0);
  });

  it('费用 = ceil(vbytes × sat/vB)，且不低于 150 sats 下限', () => {
    // P2TR：12 固定 + 58/输入 + 43/输出
    expect(computeBitcoinFeeSats({ satPerVbyte: 1, vbytes: 156 }).toString()).toBe('156');
    expect(computeBitcoinFeeSats({ satPerVbyte: 3, vbytes: 141 }).toString()).toBe('423');
    expect(computeBitcoinFeeSats({ satPerVbyte: 1.5, vbytes: 101 }).toString()).toBe('152');
    expect(computeBitcoinFeeSats({ satPerVbyte: 1, vbytes: 113 }).toString()).toBe('150');
  });

  it('planBitcoinTransferFees：1 输入 2 输出 @5 sat/vB → 780 sats 手续费 + 找零', () => {
    const plan = planBitcoinTransferFees({
      utxos: [{ txid: TXID, vout: 0, value: 100000 }],
      amountSats: 50000,
      feeRateSatVb: 5
    });
    expect(plan.feeSats).toBe('780'); // (12 + 58 + 43×2) × 5
    expect(plan.sendSats).toBe('50000');
    expect(plan.hasChange).toBe(true);
    expect(plan.inputCount).toBe(1);
    expect(plan.satPerVbyte).toBe(5);
  });
});

describe('BTC 费率服务（60s TTL + 单飞 + 失败保底）', () => {
  it('TTL 内复用、并发只发一次、抓取失败退回上次成功费率、mempool 失败走 blockstream', async () => {
    let clock = 1_000_000;
    const fetchJson = vi.fn(async (url) => {
      if (url.includes('mempool')) return { halfHourFee: 2.4, fastestFee: 9 };
      return { '2': 8 };
    });
    const svc = createBtcFeeRateService({ fetchJson, now: () => clock });

    const [a, b] = await Promise.all([svc.getSatPerVb(), svc.getSatPerVb()]);
    expect([a, b]).toEqual([3, 3]);
    expect(fetchJson).toHaveBeenCalledTimes(1);

    clock += BTC_FEE_RATE_TTL_MS - 1;
    expect(await svc.getSatPerVb()).toBe(3);
    expect(fetchJson).toHaveBeenCalledTimes(1);

    clock += 2;
    expect(await svc.getSatPerVb()).toBe(3);
    expect(fetchJson).toHaveBeenCalledTimes(2);

    fetchJson.mockImplementation(async () => {
      throw new Error('network down');
    });
    clock += BTC_FEE_RATE_TTL_MS + 1;
    expect(await svc.getSatPerVb()).toBe(3); // 上次成功值，绝不是 0/假费率

    const fallbackFetch = vi.fn(async (url) => {
      if (url.includes('mempool')) throw new Error('mempool down');
      return { '2': 4.2 };
    });
    const svc2 = createBtcFeeRateService({ fetchJson: fallbackFetch });
    expect(await svc2.getSatPerVb()).toBe(5); // blockstream 4.2 → ceil 5
    expect(fallbackFetch).toHaveBeenCalledTimes(2);
  });
});

describe('BTC 节点客户端（主备切换 / 冷却 / 400 共识拒绝 / txid 校验）', () => {
  it('首个节点成功即返回，命中主备顺序', async () => {
    const payload = { chain_stats: { funded_txo_sum: 1, spent_txo_sum: 0 } };
    const sendJson = vi.fn(async () => payload);
    const client = makeClient({ sendJson });
    expect(await client.requestJson('/address/x')).toEqual(payload);
    expect(sendJson).toHaveBeenCalledTimes(1);
    expect(sendJson.mock.calls[0][0]).toBe('https://a.example/api/address/x');
  });

  it('5xx 换下一个节点并冷却失败节点（90s）', async () => {
    const sendJson = vi.fn(async (url) => {
      if (url.includes('a.example')) throw httpError(503, 'unavailable');
      return { ok: true };
    });
    const client = makeClient({ sendJson });
    expect(await client.requestJson('/address/x')).toEqual({ ok: true });
    expect(sendJson).toHaveBeenCalledTimes(2);
    expect(client.pool.isCooling('https://a.example/api')).toBe(true);
    expect(client.pool.isCooling('https://b.example/api')).toBe(false);
  });

  it('400 是确定性请求错误：换节点但不冷却', async () => {
    const sendJson = vi.fn(async (url) => {
      if (url.includes('a.example')) throw httpError(400, 'bad request');
      return { ok: true };
    });
    const client = makeClient({ sendJson });
    expect(await client.requestJson('/address/x')).toEqual({ ok: true });
    expect(client.pool.isCooling('https://a.example/api')).toBe(false);
  });

  it('广播成功返回 64 位 txid；非 txid 响应换节点；400 共识拒绝不换节点直接抛出', async () => {
    expect(BTC_TXID_RE.test(TXID)).toBe(true);
    const ok = makeClient({ sendJson: async () => null, sendText: vi.fn(async () => `${TXID}\n`) });
    expect(await ok.broadcastRawTx('02deadbeef')).toBe(TXID);

    const invalid = vi.fn(async () => 'not-a-txid');
    const badClient = makeClient({ sendJson: async () => null, sendText: invalid });
    await expect(badClient.broadcastRawTx('02deadbeef')).rejects.toMatchObject({
      code: 'BTC_BROADCAST_INVALID_RESPONSE'
    });
    expect(invalid).toHaveBeenCalledTimes(2); // 两个节点都试过

    const reject = vi.fn(async () => {
      throw httpError(400, 'bad-txns-inputs-missingorspent');
    });
    const rejectClient = makeClient({ sendJson: async () => null, sendText: reject });
    await expect(rejectClient.broadcastRawTx('02deadbeef')).rejects.toMatchObject({
      isConsensusReject: true
    });
    expect(reject).toHaveBeenCalledTimes(1); // 共识拒绝不再换节点
    expect(rejectClient.pool.isCooling('https://a.example/api')).toBe(false);
  });
});

describe('BTC / PRL 地址余额整形', () => {
  it('BTC：chain_stats 差值 + mempool delta 合并，负数 delta 总额兜底 0', () => {
    const shaped = shapeBitcoinAddressBalance({
      chain_stats: { funded_txo_sum: 150000, spent_txo_sum: 50000 },
      mempool_stats: { funded_txo_sum: 10000, spent_txo_sum: 0 }
    });
    expect(shaped.raw).toBe('110000');
    expect(shaped.formatted).toBeCloseTo(0.0011, 12);
    expect(shaped.confirmedRaw).toBe('100000');
    expect(shaped.mempoolDeltaSats).toBe('10000');

    const overdrawn = shapeBitcoinAddressBalance({
      chain_stats: { funded_txo_sum: 1000, spent_txo_sum: 5000 },
      mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 900 }
    });
    expect(overdrawn.raw).toBe('0');
    expect(overdrawn.confirmedRaw).toBe('-4000');

    expect(shapeBitcoinAddressBalance({})).toBeNull();
    expect(shapeBitcoinAddressBalance(null)).toBeNull();
  });

  it('PRL：conf + unconf 合并，未确认为负时保留符号', () => {
    const shaped = shapePearlAddressBalance({ balance: '1049344800', unconfirmedBalance: '-1000' });
    expect(shaped.raw).toBe('1049343800');
    expect(shaped.formatted).toBeCloseTo(10.493438, 12);
    expect(shaped.confirmedFormatted).toBeCloseTo(10.493448, 12);
    expect(shaped.unconfirmedRaw).toBe('-1000');
    expect(shaped.unconfirmedFormatted).toBeCloseTo(-0.00001, 12);

    const zero = shapePearlAddressBalance({ balance: '0', unconfirmedBalance: '500' });
    expect(zero.raw).toBe('500');
    expect(zero.unconfirmedFormatted).toBeCloseTo(0.000005, 12);

    expect(shapePearlAddressBalance({})).toBeNull();
  });
});

describe('PRL 手续费估算（已知 feePerKb 向量）', () => {
  it('费用 = ceil(feePerKb × 1e8 × vbytes / 1000) grains', () => {
    // 1000 PRL/KB × 156 vB = 156 PRL
    expect(computePearlFeeGrains({ feePerKb: 1000, vbytes: 156 }).toString()).toBe('15600000000');
    expect(computePearlFeeGrains({ feePerKb: 250, vbytes: 113 }).toString()).toBe('2825000000');
    expect(computePearlFeeGrains({ feePerKb: 1, vbytes: 100 }).toString()).toBe('10000000');
    expect(() => computePearlFeeGrains({ feePerKb: 0, vbytes: 100 })).toThrowError(/fee rate/i);
  });

  it('planPearlTransferFees：单输入 @1000 PRL/KB → 156 PRL 手续费 + 找零', () => {
    const plan = planPearlTransferFees({
      utxos: [{ txid: '11'.repeat(32), vout: 0, value: '2000000000000' }],
      amountGrains: '1000000000',
      feePerKb: 1000
    });
    expect(plan.feeGrains).toBe('15600000000');
    expect(plan.sendGrains).toBe('1000000000');
    expect(plan.hasChange).toBe(true);
    expect(plan.inputCount).toBe(1);
  });
});

describe('PRL 节点地址构造', () => {
  it('直连 / 本地代理两种形态与地址路径编码', () => {
    expect(buildPearlApiUrl({ apiPath: '/api/v2/address/abc' })).toBe(`${PEARL_API_BASE}/api/v2/address/abc`);
    expect(buildPearlApiUrl({ apiPath: '/api/v2/address/abc', isDevServer: true })).toBe(
      '/pearl-proxy?path=%2Fapi%2Fv2%2Faddress%2Fabc'
    );
    expect(pearlAddressApiPath(' prl1abc ')).toBe('/api/v2/address/prl1abc');
    expect(pearlAddressApiPath('')).toBe('');
  });
});
