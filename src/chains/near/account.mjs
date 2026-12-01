// Chains 层 · NEAR 账户：RPC 响应分类、账户/合约视图查询整形、Borsh action 编码与签名广播。
// 设计要点：
// - 字节编码/签名/广播全部复用 transfer.mjs（同一份 Borsh/Ed25519/broadcast_tx_commit），本模块不写第二套；
// - 访问密钥 action 复用 keys.mjs 的构建器（同一份 Action 编码），仅 FunctionCall 权限的分支在本模块内编码；
// - 网络一律走注入的 `rpcPost`；不依赖 UI / Domain / 旧全局；
// - RPC 失败分类是本模块的**确定性契约**：账户不存在/方法不存在/合约执行错误属于确定性错误，绝不重试；
//   只有限流/超时/节点不可用才允许换节点重试（由调用方的 RPC 池执行，冷却时间也由本模块给出）；
// - 私钥只在本模块签名流程内出现，不写日志、不返回；用户文案由调用方注入 translate(zh, en)。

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
import {
  buildAddKeyAction,
  buildDeleteAccountAction,
  buildDeleteKeyAction,
  isFullAccessPermission
} from './keys.mjs';

export class NearAccountError extends Error {
  constructor(code, message, details = {}) {
    super(message || code);
    this.name = 'NearAccountError';
    this.code = code;
    this.details = details;
  }
}

const defaultTranslate = (zh, en) => String(en || zh || '');

function say(translate, zh, en) {
  const fn = typeof translate === 'function' ? translate : defaultTranslate;
  return fn(zh, en);
}

/**
 * 确定性 RPC 错误：账户/方法不存在、合约执行失败。请求重发也不会变好，
 * 所以**必须立即返回给调用方**（不换节点、不重试）。
 */
export const NEAR_RPC_DETERMINISTIC_ERROR_RE =
  /UNKNOWN_ACCOUNT|AccountDoesNotExist|MethodNotFound|ExecutionError|ContractExecutionError|HostError/i;

/** 可重试 RPC 错误：限流/超时/节点暂时不可用，换节点重试是安全的。 */
export const NEAR_RPC_RETRYABLE_ERROR_RE = /rate|limit|429|timeout|unavailable/i;

/** 重试冷却（毫秒）：与旧层 RPC 池的既有策略逐值一致。 */
export const NEAR_RPC_RETRY_AFTER_MS = Object.freeze({ retryable: 90_000, malformed: 30_000 });

/** RPC 错误对象无法 JSON 化时兜底为空串，避免分类函数抛错。 */
export function stringifyNearRpcError(error) {
  if (error === undefined || error === null) return '';
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch (_) {
    return String((error && error.message) || '');
  }
}

/**
 * 把一次 JSON-RPC 响应归类（纯函数、零网络、确定性）：
 * - result       → 成功，直接接受；
 * - deterministic→ 确定性错误，接受并把错误交给调用方（**不重试**）；
 * - retryable    → 限流/超时类，冷却 retryAfterMs 后换节点；
 * - unknown      → 其它错误，与旧层一致按“接受”处理（错误文案由调用方展示）；
 * - malformed    → 既无 result 也无 error，按短暂冷却重试。
 * 返回 { kind, accept, retryAfterMs, text }。
 */
export function classifyNearRpcResponse(response) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    return { kind: 'malformed', accept: false, retryAfterMs: NEAR_RPC_RETRY_AFTER_MS.malformed, text: '' };
  }
  if (response.result !== undefined) {
    return { kind: 'result', accept: true, retryAfterMs: null, text: '' };
  }
  if (response.error !== undefined) {
    const text = stringifyNearRpcError(response.error);
    if (NEAR_RPC_DETERMINISTIC_ERROR_RE.test(text)) {
      return { kind: 'deterministic', accept: true, retryAfterMs: null, text };
    }
    if (NEAR_RPC_RETRYABLE_ERROR_RE.test(text)) {
      return { kind: 'retryable', accept: false, retryAfterMs: NEAR_RPC_RETRY_AFTER_MS.retryable, text };
    }
    return { kind: 'unknown', accept: true, retryAfterMs: null, text };
  }
  return { kind: 'malformed', accept: false, retryAfterMs: NEAR_RPC_RETRY_AFTER_MS.malformed, text: '' };
}

/** 把 JSON-RPC error 整形为一句可展示文案（保留旧层 data/message 优先级）。 */
export function formatNearRpcError(errObj, fallbackMsg = '') {
  if (!errObj) return fallbackMsg;
  const raw = errObj.data !== undefined ? errObj.data : (errObj.message !== undefined ? errObj.message : errObj);
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    if (typeof raw.Failure === 'string') return raw.Failure;
    if (raw.TxExecutionError) return stringifyNearRpcError(raw.TxExecutionError);
    try {
      return JSON.stringify(raw);
    } catch (_) {
      return fallbackMsg;
    }
  }
  return fallbackMsg;
}

function assertRpcPost(rpcPost, translate) {
  if (typeof rpcPost !== 'function') {
    throw new NearAccountError(
      'NEAR_RPC_REQUIRED',
      say(translate, 'NEAR 节点请求不可用', 'NEAR RPC is required')
    );
  }
}

// ==================== 视图查询（call_function / view_account / view_access_key） ====================

/**
 * 合约只读调用：解码 `result.result` 的 JSON。查询失败返回 null（与旧层一致，由调用方决定回退）。
 */
export async function viewNearContractCall(params = {}) {
  const snapshot = await viewNearContractCallSnapshot(params);
  return snapshot.fetched ? snapshot.value : null;
}

/**
 * 同上，但保留「是否拿到响应」：`{ fetched, value }`。
 * 调用方需要区分「确认未注册（value = null）」与「查询失败（fetched = false）」时用这个。
 */
async function viewNearContractCallSnapshot({
  rpcPost,
  contractId,
  methodName,
  args = {},
  timeoutMs = 5000,
  signal = null
} = {}) {
  assertRpcPost(rpcPost);
  const cid = String(contractId || '').trim();
  if (!cid || !methodName) return { fetched: false, value: null };
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: `${cid}-${methodName}`,
      method: 'query',
      params: {
        request_type: 'call_function',
        finality: 'final',
        account_id: cid,
        method_name: methodName,
        args_base64: bytesToBase64(new TextEncoder().encode(JSON.stringify(args)))
      }
    },
    timeoutMs,
    signal
  ).catch(() => null);
  const bytes = res && res.result && res.result.result;
  if (!Array.isArray(bytes)) return { fetched: false, value: null };
  try {
    return { fetched: true, value: JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))) };
  } catch (_) {
    return { fetched: false, value: null };
  }
}

/**
 * 访问密钥查询：返回签名所需的 nonce / block_hash 与权限事实。
 * 确定性错误（账户未激活、密钥不存在）直接抛 NearAccountError，绝不重试。
 */
export async function queryNearAccessKey({
  rpcPost,
  accountId,
  publicKeyStr,
  timeoutMs = 8000,
  translate
} = {}) {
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
      params: {
        request_type: 'view_access_key',
        finality: 'final',
        account_id: acct,
        public_key: pub
      }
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

/**
 * 账户信息查询与整形：把链上 `view_account` 结果转成结构事实（金额、存储、代码哈希）。
 * 账户不存在（确定性错误）返回 null，调用方据此走“未激活”分支；其它失败照常抛出。
 */
export async function queryNearAccount({ rpcPost, accountId, timeoutMs = 8000, translate } = {}) {
  assertRpcPost(rpcPost, translate);
  const acct = String(accountId || '').trim();
  if (!acct) {
    throw new NearAccountError(
      'NEAR_ACCOUNT_ID_REQUIRED',
      say(translate, '缺少 NEAR 账户 ID', 'Missing NEAR account ID')
    );
  }
  const res = await rpcPost(
    {
      jsonrpc: '2.0',
      id: 'account',
      method: 'query',
      params: { request_type: 'view_account', finality: 'final', account_id: acct }
    },
    timeoutMs
  );
  const classification = classifyNearRpcResponse(res);
  const account = res && res.result;
  if (!account || account.amount === undefined) {
    if (classification.kind === 'deterministic') return null;
    throw new NearAccountError(
      'NEAR_ACCOUNT_QUERY_FAILED',
      formatNearRpcError(
        res && res.error,
        say(translate, 'NEAR 账户信息查询失败', 'NEAR account query failed')
      ),
      { kind: classification.kind }
    );
  }
  return summarizeNearAccount({ accountId: acct, account });
}

/** `view_account` 结果 → 结构事实（不做任何展示文案）。 */
export function summarizeNearAccount({ accountId, account } = {}) {
  const src = account && typeof account === 'object' ? account : {};
  const amountYocto = String(src.amount === undefined ? '0' : src.amount);
  let amountNear = null;
  if (/^\d+$/.test(amountYocto)) {
    const whole = BigInt(amountYocto) / 10n ** 24n;
    const frac = (BigInt(amountYocto) % 10n ** 24n).toString().padStart(24, '0');
    amountNear = Number(`${whole}.${frac}`);
  }
  return {
    accountId: String(accountId || ''),
    amountYocto,
    amountNear,
    storageUsage: src.storage_usage === undefined ? null : Number(src.storage_usage),
    storagePaidYocto: src.storage_paid === undefined ? null : String(src.storage_paid),
    codeHash: src.code_hash === undefined ? '' : String(src.code_hash),
    blockHeight: src.block_height === undefined ? null : Number(src.block_height),
    blockHash: src.block_hash === undefined ? '' : String(src.block_hash)
  };
}

/** NEP-141 余额（原始最小单位字符串）；查询失败返回 null。 */
export async function queryNearFtBalance({ rpcPost, contractId, accountId } = {}) {
  const raw = await viewNearContractCall({
    rpcPost,
    contractId,
    methodName: 'ft_balance_of',
    args: { account_id: String(accountId || '').trim() }
  });
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  return /^\d+$/.test(text) ? text : null;
}

/** `storage_balance_of` 查询整形：`fetched` 区分「查询失败」与「确认未注册」，两者不能混用。 */
export async function queryNearStorageBalance({ rpcPost, contractId, accountId, timeoutMs = 5000 } = {}) {
  const res = await viewNearContractCallSnapshot({
    rpcPost,
    contractId,
    methodName: 'storage_balance_of',
    args: { account_id: String(accountId || '').trim() },
    timeoutMs
  });
  if (!res.fetched) return { fetched: false, registered: false, total: null, available: null };
  const raw = res.value;
  if (raw === null || typeof raw !== 'object') return { fetched: true, registered: false, total: null, available: null };
  const text = String(raw.total === undefined || raw.total === null ? '0' : raw.total);
  const registered = /^\d+$/.test(text) && BigInt(text) > 0n;
  return { fetched: true, registered, total: raw.total === undefined ? null : raw.total, available: raw.available === undefined ? null : raw.available };
}

/** 代币存储押金下限（yocto 字符串）；查不到返回 null。兼容 bounds.min 与 min/minimum 两种返回。 */
export async function queryNearStorageMinimum({ rpcPost, contractId, methodName = 'storage_minimum_balance' } = {}) {
  const raw = await viewNearContractCall({ rpcPost, contractId, methodName, args: {} });
  const scalar = raw && typeof raw === 'object'
    ? (raw.min !== undefined ? raw.min : (raw.minimum !== undefined ? raw.minimum : null))
    : raw;
  if (scalar === null || scalar === undefined || !/^\d+$/.test(String(scalar))) return null;
  return String(scalar);
}

// ==================== 钱包凭据整形 ====================

/**
 * 钱包记录 → NEAR 签名凭据。
 * 命名账户优先，其次 discoveredNearAccounts 里的非隐式账户，最后 nearAddress（可能是 64 位隐式地址）。
 */
export function shapeNearSignerCredentials(wallet) {
  if (!wallet) return { accountId: '', publicKeyStr: '', privateKeyStr: '' };
  const discoveredNamed = Array.isArray(wallet.discoveredNearAccounts)
    ? wallet.discoveredNearAccounts.find((a) => a && !/^[0-9a-f]{64}$/i.test(String(a).trim()))
    : '';
  return {
    accountId: String(wallet.nearNamedAccount || discoveredNamed || wallet.nearAddress || '').trim(),
    publicKeyStr: String(wallet.nearPublicKey || '').trim(),
    privateKeyStr: String(wallet.nearPrivateKey || '').trim()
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
    throw new NearAccountError(
      'NEAR_PRIVATE_KEY_INVALID',
      say(translate, 'NEAR 私钥格式无效', 'Invalid NEAR private key')
    );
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
export function encodeFunctionCallAction({
  methodName,
  argsJson = '{}',
  gas = '50000000000000',
  depositYocto = '0',
  translate
} = {}) {
  if (!methodName) {
    throw new NearAccountError(
      'NEAR_METHOD_REQUIRED',
      say(translate, '缺少合约调用方法名', 'Missing contract method name')
    );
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
    throw new NearAccountError(
      'NEAR_ACTIONS_REQUIRED',
      say(translate, 'NEAR 交易至少需要一个操作', 'NEAR transaction requires at least one operation')
    );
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
      encoded.push(concatBytes(
        new Uint8Array([4]), // Action::Stake
        encodeU128LE(stakeYocto),
        encodeNearPublicKey(stakePub)
      ));
    } else if (kind === 'createaccount') {
      encoded.push(new Uint8Array([0])); // Action::CreateAccount
    } else {
      const methodName = String(body.methodName || '');
      if (!methodName) {
        throw new NearAccountError(
          'NEAR_ACTION_UNSUPPORTED',
          say(translate, '不支持的交易操作类型', 'Unsupported transaction operation')
        );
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
    throw new NearAccountError(
      'NEAR_TX_PARAMS_MISSING',
      say(translate, '缺少 NEAR 交易签名参数', 'Missing NEAR transaction signing parameters')
    );
  }
  if (!actionsBytes) {
    throw new NearAccountError(
      'NEAR_ACTIONS_REQUIRED',
      say(translate, 'NEAR 交易至少需要一个操作', 'NEAR transaction requires at least one operation')
    );
  }

  const accessKey = await queryNearAccessKey({ rpcPost, accountId, publicKeyStr, translate });
  const blockHashBytes = base58Decode(accessKey.blockHash);
  if (blockHashBytes.length !== 32) {
    throw new NearAccountError(
      'NEAR_BLOCK_HASH_INVALID',
      say(translate, 'NEAR 区块哈希无效', 'Invalid NEAR block hash length')
    );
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
