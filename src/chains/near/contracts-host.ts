// Chains 层 · 旧分片 src/parts/chain-contracts/080 + src/parts/chain-contracts/090 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as nearAccountModule from './account.ts';
import * as nearTxExecModule from './tx-exec.ts';
import * as nearKeysModule from './keys.ts';
import * as nearKeysExecModule from './keys-exec.ts';
import * as nearMpcModule from './mpc.ts';

/** 通用对象形状（宿主注入与模块返回值）。 */
type HostRecord = Record<string, unknown>;

/** 宿主 api 面（签名广播 + 最近一次 NEAR 回执）。 */
interface NearHostApi {
  signAndSendNearFunctionCall: (call: HostRecord) => Promise<unknown>;
  _lastNearOutcome?: unknown;
}

/** 宿主运行时注入面（rt）。 */
interface NearHostRt {
  getInfra: () => unknown;
  V1_SIGNER_CONTRACT?: string;
  NEAR_EXPLORER_TX?: string;
  getNearRpcPool: () => unknown;
  translateInfraRequestError?: (...args: unknown[]) => string;
  getCryptoEngine: () => unknown;
  t: (zh: string, en: string) => string;
  toBaseUnits?: (...args: unknown[]) => unknown;
  fromBaseUnits?: (...args: unknown[]) => unknown;
  base64ToBytes?: (b64: string) => Uint8Array;
  fetchJsonWithTimeout?: (...args: unknown[]) => Promise<unknown>;
  fetchFastNearAccountFt?: (...args: unknown[]) => Promise<unknown>;
  ensureWalletSigningKeysAsync?: (wallet: unknown) => Promise<HostRecord>;
  resolveWalletChainBalance?: (wallet: unknown, chain: string) => number;
  validateSufficientChainBalance?: (params: HostRecord) => Promise<unknown>;
  api: NearHostApi;
}

/** account.ts 模块面（本宿主实际调用的入口）。 */
interface NearAccountModule {
  shapeNearSignerCredentials: (wallet: unknown) => HostRecord;
  encodeNearPublicKeyBorsh: (publicKeyStr: unknown) => unknown;
  classifyNearRpcResponse: unknown;
  viewNearContractCall: (params: HostRecord) => Promise<unknown>;
  encodeFunctionCallAction: (params: HostRecord) => unknown;
  [field: string]: unknown;
}

/** tx-exec.ts 模块面。 */
interface NearTxExecModule {
  postNearRpc: (params: HostRecord) => Promise<unknown>;
  sendNearActionsWithOutcome: (params: HostRecord) => Promise<HostRecord>;
  executeNearActionsBatch: (params: HostRecord) => Promise<unknown>;
  executeNearNativeTransfer: (params: HostRecord) => Promise<unknown>;
  executeNearNep141TransferFlow: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** keys.ts 模块面。 */
interface NearKeysModule {
  fetchNearAccessKeys: (params: HostRecord) => Promise<unknown>;
  buildAddKeyAction: (params: HostRecord) => unknown;
  buildDeleteKeyAction: (params: HostRecord) => unknown;
  buildDeleteAccountAction: (params: HostRecord) => unknown;
  checkNearAccountAvailability: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** keys-exec.ts 模块面。 */
interface NearKeysExecModule {
  executeAddNearAccessKey: (params: HostRecord) => Promise<unknown>;
  executeDeleteNearAccessKey: (params: HostRecord) => Promise<unknown>;
  executeRotateNearAccountKey: (params: HostRecord) => Promise<unknown>;
  executeRegisterNearNamedAccount: (params: HostRecord) => Promise<unknown>;
  runNearMpcOp: (params: HostRecord) => unknown;
  executeRequestNearMpcSignature: (params: HostRecord) => Promise<unknown>;
  [field: string]: unknown;
}

/** mpc.ts 模块面。 */
interface NearMpcModule {
  buildMpcSignRequest: (params: HostRecord) => HostRecord;
  normalizeMpcDigest32: (payload: unknown) => unknown;
  normalizeMpcEddsaPayload: (payload: unknown) => unknown;
  decodeMpcSuccessValueJson: (b64: unknown, opts?: HostRecord) => unknown;
  [field: string]: unknown;
}

export function createNearContractsHost(opts: { rt?: NearHostRt; consts?: HostRecord }, peers: unknown) {
  const { rt } = opts || {};
  const { getInfra, V1_SIGNER_CONTRACT, NEAR_EXPLORER_TX, getNearRpcPool, translateInfraRequestError, getCryptoEngine, t, toBaseUnits, fromBaseUnits, base64ToBytes, fetchJsonWithTimeout, fetchFastNearAccountFt, ensureWalletSigningKeysAsync, resolveWalletChainBalance, validateSufficientChainBalance } = rt as NearHostRt;
    // ==================== NEAR Native & MPC v1.signer Execution ====================
    // 唯一实现：src/chains/near/account.ts + src/chains/near/tx-exec.ts。
    function _resolveNearChainMod<T extends object>(_bridgeKey: string, mod: T | null, warnFlag: { seen: boolean }, warnMsg: string, errCode: string, errPair: [string, string], feature: string): T {
      const resolved = mod;
      if (resolved) return resolved;
      if (!warnFlag.seen) {
        warnFlag.seen = true;
        console.warn(warnMsg);
      }
      const err = new Error(t(errPair[0], errPair[1])) as Error & { code?: string; feature?: string };
      err.code = errCode;
      err.feature = feature;
      throw err;
    }
    const _nearAccountWarn = { seen: false };
    const _nearTxExecWarn = { seen: false };

    function requireNearAccountChains(feature: string): NearAccountModule {
      return _resolveNearChainMod(
        'nearAccount', nearAccountModule as unknown as NearAccountModule, _nearAccountWarn,
        '[chains] NEAR account Chains module unavailable (src/chains/near/account.ts); NEAR account ops will fail explicitly',
        'NEAR_ACCOUNT_CHAINS_UNAVAILABLE',
        ['NEAR 账户模块不可用，请更新应用后重试', 'NEAR account module unavailable; please update the app'],
        feature
      );
    }

    function requireNearTxExec(feature: string): NearTxExecModule {
      return _resolveNearChainMod(
        'nearTxExec', nearTxExecModule as unknown as NearTxExecModule, _nearTxExecWarn,
        '[chains] NEAR tx exec Chains module unavailable (src/chains/near/tx-exec.ts); NEAR tx ops will fail explicitly',
        'NEAR_TX_EXEC_UNAVAILABLE',
        ['NEAR 交易执行模块不可用，请更新应用后重试', 'NEAR tx execution module unavailable; please update the app'],
        feature
      );
    }

    function getWalletNearSignerCredentials(wallet: unknown) {
      return requireNearAccountChains('signerCredentials').shapeNearSignerCredentials(wallet);
    }

    function encodeNearPublicKeyBorsh(publicKeyStr: unknown) {
      return requireNearAccountChains('encodeNearPublicKey').encodeNearPublicKeyBorsh(publicKeyStr);
    }

    async function nearRpcPostAsync(payload: unknown, timeoutMs = 8000, signal: unknown = null): Promise<unknown> {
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

    function viewNearContractCall(contractId: unknown, methodName: string, argsObj: HostRecord, signal: unknown = null) {
      return requireNearAccountChains('viewNearContractCall').viewNearContractCall({
        rpcPost: nearRpcPostAsync, contractId, methodName, args: argsObj, timeoutMs: 5000, signal
      });
    }

    async function buildSignAndBroadcastNearActionsWithOutcome(params: HostRecord = {}): Promise<HostRecord> {
      return requireNearTxExec('sendNearActionsWithOutcome').sendNearActionsWithOutcome({
        accountChains: requireNearAccountChains('signAndBroadcast'),
        cryptoEngine: getCryptoEngine(),
        rpcPost: nearRpcPostAsync,
        ...params,
        translate: t,
        onOutcome: (shaped: unknown) => { rt!.api._lastNearOutcome = shaped; }
      });
    }

    async function _signAndSendNearFunctionCallWithOutcome({
      accountId, publicKeyStr, privateKeyStr, receiverId, methodName,
      argsJson = '{}', gas = '50000000000000', depositYocto = '0'
    }: {
      accountId?: unknown;
      publicKeyStr?: unknown;
      privateKeyStr?: unknown;
      receiverId?: unknown;
      methodName?: unknown;
      argsJson?: string;
      gas?: string;
      depositYocto?: string;
    } = {}): Promise<HostRecord> {
      const actionBytes = requireNearAccountChains('signAndSendNearFunctionCall').encodeFunctionCallAction({
        methodName, argsJson, gas, depositYocto, translate: t
      });
      return buildSignAndBroadcastNearActionsWithOutcome({
        accountId, publicKeyStr, privateKeyStr, receiverId, actionsBytes: actionBytes
      });
    }

    async function signAndSendNearFunctionCall(params: HostRecord = {}) {
      return (await _signAndSendNearFunctionCallWithOutcome(params)).txHash;
    }

    async function signAndSendNearActionsBatch(params: HostRecord = {}) {
      return requireNearTxExec('executeNearActionsBatch').executeNearActionsBatch({
        accountChains: requireNearAccountChains('signAndSendNearActionsBatch'),
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        sendActionsWithOutcome: buildSignAndBroadcastNearActionsWithOutcome,
        explorerBase: NEAR_EXPLORER_TX,
        translate: t,
        ...params
      });
    }

    async function signAndSendNearTransfer(params: HostRecord = {}) {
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

    async function executeNearNep141Transfer(params: HostRecord = {}) {
      return requireNearTxExec('executeNearNep141Transfer').executeNearNep141TransferFlow({
        accountChains: requireNearAccountChains('executeNearNep141Transfer'),
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        validateBalance: validateSufficientChainBalance,
        resolveChainBalance: resolveWalletChainBalance,
        toBaseUnits,
        fromBaseUnits,
        rpcPost: nearRpcPostAsync,
        signFunctionCall: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call),
        explorerBase: NEAR_EXPLORER_TX,
        translate: t,
        ...params
      });
    }
    // ======================== NEAR Access Keys Management & Key Rotation ========================
    // 唯一实现：src/chains/near/{keys,account,mpc,keys-exec}.mjs；旧分片仅做桥接解析与端口注入。
    let _nearChainsWarned = false;
    function requireNearChainsModule<T extends object>(_bridgeName: string, mod: T | null, feature: string, msgPair: [string, string], validator?: (mod: T) => boolean): T {
      const resolved = mod;
      if (resolved && (!validator || validator(resolved))) return resolved;
      if (!_nearChainsWarned) {
        _nearChainsWarned = true;
        console.warn(`[chains] NEAR Chains module unavailable (${feature}); NEAR key operations will fail explicitly`);
      }
      const err = new Error(t(msgPair[0], msgPair[1])) as Error & { code?: string; feature?: string };
      err.code = 'NEAR_KEYS_CHAINS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    function requireNearKeysChains(feature: string): NearKeysModule {
      return requireNearChainsModule('nearKeys', nearKeysModule as unknown as NearKeysModule, feature, ['NEAR 密钥模块不可用，请更新应用后重试', 'NEAR key module unavailable; please update the app']);
    }

    function requireNearKeysExec(feature: string): NearKeysExecModule {
      return requireNearChainsModule('nearKeysExec', nearKeysExecModule as unknown as NearKeysExecModule, feature, ['NEAR 密钥执行模块不可用，请更新应用后重试', 'NEAR key execution module unavailable; please update the app']);
    }

    function getNearMpcChains(feature = 'mpc'): NearMpcModule {
      const mod = nearMpcModule;
      if (mod && typeof mod.buildMpcSignRequest === 'function') return mod as unknown as NearMpcModule;
      return requireNearChainsModule('nearMpc', nearMpcModule as unknown as NearMpcModule, feature, ['NEAR MPC 模块不可用，请更新应用后重试', 'NEAR MPC module unavailable; please update the app']);
    }

    async function fetchNearAccessKeysAsync(accountId: unknown) {
      return requireNearKeysChains('fetchNearAccessKeys').fetchNearAccessKeys({ rpcPost: nearRpcPostAsync, accountId, translate: t });
    }

    function buildAddKeyActionBytes({ newPublicKeyStr, permission = 'FullAccess' }: { newPublicKeyStr?: unknown; permission?: string } = {}) {
      return requireNearKeysChains('buildAddKeyAction').buildAddKeyAction({ newPublicKeyStr, permission, translate: t });
    }

    function buildDeleteKeyActionBytes({ targetPublicKeyStr }: { targetPublicKeyStr?: unknown } = {}) {
      return requireNearKeysChains('buildDeleteKeyAction').buildDeleteKeyAction({ targetPublicKeyStr });
    }

    function buildDeleteAccountActionBytes({ beneficiaryId }: { beneficiaryId?: unknown } = {}) {
      return requireNearKeysChains('buildDeleteAccountAction').buildDeleteAccountAction({ beneficiaryId, translate: t });
    }

    async function checkNearAccountAvailability(accountId: unknown) {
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

    async function addNearAccessKeyAsync({ wallet, newPublicKeyStr }: { wallet?: unknown; newPublicKeyStr?: unknown } = {}) {
      return requireNearKeysExec('addNearAccessKey').executeAddNearAccessKey({
        keysChains: requireNearKeysChains('addNearAccessKey'),
        wallet, newPublicKeyStr, ...nearKeyExecBasePorts()
      });
    }

    async function deleteNearAccessKeyAsync({ wallet, targetPublicKeyStr, skipSafetyCheck = false }: { wallet?: unknown; targetPublicKeyStr?: unknown; skipSafetyCheck?: boolean } = {}) {
      return requireNearKeysExec('deleteNearAccessKey').executeDeleteNearAccessKey({
        keysChains: requireNearKeysChains('deleteNearAccessKey'),
        wallet, targetPublicKeyStr, skipSafetyCheck, ...nearKeyExecBasePorts()
      });
    }

    async function rotateNearAccountKeyAsync({ wallet, newMnemonic, deleteOldKey = true }: { wallet?: unknown; newMnemonic?: unknown; deleteOldKey?: boolean } = {}) {
      return requireNearKeysExec('rotateNearAccountKey').executeRotateNearAccountKey({
        keysChains: requireNearKeysChains('rotateNearAccessKey'),
        cryptoEngine: getCryptoEngine(),
        wallet, newMnemonic, deleteOldKey, ...nearKeyExecBasePorts()
      });
    }

    async function registerNearNamedAccountOnChain(params: HostRecord = {}) {
      return requireNearKeysExec('registerNearNamedAccount').executeRegisterNearNamedAccount({
        accountChains: requireNearAccountChains('registerNearNamedAccount'),
        fromBaseUnits,
        fetchAccountFtTokens: fetchFastNearAccountFt,
        cryptoEngine: getCryptoEngine(),
        ...nearKeyExecBasePorts(),
        ...params
      });
    }

    function normalizePayload32Bytes(payloadHash32Bytes: unknown) {
      return requireNearKeysExec('normalizeMpcDigest32').runNearMpcOp({
        mpcChains: getNearMpcChains('normalizeMpcDigest32'),
        run: (mpc: NearMpcModule) => mpc.normalizeMpcDigest32(payloadHash32Bytes),
        translate: t
      });
    }

    function normalizeMpcEddsaBytes(payloadInput: unknown) {
      return requireNearKeysExec('normalizeMpcEddsaPayload').runNearMpcOp({
        mpcChains: getNearMpcChains('normalizeMpcEddsaPayload'),
        run: (mpc: NearMpcModule) => mpc.normalizeMpcEddsaPayload(payloadInput),
        translate: t,
        formatText: ['无效的 EdDSA MPC 载荷格式', 'Invalid EdDSA payload format']
      });
    }

    function decodeSuccessValueJson(b64: unknown) {
      return getNearMpcChains('decodeMpcSuccessValueJson').decodeMpcSuccessValueJson(b64, {
        decodeBase64: base64ToBytes,
        decodeText: (bytes: Uint8Array) => new TextDecoder().decode(bytes)
      });
    }

    async function requestNearMpcChainSignature(params: HostRecord = {}) {
      return requireNearKeysExec('requestNearMpcChainSignature').executeRequestNearMpcSignature({
        mpcChains: getNearMpcChains('buildMpcSignRequest'),
        ensureSigningKeys: ensureWalletSigningKeysAsync,
        validateBalance: validateSufficientChainBalance,
        fromBaseUnits,
        decodeBase64: base64ToBytes,
        v1SignerContract: V1_SIGNER_CONTRACT,
        explorerBase: NEAR_EXPLORER_TX,
        isDirectCall: () => rt!.api.signAndSendNearFunctionCall === signAndSendNearFunctionCall,
        directCallWithOutcome: _signAndSendNearFunctionCallWithOutcome,
        callSign: (call: HostRecord) => rt!.api.signAndSendNearFunctionCall(call),
        getLastOutcome: () => rt!.api._lastNearOutcome,
        clearLastOutcome: () => { rt!.api._lastNearOutcome = null; },
        translate: t,
        ...params
      });
    }
  return { _resolveNearChainMod, _nearAccountWarn, _nearTxExecWarn, requireNearAccountChains, requireNearTxExec, getWalletNearSignerCredentials, encodeNearPublicKeyBorsh, nearRpcPostAsync, viewNearContractCall, buildSignAndBroadcastNearActionsWithOutcome, _signAndSendNearFunctionCallWithOutcome, signAndSendNearFunctionCall, signAndSendNearActionsBatch, signAndSendNearTransfer, executeNearNep141Transfer, _nearChainsWarned, requireNearChainsModule, requireNearKeysChains, requireNearKeysExec, getNearMpcChains, fetchNearAccessKeysAsync, buildAddKeyActionBytes, buildDeleteKeyActionBytes, buildDeleteAccountActionBytes, checkNearAccountAvailability, nearKeyExecBasePorts, addNearAccessKeyAsync, deleteNearAccessKeyAsync, rotateNearAccountKeyAsync, registerNearNamedAccountOnChain, normalizePayload32Bytes, normalizeMpcEddsaBytes, decodeSuccessValueJson, requestNearMpcChainSignature };
}
