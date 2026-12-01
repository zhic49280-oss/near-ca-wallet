// Domain · Send 余额/Gas 预留判定 + 签名前实时 Gas 校准（真实调用 + 已知答案 + 零网络断言）。
import { describe, expect, it, vi } from 'vitest';
import {
  SEND_PREFLIGHT_ERRORS,
  SOL_RENT_EXEMPT_MIN,
  evaluateSendPreflight,
  evaluateSendAmountHint,
  buildSendGasFixHint,
  resolveSendGasSymbol
} from '../../src/domain/send/preflight.mjs';
import {
  SEND_GAS_SPIKE,
  reconcileSendLiveGasBeforeSign,
  resolveEffectiveSendBalance,
  SEND_LIVE_GAS_TTL_MS
} from '../../src/domain/send/gas-reconcile.mjs';
import { resolveNativeFeeDeductPlan, computeExactMaxSpendable } from '../../src/domain/amounts/fee-plan.mjs';

// 纯整数精度换算：与链层 toBaseUnits/fromBaseUnits 语义一致，用于精确最大可花金额。
const contractsStub = {
  toBaseUnits(str, dec) {
    const [whole, fracRaw = ''] = String(str).split('.');
    const frac = (fracRaw + '0'.repeat(dec)).slice(0, dec);
    return (BigInt(whole || '0') * 10n ** BigInt(dec) + BigInt(frac || '0')).toString();
  },
  fromBaseUnits(raw, dec) {
    const s = String(raw).padStart(dec + 1, '0');
    const whole = s.slice(0, s.length - dec) || '0';
    const frac = s.slice(s.length - dec).replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole;
  }
};

const NEAR = { blockchain: 'near', symbol: 'NEAR', kind: 'native', decimals: 24 };
const USDC_BASE = { blockchain: 'base', symbol: 'USDC', contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };
const SOL = { blockchain: 'sol', symbol: 'SOL', kind: 'native', decimals: 9 };

describe('evaluateSendPreflight · 原生币', () => {
  it('accepts amount + gas inside balance and rejects overflow with stable codes', () => {
    const ok = evaluateSendPreflight({ asset: NEAR, amount: 0.5, balance: 1, isNative: true, gasBuffer: 0.05 });
    expect(ok).toMatchObject({ ok: true, code: '', available: 1, required: 0.55 });

    const gasShort = evaluateSendPreflight({ asset: NEAR, amount: 1, balance: 1, isNative: true, gasBuffer: 0.05 });
    expect(gasShort.ok).toBe(false);
    expect(gasShort.code).toBe(SEND_PREFLIGHT_ERRORS.GAS_INSUFFICIENT);
    expect(gasShort.params.gasReserve).toBe(0.05);

    const balanceShort = evaluateSendPreflight({ asset: NEAR, amount: 1.1, balance: 1, isNative: true, gasBuffer: 0.05 });
    expect(balanceShort.code).toBe(SEND_PREFLIGHT_ERRORS.BALANCE_INSUFFICIENT);

    const zero = evaluateSendPreflight({ asset: NEAR, amount: 0, balance: 1, isNative: true, gasBuffer: 0.05 });
    expect(zero.code).toBe(SEND_PREFLIGHT_ERRORS.AMOUNT_INVALID);
    const nan = evaluateSendPreflight({ asset: NEAR, amount: Number.NaN, balance: 1, isNative: true });
    expect(nan.code).toBe(SEND_PREFLIGHT_ERRORS.AMOUNT_INVALID);
  });

  it('defers the stale-gas check to the sign-time reconcile when requested', () => {
    const defer = evaluateSendPreflight({
      asset: NEAR, amount: 1, balance: 1, isNative: true, gasBuffer: 0.05, deferStaleGasCheck: true
    });
    expect(defer.ok).toBe(true);
    expect(defer.gasReserve).toBe(0.05);

    const over = evaluateSendPreflight({
      asset: NEAR, amount: 1.0000001, balance: 1, isNative: true, gasBuffer: 0.05, deferStaleGasCheck: true
    });
    expect(over.code).toBe(SEND_PREFLIGHT_ERRORS.BALANCE_INSUFFICIENT);
  });
});

describe('evaluateSendPreflight · 代币需要主链 Gas', () => {
  it('requires the native gas reserve before sending an ERC-20', () => {
    const noGas = evaluateSendPreflight({
      asset: USDC_BASE, amount: 10, balance: 50, isNative: false, nativeGasReserve: 0.002, nativeBalance: 0.0005
    });
    expect(noGas.ok).toBe(false);
    expect(noGas.code).toBe(SEND_PREFLIGHT_ERRORS.NATIVE_GAS_INSUFFICIENT);
    expect(noGas.params.gasSymbol).toBe('ETH');

    const enoughGas = evaluateSendPreflight({
      asset: USDC_BASE, amount: 10, balance: 50, isNative: false, nativeGasReserve: 0.002, nativeBalance: 0.01
    });
    expect(enoughGas.ok).toBe(true);

    const tokenShort = evaluateSendPreflight({ asset: USDC_BASE, amount: 60, balance: 50, isNative: false });
    expect(tokenShort.code).toBe(SEND_PREFLIGHT_ERRORS.BALANCE_INSUFFICIENT);
  });
});

describe('evaluateSendPreflight · Solana 租金预留', () => {
  it('rejects a send that would leave SOL below the rent-exempt minimum', () => {
    expect(SOL_RENT_EXEMPT_MIN).toBe(0.00089088);
    const rentBlocked = evaluateSendPreflight({
      asset: SOL, amount: 0.9995, balance: 1, isNative: true, gasBuffer: 0.000005
    });
    expect(rentBlocked.ok).toBe(false);
    expect(rentBlocked.code).toBe(SEND_PREFLIGHT_ERRORS.SOL_RENT_EXEMPT);
    expect(rentBlocked.params.remaining).toBeCloseTo(0.000495, 9);

    const fine = evaluateSendPreflight({ asset: SOL, amount: 0.99, balance: 1, isNative: true, gasBuffer: 0.000005 });
    expect(fine.ok).toBe(true);
  });
});

describe('evaluateSendAmountHint · 精确最大可花金额', () => {
  it('returns 0.95 spendable for 1.0 NEAR with 0.05 gas reserve (known answer)', () => {
    const hint = evaluateSendAmountHint({
      asset: NEAR,
      amount: 1,
      balance: 1,
      gasBuffer: 0.05,
      decimals: 24,
      exactFeeBaseUnits: contractsStub.toBaseUnits('0.05', 24),
      contracts: contractsStub
    });
    expect(hint.feePlan.mode).toBe('insufficient_gas');
    expect(hint.feePlan.maxSpendableStr).toBe('0.95');
    expect(hint.showFix).toBe(true);
    expect(hint.gasSymbol).toBe('NEAR');
    expect(hint.gasReserve).toBe(0.05);
  });

  it('matches computeExactMaxSpendable and stays silent when the amount is affordable', () => {
    const exact = computeExactMaxSpendable({
      balance: 1, decimals: 24, isNative: true, gasReserve: 0.05,
      exactFeeBaseUnits: contractsStub.toBaseUnits('0.05', 24), contracts: contractsStub
    });
    expect(exact.maxAmountStr).toBe('0.95');

    const hint = evaluateSendAmountHint({ asset: NEAR, amount: 0.5, balance: 1, gasBuffer: 0.05, decimals: 24, contracts: contractsStub });
    expect(hint.feePlan.mode).toBe('extra');
    expect(hint.showFix).toBe(false);

    const plan = resolveNativeFeeDeductPlan({
      chain: 'near', amount: 0.5, avail: 1, isNative: true, gasBuffer: 0.05, decimals: 24, contracts: contractsStub
    });
    expect(plan.mode).toBe('extra');
  });

  it('does not offer a fix when nothing is spendable', () => {
    const hint = evaluateSendAmountHint({ asset: NEAR, amount: 1, balance: 1, gasBuffer: 1, decimals: 24, contracts: contractsStub });
    expect(hint.showFix).toBe(false);
    expect(buildSendGasFixHint({ feePlan: { mode: 'insufficient_gas', maxSpendable: 0, maxSpendableStr: '0', gasReserve: 1 }, chain: 'near' }).showFix).toBe(false);
  });

  it('maps gas symbols per chain', () => {
    expect(resolveSendGasSymbol('near')).toBe('NEAR');
    expect(resolveSendGasSymbol('bsc')).toBe('BNB');
    expect(resolveSendGasSymbol('arc')).toBe('USDC');
    expect(resolveSendGasSymbol('base')).toBe('ETH');
    expect(resolveSendGasSymbol('')).toBe('ETH');
  });
});

describe('reconcileSendLiveGasBeforeSign', () => {
  const feePlanPort = ({ amount, avail, gasBuffer, exactFeeBaseUnits }) => resolveNativeFeeDeductPlan({
    chain: 'near', amount, avail, isNative: true, gasBuffer, decimals: 24, contracts: contractsStub, exactFeeBaseUnits
  });

  const plan = (gasReserve, liveBalanceBaseUnits = contractsStub.toBaseUnits('1', 24)) => ({
    isNative: true,
    gasBuffer: gasReserve,
    exactFeeBaseUnits: contractsStub.toBaseUnits(String(gasReserve), 24),
    liveGas: {
      gasReserve,
      exactFeeBaseUnits: contractsStub.toBaseUnits(String(gasReserve), 24),
      liveBalanceBaseUnits,
      meta: { kind: 'transfer' },
      feeDisplay: '0.0028 NEAR'
    }
  });

  it('reuses a fresh live-gas cache without any network call', async () => {
    const prefetch = vi.fn();
    const now = () => 10_000;
    const result = await reconcileSendLiveGasBeforeSign({
      asset: NEAR,
      amountStr: '0.9',
      avail: 1,
      gasPlan: plan(0.0028),
      isMaxSweep: true,
      now,
      ports: {
        walletKey: 'w',
        readLiveGasCache: () => ({ key: 'w:near:transfer', ts: now(), data: { gasReserve: 0.0028 } }),
        prefetchLiveGas: prefetch,
        resolveGasPlan: () => plan(0.0028),
        fromBaseUnits: contractsStub.fromBaseUnits,
        resolveFeePlan: feePlanPort
      }
    });
    expect(prefetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.trimmed).toBe(false);
    expect(result.gasBuffer).toBe(0.0028);
  });

  it('auto-trims a slight gas hike in Max mode (1.0 − 0.0028 = 0.9972)', async () => {
    const prefetch = vi.fn(async () => plan(0.0028));
    const now = () => 20_000;
    const result = await reconcileSendLiveGasBeforeSign({
      asset: NEAR,
      amountStr: '0.998',
      avail: 1,
      gasPlan: plan(0.002),
      isMaxSweep: true,
      now,
      liveDecimals: 24,
      ports: {
        walletKey: 'w',
        readLiveGasCache: () => ({ key: 'w:near:transfer', ts: now() - SEND_LIVE_GAS_TTL_MS - 1_000, data: { gasReserve: 0.002 } }),
        prefetchLiveGas: prefetch,
        resolveGasPlan: () => plan(0.0028),
        fromBaseUnits: contractsStub.fromBaseUnits,
        resolveFeePlan: feePlanPort
      }
    });
    expect(prefetch).toHaveBeenCalledWith(true);
    expect(result.ok).toBe(true);
    expect(result.trimmed).toBe(true);
    expect(result.applyAmountStr).toBe('0.9972');
    expect(result.amt).toBe(0.9972);
    expect(result.toast.params.amountStr).toBe('0.9972');
  });

  it('never auto-trims a manual (non-Max) amount and reports gas shortage', async () => {
    const result = await reconcileSendLiveGasBeforeSign({
      asset: NEAR,
      amountStr: '0.998',
      avail: 1,
      gasPlan: plan(0.002),
      isMaxSweep: false,
      now: () => 30_000,
      liveDecimals: 24,
      ports: {
        walletKey: 'w',
        readLiveGasCache: () => ({ key: 'w:near:transfer', ts: 30_000, data: { gasReserve: 0.0028 } }),
        prefetchLiveGas: vi.fn(),
        resolveGasPlan: () => plan(0.0028),
        fromBaseUnits: contractsStub.fromBaseUnits,
        resolveFeePlan: feePlanPort
      }
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe(SEND_PREFLIGHT_ERRORS.GAS_INSUFFICIENT);
    expect(result.trimmed).toBe(false);
  });

  it('blocks a gas spike beyond the safe auto-trim window', async () => {
    const result = await reconcileSendLiveGasBeforeSign({
      asset: NEAR,
      amountStr: '0.998',
      avail: 1,
      gasPlan: plan(0.002),
      isMaxSweep: true,
      now: () => 40_000,
      liveDecimals: 24,
      ports: {
        walletKey: 'w',
        readLiveGasCache: () => ({ key: 'w:near:transfer', ts: 40_000, data: { gasReserve: 0.08 } }),
        prefetchLiveGas: vi.fn(),
        resolveGasPlan: () => plan(0.08),
        fromBaseUnits: contractsStub.fromBaseUnits,
        resolveFeePlan: feePlanPort
      }
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe(SEND_GAS_SPIKE);
    expect(result.params.gasReserve).toBe(0.08);
  });

  it('reports insufficient balance before any trim logic', async () => {
    const result = await reconcileSendLiveGasBeforeSign({
      asset: NEAR,
      amountStr: '1.5',
      avail: 1,
      gasPlan: plan(0.002),
      isMaxSweep: true,
      now: () => 50_000,
      liveDecimals: 24,
      ports: {
        walletKey: 'w',
        readLiveGasCache: () => null,
        prefetchLiveGas: vi.fn(),
        resolveGasPlan: () => plan(0.002),
        fromBaseUnits: contractsStub.fromBaseUnits,
        resolveFeePlan: feePlanPort
      }
    });
    expect(result.code).toBe(SEND_PREFLIGHT_ERRORS.BALANCE_INSUFFICIENT);
  });

  it('is a no-op for non-native assets', async () => {
    const result = await reconcileSendLiveGasBeforeSign({
      asset: USDC_BASE, amountStr: '10', avail: 50, gasPlan: { isNative: false }, ports: {}
    });
    expect(result).toMatchObject({ ok: true, trimmed: false, effectiveAvail: 50 });
  });

  it('uses the live on-chain balance when it is a valid positive number', () => {
    const live = resolveEffectiveSendBalance({
      gasPlan: plan(0.002, contractsStub.toBaseUnits('2.5', 24)),
      avail: 1,
      fromBaseUnits: contractsStub.fromBaseUnits,
      decimals: 24
    });
    expect(live.effectiveAvail).toBe(2.5);
    const invalid = resolveEffectiveSendBalance({
      gasPlan: plan(0.002, '0'),
      avail: 1,
      fromBaseUnits: contractsStub.fromBaseUnits,
      decimals: 24
    });
    expect(invalid).toEqual({ effectiveAvail: 1, rawUnits: null });
  });
});

describe('零网络红线', () => {
  it('all preflight judgements run without a single fetch', () => {
    const fetchSpy = vi.fn();
    const orig = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      evaluateSendPreflight({ asset: NEAR, amount: 2, balance: 1, isNative: true, gasBuffer: 0.05 });
      evaluateSendPreflight({ asset: USDC_BASE, amount: 10, balance: 50, isNative: false, nativeGasReserve: 0.002, nativeBalance: 0 });
      evaluateSendPreflight({ asset: SOL, amount: 0.9995, balance: 1, isNative: true, gasBuffer: 0.000005 });
      evaluateSendAmountHint({ asset: NEAR, amount: 1, balance: 1, gasBuffer: 0.05, decimals: 24, contracts: contractsStub });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = orig;
    }
  });
});
