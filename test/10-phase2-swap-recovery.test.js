'use strict';

  const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  state,
  uiController,
  TEST_MNEMONIC,
  jsonResponse,
  withMockedFetch,
  withMockedStorage
} = require('./helpers.js');

test('Phase 2.1: Non-native swap button blocks when source-chain native gas is insufficient (behavioral)', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = state.normalizeWalletRecord({
      id: 'w_swap_gas',
      name: 'Gas Check Wallet',
      mnemonic: TEST_MNEMONIC,
      evmAddress: '0x1111111111111111111111111111111111111111',
      nearAddress: '1111111111111111111111111111111111111111111111111111111111111111',
      nativeBalances: { eth: 0.00001, near: 1.0 } // ETH gas below reserve!
    });
    state.setWalletErc20Balance(w, 'eth', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 500);
    state.wallets = [w];
    state.activeWalletId = w.id;

    const btnState = uiController.evaluateSwapButtonState({
      wallet: w,
      fromToken: {
        assetId: '1cs_v1:eth:erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        blockchain: 'eth',
        symbol: 'USDC',
        decimals: 6,
        contractAddress: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
      },
      toToken: {
        assetId: '1cs_v1:near:nep141:wrap.near',
        blockchain: 'near',
        symbol: 'NEAR',
        decimals: 24,
        contractAddress: 'wrap.near'
      },
      amountIn: '10',
      isQuoting: false,
      quoteError: '',
      quoteData: { amountOutFormatted: '2.5', quotedAt: Date.now() }
    });
    assert.equal(btnState.disabled, true);
    assert.equal(btnState.reason, 'insufficient_gas');
  });
});

test('Phase 2.2: PRL recovery, followUpDclSwap, and Arc->Base->PRL Stage 3 parameters are complete', async () => {
  const { runPrlSwapRoutes } = require('../src/domain/swap/exec-runner-prl.mjs');
  const savedOrders = [];
  const makeCtx = (overrides = {}) => ({
    wallet: { id: 'w_p2', solAddress: 'SoL111', evmAddress: '0x1111111111111111111111111111111111111111' },
    nearId: 'alice.near',
    fromToken: { symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near', assetId: 'nep141:wrap.near' },
    toToken: { symbol: 'PRL', blockchain: 'prl', decimals: 8, contractAddress: '', assetId: 'nep141:prl.omft.near' },
    amt: 1,
    amtStr: '1',
    amountRaw: '1000000000000000000000000',
    avail: 5,
    originGasOverride: null,
    slippageBps: 100,
    gasReserveMode: 'auto',
    activeQuote: { refQuote: { ok: true, amountOut: '100000000', actions: [{ pool_id: 1 }] } },
    recipient: 'prl1dest',
    refundTo: 'alice.near',
    originIsPrl: false,
    destIsPrl: true,
    stepsCount: 2,
    stepper: { setStep: () => {}, finish: () => {} },
    advanceStep: () => {},
    constants: {
      PRL_NEAR_ASSET_ID: 'nep141:pearl.near',
      PRL_NEAR_CONTRACT: 'pearl.near',
      PRL_PEARL_ASSET_ID: '1cs_v1:prl:native',
      NEAR_USDC_ASSET_ID: 'nep141:usdc.near',
      NEAR_USDC_CONTRACT: 'usdc.near',
      QTC_NEAR_ASSET_ID: 'nep141:qtc.near',
      QTC_NEAR_CONTRACT: 'qtc.near'
    },
    ...overrides
  });
  const basePorts = {
    t: (zh, en) => en || zh,
    now: () => 1700000000000,
    toUserFriendlyError: (err, _zh, en) => (err && err.message) || en,
    setActiveOrder: (o) => savedOrders.push(o),
    saveActiveOrder: () => {},
    renderOrderCard: () => {},
    recordActivity: () => {},
    getTargetChainGasReserveInfo: () => ({ selectedReserve: 0 }),
    executeNearRefFinanceSwap: async () => ({ txHash: 'ref_tx_1', amountOut: '100000000' }),
    quoteIntentSwapOrWithdraw: async () => ({ ok: true, depositAddress: 'dep_prl_1', amountOut: '100000000' }),
    readNearNep141Balance: async () => 10,
    executeNearNep141Transfer: async () => { throw new Error('bridge transfer failed'); }
  };

  await assert.rejects(
    () => runPrlSwapRoutes(makeCtx(), basePorts),
    /bridge transfer failed/
  );
  const subAOrder = savedOrders.pop();
  assert.equal(subAOrder.followUpFailed, true);
  assert.equal(subAOrder.followUpBridgeOut.originAsset, 'nep141:pearl.near', 'Sub-route A followUpBridgeOut must include originAsset');
  assert.equal(subAOrder.followUpBridgeOut.hubContract, 'pearl.near', 'Sub-route A followUpBridgeOut must include hubContract');

  // Sub-route B DCL failure must persist followUpDclSwap recovery
  let subBPolls = 0;
  await assert.rejects(
    () => runPrlSwapRoutes(
      makeCtx({
        fromToken: { symbol: 'PRL', blockchain: 'near', decimals: 8, contractAddress: 'pearl.near', assetId: 'nep141:pearl.near' },
        toToken: { symbol: 'QTC', blockchain: 'near', decimals: 12, contractAddress: 'qtc.near', assetId: 'nep141:qtc.near' },
        originIsPrl: true,
        destIsPrl: false,
        activeQuote: { compositeType: 'PRL_TO_NEAR_DCL', refQuote: { ok: true, amountOut: '2000000', actions: [{ pool_id: 2 }] } }
      }),
      {
        ...basePorts,
        hasNearDclPoolSwap: true,
        fetchNearNep141Balances: async () => {
          subBPolls += 1;
          return { usdc: { raw: subBPolls === 1 ? '5000000' : '7000000' } };
        },
        executeNearRefFinanceSwap: async () => ({ txHash: 'ref_tx_2', amountOut: '2000000' }),
        quoteNearDclPoolSwap: async () => ({ ok: true, poolIds: ['p1'], minAmountOut: '100' }),
        executeNearDclPoolSwap: async () => { throw new Error('dcl failed'); }
      }
    ),
    /dcl failed/
  );
  const subBOrder = savedOrders.pop();
  assert.equal(subBOrder.followUpFailed, true);
  assert.equal(subBOrder.followUpDclSwap.tokenIn, 'usdc.near', 'Sub-route B DCL failure must persist followUpDclSwap recovery');

  // hasPendingSwapFollowUp 的行为已迁入 Domain（src/domain/swap/execution.mjs）；此处断言真实行为。
  const swapExecution = require('../src/domain/swap/execution.mjs');
  assert.equal(swapExecution.hasPendingSwapFollowUp({ followUpDclSwap: true }), true);
  assert.equal(swapExecution.hasPendingSwapFollowUp({ followUpSolBridgeOut: true }), true);
  assert.equal(swapExecution.hasPendingSwapFollowUp({}), false);
  // 订单轮询并发锁与 Stage 3 续接已迁入 Domain（src/domain/swap/order-controller.mjs）；断言并发锁真实阻止重入。
  const { createSwapOrderController } = require('../src/domain/swap/order-controller.mjs');
  let fetchCalls = 0;
  let resolveFetch = null;
  const orderState = { activeOrder: { depositAddress: '0xdep_lock', status: 'PENDING_DEPOSIT', walletId: 'w1' } };
  const orderCtrl = createSwapOrderController({
    getSwapState: () => orderState,
    getActiveWallet: () => ({ id: 'w1' }),
    fetchSwapOrderStatus: () => new Promise((r) => { fetchCalls += 1; resolveFetch = r; }),
    renderOrderCard: () => {},
    saveActiveSwapOrder: () => {}
  });
  const p1 = orderCtrl.refreshStatus(false);
  const p2 = orderCtrl.refreshStatus(false);
  assert.equal(fetchCalls, 1, 'Polling concurrency lock must block overlapping auto refreshes');
  resolveFetch({ status: 'PENDING_DEPOSIT' });
  await Promise.all([p1, p2]);
  orderCtrl.stopPolling();
});

test('Phase 2.3: Quote TTL, race guard, Stage 2 recovery cards, and framework activity notification', async () => {
  // 报价序号防竞态已迁入 Domain（src/domain/swap/quote-select.mjs + quote-controller.mjs）；断言真实防竞态行为。
  const quoteSelect = require('../src/domain/swap/quote-select.mjs');
  assert.equal(
    quoteSelect.isSwapQuoteRequestStale(
      { reqSeq: 1, fromAssetId: 'a', toAssetId: 'b', amtStr: '1', slippageBps: 100 },
      { reqSeq: 2, fromAssetId: 'a', toAssetId: 'b', amtStr: '1', slippageBps: 100 }
    ),
    true,
    'Older quote sequence must be rejected as stale'
  );

  const { runSwapExecutionCore } = require('../src/domain/swap/exec-runner-core.mjs');
  const { runSmartHubSwapRoute } = require('../src/domain/swap/exec-runner-smart.mjs');
  const { runRelaySwapRoutes } = require('../src/domain/swap/exec-runner-relay.mjs');

  // 1) 30s quote TTL enforcement in runSwapExecutionCore
  let refreshedOnExpiry = 0;
  let previewOpened = 0;
  const toasts = [];
  const ttlRes = await runSwapExecutionCore({
    input: {
      wallet: { id: 'w_ttl', nearAddress: 'a.near', evmAddress: '0x1111111111111111111111111111111111111111' },
      fromToken: { symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near', assetId: 'nep141:wrap.near' },
      toToken: { symbol: 'USDC', blockchain: 'eth', decimals: 6, contractAddress: '0xa0b8', assetId: '1cs_v1:eth:erc20:0xa0b8' },
      amt: 1, amtStr: '1', avail: 5, effectiveAvail: 5, isNative: true, gasBuf: 0.01,
      originGasOverride: null, deferExpiredLiveGasCheck: false, minNativeGas: 0, nativeGasBal: 5, baseEthBal: 0.1,
      slippageBps: 100, gasReserveMode: 'auto', recipientInput: '', defaultToRecipient: '0x1111111111111111111111111111111111111111',
      defaultFromRecipient: 'a.near', isThirdParty: false, sameChainDex: false, originIsPrl: false, destIsPrl: false, constants: {}
    },
    ports: {
      t: (zh, en) => en || zh,
      now: () => 100_000,
      toUserFriendlyError: (e) => String((e && e.message) || e),
      getQuoteData: () => ({ quotedAt: 60_000, amountOut: '100' }),
      fetchLiveQuote: async () => { refreshedOnExpiry += 1; },
      validateSufficientChainBalance: () => {},
      validateNearGasRequirement: () => {},
      setExecuting: () => {},
      setControlsDisabled: () => {},
      updatePrimaryButtonState: () => {},
      setSwapError: () => {},
      showToast: (m) => toasts.push(m),
      openTxPreviewModalAsync: async () => { previewOpened += 1; return true; }
    }
  });
  assert.equal(ttlRes.reason, 'quote_expired');
  assert.equal(refreshedOnExpiry, 1, 'Must refresh expired quote (>30s)');
  assert.equal(previewOpened, 0, 'Must abort before preview modal on expired quote');

  // 2) NEAR_SWAP Stage 2 failure must persist followUpBridgeOut recovery order
  const recoveryOrders = [];
  const commonCtx = {
    wallet: { id: 'w_rec', solAddress: 'SoL111', evmAddress: '0x1111111111111111111111111111111111111111' },
    nearId: 'alice.near',
    fromToken: { symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near', assetId: 'nep141:wrap.near' },
    toToken: { symbol: 'ETH', blockchain: 'eth', decimals: 18, contractAddress: '', assetId: 'nep141:eth.omft.near' },
    amt: 1, amtStr: '1', amountRaw: '1000000000000000000000000', avail: 5, effectiveAvail: 5,
    isNative: true, gasBuf: 0.01, originGasOverride: null, slippageBps: 100, gasReserveMode: 'auto',
    recipient: '0x1111111111111111111111111111111111111111', refundTo: 'alice.near',
    originIsPrl: false, destIsPrl: false, stepsCount: 2,
    stepper: { setStep: () => {}, finish: () => {} },
    advanceStep: () => {},
    constants: { ARC_USDC_CONTRACT: '0xarcusdc', BASE_USDC_EVM: '0xbaseusdc', BASE_USDC_1CLICK_ID: 'nep141:base-usdc' }
  };
  const commonPorts = {
    t: (zh, en) => en || zh,
    now: () => 1700000000000,
    toUserFriendlyError: (e, _z, en) => (e && e.message) || en,
    toBaseUnits: (s, d) => String(BigInt(Math.round(Number(s) * 1e4)) * (10n ** BigInt(Math.max(0, d - 4)))),
    fromBaseUnits: (r, d) => String(Number(r) / (10 ** d)),
    getNativeGasReserve: () => 0.002,
    getTargetChainGasReserveInfo: () => ({ selectedReserve: 0 }),
    setActiveOrder: (o) => recoveryOrders.push(o),
    saveActiveOrder: () => {},
    renderOrderCard: () => {},
    recordActivity: () => {},
    showToast: () => {},
    ensureEthersLoaded: async () => {}
  };

  let smartPolls = 0;
  await assert.rejects(
    () => runSmartHubSwapRoute(
      {
        ...commonCtx,
        activeQuote: {
          compositeType: 'SMART_HUB_ROUTE',
          stages: [
            { type: 'NEAR_SWAP', tokenIn: 'wrap.near', tokenOut: 'pearl.near', outDecimals: 8, expectedOut: '100000000' },
            { type: 'BRIDGE_OUT', originAsset: 'nep141:pearl.near', destinationAsset: 'nep141:eth.omft.near', hubContract: 'pearl.near', expectedOut: '100000000' }
          ]
        }
      },
      {
        ...commonPorts,
        fetchNearNep141Balances: async () => {
          smartPolls += 1;
          return { 'pearl.near': { raw: smartPolls === 1 ? '100000000' : '200000000' } };
        },
        executeNearRefFinanceSwap: async () => ({ txHash: 'near_swap_1', amountOut: '100000000' }),
        quoteIntentSwapOrWithdraw: async () => { throw new Error('stage2 bridge quote failed'); }
      }
    ),
    /stage2 bridge quote failed/
  );
  assert.ok(recoveryOrders.pop().followUpBridgeOut, 'NEAR_SWAP Stage 2 failure must persist followUpBridgeOut');

  // 3) SOL_DEX_TO_CROSS_CHAIN Stage 2 failure must persist followUpSolBridgeOut
  let solCalls = 0;
  await assert.rejects(
    () => runRelaySwapRoutes(
      {
        ...commonCtx,
        fromToken: { symbol: 'BONK', blockchain: 'sol', decimals: 5, contractAddress: 'bonk_mint', assetId: 'sol:bonk' },
        activeQuote: { compositeType: 'SOL_DEX_TO_CROSS_CHAIN', stage1DexQuote: { outAmount: '500000000' } }
      },
      {
        ...commonPorts,
        hasWaitForSolanaTxConfirmation: true,
        waitForSolanaTxConfirmation: async () => true,
        fetchSolanaBalances: async () => {
          solCalls += 1;
          return solCalls === 1
            ? { nativeSol: 1, nativeLamports: '1000000000' }
            : { nativeSol: 1.5, nativeLamports: '1500000000' };
        },
        executeSolanaJupiterSwap: async () => ({ txHash: 'sol_s1_tx' }),
        syncWalletNativeBalance: () => {},
        quoteIntentSwapOrWithdraw: async () => { throw new Error('sol bridge failed'); }
      }
    ),
    /sol bridge failed/
  );
  assert.ok(recoveryOrders.pop().followUpSolBridgeOut, 'SOL_DEX Stage 2 failure must persist followUpSolBridgeOut');

  // 4) ARC_MAINNET_TO_CROSS_CHAIN Stage 2 failure must persist followUpArcRelay
  let arcCalls = 0;
  await assert.rejects(
    () => runRelaySwapRoutes(
      {
        ...commonCtx,
        fromToken: { symbol: 'TEST', blockchain: 'arc', decimals: 18, contractAddress: '0xarctest', assetId: 'arc:test' },
        activeQuote: { compositeType: 'ARC_MAINNET_TO_CROSS_CHAIN', stage1DexQuote: { ok: true, routeData: {}, routeSource: 'kyber', amountOut: '5000000' } }
      },
      {
        ...commonPorts,
        hasExecuteEvmRawSteps: true,
        hasWaitForEvmTxConfirmation: true,
        waitForEvmTxConfirmation: async () => true,
        fetchEvmBalances: async () => {
          arcCalls += 1;
          return arcCalls === 1
            ? { nativeRaw: '1000000000000000000', nativeFormatted: 1 }
            : { nativeRaw: '6000000000000000000', nativeFormatted: 6 };
        },
        executeEvmDexSwap: async () => ({ txHash: 'arc_s1_tx' }),
        syncWalletNativeBalance: () => {},
        quoteRelayBridge: async () => { throw new Error('arc relay failed'); }
      }
    ),
    /arc relay failed/
  );
  assert.ok(recoveryOrders.pop().followUpArcRelay, 'ARC Stage 2 failure must persist followUpArcRelay');

  // recordWalletActivity → Preact 通知：通过 __TEST_HOOKS__.framework.notifyFrameworkState 验证真实调用。
  const fwHooks = require('../src/app-bundle.js').__TEST_HOOKS__.framework;
  const prevNotify = fwHooks.notifyFrameworkState;
  const notifiedTopics = [];
  fwHooks.notifyFrameworkState = (topic) => { notifiedTopics.push(topic); };
  const prevWalletsNotify = state.wallets;
  const prevActiveNotify = state.activeWalletId;
  try {
    const wActivity = state.normalizeWalletRecord({ id: 'w_activity_notify', mnemonic: TEST_MNEMONIC, nearAddress: 'a'.repeat(64) });
    state.wallets = [wActivity];
    state.activeWalletId = wActivity.id;
    uiController.recordWalletActivity(wActivity, { type: 'swap', symbol: 'NEAR', chain: 'near', amount: 1, txHash: 'notify_test' });
    assert.deepEqual(notifiedTopics, ['swap'], 'recordWalletActivity must notify Preact SwapHistoryPanel');
  } finally {
    state.wallets = prevWalletsNotify;
    state.activeWalletId = prevActiveNotify;
    fwHooks.notifyFrameworkState = prevNotify;
  }

  // 前台恢复/可见性恢复的调用链由 Preact E2E 覆盖；旧 010/240 分片源码检查随 F4 删除。

  await withMockedStorage({}, async () => {
    state.initState();
    const w = state.normalizeWalletRecord({
      id: 'w_vis_poll',
      mnemonic: TEST_MNEMONIC,
      nearAddress: '1'.repeat(64)
    });
    state.wallets = [w];
    state.activeWalletId = w.id;
    state.swap.activeOrder = {
      walletId: w.id,
      depositAddress: 'dep_vis_poll_1',
      status: 'PENDING_DEPOSIT',
      createdAt: Date.now()
    };

    let statusFetchCount = 0;
    await withMockedFetch(async (url) => {
      if (String(url).includes('/v0/status')) {
        statusFetchCount += 1;
        return jsonResponse({ status: 'PENDING_DEPOSIT' });
      }
      return jsonResponse({}, 404);
    }, async () => {
      uiController.handleAppVisibilityChange(true, 1000);
      uiController.handleAppVisibilityChange(false, 2000);
      // Duplicate focus/resume event while already foregrounded must not poll again
      uiController.handleAppVisibilityChange(false, 2050);
      await new Promise((r) => setTimeout(r, 30));
      uiController.clearActiveSwapOrder(true);
    });
    assert.equal(statusFetchCount, 1, 'Visibility restore must issue exactly 1 order status request without duplicate poll');
  });
});
