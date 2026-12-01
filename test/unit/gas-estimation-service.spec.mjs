import { describe, expect, it, vi } from 'vitest';
import { createGasEstimationService } from '../../src/domain/amounts/gas-estimate-service.mjs';

function fakeEstimator(overrides = {}) {
  return {
    solanaPriorityFees: vi.fn(async () => [{ prioritizationFee: 500000 }, { prioritizationFee: 1000000 }, { prioritizationFee: 1500000 }]),
    solanaAtaMissing: vi.fn(async () => false),
    evmGasPrice: vi.fn(async () => 100000000n),
    evmGas: vi.fn(async () => ({ gasPriceWei: 1000000000n, estimateGas: '0x5208', balanceWei: '0xde0b6b3a7640000' })),
    btcUtxoFee: vi.fn(async () => ({ satPerVbyte: 3, utxos: [{ txid: 'a', vout: 0, value: '500000', confirmations: 120 }] })),
    pearlUtxoFee: vi.fn(async () => ({ feePerKbPrl: 0.002, utxos: [{ txid: 'a', vout: 0, value: '500000', confirmations: 120 }] })),
    nearAccountGas: vi.fn(async () => ({
      storageUsage: '1000',
      balanceYocto: '5000000000000000000000000',
      checks: [{ registered: false, minYocto: 1250000000000000000000n }]
    })),
    ...overrides
  };
}

const FALLBACKS = { near: 0.002, sol: 0.0015, eth: 0.0015, base: 0.0002, btc: 0.00005, prl: 0.003 };
const EVM = { eth: {}, base: {} };

describe('Gas 估值服务：链上读取 + 纯计划 + 回退', () => {
  it('Solana DEX：实时优先级费 + 新 ATA 租金 → 2469280 lamports', async () => {
    const estimator = fakeEstimator({ solanaAtaMissing: vi.fn(async () => true) });
    const service = createGasEstimationService({ estimator, fallbacks: FALLBACKS });
    const res = await service.estimateLiveNativeGas({
      account: { solAddress: 'SoLAddr' },
      chain: 'sol',
      kind: 'dex_swap',
      toToken: { blockchain: 'sol', contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }
    });
    expect(res.isLive).toBe(true);
    expect(res.exactFeeBaseUnits).toBe('2469280');
    expect(res.gasReserve).toBe(0.00246928);
    expect(res.meta).toEqual({
      feeLamports: '2469280',
      execLamports: '430000',
      rentLamports: '2039280',
      medianPriorityFee: 1000000,
      isNewSolAta: true
    });
  });

  it('Solana DEX：优先级费读取失败 → isLive=false + 0.0015 SOL 回退（不写 0）', async () => {
    const estimator = fakeEstimator({ solanaPriorityFees: vi.fn(async () => null) });
    const service = createGasEstimationService({ estimator, fallbacks: FALLBACKS });
    const res = await service.estimateLiveNativeGas({ account: { solAddress: 'SoLAddr' }, chain: 'sol', kind: 'dex_swap' });
    expect(res.isLive).toBe(false);
    expect(res.gasReserve).toBe(0.0015);
    expect(res.exactFeeBaseUnits).toBe('1500000');
    expect(res.meta.medianPriorityFee).toBeNull();
  });

  it('Solana 原生转账：固定 5000 lamports / 0.000005 SOL', async () => {
    const service = createGasEstimationService({ estimator: fakeEstimator(), fallbacks: FALLBACKS });
    const res = await service.estimateLiveNativeGas({ chain: 'sol', kind: 'transfer' });
    expect(res).toMatchObject({ isLive: true, gasReserve: 0.000005, exactFeeBaseUnits: '5000' });
    expect(res.meta.feeLamports).toBe('5000');
  });

  it('EVM：gasPrice 读取失败 → 回退 buffer、exact 与 liveBalance 为 null（UI 显示 --）', async () => {
    const estimator = fakeEstimator({ evmGas: vi.fn(async () => null) });
    const service = createGasEstimationService({ estimator, fallbacks: FALLBACKS, evmChains: EVM });
    const res = await service.estimateLiveNativeGas({
      account: { evmAddress: `0x${'1'.repeat(40)}` },
      chain: 'eth',
      kind: 'transfer'
    });
    expect(res.isLive).toBe(false);
    expect(res.gasReserve).toBe(0.0015);
    expect(res.gasReserve).not.toBe(0);
    expect(res.exactFeeBaseUnits).toBeNull();
    expect(res.liveBalanceBaseUnits).toBeNull();
    expect(res.meta).toEqual({});
  });

  it('EVM 转账：1 gwei + 21000 gas → 0.000024150000021 ETH 且带回链上余额', async () => {
    const service = createGasEstimationService({ estimator: fakeEstimator(), fallbacks: FALLBACKS, evmChains: EVM });
    const res = await service.estimateLiveNativeGas({
      account: { evmAddress: `0x${'1'.repeat(40)}` },
      chain: 'eth',
      kind: 'transfer'
    });
    expect(res.isLive).toBe(true);
    expect(res.exactFeeBaseUnits).toBe('24150000021000');
    expect(res.gasReserve).toBe(0.000024150000021);
    expect(res.liveBalanceBaseUnits).toBe('1000000000000000000');
    expect(res.meta.gasLimit).toBe('21000');
  });

  it('BTC：3 sat/vB → 339 sats，liveBalance 取可花费 UTXO 合计', async () => {
    const service = createGasEstimationService({ estimator: fakeEstimator(), fallbacks: FALLBACKS });
    const res = await service.estimateLiveNativeGas({ account: { btcAddress: 'bc1p' }, chain: 'btc', kind: 'transfer' });
    expect(res.isLive).toBe(true);
    expect(res.exactFeeBaseUnits).toBe('339');
    expect(res.liveBalanceBaseUnits).toBe('500000');
    expect(res.meta.feeRateSatVb).toBe(3);
  });

  it('Pearl：0.002 PRL/kB → 22600 grains', async () => {
    const service = createGasEstimationService({ estimator: fakeEstimator(), fallbacks: FALLBACKS });
    const res = await service.estimateLiveNativeGas({ account: { prlAddress: 'prl1x' }, chain: 'prl', kind: 'transfer' });
    expect(res.isLive).toBe(true);
    expect(res.exactFeeBaseUnits).toBe('22600');
    expect(res.gasReserve).toBe(0.000226);
    expect(res.meta.feePerKbPrl).toBe(0.002);
  });

  it('NEAR：storage_usage + 缺失押金 + 执行 Gas 汇总（0.01145 NEAR）', async () => {
    const service = createGasEstimationService({ estimator: fakeEstimator(), fallbacks: FALLBACKS });
    const res = await service.estimateLiveNativeGas({ account: { nearAccountId: 'alice.near' }, chain: 'near', kind: 'transfer' });
    expect(res.isLive).toBe(true);
    expect(res.gasReserve).toBe(0.01145);
    expect(res.exactFeeBaseUnits).toBe('11450000000000000000000');
    expect(res.liveBalanceBaseUnits).toBe('5000000000000000000000000');
    expect(res.meta.storageUsage).toBe('1000');
    expect(res.meta.storageLockNear).toBe(0.01);
    expect(res.meta.missingStorageDepositNear).toBe(0.00125);
  });

  it('NEAR：账户读取失败 → 回退路由 buffer（Hub 0.02）且 isLive=false', async () => {
    const estimator = fakeEstimator({ nearAccountGas: vi.fn(async () => null) });
    const service = createGasEstimationService({ estimator, fallbacks: FALLBACKS });
    const res = await service.estimateLiveNativeGas({
      account: { nearAccountId: 'alice.near' },
      chain: 'near',
      kind: 'transfer',
      fromToken: { symbol: 'PRL', blockchain: 'prl' },
      toToken: { symbol: 'NEAR', blockchain: 'near' },
      quoteData: {}
    });
    expect(res.isLive).toBe(false);
    expect(res.exactFeeBaseUnits).toBeNull();
    expect(res.meta.needsNearHub).toBe(true);
    expect(res.gasReserve).toBe(0.02);
  });
});

describe('Gas 估值服务：目标链缓存 TTL 与暴涨保护', () => {
  function destService(gasPrices, clockRef) {
    let calls = 0;
    const estimator = fakeEstimator({
      evmGasPrice: vi.fn(async () => {
        const value = gasPrices[Math.min(calls, gasPrices.length - 1)];
        calls += 1;
        return value;
      }),
      solanaPriorityFees: vi.fn(async () => [{ prioritizationFee: 1000000 }])
    });
    const service = createGasEstimationService({
      estimator,
      fallbacks: FALLBACKS,
      evmChains: EVM,
      now: () => clockRef.value,
      cacheTtlMs: 15000
    });
    return { service, calls: () => calls };
  }

  it('目标链 DEX：15s 内命中缓存只读一次，14999→15000ms 边界后重读', async () => {
    const clockRef = { value: 1000 };
    const { service, calls } = destService([100000000n, 100000000n], clockRef);
    const first = await service.estimateDestDexGas({ chainKey: 'base' });
    expect(first.isLive).toBe(true);
    clockRef.value = 15999;
    const cached = await service.estimateDestDexGas({ chainKey: 'base' });
    expect(cached).toBe(first);
    expect(calls()).toBe(1);
    clockRef.value = 16000;
    await service.estimateDestDexGas({ chainKey: 'base' });
    expect(calls()).toBe(2);
  });

  it('暴涨（≥3× 参考值）标记 spikeSuspected 且不写缓存，下一轮重新读链', async () => {
    const clockRef = { value: 1000 };
    const { service, calls } = destService([100000000n, 400000000n, 400000000n], clockRef);
    const baseline = await service.estimateDestDexGas({ chainKey: 'base' });
    expect(baseline.meta.spikeSuspected).toBeUndefined();
    clockRef.value = 1000 + 20000; // 缓存已过期
    const spiked = await service.estimateDestDexGas({ chainKey: 'base' });
    expect(spiked.meta.spikeSuspected).toBe(true);
    expect(spiked.isLive).toBe(true);
    expect(spiked.exactFeeBaseUnits).toBe((((400000000n * 280000n * 115n) / 100n) + 5000000000000n + 1n).toString());
    clockRef.value += 1; // 仍在 TTL 内，但暴涨结果未入缓存
    await service.estimateDestDexGas({ chainKey: 'base' });
    expect(calls()).toBe(3);
  });

  it('目标链 DEX RPC 失败 → isLive=false + 目标链默认 buffer（0.0003 而非 0）', async () => {
    const estimator = fakeEstimator({ evmGasPrice: vi.fn(async () => null) });
    const service = createGasEstimationService({ estimator, fallbacks: FALLBACKS, evmChains: EVM });
    const res = await service.estimateDestDexGas({ chainKey: 'base' });
    expect(res.isLive).toBe(false);
    expect(res.gasReserve).toBe(0.0003);
    expect(res.exactFeeBaseUnits).toBeNull();
  });
});
