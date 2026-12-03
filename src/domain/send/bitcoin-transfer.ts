// Domain 层 · Bitcoin (BTC) 原生转账用例：取 UTXO/费率 → 规划手续费 → Chains 构建签名 → 广播 → 可选核验。
// 依赖方向：Domain -> Chains；crypto / HTTP 请求 / 广播传输 / 费率来源全部由调用方（旧层）注入。
//
// 类型口径：UTXO / 节点返回值 / crypto 引擎都是外部注入边界，只声明实际读取的字段；
// Chains 的 .mjs 导出按真实调用契约用 `as unknown as` 收窄（不改运行时）。
import {
  BitcoinTransferError,
  bitcoinScriptPubKey,
  broadcastBitcoinTx,
  buildBitcoinTaprootTx,
  filterSpendableBitcoinUtxos,
  planBitcoinTransferFees,
  waitForBitcoinTransaction
} from '../../chains/bitcoin/transfer.mjs';
import { baseUnitsToNumber, decimalToBaseUnits } from '../amounts/base-units.ts';

// 旧层兼容：旧分片的 buildSignedBitcoinTaprootTx / bitcoinOutputScriptPubKey 通过 NearCAFramework 拿这些纯函数。
export {
  bitcoinScriptPubKey,
  bitcoinTaprootScriptPubKey,
  buildBitcoinTaprootTx
} from '../../chains/bitcoin/transfer.mjs';

/** Bitcoin UTXO（mempool.space /address/:addr/utxo 的元素）。 */
export interface BitcoinUtxo {
  txid?: string;
  vout?: number;
  value?: number | string;
  amount?: number | string;
  confirmations?: number;
  coinbase?: boolean;
  status?: { coinbase?: boolean; confirmed?: boolean } | null;
  [field: string]: unknown;
}

/** crypto 引擎端口（本用例用到的 BIP-86/BIP-340 能力）。 */
export interface BitcoinCryptoPort {
  decodeBech32m?: (address: string) => unknown;
  sha256Bytes?: (data: Uint8Array) => unknown;
  taggedHash?: (...args: unknown[]) => unknown;
  signSchnorrBip340?: (...args: unknown[]) => unknown;
  [field: string]: unknown;
}

/** 节点 HTTP 端口（GET 路径 → JSON）。 */
export type BitcoinRequest = (path: string) => Promise<unknown>;
/** 广播端口（rawHex → 节点返回值，成功为 64 位 txid）。 */
export type BitcoinBroadcast = (rawHex: string) => Promise<unknown>;
/** 实时费率端口（sat/vB）。 */
export type BitcoinFetchFeeRate = () => Promise<number | string | null | undefined>;
/** 轮询休眠端口（测试可注入）。 */
export type BitcoinSleep = (ms: number) => unknown;

/** 选币 + 手续费规划结果（planBitcoinTransferFees 的返回）。 */
export interface BitcoinFeePlan {
  feeSats: string;
  sendSats: string;
  hasChange: boolean;
  inputCount: number;
  satPerVbyte: number;
}

/** 已签名交易构建结果（buildBitcoinTaprootTx 的返回）。 */
export interface BitcoinBuiltTx {
  rawHex: string;
  feeSats: string;
  changeSats: string;
  inputCount: number;
  outputCount: number;
  [field: string]: unknown;
}

/** BTC 转账成功结果（金额在调用方已是 BTC 人类可读单位）。 */
export interface BitcoinTransferResult {
  ok: true;
  txHash: string;
  explorerUrl: string;
  amountBtc: number;
  feeBtc: number;
  feeRateSatVb: number;
  changeBtc: number;
  inputCount: number;
  outputCount: number;
  rawHex: string;
  verified: boolean;
}

/** executeBitcoinTransferOnChain 入参。 */
export interface ExecuteBitcoinTransferArgs {
  fromAddress?: string | null;
  toAddress?: string | null;
  amountBtc?: string | number | null;
  feeDeductMode?: string;
  feeRateSatVb?: number | string | null;
  crypto?: BitcoinCryptoPort | null;
  request?: BitcoinRequest | null;
  fetchFeeRate?: BitcoinFetchFeeRate | null;
  broadcast?: BitcoinBroadcast | null;
  tweakedPrivateKeyHex?: string | null;
  verifyTimeoutMs?: number;
  pollMs?: number;
  sleep?: BitcoinSleep;
}

const scriptPubKeyOf = bitcoinScriptPubKey as unknown as (args: {
  crypto: BitcoinCryptoPort | null | undefined;
  address: string;
}) => Uint8Array;
const filterSpendable = filterSpendableBitcoinUtxos as unknown as (utxos: BitcoinUtxo[]) => BitcoinUtxo[];
const planTransferFees = planBitcoinTransferFees as unknown as (args: {
  utxos: BitcoinUtxo[];
  amountSats: string | null;
  feeRateSatVb: number;
  feeDeductMode: string;
}) => BitcoinFeePlan;
const buildTaprootTx = buildBitcoinTaprootTx as unknown as (args: {
  crypto: BitcoinCryptoPort | null | undefined;
  fromAddress: string;
  toAddress: string;
  amountSats: string;
  feeSats: string;
  utxos: BitcoinUtxo[];
  tweakedPrivateKeyHex?: string | null;
}) => BitcoinBuiltTx;
const broadcastTx = broadcastBitcoinTx as unknown as (args: {
  broadcast: BitcoinBroadcast;
  rawHex: string;
}) => Promise<string>;
const waitForTx = waitForBitcoinTransaction as unknown as (args: {
  getTx: (hash: string) => Promise<unknown>;
  txHash: string;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: BitcoinSleep;
}) => Promise<unknown | null>;

/**
 * 执行 BTC 原生转账（真实构建/签名/广播）。
 * 返回 { ok:true, txHash, explorerUrl, amountBtc, feeBtc, feeRateSatVb, changeBtc, rawHex }。
 * 校验类错误抛 BitcoinTransferError，调用方按 code 映射文案。
 */
export async function executeBitcoinTransferOnChain({
  fromAddress,
  toAddress,
  amountBtc,
  feeDeductMode = 'extra',
  feeRateSatVb = null,
  crypto,
  request,
  fetchFeeRate,
  broadcast,
  tweakedPrivateKeyHex,
  verifyTimeoutMs = 0,
  pollMs = 3000,
  sleep
}: ExecuteBitcoinTransferArgs = {}): Promise<BitcoinTransferResult> {
  const sender = String(fromAddress || '').trim();
  if (!sender) throw new BitcoinTransferError('BTC_FROM_REQUIRED', 'Bitcoin account key unavailable');
  const recipient = String(toAddress || '').trim();
  // 地址校验必须先于任何网络请求。
  scriptPubKeyOf({ crypto, address: recipient });

  const reqAmt = Number(amountBtc);
  if (!Number.isFinite(reqAmt) || reqAmt <= 0) {
    throw new BitcoinTransferError('BTC_AMOUNT_INVALID', 'Enter a valid BTC amount');
  }
  if (typeof request !== 'function') {
    throw new BitcoinTransferError('BTC_TRANSPORT_REQUIRED', 'Bitcoin node transport is required');
  }
  if (typeof broadcast !== 'function') {
    throw new BitcoinTransferError('BTC_BROADCAST_REQUIRED', 'Bitcoin broadcast transport is required');
  }

  const override = Number(feeRateSatVb);
  const hasOverride = Number.isFinite(override) && override > 0;
  const nodeRequest = request;
  const [utxos, cachedFeeRate] = await Promise.all([
    nodeRequest(`/address/${encodeURIComponent(sender)}/utxo`),
    hasOverride
      ? Promise.resolve(0)
      : (typeof fetchFeeRate === 'function' ? fetchFeeRate().catch(() => 0) : Promise.resolve(0))
  ]);

  if (!Array.isArray(utxos) || utxos.length === 0) {
    throw new BitcoinTransferError('BTC_NO_UTXOS', 'No spendable BTC balance outputs found');
  }
  const spendable = filterSpendable(utxos as BitcoinUtxo[]);
  if (spendable.length === 0) {
    throw new BitcoinTransferError('BTC_NO_UTXOS', 'No spendable BTC balance outputs found');
  }

  let satPerVbyte = override;
  if (!Number.isFinite(satPerVbyte) || satPerVbyte <= 0) satPerVbyte = Number(cachedFeeRate);
  if (!Number.isFinite(satPerVbyte) || satPerVbyte <= 0) {
    throw new BitcoinTransferError('BTC_FEE_RATE_UNAVAILABLE', 'Failed to fetch live Bitcoin fee rate');
  }

  const amountRaw = decimalToBaseUnits(amountBtc, 8);
  const plan = planTransferFees({
    utxos: spendable,
    amountSats: amountRaw,
    feeRateSatVb: satPerVbyte,
    feeDeductMode
  });
  if (BigInt(plan.sendSats) < 546n) {
    throw new BitcoinTransferError(
      'BTC_AMOUNT_BELOW_DUST',
      'Amount after miner fee is below minimum 0.00000546 BTC limit'
    );
  }

  const built = buildTaprootTx({
    crypto,
    fromAddress: sender,
    toAddress: recipient,
    amountSats: plan.sendSats,
    feeSats: plan.feeSats,
    utxos: spendable,
    tweakedPrivateKeyHex
  });

  const txHash = await broadcastTx({ broadcast, rawHex: built.rawHex });

  let verified: unknown = null;
  if (Number(verifyTimeoutMs) > 0) {
    verified = await waitForTx({
      getTx: (hash) => nodeRequest(`/tx/${encodeURIComponent(hash)}`),
      txHash,
      timeoutMs: verifyTimeoutMs,
      pollMs,
      sleep
    });
    if (!verified) {
      throw new BitcoinTransferError('BTC_TX_VERIFY_TIMEOUT', 'Bitcoin transaction not visible on node yet', { txHash });
    }
  }

  return {
    ok: true,
    txHash,
    explorerUrl: `https://mempool.space/tx/${txHash}`,
    amountBtc: baseUnitsToNumber(plan.sendSats, 8),
    feeBtc: baseUnitsToNumber(built.feeSats, 8),
    feeRateSatVb: plan.satPerVbyte,
    changeBtc: baseUnitsToNumber(built.changeSats, 8),
    inputCount: built.inputCount,
    outputCount: built.outputCount,
    rawHex: built.rawHex,
    verified: Boolean(verified)
  };
}
