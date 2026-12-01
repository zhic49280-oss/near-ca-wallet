  // 执行序列/订单状态/执行编排器 Domain（src/domain/swap/exec-{sequence,order,guard,runner-*}.mjs）：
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
    [
      './domain/swap/exec-sequence.mjs',
      './domain/swap/exec-order.mjs',
      './domain/swap/exec-guard.mjs',
      './domain/swap/exec-runner-shared.mjs',
      './domain/swap/exec-runner-smart.mjs',
      './domain/swap/exec-runner-core.mjs',
      './domain/swap/exec-runner-prl.mjs',
      './domain/swap/exec-runner-arc.mjs',
      './domain/swap/exec-runner-relay.mjs'
    ].forEach((rel) => {
      const mod = safeRequire(rel);
      if (mod) Object.assign(merged, mod);
    });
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

  async function broadcastOriginDepositTx({ wallet, fromToken, amt, avail, depositAddress, gasOverride = null }) {
    const contracts = getContracts();
    const bc = String(fromToken.blockchain || '').toLowerCase();
    const gasBuffer = gasOverride && gasOverride.gasBuffer !== undefined ? gasOverride.gasBuffer : null;
    const gasMeta = (gasOverride && gasOverride.meta) || {};
    const domain = getSwapPlanDomain();
    if (!(domain && typeof domain.planOriginDeposit === 'function')) warnSwapDomainFallback('planOriginDeposit');
    const plan = domain && typeof domain.planOriginDeposit === 'function'
      ? domain.planOriginDeposit({ fromToken, evmChainKeys: contracts && contracts.EVM_CHAINS ? Object.keys(contracts.EVM_CHAINS) : undefined })
      : { kind: bc === 'near'
            ? (fromToken.symbol === 'NEAR' ? 'near_native' : 'near_nep141')
            : bc === 'sol'
              ? ((!fromToken.contractAddress || fromToken.contractAddress === 'So11111111111111111111111111111111111111112' || fromToken.symbol === 'SOL') ? 'sol_native' : 'sol_spl')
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

  function buildSwapExecBasePorts({ st, wallet, intents, contracts, fromToken, toToken, isThirdParty }) {
    const nearId = wallet.nearNamedAccount || wallet.nearAddress;
    return {
      t,
      shortenAddr,
      now: () => Date.now(),
      toUserFriendlyError,
      toBaseUnits: (amtStr, dec) => intents.toBaseUnits(amtStr, dec),
      fromBaseUnits: (raw, dec) => intents.fromBaseUnits(raw, dec),
      getNativeGasReserve: (chain, fallback = 0.002) => (typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(chain) : fallback),
      getEvmChainId: (chain, fallback = 8453) => (contracts.EVM_CHAINS && contracts.EVM_CHAINS[chain] ? contracts.EVM_CHAINS[chain].chainId : fallback),
      getQuoteData: () => st.swap.quoteData || null,
      clearQuoteData: () => { st.swap.quoteData = null; },
      getLastError: () => st.swap._lastError || '',
      setSwapError,
      showToast,
      setExecuting: (flag) => { st.swap._executing = Boolean(flag); },
      setControlsDisabled: setSwapControlsDisabled,
      updatePrimaryButtonState: updateSwapPrimaryButtonState,
      clearSwapAmountAndQuote: () => { if (typeof clearSwapAmountAndQuote === 'function') clearSwapAmountAndQuote(); },
      fetchLiveQuote: async () => { if (typeof fetchLiveSwapQuoteAsync === 'function') await fetchLiveSwapQuoteAsync(); },
      computePriceImpact: () => computeSwapPriceImpact(st.swap._usdInVal, st.swap._usdOutVal),
      doesRouteRequireSelfRecipient: (q) => doesSwapRouteRequireSelfRecipient(fromToken, toToken, q),
      reconcileLiveGas: typeof reconcileSwapLiveGasBeforeSignAsync === 'function'
        ? (args) => reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, ...args })
        : null,
      buildTxFlowPlan: (args) => buildSwapTxFlowPlan({
        wallet, fromToken, toToken, usdInVal: st.swap._usdInVal, usdOutVal: st.swap._usdOutVal,
        slippageBps: st.swap.slippageBps, ...args
      }),
      openTxPreviewModalAsync,
      showConfirmDialogAsync,
      closeTxFlowModal,
      verifySecurityAuthAsync: (prompt) => verifySecurityAuthAsync(wallet, prompt),
      createTxStepperController,
      validateSufficientChainBalance: (args) => contracts.validateSufficientChainBalance({ wallet, ...args }),
      validateNearGasRequirement: (args) => validateSwapNearGasRequirement({ wallet, fromToken, toToken, ...args }),
      ensureWalletSigningKeysAsync: () => contracts.ensureWalletSigningKeysAsync(wallet),
      ensureEthersLoaded,
      getTargetChainGasReserveInfo: (gasMode, quote) => getTargetChainGasReserveInfo(wallet, fromToken, toToken, gasMode, quote),
      recordActivity: (rec) => recordWalletActivity(wallet, rec),
      setActiveOrder: (order) => { st.swap.activeOrder = order; },
      saveActiveOrder: (order, ownerId) => {
        if (typeof st.saveActiveSwapOrder === 'function') {
          if (ownerId !== undefined) st.saveActiveSwapOrder(order, ownerId);
          else st.saveActiveSwapOrder(order);
        }
      },
      isActiveOrderResumable: () => Boolean(st.swap.activeOrder && st.swap.activeOrder.followUpFailed),
      isCurrentActiveWallet: (walletId) => st.getActiveWallet()?.id === walletId,
      renderOrderCard: renderSwapOrderCard,
      startPolling: startSwapPolling,
      refreshBalances: (force) => refreshAllBalancesAsync(force),
      syncWalletNativeBalance: (chain, val) => {
        wallet.nativeBalances = wallet.nativeBalances || {};
        wallet.nativeBalances[chain] = val;
        if (typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(wallet);
      },
      readNearNep141Balance: async (tokenContract, decimals) => {
        const map = await intents.fetchNearNep141Balances(nearId, { [tokenContract]: decimals }).catch(() => null);
        const live = map && map[tokenContract];
        if (live && live.formatted !== undefined) return Number(live.formatted);
        const cached = wallet.nearNep141Balances && wallet.nearNep141Balances[tokenContract];
        return cached && cached.formatted !== undefined ? Number(cached.formatted) : null;
      },
      fetchNearNep141Balances: (accountId, map) => intents.fetchNearNep141Balances(accountId, map),
      fetchSolanaBalances: (addr, mints) => contracts.fetchSolanaNativeAndSplBalances(addr, mints),
      fetchEvmBalances: (chain, addr, token, dec) => contracts.fetchEvmNativeAndErc20Balance(chain, addr, token, dec),
      quoteNearRefFinanceSwap: (args) => contracts.quoteNearRefFinanceSwap(args),
      executeNearRefFinanceSwap: (args) => contracts.executeNearRefFinanceSwap({ wallet, ...args }),
      quoteSolanaJupiterSwap: (args) => contracts.quoteSolanaJupiterSwap(args),
      executeSolanaJupiterSwap: (args) => contracts.executeSolanaJupiterSwap({ wallet, ...args }),
      quoteEvmDexSwap: (args) => contracts.quoteEvmDexSwap(args),
      executeEvmDexSwap: (args) => contracts.executeEvmDexSwap({ wallet, ...args }),
      executeNearNep141Transfer: (args) => contracts.executeNearNep141Transfer({ wallet, ...args }),
      broadcastOriginDepositTx: (args) => broadcastOriginDepositTx({ wallet, ...args }),
      quoteIntentSwapOrWithdraw: (args) => intents.quoteIntentSwapOrWithdraw(args),
      submitExternalDepositTxHash: (args) => intents.submitExternalDepositTxHash(args),
      quoteCrossChainWithDexRelay: typeof intents.quoteCrossChainWithDexRelay === 'function'
        ? (args) => intents.quoteCrossChainWithDexRelay({
            ...args,
            nearAccountId: nearId,
            nearImplicitAddress: wallet.nearAddress,
            nearPrivateSeedHex: wallet.nearPrivateSeedHex,
            nearPublicKey: wallet.nearPublicKey,
            availNearBalance: Number(wallet.nativeBalances?.near ?? wallet.nearBalance ?? 0),
            solAddress: wallet.solAddress,
            evmAddress: resolveWalletEvmAddress(wallet),
            requireThirdPartyRecipient: isThirdParty
          })
        : null,
      hasConfidentialDeposit: typeof intents.requestNearcomConfidentialDeposit === 'function',
      requestNearcomConfidentialDeposit: (args) => intents.requestNearcomConfidentialDeposit({ wallet, ...args }),
      hasWaitForSolanaTxConfirmation: typeof contracts.waitForSolanaTxConfirmation === 'function',
      waitForSolanaTxConfirmation: (hash, ms) => contracts.waitForSolanaTxConfirmation(hash, ms),
      hasWaitForEvmTxConfirmation: typeof contracts.waitForEvmTxConfirmation === 'function',
      waitForEvmTxConfirmation: (chain, hash, ms) => contracts.waitForEvmTxConfirmation(chain, hash, ms),
      hasEnsureNearNep141StorageRegistered: typeof contracts.ensureNearNep141StorageRegistered === 'function',
      ensureNearNep141StorageRegistered: (args) => contracts.ensureNearNep141StorageRegistered({ resolvedWallet: wallet, ...args })
    };
  }

  async function executeActiveSwap() {
    const st = getState();
    if (st.swap._executing) return;
    const intents = getIntents();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    const domain = getSwapPlanDomain();
    const existingOrder = st.swap.activeOrder;
    const hasPendingMultiStage = domain && typeof domain.shouldBlockNewSwap === 'function'
      ? domain.shouldBlockNewSwap({ activeOrder: existingOrder, walletId: wallet.id })
      : Boolean(existingOrder && existingOrder.walletId === wallet.id &&
        hasPendingSwapFollowUp(existingOrder) && !existingOrder.followUpExecuted && (
        existingOrder.followUpFailed ||
        !['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED'].includes(String(existingOrder.status || '').toUpperCase())
      ));
    if (hasPendingMultiStage) {
      showToast(t('当前有一笔多段闪兑正在执行，请等待完成后再发起新兑换', 'A multi-step swap is in progress. Please wait for it to finish.'));
      return;
    }

    const rawAmt = Number(st.swap.amountIn);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
      showToast(t('请输入兑换数量', 'Enter swap amount'));
      return;
    }
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    if (!fromToken || !toToken || fromToken.assetId === toToken.assetId) return;

    if (!isSwapOriginSupported(fromToken)) {
      const unsupMsg = t(`暂不支持从 ${String(fromToken.blockchain || '').toUpperCase()} 发起闪兑`, `Swaps from ${String(fromToken.blockchain || '').toUpperCase()} are not supported yet`);
      resetSwapQuoteDisplay();
      setSwapError(unsupMsg);
      showToast(unsupMsg);
      return;
    }

    const avail = getSwapTokenAvailableBalance(fromToken);
    const isNative = isSwapTokenNative(fromToken);
    const gasPlan = resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
    let effectiveAvail = avail !== null ? avail : 0;
    if (isNative && gasPlan.liveGas && gasPlan.liveGas.liveBalanceBaseUnits && contracts && typeof contracts.fromBaseUnits === 'function') {
      const liveScaled = scaleSwapLiveGasUnits(fromToken, gasPlan.liveGas.liveBalanceBaseUnits, null);
      const liveNum = Number(contracts.fromBaseUnits(liveScaled.balanceUnits, fromToken.decimals || 18));
      if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= effectiveAvail + 1e-12) {
        effectiveAvail = liveNum;
      }
    }
    const amtStr = String(st.swap.amountIn);
    const sameChainDex = isSameChainContractSwap(fromToken, toToken);
    const isThirdParty = isCustomThirdPartySwapRecipient(wallet, toToken);
    const deferExpiredLiveGasCheck = Boolean(
      isNative && (
        (typeof isSwapMaxSweepActive === 'function' && isSwapMaxSweepActive(st, fromToken, amtStr)) ||
        (st.swap && st.swap._liveGas && st.swap._liveGas.data &&
          typeof buildSwapLiveGasCacheKey === 'function' &&
          st.swap._liveGas.key === buildSwapLiveGasCacheKey(wallet, fromToken.blockchain, sameChainDex ? 'dex_swap' : 'transfer', fromToken, toToken, st.swap.quoteData || null))
      )
    );
    const chainKey = String(fromToken.blockchain || '').toLowerCase();
    const minNativeGas = !isNative && contracts
      ? (typeof contracts.getNativeGasReserve === 'function'
          ? contracts.getNativeGasReserve(chainKey)
          : Number((contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[chainKey]) || 0))
      : 0;

    const execDomain = getSwapExecDomain();
    if (!execDomain || typeof execDomain.runSwapExecutionCore !== 'function') {
      throw new Error(t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
    }
    const basePorts = buildSwapExecBasePorts({ st, wallet, intents, contracts, fromToken, toToken, isThirdParty });
    const prlPorts = buildSwapPrlPorts({ wallet, contracts, basePorts });
    const relayPorts = buildSwapRelayPorts({ wallet, intents, contracts, basePorts });

    const input = {
      wallet: {
        id: wallet.id,
        name: wallet.name || '',
        nearNamedAccount: wallet.nearNamedAccount || '',
        nearAddress: wallet.nearAddress || '',
        solAddress: wallet.solAddress || '',
        evmAddress: resolveWalletEvmAddress(wallet) || ''
      },
      fromToken,
      toToken,
      amt: rawAmt,
      amtStr,
      avail,
      effectiveAvail,
      isNative,
      gasBuf: isNative ? gasPlan.gasBuffer : null,
      originGasOverride: isNative ? { gasBuffer: gasPlan.gasBuffer, meta: (gasPlan.liveGas && gasPlan.liveGas.meta) || {} } : null,
      deferExpiredLiveGasCheck,
      minNativeGas,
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
      constants: {
        DEFAULT_REFERRAL_ACCOUNT: intents.DEFAULT_REFERRAL_ACCOUNT,
        PRL_NEAR_ASSET_ID: intents.PRL_NEAR_ASSET_ID,
        PRL_NEAR_CONTRACT: intents.PRL_NEAR_CONTRACT,
        PRL_PEARL_ASSET_ID: intents.PRL_PEARL_ASSET_ID,
        NEAR_USDC_ASSET_ID: intents.NEAR_USDC_ASSET_ID,
        NEAR_USDC_CONTRACT: intents.NEAR_USDC_CONTRACT,
        QTC_NEAR_ASSET_ID: intents.QTC_NEAR_ASSET_ID,
        QTC_NEAR_CONTRACT: intents.QTC_NEAR_CONTRACT,
        ARC_USDC_CONTRACT: intents.ARC_USDC_CONTRACT,
        BASE_USDC_EVM: intents.BASE_USDC_EVM,
        BASE_USDC_1CLICK_ID: intents.BASE_USDC_1CLICK_ID
      }
    };

    return execDomain.runSwapExecutionCore({
      input,
      ports: {
        ...basePorts,
        runPrlRoutes: (ctx) => runPrlSwapRoutesViaDomain(ctx, prlPorts),
        runRelayRoutes: (ctx) => runRelaySwapRoutesViaDomain(ctx, relayPorts)
      }
    });
  }
