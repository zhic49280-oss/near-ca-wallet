// Chains 层 · Bitcoin (BTC) BIP-86 Taproot 原生转账：交易构建、BIP-340 签名、本地验签与广播。
// 依赖规则：只使用注入的 crypto 与注入的广播函数；不依赖 UI / Domain / 旧全局，不产生假签名或假哈希。
import {
  UtxoPlanError,
  planUtxoTransferFees,
  sortUtxosByValueDesc,
  utxoValue
} from '../utxo/fee-plan.mjs';
import {
  bytesToHex,
  concatBytes,
  encodeU32LE,
  encodeU64LE,
  encodeVarInt,
  reverseHexBytes
} from '../utxo/bytes.mjs';

export const BTC_DUST_SATS = 546n;
export const BTC_MIN_FEE_SATS = 150n;
export const BTC_COINBASE_MATURITY = 100;

export class BitcoinTransferError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'BitcoinTransferError';
    this.code = code;
    Object.assign(this, extra);
  }
}

function assertCrypto(crypto, methods) {
  if (!crypto || typeof crypto !== 'object') {
    throw new BitcoinTransferError('BTC_CRYPTO_REQUIRED', 'Bitcoin crypto engine is required');
  }
  for (const name of methods) {
    if (typeof crypto[name] !== 'function') {
      throw new BitcoinTransferError('BTC_CRYPTO_REQUIRED', `Bitcoin crypto engine is missing ${name}`);
    }
  }
}

function taprootSpkFromProgram(programBytes) {
  const spk = new Uint8Array(34);
  spk[0] = 0x51; // OP_1
  spk[1] = 0x20; // push 32 bytes
  spk.set(Uint8Array.from(programBytes), 2);
  return spk;
}

/** 发送方脚本：必须是 bc1p… P2TR（BIP-86 key-path spend）。 */
export function bitcoinTaprootScriptPubKey({ crypto, address } = {}) {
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
export function bitcoinScriptPubKey({ crypto, address } = {}) {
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
      const spk = new Uint8Array(2 + bech32v0.programBytes.length);
      spk[0] = 0x00; // OP_0
      spk[1] = bech32v0.programBytes.length;
      spk.set(Uint8Array.from(bech32v0.programBytes), 2);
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
export function filterSpendableBitcoinUtxos(utxos = []) {
  return (Array.isArray(utxos) ? utxos : []).filter((u) => {
    if (!u || !u.txid || u.vout === undefined) return false;
    if (u.coinbase || (u.status && u.status.coinbase)) {
      const confs = Number(u.confirmations);
      if (!Number.isFinite(confs) || confs < BTC_COINBASE_MATURITY) return false;
    }
    return utxoValue(u) !== null;
  });
}

/** sat/vB 费率 → 本次交易手续费（sats）。 */
export function computeBitcoinFeeSats({ satPerVbyte, vbytes } = {}) {
  const rate = Number(satPerVbyte);
  const vb = Number(vbytes);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new BitcoinTransferError('BTC_FEE_RATE_INVALID', 'Bitcoin fee rate must be positive');
  }
  return BigInt(Math.max(Number(BTC_MIN_FEE_SATS), Math.ceil(vb * rate)));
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
} = {}) {
  assertCrypto(crypto, ['decodeBech32m', 'sha256Bytes', 'taggedHash', 'signSchnorrBip340']);
  if (!tweakedPrivateKeyHex) {
    throw new BitcoinTransferError('BTC_SIGNER_UNAVAILABLE', 'Bitcoin account key unavailable');
  }
  let sendAmt;
  try {
    sendAmt = BigInt(String(amountSats || '0'));
  } catch (_) {
    throw new BitcoinTransferError('BTC_AMOUNT_INVALID', 'Invalid Bitcoin transfer amount');
  }
  let feeAmt;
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

  const sortedUtxos = sortUtxosByValueDesc(utxos);
  const selected = [];
  let totalIn = 0n;
  const needed = sendAmt + feeAmt;
  for (const u of sortedUtxos) {
    selected.push(u);
    totalIn += utxoValue(u);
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
  const outputs = [{ value: sendAmt, spk: toSpk }];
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
  const amountsBuf = concatBytes(selected.map((u) => encodeU64LE(utxoValue(u).toString())));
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

  const witnesses = [];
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
    if (canVerify && !crypto.verifySchnorrBip340(sig64, sighash, fromXOnly)) {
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

/**
 * 选币 + 手续费规划（不签名、不触网）。
 * 返回 { feeSats, sendSats, hasChange, inputCount, satPerVbyte }。
 */
export function planBitcoinTransferFees({
  utxos = [],
  amountSats,
  feeRateSatVb,
  feeDeductMode = 'extra'
} = {}) {
  const rate = Number(feeRateSatVb);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new BitcoinTransferError('BTC_FEE_RATE_UNAVAILABLE', 'Failed to fetch live Bitcoin fee rate');
  }
  const satPerVbyte = Math.max(1, rate);
  let amountRaw;
  try {
    amountRaw = BigInt(String(amountSats || '0'));
  } catch (_) {
    throw new BitcoinTransferError('BTC_AMOUNT_INVALID', 'Invalid Bitcoin transfer amount');
  }
  if (amountRaw <= 0n) {
    throw new BitcoinTransferError('BTC_AMOUNT_INVALID', 'Invalid Bitcoin transfer amount');
  }
  let plan;
  try {
    plan = planUtxoTransferFees({
      utxos: sortUtxosByValueDesc(utxos),
      amountRaw,
      feeDeductMode,
      dust: BTC_DUST_SATS,
      computeFee: (vbytes) => computeBitcoinFeeSats({ satPerVbyte, vbytes })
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

/** 广播已签名交易：broadcast(rawHex) 必须返回 64 位 hex txid，否则抛错。 */
export async function broadcastBitcoinTx({ broadcast, rawHex } = {}) {
  if (typeof broadcast !== 'function') {
    throw new BitcoinTransferError('BTC_BROADCAST_REQUIRED', 'Bitcoin broadcast transport is required');
  }
  const res = await broadcast(rawHex);
  const txHash = typeof res === 'string' ? res.trim() : '';
  if (!/^[0-9a-fA-F]{64}$/.test(txHash)) {
    throw new BitcoinTransferError('BTC_BROADCAST_FAILED', String(res || 'Bitcoin transaction broadcast failed'), {
      serverError: res ? String(res) : null
    });
  }
  return txHash;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 轮询交易是否已被节点收录（可选核验步骤；超时返回 null）。 */
export async function waitForBitcoinTransaction({
  getTx,
  txHash,
  timeoutMs = 30000,
  pollMs = 3000,
  sleep = defaultSleep,
  now = () => Date.now()
} = {}) {
  if (typeof getTx !== 'function') {
    throw new BitcoinTransferError('BTC_TX_POLLER_REQUIRED', 'getTx is required');
  }
  if (!txHash) throw new BitcoinTransferError('BTC_TX_HASH_MISSING', 'Bitcoin transaction hash is required');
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
