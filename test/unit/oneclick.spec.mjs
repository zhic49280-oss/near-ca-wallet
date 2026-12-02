// 真实行为测试：src/infra/oneclick.mjs（参数归一 / dry·real / 错误分类 / 重试与冷却 / 轮询判定 / 接线）。
// 红线断言：任何失败都必须 ok:false + errorCode，绝不返回占位报价或 0 金额。
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  normalizeQuoteParams,
  buildQuoteRequestBody,
  classifyQuoteError,
  planNearWrapRetry,
  formatMinAmountHuman,
  normalizeOrderStatus,
  isTerminalOrderStatus,
  decideOrderPoll,
  buildStatusUrl,
  buildDepositSubmitPayload,
  createOneClickService,
  ONECLICK_ERROR,
  ONECLICK_QUOTE_CACHE_TTL_MS
} from '../../src/infra/oneclick.mjs';

const require = createRequire(import.meta.url);

const RESOLVE = (asset, hint) => {
  if (asset === 'NEAR') return `${hint ? `${hint}:` : ''}nep141:wrap.near`;
  return String(asset || '');
};

function makeService({ responses = [], now = () => 1_000_000, sleep = async () => {} } = {}) {
  const calls = [];
  const requestJson = vi.fn(async (url, options, timeoutMs) => {
    calls.push({ url, options, timeoutMs });
    const next = responses.shift();
    if (typeof next === 'function') return next(url, options);
    if (next) return next;
    return { ok: false, status: 404, statusText: 'Not Found', data: null };
  });
  const service = createOneClickService({
    requestJson,
    apiBaseUrl: 'https://oc.test/',
    resolveAssetId: RESOLVE,
    defaultReferral: 'fee.near',
    fromBaseUnits: (raw, dec) => {
      const text = String(raw).padStart(dec + 1, '0');
      const whole = text.slice(0, text.length - dec).replace(/^0+/, '') || '0';
      const frac = text.slice(text.length - dec).replace(/0+$/, '');
      return frac ? `${whole}.${frac}` : whole;
    },
    resolveTokenDecimals: () => 6,
    now,
    sleep,
    maxAttempts: 2,
    fetchRef: () => 'fetch-A'
  });
  return { service, calls, requestJson };
}

const QUOTE_PARAMS = {
  originAsset: 'NEAR',
  originBlockchain: 'near',
  destinationAsset: 'nep141:usdc.test',
  destinationBlockchain: 'eth',
  amountRaw: '1000000',
  recipient: '0xabc',
  dry: true
};

const OK_QUOTE = {
  ok: true,
  status: 200,
  statusText: 'OK',
  data: {
    quote: { amountOut: '990000', amountOutFormatted: '0.99', amountInUsd: '1.00', amountOutUsd: '0.99' },
    depositAddress: 'dep.test'
  }
};

describe('报价参数归一（已知答案）', () => {
  it('资产解析、deposit/refund 类型推导与费率夹取', () => {
    const n = normalizeQuoteParams({
      originAsset: 'NEAR',
      originBlockchain: 'near',
      destinationAsset: 'nep141:usdc.test',
      amountRaw: '1000',
      recipient: 'r.test',
      appFeeBps: 33.6,
      dry: true
    }, { resolveAssetId: RESOLVE, defaultReferral: 'fee.near', nowMs: 0 });
    expect(n.originAsset).toBe('near:nep141:wrap.near');
    expect(n.destinationAsset).toBe('nep141:usdc.test');
    expect(n.depositType).toBe('ORIGIN_CHAIN');
    expect(n.refundType).toBe('ORIGIN_CHAIN');
    expect(n.refundTo).toBe('r.test');
    expect(n.feeBps).toBe(34);
    expect(n.deadlineIso).toBe(new Date(15 * 60 * 1000).toISOString());
    expect(n.cacheKey).toContain('oc:');
  });

  it('INTENTS 入账时 refundType 同步为 INTENTS，负费率夹到 0', () => {
    const n = normalizeQuoteParams({
      originAsset: 'a', destinationAsset: 'b', depositType: 'INTENTS', appFeeBps: -5, recipient: 'x', dry: true
    }, { resolveAssetId: RESOLVE, defaultReferral: '', nowMs: 0 });
    expect(n.depositType).toBe('INTENTS');
    expect(n.refundType).toBe('INTENTS');
    expect(n.feeBps).toBe(0);
  });

  it('real 报价不进 dry 缓存（缓存键为空）', () => {
    const dry = normalizeQuoteParams({ ...QUOTE_PARAMS, dry: true }, { resolveAssetId: RESOLVE, nowMs: 0 });
    const real = normalizeQuoteParams({ ...QUOTE_PARAMS, dry: false }, { resolveAssetId: RESOLVE, nowMs: 0 });
    expect(dry.cacheKey.length).toBeGreaterThan(0);
    expect(real.cacheKey).toBe('');
  });

  it('请求体：金额字符串化、appFees 仅在费率>0 且有收款方时出现', () => {
    const base = normalizeQuoteParams(QUOTE_PARAMS, { resolveAssetId: RESOLVE, defaultReferral: 'fee.near', nowMs: 0 });
    const body = buildQuoteRequestBody(base, '1000000');
    expect(body.amount).toBe('1000000');
    expect(body.swapType).toBe('EXACT_INPUT');
    expect(body.deadline).toBe(base.deadlineIso);
    expect(body.appFees).toEqual([{ recipient: 'fee.near', fee: 25 }]);
    const noFee = buildQuoteRequestBody({ ...base, feeBps: 0 }, '5');
    expect(noFee.appFees).toBeUndefined();
  });
});

describe('错误码分类（已知答案表）', () => {
  it('金额过低 → AMOUNT_TOO_LOW + 最小额 raw', () => {
    const r = classifyQuoteError({ status: 400, payload: { message: 'Amount is too low for bridge, try at least 1500000' } });
    expect(r.code).toBe(ONECLICK_ERROR.AMOUNT_TOO_LOW);
    expect(r.minAmountRaw).toBe('1500000');
    expect(r.retryable).toBe(false);
  });

  it('带确认次数的 429 / 5xx 可重试，403 不可重试', () => {
    expect(classifyQuoteError({ status: 429 })).toMatchObject({ code: ONECLICK_ERROR.RATE_LIMITED, retryable: true });
    expect(classifyQuoteError({ status: 503 })).toMatchObject({ code: ONECLICK_ERROR.UPSTREAM, retryable: true });
    expect(classifyQuoteError({ status: 403 })).toMatchObject({ code: ONECLICK_ERROR.FORBIDDEN, retryable: false });
  });

  it('网络失败与调用方取消分开报码', () => {
    expect(classifyQuoteError({ status: 0 }).code).toBe(ONECLICK_ERROR.NETWORK);
    expect(classifyQuoteError({ aborted: true }).code).toBe(ONECLICK_ERROR.ABORTED);
  });

  it('普通 400 归为 REJECTED，并保留原始错误文本给上层翻译', () => {
    const r = classifyQuoteError({ status: 400, payload: { message: 'recipient is not valid' } });
    expect(r.code).toBe(ONECLICK_ERROR.REJECTED);
    expect(r.message).toBe('recipient is not valid');
  });
});

describe('NEAR 收款兼容重试', () => {
  const rejected = { code: ONECLICK_ERROR.REJECTED, message: 'recipient is not valid' };

  it('nep141 目标 + NEAR 账户 + 已知拒绝 → 改走 1cs_v1:near 并换收款人', () => {
    const plan = planNearWrapRetry({
      classification: rejected,
      destinationAsset: 'nep141:qtc.omft.near',
      recipient: '0xabc',
      nearAccountId: 'alice.near'
    });
    expect(plan).toEqual({
      destinationAsset: '1cs_v1:near:nep141:qtc.omft.near',
      recipient: 'alice.near',
      recipientType: 'DESTINATION_CHAIN'
    });
  });

  it('非 nep141 / 已是 1cs_v1 / 没有 NEAR 账户 / 错误不匹配 → 不重试', () => {
    const base = { classification: rejected, recipient: '0xabc', nearAccountId: 'alice.near' };
    expect(planNearWrapRetry({ ...base, destinationAsset: '1cs_v1:near:nep141:x' })).toBeNull();
    expect(planNearWrapRetry({ ...base, destinationAsset: 'sol:abc' })).toBeNull();
    expect(planNearWrapRetry({ classification: rejected, destinationAsset: 'nep141:x', recipient: '0xabc' })).toBeNull();
    expect(planNearWrapRetry({
      classification: { code: ONECLICK_ERROR.RATE_LIMITED, message: 'recipient is not valid' },
      destinationAsset: 'nep141:x',
      nearAccountId: 'alice.near'
    })).toBeNull();
  });

  it('最小额换算成人类可读串（6 位精度）', () => {
    const fromBaseUnits = (raw, dec) => (Number(raw) / (10 ** dec)).toString();
    expect(formatMinAmountHuman('1500000', 6, fromBaseUnits)).toBe('1.5');
    expect(formatMinAmountHuman('1000000000000', 6, fromBaseUnits)).toBe('1000000');
    expect(formatMinAmountHuman(null, 6, fromBaseUnits)).toBeNull();
  });
});

describe('订单状态与轮询判定', () => {
  it('状态归一：缺失一律 PENDING（不猜成功）', () => {
    expect(normalizeOrderStatus(undefined)).toBe('PENDING');
    expect(normalizeOrderStatus(' success ')).toBe('SUCCESS');
    expect(isTerminalOrderStatus('refunded')).toBe(true);
    expect(isTerminalOrderStatus('PENDING')).toBe(false);
  });

  it('终态停止轮询；超窗停止；进行中按 3s 继续', () => {
    expect(decideOrderPoll({ status: 'SUCCESS' })).toMatchObject({ terminal: true, shouldPoll: false, reason: 'terminal' });
    expect(decideOrderPoll({ status: 'PENDING', elapsedMs: 180_000 })).toMatchObject({ shouldPoll: false, reason: 'timeout' });
    expect(decideOrderPoll({ status: 'PROCESSING', elapsedMs: 1_000 })).toMatchObject({ shouldPoll: true, nextDelayMs: 3_000 });
  });

  it('URL 与提交体只拼必要字段', () => {
    expect(buildStatusUrl('https://oc.test/', ' dep-1 ')).toBe('https://oc.test/status?depositAddress=dep-1');
    expect(buildDepositSubmitPayload({ depositAddress: ' d ', txHash: ' h ', nearSenderAccount: ' a.near ' }))
      .toEqual({ depositAddress: 'd', txHash: 'h', nearSenderAccount: 'a.near' });
    expect(buildDepositSubmitPayload({ depositAddress: 'd', txHash: 'h' })).toEqual({ depositAddress: 'd', txHash: 'h' });
  });
});

describe('createOneClickService：真实请求编排', () => {
  it('成功报价返回字符串金额，POST 到 /quote 且带 referrer 费率', async () => {
    const { service, calls } = makeService({ responses: [OK_QUOTE] });
    const res = await service.quote(QUOTE_PARAMS);
    expect(res.ok).toBe(true);
    expect(res.amountOut).toBe('990000');
    expect(res.depositAddress).toBe('dep.test');
    expect(calls[0].url).toBe('https://oc.test/quote');
    expect(calls[0].options.method).toBe('POST');
    const body = JSON.parse(calls[0].options.body);
    expect(body.appFees).toEqual([{ recipient: 'fee.near', fee: 25 }]);
    expect(calls[0].timeoutMs).toBe(7000);
  });

  it('同一 dry 参数第二次命中 10s 缓存；real 报价每次都打网络', async () => {
    const { service, requestJson } = makeService({ responses: [OK_QUOTE, OK_QUOTE, OK_QUOTE] });
    await service.quote(QUOTE_PARAMS);
    await service.quote(QUOTE_PARAMS);
    expect(requestJson).toHaveBeenCalledTimes(1);
    await service.quote({ ...QUOTE_PARAMS, dry: false });
    await service.quote({ ...QUOTE_PARAMS, dry: false });
    expect(requestJson).toHaveBeenCalledTimes(3);
  });

  it('过期后重新请求（10s TTL 绝对值边界）', async () => {
    expect(ONECLICK_QUOTE_CACHE_TTL_MS).toBe(10_000);
    let nowMs = 1_000_000;
    const { service, requestJson } = makeService({ responses: [OK_QUOTE, OK_QUOTE], now: () => nowMs });
    await service.quote(QUOTE_PARAMS);
    nowMs += 9_999;
    await service.quote(QUOTE_PARAMS);
    expect(requestJson).toHaveBeenCalledTimes(1);
    nowMs += 1;
    await service.quote(QUOTE_PARAMS);
    expect(requestJson).toHaveBeenCalledTimes(2);
  });

  it('429 自动重试一次，第二次成功即返回 ok', async () => {
    const { service, requestJson } = makeService({
      responses: [{ ok: false, status: 429, statusText: 'Too Many', data: null }, OK_QUOTE]
    });
    const res = await service.quote(QUOTE_PARAMS);
    expect(res.ok).toBe(true);
    expect(requestJson).toHaveBeenCalledTimes(2);
  });

  it('403 不重试：直接 FORBIDDEN 并冷却该端点', async () => {
    let nowMs = 1_000_000;
    const { service, requestJson } = makeService({
      responses: [{ ok: false, status: 403, statusText: 'Forbidden', data: { message: 'blocked' } }],
      now: () => nowMs
    });
    const res = await service.quote(QUOTE_PARAMS);
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe(ONECLICK_ERROR.FORBIDDEN);
    expect(requestJson).toHaveBeenCalledTimes(1);
    expect(service.isEndpointCooling('quote')).toBe(true);
    nowMs += 61_000;
    expect(service.isEndpointCooling('quote')).toBe(false);
  });

  it('金额过低返回 errorCode + 最小额，且不带假金额', async () => {
    const { service } = makeService({
      responses: [{ ok: false, status: 400, statusText: 'Bad Request', data: { error: 'Amount is too low for bridge, try at least 1500000' } }]
    });
    const res = await service.quote(QUOTE_PARAMS);
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe(ONECLICK_ERROR.AMOUNT_TOO_LOW);
    expect(res.minAmountRaw).toBe('1500000');
    expect(res.minAmountHuman).toBe('1.5');
    expect(res.amountOut).toBeNull();
    expect(res.quote).toBeNull();
  });

  it('已取消的信号直接返回 ABORTED，不发请求', async () => {
    const { service, requestJson } = makeService({ responses: [OK_QUOTE] });
    const controller = new AbortController();
    controller.abort();
    const res = await service.quote({ ...QUOTE_PARAMS, signal: controller.signal });
    expect(res.errorCode).toBe(ONECLICK_ERROR.ABORTED);
    expect(requestJson).not.toHaveBeenCalled();
  });

  it('fetchStatus 归一状态；缺地址给 MISSING_PARAM；提交充值凭证透传 txHash', async () => {
    const { service, calls } = makeService({
      responses: [
        { ok: true, status: 200, data: { status: 'processing' } },
        { ok: true, status: 200, data: { ok: true } }
      ]
    });
    const missing = await service.fetchStatus('  ');
    expect(missing).toMatchObject({ ok: false, errorCode: ONECLICK_ERROR.MISSING_PARAM });
    const status = await service.fetchStatus('dep.test');
    expect(status).toMatchObject({ ok: true, status: 'PROCESSING' });
    const submit = await service.submitDeposit({ depositAddress: 'dep.test', txHash: '0xhash' });
    expect(submit.ok).toBe(true);
    expect(calls[1].url).toBe('https://oc.test/deposit/submit');
    expect(JSON.parse(calls[1].options.body)).toEqual({ depositAddress: 'dep.test', txHash: '0xhash' });
  });
});

describe('旧分片接线：040-oneclick 必须调用 Infra 1Click 服务', () => {
  function loadIntents(infra) {
    const intentsPath = require.resolve('../../src/app-bundle.js');
    delete require.cache[intentsPath];
    const surface = require(intentsPath);
    // 产物求值会发布真实 NearCAInfra；注入的桩必须在 require 之后安装（模块按调用期解析）。
    if (infra === undefined) delete globalThis.NearCAInfra;
    else globalThis.NearCAInfra = infra;
    return surface;
  }

  it('报价由 Infra 服务产生，金额过低提示在旧层翻译成文案', async () => {
    const quote = vi.fn(async () => ({
      ok: false,
      quote: null,
      amountOut: null,
      amountOutFormatted: null,
      amountInUsd: null,
      amountOutUsd: null,
      serviceFeeBps: 25,
      error: 'Amount is too low for bridge, try at least 1500000',
      errorCode: 'ONECLICK_AMOUNT_TOO_LOW',
      minAmountRaw: '1500000',
      minAmountHuman: '1.5'
    }));
    const createOneClickService = vi.fn(() => ({ quote, fetchStatus: vi.fn(), submitDeposit: vi.fn() }));
    const intents = loadIntents({ createOneClickService });
    const res = await intents.quoteIntentSwapOrWithdraw({
      originAsset: 'nep141:wrap.near',
      destinationAsset: 'nep141:usdc.test',
      amountRaw: '1000000',
      recipient: '0xabc',
      dry: true
    });
    expect(createOneClickService).toHaveBeenCalledTimes(1);
    expect(quote).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('1.5');
    delete globalThis.NearCAInfra;
  });

  it('缺少 Infra 1Click 服务时返回明确失败（绝不给假报价）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const intents = loadIntents({});
    const res = await intents.quoteIntentSwapOrWithdraw({
      originAsset: 'nep141:wrap.near',
      destinationAsset: 'nep141:usdc.test',
      amountRaw: '1000000',
      recipient: '0xabc',
      dry: true
    });
    expect(res.ok).toBe(false);
    expect(res.quote).toBeNull();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('[oneclick]'))).toBe(true);
    warn.mockRestore();
    delete globalThis.NearCAInfra;
  });
});
