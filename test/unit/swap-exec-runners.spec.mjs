import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as execRunnerShared from '../../src/domain/swap/exec-runner-shared.mjs';
import * as execRunnerSmart from '../../src/domain/swap/exec-runner-smart.mjs';
import * as execRunnerCore from '../../src/domain/swap/exec-runner-core.mjs';
import * as execRunnerPrl from '../../src/domain/swap/exec-runner-prl.mjs';
import * as execRunnerArc from '../../src/domain/swap/exec-runner-arc.mjs';
import * as execRunnerRelay from '../../src/domain/swap/exec-runner-relay.mjs';
import * as swapIndex from '../../src/domain/swap/index.mjs';
import { SWAP_EXEC_DOMAIN } from '../../src/domain/swap/exec-bridge.mjs';

const ROOT = resolve(process.cwd());

const CONSTANTS = {
  DEFAULT_REFERRAL_ACCOUNT: 'ref.near',
  PRL_NEAR_ASSET_ID: 'nep141:pearl.near',
  PRL_NEAR_CONTRACT: 'pearl.near',
  PRL_PEARL_ASSET_ID: '1cs_v1:prl:native',
  NEAR_USDC_ASSET_ID: 'nep141:usdc.near',
  NEAR_USDC_CONTRACT: 'usdc.near',
  QTC_NEAR_ASSET_ID: 'nep141:qtc.near',
  QTC_NEAR_CONTRACT: 'qtc.near',
  ARC_USDC_CONTRACT: '0x3600000000000000000000000000000000000000',
  BASE_USDC_EVM: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  BASE_USDC_1CLICK_ID: 'nep141:base-usdc'
};

function makeHarness(overrides = {}) {
  const events = {
    toasts: [],
    errors: [],
    activities: [],
    savedOrders: [],
    polls: [],
    submittedHashes: [],
    steps: [],
    stepperFinishes: [],
    refreshed: 0,
    cleared: 0,
    modalClosed: 0,
    executingStates: []
  };
  let activeOrder = null;
  let quoteData = overrides.quoteData !== undefined ? overrides.quoteData : { quotedAt: 100_000, amountOut: '1000000' };
  const fromToken = overrides.fromToken || {
    symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near', assetId: 'nep141:wrap.near'
  };
  const toToken = overrides.toToken || {
    symbol: 'USDC', blockchain: 'near', decimals: 6, contractAddress: 'usdc.near', assetId: 'nep141:usdc.near'
  };
  const input = {
    wallet: {
      id: 'w_exec_1',
      name: 'Main',
      nearNamedAccount: 'alice.near',
      nearAddress: '1'.repeat(64),
      solAddress: 'SoL1111111111111111111111111111111111111111',
      evmAddress: '0x1111111111111111111111111111111111111111'
    },
    fromToken,
    toToken,
    amt: 1,
    amtStr: '1',
    avail: 10,
    effectiveAvail: 10,
    isNative: true,
    gasBuf: 0.005,
    originGasOverride: { gasBuffer: 0.005, meta: {} },
    deferExpiredLiveGasCheck: false,
    minNativeGas: 0,
    nativeGasBal: 10,
    baseEthBal: 0.1,
    slippageBps: 100,
    gasReserveMode: 'auto',
    recipientInput: '',
    defaultToRecipient: 'alice.near',
    defaultFromRecipient: 'alice.near',
    isThirdParty: false,
    sameChainDex: true,
    originIsPrl: false,
    destIsPrl: false,
    constants: CONSTANTS,
    ...(overrides.input || {})
  };
  const ports = {
    t: (zh, en) => en || zh,
    shortenAddr: (s) => String(s || '').slice(0, 6),
    now: () => 105_000,
    toUserFriendlyError: (e, _zh, en) => (e && e.message) || en,
    toBaseUnits: (s, d) => String(BigInt(Math.round(Number(s) * 1e6)) * (10n ** BigInt(Math.max(0, d - 6)))),
    fromBaseUnits: (r, d) => String(Number(r) / (10 ** d)),
    getNativeGasReserve: () => 0.002,
    getEvmChainId: () => 8453,
    getQuoteData: () => quoteData,
    clearQuoteData: () => { quoteData = null; },
    getLastError: () => '',
    setSwapError: (e) => events.errors.push(e),
    showToast: (m) => events.toasts.push(m),
    setExecuting: (f) => events.executingStates.push(Boolean(f)),
    setControlsDisabled: () => {},
    updatePrimaryButtonState: () => {},
    clearSwapAmountAndQuote: () => { events.cleared += 1; },
    fetchLiveQuote: async () => {},
    computePriceImpact: () => null,
    doesRouteRequireSelfRecipient: () => false,
    buildTxFlowPlan: () => ({ previewConfig: {}, steps: [{ title: 'Step 1' }, { title: 'Step 2' }] }),
    openTxPreviewModalAsync: async () => true,
    showConfirmDialogAsync: async () => true,
    closeTxFlowModal: () => { events.modalClosed += 1; },
    verifySecurityAuthAsync: async () => true,
    createTxStepperController: () => ({
      setStep: (i, st, opts) => events.steps.push({ i, st, opts }),
      finish: (ok, opts) => events.stepperFinishes.push({ ok, opts })
    }),
    validateSufficientChainBalance: () => {},
    validateNearGasRequirement: () => {},
    ensureWalletSigningKeysAsync: async () => {},
    ensureEthersLoaded: async () => {},
    getTargetChainGasReserveInfo: () => ({ selectedReserve: 0, isNewSolAta: false }),
    recordActivity: (r) => events.activities.push(r),
    setActiveOrder: (o) => { activeOrder = o; },
    saveActiveOrder: (o) => events.savedOrders.push(o),
    isActiveOrderResumable: () => Boolean(activeOrder && activeOrder.followUpFailed),
    isCurrentActiveWallet: () => true,
    renderOrderCard: () => {},
    startPolling: (o) => events.polls.push(o),
    refreshBalances: () => { events.refreshed += 1; },
    syncWalletNativeBalance: () => {},
    readNearNep141Balance: async () => 10,
    fetchNearNep141Balances: async () => ({}),
    fetchSolanaBalances: async () => ({ nativeSol: 1, nativeLamports: '1000000000' }),
    fetchEvmBalances: async () => ({ nativeRaw: '1000000000000000000', nativeFormatted: 1, tokenRaw: '1000000' }),
    quoteNearRefFinanceSwap: async () => ({ ok: true, actions: [{ pool_id: 1 }], amountOut: '1000000' }),
    executeNearRefFinanceSwap: async () => ({ txHash: 'near_ref_tx_1', amountOut: '1000000' }),
    quoteSolanaJupiterSwap: async () => ({ ok: true, outAmount: '1000000' }),
    executeSolanaJupiterSwap: async () => ({ txHash: 'sol_jup_tx_1' }),
    quoteEvmDexSwap: async () => ({ ok: true, routeSource: 'kyber', routeData: { raw: 1 }, amountOut: '1000000' }),
    executeEvmDexSwap: async () => ({ txHash: 'evm_dex_tx_1' }),
    executeNearNep141Transfer: async () => ({ txHash: 'nep141_tx_1' }),
    executeSolanaNativeTransfer: async () => ({ txHash: 'sol_native_tx_1' }),
    broadcastOriginDepositTx: async () => ({ txHash: 'origin_tx_1' }),
    quoteIntentSwapOrWithdraw: async () => ({ ok: true, depositAddress: 'dep_addr_1', amountOut: '1000000' }),
    submitExternalDepositTxHash: async (arg) => events.submittedHashes.push(arg),
    quoteRelayBridge: async () => ({ ok: true, steps: [{ data: '0x' }], amountOut: '1000000' }),
    executeEvmRawSteps: async () => ({ txHash: 'evm_raw_tx_1' }),
    hasExecuteEvmRawSteps: true,
    hasConfidentialDeposit: true,
    requestNearcomConfidentialDeposit: async () => ({ ok: true, depositAddress: 'conf_dep_1', proof: { id: 1 } }),
    hasWaitForSolanaTxConfirmation: true,
    waitForSolanaTxConfirmation: async () => true,
    hasWaitForEvmTxConfirmation: true,
    waitForEvmTxConfirmation: async () => true,
    hasEnsureNearNep141StorageRegistered: true,
    ensureNearNep141StorageRegistered: async () => {},
    ...(overrides.ports || {})
  };
  return { input, ports, events, getActiveOrder: () => activeOrder };
}

describe('Swap execution Domain runners', () => {
  it('SWAP_EXEC_DOMAIN and domain/swap/index.mjs expose exact exec-runner function references', () => {
    expect(SWAP_EXEC_DOMAIN).toBeTruthy();
    for (const target of [SWAP_EXEC_DOMAIN, swapIndex]) {
      expect(target.runSwapExecutionCore).toBe(execRunnerCore.runSwapExecutionCore);
      expect(target.runPrlSwapRoutes).toBe(execRunnerPrl.runPrlSwapRoutes);
      expect(target.runRelaySwapRoutes).toBe(execRunnerRelay.runRelaySwapRoutes);
      expect(target.runSameChainSwapRoute).toBe(execRunnerSmart.runSameChainSwapRoute);
      expect(target.runConfidentialSwapRoute).toBe(execRunnerSmart.runConfidentialSwapRoute);
      expect(target.runSmartHubSwapRoute).toBe(execRunnerSmart.runSmartHubSwapRoute);
      expect(target.commitInTransitSwapOrder).toBe(execRunnerShared.commitInTransitSwapOrder);
      expect(target.runEvmToArcMainnet).toBe(execRunnerArc.runEvmToArcMainnet);
    }
  });

  it('runSwapExecutionCore aborts on preflight error before locking UI or fetching quotes', async () => {
    let quoteFetched = false;
    const { input, ports, events } = makeHarness({
      ports: {
        validateSufficientChainBalance: () => { throw new Error('NEAR 余额不足 (当前可用: 0.1)'); },
        fetchLiveQuote: async () => { quoteFetched = true; }
      }
    });
    const res = await execRunnerCore.runSwapExecutionCore({ input, ports });
    expect(res.executed).toBe(false);
    expect(res.reason).toBe('preflight_failed');
    expect(quoteFetched).toBe(false);
    expect(events.executingStates).toEqual([]);
    expect(events.errors[0]).toContain('NEAR 余额不足');
  });

  it('runSwapExecutionCore executes same-chain NEAR Ref swap, clears form, and refreshes balances', async () => {
    const { input, ports, events } = makeHarness();
    const res = await execRunnerCore.runSwapExecutionCore({ input, ports });
    expect(res).toEqual({ executed: true, route: 'same_chain' });
    expect(events.activities[0].txHash).toBe('near_ref_tx_1');
    expect(events.cleared).toBe(1);
    expect(events.refreshed).toBe(1);
    expect(events.executingStates).toEqual([true, false]);
  });

  it('runSwapExecutionCore closes modal and preserves form on auth cancellation', async () => {
    const { input, ports, events } = makeHarness({
      ports: { verifySecurityAuthAsync: async () => false }
    });
    const res = await execRunnerCore.runSwapExecutionCore({ input, ports });
    expect(res).toEqual({ executed: false, reason: 'auth_cancelled' });
    expect(events.modalClosed).toBe(1);
    expect(events.cleared).toBe(0);
  });

  it('runSwapExecutionCore executes NEARCOM_CONFIDENTIAL_SWAP and persists followUpConfidentialSwap', async () => {
    const { input, ports, events, getActiveOrder } = makeHarness({
      quoteData: {
        quotedAt: 100_000,
        compositeType: 'NEARCOM_CONFIDENTIAL_SWAP',
        originAsset: 'nep141:wrap.near',
        originChain: 'near',
        destinationAsset: 'nep141:eth.omft.near',
        destinationChain: 'eth',
        serviceFeeBps: 25
      },
      toToken: { symbol: 'ETH', blockchain: 'eth', decimals: 18, contractAddress: '', assetId: 'nep141:eth.omft.near' },
      input: { sameChainDex: false, defaultToRecipient: '0x1111111111111111111111111111111111111111' }
    });
    const res = await execRunnerCore.runSwapExecutionCore({ input, ports });
    expect(res).toEqual({ executed: true, route: 'confidential' });
    const order = getActiveOrder();
    expect(order.depositAddress).toBe('conf_dep_1');
    expect(order.followUpConfidentialSwap.originAsset).toBe('nep141:wrap.near');
    expect(events.polls.length).toBe(1);
    expect(events.cleared).toBe(1);
  });

  it('runPrlSwapRoutes handles Sub-route A (NEAR->PRL L1) and Sub-route C (External->PRL)', async () => {
    const hA = makeHarness({
      fromToken: { symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near', assetId: 'nep141:wrap.near' },
      toToken: { symbol: 'PRL', blockchain: 'prl', decimals: 8, contractAddress: '', assetId: 'nep141:prl.omft.near' },
      input: { sameChainDex: false, originIsPrl: false, destIsPrl: true, defaultToRecipient: 'prl1dest' },
      quoteData: { quotedAt: 100_000, refQuote: { ok: true, amountOut: '100000000' } },
      ports: { runPrlRoutes: (ctx) => execRunnerPrl.runPrlSwapRoutes(ctx, hA.ports) }
    });
    const resA = await execRunnerCore.runSwapExecutionCore({ input: hA.input, ports: hA.ports });
    expect(resA).toEqual({ executed: true, route: 'prl_a' });
    expect(hA.getActiveOrder().fromSymbol).toBe('PRL');
    expect(hA.getActiveOrder().originTxHash).toBe('nep141_tx_1');

    const hC = makeHarness({
      fromToken: { symbol: 'SOL', blockchain: 'sol', decimals: 9, contractAddress: '', assetId: 'nep141:sol.omft.near' },
      toToken: { symbol: 'PRL', blockchain: 'prl', decimals: 8, contractAddress: '', assetId: 'nep141:prl.omft.near' },
      input: { sameChainDex: false, originIsPrl: false, destIsPrl: true, defaultToRecipient: 'prl1dest' },
      quoteData: { quotedAt: 100_000 },
      ports: { runPrlRoutes: (ctx) => execRunnerPrl.runPrlSwapRoutes(ctx, hC.ports) }
    });
    const resC = await execRunnerCore.runSwapExecutionCore({ input: hC.input, ports: hC.ports });
    expect(resC).toEqual({ executed: true, route: 'prl_c' });
    expect(hC.getActiveOrder().followUpRefSwap.followUpBridgeOut.recipient).toBe('prl1dest');
  });

  it('runRelaySwapRoutes handles EVM_TO_ARC_MAINNET, CROSS_CHAIN_TO_ARC_MAINNET, ARC_MAINNET_TO_CROSS_CHAIN, and 1Click', async () => {
    const hEvmArc = makeHarness({
      fromToken: { symbol: 'ETH', blockchain: 'base', decimals: 18, contractAddress: '', assetId: '1cs_v1:base:native' },
      toToken: { symbol: 'ARCX', blockchain: 'arc', decimals: 18, contractAddress: '0xarcx', assetId: 'arc:arcx' },
      input: { sameChainDex: false, defaultToRecipient: '0x1111111111111111111111111111111111111111' },
      quoteData: { quotedAt: 100_000, compositeType: 'EVM_TO_ARC_MAINNET', bridgeQuote: { amountOut: '2000000' } },
      ports: { runRelayRoutes: (ctx) => execRunnerRelay.runRelaySwapRoutes(ctx, hEvmArc.ports) }
    });
    expect(await execRunnerCore.runSwapExecutionCore({ input: hEvmArc.input, ports: hEvmArc.ports })).toEqual({ executed: true, route: 'evm_to_arc' });
    expect(hEvmArc.getActiveOrder().status).toBe('PENDING_ARC_BRIDGE');
    expect(hEvmArc.getActiveOrder().followUpArcDexSwap.destContract).toBe('0xarcx');

    const hToArc = makeHarness({
      fromToken: { symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near', assetId: 'nep141:wrap.near' },
      toToken: { symbol: 'USDC', blockchain: 'arc', decimals: 6, contractAddress: CONSTANTS.ARC_USDC_CONTRACT, assetId: 'arc:usdc' },
      input: { sameChainDex: false, defaultToRecipient: '0x1111111111111111111111111111111111111111' },
      quoteData: { quotedAt: 100_000, compositeType: 'CROSS_CHAIN_TO_ARC_MAINNET', baseBridgeRaw: '1000000' },
      ports: { runRelayRoutes: (ctx) => execRunnerRelay.runRelaySwapRoutes(ctx, hToArc.ports) }
    });
    expect(await execRunnerCore.runSwapExecutionCore({ input: hToArc.input, ports: hToArc.ports })).toEqual({ executed: true, route: 'to_arc' });
    expect(hToArc.getActiveOrder().followUpArcRelay.direction).toBe('base_to_arc');

    const hFromArc = makeHarness({
      fromToken: { symbol: 'USDC', blockchain: 'arc', decimals: 6, contractAddress: CONSTANTS.ARC_USDC_CONTRACT, assetId: 'arc:usdc' },
      toToken: { symbol: 'SOL', blockchain: 'sol', decimals: 9, contractAddress: '', assetId: 'nep141:sol.omft.near' },
      input: { sameChainDex: false, isNative: false, defaultToRecipient: 'SoL1111111111111111111111111111111111111111' },
      quoteData: { quotedAt: 100_000, compositeType: 'ARC_MAINNET_TO_CROSS_CHAIN', stage3Quote: { amountOut: '500000000' } },
      ports: { runRelayRoutes: (ctx) => execRunnerRelay.runRelaySwapRoutes(ctx, hFromArc.ports) }
    });
    expect(await execRunnerCore.runSwapExecutionCore({ input: hFromArc.input, ports: hFromArc.ports })).toEqual({ executed: true, route: 'arc_to_cross' });
    expect(hFromArc.getActiveOrder().status).toBe('PENDING_BASE_BRIDGE');
    expect(hFromArc.getActiveOrder().followUpBaseOneClick.destBlockchain).toBe('sol');
  });

  it('Domain exec-runner modules hold zero private key / mnemonic fields', () => {
    const files = [
      'src/domain/swap/exec-runner-shared.mjs',
      'src/domain/swap/exec-runner-smart.mjs',
      'src/domain/swap/exec-runner-core.mjs',
      'src/domain/swap/exec-runner-prl.mjs',
      'src/domain/swap/exec-runner-arc.mjs',
      'src/domain/swap/exec-runner-relay.mjs'
    ];
    for (const rel of files) {
      const text = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(text).not.toMatch(/PrivateKey|PrivateSeed|mnemonic/);
    }
  });
});
