// Domain 层 · Bitcoin (BTC) 原生转账用例：取 UTXO/费率 → 规划手续费 → Chains 构建签名 → 广播 → 可选核验。
// 依赖方向：Domain -> Chains；crypto / HTTP 请求 / 广播传输 / 费率来源全部由调用方（旧层）注入。
import {
  BitcoinTransferError,
  bitcoinScriptPubKey,
  broadcastBitcoinTx,
  buildBitcoinTaprootTx,
  filterSpendableBitcoinUtxos,
  planBitcoinTransferFees,
  waitForBitcoinTransaction
} from '../../chains/bitcoin/transfer.mjs';
import { baseUnitsToNumber, decimalToBaseUnits } from '../amounts/base-units.mjs';

// 旧层兼容：旧分片的 buildSignedBitcoinTaprootTx / bitcoinOutputScriptPubKey 通过 NearCAFramework 拿这些纯函数。
export {
  bitcoinScriptPubKey,
  bitcoinTaprootScriptPubKey,
  buildBitcoinTaprootTx
} from '../../chains/bitcoin/transfer.mjs';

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
} = {}) {
  const sender = String(fromAddress || '').trim();
  if (!sender) throw new BitcoinTransferError('BTC_FROM_REQUIRED', 'Bitcoin account key unavailable');
  const recipient = String(toAddress || '').trim();
  // 地址校验必须先于任何网络请求。
  bitcoinScriptPubKey({ crypto, address: recipient });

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
  const [utxos, cachedFeeRate] = await Promise.all([
    request(`/address/${encodeURIComponent(sender)}/utxo`),
    hasOverride
      ? Promise.resolve(0)
      : (typeof fetchFeeRate === 'function' ? fetchFeeRate().catch(() => 0) : Promise.resolve(0))
  ]);

  if (!Array.isArray(utxos) || utxos.length === 0) {
    throw new BitcoinTransferError('BTC_NO_UTXOS', 'No spendable BTC balance outputs found');
  }
  const spendable = filterSpendableBitcoinUtxos(utxos);
  if (spendable.length === 0) {
    throw new BitcoinTransferError('BTC_NO_UTXOS', 'No spendable BTC balance outputs found');
  }

  let satPerVbyte = override;
  if (!Number.isFinite(satPerVbyte) || satPerVbyte <= 0) satPerVbyte = Number(cachedFeeRate);
  if (!Number.isFinite(satPerVbyte) || satPerVbyte <= 0) {
    throw new BitcoinTransferError('BTC_FEE_RATE_UNAVAILABLE', 'Failed to fetch live Bitcoin fee rate');
  }

  const amountRaw = decimalToBaseUnits(amountBtc, 8);
  const plan = planBitcoinTransferFees({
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

  const built = buildBitcoinTaprootTx({
    crypto,
    fromAddress: sender,
    toAddress: recipient,
    amountSats: plan.sendSats,
    feeSats: plan.feeSats,
    utxos: spendable,
    tweakedPrivateKeyHex
  });

  const txHash = await broadcastBitcoinTx({ broadcast, rawHex: built.rawHex });

  let verified = null;
  if (Number(verifyTimeoutMs) > 0) {
    verified = await waitForBitcoinTransaction({
      getTx: (hash) => request(`/tx/${encodeURIComponent(hash)}`),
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
