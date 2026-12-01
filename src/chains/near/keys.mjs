// Chains 层 · NEAR 访问密钥：查询、新增、删除、权限/所有权判定与账户可用性。
// 设计要点：
// - 字节编码与签名原语全部复用 transfer.mjs（同一份 Borsh/Ed25519 实现），本模块不重复实现编解码；
// - 私钥只出现在本模块的签名流程内，不写日志、不返回给调用方；
// - 所有网络请求走注入的 `rpcPost`，不依赖 UI / Domain / 旧全局；
// - 权限与所有权判定是**本地纯函数**，在任何 RPC 广播之前执行（链上拒绝不能替代本地拦截）；
// - 错误一律带 `code`；用户文案由调用方注入 `translate(zh, en)`，缺省英文（Chains 不维护 i18n 词典）。

import {
  NEAR_EXPLORER_TX,
  base58Decode,
  base58Encode,
  broadcastSignedNearTx,
  bytesToBase64,
  concatBytes,
  encodeBorshString,
  encodeNearPublicKey,
  encodeU32LE,
  encodeU64LE,
  extractEd25519Seed,
  sha256Bytes,
  signEd25519
} from './transfer.mjs';

export class NearKeysError extends Error {
  constructor(code, message, details = {}) {
    super(message || code);
    this.name = 'NearKeysError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

const NEAR_ACCOUNT_ID_RE = /^[a-z0-9_-]{2,59}\.near$/;
const FULL_ACCESS_SENTINEL = 'FullAccess';

const defaultTranslate = (zh, en) => String(en || zh || '');

function say(translate, zh, en) {
  const fn = typeof translate === 'function' ? translate : defaultTranslate;
  return fn(zh, en);
}

/** NEAR 账户 ID 归一化（链上查询/交易一律小写）。 */
export function normalizeNearAccountId(accountId) {
  return String(accountId || '').trim().toLowerCase();
}

export function isValidNearNamedAccount(accountId) {
  return NEAR_ACCOUNT_ID_RE.test(normalizeNearAccountId(accountId));
}

/** 本地校验命名账户（`.near`），不合法直接抛错，绝不发网络请求。 */
export function assertValidNearNamedAccount(accountId, { translate } = {}) {
  const clean = normalizeNearAccountId(accountId);
  if (!NEAR_ACCOUNT_ID_RE.test(clean)) {
    throw new NearKeysError(
      'NEAR_ACCOUNT_ID_INVALID',
      say(translate, '请输入有效的 .near 域名（如 alice.near）', 'Enter a valid .near account ID (e.g. alice.near)')
    );
  }
  return clean;
}

/** 链上 access_key.permission 既可能是字符串 'FullAccess'，也可能是对象形态。 */
export function isFullAccessPermission(permission) {
  if (!permission) return false;
  if (typeof permission === 'string') return permission === FULL_ACCESS_SENTINEL;
  if (typeof permission === 'object') return permission.FullAccess !== undefined || permission.fullAccess !== undefined;
  return false;
}

/** 把链上 `view_access_key_list` 的单条记录整形为结构事实（不做任何展示文案）。 */
export function normalizeAccessKeyRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const publicKey = String(record.public_key || record.publicKey || '');
  if (!publicKey) return null;
  const accessKey = record.access_key && typeof record.access_key === 'object' ? record.access_key : {};
  const permission = accessKey.permission;
  const isFull = isFullAccessPermission(permission);
  const fnPerm = permission && typeof permission === 'object' ? (permission.FunctionCall || permission.functionCall || {}) : {};
  return {
    publicKey,
    permissionKind: isFull ? 'full' : 'functionCall',
    isFullAccess: isFull,
    receiverId: fnPerm && fnPerm.receiver_id ? String(fnPerm.receiver_id) : '',
    methodNames: fnPerm && Array.isArray(fnPerm.method_names) ? fnPerm.method_names.map(String) : [],
    nonce: typeof accessKey.nonce === 'number' ? accessKey.nonce : null
  };
}

export function summarizeNearAccessKeys(keys) {
  const list = Array.isArray(keys) ? keys.map(normalizeAccessKeyRecord).filter(Boolean) : [];
  const fullAccessCount = list.filter((k) => k.isFullAccess).length;
  return {
    total: list.length,
    fullAccessCount,
    functionCallCount: list.length - fullAccessCount,
    publicKeys: list.map((k) => k.publicKey),
    keys: list
  };
}

/** Action::AddKey（仅支持完全权限；FunctionCall 权限暂不提供，避免静默降权）。 */
export function buildAddKeyAction({ newPublicKeyStr, permission = FULL_ACCESS_SENTINEL, translate } = {}) {
  if (permission !== FULL_ACCESS_SENTINEL) {
    throw new NearKeysError(
      'NEAR_KEYS_PERMISSION_UNSUPPORTED',
      say(translate, '暂仅支持添加完全权限密钥', 'Only full-permission keys are supported')
    );
  }
  const pubBorsh = encodeNearPublicKey(newPublicKeyStr);
  // AccessKey { nonce: u64(0), permission: AccessKeyPermission::FullAccess (tag 1) }
  return concatBytes(
    new Uint8Array([5]), // Action::AddKey
    pubBorsh,
    encodeU64LE(0n),
    new Uint8Array([1])
  );
}

/** Action::DeleteKey */
export function buildDeleteKeyAction({ targetPublicKeyStr } = {}) {
  return concatBytes(
    new Uint8Array([6]), // Action::DeleteKey
    encodeNearPublicKey(targetPublicKeyStr)
  );
}

/** Action::DeleteAccount */
export function buildDeleteAccountAction({ beneficiaryId, translate } = {}) {
  const beneficiary = normalizeNearAccountId(beneficiaryId);
  if (!beneficiary) {
    throw new NearKeysError(
      'NEAR_DELETE_ACCOUNT_BENEFICIARY_REQUIRED',
      say(translate, '缺少注销受益账户', 'Missing beneficiary account for account closure')
    );
  }
  return concatBytes(
    new Uint8Array([7]), // Action::DeleteAccount
    encodeBorshString(beneficiary)
  );
}

/**
 * 删除访问密钥的本地安全拦截（纯函数，零网络）：
 * 1. 不能删除当前钱包正在使用的密钥（否则立即丧失控制权）；
 * 2. 不能删除账户上最后一把完全权限密钥（否则账户永久锁死）。
 * 任何一条命中都必须在发起 RPC 之前抛错。
 */
export function assertNearKeyRemovalSafe({
  targetPublicKeyStr,
  currentPublicKeys = [],
  accessKeys = [],
  skipSafetyCheck = false,
  translate
} = {}) {
  const target = String(targetPublicKeyStr || '').trim();
  if (!target) {
    throw new NearKeysError(
      'NEAR_KEYS_TARGET_REQUIRED',
      say(translate, '缺少要删除的公钥', 'Missing target public key')
    );
  }
  if (skipSafetyCheck) return { target, fullAccessCount: 0, remainingFullAccess: 0 };

  const current = (Array.isArray(currentPublicKeys) ? currentPublicKeys : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  if (current.includes(target)) {
    throw new NearKeysError(
      'NEAR_KEYS_SELF_DELETE_BLOCKED',
      say(
        translate,
        '安全拦截：不能删除当前钱包正在使用的私钥，否则将立即丧失账户控制权',
        'Safety block: Cannot delete the key currently in use by this wallet'
      )
    );
  }

  const fullKeys = (Array.isArray(accessKeys) ? accessKeys : [])
    .map(normalizeAccessKeyRecord)
    .filter((k) => k && k.isFullAccess);
  const remaining = fullKeys.filter((k) => k.publicKey !== target);
  if (fullKeys.length > 0 && remaining.length === 0) {
    throw new NearKeysError(
      'NEAR_KEYS_LAST_FULL_KEY_BLOCKED',
      say(
        translate,
        '安全拦截：不能删除账户上最后一把完全权限密钥，否则账户将永久锁死',
        'Safety block: Cannot delete the last full-permission key on this account'
      )
    );
  }
  return { target, fullAccessCount: fullKeys.length, remainingFullAccess: remaining.length };
}

/** `view_access_key_list`；账户不存在返回 exists:false（不是错误），其余错误按 code 抛出。 */
export async function fetchNearAccessKeys({ rpcPost, accountId, timeoutMs = 8000, translate } = {}) {
  if (typeof rpcPost !== 'function') throw new NearKeysError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  const cleanId = normalizeNearAccountId(accountId);
  if (!cleanId) {
    throw new NearKeysError('NEAR_ACCOUNT_ID_REQUIRED', say(translate, '缺少 NEAR 账户 ID', 'Missing NEAR account ID'));
  }
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'ak-list',
      method: 'query',
      params: { request_type: 'view_access_key_list', finality: 'final', account_id: cleanId }
    },
    timeoutMs
  );
  if (!res || res.error || !res.result) {
    const errCause = res && res.error && res.error.cause ? String(res.error.cause.name || '') : '';
    const msg = (res && res.error && (res.error.data || res.error.message)) || '';
    if (errCause === 'UNKNOWN_ACCOUNT' || /does not exist|unknown account/i.test(String(msg))) {
      return { accountId: cleanId, exists: false, keys: [], summary: summarizeNearAccessKeys([]) };
    }
    throw new NearKeysError(
      'NEAR_KEYS_QUERY_FAILED',
      String(msg || say(translate, '查询 NEAR 账户密钥失败', 'Failed to query NEAR account keys'))
    );
  }
  const keys = Array.isArray(res.result.keys) ? res.result.keys : [];
  return { accountId: cleanId, exists: true, keys, summary: summarizeNearAccessKeys(keys) };
}

/** 单个密钥可见性（轮换时确认新密钥已上链，再删旧密钥）。 */
export async function viewNearAccessKey({ rpcPost, accountId, publicKeyStr, timeoutMs = 6000 } = {}) {
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'ak-view',
      method: 'query',
      params: {
        request_type: 'view_access_key',
        finality: 'final',
        account_id: normalizeNearAccountId(accountId),
        public_key: publicKeyStr
      }
    },
    timeoutMs
  );
  const permission = res && res.result ? res.result.permission : null;
  return { visible: Boolean(permission), permission, raw: res };
}

/** 轮询等待新密钥在链上可见；`sleep` 可注入以便测试（默认真实等待）。 */
export async function waitForNearAccessKeyVisible({
  rpcPost,
  accountId,
  publicKeyStr,
  attempts = 5,
  delayMs = 900,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
} = {}) {
  const max = Math.max(1, Number(attempts) || 1);
  for (let attempt = 0; attempt < max; attempt += 1) {
    try {
      const seen = await viewNearAccessKey({ rpcPost, accountId, publicKeyStr, timeoutMs: 6000 });
      if (seen.visible) return { visible: true, attempts: attempt + 1, permission: seen.permission };
    } catch (_) {
      // 节点未就绪/超时都继续重试；最终未确认由调用方按失败处理。
    }
    if (attempt < max - 1) await sleep(delayMs);
  }
  return { visible: false, attempts: max, permission: null };
}

/** `view_account`：返回可用性与余额（yocto 字符串原样返回，不在这里换算成浮点）。 */
export async function queryNearAccount({ rpcPost, accountId, timeoutMs = 8000 } = {}) {
  const cleanId = normalizeNearAccountId(accountId);
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'view-account',
      method: 'query',
      params: { request_type: 'view_account', finality: 'final', account_id: cleanId }
    },
    timeoutMs
  );
  const amount = res && res.result && res.result.amount !== undefined ? String(res.result.amount) : null;
  const errText = JSON.stringify((res && res.error) || '');
  return {
    accountId: cleanId,
    exists: amount !== null,
    amountYocto: amount,
    unknownAccount: /UNKNOWN_ACCOUNT|does not exist/i.test(errText),
    error: res && res.error ? res.error : null
  };
}

/** 命名账户可用性：本地先校验域名格式，再查一次链。 */
export async function checkNearAccountAvailability({ rpcPost, accountId, timeoutMs = 8000, translate } = {}) {
  const domain = assertValidNearNamedAccount(accountId, { translate });
  const account = await queryNearAccount({ rpcPost, accountId: domain, timeoutMs });
  if (account.exists) return { ok: true, available: false, exists: true, accountId: domain };
  if (account.unknownAccount) return { ok: true, available: true, exists: false, accountId: domain };
  throw new NearKeysError(
    'NEAR_ACCOUNT_QUERY_FAILED',
    (account.error && account.error.message) || say(translate, '无法查询该账户状态', 'Failed to query account availability')
  );
}

/**
 * 构建并广播任意 actions 交易（AddKey / DeleteKey / DeleteAccount 共用）。
 * 私钥只在本函数的签名步骤内使用。
 */
export async function signAndBroadcastNearActions({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  actionsBytes,
  actionCount = 1,
  explorerBase = NEAR_EXPLORER_TX,
  timeoutMs = 18000
} = {}) {
  if (typeof rpcPost !== 'function') throw new NearKeysError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  if (!accountId || !publicKeyStr || !privateKeyStr || !receiverId) {
    throw new NearKeysError('NEAR_TX_PARAMS_MISSING', 'Missing NEAR transaction signing parameters');
  }
  if (!actionsBytes || !actionsBytes.length) {
    throw new NearKeysError('NEAR_ACTIONS_REQUIRED', 'NEAR transaction requires at least one action');
  }

  const akRes = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'ak',
      method: 'query',
      params: { request_type: 'view_access_key', finality: 'final', account_id: accountId, public_key: publicKeyStr }
    },
    8000
  );
  if (!akRes || akRes.error || !akRes.result || typeof akRes.result.nonce !== 'number') {
    throw new NearKeysError(
      'NEAR_ACCESS_KEY_MISSING',
      'NEAR account not activated or access key missing for the signing key'
    );
  }

  const blockHashBytes = base58Decode(akRes.result.block_hash);
  if (blockHashBytes.length !== 32) throw new NearKeysError('NEAR_BLOCK_HASH_INVALID', 'Invalid NEAR block hash length');

  const txBytes = concatBytes(
    encodeBorshString(accountId),
    encodeNearPublicKey(publicKeyStr),
    encodeU64LE(BigInt(akRes.result.nonce) + 1n),
    encodeBorshString(receiverId),
    blockHashBytes,
    encodeU32LE(Number(actionCount) || 1),
    actionsBytes
  );
  const txHashBytes = await sha256Bytes(txBytes);
  const signature = await signEd25519(extractEd25519Seed(privateKeyStr), txHashBytes);
  const signedTx = concatBytes(txBytes, new Uint8Array([0]), signature); // 0 = ED25519 signature
  const expectedTxHash = base58Encode(txHashBytes);

  const result = await broadcastSignedNearTx({
    rpcPost,
    signedTxBase64: bytesToBase64(signedTx),
    txHash: expectedTxHash,
    signerId: accountId,
    timeoutMs
  });
  const txHash = (result && result.transaction && result.transaction.hash) || expectedTxHash;
  return { txHash, explorerUrl: txHash ? `${explorerBase}${txHash}` : '', result };
}

/** 新增完全权限密钥。`assertFunds` 由调用方注入（金额策略属于上层）。 */
export async function addNearAccessKey({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  newPublicKeyStr,
  assertFunds = null,
  translate,
  explorerBase = NEAR_EXPLORER_TX
} = {}) {
  const actionBytes = buildAddKeyAction({ newPublicKeyStr, permission: FULL_ACCESS_SENTINEL, translate });
  if (typeof assertFunds === 'function') await assertFunds();
  const sent = await signAndBroadcastNearActions({
    rpcPost,
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId: accountId,
    actionsBytes: actionBytes,
    actionCount: 1,
    explorerBase
  });
  return { txHash: sent.txHash, explorerUrl: sent.explorerUrl };
}

/**
 * 删除密钥：本地安全拦截（当前密钥 / 最后一把完全权限密钥）→ 余额预检 → 签名广播。
 * 安全拦截命中时零广播；`assertFunds` 抛出时同样零广播。
 */
export async function deleteNearAccessKey({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  targetPublicKeyStr,
  currentPublicKeys = null,
  skipSafetyCheck = false,
  assertFunds = null,
  translate,
  explorerBase = NEAR_EXPLORER_TX
} = {}) {
  const target = String(targetPublicKeyStr || '').trim();
  const currentList = Array.isArray(currentPublicKeys) ? currentPublicKeys : [publicKeyStr];
  // 第一道：纯本地，未做任何网络请求前就拦住“删自己”。
  assertNearKeyRemovalSafe({ targetPublicKeyStr: target, currentPublicKeys: currentList, skipSafetyCheck, translate });

  let accessKeys = [];
  if (!skipSafetyCheck) {
    const list = await fetchNearAccessKeys({ rpcPost, accountId, translate });
    accessKeys = list.keys;
    // 第二道：拿链上密钥清单复核“最后一把完全权限密钥”。
    assertNearKeyRemovalSafe({ targetPublicKeyStr: target, currentPublicKeys: currentList, accessKeys, translate });
  }

  const actionBytes = buildDeleteKeyAction({ targetPublicKeyStr: target });
  if (typeof assertFunds === 'function') await assertFunds();
  const sent = await signAndBroadcastNearActions({
    rpcPost,
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId: accountId,
    actionsBytes: actionBytes,
    actionCount: 1,
    explorerBase
  });
  return { txHash: sent.txHash, explorerUrl: sent.explorerUrl };
}

/** 供上层判断“这把密钥是否属于本钱包”的统一入口（当前公钥 + 句柄形式）。 */
export function nearKeyBelongsToWallet(publicKey, currentPublicKeys = []) {
  const target = String(publicKey || '').trim();
  if (!target) return false;
  return (Array.isArray(currentPublicKeys) ? currentPublicKeys : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .includes(target);
}

/**
 * 换钥（add new key → 等新密钥上链可见 → 用**新密钥**删旧密钥）。
 * 顺序不可交换：新密钥未确认前绝不动旧密钥，否则用户可能永久失去账户。
 * `assertFunds` 由调用方注入（余额策略属于上层），在任何 RPC 之前执行。
 */
export async function rotateNearAccessKey({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  newPublicKeyStr,
  newPrivateKeyStr,
  deleteOldKey = true,
  assertFunds = null,
  translate,
  explorerBase = NEAR_EXPLORER_TX,
  attempts = 5,
  delayMs = 900,
  sleep
} = {}) {
  if (typeof rpcPost !== 'function') throw new NearKeysError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  const account = normalizeNearAccountId(accountId);
  const oldPub = String(publicKeyStr || '').trim();
  const oldPriv = String(privateKeyStr || '').trim();
  const newPub = String(newPublicKeyStr || '').trim();
  const newPriv = String(newPrivateKeyStr || '').trim();
  if (!account || !oldPub || !oldPriv) {
    throw new NearKeysError('NEAR_TX_PARAMS_MISSING', 'Missing NEAR account signing parameters');
  }
  if (!newPub || !newPriv) {
    throw new NearKeysError(
      'NEAR_KEYS_NEW_KEY_REQUIRED',
      say(translate, '缺少新密钥对', 'Missing new key pair for rotation')
    );
  }
  if (newPub === oldPub) {
    throw new NearKeysError(
      'NEAR_KEYS_ROTATE_SAME_KEY',
      say(translate, '新密钥与当前密钥相同，无需更换', 'New key equals the current key; rotation skipped')
    );
  }
  if (typeof assertFunds === 'function') await assertFunds();

  const added = await signAndBroadcastNearActions({
    rpcPost,
    accountId: account,
    publicKeyStr: oldPub,
    privateKeyStr: oldPriv,
    receiverId: account,
    actionsBytes: buildAddKeyAction({ newPublicKeyStr: newPub, permission: FULL_ACCESS_SENTINEL, translate }),
    actionCount: 1,
    explorerBase
  });
  const addTxHash = added.txHash;
  if (!addTxHash) {
    throw new NearKeysError('NEAR_TX_HASH_MISSING', 'Adding the new access key returned no transaction hash');
  }

  const verified = await waitForNearAccessKeyVisible({
    rpcPost,
    accountId: account,
    publicKeyStr: newPub,
    attempts,
    delayMs,
    ...(typeof sleep === 'function' ? { sleep } : {})
  });
  if (!verified.visible) {
    throw new NearKeysError(
      'NEAR_KEYS_ROTATE_UNCONFIRMED',
      say(
        translate,
        '新密钥已提交但尚未在链上确认，已中止删除旧密钥以确保安全',
        'New key not yet confirmed on-chain; aborted removing old key for safety'
      ),
      { addTxHash }
    );
  }

  let deleteTxHash = '';
  if (deleteOldKey) {
    // 本地兜底：目标永远只能是旧公钥（newPub === oldPub 已在上方拒绝），绝不删掉刚生效的新密钥。
    if (oldPub === newPub) {
      throw new NearKeysError('NEAR_KEYS_SELF_DELETE_BLOCKED', 'Refusing to delete the key currently in use');
    }
    const sent = await signAndBroadcastNearActions({
      rpcPost,
      accountId: account,
      publicKeyStr: newPub,
      privateKeyStr: newPriv,
      receiverId: account,
      actionsBytes: buildDeleteKeyAction({ targetPublicKeyStr: oldPub }),
      actionCount: 1,
      explorerBase
    });
    deleteTxHash = sent.txHash;
    if (!deleteTxHash) {
      throw new NearKeysError('NEAR_TX_HASH_MISSING', 'Deleting the previous access key returned no transaction hash');
    }
  }

  return {
    addTxHash,
    deleteTxHash,
    rotatedPublicKey: newPub,
    previousPublicKey: oldPub,
    explorerUrl: `${explorerBase}${deleteTxHash || addTxHash}`
  };
}

// 过渡期桥接面：090/110/135 的经典脚本只能通过 globalThis.NearCAExecution.nearKeys（本模块命名空间）
// 拿到 Chains 实现，这里转发 v1.signer 载荷归一（mpc.mjs）、NEP-145 存储押金原语（storage.mjs）与
// 质押会话/验证人动作（staking.mjs）。唯一实现仍在各自模块；删除 src/parts 后移除本 re-export。
export {
  NEAR_STORAGE_DEPOSIT_MAX_YOCTO,
  NEAR_STORAGE_GAS,
  buildStorageDepositCall,
  buildStorageUnregisterCall,
  ensureStorageDeposit,
  readFtBalanceRaw,
  readStorageDeposit,
  resolveStorageDepositYocto,
  sendStorageUnregister
} from './storage.mjs';
export {
  NEAR_STAKE_GAS_RESERVE,
  NEAR_STAKE_STORAGE_DEPOSIT,
  executeNearStakeSession,
  runValidatorAction,
  toRawStakeUnits
} from './staking.mjs';
export {
  NEAR_MPC_ECDSA_DIGEST_BYTES,
  NEAR_MPC_MAX_EDDSA_PAYLOAD_BYTES,
  NearMpcError,
  buildMpcSignRequest,
  decodeMpcSuccessValueJson,
  normalizeMpcDigest32,
  normalizeMpcEddsaPayload
} from './mpc.mjs';
