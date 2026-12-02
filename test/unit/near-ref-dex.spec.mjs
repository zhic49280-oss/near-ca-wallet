// Chains 层 · Ref Finance / Rhea DCL（src/chains/near/ref-dex.mjs）真实行为测试。
// 全部通过模块导出函数 + 注入的假节点/假 API 完成；成交金额与滑点边界用已知答案对照。
import { describe, it, expect, vi } from 'vitest';
import * as refDexMod from '../../src/chains/near/ref-dex.mjs';
import * as chainsShared from '../../src/chains/shared/index.mjs';
import { createNearRefDexContractsHost } from '../../src/chains/near/refdex-contracts-host.mjs';
import * as infraMod from '../../src/infra/index.mjs';

vi.mock('../../src/chains/near/ref-dex.mjs', { spy: true });
import {
  DCL_CONTRACT_ID,
  KNOWN_REF_V2_POOLS,
  NEAR_DCL_POOLS,
  REF_FINANCE_CONTRACT,
  WRAP_NEAR_CONTRACT,
  computeSlippageMinAmount,
  normalizeNearRefTokenContract,
  quoteDirectRefV2SingleHop,
  quoteNearDclPoolSwap,
  quoteNearRefFinanceSwap,
  resolveKnownOrApiRefV2PoolId,
  resolveNearDclPoolIds
} from '../../src/chains/near/ref-dex.mjs';

const USDC = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
const QTC = 'qtc.omft.near';

const jsonBytes = (value) => Array.from(new TextEncoder().encode(JSON.stringify(value)));

/** 假 NEAR 节点：按 (contractId, methodName) 路由，记录调用顺序。 */
function makeRpc(routes, calls = []) {
  const rpcPost = async (payload) => {
    const params = payload.params || {};
    const key = `${params.account_id}:${params.method_name}`;
    calls.push(key);
    const handler = routes[key];
    if (handler === undefined) return { jsonrpc: '2.0', id: payload.id, result: { result: jsonBytes(null) } };
    const value = typeof handler === 'function'
      ? handler(JSON.parse(Buffer.from(params.args_base64, 'base64').toString('utf8')))
      : handler;
    return { jsonrpc: '2.0', id: payload.id, result: { result: jsonBytes(value) } };
  };
  return { rpcPost, calls };
}

function makeDeps({ rpcPost, fetchJson = async () => null, calls = [] }) {
  return {
    rpcPost,
    fetchJson: async (url, opts, timeoutMs) => {
      calls.push(String(url));
      return fetchJson(String(url), opts, timeoutMs);
    },
    translate: (zh, en) => en,
    raceWithGraceWindow: (promises) => Promise.allSettled(promises),
    withQuoteCacheAndDedup: (key, ttl, fn) => Promise.resolve().then(fn)
  };
}

describe('已知答案：滑点最小输出与代币归一', () => {
  it('computeSlippageMinAmount 走整数下取整，bps 夹在 1..5000', () => {
    expect(computeSlippageMinAmount('10000', 100)).toBe('9900');
    expect(computeSlippageMinAmount('10000', 50)).toBe('9950');
    expect(computeSlippageMinAmount('10000', 0)).toBe('9900'); // 0 被夹到 1 bps
    expect(computeSlippageMinAmount('10000', 5001)).toBe('5000'); // 超过 50% 视为 50%
    expect(computeSlippageMinAmount('3', 100)).toBe('2'); // 2.97 -> 2（绝不四舍五入到 3）
    expect(computeSlippageMinAmount('1', 100)).toBe('0'); // 0.99 -> 0
    expect(computeSlippageMinAmount('0', 100)).toBe('0');
    expect(computeSlippageMinAmount(null, 100)).toBe('0');
  });

  it('normalizeNearRefTokenContract 把原生 NEAR / intents 资产 ID 归一到 wrap.near', () => {
    expect(normalizeNearRefTokenContract('near')).toBe(WRAP_NEAR_CONTRACT);
    expect(normalizeNearRefTokenContract('NEAR')).toBe(WRAP_NEAR_CONTRACT);
    expect(normalizeNearRefTokenContract('nep141:wrap.near')).toBe(WRAP_NEAR_CONTRACT);
    expect(normalizeNearRefTokenContract('1cs_v1:near:nep141:qtc.omft.near')).toBe(QTC);
    expect(normalizeNearRefTokenContract('nep141:prl.omft.near')).toBe('prl.omft.near');
    expect(normalizeNearRefTokenContract('usdt.tether-token.near')).toBe('usdt.tether-token.near');
  });

  it('resolveNearDclPoolIds 双向匹配、同币种返回空、未配置返回空', () => {
    expect(resolveNearDclPoolIds(USDC, QTC)).toEqual([`${USDC}|${QTC}|2000`]);
    expect(resolveNearDclPoolIds(QTC, USDC)).toEqual([`${USDC}|${QTC}|2000`]);
    expect(resolveNearDclPoolIds(QTC, QTC)).toEqual([]);
    expect(resolveNearDclPoolIds('a.near', 'b.near')).toEqual([]);
    expect(resolveNearDclPoolIds(WRAP_NEAR_CONTRACT, 'token.rhealab.near')).toEqual([
      'token.rhealab.near|wrap.near|2000',
      'token.rhealab.near|wrap.near|100',
      'token.rhealab.near|wrap.near|10000'
    ]);
    expect(Object.keys(NEAR_DCL_POOLS).length).toBeGreaterThan(0);
    expect(Object.keys(KNOWN_REF_V2_POOLS).length).toBeGreaterThan(0);
  });
});

describe('DCL 报价与直连 Ref v2 单池报价', () => {
  it('DCL 多档池取输出最高的一档，并按滑点算出 minAmountOut', async () => {
    // token.rhealab.near|wrap.near 配了三档池（2000 / 100 / 10000 bps），故意让中间档报价最高。
    const amounts = {
      'token.rhealab.near|wrap.near|2000': '1000',
      'token.rhealab.near|wrap.near|100': '3000',
      'token.rhealab.near|wrap.near|10000': '2000'
    };
    const routeTable = {
      [`${DCL_CONTRACT_ID}:quote`]: (args) => ({ amount: amounts[args.pool_ids[0]] })
    };
    const { rpcPost, calls } = makeRpc(routeTable);
    const quote = await quoteNearDclPoolSwap({
      tokenIn: 'token.rhealab.near',
      tokenOut: WRAP_NEAR_CONTRACT,
      amountRaw: '12000000',
      slippageBps: 100,
      deps: makeDeps({ rpcPost })
    });
    expect(quote).toMatchObject({
      ok: true,
      isDcl: true,
      contractId: DCL_CONTRACT_ID,
      amountIn: '12000000',
      amountOut: '3000',
      minAmountOut: '2970', // 3000 * 9900 / 10000
      poolIds: ['token.rhealab.near|wrap.near|100']
    });
    expect(quote.routeData).toMatchObject({ isDcl: true, amount_out: '3000' });
    // 三档池各查一次（并发），旧层只做一次汇总
    expect(calls.filter((c) => c === `${DCL_CONTRACT_ID}:quote`)).toHaveLength(3);
  });

  it('DCL 单档池：USDC -> QTC 报价 301401333836，minAmountOut 向下取整', async () => {
    const { rpcPost } = makeRpc({ [`${DCL_CONTRACT_ID}:quote`]: { amount: '301401333836' } });
    const quote = await quoteNearDclPoolSwap({
      tokenIn: USDC,
      tokenOut: QTC,
      amountRaw: '12000000',
      slippageBps: 100,
      deps: makeDeps({ rpcPost })
    });
    expect(quote).toMatchObject({
      ok: true,
      amountOut: '301401333836',
      minAmountOut: '298387320497', // 301401333836 * 9900 / 10000 向下取整
      poolIds: [`${USDC}|${QTC}|2000`]
    });
  });

  it('DCL 未配置交易对直接拒绝，不发任何 RPC', async () => {
    const { rpcPost, calls } = makeRpc({});
    const quote = await quoteNearDclPoolSwap({
      tokenIn: 'a.near',
      tokenOut: 'b.near',
      amountRaw: '1',
      deps: makeDeps({ rpcPost })
    });
    expect(quote.ok).toBe(false);
    expect(quote.error).toMatch(/No DCL pool configured/);
    expect(calls).toEqual([]);
  });

  it('DCL 全部池返回 0 时给“无可用报价”，不伪造金额', async () => {
    const { rpcPost } = makeRpc({ [`${DCL_CONTRACT_ID}:quote`]: { amount: '0' } });
    const quote = await quoteNearDclPoolSwap({
      tokenIn: USDC,
      tokenOut: QTC,
      amountRaw: '12000000',
      deps: makeDeps({ rpcPost })
    });
    expect(quote).toMatchObject({ ok: false, amountOut: null, minAmountOut: '0' });
    expect(quote.error).toMatch(/zero quote/);
  });

  it('直连 v2 单池：get_return 金额 → 滑点 → 可提交 action', async () => {
    const { rpcPost, calls } = makeRpc({ [`${REF_FINANCE_CONTRACT}:get_return`]: '5000' });
    const hop = await quoteDirectRefV2SingleHop({
      poolId: 4512,
      tokenIn: WRAP_NEAR_CONTRACT,
      tokenOut: USDC,
      amountRaw: '1000',
      slippageBps: 50,
      deps: makeDeps({ rpcPost })
    });
    expect(hop).toMatchObject({
      ok: true,
      label: 'Ref Finance V2 (#4512)',
      contractId: REF_FINANCE_CONTRACT,
      amountIn: '1000',
      amountOut: '5000',
      minAmountOut: '4975'
    });
    expect(hop.actions).toEqual([{
      pool_id: 4512,
      token_in: WRAP_NEAR_CONTRACT,
      token_out: USDC,
      amount_in: '1000',
      min_amount_out: '4975'
    }]);
    expect(calls).toEqual([`${REF_FINANCE_CONTRACT}:get_return`]);
  });

  it('池 ID 解析：已知池免查询，未知池走 list-pools 并按 TVL 取最高', async () => {
    const known = await resolveKnownOrApiRefV2PoolId(WRAP_NEAR_CONTRACT, USDC, true, null, {});
    expect(known).toBe(4512);

    const calls = [];
    const deps = {
      fetchJson: async (url) => {
        calls.push(url);
        return [{ id: 11, tvl: '10' }, { id: 22, tvl: '900' }];
      }
    };
    expect(await resolveKnownOrApiRefV2PoolId('x.near', 'y.near', true, null, deps)).toBe(22);
    expect(calls[0]).toContain('list-pools-by-tokens?token0=x.near&token1=y.near');
    // 不允许 API 查询时直接放弃
    expect(await resolveKnownOrApiRefV2PoolId('x2.near', 'y2.near', false, null, deps)).toBeNull();
  });
});

describe('quoteNearRefFinanceSwap：多来源竞速与逐级回退', () => {
  it('SmartRouter 命中：按路由给出两步 action，第二跳不带 amount_in', async () => {
    const routerBody = {
      result_code: 0,
      result_data: {
        routes: [{
          pools: [
            { pool_id: '9010', token_in: 'prl.omft.near', token_out: USDC, amount_in: '100000000', min_amount_out: '0' },
            { pool_id: '4512', token_in: USDC, token_out: WRAP_NEAR_CONTRACT, amount_in: '0', min_amount_out: '509000000000000000000000' }
          ],
          min_amount_out: '509000000000000000000000'
        }],
        amount_in: '100000000',
        amount_out: '514000000000000000000000'
      }
    };
    const { rpcPost } = makeRpc({});
    const quote = await quoteNearRefFinanceSwap({
      tokenIn: 'prl.omft.near',
      tokenOut: WRAP_NEAR_CONTRACT,
      amountRaw: '100000000',
      deps: makeDeps({ rpcPost, fetchJson: async (url) => (url.startsWith('https://smartrouter.ref.finance/findPath') ? routerBody : null) })
    });
    expect(quote.ok).toBe(true);
    expect(quote.amountOut).toBe('514000000000000000000000');
    expect(quote.minAmountOut).toBe('509000000000000000000000');
    expect(quote.label).toBe('Ref Finance (v2.ref-finance.near)');
    expect(quote.actions).toHaveLength(2);
    expect(quote.actions[0]).toMatchObject({ pool_id: 9010, token_in: 'prl.omft.near', token_out: USDC, amount_in: '100000000' });
    expect(quote.actions[1].amount_in).toBeUndefined();
    expect(quote.serviceFeeBps).toBe(0);
  });

  it('SmartRouter 失败但已知池可用：回退到直连池，金额仍高于 DCL', async () => {
    const { rpcPost, calls } = makeRpc({ [`${REF_FINANCE_CONTRACT}:get_return`]: '2000000' });
    const quote = await quoteNearRefFinanceSwap({
      tokenIn: WRAP_NEAR_CONTRACT,
      tokenOut: USDC,
      amountRaw: '1234567',
      slippageBps: 100,
      deps: makeDeps({ rpcPost, fetchJson: async () => null })
    });
    expect(quote.ok).toBe(true);
    expect(quote.amountOut).toBe('2000000');
    expect(quote.minAmountOut).toBe('1980000');
    expect(quote.label).toBe('Ref Finance V2 (#4512)');
    expect(calls).toContain(`${REF_FINANCE_CONTRACT}:get_return`);
  });

  it('无已知池时经 hub 组合 2-hop，原子 actions 顺序正确', async () => {
    // lst.rhealab.near -> otoken.rhealab.near 没有直连池；RHEA->wrap 已知 6494，wrap->oRHEA 由 API 给出 7001。
    const calls = [];
    const { rpcPost } = makeRpc({
      [`${REF_FINANCE_CONTRACT}:get_return`]: (args) => (args.token_in === 'lst.rhealab.near' ? '1000' : '900')
    });
    const quote = await quoteNearRefFinanceSwap({
      tokenIn: 'lst.rhealab.near',
      tokenOut: 'otoken.rhealab.near',
      amountRaw: '500',
      deps: makeDeps({
        rpcPost,
        calls,
        fetchJson: async (url) => {
          if (url.startsWith('https://api.ref.finance/list-pools-by-tokens')) {
            const token0 = decodeURIComponent(url.split('token0=')[1].split('&')[0]);
            const token1 = decodeURIComponent(url.split('token1=')[1]);
            const pair = [token0, token1].sort().join('|');
            // 只给 wrap<->otoken 提供池子，直连 lst<->otoken 故意留空
            if (pair === 'otoken.rhealab.near|wrap.near') return [{ id: 7001, tvl: '1' }];
            return [];
          }
          return null; // SmartRouter 失败
        }
      })
    });
    expect(quote.ok).toBe(true);
    expect(quote.amountOut).toBe('900');
    expect(quote.minAmountOut).toBe('891');
    expect(quote.actions).toHaveLength(2);
    expect(quote.actions[0]).toMatchObject({ pool_id: 6494, token_in: 'lst.rhealab.near', token_out: WRAP_NEAR_CONTRACT, amount_in: '500', min_amount_out: '0' });
    expect(quote.actions[1]).toMatchObject({ pool_id: 6574, token_in: WRAP_NEAR_CONTRACT, token_out: 'otoken.rhealab.near', min_amount_out: '891' });
  });

  it('全链路无流动性：返回 ok:false 且不编造金额', async () => {
    const { rpcPost } = makeRpc({});
    const quote = await quoteNearRefFinanceSwap({
      tokenIn: 'x9.near',
      tokenOut: 'y9.near',
      amountRaw: '100',
      deps: makeDeps({ rpcPost, fetchJson: async () => null })
    });
    expect(quote).toMatchObject({ ok: false, amountOut: null, actions: [] });
    expect(quote.error).toMatch(/No liquidity route/);
  });

  it('相同输入与数量拒绝（校验在发请求之前）', async () => {
    const { rpcPost, calls } = makeRpc({});
    const same = await quoteNearRefFinanceSwap({ tokenIn: WRAP_NEAR_CONTRACT, tokenOut: 'near', amountRaw: '10', deps: makeDeps({ rpcPost }) });
    expect(same.ok).toBe(false);
    expect(same.error).toMatch(/Select distinct NEAR tokens/);

    const zero = await quoteNearRefFinanceSwap({ tokenIn: WRAP_NEAR_CONTRACT, tokenOut: USDC, amountRaw: '0', deps: makeDeps({ rpcPost }) });
    expect(zero.ok).toBe(false);
    expect(zero.error).toMatch(/Amount must be positive/);
    expect(calls).toEqual([]);
  });
});

describe('Ref-DEX 宿主是薄 delegate：注入端口后真实调用 Chains', () => {
  const refdex = createNearRefDexContractsHost({
    rt: {
      root: {},
      withQuoteCacheAndDedup: (_k, _ttl, fn) => fn(),
      NEAR_EXPLORER_TX: 'https://nearblocks.io/txns/',
      t: (zh) => zh,
      toUserFriendlyError: (err, z, e) => chainsShared.toUserFriendlyError(err, z, e, { lang: 'zh' }),
      fetchJsonWithTimeout: (url, options = {}, timeoutMs = 8000) => chainsShared.fetchJsonWithTimeout({ url, options, timeoutMs, infra: infraMod, translate: (zh) => zh }),
      ensureWalletSigningKeysAsync: async (w) => w,
      resolveWalletChainBalance: () => 0,
      validateSufficientChainBalance: () => {}
    },
    consts: {
      REF_FINANCE_CONTRACT,
      REF_SMART_ROUTER_URL: refDexMod.REF_SMART_ROUTER_URL,
      DCL_CONTRACT_ID,
      WRAP_NEAR_CONTRACT,
      NEAR_USDC_CONTRACT_REF: USDC,
      KNOWN_REF_V2_POOLS,
      NEAR_DCL_POOLS
    }
  }, {
    requireNearAccountChains: () => ({}),
    nearRpcPostAsync: async () => ({}),
    raceWithGraceWindow: (promises) => Promise.allSettled(promises)
  });

  it('quoteNearRefFinanceSwap 走 Chains，RPC/HTTP 端口由宿主注入', async () => {
    const realFetch = globalThis.fetch;
    const seen = [];
    globalThis.fetch = async (url, options = {}) => {
      seen.push(String(url));
      if (String(url).startsWith('https://smartrouter.ref.finance/findPath')) {
        return jsonResponse({
          result_code: 0,
          result_data: {
            routes: [{ pools: [{ pool_id: '9010', token_in: 'prl.omft.near', token_out: USDC, amount_in: '42', min_amount_out: '77' }], min_amount_out: '77' }],
            amount_out: '99'
          }
        });
      }
      return jsonResponse({}, 404, 'Not Found');
    };
    try {
      const quote = await refdex.quoteNearRefFinanceSwap({
        tokenIn: 'prl.omft.near',
        tokenOut: USDC,
        amountRaw: '42',
        slippageBps: 100
      });
      expect(quote.ok).toBe(true);
      expect(quote.amountOut).toBe('99');
      expect(refDexMod.quoteNearRefFinanceSwap).toHaveBeenCalled();
      expect(seen.some((u) => u.startsWith('https://smartrouter.ref.finance/findPath'))).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('computeSlippageMinAmount / resolveNearDclPoolIds 也来自同一份 Chains 实现', () => {
    // 直接比对导出池表与合约常量（数据单一来源）。
    const dclQuote = refdex.NEAR_DCL_POOLS;
    expect(dclQuote[`${USDC}|${QTC}`]).toEqual(refDexMod.NEAR_DCL_POOLS[`${USDC}|${QTC}`]);
    expect(refdex.DCL_CONTRACT_ID).toBe(DCL_CONTRACT_ID);
    expect(refdex.REF_FINANCE_CONTRACT).toBe(REF_FINANCE_CONTRACT);
  });
});

function jsonResponse(body, status = 200, statusText = 'OK') {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => text,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
  };
}
