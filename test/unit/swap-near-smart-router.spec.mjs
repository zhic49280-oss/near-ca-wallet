// Domain 层 · Ref Finance SmartRouter 兑换报价（src/domain/swap/near-smart-router.mjs）真实行为测试。
// URL 拼接 / 响应解析 / “无路由退 DCL” 的回退顺序全部用已知答案与注入端口验证。
import { describe, it, expect, vi } from 'vitest';
import {
  buildNearSmartRouterUrl,
  collectNearSmartRouterActions,
  parseNearSmartRouterData,
  quoteNearSmartRouterPath
} from '../../src/domain/swap/near-smart-router.mjs';

const BASE_URL = 'https://smartrouter.ref.finance/findPath';
const PRL = 'prl.omft.near';
const WRAP = 'wrap.near';
const USDC = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';

const smartRouterOk = {
  result_code: 0,
  result_data: {
    amount_out: '5000000000000000000000000',
    routes: [{
      min_amount_out: '4900000000000000000000000',
      pools: [
        { pool_id: 9010, token_in: PRL, token_out: USDC, amount_in: '10000000000', min_amount_out: '3000000' },
        { pool_id: 4512, token_in: USDC, token_out: WRAP, min_amount_out: '4900000000000000000000000' }
      ]
    }]
  }
};

describe('SmartRouter URL（已知答案）', () => {
  it('amountIn/tokenIn/tokenOut/pathDeep=3/4 位小数滑点', () => {
    expect(buildNearSmartRouterUrl({ baseUrl: BASE_URL, amountRaw: '10000000000', tokenIn: PRL, tokenOut: WRAP, slippageBps: 100 }))
      .toBe(`${BASE_URL}?amountIn=10000000000&tokenIn=prl.omft.near&tokenOut=wrap.near&pathDeep=3&slippage=0.0100`);
    expect(buildNearSmartRouterUrl({ baseUrl: BASE_URL, amountRaw: 5, tokenIn: PRL, tokenOut: WRAP, slippageBps: 0 }))
      .toBe(`${BASE_URL}?amountIn=5&tokenIn=prl.omft.near&tokenOut=wrap.near&pathDeep=3&slippage=0.0100`); // 0 与旧层一致按 100bps 处理
    expect(buildNearSmartRouterUrl({ baseUrl: BASE_URL, amountRaw: '1', tokenIn: PRL, tokenOut: WRAP, slippageBps: 250 }))
      .toContain('slippage=0.0250');
  });
});

describe('响应解析', () => {
  it('路由摊平成 actions（保留 amount_in，缺失时用 min_amount_out）', () => {
    const parsed = parseNearSmartRouterData(smartRouterOk);
    expect(parsed.amountOut).toBe('5000000000000000000000000');
    expect(parsed.minAmountOut).toBe('4900000000000000000000000');
    expect(parsed.actions).toEqual([
      { pool_id: 9010, token_in: PRL, token_out: USDC, amount_in: '10000000000', min_amount_out: '3000000' },
      { pool_id: 4512, token_in: USDC, token_out: WRAP, min_amount_out: '4900000000000000000000000' }
    ]);
    expect(parsed.routeData).toBe(smartRouterOk.result_data);
  });

  it('失败/无路由/零输出一律返回 null（调用方必须回退 DCL）', () => {
    expect(parseNearSmartRouterData(null)).toBeNull();
    expect(parseNearSmartRouterData({ result_code: -1, result_message: 'No classic AMM pool', result_data: { routes: [], amount_out: '0' } })).toBeNull();
    expect(parseNearSmartRouterData({ result_code: 0, result_data: { routes: [], amount_out: '5' } })).toBeNull();
    expect(parseNearSmartRouterData({ result_code: 0, result_data: { routes: [{ pools: [] }], amount_out: '0' } })).toBeNull();
    expect(parseNearSmartRouterData({ result_code: 0, result_data: { routes: [{ pools: [] }], amount_out: 'abc' } })).toBeNull();
  });

  it('非法 pool 条目被跳过，其他条目照常保留', () => {
    expect(collectNearSmartRouterActions([
      { pools: [null, { pool_id: undefined, token_in: PRL, token_out: WRAP }, { pool_id: '7', token_in: PRL, token_out: WRAP, amount_in: '0' }] }
    ])).toEqual([{ pool_id: 7, token_in: PRL, token_out: WRAP, min_amount_out: '0' }]);
    expect(collectNearSmartRouterActions(null)).toEqual([]);
  });
});

describe('报价：先 SmartRouter，无路由退 DCL', () => {
  it('SmartRouter 有路由时不调用 DCL，返回可提交 actions', async () => {
    const quoteDcl = vi.fn();
    const fetchJson = vi.fn().mockResolvedValue({ ok: true, status: 200, data: smartRouterOk });
    const res = await quoteNearSmartRouterPath({
      tokenIn: PRL, tokenOut: WRAP, amountRaw: '10000000000', slippageBps: 100,
      smartRouterUrl: BASE_URL, fetchJson, quoteDcl, translate: (zh, en) => en
    });
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(fetchJson.mock.calls[0][0]).toBe(buildNearSmartRouterUrl({ baseUrl: BASE_URL, amountRaw: '10000000000', tokenIn: PRL, tokenOut: WRAP, slippageBps: 100 }));
    expect(fetchJson.mock.calls[0][2]).toBe(5500);
    expect(quoteDcl).not.toHaveBeenCalled();
    expect(res.ok).toBe(true);
    expect(res.amountOut).toBe('5000000000000000000000000');
    expect(res.minAmountOut).toBe('4900000000000000000000000');
    expect(res.actions).toHaveLength(2);
    expect(res.serviceFeeBps).toBe(0);
    expect(res.error).toBeNull();
  });

  it('SmartRouter 失败时原样返回 DCL 报价对象（与旧层回退行为一致）', async () => {
    const dclQuote = { ok: true, isDcl: true, amountOut: '301401333836', minAmountOut: '298387320497', poolIds: ['p'] };
    const quoteDcl = vi.fn().mockResolvedValue(dclQuote);
    const fetchJson = vi.fn().mockResolvedValue({
      ok: true, status: 200, data: { result_code: -1, result_message: 'No classic AMM pool', result_data: { routes: [], amount_out: '0' } }
    });
    const res = await quoteNearSmartRouterPath({
      tokenIn: PRL, tokenOut: WRAP, amountRaw: '12000000', slippageBps: 100,
      smartRouterUrl: BASE_URL, fetchJson, quoteDcl, translate: (zh, en) => en
    });
    expect(quoteDcl).toHaveBeenCalledWith({ tokenIn: PRL, tokenOut: WRAP, amountRaw: '12000000', slippageBps: 100, signal: null });
    expect(res).toBe(dclQuote);
  });

  it('SmartRouter 与 DCL 都不可用时返回 ok:false 且带上 API 的失败原因', async () => {
    const quoteDcl = vi.fn().mockResolvedValue({ ok: false, isDcl: true, error: 'DCL down' });
    const fetchJson = vi.fn().mockResolvedValue({
      ok: true, status: 200, data: { result_code: -1, result_message: 'No classic AMM pool' }
    });
    const res = await quoteNearSmartRouterPath({
      tokenIn: PRL, tokenOut: WRAP, amountRaw: '1000', slippageBps: 100,
      smartRouterUrl: BASE_URL, fetchJson, quoteDcl, translate: (zh, en) => en
    });
    expect(res.ok).toBe(false);
    expect(res.amountOut).toBeNull();
    expect(res.actions).toEqual([]);
    expect(res.error).toBe('No classic AMM pool');
  });

  it('网络异常（fetchJson 抛错）不冒泡，回退 DCL 后给出英文兜底文案', async () => {
    const quoteDcl = vi.fn().mockResolvedValue(null);
    const fetchJson = vi.fn().mockRejectedValue(new Error('network down'));
    const res = await quoteNearSmartRouterPath({
      tokenIn: PRL, tokenOut: WRAP, amountRaw: '1000', slippageBps: 100,
      smartRouterUrl: BASE_URL, fetchJson, quoteDcl, translate: (zh, en) => en
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('Ref Finance route unavailable');
  });

  it('路由存在但没有可用 pool 时也退 DCL', async () => {
    const dclQuote = { ok: true, isDcl: true, amountOut: '5' };
    const quoteDcl = vi.fn().mockResolvedValue(dclQuote);
    const fetchJson = vi.fn().mockResolvedValue({
      ok: true, status: 200, data: { result_code: 0, result_data: { amount_out: '123', routes: [{ pools: [] }] } }
    });
    const res = await quoteNearSmartRouterPath({
      tokenIn: PRL, tokenOut: WRAP, amountRaw: '1000', slippageBps: 100,
      smartRouterUrl: BASE_URL, fetchJson, quoteDcl, translate: (zh, en) => en
    });
    expect(res).toBe(dclQuote);
  });
});
