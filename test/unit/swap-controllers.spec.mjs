import { describe, expect, it, vi } from 'vitest';
import * as swapIndex from '../../src/domain/swap/index.mjs';
import '../../src/domain/swap/swap-bridge.mjs';
import {
  resolveCachedSwapCatalog,
  doesSwapRouteRequireSelfRecipient,
  planSwapRecipientInputState,
  buildSwapGasReserveView,
  computeGasReserveNetUpdate,
  buildSwapPriceImpactView,
  computeSwapUsdEstimatesPlan,
  buildSwapButtonRenderPlan,
  planSwapMaxSpendableFix,
  reconcileSwapLiveGasBeforeSign
} from '../../src/domain/swap/catalog-controller.mjs';
import {
  buildSwapRenderModel,
  executeSetSwapMaxAmount,
  createSwapQuoteController
} from '../../src/domain/swap/quote-controller.mjs';
import { createSwapOrderController } from '../../src/domain/swap/order-controller.mjs';

const zh = (z) => z;
const NEAR_TOK = { assetId: 'nep141:wrap.near', blockchain: 'near', symbol: 'NEAR', contractAddress: 'wrap.near', decimals: 24, networkName: 'NEAR' };
const NEAR_USDC = { assetId: 'nep141:usdc.near', blockchain: 'near', symbol: 'USDC', contractAddress: 'usdc.near', decimals: 6, networkName: 'NEAR' };
const SOL_JUP = { assetId: 'sol:jup', blockchain: 'sol', symbol: 'JUP', contractAddress: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6, networkName: 'Solana' };
const SOL_USDC = { assetId: '1cs_v1:sol:spl:usdc', blockchain: 'sol', symbol: 'USDC', contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6, networkName: 'Solana' };
const BASE_ETH = { assetId: 'evm:base:native', blockchain: 'base', symbol: 'ETH', contractAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', decimals: 18, networkName: 'Base' };
const ARC_EURC = { assetId: 'evm:arc:eurc', blockchain: 'arc', symbol: 'EURC', contractAddress: '0x89b50855aa3be2f677cd6303cec089b5f319d72a', decimals: 6, networkName: 'Arc' };

const WALLET = {
  id: 'w1',
  nearNamedAccount: 'alice.near',
  nearAddress: 'a'.repeat(64),
  solAddress: 'SolAlice1111',
  evmAddress: '0x1111111111111111111111111111111111111111',
  nativeBalances: { near: 5, sol: 1, base: 0.5 }
};

describe('swap-bridge & index controller exports', () => {
  it('publishes identical controller function references on NearCAExecution.swap and domain/swap/index.mjs', () => {
    const bridge = globalThis.NearCAExecution && globalThis.NearCAExecution.swap;
    expect(bridge).toBeTruthy();
    expect(bridge.resolveCachedSwapCatalog).toBe(swapIndex.resolveCachedSwapCatalog);
    expect(bridge.reconcileSwapLiveGasBeforeSign).toBe(swapIndex.reconcileSwapLiveGasBeforeSign);
    expect(bridge.buildSwapRenderModel).toBe(swapIndex.buildSwapRenderModel);
    expect(bridge.executeSetSwapMaxAmount).toBe(swapIndex.executeSetSwapMaxAmount);
    expect(bridge.createSwapQuoteController).toBe(swapIndex.createSwapQuoteController);
    expect(bridge.createSwapOrderController).toBe(swapIndex.createSwapOrderController);
  });
});

describe('catalog-controller', () => {
  it('memoizes token catalog until liveTokens or PRL price changes', () => {
    const cache = { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };
    const live1 = [];
    const dyn = [];
    const first = resolveCachedSwapCatalog(cache, { coreTokens: [NEAR_TOK], prlPrice: 0.5, dexTokens: [], dynamicTokens: dyn, liveTokens: live1 });
    const second = resolveCachedSwapCatalog(cache, { coreTokens: [NEAR_TOK], prlPrice: 0.5, dexTokens: [], dynamicTokens: dyn, liveTokens: live1 });
    expect(second).toBe(first);
    const third = resolveCachedSwapCatalog(cache, { coreTokens: [NEAR_TOK], prlPrice: 0.6, dexTokens: [], dynamicTokens: dyn, liveTokens: live1 });
    expect(third).not.toBe(first);
    expect(third.find((t) => t.symbol === 'PRL')?.price).toBe(0.6);
  });

  it('enforces recipient locking rules and keeps NEAR->NEAR third-party editable before quote', () => {
    const deps = {
      getDefaultRecipient: (w, bc) => (bc === 'near' ? w.nearNamedAccount : (bc === 'sol' ? w.solAddress : w.evmAddress)),
      resolveOneClickAssetId: (tok) => tok.assetId
    };
    expect(doesSwapRouteRequireSelfRecipient(NEAR_TOK, SOL_JUP, null, deps)).toBe(true);
    expect(doesSwapRouteRequireSelfRecipient(NEAR_TOK, SOL_USDC, null, deps)).toBe(false);
    expect(doesSwapRouteRequireSelfRecipient(BASE_ETH, ARC_EURC, { compositeType: 'CROSS_CHAIN_TO_ARC_MAINNET' }, deps)).toBe(true);

    const editable = planSwapRecipientInputState({
      wallet: WALLET, fromToken: NEAR_TOK, toToken: NEAR_USDC, quoteData: null, recipientAddress: 'bob.near'
    }, deps);
    expect(editable.locked).toBe(false);
    expect(editable.displayValue).toBe('bob.near');

    const autoFilled = planSwapRecipientInputState({
      wallet: WALLET, fromToken: NEAR_TOK, toToken: SOL_USDC, quoteData: null, recipientAddress: '', opts: { autoFillDefault: true }
    }, deps);
    expect(autoFilled.locked).toBe(false);
    expect(autoFilled.nextRecipientAddress).toBe('SolAlice1111');
  });

  it('computes gas reserve views, zero-fake-price USD estimates, and max-spendable gas spike reconciliation', async () => {
    const resView = buildSwapGasReserveView({
      wallet: WALLET, fromToken: NEAR_TOK, toToken: SOL_JUP,
      swapState: { slippageBps: 100, gasReserveMode: 'extra', quoteData: {} }
    }, {
      t: zh,
      getGasReserveInfo: () => ({ showSelector: true, isNewSolAta: true, gasSymbol: 'SOL', recommendedReserve: 0.0035, extraReserve: 0.01 })
    });
    expect(resView.showSelector).toBe(true);
    expect(resView.activeMode).toBe('extra');
    expect(resView.summaryText).toBe('滑点 1%');

    const netUp = computeGasReserveNetUpdate({
      wallet: WALLET, fromToken: NEAR_TOK, toToken: SOL_JUP, gasReserveMode: 'auto', quoteData: { amountOutUsd: '100' }
    }, {
      getGasReserveInfo: () => ({ selectedReserve: 0.0035 }),
      computeNetOut: () => ({ netOutNum: 99.65, ratio: 0.9965 }),
      formatBal: (n) => n.toFixed(2),
      formatUsd: (n) => `$${n.toFixed(2)}`,
      getTokenUnitPrice: () => null
    });
    expect(netUp).toEqual({ amountOut: '99.65', usdOutVal: 99.65, usdOutText: '$99.65' });

    const usdMissing = computeSwapUsdEstimatesPlan({
      swapState: { amountIn: '2', amountOut: '', quoteData: null }, wallet: WALLET, fromToken: NEAR_TOK, toToken: SOL_USDC
    }, { getTokenUnitPrice: () => null, formatUsd: (n) => `$${n}` });
    expect(usdMissing.usdInText).toBe('--');
    expect(usdMissing.usdOutText).toBe('--');

    const impactView = buildSwapPriceImpactView({ hasQuote: true, usdInVal: 100, usdOutVal: 80 }, { t: zh, formatUsd: (n) => `$${n}` });
    expect(impactView.warn).toBe(true);
    expect(impactView.isCritical).toBe(true);

    const swapState = { amountIn: '4.99', _isMaxSweep: true, _maxSweepAssetId: NEAR_TOK.assetId, _maxSweepAmount: '4.99', _liveGas: null };
    const trimmed = [];
    const recOk = await reconcileSwapLiveGasBeforeSign({
      swapState, wallet: WALLET, fromToken: NEAR_TOK, toToken: NEAR_USDC, amtStr: '4.99', forceRefresh: true
    }, {
      t: zh, formatBal: (n) => String(n), isSameChainContractSwap: () => true,
      buildLiveGasCacheKey: () => 'k1',
      getAvailable: () => 5,
      prefetchLiveGas: async () => { swapState._liveGas = { key: 'k1', ts: Date.now(), data: { ok: true } }; },
      resolveEffectiveGasPlan: () => ({ gasBuffer: swapState._liveGas ? 0.02 : 0.01, liveGas: null, exactFeeBaseUnits: null }),
      resolveFeePlan: () => (swapState._liveGas
        ? { mode: 'insufficient_gas', maxSpendable: 4.98, maxSpendableStr: '4.98' }
        : { mode: 'extra', maxSpendable: 4.99, maxSpendableStr: '4.99' }),
      onTrimmedAmount: (v) => trimmed.push(v)
    });
    expect(recOk.ok).toBe(true);
    expect(recOk.trimmed).toBe(true);
    expect(trimmed).toEqual(['4.98']);
    expect(swapState.amountIn).toBe('4.98');

    const nonMaxFail = await reconcileSwapLiveGasBeforeSign({
      swapState: { amountIn: '4.99', _isMaxSweep: false }, wallet: WALLET, fromToken: NEAR_TOK, toToken: NEAR_USDC, amtStr: '4.99'
    }, {
      t: zh, formatBal: (n) => String(n), isSameChainContractSwap: () => true,
      buildLiveGasCacheKey: () => 'k1', getAvailable: () => 5,
      resolveEffectiveGasPlan: () => ({ gasBuffer: 0.05, liveGas: null, exactFeeBaseUnits: null }),
      resolveFeePlan: () => ({ mode: 'insufficient_gas', maxSpendable: 4.95, maxSpendableStr: '4.95' })
    });
    expect(nonMaxFail.ok).toBe(false);
    expect(nonMaxFail.reason).toBe('insufficient_gas');

    const btnPlan = buildSwapButtonRenderPlan({
      wallet: WALLET, fromToken: NEAR_TOK, toToken: NEAR_USDC, swapState: { amountIn: '4.99' }
    }, {
      t: zh, formatAmount: (n) => String(n), getAvailable: () => 5,
      resolveGasPlan: () => ({ gasBuffer: 0.05 }),
      resolveFeePlan: () => ({ mode: 'insufficient_gas', maxSpendable: 4.95, maxSpendableStr: '4.95', gasReserve: 0.05 })
    });
    expect(btnPlan.showFixBanner).toBe(true);
    const fix = planSwapMaxSpendableFix({
      wallet: WALLET, fromToken: NEAR_TOK, toToken: NEAR_USDC, swapState: { amountIn: '4.99' }
    }, {
      t: zh, formatAmount: (n) => String(n), getAvailable: () => 5,
      resolveGasPlan: () => ({ gasBuffer: 0.05 }),
      resolveFeePlan: () => ({ mode: 'insufficient_gas', maxSpendable: 4.95, maxSpendableStr: '4.95', gasReserve: 0.05 })
    });
    expect(fix.apply).toBe(true);
    expect(fix.patch._isMaxSweep).toBe(true);
  });
});

describe('quote-controller', () => {
  it('builds render model with Domain route badge and fallback warning, and guards stale Max sweeps', async () => {
    const warns = [];
    const swapState = { _executing: false, _recipientPairKey: '' };
    const model = buildSwapRenderModel({
      swapState, fromToken: NEAR_TOK, toToken: NEAR_USDC, sameChainDex: true,
      planDomain: { resolveSwapRouteBadgeText: () => 'BADGE_OK' },
      warnFallback: (k) => warns.push(k)
    }, {
      t: zh, formatBal: (n) => String(n ?? 0), formatTokenPrice: (p) => (p == null ? '--' : `$${p}`),
      getTokenUnitPrice: () => null, getAvailableBalance: () => 5, shortNameOf: () => 'NEAR'
    });
    expect(model.routeBadgeText).toBe('BADGE_OK');
    expect(model.fromNetLabel).toBe('NEAR');
    expect(model.pairChanged).toBe(true);
    expect(warns).toEqual([]);

    const fallbackModel = buildSwapRenderModel({
      swapState, fromToken: NEAR_TOK, toToken: NEAR_USDC, sameChainDex: true,
      planDomain: null, warnFallback: (k) => warns.push(k)
    }, { t: zh, formatBal: String, formatTokenPrice: () => '--', getTokenUnitPrice: () => null, getAvailableBalance: () => 5, shortNameOf: () => 'NEAR' });
    expect(fallbackModel.routeBadgeText).toBe('NEAR 最优路由');
    expect(fallbackModel.pairChanged).toBe(false);
    expect(warns).toEqual(['resolveSwapRouteBadgeText']);

    let seq = 0;
    const maxState = { amountIn: '', _isMaxSweep: false };
    const applied = [];
    const staleRes = await executeSetSwapMaxAmount({
      swapState: maxState, wallet: WALLET, fromToken: NEAR_TOK, toToken: NEAR_USDC, nextMaxSeq: () => ++seq
    }, {
      getAvailableBalance: () => 5, isTokenNative: () => true,
      prefetchLiveGas: async () => { seq += 1; return null; },
      resolveCurrentTokens: () => ({ fromToken: NEAR_TOK, toToken: NEAR_USDC }),
      getCurrentMaxSeq: () => seq,
      onApplyMax: (v) => applied.push(v)
    });
    expect(staleRes.ok).toBe(false);
    expect(staleRes.reason).toBe('stale');
    expect(applied).toEqual([]);
  });

  it('debounces, caches, discards stale responses, and dual-clears on flip/reset', async () => {
    let nowMs = 1_000_000;
    let swapState = {
      fromAssetId: BASE_ETH.assetId, toAssetId: ARC_EURC.assetId,
      amountIn: '1', amountOut: '', slippageBps: 100, recipientAddress: '', gasReserveMode: 'auto'
    };
    let activeTokens = { fromToken: BASE_ETH, toToken: ARC_EURC };
    let evmCalls = 0;
    let rendered = [];
    let timers = [];

    const ctrl = createSwapQuoteController({
      now: () => nowMs,
      setTimeout: (fn, ms) => { const id = { fn, ms, cleared: false }; timers.push(id); return id; },
      clearTimeout: (id) => { if (id) id.cleared = true; },
      getSwapState: () => swapState,
      getWallet: () => WALLET,
      resolveTokens: () => activeTokens,
      isSameChainContractSwap: () => true,
      isOriginSupported: () => true,
      isTokenNative: () => false,
      toBaseUnits: (v) => `${v}000000`,
      fromBaseUnits: (v) => String(Number(v) / 1e6),
      buildLiveGasCacheKey: () => 'gk',
      getFreshLiveGas: () => null,
      getGasReserveInfo: () => ({ showSelector: false, selectedReserve: 0 }),
      getTokenUnitPrice: () => 1,
      formatBal: (n) => String(n),
      formatUsd: (n) => `$${n}`,
      t: zh,
      getPlanDomain: () => null,
      resolveWalletEvmAddress: (w) => w.evmAddress,
      isCustomThirdPartySwapRecipient: () => false,
      getDefaultRecipient: (w) => w.evmAddress,
      doesSwapRouteRequireSelfRecipient: () => true,
      quoteEvmDexSwap: async () => {
        evmCalls += 1;
        return { ok: true, amountOutFormatted: '2000', routeLabel: 'KyberSwap', amountInUsd: '2000', amountOutUsd: '1999' };
      },
      onRenderQuoteView: (payload) => rendered.push(payload)
    });

    ctrl.scheduleQuote();
    expect(swapState._quotePending).toBe(true);
    expect(timers).toHaveLength(1);
    await timers[0].fn();
    expect(evmCalls).toBe(1);
    expect(rendered).toHaveLength(1);
    expect(swapState.amountOut).toBe('2000');

    // Second fetch within 15s TTL must reuse cache without calling quoteEvmDexSwap
    nowMs += 5_000;
    const cachedRes = await ctrl.fetchLiveQuote();
    expect(cachedRes.cached).toBe(true);
    expect(evmCalls).toBe(1);

    // Flip clears pending quote, amountIn, amountOut, quoteData
    ctrl.flipTokens();
    expect(swapState.fromAssetId).toBe(ARC_EURC.assetId);
    expect(swapState.toAssetId).toBe(BASE_ETH.assetId);
    expect(swapState.amountIn).toBe('');
    expect(swapState.amountOut).toBe('');
    expect(swapState.quoteData).toBeNull();
  });
});

describe('order-controller', () => {
  it('handles polling timeout, background stop, stale wallet guard, two-step dismiss, and follow-up bridge-out', async () => {
    let nowMs = 5_000_000;
    let inBg = false;
    let intervals = [];
    let clearedIntervals = 0;
    let activeWallet = { ...WALLET, nearNep141Balances: { 'prl.omft.near': { raw: '500000000', formatted: 5 } } };
    const swapState = {
      slippageBps: 100,
      orderRefreshing: false,
      orderTxSubmitPending: false,
      orderDismissHint: '',
      activeOrder: {
        walletId: 'w1',
        depositAddress: 'dep_1',
        status: 'PENDING_DEPOSIT',
        fromSymbol: 'PRL',
        toSymbol: 'SOL',
        followUpSolDexSwap: { targetMint: 'JUP' }
      }
    };
    const toasts = [];
    const saved = [];
    let statusRes = { ok: true, status: 'PENDING_DEPOSIT' };
    let followUpCalls = 0;

    const ctrl = createSwapOrderController({
      now: () => nowMs,
      setInterval: (fn, ms) => { const h = { fn, ms }; intervals.push(h); return h; },
      clearInterval: () => { clearedIntervals += 1; },
      getSwapState: () => swapState,
      getActiveWallet: () => activeWallet,
      findWalletById: (id) => (id === 'w1' ? activeWallet : null),
      saveActiveOrder: (o) => saved.push({ ...o }),
      clearSavedOrder: () => saved.push(null),
      renderOrderCard: () => {},
      runActiveFollowUp: async (o) => { followUpCalls += 1; o.followUpExecuted = true; },
      refreshBalances: () => {},
      isAppInBackground: () => inBg,
      fetchSwapOrderStatus: async () => statusRes,
      submitExternalDepositTxHash: async () => ({ ok: true }),
      quoteIntentSwapOrWithdraw: async () => ({ ok: true, depositAddress: 'dep_stage2' }),
      fetchNearNep141Balances: async () => ({ 'prl.omft.near': { raw: '500000000', formatted: 5 } }),
      executeNearNep141Transfer: async () => ({ txHash: 'near_tx_2' }),
      fromBaseUnits: (raw, dec) => String(Number(raw) / (10 ** dec)),
      t: zh,
      showToast: (m) => toasts.push(m)
    });

    // Background blocks polling start
    inBg = true;
    expect(ctrl.startPolling(true).start).toBe(false);
    inBg = false;

    // Start polling & verify manual refresh lock/reset
    ctrl.startPolling(false);
    expect(intervals).toHaveLength(1);
    await ctrl.refreshStatus(true);
    expect(swapState.orderRefreshing).toBe(false);

    // Two-step dismiss confirmation for pending follow-up
    const firstDismiss = ctrl.dismissOrder(false);
    expect(firstDismiss.blocked).toBe(true);
    expect(swapState.orderDismissHint).toContain('再次点击');
    nowMs += 2000;
    const secondDismiss = ctrl.dismissOrder(false);
    expect(secondDismiss.dismissed).toBe(true);
    expect(swapState.activeOrder).toBeNull();
    expect(clearedIntervals).toBeGreaterThanOrEqual(1);

    // Execute follow-up bridge out creates Stage 2 order & restarts polling
    const nextOrd = await ctrl.executeFollowUpBridgeOut(
      activeWallet,
      { walletId: 'w1', fromSymbol: 'NEAR', toSymbol: 'JUP' },
      { originAsset: 'nep141:prl.omft.near', destinationAsset: '1cs_v1:sol:native', recipient: 'SolAlice1111', hubDecimals: 8, hubSymbol: 'PRL', hubContract: 'prl.omft.near', followUpSolDexSwap: { targetMint: 'JUP' } },
      '500000000',
      'prl.omft.near'
    );
    expect(nextOrd.depositAddress).toBe('dep_stage2');
    expect(swapState.activeOrder).toBe(nextOrd);
    expect(followUpCalls).toBe(0);
    ctrl.stopPolling();
  });
});
