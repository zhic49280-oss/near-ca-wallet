// Chains 层 · Pearl (PRL) Taproot UTXO 原生转账：交易构建、BIP-340 签名与广播。
// 依赖规则：只使用注入的 crypto（地址解码 / sha256 / taggedHash / Schnorr 签名）与注入的网络请求函数；
// 不依赖 UI / Domain / 旧全局，不产生假签名或假哈希。
import {
  UtxoPlanError,
  planUtxoTransferFees,
  sortUtxosByValueDesc,
  utxoValue
} from '../utxo/fee-plan.ts';
import {
  bytesToHex,
  concatBytes,
  encodeU32LE,
  encodeU64LE,
  encodeVarInt,
  reverseHexBytes
} from '../utxo/bytes.ts';

export {
  bytesToHex,
  concatBytes,
  encodeU32LE,
  encodeU64LE,
  encodeVarInt,
  reverseHexBytes
} from '../utxo/bytes.ts';

export const PEARL_DUST_GRAINS = 546n;
import { PEARL_MIN_FEE_GRAINS } from '../../shared/fees.ts';
export { PEARL_MIN_FEE_GRAINS };
export const PEARL_DEFAULT_FEE_PER_KB = 0.0066;
export const PEARL_COINBASE_MATURITY = 100;

const PEARL_BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/** Bech32/Bech32m 解码结果（Infra crypto 的形状，只声明本层读取的字段）。 */
export interface PearlDecodedAddress {
  valid?: boolean;
  hrp?: string;
  witnessVersion?: number;
  programBytes?: ArrayLike<number> | null;
}

/** 注入的 Pearl crypto 引擎端口（BIP-340 签名 / taggedHash / 地址解码）。 */
export interface PearlCryptoEngine {
  decodeBech32m(address: string): PearlDecodedAddress | null | undefined;
  sha256Bytes(bytes: Uint8Array): Uint8Array;
  taggedHash(tag: string, message: Uint8Array): Uint8Array;
  signSchnorrBip340(sighash: Uint8Array, privateKeyHex: string): Uint8Array | null | undefined;
  [method: string]: unknown;
}

/** UTXO 形状（节点返回的链上输出，面额单位 grains）。 */
export interface PearlUtxo {
  txid?: string;
  vout?: number | string;
  value?: string | number | bigint | null;
  confirmations?: number | string | null;
  coinbase?: boolean;
  [field: string]: unknown;
}

/** crypto 注入参数（`crypto` 缺失时明确抛 PEARL_CRYPTO_REQUIRED）。 */
export interface PearlCryptoArgs {
  crypto?: PearlCryptoEngine | null;
  address?: unknown;
}

/** 已签名交易构建结果（与旧层返回形状一致）。 */
export interface PearlBuiltTx {
  rawHex: string;
  feeGrains: string;
  changeGrains: string;
  inputCount: number;
  outputCount: number;
}

/** 选币 + 手续费规划结果。 */
export interface PearlFeePlan {
  feeGrains: string;
  sendGrains: string;
  hasChange: boolean;
  inputCount: number;
}

/** 节点广播响应（blockbook `/api/v2/sendtx/`）。 */
export interface PearlBroadcastResponse {
  result?: string;
  error?: unknown;
  [field: string]: unknown;
}

/** 注入的广播传输：返回 txid 字符串或节点 JSON。 */
export type PearlBroadcastPort = (rawHex: string) => Promise<unknown> | unknown;

/** 注入的通用节点请求（blockbook 路径 + options）。 */
export type PearlRequestPort = (
  path: string,
  options: Record<string, unknown>
) => Promise<unknown> | unknown;

export class PearlTransferError extends Error {
  code: string;
  availableRaw?: string;
  requiredRaw?: string;
  dustLimit?: string;
  serverError?: string | null;
  [field: string]: unknown;

  constructor(code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'PearlTransferError';
    this.code = code;
    Object.assign(this, extra);
  }
}

function assertCrypto(
  crypto: PearlCryptoEngine | null | undefined,
  methods: string[]
): asserts crypto is PearlCryptoEngine {
  if (!crypto || typeof crypto !== 'object') {
    throw new PearlTransferError('PEARL_CRYPTO_REQUIRED', 'Pearl crypto engine is required');
  }
  for (const name of methods) {
    if (typeof crypto[name] !== 'function') {
      throw new PearlTransferError('PEARL_CRYPTO_REQUIRED', `Pearl crypto engine is missing ${name}`);
    }
  }
}

function pearlBech32Polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) {
      if ((b >> i) & 1) chk ^= GEN[i];
    }
  }
  return chk;
}

/** 解码 Pearl 的 bech32（witness v0 地址，如 prl1q…）。旧链只对 v1 走 decodeBech32m。 */
export function pearlDecodeBech32V0(address: unknown): PearlDecodedAddress | null {
  const lower = String(address || '').trim().toLowerCase();
  const sep = lower.lastIndexOf('1');
  if (sep <= 0 || sep + 7 > lower.length) return null;
  const hrp = lower.slice(0, sep);
  const data: number[] = [];
  for (const ch of lower.slice(sep + 1)) {
    const idx = PEARL_BECH32_CHARSET.indexOf(ch);
    if (idx === -1) return null;
    data.push(idx);
  }
  const exp: number[] = [];
  for (let i = 0; i < hrp.length; i += 1) exp.push(hrp.charCodeAt(i) >> 5);
  exp.push(0);
  for (let i = 0; i < hrp.length; i += 1) exp.push(hrp.charCodeAt(i) & 31);
  if (pearlBech32Polymod(exp.concat(data)) !== 1) return null;
  const vals = data.slice(0, -6);
  if (vals.length < 1 || vals[0] !== 0) return null;
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const v of vals.slice(1)) {
    acc = (acc << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 0xff)) return null;
  return { valid: true, hrp, witnessVersion: 0, programBytes: out };
}

/** 收款地址脚本：支持 prl1p…（P2TR）与 prl1q…（P2WPKH/P2WSH）。 */
export function pearlScriptPubKey({ crypto, address }: PearlCryptoArgs = {}): Uint8Array {
  assertCrypto(crypto, ['decodeBech32m']);
  const addr = String(address || '').trim();
  const decoded = crypto.decodeBech32m(addr);
  if (
    decoded &&
    decoded.valid &&
    decoded.hrp === 'prl' &&
    decoded.witnessVersion === 1 &&
    decoded.programBytes &&
    decoded.programBytes.length === 32
  ) {
    const spk = new Uint8Array(34);
    spk[0] = 0x51; // OP_1 (SegWit v1 P2TR)
    spk[1] = 0x20;
    spk.set(Uint8Array.from(decoded.programBytes), 2);
    return spk;
  }
  const v0 = pearlDecodeBech32V0(addr);
  if (
    v0 &&
    v0.valid &&
    v0.hrp === 'prl' &&
    v0.witnessVersion === 0 &&
    ((v0.programBytes as ArrayLike<number>).length === 20 ||
      (v0.programBytes as ArrayLike<number>).length === 32)
  ) {
    const programBytes = v0.programBytes as ArrayLike<number>;
    const spk = new Uint8Array(2 + programBytes.length);
    spk[0] = 0x00; // OP_0
    spk[1] = programBytes.length;
    spk.set(Uint8Array.from(programBytes), 2);
    return spk;
  }
  throw new PearlTransferError('PEARL_ADDRESS_INVALID', 'Invalid Pearl address');
}

/** 发送方脚本：必须是 prl1p… P2TR（key-path spend）。 */
export function pearlTaprootScriptPubKey({ crypto, address }: PearlCryptoArgs = {}): Uint8Array {
  assertCrypto(crypto, ['decodeBech32m']);
  const decoded = crypto.decodeBech32m(String(address || '').trim());
  if (
    !decoded ||
    !decoded.valid ||
    decoded.hrp !== 'prl' ||
    decoded.witnessVersion !== 1 ||
    !decoded.programBytes ||
    decoded.programBytes.length !== 32
  ) {
    throw new PearlTransferError('PEARL_ADDRESS_INVALID', 'Invalid Pearl address');
  }
  const spk = new Uint8Array(34);
  spk[0] = 0x51;
  spk[1] = 0x20;
  spk.set(Uint8Array.from(decoded.programBytes), 2);
  return spk;
}

/** 只保留可花费 UTXO：有 txid/vout、面额为正值、coinbase 需 100 确认。 */
export function filterSpendablePearlUtxos(utxos: unknown = []): PearlUtxo[] {
  return (Array.isArray(utxos) ? utxos : []).filter((u: PearlUtxo) => {
    if (!u || !u.txid || u.vout === undefined) return false;
    if (utxoValue(u) === null) return false;
    const conf = Number(u.confirmations ?? 0);
    if (u.coinbase && (!Number.isFinite(conf) || conf < PEARL_COINBASE_MATURITY)) return false;
    return true;
  });
}

/** PRL 费率（PRL/KB）→ 本次交易手续费（grains）。 */
export function computePearlFeeGrains({ feePerKb, vbytes }: { feePerKb?: unknown; vbytes?: unknown } = {}): bigint {
  const rate = Number(feePerKb);
  const vb = Number(vbytes);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new PearlTransferError('PEARL_FEE_RATE_INVALID', 'Pearl fee rate must be positive');
  }
  const grains = Math.ceil((rate * 1e8 * vb) / 1000);
  return BigInt(Math.max(Number(PEARL_MIN_FEE_GRAINS), grains));
}

/** `buildPearlTaprootTx` 入参。 */
export interface PearlBuildTxArgs {
  crypto?: PearlCryptoEngine | null;
  fromAddress?: unknown;
  toAddress?: unknown;
  amountGrains?: unknown;
  feeGrains?: unknown;
  utxos?: unknown;
  tweakedPrivateKeyHex?: string | null;
}

/**
 * 构建并签名的 Pearl SegWit v1 (Taproot key-path) 交易。
 * 返回 { rawHex, feeGrains, changeGrains, inputCount, outputCount }，与旧层返回形状一致。
 */
export function buildPearlTaprootTx({
  crypto,
  fromAddress,
  toAddress,
  amountGrains,
  feeGrains,
  utxos = [],
  tweakedPrivateKeyHex
}: PearlBuildTxArgs = {}): PearlBuiltTx {
  assertCrypto(crypto, ['decodeBech32m', 'sha256Bytes', 'taggedHash', 'signSchnorrBip340']);
  if (!tweakedPrivateKeyHex) {
    throw new PearlTransferError('PEARL_SIGNER_UNAVAILABLE', 'Pearl signing key unavailable');
  }
  let sendAmt: bigint;
  try {
    sendAmt = BigInt(String(amountGrains || '0'));
  } catch (_) {
    throw new PearlTransferError('PEARL_AMOUNT_INVALID', 'Transfer amount must be positive');
  }
  let feeAmt: bigint;
  try {
    feeAmt = BigInt(String(feeGrains || '0'));
  } catch (_) {
    throw new PearlTransferError('PEARL_FEE_INVALID', 'Pearl miner fee must be positive');
  }
  if (sendAmt <= 0n) throw new PearlTransferError('PEARL_AMOUNT_INVALID', 'Transfer amount must be positive');
  if (sendAmt < PEARL_DUST_GRAINS) {
    throw new PearlTransferError('PEARL_AMOUNT_TOO_SMALL', 'Pearl transfer amount is below minimum threshold');
  }
  if (feeAmt <= 0n) throw new PearlTransferError('PEARL_FEE_INVALID', 'Pearl miner fee must be positive');

  const sortedUtxos = sortUtxosByValueDesc(utxos as unknown[]);
  const selected: PearlUtxo[] = [];
  let totalIn = 0n;
  const needed = sendAmt + feeAmt;
  for (const u of sortedUtxos) {
    selected.push(u);
    totalIn += utxoValue(u) as bigint;
    if (totalIn >= needed) break;
  }
  if (totalIn < needed) {
    throw new PearlTransferError('PEARL_INSUFFICIENT_UTXO', 'Insufficient PRL UTXO balance', {
      availableRaw: totalIn.toString(),
      requiredRaw: needed.toString(),
      dustLimit: PEARL_DUST_GRAINS.toString()
    });
  }

  const fromSpk = pearlTaprootScriptPubKey({ crypto, address: fromAddress });
  const toSpk = pearlScriptPubKey({ crypto, address: toAddress });
  const changeAmt = totalIn - sendAmt - feeAmt;
  const outputs: Array<{ value: bigint; spk: Uint8Array }> = [{ value: sendAmt, spk: toSpk }];
  if (changeAmt >= PEARL_DUST_GRAINS) {
    outputs.push({ value: changeAmt, spk: fromSpk });
  }

  const versionBytes = encodeU32LE(2);
  const locktimeBytes = encodeU32LE(0);
  const seqBytes = new Uint8Array([0xfd, 0xff, 0xff, 0xff]); // RBF 0xfffffffd

  const prevoutsBuf = concatBytes(
    selected.map((u) => concatBytes([reverseHexBytes(u.txid), encodeU32LE(u.vout)]))
  );
  const amountsBuf = concatBytes(selected.map((u) => encodeU64LE((utxoValue(u) as bigint).toString())));
  const spksBuf = concatBytes(
    selected.map(() => concatBytes([encodeVarInt(fromSpk.length), fromSpk]))
  );
  const seqsBuf = concatBytes(selected.map(() => seqBytes));
  const outsBuf = concatBytes(
    outputs.map((o) => concatBytes([encodeU64LE(o.value.toString()), encodeVarInt(o.spk.length), o.spk]))
  );

  const shaPrevouts = crypto.sha256Bytes(prevoutsBuf);
  const shaAmounts = crypto.sha256Bytes(amountsBuf);
  const shaSpks = crypto.sha256Bytes(spksBuf);
  const shaSeqs = crypto.sha256Bytes(seqsBuf);
  const shaOuts = crypto.sha256Bytes(outsBuf);

  const witnesses: Uint8Array[] = [];
  for (let i = 0; i < selected.length; i += 1) {
    const sigMsg = concatBytes([
      new Uint8Array([0x00]), // epoch
      new Uint8Array([0x00]), // SIGHASH_DEFAULT
      versionBytes,
      locktimeBytes,
      shaPrevouts,
      shaAmounts,
      shaSpks,
      shaSeqs,
      shaOuts,
      new Uint8Array([0x00]), // spend_type (key-path, no annex)
      encodeU32LE(i)
    ]);
    const sighash = crypto.taggedHash('TapSighash', sigMsg);
    const sig64 = crypto.signSchnorrBip340(sighash, tweakedPrivateKeyHex);
    if (!sig64 || sig64.length !== 64) {
      throw new PearlTransferError('PEARL_SIGNATURE_INVALID', 'Pearl signer returned an invalid signature');
    }
    witnesses.push(concatBytes([new Uint8Array([0x01, 0x40]), sig64]));
  }

  const rawBytes = concatBytes([
    versionBytes,
    new Uint8Array([0x00, 0x01]), // SegWit marker & flag
    encodeVarInt(selected.length),
    ...selected.map((u) =>
      concatBytes([reverseHexBytes(u.txid), encodeU32LE(u.vout), new Uint8Array([0x00]), seqBytes])
    ),
    encodeVarInt(outputs.length),
    ...outputs.map((o) =>
      concatBytes([encodeU64LE(o.value.toString()), encodeVarInt(o.spk.length), o.spk])
    ),
    ...witnesses,
    locktimeBytes
  ]);

  const hasChange = changeAmt >= PEARL_DUST_GRAINS;
  const actualFee = hasChange ? feeAmt : totalIn - sendAmt;
  return {
    rawHex: bytesToHex(rawBytes),
    feeGrains: actualFee.toString(),
    changeGrains: hasChange ? changeAmt.toString() : '0',
    inputCount: selected.length,
    outputCount: outputs.length
  };
}

/** `planPearlTransferFees` 入参。 */
export interface PearlPlanArgs {
  utxos?: unknown;
  amountGrains?: unknown;
  feePerKb?: unknown;
  feeDeductMode?: 'extra' | 'internal';
}

/**
 * 选币 + 手续费规划（不签名、不触网）。
 * 返回 { feeGrains, sendGrains, hasChange, inputCount }。
 */
export function planPearlTransferFees({
  utxos = [],
  amountGrains,
  feePerKb,
  feeDeductMode = 'extra'
}: PearlPlanArgs = {}): PearlFeePlan {
  let amountRaw: bigint;
  try {
    amountRaw = BigInt(String(amountGrains || '0'));
  } catch (_) {
    throw new PearlTransferError('PEARL_AMOUNT_INVALID', 'Transfer amount must be positive');
  }
  if (amountRaw <= 0n) {
    throw new PearlTransferError('PEARL_AMOUNT_INVALID', 'Transfer amount must be positive');
  }
  let plan: ReturnType<typeof planUtxoTransferFees>;
  try {
    plan = planUtxoTransferFees({
      utxos: sortUtxosByValueDesc(utxos as unknown[]),
      amountRaw,
      feeDeductMode,
      dust: PEARL_DUST_GRAINS,
      computeFee: (vbytes: number) => computePearlFeeGrains({ feePerKb, vbytes })
    });
  } catch (err) {
    if (err instanceof UtxoPlanError) {
      throw new PearlTransferError(err.code, err.message);
    }
    throw err;
  }
  return {
    feeGrains: plan.feeRaw.toString(),
    sendGrains: plan.sendRaw.toString(),
    hasChange: plan.hasChange,
    inputCount: plan.inputCount
  };
}

/** `broadcastPearlTx` 入参。 */
export interface PearlBroadcastArgs {
  request?: PearlRequestPort | null;
  broadcast?: PearlBroadcastPort | null;
  rawHex?: string;
}

/**
 * 广播已签名交易。
 * broadcast(rawHex) 必须返回 txHash 字符串；未注入时退回 request POST /api/v2/sendtx/。
 */
export async function broadcastPearlTx({
  request,
  broadcast,
  rawHex
}: PearlBroadcastArgs = {}): Promise<string> {
  let res: unknown;
  if (typeof broadcast === 'function') {
    res = await broadcast(rawHex as string);
  } else if (typeof request === 'function') {
    res = await request('/api/v2/sendtx/', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: rawHex
    });
  } else {
    throw new PearlTransferError('PEARL_BROADCAST_REQUIRED', 'Pearl broadcast transport is required');
  }
  const txHash = typeof res === 'string' ? res.trim() : res ? (res as PearlBroadcastResponse).result : '';
  if (!txHash) {
    const serverError = res && typeof res === 'object' ? (res as PearlBroadcastResponse).error : '';
    throw new PearlTransferError('PEARL_BROADCAST_FAILED', String(serverError) || 'Pearl transaction broadcast failed', {
      serverError: serverError || null
    });
  }
  return txHash;
}

function defaultSleep(ms: number): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `waitForPearlTransaction` 入参。 */
export interface PearlWaitArgs {
  getTx?: ((txHash: string) => Promise<unknown> | unknown) | null;
  txHash?: string;
  timeoutMs?: number | string;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/**
 * 轮询交易是否已被节点收录（可选人工核验步骤；超时返回 null 由调用方决定文案）。
 * getTx(txHash) 返回节点交易对象或 null；sleep / now 可注入以便确定性测试。
 */
export async function waitForPearlTransaction({
  getTx,
  txHash,
  timeoutMs = 30000,
  pollMs = 3000,
  sleep = defaultSleep,
  now = () => Date.now()
}: PearlWaitArgs = {}): Promise<unknown> {
  if (typeof getTx !== 'function') {
    throw new PearlTransferError('PEARL_TX_POLLER_REQUIRED', 'getTx is required');
  }
  if (!txHash) throw new PearlTransferError('PEARL_TX_HASH_MISSING', 'Pearl transaction hash is required');
  const deadline = now() + Number(timeoutMs || 0);
  while (now() < deadline) {
    const tx = await Promise.resolve()
      .then(() => getTx(txHash))
      .catch(() => null);
    if (tx) return tx;
    await sleep(pollMs);
  }
  return null;
}
