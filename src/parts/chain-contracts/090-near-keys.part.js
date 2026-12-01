  // ======================== NEAR Access Keys Management & Key Rotation ========================
  // 唯一实现：src/chains/near/{keys,account,mpc,keys-exec}.mjs；旧分片仅做桥接解析与端口注入。
  let _nearChainsWarned = false;
  function requireNearChainsModule(bridgeName, relPath, feature, msgPair, validator) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[bridgeName]) || null;
    const mod = bridge || safeRequire(relPath);
    if (mod && (!validator || validator(mod))) return mod;
    if (!_nearChainsWarned) {
      _nearChainsWarned = true;
      console.warn(`[legacy] NEAR Chains bridge unavailable (${feature}); NEAR key operations will fail explicitly`);
    }
    const err = new Error(t(msgPair[0], msgPair[1]));
    err.code = 'NEAR_KEYS_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  function requireNearKeysChains(feature) {
    return requireNearChainsModule('nearKeys', './chains/near/keys.mjs', feature, ['NEAR 密钥模块不可用，请更新应用后重试', 'NEAR key module unavailable; please update the app']);
  }

  function requireNearKeysExec(feature) {
    return requireNearChainsModule('nearKeysExec', './chains/near/keys-exec.mjs', feature, ['NEAR 密钥执行模块不可用，请更新应用后重试', 'NEAR key execution module unavailable; please update the app']);
  }

  function getNearMpcChains(feature = 'mpc') {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null;
    const mod = (bridge && (bridge.nearMpc || bridge.nearKeys)) || safeRequire('./chains/near/mpc.mjs');
    if (mod && typeof mod.buildMpcSignRequest === 'function') return mod;
    return requireNearChainsModule('nearMpc', './chains/near/mpc.mjs', feature, ['NEAR MPC 模块不可用，请更新应用后重试', 'NEAR MPC module unavailable; please update the app']);
  }

  async function fetchNearAccessKeysAsync(accountId) {
    return requireNearKeysChains('fetchNearAccessKeys').fetchNearAccessKeys({ rpcPost: nearRpcPostAsync, accountId, translate: t });
  }

  function buildAddKeyActionBytes({ newPublicKeyStr, permission = 'FullAccess' } = {}) {
    return requireNearKeysChains('buildAddKeyAction').buildAddKeyAction({ newPublicKeyStr, permission, translate: t });
  }

  function buildDeleteKeyActionBytes({ targetPublicKeyStr } = {}) {
    return requireNearKeysChains('buildDeleteKeyAction').buildDeleteKeyAction({ targetPublicKeyStr });
  }

  function buildDeleteAccountActionBytes({ beneficiaryId } = {}) {
    return requireNearKeysChains('buildDeleteAccountAction').buildDeleteAccountAction({ beneficiaryId, translate: t });
  }

  async function checkNearAccountAvailability(accountId) {
    return requireNearKeysChains('checkNearAccountAvailability').checkNearAccountAvailability({ rpcPost: nearRpcPostAsync, accountId, translate: t });
  }

  function nearKeyExecBasePorts() {
    return {
      ensureSigningKeys: ensureWalletSigningKeysAsync,
      getCreds: getWalletNearSignerCredentials,
      validateBalance: validateSufficientChainBalance,
      rpcPost: nearRpcPostAsync,
      explorerBase: NEAR_EXPLORER_TX,
      translate: t
    };
  }

  async function addNearAccessKeyAsync({ wallet, newPublicKeyStr } = {}) {
    return requireNearKeysExec('addNearAccessKey').executeAddNearAccessKey({
      keysChains: requireNearKeysChains('addNearAccessKey'),
      wallet, newPublicKeyStr, ...nearKeyExecBasePorts()
    });
  }

  async function deleteNearAccessKeyAsync({ wallet, targetPublicKeyStr, skipSafetyCheck = false } = {}) {
    return requireNearKeysExec('deleteNearAccessKey').executeDeleteNearAccessKey({
      keysChains: requireNearKeysChains('deleteNearAccessKey'),
      wallet, targetPublicKeyStr, skipSafetyCheck, ...nearKeyExecBasePorts()
    });
  }

  async function rotateNearAccountKeyAsync({ wallet, newMnemonic, deleteOldKey = true } = {}) {
    return requireNearKeysExec('rotateNearAccountKey').executeRotateNearAccountKey({
      keysChains: requireNearKeysChains('rotateNearAccessKey'),
      cryptoEngine: getCryptoEngine(),
      wallet, newMnemonic, deleteOldKey, ...nearKeyExecBasePorts()
    });
  }

  async function registerNearNamedAccountOnChain(params = {}) {
    return requireNearKeysExec('registerNearNamedAccount').executeRegisterNearNamedAccount({
      accountChains: requireNearAccountChains('registerNearNamedAccount'),
      fromBaseUnits,
      fetchAccountFtTokens: fetchFastNearAccountFt,
      cryptoEngine: getCryptoEngine(),
      ...nearKeyExecBasePorts(),
      ...params
    });
  }

  function normalizePayload32Bytes(payloadHash32Bytes) {
    return requireNearKeysExec('normalizeMpcDigest32').runNearMpcOp({
      mpcChains: getNearMpcChains('normalizeMpcDigest32'),
      run: (mpc) => mpc.normalizeMpcDigest32(payloadHash32Bytes),
      translate: t
    });
  }

  function normalizeMpcEddsaBytes(payloadInput) {
    return requireNearKeysExec('normalizeMpcEddsaPayload').runNearMpcOp({
      mpcChains: getNearMpcChains('normalizeMpcEddsaPayload'),
      run: (mpc) => mpc.normalizeMpcEddsaPayload(payloadInput),
      translate: t,
      formatText: ['无效的 EdDSA MPC 载荷格式', 'Invalid EdDSA payload format']
    });
  }

  function decodeSuccessValueJson(b64) {
    return getNearMpcChains('decodeMpcSuccessValueJson').decodeMpcSuccessValueJson(b64, {
      decodeBase64: base64ToBytes,
      decodeText: (bytes) => new TextDecoder().decode(bytes)
    });
  }

  async function requestNearMpcChainSignature(params = {}) {
    return requireNearKeysExec('requestNearMpcChainSignature').executeRequestNearMpcSignature({
      mpcChains: getNearMpcChains('buildMpcSignRequest'),
      ensureSigningKeys: ensureWalletSigningKeysAsync,
      validateBalance: validateSufficientChainBalance,
      fromBaseUnits,
      decodeBase64: base64ToBytes,
      v1SignerContract: V1_SIGNER_CONTRACT,
      explorerBase: NEAR_EXPLORER_TX,
      isDirectCall: () => api.signAndSendNearFunctionCall === signAndSendNearFunctionCall,
      directCallWithOutcome: _signAndSendNearFunctionCallWithOutcome,
      callSign: (call) => api.signAndSendNearFunctionCall(call),
      getLastOutcome: () => api._lastNearOutcome,
      clearLastOutcome: () => { api._lastNearOutcome = null; },
      translate: t,
      ...params
    });
  }
