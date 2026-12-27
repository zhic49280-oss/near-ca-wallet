// 真实行为测试：swap exec core → src/domain/swap/exec-core.mjs（Domain 工厂 + 真实 exec-*.mjs）。
// 直接调用真实模块 + 真实 Domain（src/domain/swap/exec-*.mjs / origin-deposit.mjs），断言：
// 1) 入口准入命中即本地中止（0 网络 0 签名）且文案来自 Domain；
// 2) 源链充值转出只走真实 Chains 端口，不支持时抛 Domain 文案（绝不假执行）；
// 3) 未注入宿主时 fail-closed；纯编排 Domain 静态可用。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSwapExecCore } from '../../src/domain/swap/exec-core.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const safeRequire = createRequire(path.join(ROOT, 'src', 'ui-controller.js'));
const execGuard = safeRequire('./domain/swap/exec-guard.ts');
const originDeposit = safeRequire('./domain/swap/origin-deposit.ts');

// 兼容原测试调用形态：工厂实例。
let _feature = null;
function bindSwapExecHost(host) {
  _feature = host && typeof host === 'object' ? createSwapExecCore(host) : null;
  return _feature;
}
function resetSwapExecState() { _feature = null; }
function api() {
  if (!_feature) throw new Error('SWAP_EXEC_HOST_MISSING');
  return _feature;
}
const getSwapExecDomain = () => api().getSwapExecDomain();
const executeActiveSwap = async () => api().executeActiveSwap();
const broadcastOriginDepositTx = (...args) => api().broadcastOriginDepositTx(...args);
const startSwapPolling = (...args) => api().startSwapPolling(...args);

function buildEnv({ swap = {}, wallet = { id: 'w_swap', name: 'Main' }, originSupported = true } = {}) {
  const calls = { toast: [], swapError: [], resetQuote: 0, optimistic: [], nearTransfer: 0, pearlTransfer: 0, evmTransfer: 0, resolveToken: 0, nearDepositCalls: [], nearFunctionCalls: [], ensureStorageCalls: [], nep141DepositArgs: [], viewNearCalls: [] };
  const state = {
    swap: { _executing: false, amountIn: '', fromAssetId: 'near', toAssetId: 'usdc', activeOrder: null, ...swap },
    getActiveWallet: () => wallet
  };
  const tokens = {
    from: { assetId: 'near', blockchain: 'near', symbol: 'NEAR', decimals: 24 },
    to: { assetId: 'usdc', blockchain: 'near', symbol: 'USDC', decimals: 6 },
    alt: { assetId: 'xyz', blockchain: 'xyz', symbol: 'XYZ', decimals: 8 }
  };
  const contracts = {
    EVM_CHAINS: { eth: { chainId: 1 } },
    DEFAULT_GAS_BUFFERS: { eth: 0.001 },
    ensureWalletSigningKeysAsync: async (w) => ({ ...w, nearNamedAccount: 'alice.near', nearPublicKey: 'pk', nearPrivateKey: 'sk' }),
    getWalletNearSignerCredentials: (w) => {
      const discovered = Array.isArray(w.discoveredNearAccounts) ? w.discoveredNearAccounts.find((a) => a && !/^[0-9a-f]{64}$/i.test(String(a))) : '';
      return { accountId: w.nearNamedAccount || discovered || w.nearAddress || '', publicKeyStr: w.nearPublicKey || '', privateKeyStr: w.nearPrivateKey || '' };
    },
    viewNearContractCall: async (contractId, methodName, args) => { calls.viewNearCalls.push({ contractId, methodName, args }); return '0'; },
    ensureNearNep141StorageRegistered: async (args) => { calls.ensureStorageCalls.push(args); return true; },
    signAndSendNearFunctionCall: async (args) => { calls.nearDepositCalls.push(args); return 'near_deposit_tx'; },
    toBaseUnits: (v, d) => { const s = String(v); const [w, f = ''] = s.split('.'); return (w + f.padEnd(d, '0').slice(0, d)).replace(/^0+(?=\d)/, '') || '0'; },
    executeNearNep141Transfer: async (args) => { calls.nep141DepositArgs.push(args); return { txHash: 'nep141_tx' }; },
    executeSolanaNativeTransfer: async () => ({ txHash: 'sol' }),
    executeSolanaSplTransfer: async () => ({ txHash: 'spl' }),
    signAndSendNearTransfer: async () => { calls.nearTransfer += 1; return { txHash: 'near_tx' }; },
    executePearlTransfer: async () => { calls.pearlTransfer += 1; return { txHash: 'prl_tx', feePrl: 0.1 }; },
    executeBitcoinTransfer: async () => ({ txHash: 'btc_tx', feeBtc: 0.0001 }),
    executeEvmTransfer: async () => { calls.evmTransfer += 1; return { txHash: 'evm_tx' }; }
  };
  const host = {
    $: () => null,
    getState: () => state,
    getContracts: () => contracts,
    getIntents: () => ({ DEFAULT_REFERRAL_ACCOUNT: 'ref.near' }),
    safeRequire,
    t: (zh) => zh,
    showToast: (msg) => calls.toast.push(String(msg)),
    shortenAddr: (a) => String(a || ''),
    toUserFriendlyError: (err, zh) => (err && err.message) || zh,
    getExecution: () => null,
    getFramework: () => null,
    warnSwapDomainFallback: () => {},
    getSwapPlanDomain: () => originDeposit,
    startOrderStatusPolling: () => {},
    applyOptimisticChainSpend: (walletArg, chain, amt, fee, hash) => calls.optimistic.push({ chain, amt, fee, hash }),
    ensureEthersLoaded: async () => {},
    resolveSwapToken: (id) => {
      calls.resolveToken += 1;
      if (id === tokens.alt.assetId) return tokens.alt;
      return id === tokens.from.assetId ? tokens.from : tokens.to;
    },
    isSwapOriginSupported: () => originSupported,
    resetSwapQuoteDisplay: () => { calls.resetQuote += 1; },
    setSwapError: (msg) => calls.swapError.push(String(msg)),
    getSwapTokenAvailableBalance: () => 0,
    isSwapTokenNative: () => true,
    resolveEffectiveSwapGasPlan: () => ({ gasBuffer: 0, liveGas: null }),
    isSameChainContractSwap: () => false,
    isCustomThirdPartySwapRecipient: () => false,
    isSwapMaxSweepActive: () => false,
    buildSwapLiveGasCacheKey: () => 'k',
    scaleSwapLiveGasUnits: (v) => v,
    updateSwapPrimaryButtonState: () => {},
    clearSwapAmountAndQuote: () => {},
    fetchLiveSwapQuoteAsync: async () => null,
    computeSwapPriceImpact: () => null,
    doesSwapRouteRequireSelfRecipient: () => false,
    reconcileSwapLiveGasBeforeSignAsync: null,
    buildSwapTxFlowPlan: () => null,
    openTxPreviewModalAsync: async () => {},
    showConfirmDialogAsync: async () => true,
    closeTxFlowModal: () => {},
    verifySecurityAuthAsync: async () => true,
    createTxStepperController: () => null,
    validateSwapNearGasRequirement: () => ({}),
    getTargetChainGasReserveInfo: () => ({}),
    recordWalletActivity: () => {},
    renderSwapOrderCard: () => {},
    refreshAllBalancesAsync: async () => {},
    resolveWalletEvmAddress: () => '0xabc',
    getWalletDefaultRecipientForChain: () => 'alice.near',
    isPrlSwapToken: () => false,
    buildSwapPrlPorts: () => ({}),
    runPrlSwapRoutesViaDomain: () => null,
    buildSwapRelayPorts: () => ({}),
    runRelaySwapRoutesViaDomain: () => null
  };
  return { calls, state, host, contracts, tokens, wallet };
}

let env;
let fetchSpy;

beforeEach(() => {
  resetSwapExecState();
  env = buildEnv();
  bindSwapExecHost(env.host);
  fetchSpy = vi.fn(async () => { throw new Error('network must not be touched'); });
  globalThis.fetch = fetchSpy;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete globalThis.fetch;
  resetSwapExecState();
  bindSwapExecHost(null);
});

describe('swap-exec-core ESM · 模块契约与 fail-closed', () => {
  it('createSwapExecCore 返回同形工厂方法，且不再发布旧全局桥', () => {
    expect(globalThis['Near' + 'CASwapExecCore']).toBeUndefined();
    const feature = bindSwapExecHost(env.host);
    for (const name of ['getSwapExecDomain', 'startSwapPolling', 'broadcastOriginDepositTx', 'setSwapControlsDisabled', 'executeActiveSwap']) {
      expect(typeof feature[name]).toBe('function');
    }
  });

  it('未注入宿主时显式报错（不静默跳过执行）', async () => {
    bindSwapExecHost(null);
    await expect(executeActiveSwap()).rejects.toThrow('SWAP_EXEC_HOST_MISSING');
  });

  it('纯编排 Domain 静态可用（不依赖 getExecution/safeRequire 桥）', () => {
    bindSwapExecHost(env.host);
    const domain = getSwapExecDomain();
    expect(typeof domain.runSwapExecutionCore).toBe('function');
    expect(domain.planSwapExecutionEntry({ amountIn: 0 })).toEqual(execGuard.planSwapExecutionEntry({ amountIn: 0 }));
  });

  it('getSwapExecDomain 走真实 exec-*.mjs（序列/订单/守卫同源）', () => {
    const domain = getSwapExecDomain();
    expect(typeof domain.runSwapExecutionCore).toBe('function');
    expect(typeof domain.planSwapExecutionEntry).toBe('function');
    expect(typeof domain.createSwapExecJournal).toBe('function');
    expect(typeof domain.decideSwapOrderPolling).toBe('function');
    expect(domain.planSwapExecutionEntry({ amountIn: 0 })).toEqual(execGuard.planSwapExecutionEntry({ amountIn: 0 }));
  });
});

describe('swap-exec-core ESM · 入口准入命中即本地中止（0 网络 0 签名）', () => {
  it('金额为空：toast/错误文案 = Domain describeSwapEntryError，且不解析币对、不打网络', async () => {
    await executeActiveSwap();

    const expected = execGuard.describeSwapEntryError({ blocked: true, code: 'SWAP_ENTRY_AMOUNT_EMPTY', params: {} }, (zh) => zh);
    expect(env.calls.toast).toEqual([expected]);
    expect(env.calls.swapError).toEqual([expected]);
    expect(env.calls.resolveToken).toBe(0);
    expect(fetchSpy).toHaveBeenCalledTimes(0);
    expect(env.calls.nearTransfer + env.calls.pearlTransfer + env.calls.evmTransfer).toBe(0);
  });

  it('多段在途（activeOrder 未终态）被守卫拦下，零网络', async () => {
    const busy = buildEnv({ swap: { amountIn: '1', activeOrder: { id: 'o1', walletId: 'w_swap', status: 'PRL_BRIDGE_PENDING', depositAddress: 'intents_x', followUpSolBridgeOut: true, followUpExecuted: false } } });
    bindSwapExecHost(busy.host);
    await executeActiveSwap();
    expect(busy.calls.toast[0]).toBe(execGuard.describeSwapEntryError({ blocked: true, code: 'SWAP_ENTRY_PENDING_MULTI_STAGE', params: {} }, (zh) => zh));
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });

  it('源链不支持：先重置报价展示再给出 Domain 文案，零网络', async () => {
    const unsupported = buildEnv({ swap: { amountIn: '1', fromAssetId: 'xyz', toAssetId: 'usdc' }, originSupported: false });
    bindSwapExecHost(unsupported.host);
    await executeActiveSwap();
    expect(unsupported.calls.resetQuote).toBe(1);
    expect(unsupported.calls.toast[0]).toBe('暂不支持从 XYZ 发起闪兑');
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });

  it('_executing 重入直接返回（不重复提交）', async () => {
    const reentrant = buildEnv({ swap: { amountIn: '1', _executing: true } });
    bindSwapExecHost(reentrant.host);
    await executeActiveSwap();
    expect(reentrant.calls.resolveToken).toBe(0);
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });

  it('无钱包直接返回，不做任何事', async () => {
    const noWallet = buildEnv({ wallet: null, swap: { amountIn: '1' } });
    bindSwapExecHost(noWallet.host);
    await executeActiveSwap();
    expect(noWallet.calls.resolveToken).toBe(0);
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });
});

describe('swap-exec-core ESM · 源链充值转出只走真实 Chains 端口', () => {
  it('NEAR 原生 1Click 充值：先 near_deposit 包装 wNEAR，再 ft_transfer 到 1Click depositAddress', async () => {
    const res = await broadcastOriginDepositTx({
      wallet: env.wallet,
      fromToken: { blockchain: 'near', symbol: 'NEAR', contractAddress: 'wrap.near', decimals: 24 },
      amt: '1.5', avail: 10, depositAddress: 'intents_dep'
    });
    expect(res).toEqual({ txHash: 'nep141_tx' });
    expect(env.calls.nearTransfer).toBe(0);
    expect(env.calls.nearDepositCalls).toHaveLength(1);
    expect(env.calls.nearDepositCalls[0]).toMatchObject({
      receiverId: 'wrap.near', methodName: 'near_deposit', argsJson: '{}', depositYocto: '1500000000000000000000000'
    });
    expect(env.calls.ensureStorageCalls[0]).toMatchObject({ tokenContract: 'wrap.near', accountId: 'alice.near' });
    expect(env.calls.nep141DepositArgs[0]).toMatchObject({
      tokenContract: 'wrap.near', receiverId: 'intents_dep', amount: '1.5', decimals: 24, tokenSymbol: 'NEAR'
    });
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });

  it('NEAR 原生充值：命名账户仅存在于 discoveredNearAccounts 时仍用命名账户签名', async () => {
    env.contracts.ensureWalletSigningKeysAsync = async (w) => ({
      ...w,
      nearAddress: 'a'.repeat(64),
      discoveredNearAccounts: ['zhic49280.near'],
      nearPublicKey: 'pk',
      nearPrivateKey: 'sk'
    });
    const res = await broadcastOriginDepositTx({
      wallet: env.wallet,
      fromToken: { blockchain: 'near', symbol: 'NEAR', contractAddress: 'wrap.near', decimals: 24 },
      amt: '1.5', avail: 10, depositAddress: 'intents_dep'
    });
    expect(res).toEqual({ txHash: 'nep141_tx' });
    expect(env.calls.nearDepositCalls[0]).toMatchObject({ accountId: 'zhic49280.near', receiverId: 'wrap.near' });
    expect(env.calls.nep141DepositArgs[0]).toMatchObject({ receiverId: 'intents_dep', tokenContract: 'wrap.near' });
  });

  it('NEAR 原生充值：wNEAR 余额已足够时跳过 near_deposit，仅 ft_transfer', async () => {
    env.contracts.viewNearContractCall = async () => '2000000000000000000000000';
    const res = await broadcastOriginDepositTx({
      wallet: env.wallet,
      fromToken: { blockchain: 'near', symbol: 'NEAR', contractAddress: 'wrap.near', decimals: 24 },
      amt: '1.5', avail: 10, depositAddress: 'intents_dep'
    });
    expect(res).toEqual({ txHash: 'nep141_tx' });
    expect(env.calls.nearDepositCalls).toHaveLength(0);
    expect(env.calls.ensureStorageCalls).toHaveLength(0);
    expect(env.calls.nep141DepositArgs[0]).toMatchObject({ tokenContract: 'wrap.near', receiverId: 'intents_dep', amount: '1.5' });
  });

  it('PRL：调用 executePearlTransfer 并按 Domain 计划记账乐观扣款（含真实手续费）', async () => {
    const res = await broadcastOriginDepositTx({
      wallet: env.wallet,
      fromToken: { blockchain: 'prl', symbol: 'PRL', decimals: 8 },
      amt: 2, avail: 10, depositAddress: 'intents_dep'
    });
    expect(res).toEqual({ txHash: 'prl_tx', feePrl: 0.1 });
    expect(env.calls.pearlTransfer).toBe(1);
    expect(env.calls.optimistic).toEqual([{ chain: 'prl', amt: 2, fee: 0.1, hash: 'prl_tx' }]);
  });

  it('不支持的源链：抛 Domain 文案，绝不伪造成功', async () => {
    await expect(broadcastOriginDepositTx({
      wallet: env.wallet,
      fromToken: { blockchain: 'xyz', symbol: 'XYZ', decimals: 8 },
      amt: 1, avail: 10, depositAddress: 'intents_dep'
    })).rejects.toThrow(originDeposit.describeUnsupportedOriginDeposit({ chain: 'xyz' }, (zh) => zh));
    expect(env.calls.evmTransfer + env.calls.nearTransfer + env.calls.pearlTransfer).toBe(0);
  });
});

describe('swap-exec-core ESM · 轮询决策走 Domain', () => {
  it('无 depositAddress 的订单不启动轮询；有则按 Domain 决定', () => {
    let polls = 0;
    bindSwapExecHost({ ...env.host, startOrderStatusPolling: () => { polls += 1; } });
    startSwapPolling({ depositAddress: '' });
    expect(polls).toBe(0);
    startSwapPolling({ depositAddress: 'intents_dep', status: 'PENDING' });
    expect(polls).toBe(1);
  });
});
