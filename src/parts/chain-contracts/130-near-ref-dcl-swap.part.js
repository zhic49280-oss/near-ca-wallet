  // C4-LIMIT-01：NEAR Ref DCL / Ref 交换的真实执行编排已迁到 Domain（src/domain/limit/execute.mjs）。
  // 旧分片只在 Chains 边界组装端口（wallet/私钥只在这里），Domain 拿到的是纯能力端口。
  // 桥接缺失（旧 bundle / Node 旧单测）时显式回退下方旧实现并 console.warn 留痕，绝不静默。
  function getLimitExecutionBridge() {
    const bridge = typeof globalThis !== 'undefined' ? globalThis.NearCAExecution : null;
    return bridge && bridge.limit && typeof bridge.limit.executeNearDclSwap === 'function' ? bridge.limit : null;
  }

  function createNearSwapExecutionPorts(wallet) {
    let resolved = wallet;
    return {
      t,
      explorerBase: NEAR_EXPLORER_TX,
      validateBalance: ({ tokenSymbol, amount, isNative, gasBuffer, tokenBalance, useChainBalance }) => validateSufficientChainBalance({
        wallet: resolved,
        chain: 'near',
        tokenSymbol,
        amount,
        isNative,
        gasBuffer,
        tokenBalance: useChainBalance ? resolveWalletChainBalance(resolved, 'near') : tokenBalance
      }),
      ensureSigningKeys: async () => { resolved = await ensureWalletSigningKeysAsync(wallet); },
      getSender: () => requireLegacyNearSigner(resolved),
      quoteDcl: (req) => quoteNearDclPoolSwap(req),
      quoteRef: (req) => quoteNearRefFinanceSwap(req),
      readWrapBalance: (sender) => readLegacyWrapBalance(sender),
      prepareFunding: ({ sender, inId, outId, amountRaw }) => prepareNearSwapFundingAndStorage({
        resolvedWallet: resolved, sender, inId, outId, amtStr: amountRaw
      }),
      nearCall: ({ receiverId, methodName, argsJson, gas, depositYocto }) => api.signAndSendNearFunctionCall({
        accountId: resolved.nearNamedAccount || resolved.nearAddress,
        publicKeyStr: resolved.nearPublicKey,
        privateKeyStr: resolved.nearPrivateKey,
        receiverId,
        methodName,
        argsJson,
        gas,
        depositYocto
      }),
      unwrap: ({ sender, amountYocto }) => unwrapNearToNativeAsync({
        resolvedWallet: resolved, accountId: sender, amountYocto
      }).catch(() => {})
    };
  }

  /**
   * Executes a Rhea / Ref CLMM swap on NEAR Mainnet via `ft_transfer_call` to `dclv2.ref-labs.near`.
   */
  async function executeNearDclPoolSwap(request = {}) {
    const bridge = getLimitExecutionBridge();
    if (bridge && typeof bridge.executeNearDclSwap === 'function') {
      return bridge.executeNearDclSwap({ request, ports: createNearSwapExecutionPorts(request.wallet) });
    }
    console.warn('[limit] Domain execute bridge unavailable; falling back to legacy DCL swap executor', {
      tokenIn: request && request.tokenIn,
      tokenOut: request && request.tokenOut
    });
    return legacyExecuteNearDclPoolSwap(request);
  }

  /**
   * Executes a Ref Finance swap on NEAR Mainnet via `ft_transfer_call` to `v2.ref-finance.near`
   * (or delegates to `dclv2.ref-labs.near` for DCL pools).
   */
  async function executeNearRefFinanceSwap(request = {}) {
    const bridge = getLimitExecutionBridge();
    if (bridge && typeof bridge.executeNearRefSwap === 'function') {
      return bridge.executeNearRefSwap({ request, ports: createNearSwapExecutionPorts(request.wallet) });
    }
    console.warn('[limit] Domain execute bridge unavailable; falling back to legacy Ref swap executor', {
      tokenIn: request && request.tokenIn,
      routeSource: request && request.routeData && request.routeData.isDcl ? 'dcl' : 'ref'
    });
    return legacyExecuteNearRefFinanceSwap(request);
  }

  // ==================== 旧实现（仅桥接缺失时回退；行为与迁移前逐行一致） ====================
  function legacyRequireSwapAmount(amountRaw) {
    const amtStr = String(amountRaw || '0').trim();
    if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) throw new Error(t('兑换数量必须大于 0', 'Swap amount must be positive'));
    return amtStr;
  }

  function resolveLegacyGasBuffer(gasBuffer) {
    return (gasBuffer !== null && gasBuffer !== undefined && Number.isFinite(Number(gasBuffer)) && Number(gasBuffer) >= 0)
      ? Number(gasBuffer)
      : 0.01;
  }

  function assertLegacyNearSwapBalance({ wallet, inId, humanAmount, tokenSymbol, tokenBalance, gasBuffer }) {
    if (tokenBalance !== null && tokenBalance !== undefined) {
      validateSufficientChainBalance({ wallet, chain: 'near', tokenSymbol, amount: humanAmount, isNative: inId === WRAP_NEAR_CONTRACT, gasBuffer, tokenBalance });
    } else {
      validateSufficientChainBalance({
        wallet,
        chain: 'near',
        tokenSymbol: 'NEAR',
        amount: inId === WRAP_NEAR_CONTRACT ? humanAmount + gasBuffer : gasBuffer,
        isNative: false,
        tokenBalance: resolveWalletChainBalance(wallet, 'near')
      });
    }
  }

  function requireLegacyNearSigner(resolvedWallet) {
    const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    if (!sender || !resolvedWallet.nearPublicKey || !resolvedWallet.nearPrivateKey) {
      throw new Error(t('缺少 NEAR 签名凭据', 'Missing NEAR signing credentials'));
    }
    return sender;
  }

  async function readLegacyWrapBalance(sender) {
    const str = await viewNearContractCall(WRAP_NEAR_CONTRACT, 'ft_balance_of', { account_id: sender }).catch(() => null);
    return str !== null && str !== undefined && /^\d+$/.test(String(str).trim()) ? BigInt(String(str).trim()) : null;
  }

  /** wrap 快照 -> 资金/存储预置 -> ft_transfer_call -> 失败回滚 wrap -> 成功解包收益。 */
  async function legacyRunNearSwapMailbox({ resolvedWallet, sender, inId, outId, amtStr, receiverId, msg }) {
    const preWrapBal = outId === WRAP_NEAR_CONTRACT ? await readLegacyWrapBalance(sender) : null;
    const prep = await prepareNearSwapFundingAndStorage({ resolvedWallet, sender, inId, outId, amtStr });
    let txHash;
    try {
      txHash = await api.signAndSendNearFunctionCall({
        accountId: sender,
        publicKeyStr: resolvedWallet.nearPublicKey,
        privateKeyStr: resolvedWallet.nearPrivateKey,
        receiverId: inId,
        methodName: 'ft_transfer_call',
        argsJson: JSON.stringify({ receiver_id: receiverId, amount: amtStr, msg }),
        gas: '180000000000000',
        depositYocto: '1'
      });
    } catch (swapErr) {
      if (prep && prep.wrappedShortfallYocto && BigInt(prep.wrappedShortfallYocto) > 0n) {
        const curWrapBig = (await readLegacyWrapBalance(sender)) || 0n;
        const shortfallBig = BigInt(prep.wrappedShortfallYocto);
        const rollbackAmt = curWrapBig >= shortfallBig ? shortfallBig : curWrapBig;
        if (rollbackAmt > 0n) {
          await unwrapNearToNativeAsync({ resolvedWallet, accountId: sender, amountYocto: rollbackAmt.toString() }).catch(() => {});
        }
      }
      throw swapErr;
    }
    if (outId === WRAP_NEAR_CONTRACT && preWrapBal !== null) {
      const postWrapBal = await readLegacyWrapBalance(sender);
      if (postWrapBal !== null) {
        const gained = postWrapBal > preWrapBal ? (postWrapBal - preWrapBal) : 0n;
        if (gained > 0n) {
          await unwrapNearToNativeAsync({ resolvedWallet, accountId: sender, amountYocto: gained.toString() }).catch(() => {});
        }
      }
    }
    return { txHash };
  }

  async function legacyExecuteNearDclPoolSwap({
    wallet,
    poolIds = null,
    tokenIn,
    tokenOut,
    amountRaw,
    minAmountOut = '0',
    slippageBps = 100,
    tokenBalance = null,
    inputDecimals = 6,
    tokenSymbol = 'TOKEN',
    gasBuffer = null
  } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const inId = normalizeNearRefTokenContract(tokenIn);
    const outId = normalizeNearRefTokenContract(tokenOut);
    const amtStr = legacyRequireSwapAmount(amountRaw);
    const resolvedGasBuf = resolveLegacyGasBuffer(gasBuffer);
    const humanAmount = Number(fromBaseUnits(amtStr, inputDecimals));
    assertLegacyNearSwapBalance({ wallet, inId, humanAmount, tokenSymbol, tokenBalance, gasBuffer: resolvedGasBuf });

    const resolvedWallet = await ensureWalletSigningKeysAsync(wallet);
    const sender = requireLegacyNearSigner(resolvedWallet);

    let targetPoolIds = Array.isArray(poolIds) && poolIds.length > 0 ? poolIds : null;
    let resolvedMinOut = minAmountOut && String(minAmountOut) !== '0' ? String(minAmountOut) : '';
    let expectedOut = null;
    if (!targetPoolIds || !resolvedMinOut) {
      const q = await quoteNearDclPoolSwap({ tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps });
      if (!q.ok || !q.poolIds.length) {
        throw new Error(q.error || t('DCL 池路由不可用', 'DCL pool route unavailable'));
      }
      targetPoolIds = targetPoolIds || q.poolIds;
      resolvedMinOut = resolvedMinOut || q.minAmountOut || '0';
      expectedOut = q.amountOut;
    }

    const msg = JSON.stringify({
      Swap: {
        pool_ids: targetPoolIds,
        output_token: outId,
        min_output_amount: String(resolvedMinOut || '0')
      }
    });
    const { txHash } = await legacyRunNearSwapMailbox({
      resolvedWallet, sender, inId, outId, amtStr, receiverId: DCL_CONTRACT_ID, msg
    });
    return {
      txHash,
      explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`,
      isDcl: true,
      routeSource: 'Ref DCL',
      label: 'Rhea CLMM (dclv2.ref-labs.near)',
      tokenIn: inId,
      tokenOut: outId,
      amountIn: amtStr,
      amountOut: expectedOut
    };
  }

  async function legacyExecuteNearRefFinanceSwap({
    wallet,
    routeData = null,
    actions = null,
    poolIds = null,
    minAmountOut = '0',
    tokenIn,
    tokenOut,
    amountRaw,
    slippageBps = 100,
    tokenBalance = null,
    inputDecimals = 8,
    tokenSymbol = 'TOKEN',
    gasBuffer = null
  } = {}) {
    if ((routeData && routeData.isDcl) || (Array.isArray(poolIds) && poolIds.length > 0)) {
      return legacyExecuteNearDclPoolSwap({
        wallet,
        poolIds: (poolIds && poolIds.length ? poolIds : routeData?.poolIds),
        tokenIn,
        tokenOut,
        amountRaw,
        minAmountOut: (minAmountOut && minAmountOut !== '0' ? minAmountOut : routeData?.min_amount_out) || '0',
        slippageBps,
        tokenBalance,
        inputDecimals,
        tokenSymbol,
        gasBuffer
      });
    }

    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const inId = normalizeNearRefTokenContract(tokenIn);
    const outId = normalizeNearRefTokenContract(tokenOut);
    const amtStr = legacyRequireSwapAmount(amountRaw);
    const resolvedGasBuf = resolveLegacyGasBuffer(gasBuffer);
    const humanAmount = Number(fromBaseUnits(amtStr, inputDecimals));
    assertLegacyNearSwapBalance({ wallet, inId, humanAmount, tokenSymbol, tokenBalance, gasBuffer: resolvedGasBuf });

    const resolvedWallet = await ensureWalletSigningKeysAsync(wallet);
    const sender = requireLegacyNearSigner(resolvedWallet);

    let swapActions = Array.isArray(actions) && actions.length > 0 ? actions : null;
    let expectedOut = null;
    if (!swapActions && routeData && Array.isArray(routeData.routes)) {
      swapActions = [];
      for (const route of routeData.routes) {
        for (const p of (route.pools || [])) {
          const act = {
            pool_id: Number(p.pool_id),
            token_in: String(p.token_in),
            token_out: String(p.token_out),
            min_amount_out: String(p.min_amount_out || '0')
          };
          if (p.amount_in && String(p.amount_in) !== '0') act.amount_in = String(p.amount_in);
          swapActions.push(act);
        }
      }
      expectedOut = routeData.amount_out ? String(routeData.amount_out) : null;
    }

    if (!swapActions || swapActions.length === 0) {
      const q = await quoteNearRefFinanceSwap({ tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps });
      if (q.ok && q.isDcl) {
        return legacyExecuteNearDclPoolSwap({
          wallet,
          poolIds: q.poolIds,
          tokenIn: inId,
          tokenOut: outId,
          amountRaw: amtStr,
          minAmountOut: q.minAmountOut,
          slippageBps,
          tokenBalance,
          inputDecimals,
          tokenSymbol,
          gasBuffer
        });
      }
      if (!q.ok || !q.actions.length) {
        throw new Error(q.error || t('Ref Finance 路由不可用', 'Ref Finance route unavailable'));
      }
      swapActions = q.actions;
      expectedOut = q.amountOut;
    }

    const msg = JSON.stringify({ force: 0, actions: swapActions });
    const { txHash } = await legacyRunNearSwapMailbox({
      resolvedWallet, sender, inId, outId, amtStr, receiverId: REF_FINANCE_CONTRACT, msg
    });
    return {
      txHash,
      explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`,
      routeSource: 'Ref Finance',
      label: 'Ref Finance (v2.ref-finance.near)',
      tokenIn: inId,
      tokenOut: outId,
      amountIn: amtStr,
      amountOut: expectedOut
    };
  }
