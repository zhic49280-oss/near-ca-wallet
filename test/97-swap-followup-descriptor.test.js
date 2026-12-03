'use strict';

// 真实接线测试：131 只剩「按 Domain 描述符读链 → 调子 → 落盘 → 轮询」。
// 加载真实产物 src/ui-controller.js，只替换链上实现与网络读数，验证：
// ① Ref→DCL 嵌套步骤先落盘「已晋升」再执行，阶段 1 未增余额时按 Domain 文案停手且不询价；
// ② Base 第三阶段只花阶段 1 增量，真实换算成转账金额后落盘 PENDING_DEPOSIT；
// ③ 终态（followUpExecuted）订单不再触发任何链上调用，也不会重启轮询。
const {
  test,
  assert,
  nearIntents,
  chainContracts,
  state,
  uiController,
  TEST_MNEMONIC,
  withMockedStorage
} = require('./helpers.js');

function withMockedDom(domMap, fn) {
  const prevDoc = globalThis.document;
  globalThis.document = {
    hidden: false,
    documentElement: { lang: 'en' },
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: (id) => domMap.get(id) || null,
    querySelectorAll: () => [],
    querySelector: () => null
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    });
}

function makeWallet(id, extra = {}) {
  return state.normalizeWalletRecord({
    id,
    mnemonic: TEST_MNEMONIC,
    nearNamedAccount: 'alice.near',
    evmAddress: '0x1111111111111111111111111111111111111111',
    mpcEvmAddress: '0x1111111111111111111111111111111111111111',
    solAddress: 'So11111111111111111111111111111111111111112',
    ...extra
  });
}

function captureIntervals() {
  const prevSet = globalThis.setInterval;
  const prevClear = globalThis.clearInterval;
  const timers = [];
  globalThis.setInterval = () => {
    const handle = { id: 1, unref: () => {} };
    timers.push(handle);
    return handle;
  };
  globalThis.clearInterval = () => {};
  return {
    timers,
    restore: () => {
      globalThis.setInterval = prevSet;
      globalThis.clearInterval = prevClear;
    }
  };
}

test('131: Ref→DCL 先晋升步骤，阶段 1 未增余额时按 Domain 文案停手且零询价', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = makeWallet('w_ref_dcl');
    state.wallets = [w];
    state.activeWalletId = w.id;
    state.lang = 'en';

    const orig = {
      execRef: chainContracts.executeNearRefFinanceSwap,
      execDcl: chainContracts.executeNearDclPoolSwap,
      quoteDcl: chainContracts.quoteNearDclPoolSwap,
      fetchNep141: nearIntents.fetchNearNep141Balances,
      ensureKeys: chainContracts.ensureWalletSigningKeysAsync
    };
    let refCalls = 0;
    let dclQuoteCalls = 0;
    let dclExecCalls = 0;
    const nep141 = { 'usdc.near': { raw: '5000000', formatted: 5 } };
    chainContracts.ensureWalletSigningKeysAsync = async () => {};
    chainContracts.executeNearRefFinanceSwap = async () => {
      refCalls += 1;
      return { txHash: '0xref', amountOut: '5000000' };
    };
    chainContracts.executeNearDclPoolSwap = async () => {
      dclExecCalls += 1;
      return { txHash: '0xdcl' };
    };
    chainContracts.quoteNearDclPoolSwap = async () => {
      dclQuoteCalls += 1;
      return { ok: true, poolIds: [1], minAmountOut: '1' };
    };
    // 阶段 1 兑换前后余额完全相同 → 增量 0 → 必须停手
    nearIntents.fetchNearNep141Balances = async () => nep141;

    try {
      const order = {
        walletId: w.id,
        depositAddress: '0xdep_ref',
        status: 'SUCCESS',
        followUpExecuted: false,
        followUpFailed: false,
        followUpRefSwap: {
          tokenIn: 'usdc.near',
          tokenOut: 'wrap.near',
          amountUsdcRaw: '5000000',
          slippageBps: 100,
          followUpDclSwap: { tokenIn: 'usdc.near', tokenOut: 'wrap.near', slippageBps: 100 }
        }
      };
      state.swap.activeOrder = order;
      await withMockedDom(new Map(), async () => {
        await uiController.resumeActiveSwapFollowUp();
      });

      assert.equal(refCalls, 1, 'Ref swap executed exactly once');
      assert.equal(dclQuoteCalls, 0, 'DCL quote must not run when stage-1 balance did not increase');
      assert.equal(dclExecCalls, 0, 'DCL execute must not run when stage-1 balance did not increase');
      assert.equal(order.followUpRefSwap, null, 'Ref step must be promoted away so retries never re-run it');
      assert.equal(order.followUpDclSwap.amountRaw, null, 'promoted DCL step must not carry a guessed amount');
      assert.equal(order.followUpDclSwap.arrivalPreRaw, '5000000', 'promoted DCL keeps the pre-swap baseline');
      assert.equal(order.followUpDclSwap.arrivalTxHash, '0xref');
      assert.equal(order.followUpFailed, true);
      assert.ok(
        String(order.followUpError || '').includes('Balance did not increase after Stage 1 swap'),
        `expected Domain stage-unchanged copy, got: ${order.followUpError}`
      );
    } finally {
      chainContracts.executeNearRefFinanceSwap = orig.execRef;
      chainContracts.executeNearDclPoolSwap = orig.execDcl;
      chainContracts.quoteNearDclPoolSwap = orig.quoteDcl;
      nearIntents.fetchNearNep141Balances = orig.fetchNep141;
      chainContracts.ensureWalletSigningKeysAsync = orig.ensureKeys;
    }
  });
});

test('131: Base 第三阶段只花阶段 1 增量，金额真实换算并落盘 PENDING_DEPOSIT', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = makeWallet('w_base_s3');
    state.wallets = [w];
    state.activeWalletId = w.id;
    state.lang = 'en';

    const orig = {
      fetchEvm: chainContracts.fetchEvmNativeAndErc20Balance,
      execEvmTransfer: chainContracts.executeEvmTransfer,
      quote: nearIntents.quoteIntentSwapOrWithdraw,
      submit: nearIntents.submitExternalDepositTxHash,
      ensureKeys: chainContracts.ensureWalletSigningKeysAsync
    };
    const quoteParams = [];
    const transferParams = [];
    const prevEthers = globalThis.ethers;
    globalThis.ethers = {};
    chainContracts.ensureWalletSigningKeysAsync = async () => {};
    chainContracts.fetchEvmNativeAndErc20Balance = async () => ({ tokenRaw: '6500000', nativeRaw: '0' });
    chainContracts.executeEvmTransfer = async (params) => {
      transferParams.push(params);
      return { txHash: '0xbase' };
    };
    nearIntents.quoteIntentSwapOrWithdraw = async (params) => {
      quoteParams.push(params);
      return { ok: true, depositAddress: '0xdeposit_s3', memo: 'memo3' };
    };
    nearIntents.submitExternalDepositTxHash = async () => ({ ok: true });

    try {
      const order = {
        walletId: w.id,
        depositAddress: '0xdep_base',
        status: 'SUCCESS',
        followUpExecuted: false,
        followUpFailed: false,
        followUpBaseOneClick: {
          destinationAsset: 'nep141:usdc.omft.near',
          recipient: 'bob.near',
          preBaseRaw: '5000000',
          expectedBaseRaw: '3000000',
          slippageBps: 50
        }
      };
      state.swap.activeOrder = order;
      await withMockedDom(new Map(), async () => {
        await uiController.resumeActiveSwapFollowUp();
      });

      assert.equal(quoteParams.length, 1);
      assert.equal(quoteParams[0].amountRaw, '1500000', 'only the 1.5 USDC delta may be bridged');
      assert.equal(quoteParams[0].slippageBps, 50);
      assert.equal(transferParams.length, 1);
      assert.equal(transferParams[0].amount, '1.5');
      assert.equal(transferParams[0].toAddress, '0xdeposit_s3');
      assert.equal(order.followUpBaseOneClick, undefined, 'stage-3 payload must be cleared once sent');
      assert.equal(order.status, 'PENDING_DEPOSIT');
      assert.equal(order.originTxHash, '0xbase');
      assert.equal(order.depositAddress, '0xdeposit_s3');
      assert.equal(order.followUpExecuted, false);
      assert.equal(order.followUpFailed, false);
    } finally {
      if (prevEthers === undefined) delete globalThis.ethers;
      else globalThis.ethers = prevEthers;
      chainContracts.fetchEvmNativeAndErc20Balance = orig.fetchEvm;
      chainContracts.executeEvmTransfer = orig.execEvmTransfer;
      nearIntents.quoteIntentSwapOrWithdraw = orig.quote;
      nearIntents.submitExternalDepositTxHash = orig.submit;
      chainContracts.ensureWalletSigningKeysAsync = orig.ensureKeys;
    }
  });
});

test('131: 终态订单（followUpExecuted）不再发起任何链上调用，也不重启轮询', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = makeWallet('w_terminal');
    state.wallets = [w];
    state.activeWalletId = w.id;
    state.lang = 'en';

    const orig = {
      execRawSteps: chainContracts.executeEvmRawSteps,
      quoteRelay: nearIntents.quoteRelayBridge,
      ensureKeys: chainContracts.ensureWalletSigningKeysAsync
    };
    let relayCalls = 0;
    let rawStepCalls = 0;
    chainContracts.ensureWalletSigningKeysAsync = async () => {};
    nearIntents.quoteRelayBridge = async () => {
      relayCalls += 1;
      return { ok: true, steps: [{ to: '0x0', data: '0x' }] };
    };
    chainContracts.executeEvmRawSteps = async () => {
      rawStepCalls += 1;
      return { txHash: '0xraw' };
    };
    const intervals = captureIntervals();

    try {
      const order = {
        walletId: w.id,
        depositAddress: '0xdep_done',
        status: 'SUCCESS',
        followUpExecuted: true,
        followUpFailed: false,
        followUpArcRelay: { direction: 'arc_to_base', destinationAsset: 'x', amountRaw: '1000' }
      };
      state.swap.activeOrder = order;
      await withMockedDom(new Map(), async () => {
        await uiController.resumeActiveSwapFollowUp();
      });

      assert.equal(relayCalls, 0, 'terminal order must not quote a relay');
      assert.equal(rawStepCalls, 0, 'terminal order must not broadcast');
      assert.equal(intervals.timers.length, 0, 'terminal order must not (re)start polling');
      assert.equal(order.followUpExecuted, true);
      assert.equal(order.followUpFailed, false);
    } finally {
      intervals.restore();
      chainContracts.executeEvmRawSteps = orig.execRawSteps;
      nearIntents.quoteRelayBridge = orig.quoteRelay;
      chainContracts.ensureWalletSigningKeysAsync = orig.ensureKeys;
    }
  });
});
