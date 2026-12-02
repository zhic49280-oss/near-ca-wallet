// Chains 层 · 旧分片 src/parts/chain-contracts/080 + src/parts/chain-contracts/090 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts 与全局桥，不 import UI/Domain/旧全局。

export function createNearContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { safeRequire, getInfra, V1_SIGNER_CONTRACT, NEAR_EXPLORER_TX, getNearRpcPool, translateInfraRequestError, getCryptoEngine, t, toBaseUnits, fromBaseUnits, base64ToBytes, fetchJsonWithTimeout, fetchFastNearAccountFt, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt;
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
        onOutcome: (shaped) => { rt.api._lastNearOutcome = shaped; }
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
        signFunctionCall: (call) => rt.api.signAndSendNearFunctionCall(call),
        explorerBase: NEAR_EXPLORER_TX,
        translate: t,
        ...params
      });
    }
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
        isDirectCall: () => rt.api.signAndSendNearFunctionCall === signAndSendNearFunctionCall,
        directCallWithOutcome: _signAndSendNearFunctionCallWithOutcome,
        callSign: (call) => rt.api.signAndSendNearFunctionCall(call),
        getLastOutcome: () => rt.api._lastNearOutcome,
        clearLastOutcome: () => { rt.api._lastNearOutcome = null; },
        translate: t,
        ...params
      });
    }
  return { _resolveNearChainMod, _nearAccountWarn, _nearTxExecWarn, requireNearAccountChains, requireNearTxExec, getWalletNearSignerCredentials, encodeNearPublicKeyBorsh, nearRpcPostAsync, buildSignAndBroadcastNearActionsWithOutcome, _signAndSendNearFunctionCallWithOutcome, signAndSendNearFunctionCall, signAndSendNearActionsBatch, signAndSendNearTransfer, executeNearNep141Transfer, _nearChainsWarned, requireNearChainsModule, requireNearKeysChains, requireNearKeysExec, getNearMpcChains, fetchNearAccessKeysAsync, buildAddKeyActionBytes, buildDeleteKeyActionBytes, buildDeleteAccountActionBytes, checkNearAccountAvailability, nearKeyExecBasePorts, addNearAccessKeyAsync, deleteNearAccessKeyAsync, rotateNearAccountKeyAsync, registerNearNamedAccountOnChain, normalizePayload32Bytes, normalizeMpcEddsaBytes, decodeSuccessValueJson, requestNearMpcChainSignature };
}
