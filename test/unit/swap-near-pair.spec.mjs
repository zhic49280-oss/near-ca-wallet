// Domain 层 · NEAR 同链币对交换（src/domain/swap/near-pair.mjs）真实行为测试。
// 金额换算与旧层 fromBaseUnits 做逐例对照（同一份钱不能算出两个数），参数归一与比价用已知答案。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  formatBaseUnitsExact,
  normalizeNearPairQuote,
  normalizeNearPairSwapRequest,
  pickBestNearPairQuote,
  rankNearPairQuotes
} from '../../src/domain/swap/near-pair.mjs';

const require = createRequire(import.meta.url);
const nearIntents = require('../../src/app-bundle.js').intents;

const PRL = 'prl.omft.near';
const WRAP = 'wrap.near';

describe('金额换算（最小单位 → 十进制字符串）', () => {
  it('已知答案：不丢精度、不四舍五入、去掉尾随 0', () => {
    expect(formatBaseUnitsExact('1000000', 6)).toBe('1');
    expect(formatBaseUnitsExact('301401333836', 12)).toBe('0.301401333836');
    expect(formatBaseUnitsExact('1000000000000000000000000', 24)).toBe('1');
    expect(formatBaseUnitsExact('999999999999999999999999', 24)).toBe('0.999999999999999999999999');
    expect(formatBaseUnitsExact('1', 8)).toBe('0.00000001');
    expect(formatBaseUnitsExact('123456789', 0)).toBe('123456789');
    expect(formatBaseUnitsExact('0', 6)).toBe('0');
    expect(formatBaseUnitsExact('000000', 6)).toBe('0');
    expect(formatBaseUnitsExact('12abc', 6)).toBe('0');
    expect(formatBaseUnitsExact(null, 6)).toBe('0');
  });

  it('与旧层 fromBaseUnits 逐例一致（响应与旧实现相同）', () => {
    const cases = [
      ['1000000', 6], ['301401333836', 12], ['1', 24], ['0', 6], ['0000123', 2],
      ['500000000', 9], ['123456789012345678901234', 24], ['999', 3], ['1000000000000', 12]
    ];
    for (const [raw, dec] of cases) {
      expect(formatBaseUnitsExact(raw, dec), `raw=${raw} dec=${dec}`).toBe(nearIntents.fromBaseUnits(raw, dec));
    }
  });
});

describe('币对请求归一', () => {
  it('合约优先取 contractAddress，其次按 assetId 解析，最后回落 wrap.near', () => {
    const resolveDecimals = (assetId) => (assetId === `nep141:${PRL}` ? 8 : 6);
    const extractContract = (assetId) => (String(assetId).includes('prl.omft.near') ? PRL : null);

    const withContract = normalizeNearPairSwapRequest({
      fromToken: { contractAddress: WRAP, assetId: `nep141:${WRAP}`, decimals: 24 },
      toToken: { assetId: `nep141:${PRL}` },
      amountRaw: ' 1250000000000 ',
      slippageBps: 50,
      resolveDecimals,
      extractContract
    });
    expect(withContract).toEqual({
      tokenInContract: WRAP,
      tokenOutContract: PRL,
      amtStr: '1250000000000',
      slippageBps: 50,
      outDecimals: 8
    });

    const fallback = normalizeNearPairSwapRequest({
      fromToken: {},
      toToken: null,
      amountRaw: undefined,
      resolveDecimals,
      extractContract: () => null
    });
    expect(fallback.tokenInContract).toBe(WRAP);
    expect(fallback.tokenOutContract).toBe(WRAP);
    expect(fallback.amtStr).toBe('0');
    expect(fallback.slippageBps).toBe(100);
    expect(fallback.outDecimals).toBe(6); // resolveDecimals(undefined) → 6（调用方负责真实精度）
  });

  it('输出精度优先取代币记录上的 decimals', () => {
    const params = normalizeNearPairSwapRequest({
      fromToken: { contractAddress: WRAP },
      toToken: { contractAddress: PRL, decimals: 8 },
      amountRaw: '1',
      resolveDecimals: () => 18
    });
    expect(params.outDecimals).toBe(8);
  });
});

describe('比价候选过滤与排序', () => {
  it('无效报价（未成功/零/非整数/负数）一律剔除', () => {
    const base = { source: 'x' };
    expect(normalizeNearPairQuote({ ...base, quote: { ok: false, amountOut: '100' } })).toBeNull();
    expect(normalizeNearPairQuote({ ...base, quote: { ok: true, amountOut: '0' } })).toBeNull();
    expect(normalizeNearPairQuote({ ...base, quote: { ok: true, amountOut: '1.5' } })).toBeNull();
    expect(normalizeNearPairQuote({ ...base, quote: { ok: true } })).toBeNull();
    expect(normalizeNearPairQuote({ ...base, quote: null })).toBeNull();
  });

  it('候选归一：serviceFeeBps 默认值、amountOut 字符串化、amountOutFormatted 兜底按输出精度换算', () => {
    const cand = normalizeNearPairQuote({
      source: 'Ref Finance V2',
      quote: { ok: true, amountOut: 301401333836, routeSource: 'Ref Finance' },
      defaultFeeBps: 25,
      outDecimals: 12
    });
    expect(cand.source).toBe('Ref Finance V2');
    expect(cand.outBig).toBe(301401333836n);
    expect(cand.payload.amountOut).toBe('301401333836');
    expect(cand.payload.serviceFeeBps).toBe(25);
    expect(cand.payload.amountOutFormatted).toBe('0.301401333836');

    const withFee = normalizeNearPairQuote({
      source: '1Click',
      quote: { ok: true, amountOut: '500000000', serviceFeeBps: 0, amountOutFormatted: '0.5' },
      defaultFeeBps: 25,
      outDecimals: 9
    });
    expect(withFee.payload.serviceFeeBps).toBe(0); // 源报价自带费率时不覆盖
    expect(withFee.payload.amountOutFormatted).toBe('0.5'); // 源报价自带格式化时不重算
  });

  it('排序降序且同额稳定（先到的保持在前）', () => {
    const ranked = rankNearPairQuotes([
      { source: 'a', outBig: 100n },
      { source: 'b', outBig: 300n },
      { source: 'c', outBig: 300n },
      { source: 'd', outBig: 200n }
    ]);
    expect(ranked.map((r) => r.source)).toEqual(['b', 'c', 'd', 'a']);
  });

  it('pickBestNearPairQuote：多源比价取最高，池数即有效候选数', () => {
    const picked = pickBestNearPairQuote({
      outDecimals: 24,
      entries: [
        { source: 'Ref Finance V2', quote: { ok: true, amountOut: '5000000000000000000000000' }, defaultFeeBps: 0 },
        { source: 'Rhea CLMM (dclv2)', quote: { ok: false, amountOut: null } },
        { source: '1Click Solver', quote: { ok: true, amountOut: '5100000000000000000000000' }, defaultFeeBps: 25 },
        { source: 'broken', quote: { ok: true, amountOut: '0x10' } }
      ]
    });
    expect(picked.ok).toBe(true);
    expect(picked.comparedRoutesCount).toBe(2);
    expect(picked.best.source).toBe('1Click Solver');
    expect(picked.best.payload.amountOut).toBe('5100000000000000000000000');
    expect(picked.best.payload.amountOutFormatted).toBe('5.1');
    expect(picked.best.payload.serviceFeeBps).toBe(25);
  });

  it('全部无效时返回 ok:false 且池数为 0（不伪造报价）', () => {
    expect(pickBestNearPairQuote({ entries: [{ source: 'x', quote: { ok: false } }] })).toEqual({
      ok: false,
      best: null,
      comparedRoutesCount: 0
    });
    expect(pickBestNearPairQuote({})).toEqual({ ok: false, best: null, comparedRoutesCount: 0 });
  });
});
