// Infra 层 · 桥接目录（src/infra/bridges.mjs）真实行为测试。
// 端点/链 id/资产映射是已知答案；请求体与请求 URL 逐字段比对；响应归一用真实接口形状的样例。
import { describe, it, expect } from 'vitest';
import {
  ARC_BRIDGE_EVM_CHAINS,
  ARC_USDC_CONTRACT,
  BASE_USDC_1CLICK_ID,
  BASE_USDC_EVM,
  BRIDGE_ASSETS,
  BRIDGE_PROVIDERS,
  buildLifiQuoteRequest,
  buildRelayQuoteRequest,
  isValidBridgeEvmAddress,
  listBridgeProviders,
  normalizeBridgeAddresses,
  parseLifiQuoteResponse,
  parseRelayQuoteResponse
} from '../../src/infra/bridges.mjs';

const USER = '0x1111111111111111111111111111111111111111';
const RECIPIENT = '0x2222222222222222222222222222222222222222';

describe('桥表（已知答案）', () => {
  it('EVM 链 id 与官方一致', () => {
    expect(ARC_BRIDGE_EVM_CHAINS).toEqual({ eth: 1, base: 8453, arb: 42161, bsc: 56, arc: 5042 });
    expect(Object.isFrozen(ARC_BRIDGE_EVM_CHAINS)).toBe(true);
  });

  it('USDC 资产映射两端成对出现', () => {
    expect(BASE_USDC_EVM).toBe('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
    expect(BASE_USDC_1CLICK_ID).toBe('nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near');
    expect(ARC_USDC_CONTRACT).toBe('0x3600000000000000000000000000000000000000');
    expect(BRIDGE_ASSETS['base:usdc'].evm).toBe(BASE_USDC_EVM);
    expect(BRIDGE_ASSETS['base:usdc'].intents).toBe(BASE_USDC_1CLICK_ID);
    expect(BRIDGE_ASSETS['base:usdc'].decimals).toBe(6);
    expect(BRIDGE_ASSETS['arc:usdc'].evm).toBe(ARC_USDC_CONTRACT);
  });

  it('可选桥列表只有 relay / lifi，端点写死在同一处', () => {
    expect(listBridgeProviders()).toEqual(['relay', 'lifi']);
    expect(BRIDGE_PROVIDERS.relay.quoteUrl).toBe('https://api.relay.link/quote');
    expect(BRIDGE_PROVIDERS.relay.method).toBe('POST');
    expect(BRIDGE_PROVIDERS.lifi.quoteUrl).toBe('https://li.quest/v1');
    expect(BRIDGE_PROVIDERS.lifi.method).toBe('GET');
  });
});

describe('地址归一', () => {
  it('0x + 40 位十六进制才有效', () => {
    expect(isValidBridgeEvmAddress(USER)).toBe(true);
    expect(isValidBridgeEvmAddress('')).toBe(false);
    expect(isValidBridgeEvmAddress('0x1234')).toBe(false);
    expect(isValidBridgeEvmAddress('alice.near')).toBe(false);
  });

  it('缺失的一端回落到另一端；两端都无效则失败', () => {
    expect(normalizeBridgeAddresses({ user: USER })).toEqual({ ok: true, from: USER, to: USER });
    expect(normalizeBridgeAddresses({ user: 'bad', recipient: RECIPIENT })).toEqual({ ok: true, from: RECIPIENT, to: RECIPIENT });
    expect(normalizeBridgeAddresses({ user: USER, recipient: RECIPIENT })).toEqual({ ok: true, from: USER, to: RECIPIENT });
    expect(normalizeBridgeAddresses({ user: 'bad', recipient: 'worse' })).toEqual({ ok: false, reason: 'INVALID_ADDRESS', from: null, to: null });
  });
});

describe('Relay 请求归一', () => {
  it('EXACT_INPUT 请求体逐字段正确，滑点四舍五入成字符串', () => {
    const built = buildRelayQuoteRequest({
      user: USER,
      recipient: RECIPIENT,
      originChainId: 8453,
      destinationChainId: 5042,
      originCurrency: BASE_USDC_EVM,
      destinationCurrency: ARC_USDC_CONTRACT,
      amount: '500000',
      slippageBps: 100.4
    });
    expect(built.ok).toBe(true);
    expect(built.url).toBe('https://api.relay.link/quote');
    expect(built.body).toEqual({
      user: USER,
      recipient: RECIPIENT,
      originChainId: 8453,
      destinationChainId: 5042,
      originCurrency: BASE_USDC_EVM,
      destinationCurrency: ARC_USDC_CONTRACT,
      amount: '500000',
      tradeType: 'EXACT_INPUT',
      slippageTolerance: '100'
    });
  });

  it('滑点为 0 时不带 slippageTolerance；地址无效直接失败', () => {
    const built = buildRelayQuoteRequest({
      user: USER, recipient: USER, originChainId: 1, destinationChainId: 5042,
      originCurrency: BASE_USDC_EVM, destinationCurrency: ARC_USDC_CONTRACT, amount: 1, slippageBps: 0
    });
    expect(built.body.slippageTolerance).toBeUndefined();
    expect(built.body.amount).toBe('1');

    expect(buildRelayQuoteRequest({ user: 'nope', recipient: 'nope' })).toMatchObject({ ok: false, reason: 'INVALID_ADDRESS' });
  });
});

describe('LI.FI 请求归一', () => {
  it('URL 参数顺序、编码与滑点比例正确（已知答案）', () => {
    const built = buildLifiQuoteRequest({
      fromChain: 8453,
      toChain: 5042,
      fromToken: BASE_USDC_EVM,
      toToken: ARC_USDC_CONTRACT,
      fromAmount: '500000',
      fromAddress: USER,
      toAddress: RECIPIENT,
      slippageBps: 100
    });
    expect(built.ok).toBe(true);
    expect(built.url).toBe(
      'https://li.quest/v1/quote?fromChain=8453&toChain=5042'
      + `&fromToken=${encodeURIComponent(BASE_USDC_EVM)}`
      + `&toToken=${encodeURIComponent(ARC_USDC_CONTRACT)}`
      + '&fromAmount=500000'
      + `&fromAddress=${USER}&toAddress=${RECIPIENT}&slippage=0.0100`
    );
  });

  it('toAddress 缺失时回落到 fromAddress；两端都无效则失败', () => {
    const built = buildLifiQuoteRequest({ fromChain: 1, toChain: 5042, fromToken: 'a', toToken: 'b', fromAmount: '1', fromAddress: USER });
    expect(built.url).toContain(`&toAddress=${USER}&`);
    expect(buildLifiQuoteRequest({ fromChain: 1, toChain: 5042, fromToken: 'a', toToken: 'b', fromAmount: '1' }))
      .toMatchObject({ ok: false, reason: 'INVALID_ADDRESS' });
  });
});

describe('响应归一', () => {
  it('Relay：成功时输出金额是最小单位字符串，USD 字段转字符串', () => {
    const parsed = parseRelayQuoteResponse({
      ok: true,
      status: 200,
      data: {
        details: {
          currencyIn: { amountUsd: '12.34' },
          currencyOut: { amount: 500000, amountFormatted: '0.5', amountUsd: '12.30' }
        },
        steps: [{ id: 'deposit' }]
      }
    });
    expect(parsed).toMatchObject({
      ok: true,
      provider: 'Relay',
      amountOut: '500000',
      amountOutFormatted: '0.5',
      amountInUsd: '12.34',
      amountOutUsd: '12.30',
      steps: [{ id: 'deposit' }]
    });
  });

  it('Relay：零输出 / 非整数输出 / HTTP 失败都返回 ok:false 且带状态码', () => {
    expect(parseRelayQuoteResponse({ ok: true, status: 200, data: { details: { currencyOut: { amount: '0' } } } }))
      .toEqual({ ok: false, error: 'Relay HTTP 200' });
    expect(parseRelayQuoteResponse({ ok: true, status: 200, data: { details: { currencyOut: { amount: '1.5' } } } }))
      .toEqual({ ok: false, error: 'Relay HTTP 200' });
    expect(parseRelayQuoteResponse({ ok: false, status: 500, data: { message: 'insufficient liquidity' } }))
      .toEqual({ ok: false, error: 'insufficient liquidity' });
  });

  it('LI.FI：成功与失败归一', () => {
    const parsed = parseLifiQuoteResponse({
      ok: true,
      status: 200,
      data: {
        estimate: { toAmount: '498000', fromAmountUSD: '12.34', toAmountUSD: '12.30' },
        transactionRequest: { to: '0xdead' }
      }
    });
    expect(parsed).toMatchObject({
      ok: true,
      provider: 'LI.FI',
      amountOut: '498000',
      amountInUsd: '12.34',
      amountOutUsd: '12.30',
      transactionRequest: { to: '0xdead' }
    });
    expect(parseLifiQuoteResponse({ ok: true, status: 200, data: { estimate: { toAmount: '0' } } }))
      .toEqual({ ok: false, error: 'LI.FI HTTP 200' });
    expect(parseLifiQuoteResponse({ ok: false, status: 400, data: {} })).toEqual({ ok: false, error: 'LI.FI HTTP 400' });
  });
});
