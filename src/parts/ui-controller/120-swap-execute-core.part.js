  // 执行序列/订单状态/执行编排器/入口守卫/端口装配 Domain（src/domain/swap/exec-*.mjs）：
  // 浏览器从 NearCAExecution.swapExec / NearCAFramework 读取，Node 单测通过 safeRequire 加载。
  let _swapExecDomainCache;
  function getSwapExecDomain() {
    if (_swapExecDomainCache !== undefined) return _swapExecDomainCache;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const exec = (host && host.NearCAExecution && host.NearCAExecution.swapExec) || (host && host.NearCAFramework) || null;
    if (exec && typeof exec.createSwapExecJournal === 'function' && typeof exec.runSwapExecutionCore === 'function') {
      return (_swapExecDomainCache = exec);
    }
    const merged = { ...(exec || {}) };
    ['./domain/swap/exec-sequence.mjs', './domain/swap/exec-order.mjs', './domain/swap/exec-guard.mjs',
      './domain/swap/exec-ports.mjs', './domain/swap/exec-runner-shared.mjs', './domain/swap/exec-runner-smart.mjs',
      './domain/swap/exec-runner-core.mjs', './domain/swap/exec-runner-prl.mjs', './domain/swap/exec-runner-arc.mjs',
      './domain/swap/exec-runner-relay.mjs'
    ].forEach((rel) => { const mod = safeRequire(rel); if (mod) Object.assign(merged, mod); });
    const ready = typeof merged.createSwapExecJournal === 'function' && typeof merged.runSwapExecutionCore === 'function';
    return (_swapExecDomainCache = ready ? merged : null);
  }

  function startSwapPolling(order) {
    const domain = getSwapExecDomain();
    if (domain && typeof domain.decideSwapOrderPolling === 'function') {
      if (domain.decideSwapOrderPolling(order).poll) startOrderStatusPolling();
      return;
    }
    warnSwapDomainFallback('decideSwapOrderPolling');
    if (order && order.depositAddress) startOrderStatusPolling();
  }

  // 源链充值发送：只做链上调用（Chains），路径选择与端口可用性判定在 Domain（origin-deposit.mjs）。
  async function broadcastOriginDepositTx({ wallet, fromToken, amt, avail, depositAddress, gasOverride = null }) {
    const contracts = getContracts();
    const bc = String(fromToken.blockchain || '').toLowerCase();
    const gasBuffer = gasOverride && gasOverride.gasBuffer !== undefined ? gasOverride.gasBuffer : null;
    const gasMeta = (gasOverride && gasOverride.meta) || {};
    const domain = getSwapPlanDomain();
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
      applyOptimisticChainSpend(wallet, plan.kind, amt, Number(res && (res.feePrl || res.feeBtc)) || 0, res && res.txHash);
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
    if (plan.kind === 'evm') await ensureEthersLoaded();
    return runner();
  }

  function setSwapControlsDisabled(disabled) {
    const flag = Boolean(disabled);
    ['swap-amount-in', 'swap-from-token-btn', 'swap-to-token-btn', 'swap-flip-btn', 'swap-recipient-input'].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = flag;
    });
  }

  async function executeActiveSwap() {
    const st = getState();
    if (st.swap._executing) return;
    const intents = getIntents();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    const execDomain = getSwapExecDomain();
    if (!execDomain || typeof execDomain.runSwapExecutionCore !== 'function' || typeof execDomain.planSwapExecutionEntry !== 'function') {
      throw new Error(t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
    }
    const amountNum = Number(st.swap.amountIn);
    // 金额非法时不再碰目录：与旧顺序一致（先判金额，再解析币对）。
    const fromToken = Number.isFinite(amountNum) && amountNum > 0 ? resolveSwapToken(st.swap.fromAssetId, 0) : null;
    const toToken = fromToken ? resolveSwapToken(st.swap.toAssetId, 1) : null;
    // 入口准入（多段在途 → 金额为空 → 币对无效 → 源链不支持）唯一实现在 Domain，命中即本地中止、零网络。
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    const blockNewSwap = fw && typeof fw.shouldBlockNewSwap === 'function' ? fw.shouldBlockNewSwap : execDomain.shouldBlockNewSwap;
    const entry = execDomain.planSwapExecutionEntry({
      activeOrder: st.swap.activeOrder,
      walletId: wallet.id,
      amountIn: amountNum,
      fromToken,
      toToken,
      isOriginSupported: fromToken ? isSwapOriginSupported(fromToken) : false,
      blockNewSwap: typeof blockNewSwap === 'function' ? blockNewSwap : null
    });
    if (entry.blocked) {
      const msg = execDomain.describeSwapEntryError(entry, t);
      if (entry.code === 'SWAP_ENTRY_ORIGIN_UNSUPPORTED') resetSwapQuoteDisplay();
      if (msg) {
        setSwapError(msg);
        showToast(msg);
      }
      return;
    }

    const avail = getSwapTokenAvailableBalance(fromToken);
    const isNative = isSwapTokenNative(fromToken);
    const gasPlan = resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
    const chainKey = String(fromToken.blockchain || '').toLowerCase();
    const sameChainDex = isSameChainContractSwap(fromToken, toToken);
    const isThirdParty = isCustomThirdPartySwapRecipient(wallet, toToken);
    // 「何时推迟过期 Gas 检查 / 主链 Gas 预留多少」在 Domain（planSwapEntryGas）。
    const gasGate = execDomain.planSwapEntryGas({
      isNative,
      isMaxSweep: isSwapMaxSweepActive(st, fromToken, String(st.swap.amountIn)),
      liveGas: st.swap._liveGas || null,
      expectedLiveGasKey: buildSwapLiveGasCacheKey(wallet, fromToken.blockchain, sameChainDex ? 'dex_swap' : 'transfer', fromToken, toToken, st.swap.quoteData || null),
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
      scaleLiveGasUnits: scaleSwapLiveGasUnits
    });

    const basePorts = execDomain.buildSwapExecBasePorts({
      wallet, st, contracts, intents, fromToken, toToken, isThirdParty,
      fx: {
        t, shortenAddr, toUserFriendlyError, setSwapError, showToast, updatePrimaryButtonState: updateSwapPrimaryButtonState,
        clearSwapAmountAndQuote, fetchLiveSwapQuoteAsync, computeSwapPriceImpact, doesSwapRouteRequireSelfRecipient,
        reconcileSwapLiveGasBeforeSignAsync: typeof reconcileSwapLiveGasBeforeSignAsync === 'function' ? reconcileSwapLiveGasBeforeSignAsync : null,
        buildSwapTxFlowPlan, openTxPreviewModalAsync, showConfirmDialogAsync, closeTxFlowModal, verifySecurityAuthAsync,
        createTxStepperController, validateSwapNearGasRequirement, ensureEthersLoaded, getTargetChainGasReserveInfo,
        recordWalletActivity, renderSwapOrderCard, startSwapPolling, refreshAllBalancesAsync,
        resolveWalletEvmAddress, broadcastOriginDepositTx, setControlsDisabled: setSwapControlsDisabled
      }
    });
    const input = {
      wallet: {
        id: wallet.id, name: wallet.name || '', nearNamedAccount: wallet.nearNamedAccount || '',
        nearAddress: wallet.nearAddress || '', solAddress: wallet.solAddress || '', evmAddress: resolveWalletEvmAddress(wallet) || ''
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
      defaultToRecipient: getWalletDefaultRecipientForChain(wallet, toToken.blockchain),
      defaultFromRecipient: getWalletDefaultRecipientForChain(wallet, fromToken.blockchain),
      isThirdParty,
      sameChainDex,
      originIsPrl: isPrlSwapToken(fromToken),
      destIsPrl: isPrlSwapToken(toToken),
      constants: Object.fromEntries(['DEFAULT_REFERRAL_ACCOUNT', 'PRL_NEAR_ASSET_ID', 'PRL_NEAR_CONTRACT', 'PRL_PEARL_ASSET_ID',
        'NEAR_USDC_ASSET_ID', 'NEAR_USDC_CONTRACT', 'QTC_NEAR_ASSET_ID', 'QTC_NEAR_CONTRACT',
        'ARC_USDC_CONTRACT', 'BASE_USDC_EVM', 'BASE_USDC_1CLICK_ID'].map((k) => [k, intents[k]]))
    };

    return execDomain.runSwapExecutionCore({
      input,
      ports: {
        ...basePorts,
        runPrlRoutes: (ctx) => runPrlSwapRoutesViaDomain(ctx, buildSwapPrlPorts({ wallet, contracts, basePorts })),
        runRelayRoutes: (ctx) => runRelaySwapRoutesViaDomain(ctx, buildSwapRelayPorts({ wallet, intents, contracts, basePorts }))
      }
    });
  }
