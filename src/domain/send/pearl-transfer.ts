// Domain 层 · Pearl (PRL) 原生转账用例：取 UTXO/费率 → 规划手续费 → Chains 构建签名 → 广播 → 可选核验。
// 依赖方向：Domain -> Chains；crypto / HTTP 请求 / 广播传输全部由调用方（旧层）注入。
//
// 类型口径：UTXO / 节点返回值 / crypto 引擎都是外部注入边界，只声明实际读取的字段；
// Chains 的 .mjs 导出按真实调用契约用 `as unknown as` 收窄（不改运行时）。
import {
  PEARL_DEFAULT_FEE_PER_KB,
  PearlTransferError,
  broadcastPearlTx,
  buildPearlTaprootTx,
  filterSpendablePearlUtxos,
  pearlScriptPubKey,
  planPearlTransferFees,
  waitForPearlTransaction
} from '../../chains/pearl/transfer.mjs';
import { sortUtxosByValueDesc } from '../../chains/utxo/fee-plan.mjs';
import { baseUnitsToNumber, decimalToBaseUnits } from '../amounts/base-units.ts';

// 旧层兼容：旧分片的 buildSignedPearlTaprootTx / pearlOutputScriptPubKey 通过 NearCAFramework 拿这些纯函数。
export {
  buildPearlTaprootTx,
  pearlScriptPubKey,
  pearlTaprootScriptPubKey
} from '../../chains/pearl/transfer.mjs';

/** Pearl UTXO（Pearl 节点 /api/v2/utxo/:addr 的元素）。 */
export interface PearlUtxo {
  txid?: string;
  vout?: number;
  value?: number | string;
  amount?: number | string;
  confirmations?: number;
  coinbase?: boolean;
  [field: string]: unknown;
}

/** crypto 引擎端口（本用例用到的 BIP-86/BIP-340 能力）。 */
export interface PearlCryptoPort {
  decodeBech32m?: (address: string) => unknown;
  sha256Bytes?: (data: Uint8Array) => unknown;
  taggedHash?: (...args: unknown[]) => unknown;
  signSchnorrBip340?: (...args: unknown[]) => unknown;
  [field: string]: unknown;
}

/** Pearl 节点 HTTP 端口（GET/POST 路径 → JSON）。 */
export type PearlRequest = (path: string, init?: unknown) => Promise<unknown>;
/** 广播端口（rawHex → 节点返回值）。 */
export type PearlBroadcast = (rawHex: string) => Promise<unknown>;
/** 轮询休眠端口（测试可注入）。 */
export type PearlSleep = (ms: number) => unknown;

/** 节点费率估算（/api/v2/estimatefee/2 的返回）。 */
export interface PearlFeeEstimate {
  result?: number | string | null;
  [field: string]: unknown;
}

/** 选币 + 手续费规划结果（planPearlTransferFees 的返回）。 */
export interface PearlFeePlan {
  feeGrains: string;
  sendGrains: string;
  hasChange: boolean;
  inputCount: number;
}

/** 已签名交易构建结果（buildPearlTaprootTx 的返回）。 */
export interface PearlBuiltTx {
  rawHex: string;
  feeGrains: string;
  changeGrains: string;
  inputCount: number;
  outputCount: number;
  [field: string]: unknown;
}

/** PRL 转账成功结果。 */
export interface PearlTransferResult {
  ok: true;
  txHash: string;
  amountPrl: number;
  feePrl: number;
  changePrl: number;
  inputCount: number;
  outputCount: number;
  rawHex: string;
  verified: boolean;
}

/** executePearlTransferOnChain 入参。 */
export interface ExecutePearlTransferArgs {
  fromAddress?: string | null;
  toAddress?: string | null;
  amountPrl?: string | number | null;
  feeDeductMode?: string;
  feePerKbPrl?: number | string | null;
  crypto?: PearlCryptoPort | null;
  request?: PearlRequest | null;
  tweakedPrivateKeyHex?: string | null;
  broadcast?: PearlBroadcast | null;
  verifyTimeoutMs?: number;
  pollMs?: number;
  sleep?: PearlSleep;
}

const scriptPubKeyOf = pearlScriptPubKey as unknown as (args: {
  crypto: PearlCryptoPort | null | undefined;
  address: string;
}) => Uint8Array;
const filterSpendable = filterSpendablePearlUtxos as unknown as (utxos: PearlUtxo[]) => PearlUtxo[];
const sortUtxos = sortUtxosByValueDesc as unknown as (utxos: PearlUtxo[]) => PearlUtxo[];
const planTransferFees = planPearlTransferFees as unknown as (args: {
  utxos: PearlUtxo[];
  amountGrains: string | null;
  feePerKb: number;
  feeDeductMode: string;
}) => PearlFeePlan;
const buildTaprootTx = buildPearlTaprootTx as unknown as (args: {
  crypto: PearlCryptoPort | null | undefined;
  fromAddress: string;
  toAddress: string;
  amountGrains: string;
  feeGrains: string;
  utxos: PearlUtxo[];
  tweakedPrivateKeyHex?: string | null;
}) => PearlBuiltTx;
const broadcastTx = broadcastPearlTx as unknown as (args: {
  request: PearlRequest;
  broadcast?: PearlBroadcast | null;
  rawHex: string;
}) => Promise<string>;
const waitForTx = waitForPearlTransaction as unknown as (args: {
  getTx: (hash: string) => Promise<unknown>;
  txHash: string;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: PearlSleep;
}) => Promise<unknown | null>;

function resolveFeePerKb(feeEstimate: PearlFeeEstimate | null, override: number | string | null): number {
  const overrideNum = Number(override);
  if (Number.isFinite(overrideNum) && overrideNum > 0) return overrideNum;
  const fromNode = feeEstimate && feeEstimate.result !== undefined ? Number(feeEstimate.result) : NaN;
  return Number.isFinite(fromNode) && fromNode > 0 ? fromNode : PEARL_DEFAULT_FEE_PER_KB;
}

/**
 * 执行 PRL 原生转账（真实构建/签名/广播）。
 * 返回 { ok:true, txHash, amountPrl, feePrl, changePrl, inputCount, outputCount, rawHex }。
 * 校验类错误抛 PearlTransferError，调用方按 code 映射文案。
 */
export async function executePearlTransferOnChain({
  fromAddress,
  toAddress,
  amountPrl,
  feeDeductMode = 'extra',
  feePerKbPrl = null,
  crypto,
  request,
  tweakedPrivateKeyHex,
  broadcast = null,
  verifyTimeoutMs = 0,
  pollMs = 3000,
  sleep
}: ExecutePearlTransferArgs = {}): Promise<PearlTransferResult> {
  const sender = String(fromAddress || '').trim();
  if (!sender) throw new PearlTransferError('PEARL_FROM_REQUIRED', 'Pearl address unavailable');
  const recipient = String(toAddress || '').trim();
  // 地址校验必须先于任何网络请求。
  scriptPubKeyOf({ crypto, address: recipient });

  const reqAmt = Number(amountPrl);
  if (!Number.isFinite(reqAmt) || reqAmt <= 0) {
    throw new PearlTransferError('PEARL_AMOUNT_INVALID', 'Enter a valid PRL amount');
  }
  if (typeof request !== 'function') {
    throw new PearlTransferError('PEARL_TRANSPORT_REQUIRED', 'Pearl node transport is required');
  }
  const nodeRequest = request;

  const override = Number(feePerKbPrl);
  const hasOverride = Number.isFinite(override) && override > 0;
  const [utxos, feeEstimate] = await Promise.all([
    nodeRequest(`/api/v2/utxo/${encodeURIComponent(sender)}?confirmed=false`),
    hasOverride ? Promise.resolve({ result: override }) : nodeRequest('/api/v2/estimatefee/2').catch(() => null)
  ]);

  if (!Array.isArray(utxos) || utxos.length === 0) {
    throw new PearlTransferError('PEARL_NO_UTXOS', 'No spendable PRL balance outputs found');
  }
  const spendable = filterSpendable(utxos as PearlUtxo[]);
  if (spendable.length === 0) {
    throw new PearlTransferError('PEARL_UTXOS_IMMATURE', 'Spendable PRL balance is still maturing');
  }

  const amountRaw = decimalToBaseUnits(amountPrl, 8);
  const plan = planTransferFees({
    utxos: sortUtxos(spendable),
    amountGrains: amountRaw,
    feePerKb: resolveFeePerKb(feeEstimate as PearlFeeEstimate | null, feePerKbPrl),
    feeDeductMode
  });
  if (BigInt(plan.sendGrains) <= 0n) {
    throw new PearlTransferError('PEARL_AMOUNT_BELOW_FEE', 'Amount too small to cover miner fee');
  }

  const built = buildTaprootTx({
    crypto,
    fromAddress: sender,
    toAddress: recipient,
    amountGrains: plan.sendGrains,
    feeGrains: plan.feeGrains,
    utxos: spendable,
    tweakedPrivateKeyHex
  });

  const txHash = await broadcastTx({ request: nodeRequest, broadcast, rawHex: built.rawHex });

  let verified: unknown = null;
  if (Number(verifyTimeoutMs) > 0) {
    verified = await waitForTx({
      getTx: (hash) => nodeRequest(`/api/v2/tx/${encodeURIComponent(hash)}`),
      txHash,
      timeoutMs: verifyTimeoutMs,
      pollMs,
      sleep
    });
    if (!verified) {
      throw new PearlTransferError('PEARL_TX_VERIFY_TIMEOUT', 'Pearl transaction not visible on node yet', { txHash });
    }
  }

  return {
    ok: true,
    txHash,
    amountPrl: baseUnitsToNumber(plan.sendGrains, 8),
    feePrl: baseUnitsToNumber(built.feeGrains, 8),
    changePrl: baseUnitsToNumber(built.changeGrains, 8),
    inputCount: built.inputCount,
    outputCount: built.outputCount,
    rawHex: built.rawHex,
    verified: Boolean(verified)
  };
}
