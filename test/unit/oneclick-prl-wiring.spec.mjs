// 真实接线测试：src/near-intents.js 的 PRL 组合路由必须调用 Domain 的少一跳比较
// （pickPreferredCompositeQuote），而不是旧层第二份阈值；用 spy 记录真实入参并断言结果。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import * as relayExec from '../../src/domain/swap/relay-exec.mjs';

const require = createRequire(import.meta.url);
const INTENTS_PATH = require.resolve('../../src/app-bundle.js');

const SMART_ROUTER_URL = 'https://smartrouter.ref.finance/findPath';

function loadIntents({ refAmountOut, pickSpy }) {
  delete require.cache[INTENTS_PATH];
  const quoteQueue = [
    { ok: true, amountOut: '1000000', amountOutFormatted: '1.0', quote: {}, depositAddress: null, memo: null, amountInUsd: null, amountOutUsd: null, serviceFeeBps: 25, error: null },
    { ok: true, amountOut: '1000000', amountOutFormatted: '1.0', quote: {}, depositAddress: null, memo: null, amountInUsd: '5', amountOutUsd: null, serviceFeeBps: 25, error: null }
  ];
  const requestJson = vi.fn(async (url) => {
    if (String(url).startsWith(SMART_ROUTER_URL)) {
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        data: {
          result_code: 0,
          result_data: {
            routes: [{ pools: [{ pool_id: 1, token_in: 'prl.omft.near', token_out: 'wrap.near', min_amount_out: '1' }], min_amount_out: '1' }],
            amount_out: refAmountOut
          }
        }
      };
    }
    return { ok: false, status: 404, statusText: 'Not Found', data: null };
  });
  // 产物求值会重新发布 NearCAInfra/NearCAFramework：端口桩必须在 require 之后安装（调用期解析）。
  const surface = require(INTENTS_PATH);
  globalThis.NearCAInfra = {
    createOneClickService: () => ({ quote: async () => quoteQueue.shift() }),
    requestJson,
    ERR_TIMEOUT: 'TIMEOUT',
    ERR_ABORTED: 'ABORTED'
  };
  globalThis.NearCAFramework = {
    pickPreferredCompositeQuote: pickSpy,
    toBaseUnits: null,
    fromBaseUnits: null
  };
  if (globalThis.NearCAExecution) delete globalThis.NearCAExecution.nearIntents;
  return surface;
}

const PRL_PEARL = 'nep141:prl.omft.near';
const WRAP_NEAR = 'nep141:wrap.near';

function quoteParams() {
  return {
    originAsset: PRL_PEARL,
    destinationAsset: WRAP_NEAR,
    amountRaw: '1000000',
    recipient: 'alice.near',
    refundTo: 'alice.near',
    nearAccountId: 'alice.near',
    dry: true
  };
}

describe('PRL 组合路由接线（少一跳容差来自 Domain）', () => {
  let pickSpy;
  beforeEach(() => { pickSpy = vi.fn(relayExec.pickPreferredCompositeQuote); });
  afterEach(() => {
    delete globalThis.NearCAInfra;
    delete globalThis.NearCAFramework;
    delete require.cache[INTENTS_PATH];
  });

  it('组合路由高出 0.2% → Domain 判定取直连（阶段更少）', async () => {
    const intents = loadIntents({ refAmountOut: '1002000', pickSpy });
    const result = await intents.quoteIntentSwapOrWithdraw(quoteParams());
    expect(pickSpy).toHaveBeenCalledTimes(1);
    const args = pickSpy.mock.calls[0][0];
    expect(args.primary.amountOut).toBe('1000000');
    expect(args.alternative.amountOut).toBe('1002000');
    expect(result.routeSource).toBe('NEAR_INTENTS_1CLICK');
    expect(result.amountOut).toBe('1000000');
  });

  it('组合路由高出 0.31% → Domain 判定取组合路由（输出更高）', async () => {
    const intents = loadIntents({ refAmountOut: '1003100', pickSpy });
    const result = await intents.quoteIntentSwapOrWithdraw(quoteParams());
    expect(pickSpy).toHaveBeenCalledTimes(1);
    expect(result.compositeType).toBe('PRL_TO_NEAR_REF');
    expect(result.amountOut).toBe('1003100');
  });
});
