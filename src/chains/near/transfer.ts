// Chains 层 · NEAR 原生转账：Borsh 构建、Ed25519 签名、广播与回执检查。
// 只依赖 WebCrypto 与注入的 RPC；不依赖 UI / Domain / 旧全局。
//
// 类型口径（迁移自 transfer.mjs，逻辑与字节零变化）：
// - 金额一律 `NearAmountInput`（十进制 string / number / bigint），统一交给 BigInt 解析；
// - 字节一律 `Uint8Array`，拼接入口额外接受 number[]（`NearBytesLike`）；
// - RPC 边界用 `NearRpcPost` / `NearRpcResponse` 描述，`result` 形状随 method 变化，由调用方收窄。

/** 本层字节口径：以 ArrayBuffer 为底的 Uint8Array（WebCrypto BufferSource 兼容）。 */
export type NearBytes = Uint8Array<ArrayBuffer>;

/** 字节输入：Uint8Array 或普通字节数组（部分调用方传 number[]）。 */
export type NearBytesLike = NearBytes | ArrayLike<number>;

/** 最小单位金额输入（十进制字符串 / number / bigint，统一交给 BigInt 解析）。 */
export type NearAmountInput = string | number | bigint;

/** 用户文案注入端口：本层不维护词典，文案由调用方翻译。 */
export type NearTranslate = (zh: string, en: string) => string;

/** JSON-RPC 错误体（各节点字段不统一，只承诺可选 message）。 */
export interface NearRpcErrorLike {
  message?: unknown;
  data?: unknown;
  [field: string]: unknown;
}

/** JSON-RPC 响应（result 形状随 method 变化，由调用方按需收窄）。 */
export interface NearRpcResponse {
  jsonrpc?: string;
  id?: unknown;
  result?: unknown;
  error?: NearRpcErrorLike | null;
  [field: string]: unknown;
}

/** JSON-RPC 请求体（params 允许对象，批量 / 广播方法为数组）。 */
export interface NearJsonRpcRequest {
  jsonrpc: string;
  id: string;
  method: string;
  params: unknown;
}

/** 注入的 NEAR RPC 端口（Infra RPC 池 / 测试桩）。 */
export type NearRpcPost = (
  payload: NearJsonRpcRequest,
  timeoutMs?: number,
  signal?: AbortSignal | null
) => Promise<NearRpcResponse | null>;

/** 链上终态回执里本模块读取的字段（其余字段原样透传）。 */
export interface NearFinalExecutionOutcome {
  status?: Record<string, unknown>;
  transaction?: Record<string, unknown>;
  receipts_outcome?: unknown[];
  [field: string]: unknown;
}

/** 签名并编码后的 NEAR 交易（本地构造产物，尚未广播）。 */
export interface NearSignedTransferTx {
  txBytes: NearBytes;
  txHashBytes: NearBytes;
  txHash: string;
  signedTxBase64: string;
}

/** `buildSignedNearTransferTx` 入参。 */
export interface NearSignedTransferParams {
  accountId?: string | null;
  publicKeyStr?: string | null;
  privateKeyStr?: string | null;
  receiverId?: string | null;
  nonce?: number | string | bigint;
  blockHash?: string | null;
  amountYocto?: NearAmountInput;
}

/** 广播成功后的转账结果。 */
export interface NearSentTransferResult {
  txHash: string;
  explorerUrl: string;
  result?: NearFinalExecutionOutcome;
}

/** `broadcastSignedNearTx` 入参。 */
export interface NearBroadcastParams {
  rpcPost?: NearRpcPost;
  signedTxBase64?: string | null;
  txHash?: string | null;
  signerId?: string | null;
  timeoutMs?: number;
}

/** NEAR 原生转账适配器（Chains → Domain 的唯一出口面）。 */
export interface NearTransferAdapter {
  chain: 'near';
  sendTransfer: (args: {
    accountId?: string | null;
    publicKeyStr?: string | null;
    privateKeyStr?: string | null;
    receiverId?: string | null;
    amountNear?: NearAmountInput | null;
  }) => Promise<NearSentTransferResult>;
}

export const NEAR_EXPLORER_TX = 'https://nearblocks.io/txns/';
const ED25519_PKCS8_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70,
  0x04, 0x22, 0x04, 0x20
]);
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map<string, bigint>(
  [...BASE58_ALPHABET].map((c, i): [string, bigint] => [c, BigInt(i)])
);

export class NearTransferError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'NearTransferError';
    this.code = code;
  }
}

/** unknown → 普通对象视图（RPC 结果收窄的唯一入口，不改写任何字段）。 */
function asNearRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

export function concatBytes(...parts: (NearBytesLike | null | undefined | false)[]): NearBytes {
  const arrays = parts
    .filter(Boolean)
    .map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p as NearBytesLike)));
  const total = arrays.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of arrays) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function encodeU32LE(value: number | string | bigint): NearBytes {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, Number(value), true);
  return out;
}

export function encodeU64LE(value: number | string | bigint): NearBytes {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value), true);
  return out;
}

export function encodeU128LE(value: NearAmountInput): NearBytes {
  let n = BigInt(value);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  if (n !== 0n) throw new NearTransferError('NEAR_AMOUNT_OVERFLOW', 'NEAR amount exceeds u128');
  return out;
}

export function encodeBorshString(value: string | number | bigint | null | undefined): NearBytes {
  const bytes = new TextEncoder().encode(String(value || ''));
  return concatBytes(encodeU32LE(bytes.length), bytes);
}

export function base58Decode(value: string | null | undefined): NearBytes {
  const text = String(value || '');
  if (!text) return new Uint8Array(0);
  let n = 0n;
  for (const ch of text) {
    const digit = BASE58_MAP.get(ch);
    if (digit === undefined) throw new NearTransferError('NEAR_BASE58_INVALID', 'Invalid base58 string');
    n = n * 58n + digit;
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.push(Number(n & 0xffn));
    n >>= 8n;
  }
  let leadingZeros = 0;
  while (leadingZeros < text.length && text[leadingZeros] === '1') leadingZeros += 1;
  return Uint8Array.from([...new Array(leadingZeros).fill(0), ...bytes.reverse()]);
}

export function base58Encode(bytes: NearBytesLike | null | undefined): string {
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || []);
  let zeros = 0;
  while (zeros < input.length && input[zeros] === 0) zeros += 1;
  let n = 0n;
  for (let i = zeros; i < input.length; i += 1) n = n * 256n + BigInt(input[i]);
  let out = '';
  while (n > 0n) {
    out = BASE58_ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  return '1'.repeat(zeros) + out;
}

export function encodeNearPublicKey(publicKeyStr: string | null | undefined): NearBytes {
  const raw = String(publicKeyStr || '').trim();
  if (raw.startsWith('secp256k1:')) {
    const pub = base58Decode(raw.slice('secp256k1:'.length));
    if (pub.length !== 64) throw new NearTransferError('NEAR_PUBLIC_KEY_INVALID', 'Invalid secp256k1 public key length');
    return concatBytes(new Uint8Array([1]), pub);
  }
  const pub = base58Decode(raw.replace(/^ed25519:/, ''));
  if (pub.length !== 32) throw new NearTransferError('NEAR_PUBLIC_KEY_INVALID', 'Invalid ed25519 public key length');
  return concatBytes(new Uint8Array([0]), pub);
}

export function extractEd25519Seed(privateKeyStr: string | null | undefined): NearBytes {
  const raw = String(privateKeyStr || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    const pairs = raw.match(/../g) as RegExpMatchArray;
    return Uint8Array.from(pairs.map((h) => parseInt(h, 16)));
  }
  const bytes = base58Decode(raw.replace(/^ed25519:/, ''));
  if (bytes.length < 32) throw new NearTransferError('NEAR_PRIVATE_KEY_INVALID', 'Invalid NEAR private key');
  return bytes.slice(0, 32);
}

export function parseNearAmountToYocto(value: NearAmountInput | null | undefined): bigint {
  const text = String(value ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new NearTransferError('NEAR_AMOUNT_INVALID', 'Enter a valid NEAR amount');
  }
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > 24) {
    throw new NearTransferError('NEAR_AMOUNT_PRECISION', 'NEAR amount supports at most 24 decimals');
  }
  const yocto = BigInt(whole) * 10n ** 24n + BigInt((fraction + '0'.repeat(24)).slice(0, 24));
  if (yocto <= 0n) throw new NearTransferError('NEAR_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  return yocto;
}

export async function sha256Bytes(bytes: NearBytes | ArrayBuffer): Promise<NearBytes> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

export async function signEd25519(seed: NearBytesLike, message: NearBytes): Promise<NearBytes> {
  const seedBytes = seed instanceof Uint8Array ? seed : Uint8Array.from(seed);
  if (seedBytes.length !== 32) throw new NearTransferError('NEAR_SEED_INVALID', 'Ed25519 seed must be 32 bytes');
  const key = await crypto.subtle.importKey(
    'pkcs8',
    concatBytes(ED25519_PKCS8_PREFIX, seedBytes),
    { name: 'Ed25519' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('Ed25519', key, message));
}

export function bytesToBase64(bytes: NearBytesLike | null | undefined): string {
  let binary = '';
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || []);
  for (let i = 0; i < input.length; i += 1) binary += String.fromCharCode(input[i]);
  return btoa(binary);
}

export async function buildSignedNearTransferTx({
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  nonce,
  blockHash,
  amountYocto
}: NearSignedTransferParams = {}): Promise<NearSignedTransferTx> {
  if (!accountId || !publicKeyStr || !privateKeyStr || !receiverId) {
    throw new NearTransferError('NEAR_TX_PARAMS_MISSING', 'Missing NEAR transaction signing parameters');
  }
  const blockHashBytes = base58Decode(blockHash);
  if (blockHashBytes.length !== 32) throw new NearTransferError('NEAR_BLOCK_HASH_INVALID', 'Invalid NEAR block hash length');
  const yocto = BigInt(amountYocto as NearAmountInput);
  if (yocto <= 0n) throw new NearTransferError('NEAR_AMOUNT_TOO_SMALL', 'Transfer amount too small');

  const actions = concatBytes(
    new Uint8Array([3]), // Action::Transfer
    encodeU128LE(yocto)
  );
  const txBytes = concatBytes(
    encodeBorshString(accountId),
    encodeNearPublicKey(publicKeyStr),
    encodeU64LE(BigInt(nonce as number) + 1n),
    encodeBorshString(receiverId),
    blockHashBytes,
    encodeU32LE(1),
    actions
  );
  const txHashBytes = await sha256Bytes(txBytes);
  const signature = await signEd25519(extractEd25519Seed(privateKeyStr), txHashBytes);
  const signedTx = concatBytes(txBytes, new Uint8Array([0]), signature); // 0 = ED25519 signature
  return {
    txBytes,
    txHashBytes,
    txHash: base58Encode(txHashBytes),
    signedTxBase64: bytesToBase64(signedTx)
  };
}

function formatNearRpcError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  const errObj = err as { data?: unknown };
  const raw = errObj.data !== undefined ? errObj.data : err;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.Failure === 'string') return obj.Failure;
    if (obj.TxExecutionError) return JSON.stringify(obj.TxExecutionError);
    if (obj.message) return String(obj.message);
    try { return JSON.stringify(raw); } catch (_) { return fallback; }
  }
  return fallback;
}

/** 回执内的单个 outcome（只读取 status.Failure 判定失败）。 */
interface NearReceiptOutcomeLike {
  outcome?: { status?: Record<string, unknown> } | null;
}

export function extractNearOutcomeFailure(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const outcome = result as NearFinalExecutionOutcome;
  if (outcome.status && outcome.status.Failure) return JSON.stringify(outcome.status.Failure);
  for (const receipt of Array.isArray(outcome.receipts_outcome) ? outcome.receipts_outcome : []) {
    const receiptObj = receipt as NearReceiptOutcomeLike | null;
    if (receiptObj && receiptObj.outcome && receiptObj.outcome.status && receiptObj.outcome.status.Failure) {
      return JSON.stringify(receiptObj.outcome.status.Failure);
    }
  }
  return null;
}

export function isNearTimeoutError(err: unknown): boolean {
  const errObj = (err || {}) as { name?: unknown; status?: unknown; message?: unknown };
  const msg = String(errObj.message || '');
  return Boolean(
    (errObj.name === 'AbortError' || errObj.status === 408 || errObj.status === 504) ||
    /timeout|timed out|abort|504|408|network/i.test(msg)
  );
}

/**
 * 广播已签名交易并给出终态结果（`broadcast_tx_commit` + 超时后按 hash 轮询）。
 * 转账与访问密钥操作共用这一份实现；超时不等于失败，绝不重复发送。
 */
export async function broadcastSignedNearTx({
  rpcPost,
  signedTxBase64,
  txHash,
  signerId,
  timeoutMs = 18000
}: NearBroadcastParams = {}): Promise<NearFinalExecutionOutcome> {
  if (typeof rpcPost !== 'function') throw new NearTransferError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  if (!signedTxBase64) throw new NearTransferError('NEAR_TX_PARAMS_MISSING', 'signedTxBase64 is required');
  const post = rpcPost;
  let txRes: NearRpcResponse | null = null;
  try {
    txRes = await post(
      {
        jsonrpc: '2.0',
        id: 'tx',
        method: 'broadcast_tx_commit',
        params: [signedTxBase64]
      },
      timeoutMs
    );
  } catch (broadcastErr) {
    if (!isNearTimeoutError(broadcastErr) || !txHash) throw broadcastErr;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const checkRes = await Promise.resolve()
        .then(() => post({
          jsonrpc: '2.0',
          id: `tx-status-${attempt}`,
          method: 'EXPERIMENTAL_tx_status',
          params: [txHash, signerId]
        }, 6000))
        .catch(() => null);
      const checkedResult = asNearRecord(checkRes && checkRes.result);
      const status = asNearRecord(checkedResult && checkedResult.status);
      const isFinal = Boolean(status && (status.SuccessValue !== undefined || status.SuccessReceiptId !== undefined || status.Failure !== undefined));
      if (isFinal) { txRes = checkRes; break; }
      await new Promise<void>((resolve) => setTimeout(resolve, 1500));
    }
    if (!txRes) throw broadcastErr;
  }

  if (!txRes || txRes.error) {
    throw new NearTransferError('NEAR_BROADCAST_FAILED', formatNearRpcError(txRes && txRes.error, 'NEAR transaction broadcast failed'));
  }
  const receiptFailure = extractNearOutcomeFailure(txRes.result);
  if (receiptFailure) throw new NearTransferError('NEAR_RECEIPT_FAILURE', receiptFailure);
  return txRes.result as unknown as NearFinalExecutionOutcome;
}

export function createNearTransferAdapter({ rpcPost, explorerBase = NEAR_EXPLORER_TX }: { rpcPost?: NearRpcPost; explorerBase?: string } = {}): NearTransferAdapter {
  if (typeof rpcPost !== 'function') throw new NearTransferError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  const post = rpcPost;
  return {
    chain: 'near',
    async sendTransfer({ accountId, publicKeyStr, privateKeyStr, receiverId, amountNear } = {}) {
      if (!receiverId) throw new NearTransferError('NEAR_RECIPIENT_REQUIRED', 'Missing NEAR recipient account');
      const amountYocto = parseNearAmountToYocto(amountNear);

      const akRes = await post({
        jsonrpc: '2.0',
        id: 'ak',
        method: 'query',
        params: {
          request_type: 'view_access_key',
          finality: 'final',
          account_id: accountId,
          public_key: publicKeyStr
        }
      }, 8000);
      const akResult = asNearRecord(akRes && akRes.result);
      if (!akRes || akRes.error || !akResult || typeof akResult.nonce !== 'number') {
        throw new NearTransferError(
          'NEAR_ACCESS_KEY_MISSING',
          formatNearRpcError(akRes && akRes.error, 'NEAR account not activated or access key missing')
        );
      }

      const built = await buildSignedNearTransferTx({
        accountId,
        publicKeyStr,
        privateKeyStr,
        receiverId,
        nonce: akResult.nonce,
        blockHash: akResult.block_hash as string,
        amountYocto
      });

      const result = await broadcastSignedNearTx({
        rpcPost: post,
        signedTxBase64: built.signedTxBase64,
        txHash: built.txHash,
        signerId: accountId
      });
      const txMeta = result && result.transaction;
      // 旧层语义：回执 hash 只要为真值就用它，否则退回本地算出的 txHash。
      const txHash = ((txMeta && txMeta.hash) as string) || built.txHash;
      return { txHash, explorerUrl: txHash ? `${explorerBase}${txHash}` : '', result };
    }
  };
}
