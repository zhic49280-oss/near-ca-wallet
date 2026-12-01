  // ==================== NEAR Native & MPC v1.signer Execution ====================
  // 唯一实现：src/chains/near/account.mjs + src/chains/near/tx-exec.mjs。
  function _resolveNearChainMod(bridgeKey, relPath, warnFlag, warnMsg, errCode, errPair, feature) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[bridgeKey]) || null;
    const mod = bridge || safeRequire(relPath);
    if (mod) return mod;
    if (!warnFlag.seen) {
      warnFlag.seen = true;
      console.warn(warnMsg);
    }
    const err = new Error(t(errPair[0], errPair[1]));
    err.code = errCode;
    err.feature = feature;
    throw err;
  }
  const _nearAccountWarn = { seen: false };
  const _nearTxExecWarn = { seen: false };

  function requireNearAccountChains(feature) {
    return _resolveNearChainMod(
      'nearAccount', './chains/near/account.mjs', _nearAccountWarn,
      '[legacy] NEAR account Chains bridge unavailable (NearCAExecution.nearAccount / src/chains/near/account.mjs); NEAR account ops will fail explicitly',
      'NEAR_ACCOUNT_CHAINS_UNAVAILABLE',
      ['NEAR 账户模块不可用，请更新应用后重试', 'NEAR account module unavailable; please update the app'],
      feature
    );
  }

  function requireNearTxExec(feature) {
    return _resolveNearChainMod(
      'nearTxExec', './chains/near/tx-exec.mjs', _nearTxExecWarn,
      '[legacy] NEAR tx exec Chains bridge unavailable (NearCAExecution.nearTxExec / src/chains/near/tx-exec.mjs); NEAR tx ops will fail explicitly',
      'NEAR_TX_EXEC_UNAVAILABLE',
      ['NEAR 交易执行模块不可用，请更新应用后重试', 'NEAR tx execution module unavailable; please update the app'],
      feature
    );
  }

  function getWalletNearSignerCredentials(wallet) {
    return requireNearAccountChains('signerCredentials').shapeNearSignerCredentials(wallet);
  }

  function encodeNearPublicKeyBorsh(publicKeyStr) {
    return requireNearAccountChains('encodeNearPublicKey').encodeNearPublicKeyBorsh(publicKeyStr);
  }

  async function nearRpcPostAsync(payload, timeoutMs = 8000, signal = null) {
    const infra = getInfra();
    return requireNearTxExec('nearRpcPostAsync').postNearRpc({
      infra,
      pool: getNearRpcPool(),
      fetchJson: fetchJsonWithTimeout,
      classify: requireNearAccountChains('rpcClassification').classifyNearRpcResponse,
      translateInfraError: translateInfraRequestError,
      payload,
      timeoutMs,
      signal,
      translate: t
    });
  }

  async function buildSignAndBroadcastNearActionsWithOutcome(params = {}) {
    return requireNearTxExec('sendNearActionsWithOutcome').sendNearActionsWithOutcome({
      accountChains: requireNearAccountChains('signAndBroadcast'),
      cryptoEngine: getCryptoEngine(),
      rpcPost: nearRpcPostAsync,
      ...params,
      translate: t,
      onOutcome: (shaped) => { api._lastNearOutcome = shaped; }
    });
  }

  async function _signAndSendNearFunctionCallWithOutcome({
    accountId, publicKeyStr, privateKeyStr, receiverId, methodName,
    argsJson = '{}', gas = '50000000000000', depositYocto = '0'
  } = {}) {
    const actionBytes = requireNearAccountChains('signAndSendNearFunctionCall').encodeFunctionCallAction({
      methodName, argsJson, gas, depositYocto, translate: t
    });
    return buildSignAndBroadcastNearActionsWithOutcome({
      accountId, publicKeyStr, privateKeyStr, receiverId, actionsBytes: actionBytes
    });
  }

  async function signAndSendNearFunctionCall(params = {}) {
    return (await _signAndSendNearFunctionCallWithOutcome(params)).txHash;
  }

  async function signAndSendNearActionsBatch(params = {}) {
    return requireNearTxExec('executeNearActionsBatch').executeNearActionsBatch({
      accountChains: requireNearAccountChains('signAndSendNearActionsBatch'),
      ensureSigningKeys: ensureWalletSigningKeysAsync,
      sendActionsWithOutcome: buildSignAndBroadcastNearActionsWithOutcome,
      explorerBase: NEAR_EXPLORER_TX,
      translate: t,
      ...params
    });
  }

  async function signAndSendNearTransfer(params = {}) {
    return requireNearTxExec('executeNearNativeTransfer').executeNearNativeTransfer({
      accountChains: requireNearAccountChains('signAndSendNearTransfer'),
      ensureSigningKeys: ensureWalletSigningKeysAsync,
      validateBalance: validateSufficientChainBalance,
      toBaseUnits,
      rpcPost: nearRpcPostAsync,
      explorerBase: NEAR_EXPLORER_TX,
      translate: t,
      ...params
    });
  }

  async function executeNearNep141Transfer(params = {}) {
    return requireNearTxExec('executeNearNep141Transfer').executeNearNep141TransferFlow({
      accountChains: requireNearAccountChains('executeNearNep141Transfer'),
      ensureSigningKeys: ensureWalletSigningKeysAsync,
      validateBalance: validateSufficientChainBalance,
      resolveChainBalance: resolveWalletChainBalance,
      toBaseUnits,
      fromBaseUnits,
      rpcPost: nearRpcPostAsync,
      signFunctionCall: (call) => api.signAndSendNearFunctionCall(call),
      explorerBase: NEAR_EXPLORER_TX,
      translate: t,
      ...params
    });
  }
