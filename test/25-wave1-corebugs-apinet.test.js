'use strict';

const { test, assert, fs, path, ROOT_DIR, cryptoEngine, nearIntents, chainContracts, hlPerps, limitOrders, miningPro, state, uiController, TEST_MNEMONIC, jsonResponse, withMockedFetch } = require('./helpers');

test('Item 4 & 5: HL reverseHlPositionMarket checks margin before cancelling TP/SL, and placeHlPerpOrder uses currentLeverage when leverage is null', async () => {
  const wallet = {
    id: 'w_hl_test',
    mnemonic: TEST_MNEMONIC,
    nearAddress: 'test.near',
    mpcEvmAddress: '0x1111111111111111111111111111111111111111'
  };
  const market = { index: 0, name: 'BTC', szDecimals: 5, maxLeverage: 40, onlyIsolated: false, markPx: 100000 };
  const position = { coin: 'BTC', isLong: true, absSize: 1, leverageValue: 10, leverageType: 'isolated', marginUsed: 1000, unrealizedPnl: 0 };

  let cancelCalled = false;
  await withMockedFetch(async (url, opts) => {
    if (url.includes('api.hyperliquid.xyz/info') && opts?.body) {
      const body = JSON.parse(opts.body);
      if (body.type === 'frontendOpenOrders') {
        cancelCalled = true;
        return jsonResponse([{ coin: 'BTC', oid: 123, isTrigger: true }]);
      }
    }
    return jsonResponse({ status: 'ok' });
  }, async () => {
    await assert.rejects(
      () => hlPerps.reverseHlPositionMarket({
        wallet,
        market,
        position,
        markPrice: 100000, // reqMargin = 100000 / 10 = 10000
        availableMargin: 100 // effectiveAvail = 100 + 1000 = 1100 < 10000
      }),
      /Insufficient margin|保证金不足/
    );
    assert.equal(cancelCalled, false, 'Must NOT query/cancel TP/SL triggers if reverse margin check fails');
  });

  // Item 5: placeHlPerpOrder with leverage: null and currentLeverage: 20 should check margin at 20x (5000) not default 5x (20000)
  await assert.rejects(
    () => hlPerps.placeHlPerpOrder({
      wallet,
      market,
      isBuy: true,
      size: 1,
      orderType: 'limit',
      limitPrice: 100000,
      leverage: null,
      currentLeverage: 20,
      availableMargin: 4000 // < 5000
    }),
    /保证金不足|Insufficient/
  );
});

test('Item 6: Re-entrancy locks are acquired BEFORE verifySecurityAuthAsync in all target modules', async () => {
  const checks = [
    ['src/parts/ui-controller/164-perps-funding.part.js', ['executePerpOneClickDepositUI', 'executePerpArbBridgeDepositUI', 'executePerpWithdrawUI'], '_perpFundingBusy = true'],
    ['src/parts/ui-controller/210-near-storage.part.js', ['executeNearStorageReclaimUI'], '_nearStorageReclaimInFlight = true'],
    ['src/parts/ui-controller/151-limit-orders-ui.part.js', ['wrapNativeForLimitUI', 'executeLimitOrderAction', 'claimLimitOrderUI', 'cancelLimitOrderUI'], '_limitOrderActionInFlight = true'],
    ['src/app/legacy/modules/near-keys.mjs', ['deleteNearAccessKeyFromSheet', 'addNearMnemonicKeyOnlyFromSheet', 'registerNearDomainFromHub', 'bindNearDomainFromHub', 'confirmRotateNearAccountKey'], '_nearKeyActionBusy = true'],
    ['src/app/legacy/modules/wc-flow.mjs', ['approveWcProposal'], 'flags().proposal = true']
  ];
  for (const [relPath, fnNames, lockAssign] of checks) {
    const src = fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
    for (const fnName of fnNames) {
      const idx = src.indexOf(`function ${fnName}`);
      assert.ok(idx !== -1, `${fnName} must exist in ${relPath}`);
      const slice = src.slice(idx, idx + 8000);
      const lockIdx = slice.indexOf(lockAssign);
      const authIdx = slice.indexOf('verifySecurityAuthAsync(');
      assert.ok(lockIdx !== -1, `${fnName} in ${relPath} must set ${lockAssign}`);
      if (authIdx !== -1) {
        assert.ok(lockIdx < authIdx, `${fnName} in ${relPath} must acquire lock BEFORE verifySecurityAuthAsync`);
      }
    }
  }

  // approveWcRequest 的忙态锁已迁入 Domain（wc-request-flow.mjs）+ Chains（wc-ports.mjs）：
  // 真实行为断言 setBusy(true) 一定早于 confirmSecurity（verifySecurityAuthAsync）触发。
  const { createWcRequestFlow } = require('../src/domain/wallet/wc-request-flow.mjs');
  const { createEvmWcPorts } = require('../src/chains/evm/wc-ports.mjs');
  const order = [];
  const addr = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  const session = {
    topic: 't_lock',
    namespaces: { eip155: { chains: ['eip155:1'], accounts: [`eip155:1:${addr}`], methods: ['personal_sign'] } }
  };
  const flow = createWcRequestFlow({
    getState: () => ({ wc: { pendingRequest: { id: 1, topic: 't_lock', params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [addr, 'hi'] } } } } }),
    getClient: () => ({ session: { get: () => session }, respondSessionRequest: async () => {} }),
    getWallet: () => ({ id: 'w1' }),
    getWalletRef: () => ({ walletId: 'w1', evmAddress: addr.toLowerCase(), solAddress: '', nearAccountId: '' }),
    getSessionWallets: () => ({ sync: () => ({ t_lock: 'w1' }) }),
    buildPorts: (w) => ({
      evmChains: [],
      ports: createEvmWcPorts({
        wallet: w,
        chains: { evm: { signWcPersonalMessage: async () => ({ signature: '0xsig' }) } },
        loadEthers: async () => ({}),
        confirmSecurity: async () => { order.push('auth'); return false; }
      })
    })
  });
  await flow.approveRequest({ setBusy: (v) => order.push(`busy:${v}`) });
  assert.deepEqual(order, ['busy:true', 'auth', 'busy:false']);

  // 170 Earn 质押/赎回与 200 Solana 租金回收的防重入忙态锁已迁入 Domain（earn-controller / tools-ui-controller）：
  // 真实行为断言在 verifySecurityAuth 之前即持有忙态锁，并发二次调用被拒绝，且结束后释放。
  const { createEarnController } = require('../src/domain/earn/earn-controller.mjs');
  const stakeEvents = [];
  let releaseStakeAuth;
  const stakeCtrl = createEarnController({
    getState: () => ({
      staking: { selectedPoolId: 'metapool_stnear', lockDays: 181, pools: [] },
      getActiveWallet: () => ({ id: 'w1', nearAddress: 'a'.repeat(64), nativeBalances: { near: 5 } })
    }),
    getContracts: () => ({
      DEFAULT_GAS_BUFFERS: { near: 0.05 },
      findStakingPool: () => ({ id: 'metapool_stnear', name: 'Meta Pool', chain: 'near', chainLabel: 'NEAR', inSymbol: 'NEAR', outSymbol: 'stNEAR', minStake: 0.1 }),
      validateSufficientChainBalance: () => true
    }),
    readAmountInputUi: () => '1',
    setStakeBusyUi: (busy) => stakeEvents.push(`stakeBusy:${busy}`),
    setActionBusyUi: (busy) => stakeEvents.push(`actionBusy:${busy}`),
    openTxPreview: async () => true,
    verifySecurityAuth: async () => {
      stakeEvents.push('auth');
      await new Promise((r) => { releaseStakeAuth = r; });
      return false;
    }
  });
  const pendingStake = stakeCtrl.executeStake();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await stakeCtrl.executeStake(), false);
  assert.equal(stakeCtrl.isStakeBusy(), true);
  releaseStakeAuth();
  await pendingStake;
  assert.equal(stakeCtrl.isStakeBusy(), false);
  assert.equal(stakeEvents[0], 'stakeBusy:true');
  assert.ok(stakeEvents.indexOf('stakeBusy:true') < stakeEvents.indexOf('auth'));

  const pendingAction = stakeCtrl.executePositionAction('near_unstake', 'v1.poolv1.near');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await stakeCtrl.executePositionAction('near_unstake', 'v1.poolv1.near'), false);
  assert.equal(stakeCtrl.isActionBusy(), true);
  releaseStakeAuth();
  await pendingAction;
  assert.equal(stakeCtrl.isActionBusy(), false);
  assert.ok(stakeEvents.indexOf('actionBusy:true') < stakeEvents.lastIndexOf('auth'));

  const { createSolRentController } = require('../src/domain/tools/tools-ui-controller.mjs');
  const rentEvents = [];
  let releaseRentAuth;
  const rentCtrl = createSolRentController({
    getState: () => ({ getActiveWallet: () => ({ id: 'w1', solAddress: 'SolAddr1' }) }),
    getContracts: () => ({ executeSolanaRentReclaim: async () => ({ reclaimedSol: 0.002, closedCount: 1, txHashes: ['sig1'] }) }),
    getChains: () => ({
      selectReclaimAccounts: () => ({ selectedCount: 1, emptyCount: 1, dustCount: 0, totalReclaimSol: 0.002, hasBurn: false, selected: [{ ata: 'ata1' }] })
    }),
    setExecBusy: (busy) => rentEvents.push(`execBusy:${busy}`),
    openTxPreview: async () => true,
    verifySecurityAuth: async () => {
      rentEvents.push('rentAuth');
      await new Promise((r) => { releaseRentAuth = r; });
      return false;
    }
  });
  const pendingRent = rentCtrl.executeReclaim();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await rentCtrl.executeReclaim(), false);
  assert.equal(rentCtrl.isReclaimBusy(), true);
  releaseRentAuth();
  await pendingRent;
  assert.equal(rentCtrl.isReclaimBusy(), false);
  assert.ok(rentEvents.indexOf('execBusy:true') < rentEvents.indexOf('rentAuth'));

  // 163 永续交易动作的防重入忙态锁已迁入 Domain（createPerpTradeActions）：
  // 真实行为断言全部 7 个入口在 verifyAuth 之前即持有忙态锁，且结束后释放。
  const perpsDomain = require('../src/domain/perps/index.mjs');
  const perpSt = {
    perp: {
      side: 'long',
      orderType: 'market',
      leverage: 10,
      marginMode: 'isolated',
      limitPriceInput: '',
      tpInput: '',
      slInput: '',
      reduceOnly: false,
      submitting: false,
      selectedCoin: 'BTC',
      bottomTab: 'positions',
      editingTpslCoin: 'BTC',
      tpDraft: '65000',
      slDraft: '',
      tpslSubmitting: false,
      actionBusyKey: '',
      markets: [{ name: 'BTC', markPx: 60000, index: 0 }],
      account: {
        availableMargin: 500,
        spotUsdc: 25,
        positions: [{ coin: 'BTC', szi: '0.1', isLong: true, entryPx: 59000, leverageValue: 10 }],
        openOrders: [{ coin: 'BTC', oid: 42 }]
      }
    },
    getActiveWallet: () => ({ id: 'w_perp_lock' })
  };
  let busyAtAuth = false;
  let submittingAtAuth = false;
  let authCalls = 0;
  const actions = perpsDomain.createPerpTradeActions({
    getState: () => perpSt,
    flowFn: (n) => perpsDomain[n],
    getMarket: () => perpSt.perp.markets[0],
    getHyperliquid: () => ({
      placeHlPerpOrder: async () => ({ txHash: '0x1' }),
      closeHlPositionMarket: async () => ({ txHash: '0x2' }),
      reverseHlPositionMarket: async () => ({ txHash: '0x3' }),
      cancelHlOrder: async () => ({ txHash: '0x4' }),
      updateHlPositionTpSl: async () => ({ ok: true }),
      cancelAllHlOrders: async () => ({ ok: true }),
      transferHlUsdClass: async () => ({ txHash: '0x5' })
    }),
    t: (zh, en) => en || zh,
    formatPair: (c) => `${c}-USDC`,
    formatPx: (v) => String(v),
    baseSymbol: (c) => c,
    formatBal: (v, dp) => Number(v).toFixed(dp),
    evaluateOrder: () => ({ disabled: false, sizeNum: 0.01, marginNeeded: 60 }),
    confirm: async () => true,
    verifyAuth: async () => {
      authCalls += 1;
      busyAtAuth = actions.isPerpActionBusy();
      submittingAtAuth = Boolean(perpSt.perp.submitting);
      return false;
    },
    domainFn: (n) => perpsDomain[n]
  });

  await actions.executePerpOrderUI();
  assert.equal(busyAtAuth && submittingAtAuth, true, 'executePerpOrderUI must set submitting & busy lock before auth');
  assert.equal(actions.isPerpActionBusy(), false);

  for (const run of [
    () => actions.closePerpPositionUI('BTC'),
    () => actions.reversePerpPositionUI('BTC'),
    () => actions.cancelPerpOrderUI('BTC', '42'),
    () => actions.submitPerpPositionTpSlUI(false),
    () => actions.executePerpBatchAction(),
    () => actions.quickTransferSpotToPerpUI()
  ]) {
    busyAtAuth = false;
    await run();
    assert.equal(busyAtAuth, true, 'perp trade action must acquire busy lock before auth');
    assert.equal(actions.isPerpActionBusy(), false, 'perp trade action must release busy lock after completion');
  }
  assert.equal(authCalls, 7);
});

test('Item 7, 8, 9, 10: Swap followUpSolBridgeOut, Arc 6-dec scaling, string precision, WNEAR balance & qtcDepositAddressAt', () => {
  // hasPendingSwapFollowUp 的行为已迁入 Domain（src/domain/swap/execution.mjs，覆盖见 test/unit/swap-execution.spec.mjs）；
  // 这里断言真实行为，不再检查源码字符串。
  const swapExecution = require('../src/domain/swap/execution.mjs');
  assert.equal(swapExecution.hasPendingSwapFollowUp({ followUpSolBridgeOut: true }), true, 'hasPendingSwapFollowUp must include followUpSolBridgeOut');
  assert.equal(swapExecution.hasPendingSwapFollowUp({ followUpExecuted: true, followUpSolBridgeOut: true }), false, 'executed follow-ups must not stay pending');

  const prlSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/121-swap-execute-prl.part.js'), 'utf8');
  assert.ok(prlSrc.includes('Stage 1 swapped to PRL; tap Resume for Stage 2'), 'PRL stage 2 transfer must save resumable followUpBridgeOut on failure');

  // Item 8: Arc 6-dec scaling
  const swapCatalogSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/101-swap-catalog.part.js'), 'utf8');
  assert.ok(swapCatalogSrc.includes('function scaleSwapLiveGasUnits('), 'scaleSwapLiveGasUnits helper must exist');

  // Item 9: chain-contracts toBaseUnits accepts exact decimal strings without Number() truncation
  assert.equal(chainContracts.toBaseUnits('0.12345678', 8), '12345678');
  assert.equal(chainContracts.toBaseUnits('1000000.00000001', 8), '100000000000001');

  // Item 10: normalizeWalletRecord preserves qtcDepositAddressAt
  const norm = state.normalizeWalletRecord({
    id: 'w_qtc',
    mnemonic: TEST_MNEMONIC,
    qtcDepositAddress: 'qz12345',
    qtcDepositAddressAt: 1700000000000
  });
  assert.equal(norm.qtcDepositAddressAt, 1700000000000);

  // Item 10: WNEAR (wrap.near) behavior is covered by test/unit/send-asset.spec.mjs

  // Item 10: 030-onboarding resetPerWalletTransientState syntax + stopPerpLiveFeed
  // 编排已迁入 src/app/legacy/modules/onboarding.mjs（分片只剩薄桥），断言口径不变。
  const onbSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/legacy/modules/onboarding.mjs'), 'utf8');
  assert.ok(onbSrc.includes('stopPerpLiveFeed()'), 'resetPerWalletTransientState must call stopPerpLiveFeed()');
});

test('Item 20-23: Arc RPC dedup, AbortSignal propagation, shared NEAR 429 cooldown & sw.js resilience', async () => {
  // Item 20: no duplicate direct rpc.mainnet.arc.io call in 100-staking-metrics
  const metricsSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/chain-contracts/100-staking-metrics.part.js'), 'utf8');
  assert.ok(!metricsSrc.includes('arc_steak_fallback'), 'Duplicate direct arc RPC call must be removed');

  // Item 21: nearRpcQueryWithFallback & hyperliquid-perps propagate external AbortSignal (real behavior check)
  // 单飞取消语义在 src/infra/cache.mjs：最后一个 waiter 取消时才 abort 共享请求（行为断言，不读源码字符串）。
  const { createInFlightDeduper } = require('../src/infra.js');
  const sharedCtrl = new AbortController();
  const deduper = createInFlightDeduper({
    createAbortController: () => sharedCtrl,
    makeAbortError: () => Object.assign(new Error('aborted'), { name: 'AbortError' })
  });
  let started = 0;
  const waiterA = new AbortController();
  const waiterB = new AbortController();
  let sharedReject = null;
  const factory = (sig) => {
    started += 1;
    return new Promise((_resolve, reject) => {
      sharedReject = reject;
      sig.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
    });
  };
  const pA = deduper.run('rpc-key', factory, { signal: waiterA.signal });
  const pB = deduper.run('rpc-key', factory, { signal: waiterB.signal });
  assert.equal(started, 1, 'concurrent same-key calls must share exactly one real request');
  waiterA.abort();
  await assert.rejects(() => pA, /aborted/);
  assert.equal(sharedCtrl.signal.aborted, false, 'one waiter cancelled must not abort shared request');
  waiterB.abort();
  await assert.rejects(() => pB, /aborted/);
  assert.equal(sharedCtrl.signal.aborted, true, 'last waiter cancelled must abort the shared controller');
  sharedReject?.(new Error('settled'));
  await withMockedFetch(async (_url, opts) => {
    assert.ok(opts && opts.signal && opts.signal.aborted, 'hyperliquid-perps must propagate aborted AbortSignal');
    const e = new Error('aborted');
    e.name = 'AbortError';
    throw e;
  }, async (calls) => {
    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(() => hlPerps.postHlInfo({ type: 'meta' }, 5000, preAborted.signal), /取消|cancelled/i);
    assert.equal(calls.length, 0, 'pre-aborted signal must not fire network request');
  });

  // Item 22: shared __nearRpc429Until object
  assert.ok(globalThis.__nearRpc429Until && typeof globalThis.__nearRpc429Until === 'object', 'Shared __nearRpc429Until must exist on globalThis');

  // Item 23: sw.js catch fallback + AbortController
  const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(swSrc.includes('new AbortController()'), 'sw.js HTML race must use AbortController');
  assert.ok(swSrc.includes('Response.error()'), 'sw.js fetch handlers must fallback to cache or Response.error()');
});
