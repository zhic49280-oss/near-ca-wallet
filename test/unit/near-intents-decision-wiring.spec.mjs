// 真实接线测试：Domain 决策在 intents-api / 客户端端口注入下被真实调用（不读源码字符串，只断言运行结果）。
// 1) 080「任意链 → Arc」：Relay vs LI.FI 比价取高、Arc 原生哨兵归一成 USDC、18→6 位换算；
// 2) 040「0 额度直接拒」：校验在发网络请求前完成；
// 3) 045「dry 报价超时预算来自 Domain」：/api/swap/quote 收到 7000ms，净额/手续费由 Domain 拼装。
import { describe, expect, it, vi } from 'vitest';
import * as realInfra from '../../src/infra/index.mjs';
import { createIntentsApi } from '../../src/domain/swap/intents-api.mjs';
import { createNearcomConfidentialClient } from '../../src/domain/swap/intents-confidential-client.mjs';
import { resolveOneClickAssetId } from '../../src/domain/swap/intents-constants.mjs';
import { fromBaseUnits } from '../../src/domain/swap/amounts.mjs';
import * as nearConfidentialChains from '../../src/chains/near/confidential.mjs';

const SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ARC_USDC = '0x3600000000000000000000000000000000000000';
const EVM_USER = '0x1111111111111111111111111111111111111111';

function loadIntents({ requestJson }) {
  return createIntentsApi({
    root: {},
    getInfra: () => ({ ...realInfra, requestJson })
  });
}

describe('080：任意链 → Arc 的双桥比价与 Arc 资产归一（真实调用）', () => {
  it('LI.FI 输出更高时选中 LI.FI；原生哨兵地址按 USDC 处理（6 位）', async () => {
    const requests = [];
    const requestJson = vi.fn(async (url, options = {}) => {
      requests.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null, method: options.method });
      if (String(url).includes('api.relay.link/quote')) {
        return { ok: true, status: 200, data: { details: { currencyOut: { amount: '900000', amountUsd: '0.9' }, currencyIn: { amountUsd: '1.0' } } } };
      }
      if (String(url).includes('li.quest')) {
        return { ok: true, status: 200, data: { estimate: { toAmount: '950000', toAmountUSD: '0.95', fromAmountUSD: '1.0' } } };
      }
      return { ok: false, status: 404, data: null };
    });
    const intents = loadIntents({ requestJson });

    const quote = await intents.quoteCrossChainWithDexRelay({
      fromToken: { blockchain: 'eth', assetId: 'nep141:eth.omft.near', contractAddress: SENTINEL, decimals: 18 },
      // 目标写 Arc 原生哨兵：旧层必须归一成 Arc USDC（6 位），不能当成 18 位代币
      toToken: { blockchain: 'arc', assetId: 'nep141:arc-usdc.omft.near', contractAddress: SENTINEL },
      amountRaw: '1000000000000000000',
      slippageBps: 100,
      evmAddress: EVM_USER,
      recipient: EVM_USER
    });

    expect(quote.ok).toBe(true);
    expect(quote.compositeType).toBe('EVM_TO_ARC_MAINNET');
    expect(quote.amountOut).toBe('950000');
    expect(quote.amountOutFormatted).toBe('0.95');
    expect(quote.comparedPools).toBe(2);
    expect(String(quote.bestSource)).toContain('LI.FI');

    const relayCall = requests.find((r) => r.url.includes('api.relay.link/quote'));
    expect(relayCall.body).toMatchObject({
      originChainId: 1,
      destinationChainId: 5042,
      originCurrency: SENTINEL,
      destinationCurrency: ARC_USDC,
      amount: '1000000000000000000'
    });
    const lifiCall = requests.find((r) => r.url.includes('li.quest'));
    expect(lifiCall.url).toContain(`toToken=${encodeURIComponent(ARC_USDC)}`);
  });

  it('两个桥都失败时如实返回错误（不伪造报价）', async () => {
    const requestJson = vi.fn(async () => ({ ok: false, status: 502, data: { message: 'upstream down' } }));
    const intents = loadIntents({ requestJson });
    const quote = await intents.quoteCrossChainWithDexRelay({
      fromToken: { blockchain: 'eth', assetId: 'nep141:eth.omft.near', contractAddress: SENTINEL, decimals: 18 },
      toToken: { blockchain: 'arc', assetId: 'nep141:arc-usdc.omft.near', contractAddress: ARC_USDC },
      amountRaw: '1000000000000000000',
      evmAddress: EVM_USER,
      recipient: EVM_USER
    });
    expect(quote.ok).toBe(false);
    expect(quote.amountOut).toBeFalsy();
    expect(quote.error).toBeTruthy();
  });
});

describe('040：报价前置校验在发请求前生效（0 额度直接拒）', () => {
  it.each([
    ['0 额度', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '0', recipient: 'alice.near' }],
    ['负数', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '-5', recipient: 'alice.near' }],
    ['缺收款人', { originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '1000' }],
    ['缺资产', { originAsset: '', destinationAsset: 'nep141:b', amountRaw: '1000', recipient: 'alice.near' }]
  ])('%s → ok:false 且零网络请求', async (_name, params) => {
    const requestJson = vi.fn(async () => ({ ok: true, status: 200, data: { quote: { amountOut: '1' } } }));
    const intents = loadIntents({ requestJson });
    const result = await intents.quoteIntentSwapOrWithdraw(params);
    expect(result.ok).toBe(false);
    expect(result.amountOut).toBeNull();
    expect(result.error).toBeTruthy();
    expect(requestJson).not.toHaveBeenCalled();
  });
});

describe('045：dry 报价超时预算来自 Domain（7000ms）+ 净额由 Domain 拼装', () => {
  it('请求带 7000ms 预算，返回净额 997500 / 费 2500', async () => {
    const calls = [];
    const requestJson = vi.fn(async (url, options = {}, timeoutMs) => {
      calls.push({ url: String(url), timeoutMs });
      if (String(url).includes('/api/auth/message')) {
        return { ok: true, status: 200, data: { message: { message: 'login', nonce: new Array(32).fill(7), recipient: 'intents.far' } } };
      }
      if (String(url).includes('/api/auth/authenticate')) {
        return { ok: true, status: 200, data: { accessToken: 'tok', refreshToken: 'ref', expiresAt: Date.now() + 600000 } };
      }
      if (String(url).includes('/api/swap/quote')) {
        return { ok: true, status: 200, data: { ok: { quote: { amountOut: '1000000', amountInUsd: '1.0', amountOutUsd: '1.0' } } } };
      }
      return { ok: false, status: 404, data: {} };
    });
    const signNep413IntentMessageAsync = vi.fn(async () => ({ nonceBase64: 'bn', signature: 'sig', publicKey: 'ed25519:pk' }));
    const client = createNearcomConfidentialClient({
      getChains: () => nearConfidentialChains,
      getCryptoEngine: () => ({ signNep413IntentMessageAsync }),
      fetchJson: (url, options, timeoutMs) => requestJson(url, options, timeoutMs),
      resolveOneClickAssetId,
      resolveTokenDecimals: () => 6,
      fromBaseUnits
    });

    const res = await client.quoteSwap({
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near', decimals: 24 },
      toToken: { blockchain: 'near', assetId: 'nep141:usdc', decimals: 6 },
      amountRaw: '1000000',
      nearImplicitAddress: 'alice.near',
      nearPrivateSeedHex: 'ab',
      nearPublicKey: 'ed25519:pk',
      appFeeBps: 25
    });

    expect(res.ok).toBe(true);
    expect(res.amountOut).toBe('997500');
    expect(res.feeAmountOut).toBe('2500');
    expect(res.amountOutFormatted).toBe('0.9975');
    expect(res.serviceFeeBps).toBe(25);

    const quoteCall = calls.find((c) => c.url.includes('/api/swap/quote'));
    expect(quoteCall.timeoutMs).toBe(7000);
    const authCall = calls.find((c) => c.url.includes('/api/auth/message'));
    expect(authCall.timeoutMs).toBe(8000);
  });
});
