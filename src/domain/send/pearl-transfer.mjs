// Domain 层 · Pearl (PRL) 原生转账用例：取 UTXO/费率 → 规划手续费 → Chains 构建签名 → 广播 → 可选核验。
// 依赖方向：Domain -> Chains；crypto / HTTP 请求 / 广播传输全部由调用方（旧层）注入。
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
import { baseUnitsToNumber, decimalToBaseUnits } from '../amounts/base-units.mjs';

// 旧层兼容：旧分片的 buildSignedPearlTaprootTx / pearlOutputScriptPubKey 通过 NearCAFramework 拿这些纯函数。
export {
  buildPearlTaprootTx,
  pearlScriptPubKey,
  pearlTaprootScriptPubKey
} from '../../chains/pearl/transfer.mjs';

function resolveFeePerKb(feeEstimate, override) {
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
} = {}) {
  const sender = String(fromAddress || '').trim();
  if (!sender) throw new PearlTransferError('PEARL_FROM_REQUIRED', 'Pearl address unavailable');
  const recipient = String(toAddress || '').trim();
  // 地址校验必须先于任何网络请求。
  pearlScriptPubKey({ crypto, address: recipient });

  const reqAmt = Number(amountPrl);
  if (!Number.isFinite(reqAmt) || reqAmt <= 0) {
    throw new PearlTransferError('PEARL_AMOUNT_INVALID', 'Enter a valid PRL amount');
  }
  if (typeof request !== 'function') {
    throw new PearlTransferError('PEARL_TRANSPORT_REQUIRED', 'Pearl node transport is required');
  }

  const override = Number(feePerKbPrl);
  const hasOverride = Number.isFinite(override) && override > 0;
  const [utxos, feeEstimate] = await Promise.all([
    request(`/api/v2/utxo/${encodeURIComponent(sender)}?confirmed=false`),
    hasOverride ? Promise.resolve({ result: override }) : request('/api/v2/estimatefee/2').catch(() => null)
  ]);

  if (!Array.isArray(utxos) || utxos.length === 0) {
    throw new PearlTransferError('PEARL_NO_UTXOS', 'No spendable PRL balance outputs found');
  }
  const spendable = filterSpendablePearlUtxos(utxos);
  if (spendable.length === 0) {
    throw new PearlTransferError('PEARL_UTXOS_IMMATURE', 'Spendable PRL balance is still maturing');
  }

  const amountRaw = decimalToBaseUnits(amountPrl, 8);
  const plan = planPearlTransferFees({
    utxos: sortUtxosByValueDesc(spendable),
    amountGrains: amountRaw,
    feePerKb: resolveFeePerKb(feeEstimate, feePerKbPrl),
    feeDeductMode
  });
  if (BigInt(plan.sendGrains) <= 0n) {
    throw new PearlTransferError('PEARL_AMOUNT_BELOW_FEE', 'Amount too small to cover miner fee');
  }

  const built = buildPearlTaprootTx({
    crypto,
    fromAddress: sender,
    toAddress: recipient,
    amountGrains: plan.sendGrains,
    feeGrains: plan.feeGrains,
    utxos: spendable,
    tweakedPrivateKeyHex
  });

  const txHash = await broadcastPearlTx({ request, broadcast, rawHex: built.rawHex });

  let verified = null;
  if (Number(verifyTimeoutMs) > 0) {
    verified = await waitForPearlTransaction({
      getTx: (hash) => request(`/api/v2/tx/${encodeURIComponent(hash)}`),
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
