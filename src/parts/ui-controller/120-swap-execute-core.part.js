  // 执行序列/订单状态/阶段守卫 Domain（src/domain/swap/exec-{sequence,order,guard}.mjs）：浏览器随 NearCAFramework 平铺，
  // Node 单测 safeRequire；缺失时留痕，并按「已完成的段不重放、终态不再自动轮询」处理。
  let _swapExecDomainCache;
  function getSwapExecDomain() {
    if (_swapExecDomainCache !== undefined) return _swapExecDomainCache;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const exec = (host && host.NearCAExecution && host.NearCAExecution.swapExec) || (host && host.NearCAFramework) || null;
    if (exec && typeof exec.createSwapExecJournal === 'function') return (_swapExecDomainCache = exec);
    const merged = {};
    ['./domain/swap/exec-sequence.mjs', './domain/swap/exec-order.mjs', './domain/swap/exec-guard.mjs'].forEach((rel) => {
      const mod = safeRequire(rel);
      if (mod) Object.assign(merged, mod);
    });
    return (_swapExecDomainCache = typeof merged.createSwapExecJournal === 'function' ? merged : null);
  }

  // 每笔兑换一份执行日志：顺序/重放/中止判定来自 Domain，stepper 只负责展示。
  function createSwapExecJournalSafe(steps) {
    const domain = getSwapExecDomain();
    if (!domain || typeof domain.createSwapExecJournal !== 'function') return null;
    return domain.createSwapExecJournal({ stages: Array.isArray(steps) ? steps : [], minStages: 3 });
  }

  // 轮询停止条件在 Domain（decideSwapOrderPolling）：终态、无充值地址或后续交付失败 → 不再自动轮询。
  function startSwapPolling(order) {
    const domain = getSwapExecDomain();
    if (domain && typeof domain.decideSwapOrderPolling === 'function') {
      if (domain.decideSwapOrderPolling(order).poll) startOrderStatusPolling();
      return;
    }
    warnSwapDomainFallback('decideSwapOrderPolling');
    if (order && order.depositAddress) startOrderStatusPolling();
  }

  // 后续阶段失败订单（Domain buildSwapFollowUpFailure）+ 落盘/重绘，保持旧载荷形状。
  function recordSwapFollowUpFailure({ st, wallet, fromToken, toToken, originTxHash, fallbackDepositAddress, errorText, followUp }) {
    const domain = getSwapPlanDomain();
    st.swap.activeOrder = domain && typeof domain.buildSwapFollowUpFailure === 'function'
      ? domain.buildSwapFollowUpFailure({
          walletId: wallet.id, fromSymbol: fromToken.symbol, toSymbol: toToken.symbol,
          originTxHash, fallbackDepositAddress, followUpError: errorText, followUp
        })
      : {
          walletId: wallet.id, depositAddress: originTxHash || fallbackDepositAddress, status: 'SUCCESS',
          fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, originTxHash: originTxHash || '',
          autoBroadcasted: true, createdAt: Date.now(), followUpFailed: true, followUpError: errorText,
          ...(followUp || {})
        };
    if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
    renderSwapOrderCard();
    return st.swap.activeOrder;
  }

  // 活动记录载荷在 Domain（buildSwapActivityRecord）：字段归一与标题口径只保留一份。
  function swapActivityOf({ fromSymbol, toSymbol, chain, amount, txHash, stageLabel = '' }) {
    const domain = getSwapPlanDomain();
    if (domain && typeof domain.buildSwapActivityRecord === 'function') {
      return domain.buildSwapActivityRecord({ fromSymbol, toSymbol, chain, amount, txHash, stageLabel });
    }
    return { type: 'swap', symbol: fromSymbol, toSymbol, chain, amount, txHash, title: `${fromSymbol} ➔ ${toSymbol}${stageLabel ? ` (${stageLabel})` : ''}` };
  }

  // 同链兑换成功后的统一收口（stepper / 活跃记录 / toast / 刷新）。
  function finishSwapSuccess({ advanceStep, stepper, wallet, fromToken, toToken, amt, txHash, chain, stepIdx = 0 }) {
    advanceStep(stepIdx, 'done', { txHash, chain: chain || fromToken.blockchain });
    stepper.finish(true, { text: t('兑换成功', 'Swap completed'), doneTitle: t('兑换成功', 'Swap Completed') });
    recordWalletActivity(wallet, swapActivityOf({ fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, chain: fromToken.blockchain, amount: amt, txHash }));
    showToast(`✅ ${t('兑换成功', 'Swap completed')}: ${shortenAddr(txHash)}`);
    refreshAllBalancesAsync(false);
  }

  // 阶段增量与金额守恒在 Domain（planStageSweep）；桥接缺失时退回 computeStageDelta，仍缺失则 fail-closed 停下。
  function stageDeltaOf(preRaw, postRaw, expectedRaw) {
    const domain = getSwapPlanDomain();
    if (domain && typeof domain.planStageSweep === 'function') return domain.planStageSweep({ preRaw, postRaw, expectedRaw });
    if (domain && typeof domain.computeStageDelta === 'function') return domain.computeStageDelta({ preRaw, postRaw, expectedRaw });
    warnSwapDomainFallback('planStageSweep');
    return { ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', sendRaw: '0' };
  }

  // 文案 key 在 Domain（describeStageBalanceError）；桥接缺失时只保留一句可读兜底，不再复制第二套措辞。
  function describeStageBalanceFailure(subject, txHash) {
    const domain = getSwapPlanDomain();
    if (domain && typeof domain.describeStageBalanceError === 'function') return domain.describeStageBalanceError({ subject, txHash }, t);
    warnSwapDomainFallback('describeStageBalanceError');
    return t(`第一阶段兑换后余额未增加，已暂停第二阶段以保护既有余额 (Tx: ${txHash})`, `Balance did not increase after Stage 1 swap; Stage 2 paused to protect existing balance (Tx: ${txHash})`);
  }

  // 交易结果终态判定与桥订单准入在 Domain（exec-guard）：没有 txHash / 充值地址一律抛稳定错误码，绝不静默放行。
  function requireSwapTxHashOf(res, stageKey) {
    const domain = getSwapExecDomain();
    if (domain && typeof domain.requireSwapTxHash === 'function') return domain.requireSwapTxHash(res, { t, stageKey });
    if (!res || !res.txHash) throw new Error(t('转出失败，请检查余额与网络后重试', 'Transfer failed. Please check balance and network.'));
    return res.txHash;
  }
  function requireBridgeDepositOf(res, stageKey, zhMessage, enMessage) {
    const domain = getSwapExecDomain();
    if (domain && typeof domain.requireBridgeDeposit === 'function') return domain.requireBridgeDeposit(res, { t, stageKey, zhMessage, enMessage });
    if (res && res.depositAddress) return { depositAddress: res.depositAddress, memo: res.memo || null };
    throw new Error((res && res.error) || t(zhMessage || '创建第一阶段跨链订单失败', enMessage || 'Failed to create Stage 1 cross-chain order'));
  }

  async function broadcastOriginDepositTx({ wallet, fromToken, amt, avail, depositAddress, gasOverride = null }) {
    const contracts = getContracts();
    const bc = String(fromToken.blockchain || '').toLowerCase();
    const gasBuffer = gasOverride && gasOverride.gasBuffer !== undefined ? gasOverride.gasBuffer : null;
    const gasMeta = (gasOverride && gasOverride.meta) || {};
    // 路径判定在 Domain（planOriginDeposit）；真实构建/签名/发送由 Chains 端口执行。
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
    // 转出端口可用性在 Domain（planOriginDepositDispatch）：缺 runner / EVM 链未接通都在发网络前拦下。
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
    let gasPlan = resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
    let gasBuf = isNative ? gasPlan.gasBuffer : null;
    let originGasOverride = isNative
      ? { gasBuffer: gasPlan.gasBuffer, meta: (gasPlan.liveGas && gasPlan.liveGas.meta) || {} }
      : null;
    let effectiveAvail = avail !== null ? avail : 0;
    if (isNative && gasPlan.liveGas && gasPlan.liveGas.liveBalanceBaseUnits && contracts && typeof contracts.fromBaseUnits === 'function') {
      const liveScaled = scaleSwapLiveGasUnits(fromToken, gasPlan.liveGas.liveBalanceBaseUnits, null);
      const liveNum = Number(contracts.fromBaseUnits(liveScaled.balanceUnits, fromToken.decimals || 18));
      if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= effectiveAvail + 1e-12) {
        effectiveAvail = liveNum;
      }
    }
    let amt = rawAmt;
    let amtStr = String(st.swap.amountIn);

    // Strict Local Balance Pre-Validation BEFORE firing RPC / quotes
    const deferExpiredLiveGasCheck = Boolean(
      isNative && (
        (typeof isSwapMaxSweepActive === 'function' && isSwapMaxSweepActive(st, fromToken, amtStr)) ||
        (st.swap && st.swap._liveGas && st.swap._liveGas.data &&
          typeof buildSwapLiveGasCacheKey === 'function' &&
          st.swap._liveGas.key === buildSwapLiveGasCacheKey(wallet, fromToken.blockchain, isSameChainContractSwap(fromToken, toToken) ? 'dex_swap' : 'transfer', fromToken, toToken, st.swap.quoteData || null))
      )
    );
    // 前置校验判定在 Domain（planSwapPreflight）：余额、主链 Gas 预留、Base 中继 Gas。
    const chainKey = String(fromToken.blockchain || '').toLowerCase();
    const nativeGasBal = Number((wallet.nativeBalances && wallet.nativeBalances[chainKey]) ?? 0);
    const minNativeGas = !isNative && contracts
      ? (typeof contracts.getNativeGasReserve === 'function'
          ? contracts.getNativeGasReserve(chainKey)
          : Number((contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[chainKey]) || 0))
      : 0;
    let preflight;
    if (domain && typeof domain.planSwapPreflight === 'function') {
      preflight = domain.planSwapPreflight({
        amountIn: amt, effectiveAvail, isNative, deferExpiredLiveGasCheck, gasBuffer: gasBuf,
        minNativeGas, nativeGasBal, chain: chainKey, quoteData: st.swap.quoteData || null,
        baseEthBal: Number((wallet.nativeBalances && wallet.nativeBalances.base) ?? 0)
      });
    } else {
      warnSwapDomainFallback('planSwapPreflight');
      const compType = st.swap.quoteData && st.swap.quoteData.compositeType;
      const needsRelay = compType === 'CROSS_CHAIN_TO_ARC_MAINNET' || (compType === 'ARC_MAINNET_TO_CROSS_CHAIN' && Boolean(st.swap.quoteData && st.swap.quoteData.stage3Quote));
      const baseEthBal = Number((wallet.nativeBalances && wallet.nativeBalances.base) ?? 0);
      preflight = {
        balanceCheck: deferExpiredLiveGasCheck
          ? { required: amt > effectiveAvail + 1e-12, isNative: false, gasBuffer: 0 }
          : { required: true, isNative, gasBuffer: isNative ? gasBuf : null },
        nativeGasError: (!isNative && minNativeGas > 0 && nativeGasBal + 1e-12 < minNativeGas)
          ? { code: 'SWAP_NATIVE_GAS_INSUFFICIENT', params: { chain: String(fromToken.blockchain || '').toUpperCase(), balance: nativeGasBal, required: minNativeGas } } : null,
        relayError: (needsRelay && baseEthBal < 0.00005)
          ? { code: 'SWAP_BASE_RELAY_GAS_INSUFFICIENT', params: { balance: baseEthBal, required: 0.00005 } } : null
      };
    }
    const describePreflight = (e) => {
      if (domain && typeof domain.describeSwapPreflightError === 'function') return domain.describeSwapPreflightError(e, t);
      warnSwapDomainFallback('describeSwapPreflightError');
      return e.code === 'SWAP_NATIVE_GAS_INSUFFICIENT'
        ? `${e.params.chain} ${t('主链 Gas 余额不足', 'native gas insufficient')} (${e.params.balance.toFixed(5)} < ${e.params.required})`
        : t(`Base 链 ETH Gas 余额不足 (当前: ${e.params.balance.toFixed(6)} ETH，中继需要 >= 0.00005 ETH)`, `Insufficient Base ETH for relay gas (${e.params.balance.toFixed(6)} < 0.00005 ETH)`);
    };
    try {
      if (preflight.balanceCheck.required) {
        contracts.validateSufficientChainBalance({
          wallet, chain: fromToken.blockchain, tokenSymbol: fromToken.symbol, amount: amt,
          isNative: preflight.balanceCheck.isNative, tokenBalance: effectiveAvail, gasBuffer: preflight.balanceCheck.gasBuffer
        });
      }
      if (!deferExpiredLiveGasCheck) validateSwapNearGasRequirement({ wallet, fromToken, toToken, quoteData: st.swap.quoteData, amountIn: amt });
      if (preflight.nativeGasError) throw new Error(describePreflight(preflight.nativeGasError));
      if (preflight.relayError) throw new Error(describePreflight(preflight.relayError));
    } catch (err) {
      const friendly = toUserFriendlyError(err, '兑换校验失败，请检查后重试', 'Swap validation failed. Please check and retry.');
      setSwapError(friendly);
      showToast(friendly);
      return;
    }

    st.swap._executing = true;
    setSwapControlsDisabled(true);
    updateSwapPrimaryButtonState();
    let _swapAbortedOrFailed = false;
    let execSeq = null;
    try {
      if (!st.swap.quoteData) {
        if (typeof fetchLiveSwapQuoteAsync === 'function') {
          await fetchLiveSwapQuoteAsync();
        }
        if (!st.swap.quoteData) {
          _swapAbortedOrFailed = true;
          const errText = st.swap._lastError || t('暂无可用报价，请稍后重试', 'No quote available. Please try again.');
          setSwapError(errText);
          showToast(errText);
          return;
        }
      }
      if (st.swap.quoteData && st.swap.quoteData.quotedAt && (Date.now() - Number(st.swap.quoteData.quotedAt)) > 30000) {
        if (typeof fetchLiveSwapQuoteAsync === 'function') {
          await fetchLiveSwapQuoteAsync();
        }
        _swapAbortedOrFailed = true;
        showToast(t('报价已超过 30 秒并已刷新，请确认新报价后再次点击闪兑', 'Quote expired (>30s) and refreshed; confirm new rate and tap Swap again'));
        return;
      }
      const authImpact = st.swap.quoteData ? computeSwapPriceImpact(st.swap._usdInVal, st.swap._usdOutVal) : null;
      const impactPromptSuffix = authImpact && (authImpact.level === 'high' || authImpact.level === 'critical')
        ? ` (⚠️ ${t('价差', 'Impact')} -${authImpact.pct.toFixed(1)}%)`
        : '';
      const isThirdParty = isCustomThirdPartySwapRecipient(wallet, toToken);
      const sameChainDexPre = isSameChainContractSwap(fromToken, toToken);
      const is1ClickBestPre = Boolean(
        st.swap.quoteData?.routeSource === 'NEAR_INTENTS_1CLICK'
        || (st.swap.quoteData?.bestSource === '1Click Solver' && !st.swap.quoteData?.compositeType)
      );
      const selfRequiredPre = doesSwapRouteRequireSelfRecipient(fromToken, toToken, st.swap.quoteData || null);
      const blockedThirdParty = domain && typeof domain.shouldBlockThirdPartySwap === 'function'
        ? domain.shouldBlockThirdPartySwap({ sameChainDex: sameChainDexPre, fromChain: String(fromToken.blockchain || '').toLowerCase(), quote: st.swap.quoteData || null, selfRequired: selfRequiredPre, isThirdParty })
        : Boolean(isThirdParty && ((sameChainDexPre && (fromToken.blockchain !== 'near' || (!st.swap.quoteData?.compositeType && !is1ClickBestPre))) || selfRequiredPre));
      if (blockedThirdParty) {
        const msg = t('当前路由不支持发往第三方地址，请改回本人地址后重试', 'Current route cannot send to a third-party address; switch recipient to your own address');
        setSwapError(msg);
        showToast(msg);
        _swapAbortedOrFailed = true;
        return;
      }
      const applyReconciledSwapGas = async (afterAuth = false) => {
        if (!isNative || typeof reconcileSwapLiveGasBeforeSignAsync !== 'function') return true;
        const gChk = await reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, amtStr, quoteData: st.swap.quoteData || null });
        if (!gChk.ok) {
          if (afterAuth) closeTxFlowModal();
          _swapAbortedOrFailed = true;
          setSwapError(gChk.error);
          showToast(gChk.error);
          return false;
        }
        gasPlan = gChk.gasPlan || gasPlan;
        gasBuf = gasPlan.gasBuffer;
        originGasOverride = { gasBuffer: gasPlan.gasBuffer, meta: (gasPlan.liveGas && gasPlan.liveGas.meta) || {} };
        if (Number.isFinite(gChk.effectiveAvail)) effectiveAvail = gChk.effectiveAvail;
        if (gChk.trimmed) {
          amt = gChk.amt;
          amtStr = gChk.amtStr;
          if (gChk.toastMsg) showToast(gChk.toastMsg);
          st.swap.quoteData = null;
          if (typeof fetchLiveSwapQuoteAsync === 'function') await fetchLiveSwapQuoteAsync().catch(() => null);
        }
        return true;
      };
      if (!(await applyReconciledSwapGas(false))) return;
      const thirdPartySuffix = isThirdParty ? ` → ${shortenAddr(st.swap.recipientAddress)}` : '';
      const flowPlan = buildSwapTxFlowPlan({
        wallet,
        fromToken,
        toToken,
        amtStr,
        quoteData: st.swap.quoteData || null,
        usdInVal: st.swap._usdInVal,
        usdOutVal: st.swap._usdOutVal,
        isThirdParty,
        recipient: st.swap.recipientAddress || getWalletDefaultRecipientForChain(wallet, toToken.blockchain),
        slippageBps: st.swap.slippageBps
      });
      if (!(await openTxPreviewModalAsync(flowPlan.previewConfig))) {
        _swapAbortedOrFailed = true;
        return;
      }
      const slippageBpsNum = Number(st.swap.slippageBps || 100);
      const risk = domain && typeof domain.assessSwapRisk === 'function'
        ? domain.assessSwapRisk({ impact: authImpact, slippageBps: slippageBpsNum, isThirdParty })
        : { needsConfirm: Boolean(authImpact && authImpact.level === 'critical') || slippageBpsNum >= 300 || isThirdParty,
            criticalImpact: Boolean(authImpact && authImpact.level === 'critical'), highSlippage: slippageBpsNum >= 300,
            thirdParty: isThirdParty, danger: Boolean(authImpact && authImpact.level === 'critical') || slippageBpsNum >= 300 };
      if (risk.needsConfirm) {
        const fullRecipient = st.swap.recipientAddress || getWalletDefaultRecipientForChain(wallet, toToken.blockchain);
        const riskLines = domain && typeof domain.describeSwapRiskLines === 'function'
          ? domain.describeSwapRiskLines(risk, { t, recipient: fullRecipient, impact: authImpact, slippageBps: slippageBpsNum })
          : [
              risk.criticalImpact ? t(`• 价格影响过高：-${authImpact.pct.toFixed(1)}%（>= 15%）`, `• Critical price impact: -${authImpact.pct.toFixed(1)}% (>= 15%)`) : null,
              risk.highSlippage ? t(`• 滑点设置过高：${(slippageBpsNum / 100).toFixed(2)}%（>= 3%）`, `• High slippage tolerance: ${(slippageBpsNum / 100).toFixed(2)}% (>= 3%)`) : null,
              risk.thirdParty ? t(`• 第三方收款地址（非当前钱包）：\n${fullRecipient}`, `• Third-party recipient address:\n${fullRecipient}`) : null
            ].filter(Boolean);
        const riskConfirmed = await showConfirmDialogAsync(
          `${t('检测到以下高风险兑换参数，请核对后确认：', 'High-risk swap parameters detected. Please review carefully:')}\n\n${riskLines.join('\n')}`,
          {
            danger: risk.danger,
            title: t('⚠️ 高风险兑换二次确认', '⚠️ High-Risk Swap Confirmation'),
            confirmText: t('我已知晓风险，继续', 'I Understand, Continue'),
            cancelText: t('取消', 'Cancel')
          }
        );
        if (!riskConfirmed) {
          closeTxFlowModal();
          _swapAbortedOrFailed = true;
          return;
        }
      }
      if (!(await verifySecurityAuthAsync(wallet, `${t('确认兑换', 'Confirm swap')} ${amtStr} ${fromToken.symbol} → ${toToken.symbol}${impactPromptSuffix}${thirdPartySuffix}`))) {
        closeTxFlowModal();
        _swapAbortedOrFailed = true;
        return;
      }
      if (!(await applyReconciledSwapGas(true))) return;
      if (st.swap.quoteData && st.swap.quoteData.quotedAt && (Date.now() - Number(st.swap.quoteData.quotedAt)) > 30000) {
        closeTxFlowModal();
        if (typeof fetchLiveSwapQuoteAsync === 'function') {
          await fetchLiveSwapQuoteAsync();
        }
        _swapAbortedOrFailed = true;
        showToast(t('验证期间报价已过期并已刷新，请确认新报价后再次点击闪兑', 'Quote expired during auth and refreshed; confirm new rate and tap Swap again'));
        return;
      }

      setSwapError('');
      let _activeStepIdx = 0;
      const stepper = createTxStepperController(t('正在执行兑换', 'Executing Swap'), flowPlan.steps);
      // 阶段划分/顺序/步数兜底在 Domain（resolveExecStageKeys）：未知阶段或顺序错乱在发网络前中止。
      const execKeys = (() => {
        const domain = getSwapExecDomain();
        if (!domain || typeof domain.resolveExecStageKeys !== 'function') { warnSwapDomainFallback('resolveExecStageKeys'); return null; }
        try {
          return domain.resolveExecStageKeys({ quote: st.swap.quoteData || {}, minSteps: flowPlan.steps.length, fallbackSteps: flowPlan.steps }).stages;
        } catch (err) {
          throw new Error(toUserFriendlyError(err, '暂不支持该智能路由阶段', 'Unsupported smart route stage'));
        }
      })();
      // 阶段顺序/中止/重放在 Domain（createSwapExecJournal）：已完成段重放或失败后继续下一段都会被拒绝。
      execSeq = createSwapExecJournalSafe(execKeys || flowPlan.steps);
      const advanceStep = (idx, status, opts) => {
        if (execSeq && status !== 'error') execSeq.mark(idx, status, opts || {});
        _activeStepIdx = idx;
        stepper.setStep(idx, status, opts);
      };
      await contracts.ensureWalletSigningKeysAsync(wallet);
      const amountRaw = intents.toBaseUnits(amtStr, fromToken.decimals);
      const sameChainDex = isSameChainContractSwap(fromToken, toToken);

      if (sameChainDex) {
        if (fromToken.blockchain === 'near') {
          const is1ClickBest = st.swap.quoteData?.routeSource === 'NEAR_INTENTS_1CLICK'
            || (st.swap.quoteData?.bestSource === '1Click Solver' && !st.swap.quoteData?.compositeType);
          const isNearToPrlSameChain = Boolean(
            st.swap.quoteData?.compositeType === 'NEAR_TO_PRL_REF'
            && String(toToken.blockchain || '').toLowerCase() === 'near'
            && st.swap.quoteData?.refQuote
          );
          const nearDexSrc = isNearToPrlSameChain ? st.swap.quoteData.refQuote : st.swap.quoteData;
          const hasNearDexQuote = Boolean(
            nearDexSrc
            && (nearDexSrc.actions?.length || (nearDexSrc.isDcl && nearDexSrc.poolIds?.length))
          );
          if ((!st.swap.quoteData?.compositeType || isNearToPrlSameChain) && !is1ClickBest && !isThirdParty) {
            const refQ = hasNearDexQuote
              ? nearDexSrc
              : await contracts.quoteNearRefFinanceSwap({
                  tokenIn: fromToken.contractAddress,
                  tokenOut: toToken.contractAddress,
                  amountRaw,
                  slippageBps: st.swap.slippageBps
                });
            // Only take single-step Ref/DCL swap if pool liquidity exists on NEAR
            if (refQ && refQ.ok && (refQ.actions?.length || (refQ.isDcl && refQ.poolIds?.length))) {
              advanceStep(0, 'active');
              const res = await contracts.executeNearRefFinanceSwap({
                wallet,
                routeData: refQ.routeData,
                actions: refQ.actions,
                poolIds: refQ.poolIds,
                minAmountOut: refQ.minAmountOut,
                tokenIn: fromToken.contractAddress,
                tokenOut: toToken.contractAddress,
                amountRaw,
                slippageBps: st.swap.slippageBps,
                tokenBalance: effectiveAvail,
                inputDecimals: fromToken.decimals,
                tokenSymbol: fromToken.symbol,
                gasBuffer: isNative ? gasBuf : null
              });
              finishSwapSuccess({ advanceStep, stepper, wallet, fromToken, toToken, amt, txHash: res.txHash, chain: 'near' });
              return;
            }
          }
        } else if (fromToken.blockchain === 'sol') {
          if (isThirdParty) {
            throw new Error(t('当前路由不支持发往第三方地址，请改回本人地址后重试', 'Current route cannot send to a third-party address; switch recipient to your own address'));
          }
          const quoteResp = st.swap.quoteData && st.swap.quoteData.outAmount
            ? st.swap.quoteData
            : await contracts.quoteSolanaJupiterSwap({
                inputMint: fromToken.contractAddress,
                outputMint: toToken.contractAddress,
                amountRaw,
                slippageBps: st.swap.slippageBps
              });
          advanceStep(0, 'active');
          const res = await contracts.executeSolanaJupiterSwap({
            wallet,
            quoteResponse: quoteResp,
            wrapAndUnwrapSol: true,
            tokenBalance: avail,
            inputDecimals: fromToken.decimals,
            gasBuffer: isNative ? gasBuf : null
          });
          finishSwapSuccess({ advanceStep, stepper, wallet, fromToken, toToken, amt, txHash: res.txHash, chain: 'sol' });
          return;
        } else {
          if (isThirdParty) {
            throw new Error(t('当前路由不支持发往第三方地址，请改回本人地址后重试', 'Current route cannot send to a third-party address; switch recipient to your own address'));
          }
          // EVM Contract DEX Execution (signed via NEAR MPC)
          await ensureEthersLoaded();
          const q = st.swap.quoteData && st.swap.quoteData.routeData
            ? st.swap.quoteData
            : await contracts.quoteEvmDexSwap({
                chainKey: fromToken.blockchain,
                srcToken: fromToken.contractAddress,
                destToken: toToken.contractAddress,
                amountRaw,
                srcDecimals: fromToken.decimals,
                destDecimals: toToken.decimals,
                slippageBps: st.swap.slippageBps,
                fromAddress: resolveWalletEvmAddress(wallet)
              });
          if (!q.ok || !q.routeData) throw new Error(q.error || t('获取 EVM 路由失败', 'EVM route unavailable'));

          advanceStep(0, 'active');
          const res = await contracts.executeEvmDexSwap({
            wallet,
            chainKey: fromToken.blockchain,
            routeSource: q.routeSource,
            routeData: q.routeData,
            srcToken: fromToken.contractAddress,
            destToken: toToken.contractAddress,
            amountRaw,
            srcDecimals: fromToken.decimals,
            slippageBps: st.swap.slippageBps,
            tokenBalance: avail,
            gasBuffer: isNative ? gasBuf : null
          });
          finishSwapSuccess({ advanceStep, stepper, wallet, fromToken, toToken, amt, txHash: res.txHash });
          return;
        }
      }

      const nearId = wallet.nearNamedAccount || wallet.nearAddress;
      const rawRecipient = st.swap.recipientAddress || getWalletDefaultRecipientForChain(wallet, toToken.blockchain);
      if (!rawRecipient) throw new Error(t('请填写目标链收款地址', 'Destination address required'));
      const refundTo = getWalletDefaultRecipientForChain(wallet, fromToken.blockchain) || nearId;

      let activeQuote = st.swap.quoteData;
      const forceSelfPre = doesSwapRouteRequireSelfRecipient(fromToken, toToken, activeQuote);
      let recipient = (!isThirdParty && forceSelfPre) ? (getWalletDefaultRecipientForChain(wallet, toToken.blockchain) || rawRecipient) : rawRecipient;
      if (!activeQuote && typeof intents.quoteCrossChainWithDexRelay === 'function') {
        activeQuote = await intents.quoteCrossChainWithDexRelay({
          fromToken,
          toToken,
          amountRaw,
          slippageBps: st.swap.slippageBps,
          recipient,
          refundTo,
          nearAccountId: nearId,
          nearImplicitAddress: wallet.nearAddress,
          nearPrivateSeedHex: wallet.nearPrivateSeedHex,
          nearPublicKey: wallet.nearPublicKey,
          availNearBalance: Number(wallet.nativeBalances?.near ?? wallet.nearBalance ?? 0),
          solAddress: wallet.solAddress,
          evmAddress: resolveWalletEvmAddress(wallet),
          requireThirdPartyRecipient: isThirdParty
        }).catch(() => null);
      }
      if (isThirdParty && doesSwapRouteRequireSelfRecipient(fromToken, toToken, activeQuote)) {
        throw new Error(t('当前路由不支持发往第三方地址，请改回本人地址后重试', 'Current route cannot send to a third-party address; switch recipient to your own address'));
      }
      if (!isThirdParty && doesSwapRouteRequireSelfRecipient(fromToken, toToken, activeQuote)) {
        recipient = getWalletDefaultRecipientForChain(wallet, toToken.blockchain) || recipient;
      }

      validateSwapNearGasRequirement({ wallet, fromToken, toToken, quoteData: activeQuote, amountIn: amt });

      // Composite PRL & Smart Hub Multi-Stage Routes
      const originIsPrl = isPrlSwapToken(fromToken);
      const destIsPrl = isPrlSwapToken(toToken);

      if (activeQuote?.compositeType === 'NEARCOM_CONFIDENTIAL_SWAP' && typeof intents.requestNearcomConfidentialDeposit === 'function') {
        advanceStep(0, 'active');
        const depRes = await intents.requestNearcomConfidentialDeposit({
          wallet,
          fromToken,
          originAsset: activeQuote.originAsset,
          originChain: activeQuote.originChain,
          amountRaw
        });
        if (!depRes || !depRes.ok || !depRes.depositAddress) {
          throw new Error((depRes && depRes.error) || t('创建 near.com 机密入金订单失败', 'Failed to create confidential deposit order'));
        }
        const inTx = await broadcastOriginDepositTx({
          wallet,
          fromToken,
          amt: amtStr,
          avail,
          depositAddress: depRes.depositAddress,
          gasOverride: originGasOverride
        });
        requireSwapTxHashOf(inTx, 'origin_deposit');
        advanceStep(0, 'done', { txHash: inTx.txHash, chain: fromToken.blockchain });
        if (flowPlan.steps.length > 1) advanceStep(1, 'active');
        stepper.finish(true, { text: t('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'), inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
        st.swap.activeOrder = bridgeOrderOf({
          wallet, fromToken, toToken, depositAddress: depRes.depositAddress, memo: depRes.memo || null, originTxHash: inTx.txHash,
          followUp: {
            followUpConfidentialSwap: {
              depositProof: depRes.proof,
              originAsset: activeQuote.originAsset,
              destinationAsset: activeQuote.destinationAsset,
              destinationChain: activeQuote.destinationChain,
              destinationBlockchain: toToken.blockchain,
              amountInRaw: amountRaw,
              slippageBps: st.swap.slippageBps,
              recipient,
              feeBps: activeQuote.serviceFeeBps !== undefined ? activeQuote.serviceFeeBps : 25,
              feeRecipient: intents.DEFAULT_REFERRAL_ACCOUNT
            }
          }
        });
        if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
        recordWalletActivity(wallet, swapActivityOf({
          fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, chain: fromToken.blockchain, amount: amt, txHash: inTx.txHash
        }));
        renderSwapOrderCard();
        startSwapPolling(st.swap.activeOrder);
        showToast(`✅ ${t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min')}`);
        return;
      }

      if (activeQuote?.compositeType === 'SMART_HUB_ROUTE' && Array.isArray(activeQuote.stages) && activeQuote.stages.length > 0) {
        let stages = activeQuote.stages.slice();
        let stageAmtRaw = amountRaw;
        let smartStep = 0;
        if (stages[0] && stages[0].type === 'ORIGIN_DEX') {
          const origStage = stages.shift();
          advanceStep(smartStep, 'active');
          if (origStage.chain === 'sol') {
            const solAddr = wallet.solAddress;
            const preSolRes = await contracts.fetchSolanaNativeAndSplBalances(solAddr, []).catch(() => null);
            const preLamports = preSolRes?.nativeLamports != null ? BigInt(preSolRes.nativeLamports) : null;
            const s0Quote = origStage.quote || await contracts.quoteSolanaJupiterSwap({
              inputMint: fromToken.contractAddress,
              outputMint: 'So11111111111111111111111111111111111111112',
              amountRaw,
              slippageBps: st.swap.slippageBps
            });
            const origTx = await contracts.executeSolanaJupiterSwap({
              wallet,
              quoteResponse: s0Quote,
              wrapAndUnwrapSol: true,
              tokenBalance: avail,
              inputDecimals: fromToken.decimals
            });
            recordWalletActivity(wallet, swapActivityOf({
              fromSymbol: fromToken.symbol, toSymbol: 'SOL', chain: 'sol', amount: amt, txHash: origTx?.txHash || '', stageLabel: 'Stage 1'
            }));
            if (origTx?.txHash && typeof contracts.waitForSolanaTxConfirmation === 'function') {
              const origConfirmed = await contracts.waitForSolanaTxConfirmation(origTx.txHash, 45000);
              if (!origConfirmed) {
                throw new Error(t(
                  `第一阶段交易尚未确认，已暂停第二阶段以保护既有余额 (Tx: ${origTx.txHash})`,
                  `Stage 1 tx not yet confirmed on-chain; Stage 2 paused to protect existing balance (Tx: ${origTx.txHash})`
                ));
              }
            }
            const postSolRes = await contracts.fetchSolanaNativeAndSplBalances(solAddr, []).catch(() => null);
            if (postSolRes && typeof postSolRes.nativeSol === 'number') {
              wallet.nativeBalances = wallet.nativeBalances || {};
              wallet.nativeBalances.sol = postSolRes.nativeSol;
              if (typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(wallet);
            }
            const stageL = stageDeltaOf(preLamports, postSolRes?.nativeLamports, s0Quote.outAmount || '0');
            if (!stageL.ok) throw new Error(describeStageBalanceFailure('SOL', origTx?.txHash));
            stageAmtRaw = stageL.sendRaw;
            advanceStep(smartStep, 'done', { txHash: origTx?.txHash, chain: 'sol' });
            smartStep += 1;
          } else {
            await ensureEthersLoaded();
            const evmAddr = resolveWalletEvmAddress(wallet);
            const preEvm = await contracts.fetchEvmNativeAndErc20Balance(origStage.chain, evmAddr).catch(() => null);
            const preWei = preEvm?.nativeRaw != null ? BigInt(preEvm.nativeRaw) : null;
            const s0Q = origStage.quote || await contracts.quoteEvmDexSwap({
              chainKey: origStage.chain,
              srcToken: fromToken.contractAddress,
              destToken: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
              amountRaw,
              srcDecimals: fromToken.decimals,
              destDecimals: 18,
              slippageBps: st.swap.slippageBps,
              fromAddress: evmAddr
            });
            const origTx = await contracts.executeEvmDexSwap({
              wallet,
              chainKey: origStage.chain,
              routeSource: s0Q.routeSource,
              routeData: s0Q.routeData,
              srcToken: fromToken.contractAddress,
              destToken: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE',
              amountRaw,
              srcDecimals: fromToken.decimals,
              slippageBps: st.swap.slippageBps,
              tokenBalance: avail
            });
            recordWalletActivity(wallet, swapActivityOf({
              fromSymbol: fromToken.symbol, toSymbol: origStage.chain.toUpperCase(), chain: origStage.chain, amount: amt, txHash: origTx?.txHash || '', stageLabel: 'Stage 1'
            }));
            if (origTx?.txHash && typeof contracts.waitForEvmTxConfirmation === 'function') {
              const origConfirmed = await contracts.waitForEvmTxConfirmation(origStage.chain, origTx.txHash, 45000);
              if (!origConfirmed) {
                throw new Error(t(
                  `第一阶段交易尚未确认，已暂停第二阶段以保护既有余额 (Tx: ${origTx.txHash})`,
                  `Stage 1 tx not yet confirmed on-chain; Stage 2 paused to protect existing balance (Tx: ${origTx.txHash})`
                ));
              }
            }
            const postEvm = await contracts.fetchEvmNativeAndErc20Balance(origStage.chain, evmAddr).catch(() => null);
            if (postEvm && typeof postEvm.nativeFormatted === 'number') {
              wallet.nativeBalances = wallet.nativeBalances || {};
              wallet.nativeBalances[origStage.chain] = postEvm.nativeFormatted;
              if (typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(wallet);
            }
            const stageW = stageDeltaOf(preWei, postEvm?.nativeRaw, s0Q.amountOut || '0');
            if (!stageW.ok) throw new Error(describeStageBalanceFailure(String(origStage.chain || '').toUpperCase(), origTx?.txHash));
            stageAmtRaw = stageW.sendRaw;
            advanceStep(smartStep, 'done', { txHash: origTx?.txHash, chain: origStage.chain });
            smartStep += 1;
          }
        }
        const first = stages[0];
        if (!first) {
          _swapAbortedOrFailed = true;
          return;
        }
        const destDexLeg = stages.find((s) => s.type === 'DEST_DEX') || null;
        const resolveBridgeOutRecipient = (leg) => {
          if (destDexLeg) {
            return destDexLeg.chain === 'sol'
              ? (wallet.solAddress || recipient)
              : (resolveWalletEvmAddress(wallet) || recipient);
          }
          return (leg && leg.recipient) || recipient;
        };
        // 目标链 DEX 后续交付载荷统一走 Domain（destDexFollowUpOf，121 分片的薄 delegate）。
        const buildDestDexFollowUp = async (expectedInRaw) => {
          if (!destDexLeg) return {};
          const gasMode = st.swap.gasReserveMode || 'auto';
          const destReserveInfo = getTargetChainGasReserveInfo(wallet, fromToken, toToken, gasMode, activeQuote);
          const common = { toToken, expectedInRaw, reserve: destReserveInfo.selectedReserve, gasReserveMode: gasMode, slippageBps: st.swap.slippageBps };
          if (destDexLeg.chain === 'sol') {
            const preSol = await contracts.fetchSolanaNativeAndSplBalances(wallet.solAddress, []).catch(() => null);
            return destDexFollowUpOf({ ...common, chain: 'sol', preSolLamports: String(preSol?.nativeLamports || '0'), isNewSolAta: Boolean(destReserveInfo.isNewSolAta) });
          }
          const preEvm = await contracts.fetchEvmNativeAndErc20Balance(destDexLeg.chain, resolveWalletEvmAddress(wallet)).catch(() => null);
          return destDexFollowUpOf({ ...common, chain: destDexLeg.chain, preNativeRaw: String(preEvm?.nativeRaw || '0') });
        };
        const commitSmartHubBridgeOrder = async ({
          depositAddress,
          memo = null,
          originTxHash,
          extraOrderFields = null,
          stepIdx = smartStep,
          stepChain = fromToken.blockchain,
          activateNext = true
        }) => {
          // 同一段可能已被上游标记完成（旧 stepper 允许重复标记），只有仍在当前段时才落 done 并推进 stepper。
          if (!execSeq || execSeq.canRun(stepIdx)) advanceStep(stepIdx, 'done', { txHash: originTxHash, chain: stepChain });
          if (activateNext && stepIdx + 1 < flowPlan.steps.length) advanceStep(stepIdx + 1, 'active');
          stepper.finish(true, {
            text: t('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'),
            inTransit: true,
            doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival')
          });
          const orderObj = bridgeOrderOf({
            wallet, fromToken, toToken, depositAddress, memo: memo || null, originTxHash,
            followUp: extraOrderFields || {}
          });
          if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(orderObj, wallet.id);
          recordWalletActivity(wallet, swapActivityOf({
            fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, chain: fromToken.blockchain, amount: amt, txHash: originTxHash
          }));
          await intents.submitExternalDepositTxHash({
            depositAddress,
            txHash: originTxHash,
            nearSenderAccount: nearId
          }).catch(() => {});
          if (st.getActiveWallet()?.id === wallet.id) {
            st.swap.activeOrder = orderObj;
            renderSwapOrderCard();
            startSwapPolling(st.swap.activeOrder);
            showToast(`✅ ${t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min')}`);
          }
        };
        if (first.type === 'BRIDGE_IN') {
          const swapLeg = stages.find((s) => s.type === 'NEAR_SWAP') || null;
          const outLeg = stages.find((s) => s.type === 'BRIDGE_OUT') || null;
          const isPostOriginDex = stages.length < activeQuote.stages.length;
          const bridgeToken = isPostOriginDex
            ? {
                blockchain: fromToken.blockchain,
                symbol: fromToken.blockchain === 'sol' ? 'SOL' : fromToken.blockchain.toUpperCase(),
                contractAddress: '',
                decimals: fromToken.blockchain === 'sol' ? 9 : 18
              }
            : fromToken;
          const reserveNum = typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(bridgeToken.blockchain) : 0.002;
          const reserveRaw = BigInt(intents.toBaseUnits(String(reserveNum), bridgeToken.decimals));
          // 阶段入口金额/预留校验在 Domain（planBridgeStageAmount）：扣完跨链 Gas 预留不足即中止，不放行第二阶段。
          const bridgePlan = (domain && typeof domain.planBridgeStageAmount === 'function')
            ? domain.planBridgeStageAmount({ stageAmtRaw, reserveRaw: reserveRaw.toString(), isPostOriginDex, amountIn: amt })
            : { ok: isPostOriginDex ? BigInt(stageAmtRaw || '0') > reserveRaw : amt > 0, bridgeAmtRaw: (BigInt(stageAmtRaw || '0') > reserveRaw ? (BigInt(stageAmtRaw || '0') - reserveRaw).toString() : '0'), quoteAmtRaw: isPostOriginDex ? (BigInt(stageAmtRaw || '0') > reserveRaw ? (BigInt(stageAmtRaw || '0') - reserveRaw).toString() : '0') : stageAmtRaw };
          if (!bridgePlan.ok) throw new Error(t('源链兑换后余额不足以支付跨链手续费', 'Post-swap balance insufficient for bridge gas'));
          const bridgeAmtRaw = bridgePlan.bridgeAmtRaw;
          const bridgeAmtStr = isPostOriginDex ? intents.fromBaseUnits(bridgeAmtRaw, bridgeToken.decimals) : amtStr;
          const bridgeAvail = isPostOriginDex ? Number(intents.fromBaseUnits(stageAmtRaw, bridgeToken.decimals)) : avail;
          const quoteAmtRaw = bridgePlan.quoteAmtRaw;
          const liveIn = await intents.quoteIntentSwapOrWithdraw({
            originAsset: first.originAsset || fromToken.assetId,
            destinationAsset: first.destinationAsset,
            amountRaw: quoteAmtRaw,
            slippageBps: st.swap.slippageBps,
            recipient: (!swapLeg && !outLeg) ? recipient : nearId,
            refundTo,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            appFeeBps: outLeg ? 0 : 25,
            dry: false
          });
          requireBridgeDepositOf(liveIn, 'bridge_in');
          const destFollow = outLeg ? await buildDestDexFollowUp(outLeg.expectedOut) : {};
          const bridgeOutRecip = outLeg ? resolveBridgeOutRecipient(outLeg) : recipient;
          advanceStep(smartStep, 'active');
          const inTx = await broadcastOriginDepositTx({
            wallet,
            fromToken: bridgeToken,
            amt: bridgeAmtStr,
            avail: bridgeAvail,
            depositAddress: liveIn.depositAddress,
            gasOverride: stages.length < activeQuote.stages.length ? null : originGasOverride
          });
          requireSwapTxHashOf(inTx, 'bridge_in');
          const extraFields = {};
          if (swapLeg) {
            extraFields.followUpRefSwap = {
              tokenIn: swapLeg.tokenIn,
              tokenOut: swapLeg.tokenOut,
              isDcl: Boolean(swapLeg.isDcl),
              poolIds: Array.isArray(swapLeg.poolIds) ? swapLeg.poolIds : [],
              amountUsdcRaw: liveIn.amountOut || first.expectedOut,
              slippageBps: st.swap.slippageBps,
              inputDecimals: swapLeg.inDecimals || first.hubDecimals || 8,
              tokenSymbol: swapLeg.inSymbol || first.hubSymbol || 'PRL',
              followUpBridgeOut: outLeg ? {
                originAsset: outLeg.originAsset,
                destinationAsset: outLeg.destinationAsset,
                hubContract: outLeg.hubContract,
                hubDecimals: outLeg.hubDecimals || swapLeg.outDecimals || 8,
                hubSymbol: outLeg.hubSymbol || swapLeg.outSymbol || 'PRL',
                recipient: bridgeOutRecip,
                expectedInRaw: outLeg.expectedIn || swapLeg.expectedOut,
                ...destFollow
              } : null
            };
          } else if (outLeg) {
            extraFields.followUpBridgeOut = {
              originAsset: outLeg.originAsset,
              destinationAsset: outLeg.destinationAsset,
              hubContract: outLeg.hubContract,
              hubDecimals: outLeg.hubDecimals || first.hubDecimals || 8,
              hubSymbol: outLeg.hubSymbol || first.hubSymbol || 'PRL',
              recipient: bridgeOutRecip,
              expectedInRaw: outLeg.expectedIn || first.expectedOut,
              ...destFollow
            };
          }
          await commitSmartHubBridgeOrder({
            depositAddress: liveIn.depositAddress,
            memo: liveIn.memo || null,
            originTxHash: inTx.txHash,
            extraOrderFields: extraFields,
            stepIdx: smartStep,
            stepChain: fromToken.blockchain,
            activateNext: true
          });
          return;
        }

        if (first.type === 'BRIDGE_OUT') {
          const isPostOriginDex = stages.length < activeQuote.stages.length;
          const bridgeRecip = resolveBridgeOutRecipient(first);
          const liveOut = await intents.quoteIntentSwapOrWithdraw({
            originAsset: first.originAsset || fromToken.assetId,
            destinationAsset: first.destinationAsset,
            amountRaw: stageAmtRaw,
            slippageBps: st.swap.slippageBps,
            recipient: bridgeRecip,
            refundTo: refundTo || nearId,
            nearAccountId: nearId,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            dry: false
          });
          requireBridgeDepositOf(liveOut, 'bridge_out');
          const destFollow = await buildDestDexFollowUp(liveOut.amountOut || first.expectedOut);
          const bridgeToken = (!fromToken.contractAddress && first.hubContract && fromToken.symbol !== 'NEAR')
            ? { ...fromToken, contractAddress: first.hubContract, decimals: first.hubDecimals || fromToken.decimals, symbol: first.hubSymbol || fromToken.symbol }
            : fromToken;
          const bridgeAmtStr = isPostOriginDex ? intents.fromBaseUnits(stageAmtRaw, bridgeToken.decimals || 24) : amtStr;
          const bridgeAvail = isPostOriginDex ? Number(bridgeAmtStr) : avail;
          advanceStep(smartStep, 'active');
          const inTx = await broadcastOriginDepositTx({
            wallet,
            fromToken: bridgeToken,
            amt: bridgeAmtStr,
            avail: bridgeAvail,
            depositAddress: liveOut.depositAddress,
            gasOverride: isPostOriginDex ? null : originGasOverride
          });
          requireSwapTxHashOf(inTx, 'bridge_out');
          await commitSmartHubBridgeOrder({
            depositAddress: liveOut.depositAddress,
            memo: liveOut.memo || null,
            originTxHash: inTx.txHash,
            extraOrderFields: destFollow,
            stepIdx: smartStep,
            stepChain: fromToken.blockchain,
            activateNext: true
          });
          return;
        }

        if (first.type === 'NEAR_SWAP') {
          const outLeg = stages.find((s) => s.type === 'BRIDGE_OUT') || null;
          const preOutBal = outLeg
            ? await intents.fetchNearNep141Balances(nearId, { [first.tokenOut]: first.outDecimals || 8 }).catch(() => null)
            : null;
          const preOutRaw = preOutBal?.[first.tokenOut]?.raw != null ? BigInt(preOutBal[first.tokenOut].raw) : null;
          advanceStep(smartStep, 'active');
          const swapRes = await contracts.executeNearRefFinanceSwap({
            wallet,
            tokenIn: first.tokenIn,
            tokenOut: first.tokenOut,
            amountRaw: stageAmtRaw,
            slippageBps: st.swap.slippageBps,
            tokenBalance: String(fromToken.blockchain || '').toLowerCase() === 'near' ? effectiveAvail : avail,
            inputDecimals: first.inDecimals || fromToken.decimals || 18,
            tokenSymbol: first.inSymbol || fromToken.symbol,
            gasBuffer: (String(fromToken.blockchain || '').toLowerCase() === 'near' && isNative) ? gasBuf : null
          });
          advanceStep(smartStep, 'done', { txHash: swapRes.txHash, chain: 'near' });
          if (!outLeg) {
            stepper.finish(true, { text: t('兑换成功', 'Swap completed'), doneTitle: t('兑换成功', 'Swap Completed') });
            recordWalletActivity(wallet, swapActivityOf({
              fromSymbol: fromToken.symbol, toSymbol: toToken.symbol, chain: fromToken.blockchain, amount: amt, txHash: swapRes.txHash
            }));
            showToast(`✅ ${t('兑换成功', 'Swap completed')}: ${shortenAddr(swapRes.txHash)}`);
            refreshAllBalancesAsync(false);
            return;
          }
          recordWalletActivity(wallet, swapActivityOf({
            fromSymbol: fromToken.symbol, toSymbol: first.outSymbol || toToken.symbol, chain: 'near', amount: amt, txHash: swapRes.txHash, stageLabel: 'Stage 1'
          }));
          const postOutBal = await intents.fetchNearNep141Balances(nearId, { [first.tokenOut]: first.outDecimals || 8 }).catch(() => null);
          const stageOut = stageDeltaOf(preOutRaw, postOutBal?.[first.tokenOut]?.raw, swapRes.amountOut || first.expectedOut || '0');
          if (!stageOut.ok) throw new Error(describeStageBalanceFailure('', swapRes?.txHash));
          const bridgeInRaw = stageOut.sendRaw;
          const destFollow = await buildDestDexFollowUp(outLeg.expectedOut);
          let liveOut;
          let sendBridge = null;
          if (smartStep + 1 < flowPlan.steps.length) advanceStep(smartStep + 1, 'active');
          try {
            liveOut = await intents.quoteIntentSwapOrWithdraw({
              originAsset: outLeg.originAsset,
              destinationAsset: outLeg.destinationAsset,
              amountRaw: bridgeInRaw,
              slippageBps: st.swap.slippageBps,
              recipient: resolveBridgeOutRecipient(outLeg),
              refundTo: nearId,
              depositType: 'ORIGIN_CHAIN',
              recipientType: 'DESTINATION_CHAIN',
              dry: false
            });
            requireBridgeDepositOf(liveOut, 'near_swap', '获取第二阶段跨链桥路由失败', 'Failed to get Stage 2 bridge route');
            const bridgeDec = outLeg.hubDecimals || first.outDecimals || 8;
            const bridgeSym = outLeg.hubSymbol || first.outSymbol || 'PRL';
            const bridgeHuman = intents.fromBaseUnits(bridgeInRaw, bridgeDec);
            const targetContract = outLeg.hubContract === 'wrap.near' ? 'wrap.near' : outLeg.hubContract;
            const hubBalMap = await intents.fetchNearNep141Balances(nearId, { [targetContract]: outLeg.hubContract === 'wrap.near' ? 24 : bridgeDec }).catch(() => null);
            const realHubBal = (hubBalMap && hubBalMap[targetContract] && hubBalMap[targetContract].formatted !== undefined)
              ? Number(hubBalMap[targetContract].formatted)
              : (wallet.nearNep141Balances && wallet.nearNep141Balances[targetContract]
                  ? Number(wallet.nearNep141Balances[targetContract].formatted)
                  : null);
            sendBridge = await contracts.executeNearNep141Transfer({
              wallet,
              tokenContract: targetContract,
              receiverId: liveOut.depositAddress,
              amount: bridgeHuman,
              decimals: targetContract === 'wrap.near' ? 24 : bridgeDec,
              tokenSymbol: targetContract === 'wrap.near' ? 'wNEAR' : bridgeSym,
              tokenBalance: realHubBal
            });
          } catch (s2Err) {
            recordSwapFollowUpFailure({
              st, wallet, fromToken, toToken, originTxHash: swapRes.txHash,
              fallbackDepositAddress: `near_hub_bridge_${Date.now()}`,
              errorText: toUserFriendlyError(s2Err, '第一阶段已成交，第二步跨链失败，请点击继续重试', 'Stage 1 swapped; tap Resume for Stage 2 bridge'),
              followUp: {
                followUpBridgeOut: {
                  originAsset: outLeg.originAsset,
                  destinationAsset: outLeg.destinationAsset,
                  hubContract: outLeg.hubContract,
                  hubDecimals: outLeg.hubDecimals || first.outDecimals || 8,
                  hubSymbol: outLeg.hubSymbol || first.outSymbol || 'PRL',
                  recipient: resolveBridgeOutRecipient(outLeg),
                  expectedInRaw: bridgeInRaw,
                  slippageBps: st.swap.slippageBps,
                  toSymbol: toToken.symbol,
                  ...destFollow
                }
              }
            });
            throw s2Err;
          }
          await commitSmartHubBridgeOrder({
            depositAddress: liveOut.depositAddress,
            memo: liveOut.memo || null,
            originTxHash: sendBridge.txHash,
            extraOrderFields: destFollow,
            stepIdx: smartStep + 1 < flowPlan.steps.length ? smartStep + 1 : smartStep,
            stepChain: 'near',
            activateNext: false
          });
          return;
        }
        throw new Error(t('暂不支持该智能路由阶段', 'Unsupported smart route stage'));
      }

