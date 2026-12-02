// Domain 层 · 兑换执行编排（迁移自 legacy/modules/swap-exec-core.mjs）。
//
// 执行序列/订单状态/执行编排器/入口守卫/端口装配唯一实现在 ./exec-*.mjs；本模块只做入口编排与链端口装配，
// 纯编排模块通过 `SWAP_EXEC_DOMAIN`（exec-bridge.mjs 同一份对象）静态取用，不再经 `NearCAExecution.swapExec`
// 全局桥或 运行期 require 拼第二份实现。
//
// 依赖方向：Domain 不 import UI。DOM/State/钱包端口由 UI 侧 `createSwapExecCore(deps)` 注入；
// 链上调用只经注入的 contracts（Chains 适配器），Domain 不持有私钥、不直接发 RPC。
//
// 与 121/122 共享同一作用域：`getSwapExecDomain` 由旧分片以 `function` 声明转发（先于执行器适配器求值也要可见）。

import { SWAP_EXEC_DOMAIN } from './exec-bridge.mjs';
import {
  describeUnsupportedOriginDeposit,
  planOriginDeposit,
  planOriginDepositDispatch
} from './origin-deposit.mjs';

/**
 * 创建兑换执行核心。
 * @param {object} deps UI/端口：$ / getState / getContracts / getIntents / t / showToast / shortenAddr /
 *   toUserFriendlyError / getFramework / warnSwapDomainFallback / startOrderStatusPolling /
 *   applyOptimisticChainSpend / ensureEthersLoaded / resolveSwapToken / isSwapOriginSupported /
 *   resetSwapQuoteDisplay / setSwapError / getSwapTokenAvailableBalance / isSwapTokenNative /
 *   resolveEffectiveSwapGasPlan / isSameChainContractSwap / isCustomThirdPartySwapRecipient /
 *   isSwapMaxSweepActive / buildSwapLiveGasCacheKey / scaleSwapLiveGasUnits / updateSwapPrimaryButtonState /
 *   clearSwapAmountAndQuote / fetchLiveSwapQuoteAsync / computeSwapPriceImpact / doesSwapRouteRequireSelfRecipient /
 *   reconcileSwapLiveGasBeforeSignAsync / buildSwapTxFlowPlan / openTxPreviewModalAsync / showConfirmDialogAsync /
 *   closeTxFlowModal / verifySecurityAuthAsync / createTxStepperController / validateSwapNearGasRequirement /
 *   getTargetChainGasReserveInfo / recordWalletActivity / renderSwapOrderCard / refreshAllBalancesAsync /
 *   resolveWalletEvmAddress / getWalletDefaultRecipientForChain / isPrlSwapToken / buildSwapPrlPorts /
 *   runPrlSwapRoutesViaDomain / buildSwapRelayPorts / runRelaySwapRoutesViaDomain
 */
export function createSwapExecCore(deps) {
  const _deps = deps && typeof deps === 'object' ? deps : null;

  function host() {
    if (!_deps) throw new Error('SWAP_EXEC_HOST_MISSING');
    return _deps;
  }

  const dep = (name) => {
    const fn = host()[name];
    return typeof fn === 'function' ? fn : null;
  };
  const call = (name, ...args) => {
    const fn = dep(name);
    return fn ? fn(...args) : undefined;
  };

  /** 纯编排模块（静态同一份，永远可用）。 */
  function getSwapExecDomain() {
    return SWAP_EXEC_DOMAIN;
  }

  function warnSwapDomainFallback(feature) {
    const fn = dep('warnSwapDomainFallback');
    if (fn) return fn(feature);
    return undefined;
  }

  function startSwapPolling(order) {
    const domain = getSwapExecDomain();
    if (domain && typeof domain.decideSwapOrderPolling === 'function') {
      if (domain.decideSwapOrderPolling(order).poll) call('startOrderStatusPolling');
      return;
    }
    warnSwapDomainFallback('decideSwapOrderPolling');
    if (order && order.depositAddress) call('startOrderStatusPolling');
  }

  // 源链充值发送：只做链上调用（Chains），路径选择与端口可用性判定在 Domain（origin-deposit.mjs）。
  async function broadcastOriginDepositTx({ wallet, fromToken, amt, avail, depositAddress, gasOverride = null }) {
    const contracts = host().getContracts();
    const t = (zh, en) => call('t', zh, en);
    const bc = String(fromToken.blockchain || '').toLowerCase();
    const gasBuffer = gasOverride && gasOverride.gasBuffer !== undefined ? gasOverride.gasBuffer : null;
    const gasMeta = (gasOverride && gasOverride.meta) || {};
    const plan = planOriginDeposit({ fromToken, evmChainKeys: contracts && contracts.EVM_CHAINS ? Object.keys(contracts.EVM_CHAINS) : undefined });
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
    const dispatch = planOriginDepositDispatch(ports);
    if (!runner || !dispatch.available) {
      throw new Error(describeUnsupportedOriginDeposit({ chain: bc }, t));
    }
    if (plan.kind === 'evm') await call('ensureEthersLoaded');
    return runner();
  }

  function setSwapControlsDisabled(disabled) {
    const flag = Boolean(disabled);
    ['swap-amount-in', 'swap-from-token-btn', 'swap-to-token-btn', 'swap-flip-btn', 'swap-recipient-input'].forEach((id) => {
      const el = host().$(id);
      if (el) el.disabled = flag;
    });
  }

  async function executeActiveSwap() {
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

  return {
    getSwapExecDomain,
    warnSwapDomainFallback,
    startSwapPolling,
    broadcastOriginDepositTx,
    setSwapControlsDisabled,
    executeActiveSwap
  };
}
