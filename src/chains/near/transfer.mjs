// Chains 层 · NEAR 原生转账：Borsh 构建、Ed25519 签名、广播与回执检查。
// 只依赖 WebCrypto 与注入的 RPC；不依赖 UI / Domain / 旧全局。

export const NEAR_EXPLORER_TX = 'https://nearblocks.io/txns/';
const ED25519_PKCS8_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70,
  0x04, 0x22, 0x04, 0x20
]);
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map([...BASE58_ALPHABET].map((c, i) => [c, BigInt(i)]));

export class NearTransferError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'NearTransferError';
    this.code = code;
  }
}

export function concatBytes(...parts) {
  const arrays = parts.filter(Boolean).map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const total = arrays.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of arrays) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function encodeU32LE(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, Number(value), true);
  return out;
}

export function encodeU64LE(value) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value), true);
  return out;
}

export function encodeU128LE(value) {
  let n = BigInt(value);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  if (n !== 0n) throw new NearTransferError('NEAR_AMOUNT_OVERFLOW', 'NEAR amount exceeds u128');
  return out;
}

export function encodeBorshString(value) {
  const bytes = new TextEncoder().encode(String(value || ''));
  return concatBytes(encodeU32LE(bytes.length), bytes);
}

export function base58Decode(value) {
  const text = String(value || '');
  if (!text) return new Uint8Array(0);
  let n = 0n;
  for (const ch of text) {
    const digit = BASE58_MAP.get(ch);
    if (digit === undefined) throw new NearTransferError('NEAR_BASE58_INVALID', 'Invalid base58 string');
    n = n * 58n + digit;
  }
  const bytes = [];
  while (n > 0n) {
    bytes.push(Number(n & 0xffn));
    n >>= 8n;
  }
  let leadingZeros = 0;
  while (leadingZeros < text.length && text[leadingZeros] === '1') leadingZeros += 1;
  return Uint8Array.from([...new Array(leadingZeros).fill(0), ...bytes.reverse()]);
}

export function base58Encode(bytes) {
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

export function encodeNearPublicKey(publicKeyStr) {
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

export function extractEd25519Seed(privateKeyStr) {
  const raw = String(privateKeyStr || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Uint8Array.from(raw.match(/../g).map((h) => parseInt(h, 16)));
  const bytes = base58Decode(raw.replace(/^ed25519:/, ''));
  if (bytes.length < 32) throw new NearTransferError('NEAR_PRIVATE_KEY_INVALID', 'Invalid NEAR private key');
  return bytes.slice(0, 32);
}

export function parseNearAmountToYocto(value) {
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

export async function sha256Bytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

export async function signEd25519(seed, message) {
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

export function bytesToBase64(bytes) {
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
} = {}) {
  if (!accountId || !publicKeyStr || !privateKeyStr || !receiverId) {
    throw new NearTransferError('NEAR_TX_PARAMS_MISSING', 'Missing NEAR transaction signing parameters');
  }
  const blockHashBytes = base58Decode(blockHash);
  if (blockHashBytes.length !== 32) throw new NearTransferError('NEAR_BLOCK_HASH_INVALID', 'Invalid NEAR block hash length');
  const yocto = BigInt(amountYocto);
  if (yocto <= 0n) throw new NearTransferError('NEAR_AMOUNT_TOO_SMALL', 'Transfer amount too small');

  const actions = concatBytes(
    new Uint8Array([3]), // Action::Transfer
    encodeU128LE(yocto)
  );
  const txBytes = concatBytes(
    encodeBorshString(accountId),
    encodeNearPublicKey(publicKeyStr),
    encodeU64LE(BigInt(nonce) + 1n),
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

function formatNearRpcError(err, fallback) {
  if (!err) return fallback;
  const raw = err.data !== undefined ? err.data : err;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    if (typeof raw.Failure === 'string') return raw.Failure;
    if (raw.TxExecutionError) return JSON.stringify(raw.TxExecutionError);
    if (raw.message) return String(raw.message);
    try { return JSON.stringify(raw); } catch (_) { return fallback; }
  }
  return fallback;
}

export function extractNearOutcomeFailure(result) {
  if (!result || typeof result !== 'object') return null;
  if (result.status && result.status.Failure) return JSON.stringify(result.status.Failure);
  for (const receipt of Array.isArray(result.receipts_outcome) ? result.receipts_outcome : []) {
    if (receipt && receipt.outcome && receipt.outcome.status && receipt.outcome.status.Failure) {
      return JSON.stringify(receipt.outcome.status.Failure);
    }
  }
  return null;
}

export function isNearTimeoutError(err) {
  const msg = String((err && err.message) || '');
  return Boolean(
    (err && (err.name === 'AbortError' || err.status === 408 || err.status === 504)) ||
    /timeout|timed out|abort|504|408|network/i.test(msg)
  );
}

/**
 * 广播已签名交易并给出终态结果（`broadcast_tx_commit` + 超时后按 hash 轮询）。
 * 转账与访问密钥操作共用这一份实现；超时不等于失败，绝不重复发送。
 */
export async function broadcastSignedNearTx({ rpcPost, signedTxBase64, txHash, signerId, timeoutMs = 18000 } = {}) {
  if (typeof rpcPost !== 'function') throw new NearTransferError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  if (!signedTxBase64) throw new NearTransferError('NEAR_TX_PARAMS_MISSING', 'signedTxBase64 is required');
  let txRes = null;
  try {
    txRes = await rpcPost(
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
        .then(() => rpcPost({
          jsonrpc: '2.0',
          id: `tx-status-${attempt}`,
          method: 'EXPERIMENTAL_tx_status',
          params: [txHash, signerId]
        }, 6000))
        .catch(() => null);
      const status = checkRes && checkRes.result && checkRes.result.status;
      const isFinal = Boolean(status && (status.SuccessValue !== undefined || status.SuccessReceiptId !== undefined || status.Failure !== undefined));
      if (isFinal) { txRes = checkRes; break; }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (!txRes) throw broadcastErr;
  }

  if (!txRes || txRes.error) {
    throw new NearTransferError('NEAR_BROADCAST_FAILED', formatNearRpcError(txRes && txRes.error, 'NEAR transaction broadcast failed'));
  }
  const receiptFailure = extractNearOutcomeFailure(txRes.result);
  if (receiptFailure) throw new NearTransferError('NEAR_RECEIPT_FAILURE', receiptFailure);
  return txRes.result;
}

export function createNearTransferAdapter({ rpcPost, explorerBase = NEAR_EXPLORER_TX } = {}) {
  if (typeof rpcPost !== 'function') throw new NearTransferError('NEAR_RPC_REQUIRED', 'rpcPost is required');
  return {
    chain: 'near',
    async sendTransfer({ accountId, publicKeyStr, privateKeyStr, receiverId, amountNear } = {}) {
      if (!receiverId) throw new NearTransferError('NEAR_RECIPIENT_REQUIRED', 'Missing NEAR recipient account');
      const amountYocto = parseNearAmountToYocto(amountNear);

      const akRes = await rpcPost({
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
      if (!akRes || akRes.error || !akRes.result || typeof akRes.result.nonce !== 'number') {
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
        nonce: akRes.result.nonce,
        blockHash: akRes.result.block_hash,
        amountYocto
      });

      const result = await broadcastSignedNearTx({
        rpcPost,
        signedTxBase64: built.signedTxBase64,
        txHash: built.txHash,
        signerId: accountId
      });
      const txHash = (result && result.transaction && result.transaction.hash) || built.txHash;
      return { txHash, explorerUrl: txHash ? `${explorerBase}${txHash}` : '', result };
    }
  };
}
