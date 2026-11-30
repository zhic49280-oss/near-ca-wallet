// Chains 层 · Solana 原生 SOL / SPL 转账：指令构建、消息编译、签名、广播与确认。
// 依赖规则：只使用注入的 RPC 执行器 / 签名器 / sha256；不依赖 UI / Domain / 旧全局。
// 不产生假签名或假哈希：签名器必须由调用方真实注入，广播结果必须来自 RPC 返回。

export const SOLANA_SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
export const SOLANA_ATA_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SOLANA_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const SOLANA_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const SOLANA_WSOL_MINT = 'So11111111111111111111111111111111111111112';
export const SOLANA_SOLSCAN_TX = 'https://solscan.io/tx/';
export const SOLANA_SYSTEM_TRANSFER_OPCODE = 2;
export const SOLANA_SPL_TRANSFER_CHECKED_OPCODE = 12;
export const SOLANA_ATA_CREATE_IDEMPOTENT_OPCODE = 1;
export const SOLANA_SIGNATURE_LENGTH = 64;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const PDA_MARKER = 'ProgramDerivedAddress';
const ED25519_P = (1n << 255n) - 19n;

export class SolanaTransferError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'SolanaTransferError';
    this.code = code;
    Object.assign(this, extra);
  }
}

function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function base58Encode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (arr.length === 0) return '';
  let zeros = 0;
  while (zeros < arr.length && arr[zeros] === 0) zeros += 1;
  let num = 0n;
  for (let i = zeros; i < arr.length; i += 1) num = (num << 8n) | BigInt(arr[i]);
  let out = '';
  while (num > 0n) {
    out = BASE58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  return '1'.repeat(zeros) + out;
}

export function base58Decode(value) {
  const clean = String(value || '').trim();
  if (!clean) return new Uint8Array(0);
  let zeros = 0;
  while (zeros < clean.length && clean[zeros] === '1') zeros += 1;
  let num = 0n;
  for (let i = zeros; i < clean.length; i += 1) {
    const idx = BASE58_ALPHABET.indexOf(clean[i]);
    if (idx < 0) throw new SolanaTransferError('SOLANA_BASE58_INVALID', `Invalid Base58 character: ${clean[i]}`);
    num = num * 58n + BigInt(idx);
  }
  const bytes = [];
  while (num > 0n) {
    bytes.unshift(Number(num & 0xffn));
    num >>= 8n;
  }
  const out = new Uint8Array(zeros + bytes.length);
  out.set(bytes, zeros);
  return out;
}

export function isValidSolanaAddress(value) {
  try {
    return base58Decode(value).length === 32;
  } catch (_) {
    return false;
  }
}

export function isSolanaWrappedSolMint(mint) {
  return String(mint || '').trim() === SOLANA_WSOL_MINT;
}

export function encodeCompactU16(value) {
  const out = [];
  let remaining = Number(value) >>> 0;
  for (;;) {
    const elem = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return new Uint8Array(out);
}

export function decodeCompactU16(bytes, offset = 0) {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < bytes.length) {
    const elem = bytes[pos];
    pos += 1;
    value |= (elem & 0x7f) << shift;
    if ((elem & 0x80) === 0) break;
    shift += 7;
  }
  return { value, length: pos - offset };
}

export function encodeU32LE(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, Number(value) >>> 0, true);
  return out;
}

export function encodeU64LE(value) {
  const out = new Uint8Array(8);
  let remaining = BigInt(value);
  for (let i = 0; i < 8; i += 1) {
    out[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return out;
}

export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') return Buffer.from(arr).toString('base64');
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

export function base64ToBytes(value) {
  const raw = String(value || '');
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(raw, 'base64'));
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function defaultSha256(bytes) {
  const subtle = typeof globalThis !== 'undefined' && globalThis.crypto ? globalThis.crypto.subtle : null;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new SolanaTransferError('SOLANA_SHA256_UNAVAILABLE', 'SHA-256 implementation is required to derive Solana PDAs');
  }
  const digest = await subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

function solanaModPow(base, exp, mod) {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

/** Ed25519 压缩点是否落在曲线上（PDA 必须是非曲线点）。 */
export function isOnEd25519Curve(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (arr.length !== 32) return false;
  const le = new Uint8Array(arr);
  const signBit = le[31] >> 7;
  le[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(le[i]);
  if (y >= ED25519_P) return false;
  const d = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  const u = (((y * y) % ED25519_P) - 1n + ED25519_P) % ED25519_P;
  const v = (((d * ((y * y) % ED25519_P)) % ED25519_P) + 1n) % ED25519_P;
  if (v === 0n) return false;
  const v3 = (v * v * v) % ED25519_P;
  const v7 = (v3 * v3 * v) % ED25519_P;
  const x = (((u * v3) % ED25519_P) * solanaModPow((u * v7) % ED25519_P, (ED25519_P - 5n) >> 3n, ED25519_P)) % ED25519_P;
  const check = (((v * x) % ED25519_P) * x) % ED25519_P;
  void signBit;
  return check === u || check === (ED25519_P - u) % ED25519_P;
}

/** 统一账户元数据（合并重复 pubkey 的 signer/writable 标记）。 */
function collectAccountMetas(instructions) {
  const metaMap = new Map();
  const record = (pubkey, isSigner, isWritable) => {
    const key = String(pubkey || '').trim();
    if (!key) throw new SolanaTransferError('SOLANA_ACCOUNT_KEY_MISSING', 'Solana instruction account key is required');
    if (!isValidSolanaAddress(key)) {
      throw new SolanaTransferError('SOLANA_ACCOUNT_KEY_INVALID', `Invalid Solana account key: ${key}`);
    }
    const prev = metaMap.get(key);
    if (prev) {
      prev.isSigner = prev.isSigner || Boolean(isSigner);
      prev.isWritable = prev.isWritable || Boolean(isWritable);
      return;
    }
    metaMap.set(key, { pubkey: key, bytes: base58Decode(key), isSigner: Boolean(isSigner), isWritable: Boolean(isWritable) });
  };
  for (const ix of instructions) {
    for (const key of ix.keys || []) record(key.pubkey, key.isSigner, key.isWritable);
    record(ix.programId, false, false);
  }
  return metaMap;
}

/**
 * 编译 legacy 交易消息（纯函数，不触网）。
 * 账户顺序遵循 Solana 规范：fee payer(可写签名) → 其他可写签名 → 只读签名 → 可写非签名 → 只读非签名。
 */
export function compileSolanaMessage({ feePayer, instructions = [], recentBlockhash } = {}) {
  const feePayerKey = String(feePayer || '').trim();
  if (!isValidSolanaAddress(feePayerKey)) {
    throw new SolanaTransferError('SOLANA_FEE_PAYER_INVALID', 'Invalid Solana fee payer address');
  }
  const blockhashBytes = recentBlockhash instanceof Uint8Array ? recentBlockhash : base58Decode(recentBlockhash);
  if (!blockhashBytes || blockhashBytes.length !== 32) {
    throw new SolanaTransferError('SOLANA_BLOCKHASH_INVALID', 'Solana recent blockhash must be 32 bytes');
  }
  if (!Array.isArray(instructions) || instructions.length === 0) {
    throw new SolanaTransferError('SOLANA_INSTRUCTIONS_REQUIRED', 'At least one Solana instruction is required');
  }
  for (const ix of instructions) {
    if (!ix || typeof ix.programId !== 'string') {
      throw new SolanaTransferError('SOLANA_PROGRAM_ID_MISSING', 'Solana instruction programId is required');
    }
  }

  const metaMap = collectAccountMetas(instructions);
  const feePayerMeta = metaMap.get(feePayerKey);
  if (feePayerMeta) {
    feePayerMeta.isSigner = true;
    feePayerMeta.isWritable = true;
  } else {
    metaMap.set(feePayerKey, { pubkey: feePayerKey, bytes: base58Decode(feePayerKey), isSigner: true, isWritable: true });
  }

  const rest = Array.from(metaMap.values()).filter((entry) => entry.pubkey !== feePayerKey);
  const writableSigners = rest.filter((entry) => entry.isSigner && entry.isWritable);
  const readonlySigners = rest.filter((entry) => entry.isSigner && !entry.isWritable);
  const writableNonSigners = rest.filter((entry) => !entry.isSigner && entry.isWritable);
  const readonlyNonSigners = rest.filter((entry) => !entry.isSigner && !entry.isWritable);
  const ordered = [metaMap.get(feePayerKey), ...writableSigners, ...readonlySigners, ...writableNonSigners, ...readonlyNonSigners];
  const indexByKey = new Map(ordered.map((entry, idx) => [entry.pubkey, idx]));

  const numRequiredSignatures = 1 + writableSigners.length + readonlySigners.length;
  const numReadonlySigned = readonlySigners.length;
  const numReadonlyUnsigned = readonlyNonSigners.length;

  const compiledInstructions = instructions.map((ix) => {
    const programIdIndex = indexByKey.get(ix.programId);
    if (programIdIndex === undefined) {
      throw new SolanaTransferError('SOLANA_PROGRAM_ID_MISSING', `Solana instruction programId not in account list: ${ix.programId}`);
    }
    const keyIndices = Uint8Array.from((ix.keys || []).map((key) => indexByKey.get(String(key.pubkey || '').trim())));
    const data = ix.data instanceof Uint8Array ? ix.data : Uint8Array.from(ix.data || []);
    return concatBytes([
      new Uint8Array([programIdIndex]),
      encodeCompactU16(keyIndices.length),
      keyIndices,
      encodeCompactU16(data.length),
      data
    ]);
  });

  const messageBytes = concatBytes([
    new Uint8Array([numRequiredSignatures, numReadonlySigned, numReadonlyUnsigned]),
    encodeCompactU16(ordered.length),
    ...ordered.map((entry) => entry.bytes),
    blockhashBytes,
    encodeCompactU16(compiledInstructions.length),
    ...compiledInstructions
  ]);
  const unsignedTxBytes = concatBytes([
    encodeCompactU16(numRequiredSignatures),
    new Uint8Array(numRequiredSignatures * SOLANA_SIGNATURE_LENGTH),
    messageBytes
  ]);

  return {
    messageBytes,
    unsignedTxBytes,
    unsignedBase64: bytesToBase64(unsignedTxBytes),
    numRequiredSignatures,
    header: { numRequiredSignatures, numReadonlySigned, numReadonlyUnsigned },
    accountKeys: ordered.map((entry) => entry.pubkey)
  };
}

/** SystemProgram::Transfer（opcode 2 + u64 lamports）。 */
export function buildSystemTransferInstruction({ from, to, lamports } = {}) {
  const fromKey = String(from || '').trim();
  const toKey = String(to || '').trim();
  if (!isValidSolanaAddress(fromKey)) throw new SolanaTransferError('SOLANA_FROM_INVALID', 'Invalid Solana sender address');
  if (!isValidSolanaAddress(toKey)) throw new SolanaTransferError('SOLANA_TO_INVALID', 'Invalid Solana recipient address');
  let raw;
  try {
    raw = BigInt(lamports);
  } catch (_) {
    throw new SolanaTransferError('SOLANA_AMOUNT_INVALID', 'Invalid Solana lamports amount');
  }
  if (raw <= 0n) throw new SolanaTransferError('SOLANA_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  return {
    programId: SOLANA_SYSTEM_PROGRAM_ID,
    keys: [
      { pubkey: fromKey, isSigner: true, isWritable: true },
      { pubkey: toKey, isSigner: false, isWritable: true }
    ],
    data: concatBytes([encodeU32LE(SOLANA_SYSTEM_TRANSFER_OPCODE), encodeU64LE(raw)])
  };
}

/** SPL Token / Token-2022 TransferChecked（opcode 12 + u64 amount + u8 decimals）。 */
export function buildSplTransferCheckedInstruction({
  sourceAta,
  mint,
  destAta,
  owner,
  amountRaw,
  decimals,
  tokenProgram = SOLANA_TOKEN_PROGRAM_ID
} = {}) {
  const source = String(sourceAta || '').trim();
  const mintKey = String(mint || '').trim();
  const dest = String(destAta || '').trim();
  const ownerKey = String(owner || '').trim();
  for (const [label, key] of [['sourceAta', source], ['mint', mintKey], ['destAta', dest], ['owner', ownerKey]]) {
    if (!isValidSolanaAddress(key)) throw new SolanaTransferError('SOLANA_ADDRESS_INVALID', `Invalid Solana ${label} address`);
  }
  const program = String(tokenProgram || SOLANA_TOKEN_PROGRAM_ID).trim();
  if (program !== SOLANA_TOKEN_PROGRAM_ID && program !== SOLANA_TOKEN_2022_PROGRAM_ID) {
    throw new SolanaTransferError('SOLANA_TOKEN_PROGRAM_INVALID', `Unsupported Solana token program: ${program}`);
  }
  let raw;
  try {
    raw = BigInt(amountRaw);
  } catch (_) {
    throw new SolanaTransferError('SOLANA_AMOUNT_INVALID', 'Invalid Solana token amount');
  }
  if (raw <= 0n) throw new SolanaTransferError('SOLANA_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  const dec = Number(decimals);
  if (!Number.isInteger(dec) || dec < 0 || dec > 255) {
    throw new SolanaTransferError('SOLANA_DECIMALS_INVALID', 'Solana token decimals must be an integer between 0 and 255');
  }
  return {
    programId: program,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mintKey, isSigner: false, isWritable: false },
      { pubkey: dest, isSigner: false, isWritable: true },
      { pubkey: ownerKey, isSigner: true, isWritable: false }
    ],
    data: concatBytes([new Uint8Array([SOLANA_SPL_TRANSFER_CHECKED_OPCODE]), encodeU64LE(raw), new Uint8Array([dec & 0xff])])
  };
}

/** ATA CreateIdempotent（opcode 1）：接收方 ATA 不存在时幂等创建。 */
export function buildCreateAssociatedTokenAccountIdempotentInstruction({
  payer,
  ata,
  owner,
  mint,
  tokenProgram = SOLANA_TOKEN_PROGRAM_ID
} = {}) {
  const payerKey = String(payer || '').trim();
  const ataKey = String(ata || '').trim();
  const ownerKey = String(owner || '').trim();
  const mintKey = String(mint || '').trim();
  const program = String(tokenProgram || SOLANA_TOKEN_PROGRAM_ID).trim();
  for (const [label, key] of [['payer', payerKey], ['ata', ataKey], ['owner', ownerKey], ['mint', mintKey]]) {
    if (!isValidSolanaAddress(key)) throw new SolanaTransferError('SOLANA_ADDRESS_INVALID', `Invalid Solana ${label} address`);
  }
  return {
    programId: SOLANA_ATA_PROGRAM_ID,
    keys: [
      { pubkey: payerKey, isSigner: true, isWritable: true },
      { pubkey: ataKey, isSigner: false, isWritable: true },
      { pubkey: ownerKey, isSigner: false, isWritable: false },
      { pubkey: mintKey, isSigner: false, isWritable: false },
      { pubkey: SOLANA_SYSTEM_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: program, isSigner: false, isWritable: false }
    ],
    data: new Uint8Array([SOLANA_ATA_CREATE_IDEMPOTENT_OPCODE])
  };
}

/** ATA 地址派生：[owner, tokenProgram, mint, bump] → PDA(ATA program)。 */
export async function deriveAssociatedTokenAddress({ owner, mint, tokenProgram = SOLANA_TOKEN_PROGRAM_ID, sha256 } = {}) {
  const ownerKey = String(owner || '').trim();
  const mintKey = String(mint || '').trim();
  const program = String(tokenProgram || SOLANA_TOKEN_PROGRAM_ID).trim();
  if (!isValidSolanaAddress(ownerKey)) throw new SolanaTransferError('SOLANA_OWNER_INVALID', 'Invalid Solana ATA owner address');
  if (!isValidSolanaAddress(mintKey)) throw new SolanaTransferError('SOLANA_MINT_INVALID', 'Invalid Solana mint address');
  if (!isValidSolanaAddress(program)) throw new SolanaTransferError('SOLANA_TOKEN_PROGRAM_INVALID', 'Invalid Solana token program id');
  const digest = typeof sha256 === 'function' ? sha256 : defaultSha256;
  const seeds = [base58Decode(ownerKey), base58Decode(program), base58Decode(mintKey)];
  const ataProgramBytes = base58Decode(SOLANA_ATA_PROGRAM_ID);
  const markerBytes = new TextEncoder().encode(PDA_MARKER);
  for (let bump = 255; bump >= 0; bump -= 1) {
    const digestBytes = await digest(concatBytes([...seeds, new Uint8Array([bump]), ataProgramBytes, markerBytes]));
    if (!isOnEd25519Curve(digestBytes)) {
      return { address: base58Encode(digestBytes), bytes: digestBytes, bump };
    }
  }
  throw new SolanaTransferError('SOLANA_PDA_NOT_FOUND', 'Unable to find Solana associated token account PDA');
}

function normalizeSignature(value) {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value, (byte) => Number(byte) & 0xff);
  return null;
}

/** 本地私钥（seed hex）签名器：Ed25519 引擎由调用方注入，绝不伪造签名。 */
export function createLocalSolanaSigner({ cryptoEngine, seedHex, address } = {}) {
  if (!cryptoEngine || typeof cryptoEngine.ed25519SignAsync !== 'function') {
    throw new SolanaTransferError('SOLANA_CRYPTO_UNAVAILABLE', 'NearCACrypto.ed25519SignAsync unavailable');
  }
  const seed = String(seedHex || '').trim();
  if (!seed) throw new SolanaTransferError('SOLANA_SEED_REQUIRED', 'Solana private seed is required');
  const signerAddress = String(address || '').trim();
  return {
    address: signerAddress,
    async signMessage(messageBytes) {
      const sig = normalizeSignature(await cryptoEngine.ed25519SignAsync(messageBytes, seed));
      if (!sig || sig.length !== SOLANA_SIGNATURE_LENGTH) {
        throw new SolanaTransferError('SOLANA_SIGNATURE_INVALID', 'Ed25519 signer returned no valid 64-byte signature');
      }
      return sig;
    }
  };
}

/** NEAR MPC 签名器：对消息字节请求 v1.signer Ed25519 签名，绝不伪造签名。 */
export function createMpcSolanaSigner({ requestMpcSignature, wallet, address, path = 'solana-1', domainId = 1 } = {}) {
  if (typeof requestMpcSignature !== 'function') {
    throw new SolanaTransferError('SOLANA_MPC_SIGNER_REQUIRED', 'requestMpcSignature is required for MPC signing');
  }
  const signerAddress = String(address || '').trim();
  if (!isValidSolanaAddress(signerAddress)) {
    throw new SolanaTransferError('SOLANA_SIGNER_ADDRESS_INVALID', 'Invalid Solana MPC signer address');
  }
  return {
    address: signerAddress,
    async signMessage(messageBytes) {
      const res = await requestMpcSignature({
        wallet,
        payloadBytes: messageBytes,
        path: path || 'solana-1',
        domainId
      });
      const sigObj = res && res.mpcSignature;
      const sig = sigObj ? normalizeSignature(sigObj.signature) : null;
      if (!sig || sig.length !== SOLANA_SIGNATURE_LENGTH) {
        throw new SolanaTransferError('SOLANA_MPC_SIGNATURE_INVALID', 'NEAR MPC did not return a valid 64-byte Ed25519 signature');
      }
      return sig;
    }
  };
}

async function signSolanaMessage({ signer, messageBytes, feePayer }) {
  if (!signer || typeof signer.signMessage !== 'function') {
    throw new SolanaTransferError('SOLANA_SIGNER_REQUIRED', 'A real Solana signer is required');
  }
  if (String(signer.address || '').trim() !== String(feePayer || '').trim()) {
    throw new SolanaTransferError('SOLANA_SIGNER_MISMATCH', 'Solana signer address does not match fee payer', {
      signerAddress: signer.address,
      feePayer
    });
  }
  let sig;
  try {
    sig = normalizeSignature(await signer.signMessage(messageBytes));
  } catch (err) {
    if (err && err.name === 'SolanaTransferError') throw err;
    const wrapped = new SolanaTransferError('SOLANA_SIGN_FAILED', (err && err.message) || 'Solana transaction signing failed');
    wrapped.cause = err;
    throw wrapped;
  }
  if (!sig || sig.length !== SOLANA_SIGNATURE_LENGTH) {
    throw new SolanaTransferError('SOLANA_SIGNATURE_INVALID', 'Solana signer returned no valid 64-byte signature');
  }
  return sig;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 完整转账生命周期：取 blockhash → 编译消息 → 签名 → 广播 → 轮询确认。
 * runRpc(method, params, timeoutMs) 由调用方注入（沿用旧 RPC 池/故障转移）；返回 { txHash, explorerUrl }。
 */
export async function sendSolanaTransaction({
  instructions = [],
  feePayer,
  signer,
  runRpc,
  explorerBase = SOLANA_SOLSCAN_TX,
  timeoutMs = 45000,
  pollMs = 1500,
  sendTimeoutMs = 15000,
  sleep = defaultSleep,
  now = Date.now
} = {}) {
  if (typeof runRpc !== 'function') {
    throw new SolanaTransferError('SOLANA_RPC_REQUIRED', 'Solana RPC executor is required');
  }
  const feePayerKey = String(feePayer || signer?.address || '').trim();
  if (!isValidSolanaAddress(feePayerKey)) {
    throw new SolanaTransferError('SOLANA_FEE_PAYER_INVALID', 'Invalid Solana fee payer address');
  }

  const blockhashRes = await runRpc('getLatestBlockhash', [{ commitment: 'finalized' }]);
  const blockhashStr = blockhashRes && blockhashRes.value && blockhashRes.value.blockhash;
  if (!blockhashStr) {
    throw new SolanaTransferError('SOLANA_BLOCKHASH_UNAVAILABLE', 'Failed to fetch Solana latest blockhash');
  }

  const compiled = compileSolanaMessage({
    feePayer: feePayerKey,
    instructions,
    recentBlockhash: base58Decode(blockhashStr)
  });
  const sig = await signSolanaMessage({ signer, messageBytes: compiled.messageBytes, feePayer: feePayerKey });
  const signedTxBytes = concatBytes([encodeCompactU16(1), sig, compiled.messageBytes]);
  const signedBase64 = bytesToBase64(signedTxBytes);

  let txHash;
  try {
    txHash = await runRpc(
      'sendTransaction',
      [signedBase64, { encoding: 'base64', skipPreflight: false, maxRetries: 3 }],
      sendTimeoutMs
    );
  } catch (err) {
    if (err && typeof err === 'object') err.solanaStage = 'broadcast';
    throw err;
  }
  if (!txHash) {
    throw new SolanaTransferError('SOLANA_BROADCAST_FAILED', 'Solana sendTransaction returned no signature');
  }

  const deadline = now() + Number(timeoutMs || 0);
  while (now() < deadline) {
    const statusRes = await Promise.resolve()
      .then(() => runRpc('getSignatureStatuses', [[txHash], { searchTransactionHistory: true }], 5000))
      .catch(() => null);
    const status = statusRes && Array.isArray(statusRes.value) ? statusRes.value[0] : null;
    if (status) {
      const txErr = status.err ?? (status.meta && status.meta.err) ?? null;
      if (txErr !== null && txErr !== undefined) {
        throw new SolanaTransferError('SOLANA_TX_FAILED', `Solana transaction failed (tx: ${txHash})`, { txHash, txErr });
      }
      if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
        return { txHash, explorerUrl: `${explorerBase || ''}${txHash}` };
      }
    }
    await sleep(pollMs);
  }
  throw new SolanaTransferError(
    'SOLANA_CONFIRM_TIMEOUT',
    `Solana transaction confirmation timed out; please check explorer (tx: ${txHash})`,
    { txHash }
  );
}
