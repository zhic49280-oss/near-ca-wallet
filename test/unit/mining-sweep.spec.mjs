import { describe, it, expect, beforeEach } from 'vitest';
import {
  resolveDestinationTarget,
  isValidNearAccountId,
  parsePrlBalanceGrains,
  prepareSweepMinerToNearIntent,
  __resetSweepCaches
} from '../../src/domain/mining/sweep.mjs';
import {
  PRL_ORIGIN_ASSET_ID,
  PRL_ON_NEAR_ASSET_ID,
  NEAR_WRAP_ASSET_ID,
  NEAR_USDT_ASSET_ID,
  NEAR_USDC_ASSET_ID,
  DEFAULT_PRL_FEE_BUFFER
} from '../../src/domain/mining/constants.mjs';
import { cleanMinerAddress, validatePearlAddress } from '../../src/chains/pearl/mining-address.mjs';

const MINER = 'prl1pr6yuq8u2r95wjzzgpdy8cpnncpl7l8zgy6x5q0367pnc53s2famqg7pt74';

function makePorts(overrides = {}) {
  const calls = { balance: [], quote: [] };
  const ports = {
    defaultRpcGateway: 'https://api.prlscan.com/v1',
    cleanMinerAddress,
    validatePearlAddress,
    getPearlAddress: async (addr, base) => {
      calls.balance.push({ addr, base });
      return { ok: true, status: 200, data: { balance_grains: '1000000000' } };
    },
    requestOneClickQuote: async (payload) => {
      calls.quote.push(payload);
      return {
        ok: true,
        status: 200,
        parsed: {
          depositAddress: 'prl1pdeposit',
          correlationId: 'cid',
          signature: 'sig',
          quote: {
            amountOut: '495000000',
            amountOutFormatted: '4.95',
            amountInUsd: '2.50',
            amountOutUsd: '2.48',
            timeEstimate: 45
          }
        }
      };
    },
    ...overrides
  };
  return { ports, calls };
}

const wallet = { address: MINER, nearNamedAccount: 'alice.near' };

describe('Domain · 归集目标与账户校验', () => {
  it('目标资产别名归一', () => {
    expect(resolveDestinationTarget('')).toEqual({ assetId: PRL_ORIGIN_ASSET_ID, recipientType: 'INTENTS', symbol: 'PRL' });
    expect(resolveDestinationTarget('prl')).toEqual({ assetId: PRL_ORIGIN_ASSET_ID, recipientType: 'INTENTS', symbol: 'PRL' });
    expect(resolveDestinationTarget('PRL_NEAR')).toEqual({ assetId: PRL_ON_NEAR_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'PRL' });
    expect(resolveDestinationTarget('NEAR')).toEqual({ assetId: NEAR_WRAP_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'wNEAR' });
    expect(resolveDestinationTarget('wrap.near').assetId).toBe(NEAR_WRAP_ASSET_ID);
    expect(resolveDestinationTarget('USDT')).toEqual({ assetId: NEAR_USDT_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'USDT' });
    expect(resolveDestinationTarget('usdc')).toEqual({ assetId: NEAR_USDC_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'USDC' });
    expect(resolveDestinationTarget('foo.near')).toEqual({ assetId: 'foo.near', recipientType: 'DESTINATION_CHAIN', symbol: 'foo.near' });
  });

  it('NEAR 账户 ID 合法/非法', () => {
    expect(isValidNearAccountId('alice.near')).toBe(true);
    expect(isValidNearAccountId(' Alice.NEAR ')).toBe(true);
    expect(isValidNearAccountId('a'.repeat(64))).toBe(true);
    expect(isValidNearAccountId('a')).toBe(false);
    expect(isValidNearAccountId('a'.repeat(65))).toBe(false);
    expect(isValidNearAccountId('bad account')).toBe(false);
    expect(isValidNearAccountId(null)).toBe(false);
  });

  it('prlscan 余额解析：字符串/404/无法确认三态', () => {
    expect(parsePrlBalanceGrains({ ok: true, status: 200, data: { balance_grains: '100000000' } })).toBe(100000000n);
    expect(parsePrlBalanceGrains({ ok: false, status: 404 })).toBe(0n);
    expect(parsePrlBalanceGrains({ ok: false, status: 500 })).toBe(null);
    expect(parsePrlBalanceGrains({ ok: true, status: 200, data: {} })).toBe(0n);
  });
});

describe('Domain · 归集前置校验与 1Click 报价', () => {
  beforeEach(() => __resetSweepCaches());

  it('参数错误码与文案：钱包/地址/NEAR 账户/金额', async () => {
    const { ports } = makePorts();
    await expect(prepareSweepMinerToNearIntent({}, ports)).rejects.toMatchObject({ code: 'INVALID_WALLET' });
    await expect(prepareSweepMinerToNearIntent({ wallet: { address: 'bad' }, amountPrl: 1 }, ports))
      .rejects.toMatchObject({ code: 'INVALID_PEARL_ADDRESS' });
    await expect(prepareSweepMinerToNearIntent({ wallet: { address: MINER }, amountPrl: 1 }, ports))
      .rejects.toMatchObject({ code: 'INVALID_NEAR_ACCOUNT' });
    await expect(prepareSweepMinerToNearIntent({ wallet: { address: MINER, nearNamedAccount: 'alice.near' }, amountPrl: 0 }, ports))
      .rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    await expect(prepareSweepMinerToNearIntent({ wallet: { address: MINER, nearNamedAccount: 'alice.near' }, amountPrl: '0.000000001' }, ports))
      .rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
  });

  it('余额不足在前置校验拦截，绝不打 1Click', async () => {
    const { ports, calls } = makePorts({
      getPearlAddress: async () => ({ ok: true, status: 200, data: { balance_grains: '100000000' } })
    });
    const err = await prepareSweepMinerToNearIntent({ wallet, amountPrl: 1 }, ports).catch((e) => e);
    expect(err.code).toBe('INSUFFICIENT_PRL_BALANCE');
    expect(err.availablePrl).toBe(1);
    expect(err.requiredPrl).toBeCloseTo(1.00000308, 12);
    expect(calls.quote).toHaveLength(0);
  });

  it('余额无法确认时抛 BALANCE_CHECK_FAILED', async () => {
    const { ports } = makePorts({ getPearlAddress: async () => ({ ok: false, status: 500 }) });
    await expect(prepareSweepMinerToNearIntent({ wallet, amountPrl: 1 }, ports))
      .rejects.toMatchObject({ code: 'BALANCE_CHECK_FAILED' });
  });

  it('成功：报价请求字段/手续费缓冲/返回结构完整', async () => {
    const now = Date.UTC(2026, 11, 2, 0, 0, 0);
    const { ports, calls } = makePorts();
    const out = await prepareSweepMinerToNearIntent(
      { wallet, amountPrl: 5, destinationAsset: 'PRL_NEAR', slippageTolerance: 150 },
      ports,
      { now: () => now }
    );
    expect(calls.balance[0]).toEqual({ addr: MINER, base: 'https://api.prlscan.com/v1' });
    expect(calls.quote[0]).toEqual({
      dry: false,
      swapType: 'EXACT_INPUT',
      slippageTolerance: 150,
      originAsset: PRL_ORIGIN_ASSET_ID,
      depositType: 'ORIGIN_CHAIN',
      destinationAsset: PRL_ON_NEAR_ASSET_ID,
      amount: '500000000',
      refundTo: MINER,
      refundType: 'ORIGIN_CHAIN',
      recipient: 'alice.near',
      recipientType: 'DESTINATION_CHAIN',
      deadline: new Date(now + 30 * 60 * 1000).toISOString()
    });
    expect(out).toMatchObject({
      originChain: 'prl',
      destinationChain: 'near',
      destinationAsset: PRL_ON_NEAR_ASSET_ID,
      destinationSymbol: 'PRL',
      sourcePrlAddress: MINER,
      recipientNearAccount: 'alice.near',
      onChainBalancePrl: 10,
      feeBufferPrl: DEFAULT_PRL_FEE_BUFFER,
      amountPrl: 5,
      amountGrains: '500000000',
      dry: false,
      depositAddress: 'prl1pdeposit',
      amountOutFormatted: '4.95',
      amountOutUsd: '2.48',
      timeEstimateSec: 45,
      correlationId: 'cid',
      signature: 'sig'
    });
    expect(out.rawResponse.quote.amountOut).toBe('495000000');
  });

  it('1Click 失败透出 code/status；live 缺充值地址报 MISSING_DEPOSIT_ADDRESS', async () => {
    const failed = makePorts({
      requestOneClickQuote: async () => ({ ok: false, status: 400, parsed: { message: 'bad route' } })
    });
    await expect(prepareSweepMinerToNearIntent({ wallet, amountPrl: 1 }, failed.ports))
      .rejects.toMatchObject({ code: 'ONECLICK_QUOTE_FAILED', status: 400, message: '1Click quote failed: bad route' });

    const noDeposit = makePorts({
      requestOneClickQuote: async () => ({ ok: true, status: 200, parsed: { quote: { amountOut: '1' } } })
    });
    await expect(prepareSweepMinerToNearIntent({ wallet, amountPrl: 1 }, noDeposit.ports))
      .rejects.toMatchObject({ code: 'MISSING_DEPOSIT_ADDRESS' });
    const dry = await prepareSweepMinerToNearIntent({ wallet, amountPrl: 1, dry: true }, noDeposit.ports);
    expect(dry.depositAddress).toBe(null);
    expect(dry.dry).toBe(true);
  });

  it('dry 报价 10s 内命中缓存，超过后重新请求', async () => {
    let now = 1_000_000;
    const { ports, calls } = makePorts();
    const opts = { dry: true, now: () => now };
    await prepareSweepMinerToNearIntent({ wallet, amountPrl: 1, dry: true }, ports, opts);
    await prepareSweepMinerToNearIntent({ wallet, amountPrl: 1, dry: true }, ports, opts);
    expect(calls.quote).toHaveLength(1);
    now += 10_001;
    await prepareSweepMinerToNearIntent({ wallet, amountPrl: 1, dry: true }, ports, opts);
    expect(calls.quote).toHaveLength(2);
  });

  it('并发同一报价只发一次网络请求（in-flight 去重）', async () => {
    const { ports, calls } = makePorts();
    const [a, b] = await Promise.all([
      prepareSweepMinerToNearIntent({ wallet, amountPrl: 2 }, ports),
      prepareSweepMinerToNearIntent({ wallet, amountPrl: 2 }, ports)
    ]);
    expect(calls.quote).toHaveLength(1);
    expect(a.amountGrains).toBe('200000000');
    expect(b.amountOut).toBe(a.amountOut);
  });
});
