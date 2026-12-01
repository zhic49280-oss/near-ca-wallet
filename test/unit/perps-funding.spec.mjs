import { describe, expect, it } from 'vitest';
import {
  HL_FUNDING_INTERVAL_MS,
  resolveNextFundingSettlement,
  formatFundingCountdown,
  formatFundingRate,
  describeFundingPayer
} from '../../src/domain/perps/funding.mjs';
import {
  evaluatePerpOneClickDeposit,
  evaluatePerpArbDeposit,
  evaluatePerpWithdraw,
  computePerpDepositFeeWarning
} from '../../src/domain/perps/transfer.mjs';

describe('perps funding schedule', () => {
  it('settles on the next epoch-aligned boundary for hourly funding', () => {
    const now = Date.UTC(2026, 11, 1, 0, 30, 0);
    const res = resolveNextFundingSettlement({ now });
    expect(HL_FUNDING_INTERVAL_MS).toBe(3_600_000);
    expect(res.nextAt).toBe(Date.UTC(2026, 11, 1, 1, 0, 0));
    expect(res.remainingSec).toBe(1800);
    expect(res.label).toBe('30:00');
  });

  it('uses the same rule for an 8h settlement cadence (known answer)', () => {
    const now = Date.UTC(2026, 11, 1, 0, 30, 0);
    const res = resolveNextFundingSettlement({ now, intervalMs: 8 * 3_600_000 });
    expect(res.nextAt).toBe(Date.UTC(2026, 11, 1, 8, 0, 0));
    expect(res.remainingMs).toBe(7.5 * 3_600_000);
    expect(res.remainingSec).toBe(27_000);
    expect(res.label).toBe('7:30:00');
    // 结算瞬间（整点）跳到下一个周期，绝不返回 0 秒“即将结算”
    const atBoundary = resolveNextFundingSettlement({ now: Date.UTC(2026, 11, 1, 8, 0, 0), intervalMs: 8 * 3_600_000 });
    expect(atBoundary.nextAt).toBe(Date.UTC(2026, 11, 1, 16, 0, 0));
    expect(atBoundary.label).toBe('8:00:00');
  });

  it('formats countdowns and invalid inputs safely', () => {
    expect(formatFundingCountdown(59_000)).toBe('00:59');
    expect(formatFundingCountdown(0)).toBe('00:00');
    expect(formatFundingCountdown(-5)).toBe('--');
    expect(formatFundingCountdown('x')).toBe('--');
    expect(resolveNextFundingSettlement({ now: NaN })).toMatchObject({ nextAt: null, label: '--' });
  });

  it('formats funding rate and payer side', () => {
    expect(formatFundingRate(0.00001234)).toBe('0.0012%');
    expect(formatFundingRate(-0.0001, 2)).toBe('-0.01%');
    expect(formatFundingRate(null)).toBe('--');
    expect(describeFundingPayer(0.00001)).toBe('long_pays_short');
    expect(describeFundingPayer(-0.00001)).toBe('short_pays_long');
    expect(describeFundingPayer(0)).toBe('flat');
    expect(describeFundingPayer(undefined)).toBeNull();
  });
});

describe('perps funding transfer state', () => {
  it('walks the one-click deposit gates in order', () => {
    expect(evaluatePerpOneClickDeposit({}).code).toBe('no_asset');
    expect(evaluatePerpOneClickDeposit({ entry: { symbol: 'SOL', balance: 2 }, amount: 0 }).code).toBe('amount_required');
    const over = evaluatePerpOneClickDeposit({ entry: { symbol: 'SOL', balance: 2 }, amount: 5 });
    expect(over.code).toBe('balance_insufficient');
    expect(over.params).toEqual({ symbol: 'SOL', available: 2 });
    expect(evaluatePerpOneClickDeposit({ entry: { symbol: 'SOL', balance: 9 }, amount: 5, quoting: true }).code).toBe('quoting');
    expect(evaluatePerpOneClickDeposit({ entry: { symbol: 'SOL', balance: 9 }, amount: 5, quoteError: 'route down' }).params.quoteError).toBe('route down');
    expect(evaluatePerpOneClickDeposit({ entry: { symbol: 'SOL', balance: 9 }, amount: 5 }).code).toBe('quote_pending');
    const ok = evaluatePerpOneClickDeposit({
      entry: { symbol: 'SOL', balance: 9 },
      amount: 5,
      quote: { ok: true, amountOutFormatted: '4.93' }
    });
    expect(ok).toMatchObject({ disabled: false, code: 'ready' });
  });

  it('validates Arbitrum deposits with USDC minimum and ETH gas', () => {
    expect(evaluatePerpArbDeposit({ amount: 10, arbUsdc: 0, arbEth: 0 })).toMatchObject({ code: 'usdc_insufficient', params: { available: 0, minUsdc: 5 } });
    expect(evaluatePerpArbDeposit({ amount: 0, arbUsdc: 20, arbEth: 0.01 }).code).toBe('amount_required');
    expect(evaluatePerpArbDeposit({ amount: 3, arbUsdc: 20, arbEth: 0.01 })).toMatchObject({ code: 'below_min', params: { minUsdc: 5 } });
    expect(evaluatePerpArbDeposit({ amount: 30, arbUsdc: 20, arbEth: 0.01 })).toMatchObject({ code: 'amount_exceeds', params: { available: 20 } });
    expect(evaluatePerpArbDeposit({ amount: 10, arbUsdc: 20, arbEth: 0.00005 })).toMatchObject({ code: 'eth_insufficient', params: { minEth: 0.0002, available: 0.00005 } });
    expect(evaluatePerpArbDeposit({ amount: 10, arbUsdc: 20, arbEth: 0.005 }).code).toBe('ready');
    expect(evaluatePerpArbDeposit({ amount: 7, arbUsdc: 20, arbEth: 0.005, minUsdc: 10 }).code).toBe('below_min');
  });

  it('computes withdrawable net amount and rejects invalid amounts', () => {
    expect(evaluatePerpWithdraw({ amount: 1.5, withdrawable: 50 })).toMatchObject({ disabled: true, code: 'below_min', netReceive: null });
    expect(evaluatePerpWithdraw({ amount: 60, withdrawable: 50 }).code).toBe('amount_exceeds');
    expect(evaluatePerpWithdraw({ amount: 10, withdrawable: 1 })).toMatchObject({ code: 'available_below_min', params: { available: 1, minWithdraw: 2 } });
    expect(evaluatePerpWithdraw({ amount: 0, withdrawable: 50 }).code).toBe('amount_required');
    const ok = evaluatePerpWithdraw({ amount: 10, withdrawable: 50 });
    expect(ok).toMatchObject({ disabled: false, code: 'ready', netReceive: 9 });
  });

  it('warns when the bridge fee eats a small deposit', () => {
    const big = computePerpDepositFeeWarning({
      quote: { ok: true, amountInUsd: 100, amountOutUsd: 99, amountOutFormatted: '99' },
      amount: 100,
      entrySymbol: 'USDC'
    });
    expect(big.warn).toBe(false);
    const heavy = computePerpDepositFeeWarning({
      quote: { ok: true, amountInUsd: 10, amountOutUsd: 9.2, amountOutFormatted: '9.2' },
      amount: 10,
      entrySymbol: 'USDC'
    });
    expect(heavy.warn).toBe(true);
    expect(heavy.lossPct).toBeCloseTo(8, 10);
    const dust = computePerpDepositFeeWarning({
      quote: { ok: true, amountOutFormatted: '4.2' },
      amount: 10,
      entrySymbol: 'USDC'
    });
    expect(dust.warn).toBe(true); // 到账 < 5 USDC
    const noQuote = computePerpDepositFeeWarning({ quote: { ok: false }, amount: 10 });
    expect(noQuote.warn).toBe(false);
    expect(noQuote.lossPct).toBeNull();
  });
});
