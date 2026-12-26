// 真实行为测试：平台服务费单一来源（shared/fees.ts + domain/swap/service-fee-policy.ts）。
import { describe, expect, it } from 'vitest';
import {
  PLATFORM_FEE_BPS,
  DEFAULT_APP_FEE_BPS,
  CONFIDENTIAL_MIN_FEE_USD,
  PLATFORM_APP_FEE_CONFIG
} from '../../src/shared/fees.ts';
import {
  resolvePlatformFeeBps,
  normalizeRequestedFeeBps,
  DEFAULT_SERVICE_FEE_BPS
} from '../../src/domain/swap/service-fee-policy.ts';
import { normalizeQuoteParams } from '../../src/infra/oneclick.ts';
import { normalizeConfidentialFeeBps } from '../../src/domain/swap/confidential.ts';
import { RELAY_DEFAULT_SERVICE_FEE_BPS } from '../../src/domain/swap/relay-quotes.ts';
import { SMART_HUB_CROSS_CHAIN_FEE_BPS } from '../../src/domain/swap/smart-hub.ts';
import { SEND_CROSS_APP_FEE_BPS_FALLBACK } from '../../src/domain/send/cross-quote.ts';

describe('平台服务费单源（837 已知答案）', () => {
  it('shared/fees.ts 是唯一数值来源：全部平台费率常量指向同一个 0', () => {
    expect(PLATFORM_FEE_BPS).toBe(0);
    expect(DEFAULT_APP_FEE_BPS).toBe(PLATFORM_FEE_BPS);
    expect(DEFAULT_SERVICE_FEE_BPS).toBe(PLATFORM_FEE_BPS);
    expect(resolvePlatformFeeBps()).toBe(PLATFORM_FEE_BPS);
    expect(RELAY_DEFAULT_SERVICE_FEE_BPS).toBe(PLATFORM_FEE_BPS);
    expect(SMART_HUB_CROSS_CHAIN_FEE_BPS).toBe(PLATFORM_FEE_BPS);
    expect(SEND_CROSS_APP_FEE_BPS_FALLBACK).toBe(PLATFORM_FEE_BPS);
    expect(PLATFORM_APP_FEE_CONFIG).toEqual({
      SWAP_CROSS_CHAIN_BPS: PLATFORM_FEE_BPS,
      SWAP_SAME_CHAIN_BPS: PLATFORM_FEE_BPS,
      SEND_CROSS_CHAIN_BPS: PLATFORM_FEE_BPS,
      CONFIDENTIAL_MIN_FEE_USD
    });
  });

  it('1Click 参数归一默认取单源 0：未传 appFeeBps 时 feeBps=0', () => {
    const n = normalizeQuoteParams(
      { originAsset: 'nep141:wrap.near', destinationAsset: 'nep141:usdc', amountRaw: '1', recipient: 'a.near', dry: true },
      { resolveAssetId: (a) => String(a), defaultReferral: 'fee.near', nowMs: 0 }
    );
    expect(n.feeBps).toBe(PLATFORM_FEE_BPS);
  });

  it('显式覆盖机制保留：显式 25 仍计算 25，非法/负数归零', () => {
    expect(normalizeRequestedFeeBps(25)).toBe(25);
    expect(normalizeRequestedFeeBps(33.6)).toBe(34);
    expect(normalizeRequestedFeeBps(-5)).toBe(0);
    expect(normalizeRequestedFeeBps('abc')).toBe(0);
    expect(normalizeConfidentialFeeBps(undefined)).toBe(PLATFORM_FEE_BPS);
    expect(normalizeConfidentialFeeBps(25)).toBe(25);
  });
});
