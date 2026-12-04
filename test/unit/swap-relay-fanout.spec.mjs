// 真实行为测试：080/040 下沉到 Domain 的「报价扇出编排参数 / 候选与地址决策」。
// 全部已知答案：超时预算 3.5s / 2s、候选取最大、Arc 哨兵归一、18→6 位换算。不读源码字符串。
import { describe, expect, it } from 'vitest';
import {
  RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS,
  RELAY_SMART_GRACE_AFTER_LEGACY_MS,
  planRelayQuoteFanout,
  isPositiveQuoteAmount,
  isOneClickDirectAsset,
  isEvmAddress,
  firstEvmAddress,
  normalizeArcAssetContract,
  scaleArcNativeToUsdc6,
  labelPrlCompositeRoute,
  pickBestPoolQuote,
  buildPoolRouteLabel,
  classifyOneClickQuoteRequest
} from '../../src/domain/swap/relay-exec.ts';

const SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ARC_USDC = '0x3600000000000000000000000000000000000000';

describe('报价扇出计划（超时/降级阈值已知答案）', () => {
  it('fast path：1Click 直连优先，但仍保留 near.com 候选（1Click 对 wrap.near 可能无报价）', () => {
    expect(planRelayQuoteFanout({ fastDirectPair: true, hasConfidentialCreds: true })).toEqual({
      mode: 'fast_direct',
      confidentialTimeoutMs: 3500,
      smartGraceAfterLegacyMs: 0
    });
    expect(planRelayQuoteFanout({ fastDirectPair: true, hasConfidentialCreds: false })).toEqual({
      mode: 'fast_direct',
      confidentialTimeoutMs: 0,
      smartGraceAfterLegacyMs: 0
    });
  });

  it('并行 + 有机密凭据：机密报价封顶 3500ms、Smart Hub 宽限 2000ms', () => {
    expect(planRelayQuoteFanout({ fastDirectPair: false, hasConfidentialCreds: true })).toEqual({
      mode: 'parallel',
      confidentialTimeoutMs: 3500,
      smartGraceAfterLegacyMs: 2000
    });
    expect(RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS).toBe(3500);
    expect(RELAY_SMART_GRACE_AFTER_LEGACY_MS).toBe(2000);
  });

  it('并行但无机密凭据：机密分支不发起（timeout 0），Smart Hub 宽限仍为 2000ms', () => {
    expect(planRelayQuoteFanout({ hasConfidentialCreds: false })).toEqual({
      mode: 'parallel',
      confidentialTimeoutMs: 0,
      smartGraceAfterLegacyMs: 2000
    });
  });
});

describe('正数成交额判定（0 额度直接拒绝）', () => {
  it.each([
    ['1', true],
    ['777', true],
    [10n, true],
    ['0', false],
    ['0.5', false],
    ['-1', false],
    ['abc', false],
    ['', false],
    [null, false],
    [undefined, false]
  ])('%p → %p', (value, expected) => {
    expect(isPositiveQuoteAmount(value)).toBe(expected);
  });

  it('1Click 直连资产前缀（nep141:/1cs_v1:）', () => {
    expect(isOneClickDirectAsset('nep141:wrap.near')).toBe(true);
    expect(isOneClickDirectAsset('1cs_v1:near:nep141:usdc.near')).toBe(true);
    expect(isOneClickDirectAsset('NEP141:wrap.near')).toBe(true);
    expect(isOneClickDirectAsset('wrap.near')).toBe(false);
    expect(isOneClickDirectAsset('')).toBe(false);
  });
});

describe('EVM 地址与 Arc 资产归一', () => {
  it('地址校验：必须 0x + 40 hex', () => {
    expect(isEvmAddress('0x1111111111111111111111111111111111111111')).toBe(true);
    expect(isEvmAddress('0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD')).toBe(true);
    expect(isEvmAddress('0x1234')).toBe(false);
    expect(isEvmAddress('1111111111111111111111111111111111111111')).toBe(false);
    expect(isEvmAddress(null)).toBe(false);
  });

  it('按优先级取第一个合法地址；全非法返回空串（绝不编造地址）', () => {
    expect(firstEvmAddress(['not-hex', '0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333']))
      .toBe('0x2222222222222222222222222222222222222222');
    expect(firstEvmAddress([])).toBe('');
    expect(firstEvmAddress(null)).toBe('');
  });

  it('Arc 原生哨兵 → USDC 合约；普通合约原样保留；全空回落到 USDC', () => {
    expect(normalizeArcAssetContract(SENTINEL, { sentinel: SENTINEL, arcUsdc: ARC_USDC })).toBe(ARC_USDC);
    expect(normalizeArcAssetContract(' 0x4444444444444444444444444444444444444444 ', { sentinel: SENTINEL, arcUsdc: ARC_USDC }))
      .toBe('0x4444444444444444444444444444444444444444');
    expect(normalizeArcAssetContract('', { sentinel: SENTINEL, arcUsdc: ARC_USDC })).toBe(ARC_USDC);
  });

  it('Arc 18 位 Gas 单位 → 6 位代币单位（向下取整，非法原样返回）', () => {
    expect(scaleArcNativeToUsdc6('1500000000000')).toBe('1');
    expect(scaleArcNativeToUsdc6('1999999999999')).toBe('1');
    expect(scaleArcNativeToUsdc6('999999999999')).toBe('0');
    expect(scaleArcNativeToUsdc6('abc')).toBe('abc');
    expect(scaleArcNativeToUsdc6('')).toBe('');
  });
});

describe('PRL 组合路由文案（已定型字符串，逐分支对照）', () => {
  it('PRL→NEAR 且有桥接：DCL / Ref 两种文案', () => {
    expect(labelPrlCompositeRoute({ ok: true, compositeType: 'PRL_TO_NEAR_REF', bridgeQuote: {}, refQuote: { isDcl: true } }).routeLabel)
      .toBe('1Click (Pearl➔NEAR) + Rhea DCL');
    expect(labelPrlCompositeRoute({ ok: true, compositeType: 'PRL_TO_NEAR_REF', bridgeQuote: {}, refQuote: { isDcl: false } }).routeLabel)
      .toBe('1Click (Pearl➔NEAR) + Ref Finance');
  });

  it('PRL→NEAR 但无桥接（纯 Ref 路径）落到 v2 文案', () => {
    expect(labelPrlCompositeRoute({ ok: true, compositeType: 'PRL_TO_NEAR_REF', refQuote: { isDcl: true } }).routeLabel)
      .toBe('Ref Finance (v2.ref-finance.near)');
  });

  it('PRL↔外部链：Ref #9010 + 1Click', () => {
    expect(labelPrlCompositeRoute({ ok: true, compositeType: 'PRL_TO_EXTERNAL' }).routeLabel).toBe('Ref Finance (#9010) + 1Click');
    expect(labelPrlCompositeRoute({ ok: true, compositeType: 'EXTERNAL_TO_PRL' }).routeLabel).toBe('Ref Finance (#9010) + 1Click');
  });

  it('已有 routeLabel / 失败结果 / 缺类型：原样返回（不覆盖、不改金额）', () => {
    const labeled = { ok: true, compositeType: 'PRL_TO_EXTERNAL', routeLabel: '自定义' };
    expect(labelPrlCompositeRoute(labeled)).toEqual(labeled);
    const failed = { ok: false, error: 'x', compositeType: 'PRL_TO_EXTERNAL' };
    expect(labelPrlCompositeRoute(failed)).toEqual(failed);
    const empty = { ok: true, amountOut: '1' };
    expect(labelPrlCompositeRoute(empty)).toEqual(empty);
  });
});

describe('池/候选比价（取最大、同额保留先出现）', () => {
  it('三个候选取最大输出，comparedCount 只数有效候选', () => {
    const a = { source: 'A', outBig: 100n };
    const b = { source: 'B', outBig: 300n };
    const c = { source: 'C', outBig: 200n };
    const picked = pickBestPoolQuote([a, b, c]);
    expect(picked.best).toBe(b);
    expect(picked.comparedCount).toBe(3);
  });

  it('0 / 缺失输出被剔除（不当作成交）', () => {
    const picked = pickBestPoolQuote([
      { source: 'zero', outBig: 0n },
      { source: 'missing', outBig: null },
      { source: 'ok', outBig: 5n }
    ]);
    expect(picked.best.source).toBe('ok');
    expect(picked.comparedCount).toBe(1);
  });

  it('同额保留先出现者；全无效返回 best=null, comparedCount=0', () => {
    const first = { source: 'first', outBig: 42n };
    expect(pickBestPoolQuote([first, { source: 'second', outBig: 42n }]).best).toBe(first);
    expect(pickBestPoolQuote([])).toEqual({ best: null, comparedCount: 0 });
    expect(pickBestPoolQuote([{ outBig: '0' }])).toEqual({ best: null, comparedCount: 0 });
  });

  it('比价文案：单候选=来源名；多候选带 ⚡ 最优/N 池（文案由调用方注入）', () => {
    expect(buildPoolRouteLabel({ bestSource: 'Ref #9010 + Ref Finance', comparedCount: 1 })).toBe('Ref #9010 + Ref Finance');
    expect(buildPoolRouteLabel({
      bestSource: 'Ref #9010 + Rhea CLMM (dclv2)',
      comparedCount: 2,
      bestLabel: '最优',
      poolsLabel: (n) => `比价 ${n} 池`
    })).toBe('⚡ 最优: Ref #9010 + Rhea CLMM (dclv2) (比价 2 池)');
    expect(buildPoolRouteLabel({ bestSource: 'X', comparedCount: 3 })).toBe('⚡ Best: X (3 pools)');
  });
});

describe('1Click 报价请求前置校验（错误码已知答案）', () => {
  it.each([
    ['缺资产对', { originAsset: '', destinationAsset: 'nep141:a' }, 'missing_assets'],
    ['缺目标资产', { originAsset: 'nep141:a', destinationAsset: '' }, 'missing_assets'],
    ['0 额度', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '0', recipient: 'x' }, 'invalid_amount'],
    ['负数', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '-1', recipient: 'x' }, 'invalid_amount'],
    ['小数', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '1.5', recipient: 'x' }, 'invalid_amount'],
    ['空金额', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '', recipient: 'x' }, 'invalid_amount'],
    ['缺收款人', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '10' }, 'missing_recipient']
  ])('%s → %s', (_name, params, code) => {
    const result = classifyOneClickQuoteRequest(params);
    expect(result.ok).toBe(false);
    expect(result.code).toBe(code);
  });

  it('合法请求：金额去空白后回传', () => {
    expect(classifyOneClickQuoteRequest({
      originAsset: 'nep141:a',
      destinationAsset: 'nep141:b',
      amountRaw: '  1000000  ',
      recipient: 'alice.near'
    })).toEqual({ ok: true, amountRaw: '1000000' });
  });
});
