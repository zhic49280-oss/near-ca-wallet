// Chains 层 · Bitcoin (BTC) BIP-86 Taproot 原生转账：交易构建、BIP-340 签名、本地验签与广播。
// 依赖规则：只使用注入的 crypto 与注入的广播函数；不依赖 UI / Domain / 旧全局，不产生假签名或假哈希。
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

export const BTC_DUST_SATS = 546n;
import { BTC_MIN_FEE_SATS } from '../../shared/fees.ts';
export { BTC_MIN_FEE_SATS };
export const BTC_COINBASE_MATURITY = 100;

/** Bech32/Bech32m 解码结果（Infra crypto 的形状，只声明本层读取的字段）。 */
export interface BitcoinDecodedAddress {
  valid?: boolean;
  hrp?: string;
  witnessVersion?: number;
  programBytes?: ArrayLike<number> | null;
}

/** 注入的 Bitcoin crypto 引擎端口（BIP-340 签名 / 本地验签 / 地址解码）。 */
export interface BitcoinCryptoEngine {
  decodeBech32m(address: string): BitcoinDecodedAddress | null | undefined;
  sha256Bytes(bytes: Uint8Array): Uint8Array;
  taggedHash(tag: string, message: Uint8Array): Uint8Array;
  signSchnorrBip340(sighash: Uint8Array, privateKeyHex: string): Uint8Array | null | undefined;
  verifySchnorrBip340?(signature: Uint8Array, sighash: Uint8Array, publicKey: Uint8Array): boolean;
  decodeBech32?(address: string): BitcoinDecodedAddress | null | undefined;
  base58CheckDecode?(address: string): Uint8Array | null | undefined;
  [method: string]: unknown;
}

/** UTXO 形状（Esplora `/address/:addr/utxo` 元素，面额单位 sats）。 */
export interface BitcoinUtxo {
  txid?: string;
  vout?: number | string;
  value?: string | number | bigint | null;
  confirmations?: number | string | null;
  coinbase?: boolean;
  status?: { coinbase?: boolean; confirmed?: boolean } | null;
  [field: string]: unknown;
}

/** crypto 注入参数（`crypto` 缺失时明确抛 BTC_CRYPTO_REQUIRED）。 */
export interface BitcoinCryptoArgs {
  crypto?: BitcoinCryptoEngine | null;
  address?: unknown;
}

/** 已签名交易构建结果。 */
export interface BitcoinBuiltTx {
  rawHex: string;
  feeSats: string;
  changeSats: string;
  inputCount: number;
  outputCount: number;
}

/** 选币 + 手续费规划结果。 */
export interface BitcoinFeePlan {
  feeSats: string;
  sendSats: string;
  hasChange: boolean;
  inputCount: number;
  satPerVbyte: number;
}

export class BitcoinTransferError extends Error {
  code: string;
  availableRaw?: string;
  requiredRaw?: string;
  dustLimit?: string;
  serverError?: string | null;
  [field: string]: unknown;

  constructor(code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'BitcoinTransferError';
    this.code = code;
    Object.assign(this, extra);
  }
}

function assertCrypto(
  crypto: BitcoinCryptoEngine | null | undefined,
  methods: string[]
): asserts crypto is BitcoinCryptoEngine {
  if (!crypto || typeof crypto !== 'object') {
    throw new BitcoinTransferError('BTC_CRYPTO_REQUIRED', 'Bitcoin crypto engine is required');
  }
  for (const name of methods) {
    if (typeof crypto[name] !== 'function') {
      throw new BitcoinTransferError('BTC_CRYPTO_REQUIRED', `Bitcoin crypto engine is missing ${name}`);
    }
  }
}

function taprootSpkFromProgram(programBytes: ArrayLike<number>): Uint8Array {
  const spk = new Uint8Array(34);
  spk[0] = 0x51; // OP_1
  spk[1] = 0x20; // push 32 bytes
  spk.set(Uint8Array.from(programBytes), 2);
  return spk;
}

/** 发送方脚本：必须是 bc1p… P2TR（BIP-86 key-path spend）。 */
export function bitcoinTaprootScriptPubKey({ crypto, address }: BitcoinCryptoArgs = {}): Uint8Array {
  assertCrypto(crypto, ['decodeBech32m']);
  const decoded = crypto.decodeBech32m(String(address || '').trim());
  if (
    !decoded ||
    !decoded.valid ||
    decoded.hrp !== 'bc' ||
    decoded.witnessVersion !== 1 ||
    !decoded.programBytes ||
    decoded.programBytes.length !== 32
  ) {
    throw new BitcoinTransferError('BTC_ADDRESS_INVALID', 'Invalid Bitcoin address');
  }
  return taprootSpkFromProgram(decoded.programBytes);
}

/** 收款地址脚本：支持 bc1p（P2TR）、bc1q（P2WPKH/P2WSH）、1…（P2PKH）、3…（P2SH）。 */
export function bitcoinScriptPubKey({ crypto, address }: BitcoinCryptoArgs = {}): Uint8Array {
  assertCrypto(crypto, ['decodeBech32m']);
  const addr = String(address || '').trim();
  if (!addr) throw new BitcoinTransferError('BTC_ADDRESS_REQUIRED', 'Bitcoin recipient address required');
  const bech32m = crypto.decodeBech32m(addr);
  if (
    bech32m &&
    bech32m.valid &&
    bech32m.hrp === 'bc' &&
    bech32m.witnessVersion === 1 &&
    bech32m.programBytes &&
    bech32m.programBytes.length === 32
  ) {
    return taprootSpkFromProgram(bech32m.programBytes);
  }
  if (typeof crypto.decodeBech32 === 'function') {
    const bech32v0 = crypto.decodeBech32(addr);
    if (
      bech32v0 &&
      bech32v0.valid &&
      bech32v0.hrp === 'bc' &&
      bech32v0.witnessVersion === 0 &&
      bech32v0.programBytes &&
      (bech32v0.programBytes.length === 20 || bech32v0.programBytes.length === 32)
    ) {
      const programBytes = bech32v0.programBytes;
      const spk = new Uint8Array(2 + programBytes.length);
      spk[0] = 0x00; // OP_0
      spk[1] = programBytes.length;
      spk.set(Uint8Array.from(programBytes), 2);
      return spk;
    }
  }
  if (/^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(addr) && typeof crypto.base58CheckDecode === 'function') {
    try {
      const payload = crypto.base58CheckDecode(addr);
      if (payload && payload.length === 21) {
        if (payload[0] === 0x00) {
          // P2PKH: OP_DUP OP_HASH160 PUSH20 <hash160> OP_EQUALVERIFY OP_CHECKSIG
          return concatBytes([new Uint8Array([0x76, 0xa9, 0x14]), payload.slice(1), new Uint8Array([0x88, 0xac])]);
        }
        if (payload[0] === 0x05) {
          // P2SH: OP_HASH160 PUSH20 <hash160> OP_EQUAL
          return concatBytes([new Uint8Array([0xa9, 0x14]), payload.slice(1), new Uint8Array([0x87])]);
        }
      }
    } catch (_) {
      // 落到统一错误
    }
  }
  throw new BitcoinTransferError('BTC_ADDRESS_INVALID', 'Invalid or unsupported Bitcoin address');
}

/** 只保留可花费 UTXO：有 txid/vout、面额为正、coinbase 需 100 确认。 */
export function filterSpendableBitcoinUtxos(utxos: unknown = []): BitcoinUtxo[] {
  return (Array.isArray(utxos) ? utxos : []).filter((u: BitcoinUtxo) => {
    if (!u || !u.txid || u.vout === undefined) return false;
    if (u.coinbase || (u.status && u.status.coinbase)) {
      const confs = Number(u.confirmations);
      if (!Number.isFinite(confs) || confs < BTC_COINBASE_MATURITY) return false;
    }
    return utxoValue(u) !== null;
  });
}

/** sat/vB 费率 → 本次交易手续费（sats）。 */
export function computeBitcoinFeeSats({
  satPerVbyte,
  vbytes
}: { satPerVbyte?: unknown; vbytes?: unknown } = {}): bigint {
  const rate = Number(satPerVbyte);
  const vb = Number(vbytes);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new BitcoinTransferError('BTC_FEE_RATE_INVALID', 'Bitcoin fee rate must be positive');
  }
  return BigInt(Math.max(Number(BTC_MIN_FEE_SATS), Math.ceil(vb * rate)));
}

/** `buildBitcoinTaprootTx` 入参。 */
export interface BitcoinBuildTxArgs {
  crypto?: BitcoinCryptoEngine | null;
  fromAddress?: unknown;
  toAddress?: unknown;
  amountSats?: unknown;
  feeSats?: unknown;
  utxos?: unknown;
  tweakedPrivateKeyHex?: string | null;
  verifySignature?: boolean;
}

/**
 * 构建并签名的 Bitcoin SegWit v1 (Taproot key-path) 交易。
 * 签名后用发送方 x-only 公钥做 BIP-340 本地验签（旧层行为），验签失败直接抛错。
 * 返回 { rawHex, feeSats, changeSats, inputCount, outputCount }。
 */
export function buildBitcoinTaprootTx({
  crypto,
  fromAddress,
  toAddress,
  amountSats,
  feeSats,
  utxos = [],
  tweakedPrivateKeyHex,
  verifySignature = true
}: BitcoinBuildTxArgs = {}): BitcoinBuiltTx {
  assertCrypto(crypto, ['decodeBech32m', 'sha256Bytes', 'taggedHash', 'signSchnorrBip340']);
  if (!tweakedPrivateKeyHex) {
    throw new BitcoinTransferError('BTC_SIGNER_UNAVAILABLE', 'Bitcoin account key unavailable');
  }
  let sendAmt: bigint;
  try {
    sendAmt = BigInt(String(amountSats || '0'));
  } catch (_) {
    throw new BitcoinTransferError('BTC_AMOUNT_INVALID', 'Invalid Bitcoin transfer amount');
  }
  let feeAmt: bigint;
  try {
    feeAmt = BigInt(String(feeSats || '0'));
  } catch (_) {
    throw new BitcoinTransferError('BTC_FEE_INVALID', 'Bitcoin miner fee must be positive');
  }
  if (sendAmt < BTC_DUST_SATS) {
    throw new BitcoinTransferError('BTC_AMOUNT_DUST', 'BTC transfer amount must be at least 0.00000546 BTC (dust limit)');
  }
  if (feeAmt <= 0n) {
    throw new BitcoinTransferError('BTC_FEE_INVALID', 'BTC miner fee must be positive');
  }

  const sortedUtxos = sortUtxosByValueDesc(utxos as unknown[]);
  const selected: BitcoinUtxo[] = [];
  let totalIn = 0n;
  const needed = sendAmt + feeAmt;
  for (const u of sortedUtxos) {
    selected.push(u);
    totalIn += utxoValue(u) as bigint;
    if (totalIn >= needed) break;
  }
  if (totalIn < needed) {
    throw new BitcoinTransferError('BTC_INSUFFICIENT_UTXO', 'Insufficient BTC balance', {
      availableRaw: totalIn.toString(),
      requiredRaw: needed.toString(),
      dustLimit: BTC_DUST_SATS.toString()
    });
  }

  const fromSpk = bitcoinTaprootScriptPubKey({ crypto, address: fromAddress });
  const fromXOnly = fromSpk.slice(2, 34);
  const toSpk = bitcoinScriptPubKey({ crypto, address: toAddress });
  const changeAmt = totalIn - sendAmt - feeAmt;
  const hasChange = changeAmt >= BTC_DUST_SATS;
  const outputs: Array<{ value: bigint; spk: Uint8Array }> = [{ value: sendAmt, spk: toSpk }];
  if (hasChange) {
    outputs.push({ value: changeAmt, spk: fromSpk });
  }
  const actualFee = totalIn - sendAmt - (hasChange ? changeAmt : 0n);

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
  const canVerify = verifySignature && typeof crypto.verifySchnorrBip340 === 'function';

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
      throw new BitcoinTransferError('BTC_SIGNATURE_INVALID', 'Bitcoin signer returned an invalid signature');
    }
    const verify = canVerify ? crypto.verifySchnorrBip340 : null;
    if (verify && !verify(sig64, sighash, fromXOnly)) {
      throw new BitcoinTransferError(
        'BTC_SIGNATURE_VERIFY_FAILED',
        'Bitcoin transaction signature verification failed'
      );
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

  return {
    rawHex: bytesToHex(rawBytes),
    feeSats: actualFee.toString(),
    changeSats: hasChange ? changeAmt.toString() : '0',
    inputCount: selected.length,
    outputCount: outputs.length
  };
}

/** `planBitcoinTransferFees` 入参。 */
export interface BitcoinPlanArgs {
  utxos?: unknown;
  amountSats?: unknown;
  feeRateSatVb?: unknown;
  feeDeductMode?: 'extra' | 'internal';
}

/**
 * 选币 + 手续费规划（不签名、不触网）。
 * 返回 { feeSats, sendSats, hasChange, inputCount, satPerVbyte }。
 */
export function planBitcoinTransferFees({
  utxos = [],
  amountSats,
  feeRateSatVb,
  feeDeductMode = 'extra'
}: BitcoinPlanArgs = {}): BitcoinFeePlan {
  const rate = Number(feeRateSatVb);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new BitcoinTransferError('BTC_FEE_RATE_UNAVAILABLE', 'Failed to fetch live Bitcoin fee rate');
  }
  const satPerVbyte = Math.max(1, rate);
  let amountRaw: bigint;
  try {
    amountRaw = BigInt(String(amountSats || '0'));
  } catch (_) {
    throw new BitcoinTransferError('BTC_AMOUNT_INVALID', 'Invalid Bitcoin transfer amount');
  }
  if (amountRaw <= 0n) {
    throw new BitcoinTransferError('BTC_AMOUNT_INVALID', 'Invalid Bitcoin transfer amount');
  }
  let plan: ReturnType<typeof planUtxoTransferFees>;
  try {
    plan = planUtxoTransferFees({
      utxos: sortUtxosByValueDesc(utxos as unknown[]),
      amountRaw,
      feeDeductMode,
      dust: BTC_DUST_SATS,
      computeFee: (vbytes: number) => computeBitcoinFeeSats({ satPerVbyte, vbytes })
    });
  } catch (err) {
    if (err instanceof UtxoPlanError) {
      throw new BitcoinTransferError(err.code, err.message);
    }
    throw err;
  }
  return {
    feeSats: plan.feeRaw.toString(),
    sendSats: plan.sendRaw.toString(),
    hasChange: plan.hasChange,
    inputCount: plan.inputCount,
    satPerVbyte
  };
}

/** `broadcastBitcoinTx` 入参。 */
export interface BitcoinBroadcastArgs {
  broadcast?: ((rawHex: string) => Promise<unknown> | unknown) | null;
  rawHex?: string;
}

/** 广播已签名交易：broadcast(rawHex) 必须返回 64 位 hex txid，否则抛错。 */
export async function broadcastBitcoinTx({
  broadcast,
  rawHex
}: BitcoinBroadcastArgs = {}): Promise<string> {
  if (typeof broadcast !== 'function') {
    throw new BitcoinTransferError('BTC_BROADCAST_REQUIRED', 'Bitcoin broadcast transport is required');
  }
  const res = await broadcast(rawHex as string);
  const txHash = typeof res === 'string' ? res.trim() : '';
  if (!/^[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new BitcoinTransferError('BTC_BROADCAST_FAILED', String(res || 'Bitcoin transaction broadcast failed'), {
      serverError: res ? String(res) : null
    });
  }
  return txHash;
}

function defaultSleep(ms: number): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `waitForBitcoinTransaction` 入参。 */
export interface BitcoinWaitArgs {
  getTx?: ((txHash: string) => Promise<unknown> | unknown) | null;
  txHash?: string;
  timeoutMs?: number | string;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/** 轮询交易是否已被节点收录（可选核验步骤；超时返回 null）。 */
export async function waitForBitcoinTransaction({
  getTx,
  txHash,
  timeoutMs = 30000,
  pollMs = 3000,
  sleep = defaultSleep,
  now = () => Date.now()
}: BitcoinWaitArgs = {}): Promise<unknown> {
  if (typeof getTx !== 'function') {
    throw new BitcoinTransferError('BTC_TX_POLLER_REQUIRED', 'getTx is required');
  }
  if (!txHash) throw new BitcoinTransferError('BTC_TX_HASH_MISSING', 'Bitcoin transaction hash is required');
  const poll = getTx;
  const deadline = now() + Number(timeoutMs || 0);
  while (now() < deadline) {
    const tx = await Promise.resolve()
      .then(() => poll(txHash))
      .catch(() => null);
    if (tx) return tx;
    await sleep(pollMs);
  }
  return null;
}
