import { SOLSCAN_TX } from '../../shared/endpoints.ts';
// Chains 层 · Solana 原生 SOL / SPL 转账：指令构建、消息编译、签名、广播与确认。
// 依赖规则：只使用注入的 RPC 执行器 / 签名器 / sha256；不依赖 UI / Domain / 旧全局。
// 不产生假签名或假哈希：签名器必须由调用方真实注入，广播结果必须来自 RPC 返回。

import {
  base58Decode,
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  encodeCompactU16,
  encodeU32LE,
  encodeU64LE,
  sha256BytesAsync
} from '../utils/bytes.ts';
import { findProgramDerivedAddress, isOnEd25519Curve } from './pda.ts';
import type { SolanaSha256 } from './pda.ts';
import { crypto as infraCrypto } from '../../infra/crypto/index.ts';

export const SOLANA_SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';
export const SOLANA_ATA_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SOLANA_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const SOLANA_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const SOLANA_WSOL_MINT = 'So11111111111111111111111111111111111111112';
export const SOLANA_SOLSCAN_TX = SOLSCAN_TX;
export const SOLANA_SYSTEM_TRANSFER_OPCODE = 2;
export const SOLANA_SPL_TRANSFER_CHECKED_OPCODE = 12;
export const SOLANA_ATA_CREATE_IDEMPOTENT_OPCODE = 1;
export const SOLANA_SIGNATURE_LENGTH = 64;

// 同名 re-export：既有调用方（Domain 包装、旧层 delegate、单测）继续从本模块取这些工具。
export {
  base58Decode,
  base58Encode,
  base64ToBytes,
  bytesToBase64,
  decodeCompactU16,
  encodeCompactU16,
  encodeU32LE,
  encodeU64LE
} from '../utils/bytes.ts';
export { isOnEd25519Curve } from './pda.ts';

/** Solana 指令账户元数据。 */
export interface SolanaAccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

/** Solana 指令（编译前形状）。 */
export interface SolanaInstruction {
  programId: string;
  keys?: SolanaAccountMeta[];
  data?: Uint8Array | ArrayLike<number>;
}

/** 合并后的账户条目（带 32 字节 pubkey）。 */
export interface SolanaAccountEntry {
  pubkey: string;
  bytes: Uint8Array;
  isSigner: boolean;
  isWritable: boolean;
}

/** 编译后的 legacy 交易消息。 */
export interface SolanaCompiledMessage {
  messageBytes: Uint8Array;
  unsignedTxBytes: Uint8Array;
  unsignedBase64: string;
  numRequiredSignatures: number;
  header: {
    numRequiredSignatures: number;
    numReadonlySigned: number;
    numReadonlyUnsigned: number;
  };
  accountKeys: string[];
}

/** 注入的 Solana 消息签名器（本地 seed / NEAR MPC）。 */
export interface SolanaMessageSigner {
  address?: string;
  signMessage(messageBytes: Uint8Array): Promise<Uint8Array>;
}

/** 注入的 crypto 引擎（Ed25519 签名 / 公钥派生）。 */
export interface SolanaCryptoEngine {
  ed25519SignAsync?(message: Uint8Array, seedHex: string): Promise<Uint8Array>;
  ed25519PublicKeyFromSeedAsync?(seedHex: string): Promise<Uint8Array>;
  [field: string]: unknown;
}

/** MPC 签名端口（消息字节 + path + domainId → v1.signer 签名，返回体形状由调用方保证）。 */
export type SolanaMpcSignatureRequest = (request: Record<string, unknown>) => unknown;

/** 注入的 RPC 执行端口。 */
export type SolanaTransferRunRpc = (method: string, params: unknown[], timeoutMs?: number) => Promise<unknown>;

/** `sendSolanaTransaction` 入参。 */
export interface SolanaSendTransactionArgs {
  instructions?: SolanaInstruction[];
  feePayer?: unknown;
  signer?: SolanaMessageSigner | null;
  runRpc?: SolanaTransferRunRpc | null;
  explorerBase?: string;
  timeoutMs?: number;
  pollMs?: number;
  sendTimeoutMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

export class SolanaTransferError extends Error {
  code: string;
  txHash?: string;
  txErr?: unknown;
  signerAddress?: unknown;
  feePayer?: unknown;
  cause?: unknown;
  [field: string]: unknown;

  constructor(code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'SolanaTransferError';
    this.code = code;
    Object.assign(this, extra);
  }
}

export function isValidSolanaAddress(value: unknown): boolean {
  try {
    return base58Decode(value as string).length === 32;
  } catch (_) {
    return false;
  }
}

export function isSolanaWrappedSolMint(mint: unknown): boolean {
  return String(mint || '').trim() === SOLANA_WSOL_MINT;
}

async function defaultSha256(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    return await sha256BytesAsync(bytes);
  } catch (_) {
    throw new SolanaTransferError('SOLANA_SHA256_UNAVAILABLE', 'SHA-256 implementation is required to derive Solana PDAs');
  }
}

/** 统一账户元数据（合并重复 pubkey 的 signer/writable 标记）。 */
function collectAccountMetas(instructions: SolanaInstruction[]): Map<string, SolanaAccountEntry> {
  const metaMap = new Map<string, SolanaAccountEntry>();
  const record = (pubkey: unknown, isSigner: unknown, isWritable: unknown): void => {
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
export function compileSolanaMessage({
  feePayer,
  instructions = [],
  recentBlockhash
}: {
  feePayer?: unknown;
  instructions?: SolanaInstruction[];
  recentBlockhash?: unknown;
} = {}): SolanaCompiledMessage {
  const feePayerKey = String(feePayer || '').trim();
  if (!isValidSolanaAddress(feePayerKey)) {
    throw new SolanaTransferError('SOLANA_FEE_PAYER_INVALID', 'Invalid Solana fee payer address');
  }
  const blockhashBytes = recentBlockhash instanceof Uint8Array ? recentBlockhash : base58Decode(recentBlockhash as string);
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
  const ordered = [metaMap.get(feePayerKey) as SolanaAccountEntry, ...writableSigners, ...readonlySigners, ...writableNonSigners, ...readonlyNonSigners];
  const indexByKey = new Map<string, number>(ordered.map((entry, idx) => [entry.pubkey, idx] as [string, number]));

  const numRequiredSignatures = 1 + writableSigners.length + readonlySigners.length;
  const numReadonlySigned = readonlySigners.length;
  const numReadonlyUnsigned = readonlyNonSigners.length;

  const compiledInstructions = instructions.map((ix) => {
    const programIdIndex = indexByKey.get(ix.programId);
    if (programIdIndex === undefined) {
      throw new SolanaTransferError('SOLANA_PROGRAM_ID_MISSING', `Solana instruction programId not in account list: ${ix.programId}`);
    }
    const keyIndices = Uint8Array.from((ix.keys || []).map((key) => indexByKey.get(String(key.pubkey || '').trim()) as number));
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
export function buildSystemTransferInstruction({
  from,
  to,
  lamports
}: { from?: unknown; to?: unknown; lamports?: unknown } = {}): SolanaInstruction {
  const fromKey = String(from || '').trim();
  const toKey = String(to || '').trim();
  if (!isValidSolanaAddress(fromKey)) throw new SolanaTransferError('SOLANA_FROM_INVALID', 'Invalid Solana sender address');
  if (!isValidSolanaAddress(toKey)) throw new SolanaTransferError('SOLANA_TO_INVALID', 'Invalid Solana recipient address');
  let raw: bigint;
  try {
    raw = BigInt(lamports as string | number | bigint);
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
}: {
  sourceAta?: unknown;
  mint?: unknown;
  destAta?: unknown;
  owner?: unknown;
  amountRaw?: unknown;
  decimals?: unknown;
  tokenProgram?: string;
} = {}): SolanaInstruction {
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
  let raw: bigint;
  try {
    raw = BigInt(amountRaw as string | number | bigint);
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
}: {
  payer?: unknown;
  ata?: unknown;
  owner?: unknown;
  mint?: unknown;
  tokenProgram?: string;
} = {}): SolanaInstruction {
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
export async function deriveAssociatedTokenAddress({
  owner,
  mint,
  tokenProgram = SOLANA_TOKEN_PROGRAM_ID,
  sha256
}: { owner?: unknown; mint?: unknown; tokenProgram?: string; sha256?: SolanaSha256 } = {}) {
  const ownerKey = String(owner || '').trim();
  const mintKey = String(mint || '').trim();
  const program = String(tokenProgram || SOLANA_TOKEN_PROGRAM_ID).trim();
  if (!isValidSolanaAddress(ownerKey)) throw new SolanaTransferError('SOLANA_OWNER_INVALID', 'Invalid Solana ATA owner address');
  if (!isValidSolanaAddress(mintKey)) throw new SolanaTransferError('SOLANA_MINT_INVALID', 'Invalid Solana mint address');
  if (!isValidSolanaAddress(program)) throw new SolanaTransferError('SOLANA_TOKEN_PROGRAM_INVALID', 'Invalid Solana token program id');
  const digest: SolanaSha256 = typeof sha256 === 'function' ? sha256 : defaultSha256;
  try {
    return await findProgramDerivedAddress({
      seeds: [base58Decode(ownerKey), base58Decode(program), base58Decode(mintKey)],
      programId: base58Decode(SOLANA_ATA_PROGRAM_ID),
      sha256: digest
    });
  } catch (_) {
    throw new SolanaTransferError('SOLANA_PDA_NOT_FOUND', 'Unable to find Solana associated token account PDA');
  }
}

function normalizeSignature(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value as number[], (byte) => Number(byte) & 0xff);
  return null;
}

/**
 * 本地私钥（seed hex）签名器：Ed25519 引擎默认取 Infra 层唯一实现（`src/infra/crypto`），
 * 调用方仍可注入自定义引擎；两者都不可用时显式抛错，绝不伪造签名。
 */
export function createLocalSolanaSigner({
  cryptoEngine = null,
  seedHex,
  address
}: { cryptoEngine?: SolanaCryptoEngine | null; seedHex?: unknown; address?: unknown } = {}): SolanaMessageSigner {
  const engine = (cryptoEngine || (infraCrypto as unknown as SolanaCryptoEngine)) as SolanaCryptoEngine;
  if (!engine || typeof engine.ed25519SignAsync !== 'function') {
    throw new SolanaTransferError('SOLANA_CRYPTO_UNAVAILABLE', 'crypto.ed25519SignAsync unavailable');
  }
  const seed = String(seedHex || '').trim();
  if (!seed) throw new SolanaTransferError('SOLANA_SEED_REQUIRED', 'Solana private seed is required');
  const signerAddress = String(address || '').trim();
  return {
    address: signerAddress,
    async signMessage(messageBytes: Uint8Array): Promise<Uint8Array> {
      const sig = normalizeSignature(await (engine.ed25519SignAsync as (m: Uint8Array, s: string) => Promise<Uint8Array>)(messageBytes, seed));
      if (!sig || sig.length !== SOLANA_SIGNATURE_LENGTH) {
        throw new SolanaTransferError('SOLANA_SIGNATURE_INVALID', 'Ed25519 signer returned no valid 64-byte signature');
      }
      return sig;
    }
  };
}

/** NEAR MPC 签名器：对消息字节请求 v1.signer Ed25519 签名，绝不伪造签名。 */
export function createMpcSolanaSigner({
  requestMpcSignature,
  wallet,
  address,
  path = 'solana-1',
  domainId = 1
}: {
  requestMpcSignature?: SolanaMpcSignatureRequest | null;
  wallet?: unknown;
  address?: unknown;
  path?: string;
  domainId?: number;
} = {}): SolanaMessageSigner {
  if (typeof requestMpcSignature !== 'function') {
    throw new SolanaTransferError('SOLANA_MPC_SIGNER_REQUIRED', 'requestMpcSignature is required for MPC signing');
  }
  const requestMpc: SolanaMpcSignatureRequest = requestMpcSignature;
  const signerAddress = String(address || '').trim();
  if (!isValidSolanaAddress(signerAddress)) {
    throw new SolanaTransferError('SOLANA_SIGNER_ADDRESS_INVALID', 'Invalid Solana MPC signer address');
  }
  return {
    address: signerAddress,
    async signMessage(messageBytes: Uint8Array): Promise<Uint8Array> {
      const res = (await requestMpc({
        wallet,
        payloadBytes: messageBytes,
        path: path || 'solana-1',
        domainId
      })) as { mpcSignature?: { signature?: unknown } | null } | null | undefined;
      const sigObj = res && res.mpcSignature;
      const sig = sigObj ? normalizeSignature(sigObj.signature) : null;
      if (!sig || sig.length !== SOLANA_SIGNATURE_LENGTH) {
        throw new SolanaTransferError('SOLANA_MPC_SIGNATURE_INVALID', 'NEAR MPC did not return a valid 64-byte Ed25519 signature');
      }
      return sig;
    }
  };
}

async function signSolanaMessage({
  signer,
  messageBytes,
  feePayer
}: {
  signer?: SolanaMessageSigner | null;
  messageBytes: Uint8Array;
  feePayer: string;
}): Promise<Uint8Array> {
  if (!signer || typeof signer.signMessage !== 'function') {
    throw new SolanaTransferError('SOLANA_SIGNER_REQUIRED', 'A real Solana signer is required');
  }
  if (String(signer.address || '').trim() !== String(feePayer || '').trim()) {
    throw new SolanaTransferError('SOLANA_SIGNER_MISMATCH', 'Solana signer address does not match fee payer', {
      signerAddress: signer.address,
      feePayer
    });
  }
  let sig: Uint8Array | null;
  try {
    sig = normalizeSignature(await signer.signMessage(messageBytes));
  } catch (err) {
    if (err && (err as { name?: unknown }).name === 'SolanaTransferError') throw err;
    const wrapped = new SolanaTransferError('SOLANA_SIGN_FAILED', ((err as { message?: string } | null)?.message) || 'Solana transaction signing failed');
    wrapped.cause = err;
    throw wrapped;
  }
  if (!sig || sig.length !== SOLANA_SIGNATURE_LENGTH) {
    throw new SolanaTransferError('SOLANA_SIGNATURE_INVALID', 'Solana signer returned no valid 64-byte signature');
  }
  return sig;
}

function defaultSleep(ms: number): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 完整转账生命周期：取 blockhash → 编译消息 → 签名 → 广播 → 轮询确认。
 * runRpc(method, params, timeoutMs) 由调用方注入（沿用旧 RPC 池/故障转移）；返回 `{ txHash, explorerUrl }`。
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
}: SolanaSendTransactionArgs = {}): Promise<{ txHash: string; explorerUrl: string }> {
  if (typeof runRpc !== 'function') {
    throw new SolanaTransferError('SOLANA_RPC_REQUIRED', 'Solana RPC executor is required');
  }
  const callRpc: SolanaTransferRunRpc = runRpc;
  const feePayerKey = String(feePayer || signer?.address || '').trim();
  if (!isValidSolanaAddress(feePayerKey)) {
    throw new SolanaTransferError('SOLANA_FEE_PAYER_INVALID', 'Invalid Solana fee payer address');
  }

  const blockhashRes = await callRpc('getLatestBlockhash', [{ commitment: 'finalized' }]);
  const blockhashValue = blockhashRes ? (blockhashRes as { value?: { blockhash?: string } | null }).value : null;
  const blockhashStr = blockhashValue && blockhashValue.blockhash;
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

  let txHash: unknown;
  try {
    txHash = await callRpc(
      'sendTransaction',
      [signedBase64, { encoding: 'base64', skipPreflight: false, maxRetries: 3 }],
      sendTimeoutMs
    );
  } catch (err) {
    if (err && typeof err === 'object') (err as { solanaStage?: string }).solanaStage = 'broadcast';
    throw err;
  }
  if (!txHash) {
    throw new SolanaTransferError('SOLANA_BROADCAST_FAILED', 'Solana sendTransaction returned no signature');
  }

  const deadline = now() + Number(timeoutMs || 0);
  while (now() < deadline) {
    const statusRes = await Promise.resolve()
      .then(() => callRpc('getSignatureStatuses', [[txHash], { searchTransactionHistory: true }], 5000))
      .catch(() => null);
    const statusValue = statusRes ? (statusRes as { value?: unknown }).value : null;
    const status = Array.isArray(statusValue)
      ? (statusValue[0] as { err?: unknown; confirmationStatus?: unknown; meta?: { err?: unknown } | null } | null)
      : null;
    if (status) {
      const txErr = status.err ?? (status.meta && status.meta.err) ?? null;
      if (txErr !== null && txErr !== undefined) {
        throw new SolanaTransferError('SOLANA_TX_FAILED', `Solana transaction failed (tx: ${txHash})`, { txHash, txErr });
      }
      if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
        return { txHash: String(txHash), explorerUrl: `${explorerBase || ''}${txHash}` };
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
