// Chains 层 · NEAR 交易动作编码与签名广播（Action 构造 / access key nonce / Ed25519 签名 / broadcast_tx_commit）。
// 归属：Borsh action 形状、nonce+block_hash 事务头、签名位与广播回执属 NEAR 链语义。
// 不负责：余额与预算策略、用户文案（translate 注入）、钱包记录解析（由调用方整形凭据）。
// 私钥只在本模块的签名流程内出现，不写日志、不返回。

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
  encodeU128LE,
  extractEd25519Seed,
  sha256Bytes,
  signEd25519
} from './transfer.mjs';
import { buildAddKeyAction, buildDeleteAccountAction, buildDeleteKeyAction, isFullAccessPermission } from './keys.mjs';
import { NearAccountError, assertRpcPost, classifyNearRpcResponse, formatNearRpcError, say } from './errors.mjs';

// ==================== 访问密钥 / 种子 ====================

/**
 * 访问密钥查询：返回签名所需的 nonce / block_hash 与权限事实。
 * 确定性错误（账户未激活、密钥不存在）直接抛 NearAccountError，绝不重试。
 */
export async function queryNearAccessKey({ rpcPost, accountId, publicKeyStr, timeoutMs = 8000, translate } = {}) {
  assertRpcPost(rpcPost, translate);
  const acct = String(accountId || '').trim();
  const pub = String(publicKeyStr || '').trim();
  if (!acct || !pub) {
    throw new NearAccountError(
      'NEAR_ACCOUNT_PARAMS_MISSING',
      say(translate, '缺少 NEAR 账户签名参数', 'Missing NEAR account signing parameters')
    );
  }
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'ak',
      method: 'query',
      params: { request_type: 'view_access_key', finality: 'final', account_id: acct, public_key: pub }
    },
    timeoutMs
  );
  const classification = classifyNearRpcResponse(res);
  const key = res && res.result;
  if (!key || typeof key.nonce !== 'number' || typeof key.block_hash !== 'string') {
    throw new NearAccountError(
      'NEAR_ACCESS_KEY_MISSING',
      formatNearRpcError(
        res && res.error,
        say(translate, 'NEAR 账户未激活或访问密钥不存在', 'NEAR account not activated or access key missing')
      ),
      { kind: classification.kind, rpcError: res && res.error !== undefined ? res.error : null }
    );
  }
  return {
    nonce: key.nonce,
    blockHash: key.block_hash,
    permission: key.permission === undefined ? null : key.permission,
    isFullAccess: isFullAccessPermission(key.permission),
    // 账户不存在等确定性错误即便带了 result 也不会出现在这里；此处仅记录分类结果供调用方诊断。
    responseKind: classification.kind
  };
}

/** 私钥（hex 或 base58，可带 ed25519: 前缀）→ 32 字节种子十六进制。 */
export function nearSeedHex(privateKeyStr, { translate } = {}) {
  const raw = String(privateKeyStr || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return raw.toLowerCase();
  let bytes;
  try {
    bytes = base58Decode(raw.replace(/^ed25519:/, ''));
  } catch (_) {
    bytes = null;
  }
  if (!bytes || bytes.length < 32) {
    throw new NearAccountError('NEAR_PRIVATE_KEY_INVALID', say(translate, 'NEAR 私钥格式无效', 'Invalid NEAR private key'));
  }
  let hex = '';
  for (const b of bytes.slice(0, 32)) hex += b.toString(16).padStart(2, '0');
  return hex;
}

/** 公钥 → Borsh `PublicKey`（复用 transfer.mjs 的编码，含 secp256k1 分支）。 */
export function encodeNearPublicKeyBorsh(publicKeyStr) {
  return encodeNearPublicKey(publicKeyStr);
}

// ==================== Action 编码 ====================

/** Action::FunctionCall */
export function encodeFunctionCallAction({ methodName, argsJson = '{}', gas = '50000000000000', depositYocto = '0', translate } = {}) {
  if (!methodName) {
    throw new NearAccountError('NEAR_METHOD_REQUIRED', say(translate, '缺少合约调用方法名', 'Missing contract method name'));
  }
  const argsVal = argsJson === undefined || argsJson === null ? {} : argsJson;
  const argsBytes = new TextEncoder().encode(typeof argsVal === 'string' ? argsVal : JSON.stringify(argsVal));
  return concatBytes(
    new Uint8Array([2]), // Action::FunctionCall
    encodeBorshString(String(methodName)),
    encodeU32LE(argsBytes.length),
    argsBytes,
    encodeU64LE(gas),
    encodeU128LE(depositYocto)
  );
}

/** Action::Transfer（u128 yocto）。 */
export function encodeTransferAction(amountYocto) {
  const amount = BigInt(amountYocto);
  if (amount <= 0n) throw new NearAccountError('NEAR_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  return concatBytes(new Uint8Array([3]), encodeU128LE(amount));
}

/** Action::AddKey（FunctionCall 权限分支；FullAccess 交给 keys.mjs） */
function encodeFunctionCallPermissionAddKey({ body, receiverId, newPublicKeyStr }) {
  const perm = (body.accessKey && body.accessKey.permission) || body.permission || {};
  const fnPerm = perm.FunctionCall || perm.functionCall || perm;
  const allowanceStr = fnPerm.allowance !== undefined && fnPerm.allowance !== null ? String(fnPerm.allowance) : null;
  const allowanceBytes = allowanceStr !== null && BigInt(allowanceStr) > 0n
    ? concatBytes(new Uint8Array([1]), encodeU128LE(allowanceStr))
    : new Uint8Array([0]);
  const recvBytes = encodeBorshString(String(fnPerm.receiverId || fnPerm.receiver_id || receiverId));
  const methodNames = Array.isArray(fnPerm.methodNames || fnPerm.method_names)
    ? (fnPerm.methodNames || fnPerm.method_names)
    : [];
  const nameChunks = [encodeU32LE(methodNames.length)];
  for (const name of methodNames) nameChunks.push(encodeBorshString(String(name)));
  return concatBytes(
    new Uint8Array([5]), // Action::AddKey
    encodeNearPublicKey(newPublicKeyStr),
    encodeU64LE(0n),
    new Uint8Array([0]), // AccessKeyPermission::FunctionCall
    allowanceBytes,
    recvBytes,
    concatBytes(...nameChunks)
  );
}

function resolveActionKind(act) {
  const explicit = act && (act.type || act.kind);
  if (explicit) return String(explicit).toLowerCase();
  const flags = act || {};
  if (flags.functionCall) return 'functioncall';
  if (flags.transfer) return 'transfer';
  if (flags.addKey) return 'addkey';
  if (flags.deleteKey) return 'deletekey';
  if (flags.deleteAccount) return 'deleteaccount';
  if (flags.stake) return 'stake';
  return '';
}

/** NEAR 金额字符串 → yocto 字符串（24 位小数，超精度截断；非法输入按 0 处理与旧层一致）。 */
export function nearAmountToYoctoString(value) {
  const text = String(value === undefined || value === null ? '0' : value).trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return '0';
  const [whole, fraction = ''] = text.split('.');
  return (BigInt(whole) * 10n ** 24n + BigInt((fraction + '0'.repeat(24)).slice(0, 24))).toString();
}

/**
 * 批量 TransactionAction 编码（顺序即链上执行顺序）。
 * 与旧层逐分支一致：transfer / addkey / deletekey / deleteaccount / stake / createaccount / functionCall。
 */
export function encodeActionList(actions, { receiverId, defaultPublicKeyStr, translate } = {}) {
  const list = Array.isArray(actions) ? actions : [];
  if (list.length === 0) {
    throw new NearAccountError('NEAR_ACTIONS_REQUIRED', say(translate, 'NEAR 交易至少需要一个操作', 'NEAR transaction requires at least one operation'));
  }
  const encoded = [];
  for (const act of list) {
    const kind = resolveActionKind(act);
    const body = (act && (act.params || act.functionCall || act.transfer || act.addKey || act.deleteKey || act.deleteAccount || act.stake || act.createAccount || act)) || {};
    if (kind === 'transfer') {
      const yocto = body.deposit !== undefined || body.amountYocto !== undefined
        ? String(body.deposit === undefined ? body.amountYocto : body.deposit)
        : nearAmountToYoctoString(body.amountNear);
      encoded.push(concatBytes(new Uint8Array([3]), encodeU128LE(yocto)));
    } else if (kind === 'addkey') {
      const newPublicKeyStr = String(body.publicKey || body.newPublicKeyStr || '');
      const accessKey = body.accessKey || {};
      const perm = accessKey.permission === undefined ? body.permission : accessKey.permission;
      if (!perm || perm === 'FullAccess' || perm.FullAccess !== undefined || perm.fullAccess !== undefined) {
        encoded.push(buildAddKeyAction({ newPublicKeyStr, permission: 'FullAccess', translate }));
      } else {
        encoded.push(encodeFunctionCallPermissionAddKey({ body, receiverId, newPublicKeyStr }));
      }
    } else if (kind === 'deletekey') {
      encoded.push(buildDeleteKeyAction({ targetPublicKeyStr: String(body.publicKey || body.targetPublicKeyStr || '') }));
    } else if (kind === 'deleteaccount') {
      encoded.push(buildDeleteAccountAction({ beneficiaryId: body.beneficiaryId || body.beneficiary_id, translate }));
    } else if (kind === 'stake') {
      const stakeYocto = String(body.stake === undefined ? (body.deposit === undefined ? '0' : body.deposit) : body.stake);
      const stakePub = String(body.publicKey || defaultPublicKeyStr || '');
      encoded.push(concatBytes(new Uint8Array([4]), encodeU128LE(stakeYocto), encodeNearPublicKey(stakePub)));
    } else if (kind === 'createaccount') {
      encoded.push(new Uint8Array([0])); // Action::CreateAccount
    } else {
      const methodName = String(body.methodName || '');
      if (!methodName) {
        throw new NearAccountError('NEAR_ACTION_UNSUPPORTED', say(translate, '不支持的交易操作类型', 'Unsupported transaction operation'));
      }
      const argsVal = body.args !== undefined ? body.args : (body.argsJson || '{}');
      const argsBytes = argsVal instanceof Uint8Array
        ? argsVal
        : new TextEncoder().encode(typeof argsVal === 'string' ? argsVal : JSON.stringify(argsVal || {}));
      encoded.push(concatBytes(
        new Uint8Array([2]), // Action::FunctionCall
        encodeBorshString(methodName),
        encodeU32LE(argsBytes.length),
        argsBytes,
        encodeU64LE(String(body.gas || '50000000000000')),
        encodeU128LE(String(body.deposit || '0'))
      ));
    }
  }
  return { bytes: concatBytes(...encoded), count: encoded.length };
}

// ==================== 签名与广播（复用 transfer.mjs 的广播实现） ====================

/**
 * 构造并签名一个多 action 的 NEAR Transaction，然后交给 `broadcastSignedNearTx` 广播。
 * `signDigest(digestBytes, seedHex)` 是调用方注入的签名端口（钱包签名引擎）；缺省用 WebCrypto Ed25519。
 * 返回 { txHash, explorerUrl, successValueB64, result }；失败一律抛带 code 的错误。
 */
export async function sendNearActions({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  actionsBytes,
  actionCount = 1,
  signDigest = null,
  timeoutMs = 18000,
  explorerBase = NEAR_EXPLORER_TX,
  translate
} = {}) {
  assertRpcPost(rpcPost, translate);
  if (!accountId || !publicKeyStr || !privateKeyStr || !receiverId) {
    throw new NearAccountError('NEAR_TX_PARAMS_MISSING', say(translate, '缺少 NEAR 交易签名参数', 'Missing NEAR transaction signing parameters'));
  }
  if (!actionsBytes) {
    throw new NearAccountError('NEAR_ACTIONS_REQUIRED', say(translate, 'NEAR 交易至少需要一个操作', 'NEAR transaction requires at least one operation'));
  }

  const accessKey = await queryNearAccessKey({ rpcPost, accountId, publicKeyStr, translate });
  const blockHashBytes = base58Decode(accessKey.blockHash);
  if (blockHashBytes.length !== 32) {
    throw new NearAccountError('NEAR_BLOCK_HASH_INVALID', say(translate, 'NEAR 区块哈希无效', 'Invalid NEAR block hash length'));
  }

  const txBytes = concatBytes(
    encodeBorshString(String(accountId)),
    encodeNearPublicKey(publicKeyStr),
    encodeU64LE(BigInt(accessKey.nonce) + 1n),
    encodeBorshString(String(receiverId)),
    blockHashBytes,
    encodeU32LE(actionCount),
    actionsBytes
  );
  const txHashBytes = await sha256Bytes(txBytes);
  const signature = typeof signDigest === 'function'
    ? await signDigest(txHashBytes, nearSeedHex(privateKeyStr, { translate }))
    : await signEd25519(extractEd25519Seed(privateKeyStr), txHashBytes);
  const txHash = base58Encode(txHashBytes);
  const signedTxBase64 = bytesToBase64(concatBytes(txBytes, new Uint8Array([0]), signature));

  const result = await broadcastSignedNearTx({ rpcPost, signedTxBase64, txHash, signerId: accountId, timeoutMs });
  const status = result && result.status;
  const finalHash = (result && result.transaction && result.transaction.hash) || txHash;
  return {
    txHash: finalHash,
    explorerUrl: finalHash ? `${explorerBase}${finalHash}` : '',
    successValueB64: status && typeof status.SuccessValue === 'string' ? status.SuccessValue : null,
    result
  };
}

/**
 * `broadcast_tx_commit` 结果 → 完整的 FinalExecutionOutcome 形状（旧层批量 action 的返回值）。
 * 缺失字段一律补成「空值」而不是伪造成功：status 缺省用 SuccessValue（空串），hash 缺省用客户端算出的 txHash。
 */
export function shapeNearBatchOutcome({
  result = null,
  txHash = '',
  successValueB64 = null,
  signerId = '',
  receiverId = ''
} = {}) {
  const rawRes = result && typeof result === 'object' ? result : {};
  const txObj = rawRes.transaction && typeof rawRes.transaction === 'object' ? rawRes.transaction : {};
  return {
    ...rawRes,
    status: rawRes.status || { SuccessValue: successValueB64 || '' },
    transaction: {
      signer_id: signerId,
      receiver_id: receiverId,
      ...txObj,
      hash: txObj.hash || txHash || ''
    },
    receipts_outcome: Array.isArray(rawRes.receipts_outcome) ? rawRes.receipts_outcome : []
  };
}
