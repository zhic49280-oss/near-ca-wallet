import { describe, expect, it } from 'vitest';
import {
  floorToDecimals,
  plainDecimalFromNumber,
  trimPlainDecimalZeros,
  formatMaxDecimalString,
  computeExactMaxSpendable,
  resolveNativeFeeDeductPlan
} from '../../src/domain/amounts/fee-plan.mjs';

function contractsFor(decimals) {
  const pow = 10n ** BigInt(decimals);
  return {
    DEFAULT_GAS_BUFFERS: { near: 0.01, sol: 0.000005 },
    toBaseUnits(value, dec = decimals) {
      const s = String(value);
      const [intPart, fracPart = ''] = s.split('.');
      const scale = 10n ** BigInt(dec);
      return (BigInt(intPart || '0') * scale + BigInt((fracPart + '0'.repeat(dec)).slice(0, dec) || '0')).toString();
    },
    fromBaseUnits(raw, dec = decimals) {
      const scale = 10n ** BigInt(dec);
      const value = BigInt(String(raw));
      const intPart = value / scale;
      const fracPart = (value % scale).toString().padStart(dec, '0').replace(/0+$/, '');
      return fracPart ? `${intPart}.${fracPart}` : `${intPart}`;
    }
  };
}

describe('fee plan', () => {
  it('floors positive values and handles exponent notation', () => {
    expect(floorToDecimals(1.239, 2)).toBe(1.23);
    expect(floorToDecimals(-1, 2)).toBe(0);
    expect(plainDecimalFromNumber(1e-7)).toBe('0.0000001');
    expect(plainDecimalFromNumber(1.5e21)).toBe('1500000000000000000000');
    expect(trimPlainDecimalZeros('1.2300')).toBe('1.23');
    expect(trimPlainDecimalZeros('0.0000')).toBe('0');
  });

  it('formats balances with exact raw units and decimal truncation', () => {
    const contracts = contractsFor(6);
    expect(formatMaxDecimalString(0.123456789, 6, null, contracts)).toBe('0.123456');
    expect(formatMaxDecimalString(0, 6, '123456789', contracts)).toBe('123.456789');
    expect(formatMaxDecimalString(0, 6, '0', contracts)).toBe('0');
  });

  it('computes non-native max without gas reserve', () => {
    const contracts = contractsFor(6);
    const max = computeExactMaxSpendable({ balance: 1.23456789, decimals: 6, isNative: false, contracts });
    expect(max.maxAmountStr).toBe('1.234567');
    expect(max.gasReserve).toBe(0);
  });

  it('computes native max with exact raw fee and never returns a negative balance', () => {
    const contracts = contractsFor(6);
    expect(computeExactMaxSpendable({
      balance: 1,
      rawBaseUnits: '1000000',
      exactFeeBaseUnits: '10000',
      decimals: 6,
      isNative: true,
      gasReserve: 0.01,
      contracts
    }).maxAmountStr).toBe('0.99');

    expect(computeExactMaxSpendable({
      balance: 0.005,
      decimals: 6,
      isNative: true,
      gasReserve: 0.01,
      contracts
    })).toEqual({ maxAmountStr: '0', maxAmountNum: 0, gasReserve: 0.01 });
  });

  it('classifies extra, insufficient balance and insufficient gas modes', () => {
    const contracts = contractsFor(6);
    const base = { chain: 'near', decimals: 6, isNative: true, contracts };

    const ok = resolveNativeFeeDeductPlan({ ...base, amount: 0.5, avail: 1 });
    expect(ok.mode).toBe('extra');
    expect(ok.gasReserve).toBe(0.01);
    expect(ok.maxSpendableStr).toBe('0.99');

    const gas = resolveNativeFeeDeductPlan({ ...base, amount: 1, avail: 1 });
    expect(gas.mode).toBe('insufficient_gas');
    expect(gas.maxSpendableStr).toBe('0.99');

    const balance = resolveNativeFeeDeductPlan({ ...base, amount: 1.1, avail: 1 });
    expect(balance.mode).toBe('insufficient_balance');

    const token = resolveNativeFeeDeductPlan({ ...base, isNative: false, amount: 2, avail: 1 });
    expect(token.mode).toBe('insufficient_balance');
    expect(token.gasReserve).toBe(0);
  });

  it('falls back to wallet native balance only when avail is omitted', () => {
    const plan = resolveNativeFeeDeductPlan({
      wallet: { id: 'w' }, chain: 'near', amount: 0.5, decimals: 6, isNative: true,
      contracts: contractsFor(6), getWalletChainNativeBalance: () => 1
    });
    expect(plan.avail).toBe(1);
    expect(plan.mode).toBe('extra');
  });
});
