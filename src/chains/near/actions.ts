// Chains 层 · NEAR 交易动作编码与签名广播（Action 构造 / access key nonce / Ed25519 签名 / broadcast_tx_commit）。
// 归属：Borsh action 形状、nonce+block_hash 事务头、签名位与广播回执属 NEAR 链语义。
// 不负责：余额与预算策略、用户文案（translate 注入）、钱包记录解析（由调用方整形凭据）。
// 私钥只在本模块的签名流程内出现，不写日志、不返回。
//
// 类型口径（迁移自 actions.mjs，交易字节与函数名零变化）：
// - `NearAction` 描述批量 action 的载荷，按运行时 kind 取子集，编码顺序与旧实现逐分支一致；
// - `AccessKey` / `NearTxResult` / `NearBatchOutcome` 是调用方（account / tx-exec / Domain）共用的出口类型。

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
} from './transfer.ts';
import type {
  NearAmountInput,
  NearBytes,
  NearBytesLike,
  NearFinalExecutionOutcome,
  NearRpcPost,
  NearTranslate
} from './transfer.ts';
import { buildAddKeyAction, buildDeleteAccountAction, buildDeleteKeyAction, isFullAccessPermission } from './keys.mjs';

// keys.mjs 是未迁移的 JS 叶子：默认值解构只能推断出部分字段，这里显式收窄入参形状（运行时不变）。
const addKeyAction = buildAddKeyAction as unknown as (params: {
  newPublicKeyStr: string;
  permission?: string;
  translate?: NearTranslate;
}) => NearBytesLike;
const deleteKeyAction = buildDeleteKeyAction as unknown as (params: { targetPublicKeyStr: string }) => NearBytesLike;
const deleteAccountAction = buildDeleteAccountAction as unknown as (params: {
  beneficiaryId?: string;
  translate?: NearTranslate;
}) => NearBytesLike;
import { NearAccountError, assertRpcPost, classifyNearRpcResponse, formatNearRpcError, say } from './errors.mjs';

/** unknown → 普通对象视图（RPC 结果收窄入口，不改写任何字段）。 */
function asNearRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}


/** 注入的签名端口（钱包签名引擎）：digest + 32 字节种子 → 64 字节签名。 */
export type NearSignDigest = (digestBytes: NearBytes, seedHex: string) => Promise<NearBytes> | NearBytes;

/** 访问密钥查询结果：签名所需的 nonce / block_hash 与权限事实。 */
export interface AccessKey {
  nonce: number;
  blockHash: string;
  permission: unknown;
  isFullAccess: boolean;
  /** 分类结果（result / deterministic / retryable / unknown / malformed），供调用方诊断。 */
  responseKind: string;
}

/** FunctionCall 权限（AddKey 的 FunctionCall 分支）。 */
export interface NearFunctionCallPermission {
  allowance?: NearAmountInput;
  receiverId?: string;
  receiver_id?: string;
  methodNames?: string[];
  method_names?: string[];
  [field: string]: unknown;
}

/** AddKey 的权限载荷：FullAccess 或 FunctionCall 两种写法（旧层兼容 PascalCase / camelCase）。 */
export interface NearActionPermission {
  FunctionCall?: NearFunctionCallPermission;
  functionCall?: NearFunctionCallPermission;
  FullAccess?: unknown;
  fullAccess?: unknown;
  allowance?: NearAmountInput;
  receiverId?: string;
  receiver_id?: string;
  methodNames?: string[];
  method_names?: string[];
  [field: string]: unknown;
}

/** AddKey action 的 accessKey 容器。 */
export interface NearActionAccessKey {
  permission?: NearActionPermission | string;
  [field: string]: unknown;
}

/** 单个 action 的载荷（按 kind 取用其中的字段，未用到的字段被忽略）。 */
export interface NearActionBody {
  deposit?: NearAmountInput;
  amountYocto?: NearAmountInput;
  amountNear?: NearAmountInput;
  methodName?: string;
  args?: string | Uint8Array | Record<string, unknown> | null;
  argsJson?: string | Record<string, unknown> | null;
  gas?: NearAmountInput;
  publicKey?: string;
  newPublicKeyStr?: string;
  targetPublicKeyStr?: string;
  accessKey?: NearActionAccessKey;
  permission?: NearActionPermission | string;
  beneficiaryId?: string;
  beneficiary_id?: string;
  /** stake 金额；批量描述符的 `stake` 标志位也可能落在这里（旧层行为：一律 String() 后编码）。 */
  stake?: NearAmountInput | NearActionBody;
  createAccount?: unknown;
}

/** 批量 action 描述符（`type`/`kind` 显式指定，或靠 functionCall/transfer/... 标志推断）。 */
export interface NearAction {
  type?: string;
  kind?: string;
  params?: NearActionBody;
  functionCall?: NearActionBody;
  transfer?: NearActionBody;
  addKey?: NearActionBody;
  deleteKey?: NearActionBody;
  deleteAccount?: NearActionBody;
  stake?: NearActionBody;
  createAccount?: NearActionBody;
}

/** 编码后的 action 列表：字节 + 数量（Transaction 头的 actionCount）。 */
export interface NearEncodedActionList {
  bytes: NearBytes;
  count: number;
}

/** `encodeActionList` 选项。 */
export interface NearActionListOptions {
  receiverId?: string | null;
  defaultPublicKeyStr?: string | null;
  translate?: NearTranslate;
}

/** `sendNearActions` 的成功结果。 */
export interface NearTxResult {
  txHash: string;
  explorerUrl: string;
  successValueB64: string | null;
  result: NearFinalExecutionOutcome;
}

/** `sendNearActions` 入参。 */
export interface NearSendActionsParams {
  rpcPost?: NearRpcPost;
  accountId?: string | null;
  publicKeyStr?: string | null;
  privateKeyStr?: string | null;
  receiverId?: string | null;
  actionsBytes?: NearBytesLike | null;
  actionCount?: number;
  signDigest?: NearSignDigest | null;
  timeoutMs?: number;
  explorerBase?: string;
  translate?: NearTranslate;
}

/** `shapeNearBatchOutcome` 入参。 */
export interface NearBatchOutcomeParams {
  result?: NearFinalExecutionOutcome | null;
  txHash?: string;
  successValueB64?: string | null;
  signerId?: string;
  receiverId?: string;
}

/** 批量 action 的 FinalExecutionOutcome 形状（缺失字段补空值，绝不伪造成功）。 */
export interface NearBatchOutcome {
  status: Record<string, unknown>;
  transaction: { signer_id: string; receiver_id: string; hash: string; [field: string]: unknown };
  receipts_outcome: unknown[];
  [field: string]: unknown;
}

// ==================== 访问密钥 / 种子 ====================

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
}: {
  rpcPost?: NearRpcPost;
  accountId?: string | null;
  publicKeyStr?: string | null;
  timeoutMs?: number;
  translate?: NearTranslate;
} = {}): Promise<AccessKey> {
  assertRpcPost(rpcPost, translate);
  const acct = String(accountId || '').trim();
  const pub = String(publicKeyStr || '').trim();
  if (!acct || !pub) {
    throw new NearAccountError(
      'NEAR_ACCOUNT_PARAMS_MISSING',
      say(translate, '缺少 NEAR 账户签名参数', 'Missing NEAR account signing parameters')
    );
  }
  const post = rpcPost as NearRpcPost;
  const res = await post(
    {
      jsonrpc: '2.0',
      id: 'ak',
      method: 'query',
      params: { request_type: 'view_access_key', finality: 'final', account_id: acct, public_key: pub }
    },
    timeoutMs
  );
  const classification = classifyNearRpcResponse(res);
  const key = asNearRecord(res && res.result);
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
export function nearSeedHex(privateKeyStr: string | null | undefined, { translate }: { translate?: NearTranslate } = {}): string {
  const raw = String(privateKeyStr || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return raw.toLowerCase();
  let bytes: NearBytes | null;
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

/** 公钥 → Borsh `PublicKey`（复用 transfer.ts 的编码，含 secp256k1 分支）。 */
export function encodeNearPublicKeyBorsh(publicKeyStr: string | null | undefined): NearBytes {
  return encodeNearPublicKey(publicKeyStr);
}

// ==================== Action 编码 ====================

/** `encodeFunctionCallAction` 入参。 */
export interface NearFunctionCallActionParams {
  methodName?: string | null;
  argsJson?: string | Record<string, unknown> | null;
  gas?: NearAmountInput;
  depositYocto?: NearAmountInput;
  translate?: NearTranslate;
}

/** Action::FunctionCall */
export function encodeFunctionCallAction({
  methodName,
  argsJson = '{}',
  gas = '50000000000000',
  depositYocto = '0',
  translate
}: NearFunctionCallActionParams = {}): NearBytes {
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
export function encodeTransferAction(amountYocto: NearAmountInput): NearBytes {
  const amount = BigInt(amountYocto);
  if (amount <= 0n) throw new NearAccountError('NEAR_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  return concatBytes(new Uint8Array([3]), encodeU128LE(amount));
}

/** Action::AddKey（FunctionCall 权限分支；FullAccess 交给 keys.mjs） */
function encodeFunctionCallPermissionAddKey({
  body,
  receiverId,
  newPublicKeyStr
}: {
  body: NearActionBody;
  receiverId?: string | null;
  newPublicKeyStr: string;
}): NearBytes {
  const rawPerm = (body.accessKey && body.accessKey.permission) || body.permission || {};
  const perm: NearActionPermission = typeof rawPerm === 'object' ? rawPerm : {};
  const fnPerm = perm.FunctionCall || perm.functionCall || perm;
  const allowanceStr = fnPerm.allowance !== undefined && fnPerm.allowance !== null ? String(fnPerm.allowance) : null;
  const allowanceBytes = allowanceStr !== null && BigInt(allowanceStr) > 0n
    ? concatBytes(new Uint8Array([1]), encodeU128LE(allowanceStr))
    : new Uint8Array([0]);
  const recvBytes = encodeBorshString(String(fnPerm.receiverId || fnPerm.receiver_id || receiverId));
  const methodNames = Array.isArray(fnPerm.methodNames || fnPerm.method_names)
    ? (fnPerm.methodNames || fnPerm.method_names) as string[]
    : [];
  const nameChunks: NearBytesLike[] = [encodeU32LE(methodNames.length)];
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

function resolveActionKind(act: NearAction | null | undefined): string {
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
export function nearAmountToYoctoString(value: NearAmountInput | null | undefined): string {
  const text = String(value === undefined || value === null ? '0' : value).trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return '0';
  const [whole, fraction = ''] = text.split('.');
  return (BigInt(whole) * 10n ** 24n + BigInt((fraction + '0'.repeat(24)).slice(0, 24))).toString();
}

/**
 * 批量 TransactionAction 编码（顺序即链上执行顺序）。
 * 与旧层逐分支一致：transfer / addkey / deletekey / deleteaccount / stake / createaccount / functionCall。
 */
export function encodeActionList(
  actions: NearAction[] | null | undefined,
  { receiverId, defaultPublicKeyStr, translate }: NearActionListOptions = {}
): NearEncodedActionList {
  const list = Array.isArray(actions) ? actions : [];
  if (list.length === 0) {
    throw new NearAccountError('NEAR_ACTIONS_REQUIRED', say(translate, 'NEAR 交易至少需要一个操作', 'NEAR transaction requires at least one operation'));
  }
  const encoded: NearBytesLike[] = [];
  for (const act of list) {
    const kind = resolveActionKind(act);
    const body: NearActionBody = (act && (act.params || act.functionCall || act.transfer || act.addKey || act.deleteKey || act.deleteAccount || act.stake || act.createAccount || act)) || {};
    if (kind === 'transfer') {
      const yocto = body.deposit !== undefined || body.amountYocto !== undefined
        ? String(body.deposit === undefined ? body.amountYocto : body.deposit)
        : nearAmountToYoctoString(body.amountNear);
      encoded.push(concatBytes(new Uint8Array([3]), encodeU128LE(yocto)));
    } else if (kind === 'addkey') {
      const newPublicKeyStr = String(body.publicKey || body.newPublicKeyStr || '');
      const accessKey: NearActionAccessKey = body.accessKey || {};
      const perm = accessKey.permission === undefined ? body.permission : accessKey.permission;
      if (!perm || perm === 'FullAccess' || (typeof perm === 'object' && (perm.FullAccess !== undefined || perm.fullAccess !== undefined))) {
        encoded.push(addKeyAction({ newPublicKeyStr, permission: 'FullAccess', translate }));
      } else {
        encoded.push(encodeFunctionCallPermissionAddKey({ body, receiverId, newPublicKeyStr }));
      }
    } else if (kind === 'deletekey') {
      encoded.push(deleteKeyAction({ targetPublicKeyStr: String(body.publicKey || body.targetPublicKeyStr || '') }));
    } else if (kind === 'deleteaccount') {
      encoded.push(deleteAccountAction({ beneficiaryId: body.beneficiaryId || body.beneficiary_id, translate }));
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

// ==================== 签名与广播（复用 transfer.ts 的广播实现） ====================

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
}: NearSendActionsParams = {}): Promise<NearTxResult> {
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

  const result = await broadcastSignedNearTx({ rpcPost, signedTxBase64, txHash, signerId: String(accountId), timeoutMs });
  const status = result && result.status;
  const txMeta = result && result.transaction;
  // 旧层语义：回执 hash 只要为真值就用它，否则退回本地算出的 txHash。
  const finalHash = ((txMeta && txMeta.hash) as string) || txHash;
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
}: NearBatchOutcomeParams = {}): NearBatchOutcome {
  const rawRes: NearFinalExecutionOutcome = result && typeof result === 'object' ? result : {};
  const txObj: Record<string, unknown> = rawRes.transaction && typeof rawRes.transaction === 'object' ? rawRes.transaction : {};
  const hashValue = txObj.hash as string | undefined;
  return {
    ...rawRes,
    status: rawRes.status || { SuccessValue: successValueB64 || '' },
    transaction: {
      signer_id: signerId,
      receiver_id: receiverId,
      ...txObj,
      hash: hashValue || txHash || ''
    },
    receipts_outcome: Array.isArray(rawRes.receipts_outcome) ? rawRes.receipts_outcome : []
  };
}
