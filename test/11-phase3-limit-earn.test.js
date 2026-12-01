'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  state,
  chainContracts,
  uiController,
  TEST_MNEMONIC,
  jsonResponse,
  withMockedFetch,
  withMockedStorage,
  createMockDomElement
} = require('./helpers.js');

test('Phase 3.1: Limit order flip clears amountIn/targetRate (state + DOM) & retry-allowance code maps to a retry button', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = state.normalizeWalletRecord({
      id: 'w_limit_p3',
      name: 'Limit Wallet',
      mnemonic: TEST_MNEMONIC,
      nativeBalances: { sol: 2.0, near: 5.0 }
    });
    state.wallets = [w];
    state.activeWalletId = w.id;

    const prevDoc = globalThis.document;
    const domMap = new Map([
      ['limit-amount-in', createMockDomElement('limit-amount-in', { value: '1' })],
      ['limit-target-rate', createMockDomElement('limit-target-rate', { value: '150' })]
    ]);
    globalThis.document = { activeElement: null, getElementById: (id) => domMap.get(id) || null, querySelectorAll: () => [] };
    try {
      await withMockedFetch(async () => jsonResponse({}, 404), async () => {
        state.limit.chain = 'sol';
        state.limit.sellContract = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
        state.limit.buyContract = 'So11111111111111111111111111111111111111112';
        state.limit.solUnavailable = true;
        state.limit.amountIn = '1';
        state.limit.targetRate = '150';

        // 服务不可用时提交按钮必须先被本地拦下（不发任何请求）
        const btn = uiController.evaluateLimitOrderState();
        assert.equal(btn.disabled, true);
        assert.equal(btn.action, 'submit');

        // 翻币对必须同时清空 State 与 DOM 输入框（AGENTS §4 双清红线），并作废派生缓存
        const flip = uiController.flipLimitTokens || globalThis.flipLimitTokens;
        assert.equal(typeof flip, 'function');
        flip();
        assert.equal(state.limit.sellContract, 'So11111111111111111111111111111111111111112', 'sell/buy contracts must be swapped');
        assert.equal(state.limit.buyContract, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
        assert.equal(state.limit.amountIn, '');
        assert.equal(state.limit.targetRate, '');
        assert.equal(domMap.get('limit-amount-in').value, '');
        assert.equal(domMap.get('limit-target-rate').value, '');
        assert.equal(state.limit.solUnavailable, false, 'derived chain flags are invalidated on flip');
        assert.equal(state.limit.errorMsg, '');
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    } finally {
      globalThis.document = prevDoc;
    }

    // 真实 EVM 授权拉取失败时，evaluateLimitOrderState 经 Domain 必须映射成「点击重试」按钮而不是直接提交
    w.erc20Balances = { pol: { '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359': 100 } };
    state.limit.chain = 'pol';
    state.limit.sellContract = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359';
    state.limit.buyContract = '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270';
    state.limit.amountIn = '20';
    state.limit.targetRate = '1';
    state.limit.evmAllowanceFailed = true;
    state.limit.evmAllowanceRaw = null;
    const retry = uiController.evaluateLimitOrderState();
    assert.equal(retry.action, 'retry_allowance');
    assert.equal(retry.disabled, false);
    assert.match(retry.text, /重试|Retry/);
  });
});

test('Phase 3.2: Limit UI parses wNEAR object balance & uses exact BigInt buyRaw', () => {
  // buyRaw 用 BigInt/十进制串精确相乘（0.1 × 0.29 = 0.029 在浮点下会丢精度）。
  // wNEAR { formatted, raw } 对象解包由 test/07 的自动封装断言（wNEAR=1 → 自动封装 2 NEAR）覆盖真实行为。
  const { computeExactBuyRaw } = require('../src/domain/limit/amounts.mjs');
  assert.equal(computeExactBuyRaw({ amount: '3', rate: '4.5', outDecimals: 8 }).raw, '1350000000');
  assert.equal(computeExactBuyRaw({ amount: '0.1', rate: '0.29', outDecimals: 6 }).raw, '29000');
  assert.equal(computeExactBuyRaw({ amount: 'abc', rate: '1', outDecimals: 6 }).ok, false);

  const limitUi = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/151-limit-orders-ui.part.js'), 'utf8');
  assert.ok(limitUi.includes('_limitOrderActionInFlight'), 'Claim and cancel buttons must have re-entry lock');

  const limitMod = fs.readFileSync(path.join(ROOT_DIR, 'src/limit-orders.js'), 'utf8');
  assert.ok(limitMod.includes('partialTxHashes'), 'Two-tick split must report partial leg success');
});

test('Phase 3.3: Earn builds real Solana Stake Deactivate/Withdraw instructions, removes hardcoded Jupiter APY, and fixes Burrow combo check', async () => {
  const deactIx = chainContracts.buildSolanaStakeDeactivateInstruction({
    stakeAccount: '11111111111111111111111111111111',
    authority: '11111111111111111111111111111111'
  });
  assert.equal(deactIx.programId, 'Stake11111111111111111111111111111111111111');
  assert.equal(new DataView(deactIx.data.buffer).getUint32(0, true), 5);

  const withdrawIx = chainContracts.buildSolanaStakeWithdrawInstruction({
    stakeAccount: '11111111111111111111111111111111',
    recipient: '11111111111111111111111111111111',
    authority: '11111111111111111111111111111111',
    lamports: '1000000000'
  });
  assert.equal(new DataView(withdrawIx.data.buffer).getUint32(0, true), 4);
  assert.equal(new DataView(withdrawIx.data.buffer).getBigUint64(4, true), 1000000000n);

  const metricsPart = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/chain-contracts/100-staking-metrics.part.js'), 'utf8');
  assert.ok(!metricsPart.includes('200_000_000'), 'Must not hardcode 200M JUP ASR APY constant');

  // 指标抓取必须限流：真实调用 Domain 编排，统计 39 个上游读取的并发峰值（≤ 6 且确实并行）。
  const { collectStakingMetrics } = require('../src/domain/earn/metrics-pools.mjs');
  let running = 0;
  let peak = 0;
  let taskCalls = 0;
  // 只统计「任务侧」的链上/HTTP 读取（DeFiLlama 是刻意并行的独立首屏请求，不计入任务池）。
  const trackedTask = async () => {
    taskCalls += 1;
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 2));
    running -= 1;
    return null;
  };
  await collectStakingMetrics({
    ports: {
      pools: [],
      findPool: () => null,
      lang: 'en',
      fetchJson: async () => null,
      viewCall: trackedTask,
      ethCall: trackedTask,
      solanaCall: trackedTask,
      fromBaseUnits: (raw) => raw,
      readJupiterLockerLocked: () => null,
      resolveNearPriceUsd: () => null
    }
  });
  assert.ok(taskCalls >= 15, `Metrics tasks must actually run (calls=${taskCalls})`);
  assert.ok(peak <= 6, `Metrics fetch must bound concurrency (peak=${peak})`);
  assert.ok(peak > 1, `Metrics fetch must still run in parallel (peak=${peak})`);

  // Burrow combined wNEAR + NEAR balance behavioral check (migrated from 110-staking-execute -> chains/near/staking-exec.mjs)
  const { cryptoEngine } = require('./helpers.js');
  const burrowKeys = await cryptoEngine.deriveNearFromSeedAsync(TEST_MNEMONIC, 0);
  const origNearSign = chainContracts.signAndSendNearFunctionCall;
  const burrowSent = [];
  chainContracts.signAndSendNearFunctionCall = async (params) => {
    burrowSent.push(params);
    return `burrow_combo_${burrowSent.length}`;
  };
  try {
    const comboRes = await chainContracts.executeOnChainStaking({
      wallet: {
        nearNamedAccount: 'alice.near',
        nearPublicKey: burrowKeys.nearPublicKey,
        nearPrivateKey: burrowKeys.nearPrivateKey,
        nearBalance: 2.0,
        nativeBalances: { near: 2.0 },
        nearNep141Balances: { 'wrap.near': { raw: '1000000000000000000000000', formatted: 1.0 } }
      },
      poolId: 'burrow_near_wnear',
      amount: 2.5
    });
    assert.ok(comboRes.txHash, 'Burrow must succeed using combined wNEAR (1.0) + NEAR (2.0) balance');
    assert.ok(burrowSent.some((c) => c.methodName === 'near_deposit'), 'Burrow must wrap shortfall NEAR');
    assert.ok(burrowSent.some((c) => c.methodName === 'ft_transfer_call'), 'Burrow must supply wNEAR');
  } finally {
    chainContracts.signAndSendNearFunctionCall = origNearSign;
  }

  const {
    createEarnController,
    buildEarnActionAuthLabel,
    buildEarnLockupNotice,
    resolveEarnPoolMinStake
  } = require('../src/domain/earn/index.mjs');
  assert.match(buildEarnLockupNotice({ id: 'rhea_orhea_convert', isLockConvert: true }, (zh) => zh), /15~181/);
  assert.equal(resolveEarnPoolMinStake({ chain: 'near', inSymbol: 'NEAR', isBurrowSupply: true }), 0.05);
  assert.equal(resolveEarnPoolMinStake({ chain: 'near', inSymbol: 'NEAR' }), 1);
  assert.match(buildEarnActionAuthLabel({ actionType: 'sol_validator_deactivate', actionTarget: 'Validator12345|stakeAcc', t: (zh) => zh }), /Validato/);

  let authCalls = 0;
  let releaseAuth;
  const authGate = new Promise((r) => { releaseAuth = r; });
  const earnCtrl = createEarnController({
    getState: () => ({
      staking: { selectedPoolId: 'metapool_stnear', lockDays: 181, pools: [] },
      getActiveWallet: () => ({ id: 'w1', nearAddress: 'a'.repeat(64), solAddress: 'Sol111', nativeBalances: { near: 5, sol: 2 } })
    }),
    getContracts: () => ({
      STAKING_POOLS: [],
      findStakingPool: () => ({ id: 'metapool_stnear', name: 'Meta Pool', chain: 'near', inSymbol: 'NEAR', outSymbol: 'stNEAR' }),
      resolveWalletPoolTokenBalance: () => 0,
      executeNearValidatorUnstake: async () => ({ txHash: '0x1' })
    }),
    openTxPreview: async () => true,
    verifySecurityAuth: async () => { authCalls += 1; await authGate; return false; }
  });
  const firstRun = earnCtrl.executePositionAction('sol_validator_deactivate', 'Validator12345|stakeAcc');
  const secondRun = await earnCtrl.executePositionAction('sol_validator_deactivate', 'Validator12345|stakeAcc');
  assert.equal(secondRun, false, 'Concurrent Earn position action must be blocked while in flight');
  assert.equal(earnCtrl.isActionBusy(), true);
  releaseAuth();
  await firstRun;
  assert.equal(authCalls, 1);
  assert.equal(earnCtrl.isActionBusy(), false);
});
