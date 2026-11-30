import { describe, expect, it } from 'vitest';
import {
  classifySwapRoute,
  isOneClickRoute,
  planSameChainSwapExecution,
  planSwapLiveGasPrefetch,
  resolveCrossChainRecipients,
  shouldBlockThirdPartySwap
} from '../../src/domain/swap/route-plan.mjs';
import {
  SWAP_TERMINAL_STATUSES,
  buildDestDexFollowUp,
  buildPearlBridgeFollowUp,
  buildPearlCrossChainFollowUp,
  buildSwapFollowUpFailure,
  buildSwapOrder,
  isSwapStatusTerminal,
  shouldBlockNewSwap
} from '../../src/domain/swap/recovery.mjs';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const nearNative = { assetId: 'near:NEAR', blockchain: 'near', symbol: 'NEAR', decimals: 24 };
const nearWrap = { assetId: 'near:wrap.near', blockchain: 'near', symbol: 'wNEAR', contractAddress: 'wrap.near', decimals: 24 };
const nearUsdc = { assetId: 'near:USDC', blockchain: 'near', symbol: 'USDC', contractAddress: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1', decimals: 6 };
const nearPrl = { assetId: 'near:PRL', blockchain: 'near', symbol: 'PRL', contractAddress: 'prl.near', decimals: 8 };
const nearQtc = { assetId: 'near:QTC', blockchain: 'near', symbol: 'QTC', contractAddress: 'qtc.near', decimals: 8 };
const solUsdc = { assetId: 'sol:USDC', blockchain: 'sol', symbol: 'USDC', contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 };
const solBonk = { assetId: 'sol:BONK', blockchain: 'sol', symbol: 'BONK', contractAddress: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', decimals: 5 };
const baseEth = { assetId: 'base:ETH', blockchain: 'base', symbol: 'ETH', contractAddress: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', decimals: 18 };
const baseUsdc = { assetId: 'base:USDC', blockchain: 'base', symbol: 'USDC', contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };

describe('classifySwapRoute', () => {
  it('recognizes relay composite routes before anything else', () => {
    expect(classifySwapRoute({ quote: { compositeType: 'CROSS_CHAIN_TO_SOL_DEX' } }).kind).toBe('CROSS_CHAIN_TO_SOL_DEX');
    expect(classifySwapRoute({ quote: { compositeType: 'CROSS_CHAIN_TO_SOL_DEX' } }).relay).toBe(true);
    expect(classifySwapRoute({ quote: { compositeType: 'SMART_HUB_ROUTE' } })).toEqual({
      kind: 'SMART_HUB_ROUTE', composite: true, relay: false
    });
  });

  it('detects same-chain DEX only when both sides are contracts on a supported chain', () => {
    expect(classifySwapRoute({ fromToken: nearWrap, toToken: nearUsdc }).kind).toBe('SAME_CHAIN_DEX');
    expect(classifySwapRoute({ fromToken: solUsdc, toToken: solBonk }).kind).toBe('SAME_CHAIN_DEX');
    expect(classifySwapRoute({ fromToken: nearNative, toToken: nearUsdc }).kind).not.toBe('SAME_CHAIN_DEX');
    expect(classifySwapRoute({ fromToken: solUsdc, toToken: baseUsdc }).kind).not.toBe('SAME_CHAIN_DEX');
  });

  it('separates direct 1Click from generic cross-chain quotes', () => {
    expect(classifySwapRoute({ quote: { routeSource: 'NEAR_INTENTS_1CLICK' }, fromToken: nearNative, toToken: solUsdc }).kind)
      .toBe('DIRECT_1CLICK');
    expect(classifySwapRoute({ quote: {}, fromToken: nearNative, toToken: solUsdc }).kind).toBe('CROSS_CHAIN_1CLICK');
    expect(classifySwapRoute({ quote: { bestSource: '1Click Solver', compositeType: 'SMART_HUB_ROUTE' }, fromToken: nearNative, toToken: solUsdc }).kind)
      .toBe('SMART_HUB_ROUTE');
  });

  it('isOneClickRoute ignores composite quotes', () => {
    expect(isOneClickRoute({ routeSource: 'NEAR_INTENTS_1CLICK' })).toBe(true);
    expect(isOneClickRoute({ routeSource: 'NEAR_INTENTS_1CLICK', compositeType: 'SMART_HUB_ROUTE' })).toBe(false);
    expect(isOneClickRoute(null)).toBe(false);
  });
});

describe('planSameChainSwapExecution', () => {
  it('uses the provided NEAR Ref quote when it has actions', () => {
    const plan = planSameChainSwapExecution({
      quote: { actions: [{ pool_id: 1 }], amountOut: '10' }, fromToken: nearWrap, toToken: nearUsdc
    });
    expect(plan.branch).toBe('near');
    expect(plan.hasNearDexQuote).toBe(true);
    expect(plan.useProvidedQuote).toBe(true);
    expect(plan.useRefPath).toBe(true);
  });

  it('treats NEAR_TO_PRL_REF as same-chain and reads the refQuote payload', () => {
    const refQuote = { actions: [{ pool_id: 2 }], amountOut: '7' };
    const plan = planSameChainSwapExecution({
      quote: { compositeType: 'NEAR_TO_PRL_REF', refQuote },
      fromToken: nearUsdc,
      toToken: nearPrl
    });
    expect(plan.isNearToPrlSameChain).toBe(true);
    expect(plan.nearDexQuote).toBe(refQuote);
    expect(plan.hasNearDexQuote).toBe(true);
    expect(plan.useRefPath).toBe(true);
  });

  it('skips the Ref path for 1Click best quotes and third-party recipients', () => {
    expect(planSameChainSwapExecution({
      quote: { routeSource: 'NEAR_INTENTS_1CLICK' }, fromToken: nearWrap, toToken: nearUsdc
    }).useRefPath).toBe(false);
    expect(planSameChainSwapExecution({
      quote: { actions: [{}] }, fromToken: nearWrap, toToken: nearUsdc, isThirdParty: true
    }).useRefPath).toBe(false);
    expect(planSameChainSwapExecution({
      quote: { compositeType: 'SMART_HUB_ROUTE' }, fromToken: nearWrap, toToken: nearUsdc
    }).useRefPath).toBe(false);
  });

  it('fails closed for third-party recipients on SOL/EVM same-chain DEX', () => {
    const solPlan = planSameChainSwapExecution({ quote: { outAmount: '1' }, fromToken: solUsdc, toToken: solBonk, isThirdParty: true });
    expect(solPlan.branch).toBe('sol');
    expect(solPlan.blockedCode).toBe('SWAP_THIRD_PARTY_RECIPIENT_UNSUPPORTED');
    expect(solPlan.useProvidedQuote).toBe(true);
    const evmPlan = planSameChainSwapExecution({ quote: {}, fromToken: baseUsdc, toToken: baseEth });
    expect(evmPlan.branch).toBe('evm');
    expect(evmPlan.blockedCode).toBe(null);
    expect(evmPlan.useProvidedQuote).toBe(false);
  });
});

describe('shouldBlockThirdPartySwap', () => {
  it('blocks every same-chain non-NEAR route and every self-only route', () => {
    expect(shouldBlockThirdPartySwap({ sameChainDex: true, fromChain: 'sol', isThirdParty: true })).toBe(true);
    // 同链 NEAR Ref/DEX 且报价没有 compositeType → 旧层同样拦截第三方收款。
    expect(shouldBlockThirdPartySwap({ sameChainDex: true, fromChain: 'near', quote: { actions: [{}] }, isThirdParty: true })).toBe(true);
    expect(shouldBlockThirdPartySwap({ sameChainDex: true, fromChain: 'near', quote: { compositeType: 'NEAR_TO_PRL_REF' }, isThirdParty: true })).toBe(false);
    expect(shouldBlockThirdPartySwap({ sameChainDex: true, fromChain: 'near', quote: { routeSource: 'NEAR_INTENTS_1CLICK' }, isThirdParty: true })).toBe(false);
    expect(shouldBlockThirdPartySwap({ sameChainDex: false, quote: { compositeType: 'SMART_HUB_ROUTE' }, selfRequired: true, isThirdParty: true })).toBe(true);
    expect(shouldBlockThirdPartySwap({ sameChainDex: true, fromChain: 'sol', isThirdParty: false })).toBe(false);
  });
});

describe('resolveCrossChainRecipients', () => {
  it('honours third-party input, self-only routes, and defaults', () => {
    expect(resolveCrossChainRecipients({
      nearId: 'me.near', defaultTo: '0xme', defaultFrom: 'me.near', custom: '0xother', isThirdParty: true
    })).toEqual({ recipient: '0xother', refundTo: 'me.near' });
    expect(resolveCrossChainRecipients({
      nearId: 'me.near', defaultTo: '0xme', defaultFrom: '', custom: '0xother', selfRequired: true
    })).toEqual({ recipient: '0xme', refundTo: 'me.near' });
    expect(resolveCrossChainRecipients({
      nearId: 'me.near', defaultTo: '', defaultFrom: '', custom: '', selfRequired: false
    })).toEqual({ recipient: 'me.near', refundTo: 'me.near' });
  });
});

describe('planSwapLiveGasPrefetch', () => {
  it('prefetches source gas only for native NEAR/SOL without a fresh cache entry', () => {
    expect(planSwapLiveGasPrefetch({ fromToken: nearNative, isNative: true })).toEqual({ fromGas: true, destGas: false });
    expect(planSwapLiveGasPrefetch({ fromToken: { blockchain: 'sol', symbol: 'SOL' }, isNative: true, hasFreshFromGas: true }))
      .toEqual({ fromGas: false, destGas: false });
    expect(planSwapLiveGasPrefetch({ fromToken: nearWrap, isNative: false })).toEqual({ fromGas: false, destGas: false });
    expect(planSwapLiveGasPrefetch({ fromToken: nearUsdc, isNative: false, destShowSelector: true }))
      .toEqual({ fromGas: false, destGas: true });
  });
});

describe('swap order status & new-swap blocking', () => {
  it('knows the terminal statuses', () => {
    expect(SWAP_TERMINAL_STATUSES).toEqual(['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED']);
    expect(isSwapStatusTerminal('success')).toBe(true);
    expect(isSwapStatusTerminal('PENDING_DEPOSIT')).toBe(false);
  });

  it('blocks a new swap while a multi-stage order is still in flight', () => {
    const inFlight = { walletId: 'w1', status: 'PENDING_DEPOSIT', followUpBridgeOut: { recipient: 'x' } };
    expect(shouldBlockNewSwap({ activeOrder: inFlight, walletId: 'w1' })).toBe(true);
    expect(shouldBlockNewSwap({ activeOrder: inFlight, walletId: 'w2' })).toBe(false);
    expect(shouldBlockNewSwap({ activeOrder: { ...inFlight, status: 'SUCCESS' }, walletId: 'w1' })).toBe(false);
    expect(shouldBlockNewSwap({ activeOrder: { ...inFlight, followUpFailed: true, status: 'SUCCESS' }, walletId: 'w1' })).toBe(true);
    expect(shouldBlockNewSwap({ activeOrder: { ...inFlight, followUpExecuted: true }, walletId: 'w1' })).toBe(false);
    expect(shouldBlockNewSwap({ activeOrder: { walletId: 'w1', status: 'PENDING_DEPOSIT' }, walletId: 'w1' })).toBe(false);
    expect(shouldBlockNewSwap({ activeOrder: null })).toBe(false);
  });
});

describe('order builders', () => {
  it('builds the pending-deposit order with a stable shape', () => {
    expect(buildSwapOrder({
      walletId: 'w', depositAddress: 'dep', memo: '', fromSymbol: 'NEAR', toSymbol: 'USDC',
      originTxHash: 'hash', followUp: { followUpRefSwap: { tokenIn: 'a' } }, nowMs: 123
    })).toEqual({
      walletId: 'w', depositAddress: 'dep', memo: null, status: 'PENDING_DEPOSIT',
      fromSymbol: 'NEAR', toSymbol: 'USDC', originTxHash: 'hash', autoBroadcasted: true,
      createdAt: 123, followUpRefSwap: { tokenIn: 'a' }
    });
  });

  it('builds the follow-up failure order and falls back to the local deposit id', () => {
    const failed = buildSwapFollowUpFailure({
      walletId: 'w', fromSymbol: 'PRL', toSymbol: 'USDC', originTxHash: '',
      fallbackDepositAddress: 'near_prl_1700000000000', followUpError: 'boom',
      followUp: { followUpBridgeOut: { recipient: 'r' } }, nowMs: 9
    });
    expect(failed).toEqual({
      walletId: 'w', depositAddress: 'near_prl_1700000000000', status: 'SUCCESS',
      fromSymbol: 'PRL', toSymbol: 'USDC', originTxHash: '', autoBroadcasted: true,
      createdAt: 9, followUpFailed: true, followUpError: 'boom',
      followUpBridgeOut: { recipient: 'r' }
    });
    expect(buildSwapFollowUpFailure({ originTxHash: 'abc', fallbackDepositAddress: 'x' }).depositAddress).toBe('abc');
  });
});

describe('buildDestDexFollowUp', () => {
  it('builds the SOL payload with optional reserve metadata', () => {
    expect(buildDestDexFollowUp({
      chain: 'sol', toToken: solBonk, expectedInRaw: '123', reserve: 0.01,
      preSolLamports: '5000', gasReserveMode: 'auto', slippageBps: 250, isNewSolAta: true
    })).toEqual({
      followUpSolDexSwap: {
        outputMint: solBonk.contractAddress, outputDecimals: 5, toSymbol: 'BONK',
        expectedSolRaw: '123', reserveSol: 0.01, slippageBps: 250,
        preSolLamports: '5000', gasReserveMode: 'auto', isNewSolAta: true
      }
    });
  });

  it('builds the EVM payload with lowercase chain and 18-dec default', () => {
    expect(buildDestDexFollowUp({
      chain: 'BASE', toToken: { contractAddress: '0xabc', symbol: 'PONS' }, expectedInRaw: '77',
      reserve: 0.0003, preNativeRaw: '9', slippageBps: 150
    })).toEqual({
      followUpEvmDexSwap: {
        chainKey: 'base', destToken: '0xabc', destDecimals: 18, toSymbol: 'PONS',
        expectedInRaw: '77', reserveNative: 0.0003, slippageBps: 150, preNativeWei: '9'
      }
    });
  });

  it('omits undefined pre-snapshots instead of writing "undefined"', () => {
    const { followUpSolDexSwap } = buildDestDexFollowUp({ chain: 'sol', toToken: solBonk, expectedInRaw: '1' });
    expect('preSolLamports' in followUpSolDexSwap).toBe(false);
    expect('preNativeWei' in buildDestDexFollowUp({ chain: 'base', toToken: baseUsdc }).followUpEvmDexSwap).toBe(false);
  });
});

describe('PRL follow-up builders', () => {
  it('builds the Pearl bridge payload', () => {
    expect(buildPearlBridgeFollowUp({
      originAsset: 'near:PRL', hubContract: 'prl.near', destinationAsset: 'pearl:PRL',
      recipient: 'pearl1abc', expectedInRaw: '100', slippageBps: 100, toSymbol: 'PRL'
    })).toEqual({
      followUpBridgeOut: {
        originAsset: 'near:PRL', hubContract: 'prl.near', hubDecimals: 8, hubSymbol: 'PRL',
        destinationAsset: 'pearl:PRL', recipient: 'pearl1abc', expectedInRaw: '100', slippageBps: 100, toSymbol: 'PRL'
      }
    });
  });

  it('routes near_ref / near_dcl / external PRL follow-ups', () => {
    const common = {
      prlNearContract: 'prl.near', nearUsdcContract: 'usdc.near', qtcNearContract: 'qtc.near',
      nearUsdcAssetId: 'nep141:usdc', amountOut: '500', slippageBps: 100, toToken: nearQtc
    };
    const nearRef = buildPearlCrossChainFollowUp({ ...common, kind: 'near_ref', toToken: nearPrl });
    expect(nearRef).toMatchObject({ tokenIn: 'prl.near', tokenOut: 'prl.near', amountUsdcRaw: '500', inputDecimals: 8, tokenSymbol: 'PRL' });
    expect(nearRef.followUpBridgeOut).toBeUndefined();

    const nearDcl = buildPearlCrossChainFollowUp({ ...common, kind: 'near_dcl' });
    expect(nearDcl.followUpDclSwap).toEqual({ tokenIn: 'usdc.near', tokenOut: 'qtc.near', toSymbol: 'QTC', slippageBps: 100 });
    expect(nearDcl.tokenOut).toBe('usdc.near');

    const external = buildPearlCrossChainFollowUp({
      ...common, kind: 'external', toToken: solBonk, recipient: 'solme', solAddress: 'solme',
      evmAddress: '0xme', isRelaySolDex: true, intermediaryAssetId: 'nep141:sol', reserve: 0.01,
      preSolLamports: '42', intermediaryRaw: '999'
    });
    expect(external.followUpBridgeOut).toMatchObject({
      originAsset: 'nep141:usdc', destinationAsset: 'nep141:sol', hubContract: 'usdc.near',
      hubDecimals: 6, hubSymbol: 'USDC', recipient: 'solme', expectedInRaw: '999'
    });
    expect(external.followUpBridgeOut.followUpSolDexSwap).toMatchObject({
      outputMint: solBonk.contractAddress, outputDecimals: 5, toSymbol: 'BONK', expectedSolRaw: '999', reserveSol: 0.01, preSolLamports: '42'
    });

    const externalEvm = buildPearlCrossChainFollowUp({
      ...common, kind: 'external', toToken: baseUsdc, recipient: '0xrecipient', evmAddress: '0xme',
      isRelayEvmDex: true, intermediaryAssetId: 'nep141:base-usdc', reserve: 0.0003,
      preNativeWei: '7', intermediaryRaw: '1000'
    });
    expect(externalEvm.followUpBridgeOut.followUpEvmDexSwap).toMatchObject({
      chainKey: 'base', destToken: baseUsdc.contractAddress, destDecimals: 6, expectedInRaw: '1000', preNativeWei: '7'
    });
    expect(externalEvm.followUpBridgeOut.recipient).toBe('0xme');
  });
});
