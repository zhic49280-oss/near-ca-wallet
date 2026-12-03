// 限价单链适配层（src/chains/{near,solana,evm}/limit-orders.mjs）真实行为契约。
// 目标：旧经典脚本 src/limit-orders.js 删除后，链上构造/签名前的前置校验、DCL 点价刻度、
// CoW EIP-712 常量与跨链最低挂单额必须有已知答案对照（不是读源码文本）。
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import * as dclMath from '../../src/domain/limit/dcl.ts';
import { createLimitError, formatLimitError } from '../../src/domain/limit/errors.ts';
import { createNearLimitOrders } from '../../src/chains/near/limit-orders.mjs';
import { createSolanaLimitOrders } from '../../src/chains/solana/limit-orders.ts';
import { createEvmLimitOrders } from '../../src/chains/evm/limit-orders.ts';
import { createSolanaLimitOrders } from '../../src/chains/solana/limit-orders.ts';
import { createEvmLimitOrders } from '../../src/chains/evm/limit-orders.ts';

const require = createRequire(import.meta.url);
const translateZh = (zh) => zh;
const translateEn = (_zh, en) => en;
const errorsZh = {
  create: (code, params) => createLimitError(code, params, { translate: translateZh }),
  text: (code, params) => formatLimitError(code, params, translateZh)
};

function nearAdapter(contractsOverrides = {}) {
  const contracts = {
    NEAR_DCL_POOLS: {},
    toBaseUnits: (value, decimals) => dclMath.normalizeNearTokenId ? String(value) : String(value),
    fromBaseUnits: (base, decimals) => (Number(base) / 10 ** Number(decimals)).toString(),
    resolveWalletChainBalance: () => 0,
    viewNearContractCall: async () => null,
    ...contractsOverrides
  };
  return createNearLimitOrders({
    getContracts: () => contracts,
    translate: translateZh,
    errors: errorsZh,
    math: dclMath
  });
}

describe('NEAR DCL 点价（已知答案）', () => {
  const api = nearAdapter();
  const poolOrhea = 'otoken.rhealab.near|token.rhealab.near|10000';

  it('point -> rate matches the 1.0001^point curve for the RHEA/oRHEA pool', () => {
    expect(api.dclPointToPrice({
      point: -5800, sellToken: 'token.rhealab.near', poolId: poolOrhea, sellDecimals: 18, buyDecimals: 18
    })).toBeCloseTo(1.78599, 4);
    expect(api.dclPointToPrice({
      point: -6000, sellToken: 'token.rhealab.near', poolId: poolOrhea, sellDecimals: 18, buyDecimals: 18
    })).toBeCloseTo(1.82206, 4);
    // 相邻两档的比值恒为 1.0001^pointDelta（pointDelta=200）。
    expect(1.82206 / 1.78599).toBeCloseTo(1.0001 ** 200, 3);
  });

  it('fee tier -> tick width table is stable (1/8/40/200, unknown 40)', () => {
    expect(api.feeToPointDelta(100)).toBe(1);
    expect(api.feeToPointDelta(400)).toBe(8);
    expect(api.feeToPointDelta(2000)).toBe(40);
    expect(api.feeToPointDelta(10000)).toBe(200);
    expect(api.feeToPointDelta(777)).toBe(40);
  });

  it('price -> point round-trips for mixed decimals (wNEAR 24 / USDC 6)', () => {
    const pool = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near|2000';
    const point = api.priceToDclPoint({
      rateOutPerIn: 3, sellToken: 'wrap.near', buyToken: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
      poolId: pool, sellDecimals: 24, buyDecimals: 6
    });
    expect(Number.isInteger(point)).toBe(true);
    expect(api.dclPointToPrice({ point, sellToken: 'wrap.near', poolId: pool, sellDecimals: 24, buyDecimals: 6 }))
      .toBeCloseTo(3, 1);
  });

  it('two-tick split lands on the neighbouring ticks on the correct side', () => {
    expect(api.resolveSplitTwoTickPoints({
      rateOutPerIn: 1.8, sellToken: 'token.rhealab.near', buyToken: 'otoken.rhealab.near',
      poolId: poolOrhea, sellDecimals: 18, buyDecimals: 18
    })).toEqual([-5800, -6000]);
  });

  it('rejects a token that is not in the selected pool with the ZHS text', () => {
    expect(() => api.priceToDclPoint({
      rateOutPerIn: 1.8, sellToken: 'wrap.near', buyToken: 'otoken.rhealab.near',
      poolId: poolOrhea, sellDecimals: 18, buyDecimals: 18
    })).toThrow('代币与所选 DCL 池不匹配');
  });
});

describe('NEAR DCL 下单前置校验（本地拦截，零网络）', () => {
  it('rejects an over-sized sell amount before touching signing keys or RPC', async () => {
    const viewNearContractCall = vi.fn(async () => null);
    const ensureWalletSigningKeysAsync = vi.fn(async (w) => w);
    const api = nearAdapter({ viewNearContractCall, ensureWalletSigningKeysAsync });
    await expect(api.placeNearDclLimitOrder({
      wallet: {
        nearNamedAccount: 'alice.near',
        nativeBalances: { near: 5 },
        nearNep141Balances: { 'token.rhealab.near': { formatted: 1 } }
      },
      poolId: 'otoken.rhealab.near|token.rhealab.near|10000',
      sellToken: 'token.rhealab.near',
      buyToken: 'otoken.rhealab.near',
      amountRaw: (2n * 10n ** 18n).toString(),
      point: -5800,
      sellDecimals: 18,
      buyDecimals: 18,
      sellSymbol: 'RHEA',
      tokenBalance: 1
    })).rejects.toThrow('RHEA 余额不足 (当前可用: 1.000000)');
    expect(ensureWalletSigningKeysAsync).not.toHaveBeenCalled();
    expect(viewNearContractCall).not.toHaveBeenCalled();
  });

  it('rejects a pair without a configured DCL pool', async () => {
    const api = nearAdapter();
    await expect(api.placeNearDclLimitOrder({
      wallet: { nearNamedAccount: 'alice.near', nativeBalances: { near: 5 } },
      sellToken: 'wrap.near',
      buyToken: 'xtoken.rhealab.near',
      amountRaw: '1',
      point: 0
    })).rejects.toThrow('该币对暂未开通限价池');
  });
});

describe('Solana Jupiter Trigger 前置校验', () => {
  function solAdapter() {
    return createSolanaLimitOrders({
      getContracts: () => ({
        ensureWalletSigningKeysAsync: async (w) => w,
        resolveWalletChainBalance: () => 10
      }),
      translate: translateZh,
      errors: errorsZh,
      requestJson: vi.fn(),
      getCryptoEngine: () => null
    });
  }

  it('enforces the $5 minimum before any HTTP request', async () => {
    const api = solAdapter();
    await expect(api.placeSolanaLimitOrder({
      wallet: { solAddress: '11111111111111111111111111111111' },
      inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      outputMint: api.SOL_NATIVE_MINT,
      makingAmount: '1000000',
      takingAmount: '2000000',
      inputUsdValue: 4.99
    })).rejects.toThrow('低于 Solana 限价单最低限额 ($5)');
  });

  it('rejects identical mints and zero amounts', async () => {
    const api = solAdapter();
    await expect(api.placeSolanaLimitOrder({
      wallet: {}, inputMint: 'A'.repeat(32), outputMint: 'A'.repeat(32), makingAmount: '1', takingAmount: '1'
    })).rejects.toThrow('请选择不同的 Solana 代币');
    await expect(api.placeSolanaLimitOrder({
      wallet: {}, inputMint: 'A'.repeat(32), outputMint: 'B'.repeat(32), makingAmount: '0', takingAmount: '1'
    })).rejects.toThrow('限价单数量必须大于 0');
  });

  it('marks the order list unavailable when both upstream calls fail', async () => {
    const api = createSolanaLimitOrders({
      getContracts: () => ({}),
      translate: translateZh,
      errors: errorsZh,
      requestJson: async () => { throw new Error('down'); },
      getCryptoEngine: () => null
    });
    const res = await api.fetchSolanaLimitOrders('11111111111111111111111111111111');
    expect(res.unavailable).toBe(true);
    expect(res.active).toEqual([]);
  });
});

describe('EVM CoW 常量与已知答案', () => {
  const api = createEvmLimitOrders({
    getContracts: () => ({}),
    getEthers: () => require('../../ethers.umd.min.js'),
    getState: () => null,
    translate: translateZh,
    errors: errorsZh,
    requestJson: vi.fn()
  });

  it('exposes the exact EIP-712 order schema and GPv2 domain', () => {
    expect(api.COW_ORDER_EIP712_TYPES.Order.map((f) => `${f.name}:${f.type}`)).toEqual([
      'sellToken:address', 'buyToken:address', 'receiver:address', 'sellAmount:uint256',
      'buyAmount:uint256', 'validTo:uint32', 'appData:bytes32', 'feeAmount:uint256',
      'kind:string', 'partiallyFillable:bool', 'sellTokenBalance:string', 'buyTokenBalance:string'
    ]);
    expect(api.buildCowDomain(8453)).toEqual({
      name: 'Gnosis Protocol', version: 'v2', chainId: 8453,
      verifyingContract: '0x9008D19f58AAbD9eD0D60971565AA8510560ab41'
    });
  });

  it('keeps the per-chain minimum order sizes that the UI gates on', () => {
    expect(api.COW_CHAINS.eth.minUsd).toBe(10);
    expect(api.COW_CHAINS.base.minUsd).toBe(2);
    expect(api.COW_CHAINS.bsc.minUsd).toBe(2);
    expect(api.isEvmChainLimitSupported('polygon')).toBe(false);
    expect(api.isEvmChainLimitSupported('POL')).toBe(true);
    expect(api.isEvmNativeSentinel('0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE')).toBe(true);
  });

  it('appData hash for the empty metadata document is a fixed vector', () => {
    const ethers = require('../../ethers.umd.min.js');
    const doc = JSON.stringify({ version: '1.1.0', metadata: {} });
    expect(ethers.keccak256(ethers.toUtf8Bytes(doc)))
      .toBe('0x33d8bdb854556de69f089b345fb7cdc28c2472ce6ffee7c799306a711d3684e6');
  });
});

describe('Domain 限价单错误映射（中英双份文案）', () => {
  it('renders the same zh/en message pairs the legacy layer threw', () => {
    expect(formatLimitError('SELL_BALANCE_INSUFFICIENT', { symbol: 'RHEA', available: '1.000000' }, translateZh))
      .toBe('RHEA 余额不足 (当前可用: 1.000000)');
    expect(formatLimitError('SELL_BALANCE_INSUFFICIENT', { symbol: 'RHEA', available: '1.000000' }, translateEn))
      .toBe('Insufficient RHEA balance (available: 1.000000)');
    expect(formatLimitError('COW_BELOW_MIN_USD', { name: 'Base', minUsd: 2 }, translateZh))
      .toBe('低于 Base 最低挂单额 ($2)');
    expect(formatLimitError('NEAR_BALANCE_INSUFFICIENT', {
      required: '0.55', usageZh: '存储押金与 Gas', usageEn: 'storage deposit + gas', available: '0.1000'
    }, translateZh)).toBe('NEAR 余额不足 (需 0.55 NEAR 作存储押金与 Gas，当前: 0.1000)');
  });

  it('carries a stable error code so callers can branch without parsing text', () => {
    const err = createLimitError('COW_SERVICE_BUSY', { chainLabel: 'BSC' }, { translate: translateZh });
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('COW_SERVICE_BUSY');
    expect(err.message).toBe('BSC 限价单服务当前繁忙或暂不可用，请稍后重试');
  });
});

describe('构建产物表面（src/limit-orders.js 删除后的唯一出口）', () => {
  it('publishes the aggregated API on the bundle node surface without legacy globals', () => {
    const surface = require('../../src/app-bundle.js');
    expect(globalThis['Near' + 'CALimitOrders']).toBeUndefined();
    const published = surface.limitOrders;
    expect(published && typeof published).toBe('object');
    for (const key of [
      'placeNearDclLimitOrder', 'placeSolanaLimitOrder', 'placeEvmCowLimitOrder',
      'claimNearDclOrder', 'cancelNearDclOrder', 'cancelSolanaLimitOrder', 'cancelEvmCowOrder',
      'fetchNearDclOrders', 'fetchSolanaLimitOrders', 'fetchEvmCowOrders',
      'priceToDclPoint', 'dclPointToPrice', 'resolveNearLimitPoolId', 'isSolanaTokenEligibleForLimit'
    ]) {
      expect(typeof published[key]).toBe('function');
    }
  });
});
