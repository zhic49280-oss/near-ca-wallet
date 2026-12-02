// 原 src/parts/ui-controller/120-swap-execute-core.part.js（195 行）→ ESM 唯一实现。
// 执行序列/订单状态/执行编排器/入口守卫/端口装配在 src/domain/swap/exec-*.mjs；本模块只做入口编排与链端口装配。
// 与 121/122 共享同一作用域：getSwapExecDomain 由旧分片薄桥以 `function` 声明转发（先于 121/122 求值也要可见）。
// 宿主依赖由旧分片薄桥首次调用时注入；模块求值即发布全局桥（BRIDGE_KEY 见文件末尾）。

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindSwapExecHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _swapExecDomainCache = undefined;
  return _host;
}

function host() {
  if (!_host) throw new Error('SWAP_EXEC_HOST_MISSING');
  return _host;
}

const dep = (name) => {
  const fn = host()[name];
  return typeof fn === 'function' ? fn : null;
};
const call = (name, ...args) => {
  const fn = dep(name);
  return fn ? fn(...args) : undefined;
};
const req = (rel) => {
  const fn = host().safeRequire;
  return typeof fn === 'function' ? fn(rel) : null;
};

/** 单测用：清空 Domain 桥缓存（薄桥不用，生产只绑一次）。 */
export function resetSwapExecState() {
  _swapExecDomainCache = undefined;
}

let _swapExecDomainCache;

export function getSwapExecDomain() {
  if (_swapExecDomainCache !== undefined) return _swapExecDomainCache;
  const exec = (call('getExecution')?.swapExec) || call('getFramework') || null;
  if (exec && typeof exec.createSwapExecJournal === 'function' && typeof exec.runSwapExecutionCore === 'function') {
    return (_swapExecDomainCache = exec);
  }
  const merged = { ...(exec || {}) };
  ['./domain/swap/exec-sequence.mjs', './domain/swap/exec-order.mjs', './domain/swap/exec-guard.mjs',
    './domain/swap/exec-ports.mjs', './domain/swap/exec-runner-shared.mjs', './domain/swap/exec-runner-smart.mjs',
    './domain/swap/exec-runner-core.mjs', './domain/swap/exec-runner-prl.mjs', './domain/swap/exec-runner-arc.mjs',
    './domain/swap/exec-runner-relay.mjs'
  ].forEach((rel) => { const mod = req(rel); if (mod) Object.assign(merged, mod); });
  const ready = typeof merged.createSwapExecJournal === 'function' && typeof merged.runSwapExecutionCore === 'function';
  return (_swapExecDomainCache = ready ? merged : null);
}

export function warnSwapDomainFallback(feature) {
  const fn = dep('warnSwapDomainFallback');
  if (fn) return fn(feature);
  return undefined;
}

export function startSwapPolling(order) {
  const domain = getSwapExecDomain();
  if (domain && typeof domain.decideSwapOrderPolling === 'function') {
    if (domain.decideSwapOrderPolling(order).poll) call('startOrderStatusPolling');
    return;
  }
  warnSwapDomainFallback('decideSwapOrderPolling');
  if (order && order.depositAddress) call('startOrderStatusPolling');
}

// 源链充值发送：只做链上调用（Chains），路径选择与端口可用性判定在 Domain（origin-deposit.mjs）。
export async function broadcastOriginDepositTx({ wallet, fromToken, amt, avail, depositAddress, gasOverride = null }) {
  const contracts = host().getContracts();
  const t = (zh, en) => call('t', zh, en);
  const bc = String(fromToken.blockchain || '').toLowerCase();
  const gasBuffer = gasOverride && gasOverride.gasBuffer !== undefined ? gasOverride.gasBuffer : null;
  const gasMeta = (gasOverride && gasOverride.meta) || {};
  const domain = call('getSwapPlanDomain');
  if (!(domain && typeof domain.planOriginDeposit === 'function')) warnSwapDomainFallback('planOriginDeposit');
  const plan = domain && typeof domain.planOriginDeposit === 'function'
    ? domain.planOriginDeposit({ fromToken, evmChainKeys: contracts && contracts.EVM_CHAINS ? Object.keys(contracts.EVM_CHAINS) : undefined })
    : { kind: bc === 'near' ? (fromToken.symbol === 'NEAR' ? 'near_native' : 'near_nep141')
          : bc === 'sol' ? ((!fromToken.contractAddress || fromToken.contractAddress === 'So11111111111111111111111111111111111111112' || fromToken.symbol === 'SOL') ? 'sol_native' : 'sol_spl')
            : (bc === 'prl' || bc === 'btc') ? bc : 'evm' };
  if (plan.kind === 'prl' || plan.kind === 'btc') {
    const res = plan.kind === 'prl'
      ? await contracts.executePearlTransfer({ wallet, toAddress: depositAddress, amountPrl: amt, feeDeductMode: 'extra', feePerKbPrl: gasMeta.feePerKbPrl ?? null, gasBuffer })
      : await contracts.executeBitcoinTransfer({ wallet, toAddress: depositAddress, amountBtc: amt, feeDeductMode: 'extra', feeRateSatVb: gasMeta.feeRateSatVb ?? null, gasBuffer });
    call('applyOptimisticChainSpend', wallet, plan.kind, amt, Number(res && (res.feePrl || res.feeBtc)) || 0, res && res.txHash);
    return res;
  }
  const callers = {
    near_native: () => contracts.signAndSendNearTransfer({ wallet, receiverId: depositAddress, amountNear: amt, gasBuffer }),
    near_nep141: () => contracts.executeNearNep141Transfer({ wallet, tokenContract: fromToken.contractAddress, receiverId: depositAddress, amount: amt, decimals: fromToken.decimals, tokenSymbol: fromToken.symbol, tokenBalance: avail }),
    sol_native: () => contracts.executeSolanaNativeTransfer({ wallet, toAddress: depositAddress, amountSol: amt, gasBuffer }),
    sol_spl: () => contracts.executeSolanaSplTransfer({ wallet, mintAddress: fromToken.contractAddress, toAddress: depositAddress, amount: amt, decimals: fromToken.decimals || 6, tokenBalance: avail }),
    evm: () => contracts.executeEvmTransfer({ wallet, chainKey: bc, toAddress: depositAddress, amount: amt, tokenContract: fromToken.contractAddress, decimals: fromToken.decimals, tokenBalance: avail, gasBuffer, gasPriceWei: gasMeta.gasPriceWei ?? null, gasLimit: gasMeta.gasLimit ?? null })
  };
  const runner = callers[plan.kind];
  const ports = { kind: plan.kind, chain: bc, hasRunner: Boolean(runner), hasNearNep141Transfer: typeof contracts.executeNearNep141Transfer === 'function', evmChainKeys: contracts.EVM_CHAINS ? Object.keys(contracts.EVM_CHAINS) : [] };
  const dispatch = domain && typeof domain.planOriginDepositDispatch === 'function' ? domain.planOriginDepositDispatch(ports) : { available: Boolean(runner) };
  if (!runner || !dispatch.available) {
    throw new Error(domain && typeof domain.describeUnsupportedOriginDeposit === 'function'
      ? domain.describeUnsupportedOriginDeposit({ chain: bc }, t)
      : t(`暂不支持从 ${bc.toUpperCase()} 自动发送源链交易`, `Auto origin deposit from ${bc.toUpperCase()} is unavailable`));
  }
  if (plan.kind === 'evm') await call('ensureEthersLoaded');
  return runner();
}

export function setSwapControlsDisabled(disabled) {
  const flag = Boolean(disabled);
  ['swap-amount-in', 'swap-from-token-btn', 'swap-to-token-btn', 'swap-flip-btn', 'swap-recipient-input'].forEach((id) => {
    const el = host().$(id);
    if (el) el.disabled = flag;
  });
}

export async function executeActiveSwap() {
  const st = host().getState();
  if (st.swap._executing) return;
  const intents = host().getIntents();
  const contracts = host().getContracts();
  const wallet = st.getActiveWallet();
  if (!wallet) return;
  const t = (zh, en) => call('t', zh, en);

  const execDomain = getSwapExecDomain();
  if (!execDomain || typeof execDomain.runSwapExecutionCore !== 'function' || typeof execDomain.planSwapExecutionEntry !== 'function') {
    throw new Error(t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
  }
  const amountNum = Number(st.swap.amountIn);
  // 金额非法时不再碰目录：与旧顺序一致（先判金额，再解析币对）。
  const fromToken = Number.isFinite(amountNum) && amountNum > 0 ? call('resolveSwapToken', st.swap.fromAssetId, 0) : null;
  const toToken = fromToken ? call('resolveSwapToken', st.swap.toAssetId, 1) : null;
  // 入口准入（多段在途 → 金额为空 → 币对无效 → 源链不支持）唯一实现在 Domain，命中即本地中止、零网络。
  const fw = call('getFramework');
  const blockNewSwap = fw && typeof fw.shouldBlockNewSwap === 'function' ? fw.shouldBlockNewSwap : execDomain.shouldBlockNewSwap;
  const entry = execDomain.planSwapExecutionEntry({
    activeOrder: st.swap.activeOrder,
    walletId: wallet.id,
    amountIn: amountNum,
    fromToken,
    toToken,
    isOriginSupported: fromToken ? call('isSwapOriginSupported', fromToken) : false,
    blockNewSwap: typeof blockNewSwap === 'function' ? blockNewSwap : null
  });
  if (entry.blocked) {
    const msg = execDomain.describeSwapEntryError(entry, t);
    if (entry.code === 'SWAP_ENTRY_ORIGIN_UNSUPPORTED') call('resetSwapQuoteDisplay');
    if (msg) {
      call('setSwapError', msg);
      call('showToast', msg);
    }
    return;
  }

  const avail = call('getSwapTokenAvailableBalance', fromToken);
  const isNative = call('isSwapTokenNative', fromToken);
  const gasPlan = call('resolveEffectiveSwapGasPlan', wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
  const chainKey = String(fromToken.blockchain || '').toLowerCase();
  const sameChainDex = call('isSameChainContractSwap', fromToken, toToken);
  const isThirdParty = call('isCustomThirdPartySwapRecipient', wallet, toToken);
  // 「何时推迟过期 Gas 检查 / 主链 Gas 预留多少」在 Domain（planSwapEntryGas）。
  const gasGate = execDomain.planSwapEntryGas({
    isNative,
    isMaxSweep: call('isSwapMaxSweepActive', st, fromToken, String(st.swap.amountIn)),
    liveGas: st.swap._liveGas || null,
    expectedLiveGasKey: call('buildSwapLiveGasCacheKey', wallet, fromToken.blockchain, sameChainDex ? 'dex_swap' : 'transfer', fromToken, toToken, st.swap.quoteData || null),
    chain: chainKey,
    getNativeGasReserve: (ck) => (typeof contracts.getNativeGasReserve === 'function'
      ? contracts.getNativeGasReserve(ck)
      : Number((contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[ck]) || 0))
  });
  // 可用余额口径（原生币实时链上余额与缓存取小，Arc 18→6 换算）在 Domain（resolveSwapEntryAvailability）。
  const availability = execDomain.resolveSwapEntryAvailability({
    avail,
    isNative,
    liveGas: gasPlan.liveGas,
    token: fromToken,
    fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (raw, dec) => contracts.fromBaseUnits(raw, dec) : null,
    scaleLiveGasUnits: (units, dec) => call('scaleSwapLiveGasUnits', units, dec)
  });

  const basePorts = execDomain.buildSwapExecBasePorts({
    wallet, st, contracts, intents, fromToken, toToken, isThirdParty,
    fx: {
      t, shortenAddr: (a) => call('shortenAddr', a), toUserFriendlyError: (e, zh, en) => call('toUserFriendlyError', e, zh, en),
      setSwapError: (m) => call('setSwapError', m), showToast: (m) => call('showToast', m),
      updatePrimaryButtonState: () => call('updateSwapPrimaryButtonState'),
      clearSwapAmountAndQuote: () => call('clearSwapAmountAndQuote'),
      fetchLiveSwapQuoteAsync: (...a) => call('fetchLiveSwapQuoteAsync', ...a),
      computeSwapPriceImpact: (...a) => call('computeSwapPriceImpact', ...a),
      doesSwapRouteRequireSelfRecipient: (...a) => call('doesSwapRouteRequireSelfRecipient', ...a),
      reconcileSwapLiveGasBeforeSignAsync: dep('reconcileSwapLiveGasBeforeSignAsync'),
      buildSwapTxFlowPlan: (...a) => call('buildSwapTxFlowPlan', ...a),
      openTxPreviewModalAsync: (...a) => call('openTxPreviewModalAsync', ...a),
      showConfirmDialogAsync: (...a) => call('showConfirmDialogAsync', ...a),
      closeTxFlowModal: () => call('closeTxFlowModal'),
      verifySecurityAuthAsync: (...a) => call('verifySecurityAuthAsync', ...a),
      createTxStepperController: (...a) => call('createTxStepperController', ...a),
      validateSwapNearGasRequirement: (...a) => call('validateSwapNearGasRequirement', ...a),
      ensureEthersLoaded: () => call('ensureEthersLoaded'),
      getTargetChainGasReserveInfo: (...a) => call('getTargetChainGasReserveInfo', ...a),
      recordWalletActivity: (...a) => call('recordWalletActivity', ...a),
      renderSwapOrderCard: (...a) => call('renderSwapOrderCard', ...a),
      startSwapPolling: (o) => startSwapPolling(o),
      refreshAllBalancesAsync: (...a) => call('refreshAllBalancesAsync', ...a),
      resolveWalletEvmAddress: (w) => call('resolveWalletEvmAddress', w),
      broadcastOriginDepositTx: (a) => broadcastOriginDepositTx(a),
      setControlsDisabled: (d) => setSwapControlsDisabled(d)
    }
  });
  const input = {
    wallet: {
      id: wallet.id, name: wallet.name || '', nearNamedAccount: wallet.nearNamedAccount || '',
      nearAddress: wallet.nearAddress || '', solAddress: wallet.solAddress || '', evmAddress: call('resolveWalletEvmAddress', wallet) || ''
    },
    fromToken,
    toToken,
    amt: Number(st.swap.amountIn),
    amtStr: String(st.swap.amountIn),
    avail,
    effectiveAvail: availability.available,
    isNative,
    gasBuf: isNative ? gasPlan.gasBuffer : null,
    originGasOverride: isNative ? { gasBuffer: gasPlan.gasBuffer, meta: (gasPlan.liveGas && gasPlan.liveGas.meta) || {} } : null,
    deferExpiredLiveGasCheck: gasGate.deferExpiredLiveGasCheck,
    minNativeGas: gasGate.minNativeGas,
    nativeGasBal: Number((wallet.nativeBalances && wallet.nativeBalances[chainKey]) ?? 0),
    baseEthBal: Number((wallet.nativeBalances && wallet.nativeBalances.base) ?? 0),
    slippageBps: st.swap.slippageBps,
    gasReserveMode: st.swap.gasReserveMode || 'auto',
    recipientInput: st.swap.recipientAddress || '',
    defaultToRecipient: call('getWalletDefaultRecipientForChain', wallet, toToken.blockchain),
    defaultFromRecipient: call('getWalletDefaultRecipientForChain', wallet, fromToken.blockchain),
    isThirdParty,
    sameChainDex,
    originIsPrl: call('isPrlSwapToken', fromToken),
    destIsPrl: call('isPrlSwapToken', toToken),
    constants: Object.fromEntries(['DEFAULT_REFERRAL_ACCOUNT', 'PRL_NEAR_ASSET_ID', 'PRL_NEAR_CONTRACT', 'PRL_PEARL_ASSET_ID',
      'NEAR_USDC_ASSET_ID', 'NEAR_USDC_CONTRACT', 'QTC_NEAR_ASSET_ID', 'QTC_NEAR_CONTRACT',
      'ARC_USDC_CONTRACT', 'BASE_USDC_EVM', 'BASE_USDC_1CLICK_ID'].map((k) => [k, intents[k]]))
  };

  return execDomain.runSwapExecutionCore({
    input,
    ports: {
      ...basePorts,
      runPrlRoutes: (ctx) => call('runPrlSwapRoutesViaDomain', ctx, call('buildSwapPrlPorts', { wallet, contracts, basePorts })),
      runRelayRoutes: (ctx) => call('runRelaySwapRoutesViaDomain', ctx, call('buildSwapRelayPorts', { wallet, intents, contracts, basePorts }))
    }
  });
}

export const SWAP_EXEC_CORE_API = {
  bindSwapExecHost, resetSwapExecState, getSwapExecDomain, warnSwapDomainFallback, startSwapPolling,
  broadcastOriginDepositTx, setSwapControlsDisabled, executeActiveSwap
};

const BRIDGE_KEY = 'Near' + 'CASwapExecCore';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = SWAP_EXEC_CORE_API;
}
