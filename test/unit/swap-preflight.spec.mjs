import { describe, expect, it } from 'vitest';
import {
  SWAP_BASE_RELAY_MIN_ETH,
  SWAP_HIGH_SLIPPAGE_BPS,
  assessSwapRisk,
  buildSwapImpactPromptSuffix,
  describeSwapPreflightError,
  describeSwapRiskLines,
  isSwapHighSlippage,
  planSwapPreflight
} from '../../src/domain/swap/preflight.mjs';

const zhT = (zh) => zh;
const enT = (zh, en) => en;

describe('planSwapPreflight balance gate', () => {
  it('defers the expired live-gas check only when the amount exceeds the balance', () => {
    const exact = planSwapPreflight({ amountIn: 1, effectiveAvail: 1, isNative: true, deferExpiredLiveGasCheck: true });
    expect(exact.balanceCheck).toEqual({ required: false, isNative: false, gasBuffer: 0 });

    const over = planSwapPreflight({ amountIn: 1.000001, effectiveAvail: 1, isNative: true, deferExpiredLiveGasCheck: true });
    expect(over.balanceCheck).toEqual({ required: true, isNative: false, gasBuffer: 0 });
  });

  it('passes isNative/gasBuffer through for the strict path', () => {
    expect(planSwapPreflight({ amountIn: 0.2, effectiveAvail: 1, isNative: true, gasBuffer: 0.005 }).balanceCheck)
      .toEqual({ required: true, isNative: true, gasBuffer: 0.005 });
    expect(planSwapPreflight({ amountIn: 0.2, effectiveAvail: 1, isNative: false, gasBuffer: 0.005 }).balanceCheck)
      .toEqual({ required: true, isNative: false, gasBuffer: null });
  });
});

describe('planSwapPreflight native gas reserve', () => {
  it('requires native gas for non-native tokens and honours the boundary exactly', () => {
    expect(planSwapPreflight({ isNative: false, minNativeGas: 0.002, nativeGasBal: 0.00199, chain: 'base' }).nativeGasError)
      .toEqual({ code: 'SWAP_NATIVE_GAS_INSUFFICIENT', params: { chain: 'BASE', balance: 0.00199, required: 0.002 } });
    expect(planSwapPreflight({ isNative: false, minNativeGas: 0.002, nativeGasBal: 0.002, chain: 'base' }).nativeGasError)
      .toBe(null);
    expect(planSwapPreflight({ isNative: true, minNativeGas: 0.002, nativeGasBal: 0, chain: 'base' }).nativeGasError)
      .toBe(null);
    expect(planSwapPreflight({ isNative: false, minNativeGas: 0, nativeGasBal: 0, chain: 'base' }).nativeGasError)
      .toBe(null);
    expect(planSwapPreflight({ isNative: false, minNativeGas: 0.002, nativeGasBal: 0.002 }).requireNativeGasCheck)
      .toBe(true);
  });
});

describe('planSwapPreflight Base relay gas', () => {
  it('requires relay gas only for Arc composite routes that need it', () => {
    expect(SWAP_BASE_RELAY_MIN_ETH).toBe(0.00005);
    const low = planSwapPreflight({
      quoteData: { compositeType: 'CROSS_CHAIN_TO_ARC_MAINNET' }, baseEthBal: 0.00004
    });
    expect(low.needsBaseRelayGas).toBe(true);
    expect(low.relayError).toEqual({
      code: 'SWAP_BASE_RELAY_GAS_INSUFFICIENT',
      params: { balance: 0.00004, required: 0.00005 }
    });
    expect(planSwapPreflight({ quoteData: { compositeType: 'CROSS_CHAIN_TO_ARC_MAINNET' }, baseEthBal: 0.00005 }).relayError)
      .toBe(null);
    expect(planSwapPreflight({ quoteData: { compositeType: 'ARC_MAINNET_TO_CROSS_CHAIN' }, baseEthBal: 0 }).relayError)
      .toBe(null);
    expect(planSwapPreflight({
      quoteData: { compositeType: 'ARC_MAINNET_TO_CROSS_CHAIN', stage3Quote: { ok: true } }, baseEthBal: 0
    }).relayError.code).toBe('SWAP_BASE_RELAY_GAS_INSUFFICIENT');
    expect(planSwapPreflight({ quoteData: { compositeType: 'SMART_HUB_ROUTE' }, baseEthBal: 0 }).needsBaseRelayGas).toBe(false);
  });
});

describe('describeSwapPreflightError', () => {
  it('reproduces the legacy bilingual wording', () => {
    expect(describeSwapPreflightError({
      code: 'SWAP_NATIVE_GAS_INSUFFICIENT',
      params: { chain: 'BASE', balance: 0.001, required: 0.002 }
    }, zhT)).toBe('BASE 主链 Gas 余额不足 (0.00100 < 0.002)');
    expect(describeSwapPreflightError({
      code: 'SWAP_NATIVE_GAS_INSUFFICIENT',
      params: { chain: 'BASE', balance: 0.001, required: 0.002 }
    }, enT)).toBe('BASE native gas insufficient (0.00100 < 0.002)');
    expect(describeSwapPreflightError({
      code: 'SWAP_BASE_RELAY_GAS_INSUFFICIENT',
      params: { balance: 0, required: 0.00005 }
    }, enT)).toBe('Insufficient Base ETH for relay gas (0.000000 < 0.00005 ETH)');
    expect(describeSwapPreflightError(null, zhT)).toBe('');
  });
});

describe('high slippage boundary', () => {
  it('flags 300bps and above only', () => {
    expect(SWAP_HIGH_SLIPPAGE_BPS).toBe(300);
    expect(isSwapHighSlippage(299)).toBe(false);
    expect(isSwapHighSlippage(300)).toBe(true);
    expect(isSwapHighSlippage(301)).toBe(true);
    expect(isSwapHighSlippage('abc')).toBe(false);
  });
});

describe('assessSwapRisk', () => {
  it('requires confirmation for critical impact, high slippage or third-party recipient', () => {
    expect(assessSwapRisk({ impact: { level: 'critical', pct: 20 }, slippageBps: 100 }))
      .toMatchObject({ needsConfirm: true, criticalImpact: true, highSlippage: false, danger: true });
    expect(assessSwapRisk({ impact: { level: 'high', pct: 8 }, slippageBps: 300 }))
      .toMatchObject({ needsConfirm: true, criticalImpact: false, highSlippage: true, danger: true });
    expect(assessSwapRisk({ impact: { level: 'none', pct: 1 }, slippageBps: 100, isThirdParty: true }))
      .toMatchObject({ needsConfirm: true, thirdParty: true, danger: false });
    expect(assessSwapRisk({ impact: null, slippageBps: 100 }))
      .toMatchObject({ needsConfirm: false, danger: false });
  });
});

describe('describeSwapRiskLines', () => {
  it('lists each risk with translated copy and the full recipient address', () => {
    const lines = describeSwapRiskLines(
      { criticalImpact: true, highSlippage: true, thirdParty: true },
      { t: zhT, recipient: '0xAbC0000000000000000000000000000000000001', impact: { pct: 21.44 }, slippageBps: 350 }
    );
    expect(lines).toEqual([
      '• 价格影响过高：-21.4%（>= 15%）',
      '• 滑点设置过高：3.50%（>= 3%）',
      '• 第三方收款地址（非当前钱包）：\n0xAbC0000000000000000000000000000000000001'
    ]);
  });

  it('returns no lines when no risk is present', () => {
    expect(describeSwapRiskLines({ criticalImpact: false, highSlippage: false, thirdParty: false }, { t: zhT })).toEqual([]);
    expect(describeSwapRiskLines(null, { t: zhT })).toEqual([]);
  });
});

describe('buildSwapImpactPromptSuffix', () => {
  it('only annotates high/critical impacts with one decimal', () => {
    expect(buildSwapImpactPromptSuffix({ level: 'high', pct: 6.25 }, zhT)).toBe(' (⚠️ 价差 -6.3%)');
    expect(buildSwapImpactPromptSuffix({ level: 'critical', pct: 20 }, enT)).toBe(' (⚠️ Impact -20.0%)');
    expect(buildSwapImpactPromptSuffix({ level: 'none', pct: 1 }, zhT)).toBe('');
    expect(buildSwapImpactPromptSuffix(null, zhT)).toBe('');
  });
});
