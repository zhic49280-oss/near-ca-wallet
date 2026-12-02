// 旧分片 030/050/060 的薄 delegate 行为测试：证明它们调用的就是唯一实现，且响应与实现本身一致。
// 全部真实调用（假 RPC / 假 HTTP 只替换网络，不替换算法），不读源码文本。
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import * as refDexChains from '../../src/chains/near/ref-dex.mjs';
import { parseNearSmartRouterData, buildNearSmartRouterUrl, quoteNearSmartRouterPath } from '../../src/domain/swap/near-smart-router.mjs';
import { pickBestNearPairQuote } from '../../src/domain/swap/near-pair.mjs';

const require = createRequire(import.meta.url);
const surface = require('../../src/app-bundle.js');
const intents = surface.intents;
// 本测试的错误文案断言为英文：显式把语言设为 en（浏览器同款读取路径 NearCAState.lang）。
surface.state.lang = 'en';
// 旧分片在 Node 里走 require 拿 Chains/Domain 实现；这里用同一条 require 缓存取实例，才能断言“同一份对象”。
const refDexViaRequire = require('../../src/chains/near/ref-dex.mjs');

const USDC = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
const QTC = 'qtc.omft.near';
const DCL_PAIR = `${USDC}|${QTC}`;
const DCL_POOL = `${DCL_PAIR}|2000`;
const BASE_URL = 'https://smartrouter.ref.finance/findPath';

const jsonBytes = (value) => Array.from(new TextEncoder().encode(JSON.stringify(value)));

/** 假 NEAR 节点：只认 DCL 合约的 quote 调用。 */
function makeRpcPost() {
  return async (payload) => {
    const params = payload.params || {};
    if (params.account_id === 'dclv2.ref-labs.near' && params.method_name === 'quote') {
      return { jsonrpc: '2.0', id: payload.id, result: { result: jsonBytes({ amount: '301401333836', tag: null }) } };
    }
    return { jsonrpc: '2.0', id: payload.id, result: { result: jsonBytes(null) } };
  };
}

/** 给旧分片用的全局 fetch 桩（infra.requestJson 走 globalThis.fetch）。 */
function stubFetch(handler) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const body = handler(String(url), opts) || {};
    return {
      ok: body.status === undefined || body.status < 400,
      status: body.status || 200,
      statusText: 'OK',
      text: async () => JSON.stringify(body.data === undefined ? {} : body.data)
    };
  };
  vi.stubGlobal('fetch', fn);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('030：DCL 池表与报价只有 Chains 一份实现', () => {
  it('NEAR_DCL_POOLS 逐键指向 Chains 的同一对象（不是第二份副本）', () => {
    // 产物与测试各自一份 ESM 实例（跨加载器不能比对象身份）：逐值相等 + 两个旧出口同引用。
    expect(intents.NEAR_DCL_POOLS[DCL_PAIR]).toEqual(refDexViaRequire.NEAR_DCL_POOLS[DCL_PAIR]);
    expect(intents.NEAR_DCL_POOLS[DCL_PAIR]).toBe(surface.contracts.NEAR_DCL_POOLS[DCL_PAIR]);
    expect(intents.NEAR_DCL_POOLS[DCL_PAIR]).toEqual(refDexChains.NEAR_DCL_POOLS[DCL_PAIR]);
    expect(Object.keys(intents.NEAR_DCL_POOLS).sort()).toEqual(Object.keys(refDexChains.NEAR_DCL_POOLS).sort());
    expect(refDexChains.NEAR_DCL_POOLS[DCL_PAIR]).toEqual([DCL_POOL]);
  });

  it('quoteNearDclPoolSwap 响应与直接调用 Chains 逐字段一致', async () => {
    const direct = await refDexChains.quoteNearDclPoolSwap({
      tokenIn: USDC, tokenOut: QTC, amountRaw: '12000000', slippageBps: 100,
      deps: { rpcPost: makeRpcPost(), translate: (zh, en) => en }
    });
    stubFetch(() => ({ data: { jsonrpc: '2.0', result: { result: jsonBytes({ amount: '301401333836', tag: null }) } } }));
    const delegated = await intents.quoteNearDclPoolSwap({
      tokenIn: USDC, tokenOut: QTC, amountRaw: '12000000', slippageBps: 100
    });

    expect(delegated.ok).toBe(true);
    expect(delegated.isDcl).toBe(true);
    expect(delegated.amountOut).toBe('301401333836');
    expect(delegated.minAmountOut).toBe('298387320497');
    expect(delegated.poolIds).toEqual([DCL_POOL]);
    expect(delegated.serviceFeeBps).toBe(0);
    for (const key of ['ok', 'isDcl', 'dclContract', 'amountOut', 'minAmountOut', 'poolIds', 'serviceFeeBps', 'actions', 'label', 'routeSource']) {
      expect(delegated[key], `字段 ${key} 必须与 Chains 一致`).toEqual(direct[key]);
    }
  });

  it('未配置 DCL 池的交易对不会伪造报价', async () => {
    const res = await intents.quoteNearDclPoolSwap({ tokenIn: USDC, tokenOut: 'unknown.near', amountRaw: '1000' });
    expect(res.ok).toBe(false);
    expect(res.amountOut).toBeNull();
    expect(res.minAmountOut).toBe('0');
    expect(res.poolIds).toEqual([]);
  });
});

describe('030：SmartRouter 报价委托 Domain（唯一一份解析/回退）', () => {
  const smartRouterOk = {
    result_code: 0,
    result_data: {
      amount_out: '5000000000000000000000000',
      routes: [{ min_amount_out: '4900000000000000000000000', pools: [{ pool_id: 9010, token_in: 'prl.omft.near', token_out: 'wrap.near', amount_in: '10000000000', min_amount_out: '4900000000000000000000000' }] }]
    }
  };

  it('PRL→NEAR 走 SmartRouter 时，URL 与解析结果都来自身份唯一的那份实现', async () => {
    const calls = stubFetch(() => ({ data: smartRouterOk }));
    const res = await intents.quoteCompositePrlSwap({
      originAsset: intents.PRL_NEAR_ASSET_ID,
      destinationAsset: 'nep141:wrap.near',
      amountRaw: '10000000000',
      slippageBps: 100,
      recipient: 'alice.near',
      refundTo: 'alice.near',
      nearAccountId: 'alice.near'
    });
    const expected = parseNearSmartRouterData(smartRouterOk);
    const smartCalls = calls.filter((c) => c.url.startsWith(BASE_URL));
    expect(smartCalls[0].url).toBe(
      buildNearSmartRouterUrl({ baseUrl: BASE_URL, amountRaw: '10000000000', tokenIn: 'prl.omft.near', tokenOut: 'wrap.near', slippageBps: 100 })
    );
    expect(res.ok).toBe(true);
    expect(res.compositeType).toBe('PRL_TO_NEAR_REF');
    expect(res.amountOut).toBe(expected.amountOut);
    expect(res.refQuote.actions).toEqual(expected.actions);
    expect(res.refQuote.minAmountOut).toBe(expected.minAmountOut);
    expect(res.refQuote.serviceFeeBps).toBe(0);
    // 24 位精度的 wNEAR 展示金额来自 Infra 的资产精度表（NEAR_ASSET_DECIMALS）
    expect(res.amountOutFormatted).toBe('5');
  });
});

describe('050：NEAR 同链比价委托 Domain（唯一一份归一/排序）', () => {
  it('只有 Ref 有价时按 Domain 规则归一金额与费率', async () => {
    const contracts = globalThis.NearCAContracts || require('../../src/app-bundle.js').contracts;
    const original = contracts.quoteNearRefFinanceSwap;
    const originalDcl = contracts.quoteNearDclPoolSwap;
    contracts.quoteNearRefFinanceSwap = async () => ({ ok: true, amountOut: '9900', serviceFeeBps: 0, routeSource: 'Ref Finance' });
    contracts.quoteNearDclPoolSwap = async () => ({ ok: false, error: 'no dcl' });
    stubFetch(() => ({ status: 404, data: {} }));
    try {
      const res = await intents.quoteBestNearPairSwap({
        fromToken: { assetId: `nep141:${USDC}`, contractAddress: USDC, decimals: 6, blockchain: 'near' },
        toToken: { assetId: 'nep141:wrap.near', contractAddress: 'wrap.near', decimals: 24, blockchain: 'near' },
        amountRaw: '12000000',
        slippageBps: 100,
        recipient: 'alice.near',
        nearAccountId: 'alice.near'
      });
      const expected = pickBestNearPairQuote({
        outDecimals: 24,
        entries: [{ source: 'Ref Finance V2', quote: { ok: true, amountOut: '9900', serviceFeeBps: 0, routeSource: 'Ref Finance' }, defaultFeeBps: 0 }]
      });
      expect(res.ok).toBe(true);
      expect(res.bestSource).toBe('Ref Finance V2');
      expect(res.amountOut).toBe('9900');
      expect(res.amountOutFormatted).toBe(expected.best.payload.amountOutFormatted);
      expect(res.amountOutFormatted).toBe('0.0000000000000000000099');
      expect(res.serviceFeeBps).toBe(0);
      expect(res.comparedRoutesCount).toBe(1);
      expect(res.routeLabel).toBe('Ref Finance V2');
    } finally {
      contracts.quoteNearRefFinanceSwap = original;
      contracts.quoteNearDclPoolSwap = originalDcl;
    }
  });
});

describe('060：桥接报价走 Infra 的请求/响应归一', () => {
  it('Relay 请求体与端点来自 Infra，响应金额直接可用', async () => {
    const calls = stubFetch(() => ({
      data: { details: { currencyIn: { amountUsd: '10' }, currencyOut: { amount: '498500', amountFormatted: '0.4985' } }, steps: [] }
    }));
    const res = await intents.quoteRelayBridge({
      user: '0x1111111111111111111111111111111111111111',
      recipient: '0x2222222222222222222222222222222222222222',
      originChainId: 8453,
      destinationChainId: 5042,
      originCurrency: intents.BASE_USDC_EVM,
      destinationCurrency: intents.ARC_USDC_CONTRACT,
      amount: '500000',
      slippageBps: 100
    });
    expect(calls[0].url).toBe('https://api.relay.link/quote');
    expect(JSON.parse(calls[0].opts.body)).toEqual({
      user: '0x1111111111111111111111111111111111111111',
      recipient: '0x2222222222222222222222222222222222222222',
      originChainId: 8453,
      destinationChainId: 5042,
      originCurrency: intents.BASE_USDC_EVM,
      destinationCurrency: intents.ARC_USDC_CONTRACT,
      amount: '500000',
      tradeType: 'EXACT_INPUT',
      slippageTolerance: '100'
    });
    expect(res).toMatchObject({ ok: true, provider: 'Relay', amountOut: '498500', amountOutFormatted: '0.4985', amountInUsd: '10' });
  });

  it('缺少有效 EVM 地址时不发请求', async () => {
    const calls = stubFetch(() => ({ data: {} }));
    const res = await intents.quoteRelayBridge({ user: 'alice.near', recipient: '' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Valid EVM address/);
    expect(calls).toHaveLength(0);
  });

  it('LI.FI 报价 URL 由 Infra 拼接，失败时带状态码', async () => {
    const calls = stubFetch(() => ({ status: 502, data: {} }));
    const res = await intents.quoteLifiBridge({
      fromChain: 8453, toChain: 5042,
      fromToken: intents.BASE_USDC_EVM, toToken: intents.ARC_USDC_CONTRACT,
      fromAmount: '500000',
      fromAddress: '0x1111111111111111111111111111111111111111',
      toAddress: '0x2222222222222222222222222222222222222222'
    });
    expect(calls[0].url).toContain('https://li.quest/v1/quote?fromChain=8453&toChain=5042');
    expect(res).toEqual({ ok: false, error: 'LI.FI HTTP 502' });
  });

  it('桥表常量从 Infra 透出（080/090 依赖的引用未变）', () => {
    expect(intents.BASE_USDC_EVM).toBe('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
    expect(intents.BASE_USDC_1CLICK_ID).toBe('nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near');
    expect(intents.ARC_USDC_CONTRACT).toBe('0x3600000000000000000000000000000000000000');
  });
});

describe('浏览器桥接：旧分片取到的就是 Domain/Chains 的同一份实现', () => {
  it('NearCAExecution.nearPair / .nearSmartRouter 指向模块导出本身', async () => {
    await import('../../src/domain/swap/index.mjs');
    const host = globalThis.NearCAExecution || {};
    expect(host.nearPair).toBeTruthy();
    expect(host.nearPair.pickBestNearPairQuote).toBe(pickBestNearPairQuote);
    expect(host.nearPair.formatBaseUnitsExact).toBeTypeOf('function');
    expect(host.nearSmartRouter.quoteNearSmartRouterPath).toBe(quoteNearSmartRouterPath);
    expect(host.nearSmartRouter.parseNearSmartRouterData).toBe(parseNearSmartRouterData);
    // 既有 Chains 桥接不能被本次新增覆盖
    expect(host.nearRefDex.quoteNearDclPoolSwap).toBe(refDexChains.quoteNearDclPoolSwap);
  });

  it('桥接里没有钱包/私钥字段（只发布函数与常量）', async () => {
    await import('../../src/domain/swap/index.mjs');
    const forbidden = new Set(['privateKey', 'nearPrivateKey', 'mnemonic', 'wallet', 'secretKey', 'seed', 'nearPrivateSeedHex']);
    for (const name of ['nearPair', 'nearSmartRouter']) {
      for (const key of Object.keys(globalThis.NearCAExecution[name] || {})) {
        expect(forbidden.has(key), `${name}.${key} 不应出现在桥接里`).toBe(false);
      }
    }
  });
});
