import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  EVM_NATIVE_1CLICK_MAP,
  INTENTS_EVM_NATIVE_SENTINEL,
  NEAR_USDC_ASSET_ID,
  NEAR_USDC_CONTRACT,
  PRL_NEAR_ASSET_ID,
  PRL_NEAR_CONTRACT,
  PRL_PEARL_ASSET_ID,
  QTC_NEAR_ASSET_ID,
  SOL_1CLICK_ASSET_ID,
  SOL_NATIVE_WSOL,
  extractNearTokenContract,
  isPrlAssetId,
  resolveOneClickAssetId
} from '../../src/domain/swap/intents-constants.mjs';
import {
  createNearRpcClient,
  fetchIntentsUnifiedBalancesClient,
  fetchNearNativeBalanceClient,
  fetchNearNep141BalancesClient
} from '../../src/domain/swap/intents-tokens-utils.mjs';
import {
  fetchNearTokenMetadataOnChainClient,
  searchJupiterTokensV2Client
} from '../../src/domain/swap/intents-tokens-meta.mjs';
import {
  quoteIntentSwapOrWithdrawClient,
  quoteRawOneClickClient,
  requestCrossChainDepositAddressClient
} from '../../src/domain/swap/intents-oneclick-client.mjs';
import { quoteCompositePrlSwapClient } from '../../src/domain/swap/intents-prl-client.mjs';
import { quoteBestNearPairSwapClient } from '../../src/domain/swap/intents-near-pair-client.mjs';
import {
  quoteCrossChainWithDexRelayCached,
  quoteSmartHubRouteClient
} from '../../src/domain/swap/intents-smarthub-client.mjs';
import {
  compareEvmBridgesClient,
  quoteLifiBridgeClient,
  quoteRelayBridgeClient,
  quoteRelayFromArcClient,
  quoteRelayToArcClient
} from '../../src/domain/swap/intents-bridge-client.mjs';
import {
  execQuoteCrossChainWithDexRelayClient,
  quoteCrossChainWithDexRelayLegacyClient
} from '../../src/domain/swap/intents-relay-client.mjs';
import {
  fetchSwapOrderStatusClient,
  signAndPublishNep413IntentClient,
  submitExternalDepositTxHashClient
} from '../../src/domain/swap/intents-relay-publish.mjs';
import { createNearcomConfidentialClient } from '../../src/domain/swap/intents-confidential-client.mjs';
import * as relayDomain from '../../src/domain/swap/relay.mjs';
import * as relayExecDomain from '../../src/domain/swap/relay-exec.mjs';
import * as confidentialDomain from '../../src/domain/swap/confidential.mjs';
import * as nearConfidentialChains from '../../src/chains/near/confidential.mjs';

const require = createRequire(import.meta.url);
const jsonBytes = (val) => Array.from(new TextEncoder().encode(JSON.stringify(val)));
const fromBaseUnits = (raw, dec = 0) => {
  const s = String(raw || '0');
  if (!/^\d+$/.test(s) || /^0+$/.test(s)) return '0';
  if (dec === 0) return s;
  const p = s.padStart(dec + 1, '0');
  const i = p.length - dec;
  const frac = p.slice(i).replace(/0+$/, '');
  return frac ? `${p.slice(0, i)}.${frac}` : p.slice(0, i);
};

afterEach(() => {
  delete globalThis.NearCAExecution;
  delete globalThis.NearCAInfra;
  delete globalThis.NearCAFramework;
});

describe('intents-constants: 资产与合约纯解析', () => {
  it('PRL 识别、NEAR 合约提取与 1Click 资产映射', () => {
    expect(isPrlAssetId(PRL_PEARL_ASSET_ID)).toBe(true);
    expect(isPrlAssetId(PRL_NEAR_ASSET_ID)).toBe(true);
    expect(isPrlAssetId('nep141:wrap.near')).toBe(false);

    expect(extractNearTokenContract(PRL_NEAR_ASSET_ID)).toBe(PRL_NEAR_CONTRACT);
    expect(extractNearTokenContract('nep141:wrap.near')).toBe('wrap.near');
    expect(extractNearTokenContract('nep141:eth.omft.near')).toBeNull();
    expect(extractNearTokenContract('1cs_v1:near:nep141:rhea.tkn.near')).toBe('rhea.tkn.near');

    expect(resolveOneClickAssetId({ blockchain: 'eth', contractAddress: INTENTS_EVM_NATIVE_SENTINEL, symbol: 'ETH' })).toBe(EVM_NATIVE_1CLICK_MAP.eth);
    expect(resolveOneClickAssetId(
      { blockchain: 'base', contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC' },
      'base',
      { cachedTokens: [{ blockchain: 'base', contractAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', assetId: 'nep141:base-usdc.omft.near', symbol: 'USDC' }] }
    )).toBe('nep141:base-usdc.omft.near');
  });
});

describe('intents-tokens-utils & meta: NEAR RPC 余额与 Jupiter 搜索', () => {
  it('fetchNearNativeBalanceClient 正常返回、UNKNOWN_ACCOUNT 归零、异常返回 null', async () => {
    const rpc = vi.fn(async (payload) => {
      const id = payload.params.account_id;
      if (id === 'alice.near') return { ok: true, data: { result: { amount: '1500000000000000000000000' } } };
      if (id === 'missing.near') return { ok: true, data: { error: { cause: { name: 'UNKNOWN_ACCOUNT' } } } };
      return { ok: false, data: null };
    });
    const isUnknown = (err) => Boolean(err && err.cause && err.cause.name === 'UNKNOWN_ACCOUNT');
    expect(await fetchNearNativeBalanceClient({ nearAccountId: 'alice.near', nearRpcQuery: rpc, isUnknownNearAccount: isUnknown, fromBaseUnits })).toBe(1.5);
    expect(await fetchNearNativeBalanceClient({ nearAccountId: 'missing.near', nearRpcQuery: rpc, isUnknownNearAccount: isUnknown, fromBaseUnits })).toBe(0);
    expect(await fetchNearNativeBalanceClient({ nearAccountId: 'err.near', nearRpcQuery: rpc, isUnknownNearAccount: isUnknown, fromBaseUnits })).toBeNull();
  });

  it('fetchNearNep141BalancesClient 走 FastNear /ft 并映射别名与未知动态代币', async () => {
    const fetchJson = vi.fn(async () => ({
      ok: true,
      data: {
        tokens: [
          { contract_id: 'wrap.near', balance: '2000000000000000000000000' },
          { contract_id: 'dyn.near', balance: '500000' },
          { contract_id: 'spam.near', balance: '100' }
        ]
      }
    }));
    const nearRpcQuery = vi.fn(async (payload) => {
      if (payload.params.account_id === 'dyn.near') {
        return { ok: true, data: { result: { result: jsonBytes({ symbol: 'DYN', decimals: 6, name: 'Dynamic', icon: 'https://img.test/dyn.png' }) } } };
      }
      if (payload.params.account_id === 'spam.near') {
        return { ok: true, data: { result: { result: jsonBytes({ symbol: 'DEPRECATED_SPAM', decimals: 6, name: 'Old' }) } } };
      }
      return { ok: true, data: { result: { result: jsonBytes('0') } } };
    });
    const defaultContracts = { wnear: 'wrap.near', usdt: 'usdt.tether-token.near', usdc: NEAR_USDC_CONTRACT };
    const res = await fetchNearNep141BalancesClient({
      nearAccountId: 'alice.near',
      contractsMap: defaultContracts,
      defaultContracts,
      fetchJson,
      nearRpcQuery,
      isUnknownNearAccount: () => false,
      normalizeContractsInput: () => ({ 'wrap.near': 24, 'usdt.tether-token.near': 6, [NEAR_USDC_CONTRACT]: 6 }),
      isExcludedAutoContract: () => false,
      fromBaseUnits,
      resolveTokenDecimals: () => 6,
      registry: { sanitizeImageUrl: (u) => u },
      metaCache: new Map()
    });
    expect(res['wrap.near']).toEqual({ raw: '2000000000000000000000000', formatted: 2 });
    expect(res.wnear).toEqual(res['wrap.near']);
    expect(res['dyn.near']).toMatchObject({ raw: '500000', formatted: 0.5, symbol: 'DYN', icon: 'https://img.test/dyn.png' });
    expect(res['spam.near']).toBeUndefined();
  });

  it('fetchIntentsUnifiedBalancesClient 解码 mt_batch_balance_of', async () => {
    const nearRpcQuery = vi.fn(async () => ({ ok: true, data: { result: { result: jsonBytes(['1500000', '2000000000000000000000000']) } } }));
    const res = await fetchIntentsUnifiedBalancesClient({
      nearAccountId: 'alice.near',
      assetIds: [NEAR_USDC_ASSET_ID, 'nep141:wrap.near'],
      nearRpcQuery,
      fromBaseUnits,
      resolveTokenDecimals: (id) => (id === NEAR_USDC_ASSET_ID ? 6 : 24)
    });
    expect(res[NEAR_USDC_ASSET_ID]).toEqual({ raw: '1500000', formatted: 1.5 });
    expect(res['nep141:wrap.near']).toEqual({ raw: '2000000000000000000000000', formatted: 2 });
  });

  it('searchJupiterTokensV2Client 归类 xStocks 并注册动态图标', async () => {
    const registerDynamicTokenIcons = vi.fn();
    const res = await searchJupiterTokensV2Client({
      query: 'NVDAx',
      fetchJson: async () => ({
        ok: true,
        data: [{ id: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', symbol: 'NVDAx', name: 'NVIDIA xStock', decimals: 8, usdPrice: '140.5', icon: 'https://img.test/nvda.png' }]
      }),
      registry: { sanitizeImageUrl: (u) => u, registerDynamicTokenIcons }
    });
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ symbol: 'NVDAx', category: 'xstock', networkName: 'Solana (xStocks)', price: 140.5 });
    expect(registerDynamicTokenIcons).toHaveBeenCalledWith({ NVDAx: 'https://img.test/nvda.png' }, {});
  });

  it('createNearRpcClient 按池顺序调用并在未知账户时直接返回', async () => {
    const realInfra = require('../../src/app-bundle.js').infra;
    const fetchJson = vi.fn(async () => ({ ok: true, data: { result: { amount: '100' } } }));
    const client = createNearRpcClient({
      endpoints: ['https://rpc.test'],
      getInfra: () => realInfra,
      fetchJson,
      makeAbortError: () => new Error('aborted')
    });
    const resp = await client.queryWithFallback({ method: 'query' }, 2000);
    expect(resp.ok).toBe(true);
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it('fetchNearTokenMetadataOnChainClient 命中缓存不重复 RPC', async () => {
    const cache = new Map();
    const rpc = vi.fn(async () => ({ ok: true, data: { result: { result: jsonBytes({ symbol: 'RHEA', decimals: 18, name: 'Rhea', icon: 'https://rhea.test/i.png' }) } } }));
    const first = await fetchNearTokenMetadataOnChainClient({ contractId: 'rhea.near', nearRpcQuery: rpc, registry: { sanitizeImageUrl: (u) => u }, cache });
    const second = await fetchNearTokenMetadataOnChainClient({ contractId: 'rhea.near', nearRpcQuery: rpc, registry: { sanitizeImageUrl: (u) => u }, cache });
    expect(first).toEqual(second);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe('intents-oneclick & intents-prl: 存款地址与 PRL 组合路由', () => {
  it('requestCrossChainDepositAddressClient 缺账户拒发请求、成功返回格式化最低额', async () => {
    const missing = await requestCrossChainDepositAddressClient({ nearAccountId: '' }, { fetchJson: vi.fn() });
    expect(missing.ok).toBe(false);

    const ok = await requestCrossChainDepositAddressClient(
      { originAsset: 'nep141:qtc.omft.near', destinationAsset: QTC_NEAR_ASSET_ID, amountRaw: '1000000000000', nearAccountId: 'alice.near' },
      {
        fetchJson: async () => ({ ok: true, data: { quote: { depositAddress: 'qtc-dep-1', minAmountInFormatted: '1.0', deadline: '2030-01-01T00:00:00Z' } } }),
        fromBaseUnits,
        resolveTokenDecimals: () => 12
      }
    );
    expect(ok).toMatchObject({ ok: true, depositAddress: 'qtc-dep-1', minAmountInFormatted: '1.0' });
  });

  it('quoteCompositePrlSwapClient: PRL(Pearl) -> QTC(NEAR) 并发比价 DCL vs 1Click 选更高输出', async () => {
    const quoteRawOneClick = vi.fn(async ({ originAsset, destinationAsset }) => {
      if (originAsset === PRL_PEARL_ASSET_ID && destinationAsset === PRL_NEAR_ASSET_ID) {
        return { ok: true, amountOut: '100000000', amountInUsd: '2.0' };
      }
      if (originAsset === NEAR_USDC_ASSET_ID && destinationAsset === QTC_NEAR_ASSET_ID) {
        return { ok: true, amountOut: '500000000000', amountOutFormatted: '0.5' };
      }
      return { ok: false };
    });
    const quoteRefSmartRouterPath = vi.fn(async ({ tokenOut }) => (
      tokenOut === NEAR_USDC_CONTRACT
        ? { ok: true, amountOut: '2000000' }
        : { ok: false, amountOut: null }
    ));
    const quoteNearDclPoolSwap = vi.fn(async () => ({ ok: true, amountOut: '650000000000', isDcl: true }));

    const res = await quoteCompositePrlSwapClient(
      { originAsset: PRL_PEARL_ASSET_ID, destinationAsset: QTC_NEAR_ASSET_ID, amountRaw: '100000000', recipient: 'alice.near', nearAccountId: 'alice.near' },
      { quoteRawOneClick, quoteRefSmartRouterPath, quoteNearDclPoolSwap, resolveTokenDecimals: () => 12, fromBaseUnits }
    );
    expect(res.ok).toBe(true);
    expect(res.compositeType).toBe('PRL_TO_NEAR_DCL');
    expect(res.amountOut).toBe('650000000000');
    expect(res.comparedPools).toBe(2);
    expect(res.bestSource).toContain('Rhea CLMM');
  });

  it('quoteRawOneClickClient 与 quoteIntentSwapOrWithdrawClient 正确格式化最低限额错误', async () => {
    const r = await quoteRawOneClickClient({}, {
      getOneClickService: () => ({ quote: async () => ({ ok: false, errorCode: 'ONECLICK_AMOUNT_TOO_LOW', minAmountHuman: '2.5' }) }),
      translate: (zh) => zh
    });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('2.5');

    const bad = await quoteIntentSwapOrWithdrawClient({ originAsset: 'nep141:a', destinationAsset: 'nep141:b', amountRaw: '0', recipient: 'alice.near' }, {
      quoteRawOneClick: vi.fn(),
      quoteCompositePrl: vi.fn()
    });
    expect(bad.ok).toBe(false);
  });
});

describe('intents-near-pair & intents-smarthub: 多池与跨链缓存编排', () => {
  it('quoteBestNearPairSwapClient 选最高输出并命中 10s 缓存', async () => {
    const quoteCache = new Map();
    const dclQuote = vi.fn(async () => ({ ok: true, amountOut: '3000000', isDcl: true }));
    const ocQuote = vi.fn(async () => ({ ok: true, amountOut: '2500000' }));
    const params = {
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near', contractAddress: 'wrap.near', decimals: 24 },
      toToken: { blockchain: 'near', assetId: NEAR_USDC_ASSET_ID, contractAddress: NEAR_USDC_CONTRACT, decimals: 6 },
      amountRaw: '1000000000000000000000000',
      recipient: 'alice.near',
      nearAccountId: 'alice.near'
    };
    const ports = {
      quoteCache,
      contracts: { quoteNearRefFinanceSwap: async () => ({ ok: true, amountOut: '2800000' }) },
      resolveTokenDecimals: () => 6,
      quoteRawOneClick: ocQuote,
      quoteNearcomConfidentialSwap: vi.fn(),
      quoteRefSmartRouterPath: vi.fn(),
      quoteNearDclPoolSwap: dclQuote,
      quoteCompositePrlSwap: vi.fn(),
      safeRaceWithGraceWindow: (ps) => Promise.allSettled(ps)
    };
    const first = await quoteBestNearPairSwapClient(params, ports);
    const second = await quoteBestNearPairSwapClient(params, ports);
    expect(first.ok).toBe(true);
    expect(first.amountOut).toBe('3000000');
    expect(first.comparedRoutesCount).toBe(3);
    expect(second.amountOut).toBe('3000000');
    expect(dclQuote).toHaveBeenCalledTimes(1);
  });

  it('quoteSmartHubRouteClient: Origin SOL DEX -> NEAR -> Dest EVM 组装多阶段路线', async () => {
    const res = await quoteSmartHubRouteClient({
      fromToken: { blockchain: 'sol', symbol: 'BONK', assetId: 'sol:bonk', contractAddress: 'BonkMint', decimals: 5 },
      toToken: { blockchain: 'eth', symbol: 'ETH', assetId: 'nep141:eth.omft.near', decimals: 18 },
      amountRaw: '100000',
      nearAccountId: 'alice.near',
      recipient: '0x1111111111111111111111111111111111111111',
      solAddress: 'SolAddr'
    }, {
      contracts: {
        quoteSolanaJupiterSwap: async () => ({ outAmount: '50000000', bestSource: 'Jupiter' }),
        quoteNearRefFinanceSwap: async ({ amountRaw }) => ({ ok: true, amountOut: amountRaw, label: 'Ref v2' })
      },
      resolveOneClickAssetId: (tok) => tok.assetId,
      resolveTokenDecimals: () => 18,
      fromBaseUnits,
      quoteRawOneClick: async ({ destinationAsset, amountRaw }) => ({
        ok: true,
        amountOut: destinationAsset === NEAR_USDC_ASSET_ID ? '2000000' : String(BigInt(amountRaw) * 10n),
        amountInUsd: '2.0',
        amountOutUsd: '1.98'
      }),
      safeRaceWithGraceWindow: (ps) => Promise.allSettled(ps)
    });
    expect(res.ok).toBe(true);
    expect(res.compositeType).toBe('SMART_HUB_ROUTE');
    expect(res.stages.map((s) => s.type)).toEqual(['ORIGIN_DEX', 'BRIDGE_IN', 'BRIDGE_OUT']);
    expect(res.serviceFeeBps).toBe(25);
  });

  it('quoteCrossChainWithDexRelayCached 并发去重并响应外部 AbortSignal', async () => {
    const quoteCache = new Map();
    const quoteInFlight = new Map();
    const execQuote = vi.fn(async () => new Promise((r) => setTimeout(() => r({ ok: true, amountOut: '1234' }), 30)));
    const tokenA = { blockchain: 'near', assetId: 'nep141:wrap.near' };
    const tokenB = { blockchain: 'eth', assetId: 'nep141:eth.omft.near' };

    const [a, b] = await Promise.all([
      quoteCrossChainWithDexRelayCached({ fromToken: tokenA, toToken: tokenB, amountRaw: '100', recipient: '0x1' }, { quoteCache, quoteInFlight, execQuote, legacyQuote: vi.fn() }),
      quoteCrossChainWithDexRelayCached({ fromToken: tokenA, toToken: tokenB, amountRaw: '100', recipient: '0x1' }, { quoteCache, quoteInFlight, execQuote, legacyQuote: vi.fn() })
    ]);
    expect(execQuote).toHaveBeenCalledTimes(1);
    expect(a.amountOut).toBe('1234');
    expect(b.amountOut).toBe('1234');

    const ctrl = new AbortController();
    ctrl.abort();
    const aborted = await quoteCrossChainWithDexRelayCached(
      { fromToken: tokenA, toToken: tokenB, amountRaw: '200', recipient: '0x1', signal: ctrl.signal },
      { quoteCache, quoteInFlight, execQuote: () => new Promise(() => {}), legacyQuote: vi.fn() }
    );
    expect(aborted.ok).toBe(false);
  });
});

describe('intents-bridge & intents-relay: Arc 双桥比价、中继冷却与去重', () => {
  it('compareEvmBridgesClient / quoteRelayToArcClient / quoteRelayFromArcClient 已知答案换算', async () => {
    const realInfra = require('../../src/app-bundle.js').infra;
    const EVM_USER = '0x1111111111111111111111111111111111111111';
    const fetchJson = vi.fn(async (url) => {
      if (String(url).includes('api.relay.link/quote')) {
        return { ok: true, status: 200, data: { details: { currencyOut: { amount: '900000' } } } };
      }
      return { ok: true, status: 200, data: { estimate: { toAmount: '970000' } } };
    });
    const relayBridge = (p) => quoteRelayBridgeClient(p, { getBridgeInfra: () => realInfra, fetchJson });
    const lifiBridge = (p) => quoteLifiBridgeClient(p, { getBridgeInfra: () => realInfra, fetchJson });

    const best = await compareEvmBridgesClient({
      user: EVM_USER, recipient: EVM_USER, originChainId: 1, destinationChainId: 5042,
      originCurrency: INTENTS_EVM_NATIVE_SENTINEL, destinationCurrency: realInfra.ARC_USDC_CONTRACT, amount: '1000000'
    }, { exec: relayExecDomain, quoteRelayBridge: relayBridge, quoteLifiBridge: lifiBridge });
    expect(best.amountOut).toBe('970000');
    expect(best.comparedBridgeCount).toBe(2);

    const toArc = await quoteRelayToArcClient({
      fromBc: 'eth',
      fromToken: { blockchain: 'eth', contractAddress: INTENTS_EVM_NATIVE_SENTINEL, decimals: 18 },
      toToken: { blockchain: 'arc', contractAddress: INTENTS_EVM_NATIVE_SENTINEL },
      amtStr: '1000000000000000000',
      recipient: EVM_USER,
      evmAddress: EVM_USER
    }, {
      exec: relayExecDomain,
      arcBridgeEvmChains: realInfra.ARC_BRIDGE_EVM_CHAINS,
      arcUsdcContract: realInfra.ARC_USDC_CONTRACT,
      baseUsdc1ClickId: realInfra.BASE_USDC_1CLICK_ID,
      baseUsdcEvm: realInfra.BASE_USDC_EVM,
      quoteRelayBridge: relayBridge,
      quoteLifiBridge: lifiBridge,
      fromBaseUnits
    });
    expect(toArc.ok).toBe(true);
    expect(toArc.amountOut).toBe('970000');

    const fromArc = await quoteRelayFromArcClient({
      toBc: 'base',
      fromToken: { blockchain: 'arc', contractAddress: realInfra.ARC_USDC_CONTRACT, decimals: 18 },
      toToken: { blockchain: 'base', contractAddress: realInfra.BASE_USDC_EVM, decimals: 6 },
      amtStr: '1000000000000000000',
      recipient: EVM_USER,
      evmAddress: EVM_USER,
      destIsPrl: false,
      resolvedDestAsset: realInfra.BASE_USDC_1CLICK_ID
    }, {
      exec: relayExecDomain,
      arcUsdcContract: realInfra.ARC_USDC_CONTRACT,
      baseUsdc1ClickId: realInfra.BASE_USDC_1CLICK_ID,
      baseUsdcEvm: realInfra.BASE_USDC_EVM,
      quoteRelayBridge: relayBridge,
      quoteLifiBridge: lifiBridge,
      fromBaseUnits
    });
    expect(fromArc.ok).toBe(true);
    expect(fromArc.amountOut).toBe('970000');
  });

  it('execQuoteCrossChainWithDexRelayClient fast_direct 失败时回落 SmartHub', async () => {
    const res = await execQuoteCrossChainWithDexRelayClient({
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near' },
      toToken: { blockchain: 'sol', assetId: SOL_1CLICK_ASSET_ID }
    }, {
      relayDomain,
      legacyQuote: async () => ({ ok: false, error: 'direct failed' }),
      quoteSmartHubRoute: async () => ({ ok: true, amountOut: '888', compositeType: 'SMART_HUB_ROUTE' }),
      resolveOneClickAssetId: (t) => t.assetId
    });
    expect(res).toMatchObject({ ok: true, amountOut: '888' });
  });

  it('quoteCrossChainWithDexRelayLegacyClient SOL DEX -> ETH 组装 FROM_SOL 路由', async () => {
    const res = await quoteCrossChainWithDexRelayLegacyClient({
      fromToken: { blockchain: 'sol', contractAddress: 'BonkMint', assetId: 'sol:bonk', decimals: 5 },
      toToken: { blockchain: 'eth', contractAddress: INTENTS_EVM_NATIVE_SENTINEL, assetId: 'nep141:eth.omft.near', decimals: 18 },
      amountRaw: '100000',
      recipient: '0x1111111111111111111111111111111111111111',
      solAddress: 'SolAddr'
    }, {
      execDomain: relayExecDomain,
      contracts: { quoteSolanaJupiterSwap: async () => ({ outAmount: '5000000', bestSource: 'Jupiter' }) },
      resolveOneClickAssetId: (t) => t.assetId,
      resolveTokenDecimals: () => 18,
      fromBaseUnits,
      quoteIntentSwapOrWithdraw: async () => ({ ok: true, amountOut: '100000000000000000', amountOutFormatted: '0.1', serviceFeeBps: 25 })
    });
    expect(res.ok).toBe(true);
    expect(res.compositeType).toBe('SOL_DEX_TO_CROSS_CHAIN');
    expect(res.amountOut).toBe('100000000000000000');
  });

  it('signAndPublishNep413IntentClient 在 403 后触发冷却并回落链上 execute_intents；submitExternalDepositTxHashClient 幂等去重', async () => {
    const cooldownState = { until: 0 };
    const signAndSendNearFunctionCall = vi.fn(async () => 'near-tx-123');
    const fetchJson = vi.fn(async () => ({ ok: false, status: 403, statusText: 'Forbidden', data: null }));
    const out = await signAndPublishNep413IntentClient({
      nearAccountId: 'alice.near',
      nearPrivateSeedHex: 'aa'.repeat(32),
      nearPublicKey: 'ed25519:pk',
      nearPrivateKey: 'ed25519:sk',
      intentActions: [{ intent: 'transfer', receiver_id: 'bob.near', tokens: { 'nep141:wrap.near': '1' } }],
      executionMode: 'relay',
      fallbackOnChain: true
    }, {
      relayDomain,
      getCryptoEngine: () => ({ signNep413IntentMessageAsync: async () => ({ nonceBase64: 'bm9uY2U=', signature: 'sig1' }) }),
      getContractsEngine: () => ({ signAndSendNearFunctionCall }),
      fetchJson,
      cooldownState
    });
    expect(out.relayResult).toEqual({ status: 'ONCHAIN_EXECUTED', txHash: 'near-tx-123' });
    expect(cooldownState.until).toBeGreaterThan(Date.now());

    const submitDeposit = vi.fn(async () => ({ ok: true, data: { status: 'OK' } }));
    const deduperState = { deduper: null };
    const first = await submitExternalDepositTxHashClient({ depositAddress: 'dep-1', txHash: '0xabc' }, {
      getOneClickService: () => ({ submitDeposit }),
      relayDomain,
      deduperState
    });
    const second = await submitExternalDepositTxHashClient({ depositAddress: 'dep-1', txHash: '0xabc' }, {
      getOneClickService: () => ({ submitDeposit }),
      relayDomain,
      deduperState
    });
    expect(first.ok).toBe(true);
    expect(second.deduped).toBe(true);
    expect(submitDeposit).toHaveBeenCalledTimes(1);

    const st = await fetchSwapOrderStatusClient('dep-1', {
      getOneClickService: () => ({ fetchStatus: async () => ({ ok: true, status: 'SUCCESS', depositAddress: 'dep-1', data: {} }) }),
      relayDomain
    });
    expect(st.poll.terminal).toBe(true);
  });
});

describe('intents-confidential: 1CS 报价、入金与 3-Step 续跑执行', () => {
  it('quoteSwap 扣 25bps 手续费；executeSwapAndWithdraw 完成 3-Step 并支持从 settledOutRaw 续跑', async () => {
    const reqLog = [];
    let lastWithdrawDest = 'wd-dep-1';
    const fetchJson = vi.fn(async (url, opts = {}) => {
      const u = String(url);
      reqLog.push(u);
      const body = opts && typeof opts.body === 'string' ? JSON.parse(opts.body) : {};
      if (u.includes('/api/auth/message')) return { ok: true, status: 200, data: { message: { message: 'hi', nonce: new Array(32).fill(1), recipient: 'intents.far' } } };
      if (u.includes('/api/auth/authenticate')) return { ok: true, status: 200, data: { accessToken: 'atk', expiresAt: Date.now() + 600_000 } };
      if (u.includes('/api/account/balances')) return { ok: true, status: 200, data: { ok: { balances: [{ assetId: 'nep141:wrap.near', balance: '2000000' }] } } };
      if (u.includes('/api/swap/quote')) return { ok: true, status: 200, data: { ok: { quote: { amountOut: '1000000', amountInUsd: '100', amountOutUsd: '100', depositAddress: 'swap-dep-1' } } } };
      if (u.includes('/api/swap/intent')) return { ok: true, status: 200, data: { ok: { intent: { standard: 'nep413', payload: { message: JSON.stringify({ deadline: '2099-01-01', intents: [{ intent: 'transfer', receiver_id: 'swap-dep-1' }] }), nonce: 'bm9uY2U=', recipient: 'intents.far' } } } } };
      if (u.includes('/api/swap/submit')) return { ok: true, status: 200, data: { ok: { intentHash: 'swap-hash-1' } } };
      if (u.includes('/api/swap/status')) return { ok: true, status: 200, data: { ok: { status: 'SUCCESS', amountOut: '1000000' } } };
      if (u.includes('/api/withdraw/quote')) {
        const isFee = body && body.recipient && String(body.recipient).includes('zhic49280');
        lastWithdrawDest = isFee ? 'fee-dep-1' : 'wd-dep-1';
        return { ok: true, status: 200, data: { ok: { quote: { depositAddress: lastWithdrawDest, amountOut: isFee ? '2500' : '997500' } } } };
      }
      if (u.includes('/api/withdraw/intent')) return { ok: true, status: 200, data: { ok: { intent: { standard: 'nep413', payload: { message: JSON.stringify({ deadline: '2099-01-01', intents: [{ intent: 'transfer', receiver_id: lastWithdrawDest }] }), nonce: 'bm9uY2U=', recipient: 'intents.far' } } } } };
      if (u.includes('/api/withdraw/submit')) return { ok: true, status: 200, data: { ok: { intentHash: lastWithdrawDest === 'fee-dep-1' ? 'fee-hash-1' : 'wd-hash-1' } } };
      return { ok: false, status: 404, data: {} };
    });
    const client = createNearcomConfidentialClient({
      getDomain: () => confidentialDomain,
      getChains: () => nearConfidentialChains,
      getCryptoEngine: () => ({ signNep413IntentMessageAsync: async () => ({ nonceBase64: 'bm9uY2U=', signature: 'ed25519:sig', publicKey: 'ed25519:pk' }) }),
      fetchJson,
      resolveOneClickAssetId: (t) => t.assetId,
      resolveTokenDecimals: () => 6,
      fromBaseUnits,
      win: null
    });
    const wallet = { nearImplicitAddress: 'alice.near', nearPrivateSeedHex: 'aa'.repeat(32), nearPublicKey: 'ed25519:pk' };
    const q = await client.quoteSwap({
      wallet,
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near', decimals: 24 },
      toToken: { blockchain: 'near', assetId: NEAR_USDC_ASSET_ID, decimals: 6 },
      amountRaw: '1000000',
      appFeeBps: 25
    });
    expect(q.ok).toBe(true);
    expect(q.amountOut).toBe('997500');
    expect(q.feeAmountOut).toBe('2500');

    const onStepASettled = vi.fn();
    const execRes = await client.executeSwapAndWithdraw({
      wallet,
      originAsset: 'nep141:wrap.near',
      destinationAsset: NEAR_USDC_ASSET_ID,
      destinationChain: 'near',
      amountInRaw: '1000000',
      recipient: 'alice.near',
      feeBps: 25,
      onStepASettled
    });
    expect(onStepASettled).toHaveBeenCalledWith({ swapDepositAddress: 'swap-dep-1', swapIntentHash: 'swap-hash-1', settledOutRaw: '1000000' });
    expect(execRes).toMatchObject({ ok: true, swapIntentHash: 'swap-hash-1', withdrawIntentHash: 'wd-hash-1', feeAmountRaw: '2500' });

    // Resume from settled Step A skips /api/swap/quote
    reqLog.length = 0;
    const resumed = await client.executeSwapAndWithdraw({
      wallet,
      originAsset: 'nep141:wrap.near',
      destinationAsset: NEAR_USDC_ASSET_ID,
      destinationChain: 'near',
      amountInRaw: '1000000',
      recipient: 'alice.near',
      feeBps: 0,
      swapDepositAddress: 'swap-dep-1',
      swapIntentHash: 'swap-hash-1',
      settledOutRaw: '1000000'
    });
    expect(resumed.ok).toBe(true);
    expect(reqLog.some((u) => u.includes('/api/swap/quote'))).toBe(false);
  });
});

describe('near-intents-bridge: 桥接发布与旧分片同一引用', () => {
  it('near-intents-bridge 把所有客户端函数发布到 NearCAExecution.nearIntents', async () => {
    await import('../../src/domain/swap/near-intents-bridge.mjs');
    const bridge = globalThis.NearCAExecution.nearIntents;
    expect(bridge.quoteRawOneClickClient).toBe(quoteRawOneClickClient);
    expect(bridge.quoteCompositePrlSwapClient).toBe(quoteCompositePrlSwapClient);
    expect(bridge.quoteBestNearPairSwapClient).toBe(quoteBestNearPairSwapClient);
    expect(bridge.quoteSmartHubRouteClient).toBe(quoteSmartHubRouteClient);
    expect(bridge.quoteRelayToArcClient).toBe(quoteRelayToArcClient);
    expect(bridge.execQuoteCrossChainWithDexRelayClient).toBe(execQuoteCrossChainWithDexRelayClient);
    expect(bridge.signAndPublishNep413IntentClient).toBe(signAndPublishNep413IntentClient);
    expect(bridge.createNearcomConfidentialClient).toBe(createNearcomConfidentialClient);
    expect(bridge.fetchNearNativeBalanceClient).toBe(fetchNearNativeBalanceClient);
  });
});
