  // NEAR Ref DCL / Ref 交换执行：Domain src/domain/limit/execute.mjs + Chains src/chains/near/ref-dex-exec.mjs。
  let _limitExecutionWarned = false;
  function requireLimitExecutionDomain() {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) ? globalThis.NearCAExecution.limit : null;
    const mod = bridge && typeof bridge.executeNearDclSwap === 'function' ? bridge : safeRequire('./domain/limit/execute.mjs');
    if (mod && typeof mod.executeNearDclSwap === 'function') return mod;
    if (!_limitExecutionWarned) {
      _limitExecutionWarned = true;
      console.warn('[limit] Domain execute module unavailable (NearCAExecution.limit / src/domain/limit/execute.mjs); NEAR swaps fail explicitly');
    }
    const err = new Error(t('NEAR 兑换执行模块不可用，请更新应用后重试', 'NEAR swap execution module unavailable; please update the app'));
    err.code = 'LIMIT_EXECUTION_DOMAIN_UNAVAILABLE';
    throw err;
  }

  async function runNearSwapDomain(executor, request) {
    if (!request || !request.wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const domain = requireLimitExecutionDomain();
    const exec = requireNearRefDexExec('runNearSwapDomain');
    const ports = exec.createNearSwapExecutionPorts({
      wallet: request.wallet,
      t,
      explorerBase: NEAR_EXPLORER_TX,
      validateBalance: validateSufficientChainBalance,
      ensureSigningKeys: ensureWalletSigningKeysAsync,
      resolveChainBalance: resolveWalletChainBalance,
      quoteDcl: quoteNearDclPoolSwap,
      quoteRef: quoteNearRefFinanceSwap,
      viewContractCall: viewNearContractCall,
      wrapContract: WRAP_NEAR_CONTRACT,
      prepareFunding: prepareNearSwapFundingAndStorage,
      signFunctionCall: (call) => api.signAndSendNearFunctionCall(call),
      unwrap: unwrapNearToNativeAsync
    });
    return exec.runNearSwapWithDomain({ domain, executor, request, ports, translate: t });
  }

  async function executeNearDclPoolSwap(request = {}) {
    return runNearSwapDomain((domain, args) => domain.executeNearDclSwap(args), request);
  }

  async function executeNearRefFinanceSwap(request = {}) {
    return runNearSwapDomain((domain, args) => domain.executeNearRefSwap(args), request);
  }
