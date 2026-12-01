  // ==================== Multi-Chain Staking Execution ====================
  // 唯一实现：Domain src/domain/earn/execute.mjs + Chains src/chains/near/{staking,staking-exec}.mjs。
  function requireStakingExecChains() {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearStakingExec) || null;
    const mod = bridge || safeRequire('./chains/near/staking-exec.mjs');
    if (mod) return mod;
    const err = new Error(t('质押执行模块不可用，请更新应用后重试', 'Staking execution module unavailable; please update the app'));
    err.code = 'EARN_EXEC_CHAINS_UNAVAILABLE';
    throw err;
  }

  function resolveWalletPoolTokenBalance(wallet, pool) {
    return requireStakingExecChains().resolveWalletPoolTokenBalance(wallet, pool, resolveWalletChainBalance);
  }

  function getEarnExecutionBridge() {
    const bridge = typeof globalThis !== 'undefined' ? globalThis.NearCAExecution : null;
    return bridge && bridge.earn && typeof bridge.earn.executeEarnStake === 'function' ? bridge.earn : null;
  }

  function requireNearStakeChains(feature) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearKeys) || null;
    const mod = bridge || safeRequire('./chains/near/keys.mjs');
    if (mod && typeof mod.executeNearStakeSession === 'function') return mod;
    const err = new Error(t('NEAR 质押模块不可用，请更新应用后重试', 'NEAR staking module unavailable; please update the app'));
    err.code = 'NEAR_STAKE_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  async function ensureNearStorageIfExplicitlyNull(wallet, acctId, contractId, depositYoctoStr) {
    return requireNearStakeChains('ensureNearStorage').ensureStorageDeposit({
      readStorageState: () => requireNearAccountChains('ensureNearStorage').queryNearStorageBalance({
        rpcPost: nearRpcPostAsync, contractId, accountId: acctId, timeoutMs: 4000
      }),
      viewContractCall: (cid, method, args) => viewNearContractCall(cid, method, args),
      signCall: (call) => api.signAndSendNearFunctionCall({
        accountId: acctId, publicKeyStr: wallet.nearPublicKey, privateKeyStr: wallet.nearPrivateKey, ...call
      }),
      contractId,
      accountId: acctId,
      depositYocto: depositYoctoStr,
      translate: t
    });
  }

  async function executeOnChainStaking(request = {}) {
    const exec = requireStakingExecChains();
    const bridge = getEarnExecutionBridge();
    const pool = findStakingPool(request && request.poolId);
    if (bridge && pool && pool.chain === 'near') {
      const ports = exec.createEarnExecutionPorts({
        wallet: request.wallet,
        t,
        explorerBase: NEAR_EXPLORER_TX,
        findPool: findStakingPool,
        resolveChainBalance: resolveWalletChainBalance,
        validateBalance: validateSufficientChainBalance,
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        viewContractCall: viewNearContractCall,
        signFunctionCall: (call) => api.signAndSendNearFunctionCall(call),
        ensureStorage: ensureNearStorageIfExplicitlyNull,
        fromBaseUnits
      });
      return bridge.executeEarnStake({ request, ports });
    }
    if (bridge) {
      console.warn('[earn] Domain bridge covers NEAR pools only; using legacy executor', { poolId: request && request.poolId, chain: pool && pool.chain });
    } else {
      console.warn('[earn] Domain execute bridge unavailable; falling back to legacy staking executor', { poolId: request && request.poolId });
    }
    return exec.executeLegacyMultiChainStaking({
      referral: ZERO_ADDRESS,
      ...request,
      ports: {
        t,
        explorerBase: NEAR_EXPLORER_TX,
        zeroAddress: ZERO_ADDRESS,
        nativeEvmSentinel: NATIVE_EVM_SENTINEL,
        wsolMint: WSOL_MINT,
        defaultGasBuffers: DEFAULT_GAS_BUFFERS,
        findPool: findStakingPool,
        resolveChainBalance: resolveWalletChainBalance,
        validateBalance: validateSufficientChainBalance,
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        toBaseUnits,
        fromBaseUnits,
        viewContractCall: viewNearContractCall,
        signFunctionCall: (call) => api.signAndSendNearFunctionCall(call),
        ensureStorage: ensureNearStorageIfExplicitlyNull,
        requireNearStakeChains,
        requireSolanaChains,
        callSolanaRpc,
        buildAndBroadcastSolanaInstructions: buildAndBroadcastSolanaInstructionsAsync,
        quoteSolanaJupiterSwap: (...args) => api.quoteSolanaJupiterSwap(...args),
        executeSolanaJupiterSwap: (...args) => api.executeSolanaJupiterSwap(...args),
        getEthersLib,
        resolveWalletEvmSender,
        quoteEvmDexSwap,
        executeEvmDexSwap,
        sendEvmContractCall,
        waitForEvmTxConfirmation
      }
    });
  }

  const fetchAllStakingRates = fetchLiveStakingMetrics;
  const executePoolStake = executeOnChainStaking;
