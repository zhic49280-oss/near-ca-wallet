// Chains 层 · NEAR 访问密钥：新增、删除、轮换（查询与本地校验已拆至 keys-query.mjs）。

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
} from './transfer.ts';
import {
  FULL_ACCESS_SENTINEL,
  NearKeysError,
  assertNearKeyRemovalSafe,
  buildAddKeyAction,
  buildDeleteKeyAction,
  fetchNearAccessKeys,
  normalizeNearAccountId,
  sayKeysText,
  waitForNearAccessKeyVisible
} from './keys-query.ts';

export * from './keys-query.ts';

import type { NearBytes, NearBytesLike, NearFinalExecutionOutcome, NearRpcPost } from './transfer.ts';

/** `signAndBroadcastNearActions` 入参（私钥只在本函数签名步骤内使用）。 */
interface NearSignBroadcastParams {
  rpcPost?: NearRpcPost;
  accountId?: unknown;
  publicKeyStr?: unknown;
  privateKeyStr?: unknown;
  receiverId?: unknown;
  actionsBytes?: NearBytesLike | null;
  actionCount?: number | string;
  explorerBase?: string;
  timeoutMs?: number;
}

/** 密钥操作的公共凭据字段。 */
interface NearKeyCreds {
  rpcPost?: NearRpcPost;
  accountId?: unknown;
  publicKeyStr?: unknown;
  privateKeyStr?: unknown;
  translate?: unknown;
  explorerBase?: string;
  assertFunds?: (() => Promise<unknown>) | null;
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
}: NearSignBroadcastParams = {}): Promise<{ txHash: string; explorerUrl: string; result: NearFinalExecutionOutcome }> {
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
  if (!akRes || akRes.error || !akRes.result || typeof (akRes.result as { nonce?: unknown }).nonce !== 'number') {
    throw new NearKeysError(
      'NEAR_ACCESS_KEY_MISSING',
      'NEAR account not activated or access key missing for the signing key'
    );
  }

  const blockHashBytes = base58Decode((akRes.result as { block_hash?: unknown }).block_hash as string);
  if (blockHashBytes.length !== 32) throw new NearKeysError('NEAR_BLOCK_HASH_INVALID', 'Invalid NEAR block hash length');

  const txBytes = concatBytes(
    encodeBorshString(accountId as string),
    encodeNearPublicKey(publicKeyStr as string),
    encodeU64LE(BigInt((akRes.result as { nonce?: unknown }).nonce as string | number | bigint) + 1n),
    encodeBorshString(receiverId as string),
    blockHashBytes,
    encodeU32LE(Number(actionCount) || 1),
    actionsBytes
  );
  const txHashBytes = await sha256Bytes(txBytes);
  const signature = await signEd25519(extractEd25519Seed(privateKeyStr as string), txHashBytes);
  const signedTx = concatBytes(txBytes, new Uint8Array([0]), signature); // 0 = ED25519 signature
  const expectedTxHash = base58Encode(txHashBytes);

  const result = await broadcastSignedNearTx({
    rpcPost,
    signedTxBase64: bytesToBase64(signedTx),
    txHash: expectedTxHash,
    signerId: accountId as string | null | undefined,
    timeoutMs
  });
  const txHash = ((result && result.transaction && result.transaction.hash) as string | undefined) || expectedTxHash;
  return { txHash, explorerUrl: txHash ? `${explorerBase}${txHash}` : '', result };
}

/** 新增完全权限密钥。`assertFunds` 由调用方注入（金额策略属于上层）。 */
/** `addNearAccessKey` 入参（`assertFunds` 由调用方注入）。 */
interface NearAddKeyParams extends NearKeyCreds {
  newPublicKeyStr?: unknown;
}

export async function addNearAccessKey({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  newPublicKeyStr,
  assertFunds = null,
  translate,
  explorerBase = NEAR_EXPLORER_TX
}: NearAddKeyParams = {}): Promise<{ txHash: string; explorerUrl: string }> {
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
/** `deleteNearAccessKey` 入参。 */
interface NearDeleteKeyParams extends NearKeyCreds {
  targetPublicKeyStr?: unknown;
  currentPublicKeys?: unknown;
  skipSafetyCheck?: boolean;
}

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
}: NearDeleteKeyParams = {}): Promise<{ txHash: string; explorerUrl: string }> {
  const target = String(targetPublicKeyStr || '').trim();
  const currentList = Array.isArray(currentPublicKeys) ? currentPublicKeys : [publicKeyStr];
  // 第一道：纯本地，未做任何网络请求前就拦住“删自己”。
  assertNearKeyRemovalSafe({ targetPublicKeyStr: target, currentPublicKeys: currentList, skipSafetyCheck, translate });

  let accessKeys: unknown[] = [];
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

/**
 * 换钥（add new key → 等新密钥上链可见 → 用**新密钥**删旧密钥）。
 * 顺序不可交换：新密钥未确认前绝不动旧密钥，否则用户可能永久失去账户。
 * `assertFunds` 由调用方注入（余额策略属于上层），在任何 RPC 之前执行。
 */
/** `rotateNearAccessKey` 入参（顺序：先加新钥、确认可见后再删旧钥）。 */
interface NearRotateKeyParams extends NearKeyCreds {
  newPublicKeyStr?: unknown;
  newPrivateKeyStr?: unknown;
  deleteOldKey?: boolean;
  attempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
}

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
}: NearRotateKeyParams = {}): Promise<{ addTxHash: string; deleteTxHash: string; rotatedPublicKey: string; previousPublicKey: string; explorerUrl: string }> {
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
      sayKeysText(translate, '缺少新密钥对', 'Missing new key pair for rotation')
    );
  }
  if (newPub === oldPub) {
    throw new NearKeysError(
      'NEAR_KEYS_ROTATE_SAME_KEY',
      sayKeysText(translate, '新密钥与当前密钥相同，无需更换', 'New key equals the current key; rotation skipped')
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
      sayKeysText(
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

// 过渡期桥接面：转发 v1.signer 载荷归一（mpc.mjs）、NEP-145 存储押金原语（storage.mjs）与质押会话（staking.mjs）。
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
} from './storage.ts';
export {
  NEAR_STAKE_GAS_RESERVE,
  NEAR_STAKE_STORAGE_DEPOSIT,
  executeNearStakeSession,
  runValidatorAction,
  toRawStakeUnits
} from './staking.ts';
export {
  NEAR_MPC_ECDSA_DIGEST_BYTES,
  NEAR_MPC_MAX_EDDSA_PAYLOAD_BYTES,
  NearMpcError,
  buildMpcSignRequest,
  decodeMpcSuccessValueJson,
  normalizeMpcDigest32,
  normalizeMpcEddsaPayload
} from './mpc.ts';
