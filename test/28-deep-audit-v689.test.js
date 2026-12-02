const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT_DIR,
  TEST_MNEMONIC,
  cryptoEngine,
  chainContracts,
  nearIntents,
  state,
  uiController,
  withMockedFetch,
  withMockedStorage,
  jsonResponse
} = require('./helpers');

test('v6.89 Regression 1: oRHEA storage_deposit, 3-scale timestamp, lockDays guard & CoW x402 across chains', async () => {
  // 存储押金与锁仓档位的唯一实现在 Chains：直接调用真函数断言调用形状与非法周期零调用。
  const nearChains = require(path.join(ROOT_DIR, 'src/chains/near/keys.mjs'));
  const lockPool = {
    id: 'rhea_orhea_convert',
    chain: 'near',
    isTokenStake: true,
    isLockConvert: true,
    contract: 'orhea-conv.rhealab.near',
    tokenContract: 'otoken.rhealab.near',
    decimals: 18,
    lockTiers: [{ days: 91 }]
  };
  const lockStorage = [];
  const lockCalls = [];
  const lockTx = await nearChains.executeNearStakeSession({
    pool: lockPool,
    amount: 10,
    lockDays: 91,
    ports: {
      readChainBalance: () => 5,
      ensureStorage: (step) => lockStorage.push(step),
      nearCall: async (call) => { lockCalls.push(call); return 'tx_lock'; }
    }
  });
  assert.equal(lockTx, 'tx_lock');
  assert.deepEqual(lockStorage, [{ tokenContract: 'orhea-conv.rhealab.near', depositYocto: '3000000000000000000000' }]);
  assert.equal(lockCalls.length, 1);
  const lockMsg = JSON.parse(JSON.parse(lockCalls[0].argsJson).msg);
  assert.deepEqual(lockMsg, { Oneshot: { lock_period_days: 91, source_token_id: 'otoken.rhealab.near', target_token_id: 'token.rhealab.near' } });
  assert.equal(nearChains.buildStorageDepositCall({ contractId: 'token.near', accountId: 'a.near', depositYocto: '1' }).methodName, 'storage_deposit');
  // 非法锁仓周期必须在任何链上调用之前拒绝（零 ensureStorage、零广播）。
  const badStorage = [];
  const badCalls = [];
  await assert.rejects(
    () => nearChains.executeNearStakeSession({
      pool: lockPool,
      amount: 10,
      lockDays: 7,
      ports: {
        readChainBalance: () => 5,
        ensureStorage: (step) => badStorage.push(step),
        nearCall: async (call) => { badCalls.push(call); return 'tx_bad'; }
      }
    }),
    /Unsupported lock period/
  );
  assert.equal(badStorage.length, 0);
  assert.equal(badCalls.length, 0);

  // Invalid lockDays must be rejected before network execution
  const wallet = state.normalizeWalletRecord({
    id: 'w_orhea_test',
    mnemonic: TEST_MNEMONIC,
    name: 'oRHEA Test',
    nearAddress: 'test-orhea.near',
    nearPublicKey: 'ed25519:11111111111111111111111111111111',
    nearPrivateKey: 'ed25519:2222222222222222222222222222222222222222222222222222222222222222',
    evmAddress: '0x1111111111111111111111111111111111111111',
    evmPrivateKey: '0x3333333333333333333333333333333333333333333333333333333333333333'
  });
  wallet.nearNep141Balances = { 'otoken.rhealab.near': { raw: '100000000000000000000', formatted: '100' } };
  wallet.nativeBalances = { near: 5 };
  await withMockedFetch(async () => jsonResponse({
    jsonrpc: '2.0',
    id: 1,
    result: { result: Array.from(Buffer.from(JSON.stringify({ total: '3000000000000000000000', available: '0' }))) }
  }), async () => {
    await assert.rejects(
      () => chainContracts.executeOnChainStaking({
        wallet,
        poolId: 'rhea_orhea_convert',
        amount: 10,
        lockDays: 7,
        tokenBalance: 100
      }),
      /Unsupported lock period|不支持的锁仓周期/
    );
  });

  // 3-scale timestamp handling in oRHEA position/claim parsers (behavioral check via fetchNearAccountStakingPositionsAsync)
  await withMockedFetch(async (url, opts) => {
    if (url.includes('fastnear.com')) return jsonResponse({ pools: [] });
    if (opts && opts.body) {
      const b = JSON.parse(opts.body);
      if (b.params && b.params.account_id === 'orhea-conv.rhealab.near' && b.params.method_name === 'get_account') {
        const nowMs = Date.now();
        const payload = {
          conversions: {
            ms_past: { conversion_detail: { source_amount: (5n * 10n ** 18n).toString(), claimed_amount: '0', release_timestamp: nowMs - 60_000 } },
            ns_future: { conversion_detail: { source_amount: (7n * 10n ** 18n).toString(), claimed_amount: '0', release_timestamp: (BigInt(nowMs + 3600_000) * 1_000_000n).toString() } }
          }
        };
        return jsonResponse({ jsonrpc: '2.0', result: { result: [...Buffer.from(JSON.stringify(payload))] } });
      }
    }
    return jsonResponse({}, 404, 'Not Found');
  }, async () => {
    const positions = await chainContracts.fetchNearAccountStakingPositionsAsync('alice.near');
    const convPos = positions.find((p) => p.type === 'lock_convert');
    assert.ok(convPos, 'Expected oRHEA lock_convert position');
    assert.deepEqual(convPos.claimableIds, ['ms_past'], 'ms-scale past release_timestamp must be claimable while ns-scale future stays locked');
  });
  // oRHEA 到期判定已迁到 Domain（src/domain/earn/exit.mjs）：直接调用真函数验证 3 尺度时间戳与
  // startMs + lockDays 到期口径，而不是在旧分片里找字符串。
  const rheaExit = require('../src/domain/earn/exit.mjs');
  const nowMs = 1_700_000_000_000;
  assert.equal(rheaExit.normalizeRheaReleaseTimestampMs('1700000000'), nowMs, 'seconds-scale release timestamp -> ms');
  assert.equal(rheaExit.normalizeRheaReleaseTimestampMs('1700000000000000000'), nowMs, 'ns-scale release timestamp -> ms');
  const lockEntry = (days, elapsedDays) => ({
    account: {
      conversions: [{
        conversion_id: 'lock15',
        conversion_strategy: { Oneshot: { lock_period_days: days } },
        conversion_detail: { start_time_ms: nowMs - elapsedDays * 86_400_000, source_amount: '1', claimed_amount: '0' }
      }]
    },
    nowMs
  });
  assert.deepEqual(rheaExit.resolveRheaClaimableIds(lockEntry(15, 16)), ['lock15'], 'startMs + lockDays must decide maturity');
  assert.deepEqual(rheaExit.resolveRheaClaimableIds(lockEntry(15, 14)), [], 'unmatured lock must stay unclaimable');

  // CoW x402 handling across chains in limit-orders.js
  const limitSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/limit-orders.js'), 'utf8');
  const x402Matches = limitSrc.match(/res\.status === 402 \|\| \/x402\/i\.test\(desc\)/g) || [];
  assert.ok(x402Matches.length >= 3, 'limit-orders.js must handle HTTP 402 / x402 across quote/order/cancel paths');
});

test('v6.89 Regression 2: OS-native security only (no in-app PIN/Vault modal), CSPRNG guard & Perps scroll reset', async () => {
  // F4：旧分片已删除——改为调用唯一实现（Domain randomBytes）做真实行为断言。
  assert.equal(state.hasConfiguredWalletPin, undefined, 'must NOT expose in-app PIN helper');
  assert.equal(state.isWalletVaultLocked, undefined, 'must NOT expose vault lock helper');

  const { randomBytes } = require(path.join(ROOT_DIR, 'src/domain/wallet/security.mjs'));
  assert.equal(typeof randomBytes, 'function', 'CSPRNG must be provided by Domain randomBytes');
  const cryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const prevRandom = Math.random;
  try {
    Math.random = () => { throw new Error('Math.random must never be used for secrets'); };
    Object.defineProperty(globalThis, 'crypto', { configurable: true, writable: true, value: undefined });
    assert.throws(() => randomBytes(8), /crypto\.getRandomValues/, 'must throw without crypto.getRandomValues (no Math.random fallback)');
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true, writable: true,
      value: { getRandomValues: (arr) => { for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 7 + 3) & 0xff; return arr; } }
    });
    assert.deepEqual(Array.from(randomBytes(8)), [3, 10, 17, 24, 31, 38, 45, 52]);
  } finally {
    Math.random = prevRandom;
    if (cryptoDesc) Object.defineProperty(globalThis, 'crypto', cryptoDesc);
  }

  // 交易页滚动位置保存/复原（Zero CLS）：落在 surface/perps.mjs 的接线锚点。
  const perpsSurfaceSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/legacy/surface/perps.mjs'), 'utf8');
  assert.ok(perpsSurfaceSrc.includes('scrollPerpViewportTo(0)'), 'openPerpTradeScreen must scroll viewport to top');
  assert.ok(perpsSurfaceSrc.includes('shared.perpOverviewScrollY = readPerpViewportScrollY()'), 'openPerpTradeScreen must save overview scroll position');
  assert.ok(perpsSurfaceSrc.includes('scrollPerpViewportTo(shared.perpOverviewScrollY)'), 'backToPerpOverview must restore overview scroll position');
});

test('v6.89 Regression 3: iOS ProMotion 120Hz, swap follow-up delta guard, perp TP/SL guard & PerpsView declarative active', async () => {
  const plist = fs.readFileSync(path.join(ROOT_DIR, 'ios/App/App/Info.plist'), 'utf8');
  assert.match(
    plist,
    /<key>CADisableMinimumFrameDurationOnPhone<\/key>\s*<true\/>/,
    'iOS Info.plist must enable CADisableMinimumFrameDurationOnPhone for 120Hz ProMotion'
  );

  // 真实行为断言：SOL DEX / EVM DEX / Base 1Click 后续交付在阶段 1 余额零或负增量时必须停手且零外部报价/执行。
  await withMockedStorage({}, async () => {
    state.initState();
    const followWallet = state.normalizeWalletRecord({
      id: 'w_v689_delta_guard',
      mnemonic: TEST_MNEMONIC,
      nearNamedAccount: 'alice.near',
      evmAddress: '0x1111111111111111111111111111111111111111',
      mpcEvmAddress: '0x1111111111111111111111111111111111111111',
      solAddress: 'So11111111111111111111111111111111111111112'
    });
    state.wallets = [followWallet];
    state.activeWalletId = followWallet.id;
    state.lang = 'en';

    const prevDocDelta = globalThis.document;
    const prevEthersDelta = globalThis.ethers;
    const origFollow = {
      ensureKeys: chainContracts.ensureWalletSigningKeysAsync,
      fetchSol: chainContracts.fetchSolanaNativeAndSplBalances,
      fetchEvm: chainContracts.fetchEvmNativeAndErc20Balance,
      estGas: chainContracts.estimateDestDexGasAsync,
      quoteSol: chainContracts.quoteSolanaJupiterSwap,
      execSol: chainContracts.executeSolanaJupiterSwap,
      quoteEvm: chainContracts.quoteEvmDexSwap,
      execEvm: chainContracts.executeEvmDexSwap,
      quoteIntent: nearIntents.quoteIntentSwapOrWithdraw,
      execEvmTransfer: chainContracts.executeEvmTransfer
    };

    let followNetworkExecCalls = 0;
    const countCall = async () => { followNetworkExecCalls += 1; return {}; };
    globalThis.document = {
      hidden: false,
      documentElement: { lang: 'en' },
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null
    };
    globalThis.ethers = {};
    chainContracts.ensureWalletSigningKeysAsync = async () => {};
    chainContracts.estimateDestDexGasAsync = async () => null;
    chainContracts.fetchSolanaNativeAndSplBalances = async () => ({ nativeLamports: '10000000', ataMints: {} });
    chainContracts.fetchEvmNativeAndErc20Balance = async () => ({ nativeRaw: '10000000000000000', tokenRaw: '5000000' });
    chainContracts.quoteSolanaJupiterSwap = countCall;
    chainContracts.executeSolanaJupiterSwap = countCall;
    chainContracts.quoteEvmDexSwap = countCall;
    chainContracts.executeEvmDexSwap = countCall;
    nearIntents.quoteIntentSwapOrWithdraw = countCall;
    chainContracts.executeEvmTransfer = countCall;

    try {
      // 1) SOL DEX zero & negative delta
      for (const preSolLamports of ['10000000', '15000000']) {
        state.swap.activeOrder = {
          walletId: followWallet.id,
          depositAddress: `dep_sol_${preSolLamports}`,
          status: 'SUCCESS',
          followUpExecuted: false,
          followUpSolDexSwap: { outputMint: 'MintB', toSymbol: 'BONK', preSolLamports, expectedSolRaw: '5000000' }
        };
        await uiController.resumeActiveSwapFollowUp();
        assert.equal(followNetworkExecCalls, 0, 'SOL DEX follow-up must guard against zero/negative balance delta');
        assert.equal(state.swap.activeOrder.followUpFailed, true);
        assert.equal(state.swap.activeOrder.followUpExecuted, false);
        assert.match(String(state.swap.activeOrder.followUpError || ''), /Stage 1 SOL funds not yet arrived/);
      }

      // 2) EVM DEX zero & negative delta
      for (const preNativeWei of ['10000000000000000', '20000000000000000']) {
        state.swap.activeOrder = {
          walletId: followWallet.id,
          depositAddress: `dep_evm_${preNativeWei}`,
          status: 'SUCCESS',
          followUpExecuted: false,
          followUpEvmDexSwap: {
            chainKey: 'base',
            destToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
            toSymbol: 'USDC',
            preNativeWei,
            expectedInRaw: '5000000000000000'
          }
        };
        await uiController.resumeActiveSwapFollowUp();
        assert.equal(followNetworkExecCalls, 0, 'EVM DEX follow-up must guard against zero/negative balance delta');
        assert.equal(state.swap.activeOrder.followUpFailed, true);
        assert.equal(state.swap.activeOrder.followUpExecuted, false);
        assert.match(String(state.swap.activeOrder.followUpError || ''), /Stage 1 funds not yet arrived/);
      }

      // 3) Base 1Click zero & negative delta
      for (const preBaseRaw of ['5000000', '8000000']) {
        state.swap.activeOrder = {
          walletId: followWallet.id,
          depositAddress: `dep_base_${preBaseRaw}`,
          status: 'SUCCESS',
          followUpExecuted: false,
          followUpBaseOneClick: {
            destinationAsset: 'nep141:usdc.omft.near',
            recipient: 'bob.near',
            preBaseRaw,
            expectedBaseRaw: '3000000'
          }
        };
        await uiController.resumeActiveSwapFollowUp();
        assert.equal(followNetworkExecCalls, 0, 'Base 1Click follow-up must guard against zero/negative balance delta');
        assert.equal(state.swap.activeOrder.followUpFailed, true);
        assert.equal(state.swap.activeOrder.followUpExecuted, false);
        assert.match(String(state.swap.activeOrder.followUpError || ''), /Stage 1 Base USDC funds not yet arrived/);
      }
    } finally {
      if (prevDocDelta === undefined) delete globalThis.document;
      else globalThis.document = prevDocDelta;
      if (prevEthersDelta === undefined) delete globalThis.ethers;
      else globalThis.ethers = prevEthersDelta;
      chainContracts.ensureWalletSigningKeysAsync = origFollow.ensureKeys;
      chainContracts.fetchSolanaNativeAndSplBalances = origFollow.fetchSol;
      chainContracts.fetchEvmNativeAndErc20Balance = origFollow.fetchEvm;
      chainContracts.estimateDestDexGasAsync = origFollow.estGas;
      chainContracts.quoteSolanaJupiterSwap = origFollow.quoteSol;
      chainContracts.executeSolanaJupiterSwap = origFollow.execSol;
      chainContracts.quoteEvmDexSwap = origFollow.quoteEvm;
      chainContracts.executeEvmDexSwap = origFollow.execEvm;
      nearIntents.quoteIntentSwapOrWithdraw = origFollow.quoteIntent;
      chainContracts.executeEvmTransfer = origFollow.execEvmTransfer;
    }
  });

  // 真实行为断言（不再读源码找字符串）：负数/NaN 止盈止损必须在本地被拒，且绝不发起交易所请求。
  const hl = require('./helpers.js').hlPerps;
  const prevPerp = { ...state.perp };
  const prevPlace = hl.placeHlPerpOrder;
  const prevActiveWallet = state.getActiveWallet;
  const exchangeCalls = [];
  hl.placeHlPerpOrder = async (args) => { exchangeCalls.push(args); return { txHash: '0xdeadbeef' }; };
  state.getActiveWallet = () => ({ id: 'w_perp_tpsl_guard' });
  // 下单票会先把 DOM 输入同步回 state：这里给出真实输入框，避免同步把待测的非法 TP/SL 抹掉
  const prevDoc = globalThis.document;
  const mkInput = (value) => ({
    value,
    disabled: false,
    textContent: '',
    placeholder: '',
    dataset: {},
    style: {},
    attributes: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    removeAttribute(k) { delete this.attributes[k]; },
    getAttribute(k) { return this.attributes[k] === undefined ? null : this.attributes[k]; }
  });
  const inputs = {
    'perp-margin-input': mkInput('100'),
    'perp-limit-price-input': mkInput(''),
    'perp-tp-input': mkInput(''),
    'perp-sl-input': mkInput('')
  };
  globalThis.document = {
    getElementById: (id) => inputs[id] || null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  try {
    state.perp.markets = [{ name: 'BTC', markPx: 60000, szDecimals: 5, maxLeverage: 50 }];
    state.perp.selectedCoin = 'BTC';
    state.perp.side = 'long';
    state.perp.orderType = 'market';
    state.perp.leverage = 10;
    state.perp.marginInput = '100';
    state.perp.limitPriceInput = '';
    state.perp.reduceOnly = false;
    state.perp.submitting = false;
    state.perp.account = { availableMargin: 500, makerFeeRate: 0.00015, takerFeeRate: 0.00045, positions: [], openOrders: [], fills: [] };
    const cases = [['-5', ''], ['', '-1'], ['NaN', ''], ['', 'NaN'], ['59000', '']];
    for (const [tp, sl] of cases) {
      inputs['perp-tp-input'].value = tp;
      inputs['perp-sl-input'].value = sl;
      state.perp.tpInput = tp;
      state.perp.slInput = sl;
      await uiController.executePerpOrderUI();
      assert.equal(exchangeCalls.length, 0, `negative/NaN/wrong-side TP-SL (tp="${tp}", sl="${sl}") must be rejected locally`);
    }
    // 合法 TP/SL 必须走到确认预览（构造预览行时曾引用未定义符号而抛错）；Node 下安全验证必然拒绝，绝不发单
    inputs['perp-tp-input'].value = '62000';
    inputs['perp-sl-input'].value = '58000';
    await uiController.executePerpOrderUI();
    assert.equal(exchangeCalls.length, 0, 'valid TP/SL must still be blocked by the security gate, never auto-placed');
  } finally {
    hl.placeHlPerpOrder = prevPlace;
    state.getActiveWallet = prevActiveWallet;
    globalThis.document = prevDoc;
    Object.assign(state.perp, prevPerp);
  }

  const perpsViewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/views/PerpsView.jsx'), 'utf8');
  assert.ok(perpsViewSrc.includes("chartInterval === iv ? ' active' : ''"), 'PerpsView must declaratively bind active class on interval pills');
});
