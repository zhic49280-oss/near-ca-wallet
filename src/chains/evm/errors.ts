// Chains 层 · EVM 错误码与双语用户文案映射。
// 依赖规则：纯函数模块，不 import UI / Domain / 旧全局；语言函数由调用方注入。

/** 注入的双语翻译函数（只有 zh 必填）。 */
export type EvmTranslate = (zh: string, en?: string) => string;

/** 旧层错误对象的最小形状（ethers / 原生 RPC 错误都落在这里读取）。 */
export interface EvmErrorLike {
  code?: unknown;
  revertReason?: { message?: string } | null;
}

export const EVM_TRANSFER_INPUT_ERRORS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  EVM_TO_INVALID: ['EVM 收款地址无效', 'Invalid EVM recipient address'],
  EVM_AMOUNT_INVALID: ['转账金额无效', 'Invalid transfer amount'],
  EVM_AMOUNT_TOO_SMALL: ['转账金额过小，无法构建链上交易', 'Transfer amount is too small'],
  EVM_AMOUNT_OUT_OF_RANGE: ['转账金额过小，无法构建链上交易', 'Transfer amount is too small']
});

function asTranslate(translate: unknown): EvmTranslate {
  return typeof translate === 'function' ? (translate as EvmTranslate) : (zh: string) => zh;
}

export function mapEvmReceiptError(
  err: unknown,
  txHash?: string | null,
  translate?: unknown,
  zhOverride: string | null = null,
  enOverride: string | null = null
): unknown {
  const t = asTranslate(translate);
  const e = (err || {}) as EvmErrorLike;
  const code = e.code;
  const tag = txHash ? ` (tx: ${txHash})` : '';
  const reasonText = err && e.revertReason && e.revertReason.message ? `: ${e.revertReason.message}` : '';
  if (code === 'EVM_TX_REVERTED') {
    const msg = zhOverride || (enOverride ? t('', enOverride) : null) || t(`链上交易执行失败${reasonText}${tag}`, `On-chain transaction reverted${reasonText}${tag}`);
    return new Error(msg);
  }
  if (code === 'EVM_RECEIPT_TIMEOUT') {
    return new Error(t(`链上交易确认超时，请到区块浏览器核对结果${tag}`, `On-chain transaction confirmation timed out; please check explorer${tag}`));
  }
  if (code === 'EVM_TX_HASH_MISSING') {
    return new Error(t('EVM 交易广播未返回交易哈希', 'EVM transaction broadcast returned no txHash'));
  }
  if (code === 'EVM_CHAINS_UNAVAILABLE') {
    return new Error(t('EVM 链能力不可用', 'EVM chain capability unavailable'));
  }
  return err;
}

export function mapEvmTypedDataError(err: unknown, translate?: unknown): unknown {
  const t = asTranslate(translate);
  const code = ((err || {}) as EvmErrorLike).code;
  if (code === 'EVM_WALLET_REQUIRED') return new Error(t('钱包对象不可用', 'Wallet is required'));
  if (code === 'EVM_ETHERS_REQUIRED') return new Error(t('EVM 签名库 ethers 不可用', 'EVM signer library ethers unavailable'));
  if (code === 'EVM_FROM_INVALID') return new Error(t('MPC EVM 地址不可用', 'MPC EVM address unavailable'));
  if (code === 'EVM_MPC_SIGNATURE_INVALID') return new Error(t('NEAR MPC 未返回有效的 Secp256k1 签名', 'NEAR MPC did not return a valid Secp256k1 signature'));
  if (code === 'EVM_SIGNER_MISMATCH') return new Error(t('MPC 签名恢复地址与发送地址不匹配', 'MPC signature recovered address mismatch'));
  if (code === 'EVM_CHAINS_UNAVAILABLE') return new Error(t('EVM 链能力不可用', 'EVM chain capability unavailable'));
  return err;
}

export function mapEvmTransferInputError(err: unknown, translate?: unknown): unknown {
  const t = asTranslate(translate);
  const code = ((err || {}) as EvmErrorLike).code;
  const copy = typeof code === 'string' ? EVM_TRANSFER_INPUT_ERRORS[code] : undefined;
  if (copy) return new Error(t(copy[0], copy[1]));
  return mapEvmReceiptError(err, null, t);
}
