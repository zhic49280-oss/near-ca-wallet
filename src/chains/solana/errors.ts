// Chains 层 · Solana 错误码与双语用户文案映射。
// 依赖规则：纯函数模块，不 import UI / Domain / 旧全局；语言函数由调用方注入。

/** 用户文案注入端口（缺省原样返回中文）。 */
export type SolanaTranslate = (zh: string, en: string) => string;

/** 旧层抛出的错误（code / txHash / gas 数值都是运行时挂上去的字段）。 */
export interface SolanaErrorLike {
  code?: unknown;
  message?: unknown;
  txHash?: unknown;
  requiredSol?: unknown;
  availableSol?: unknown;
}

/** 映射后的错误（保留 code / txHash / gas 数值，供上层再判断）。 */
export interface SolanaMappedError extends Error {
  code?: unknown;
  txHash?: unknown;
  requiredSol?: number;
  availableSol?: number;
}

export function mapSolanaSignError(
  err: unknown,
  translate?: SolanaTranslate | null
): Error | unknown {
  const t: SolanaTranslate = typeof translate === 'function' ? translate : (zh) => zh;
  const e = err as SolanaErrorLike | null;
  switch (e && e.code) {
    case 'SOLANA_SIGNER_NOT_IN_TX':
      return new Error(t('钱包地址不在 Solana 交易所需签名列表中', 'Wallet Solana address not found in required signers'));
    case 'SOLANA_TX_FORMAT_INVALID':
      return new Error(t('Solana 交易数据格式无效', 'Invalid Solana transaction format'));
    case 'SOLANA_TX_VERSION_UNSUPPORTED':
      return new Error(t('不支持的 Solana 交易版本', 'Unsupported Solana transaction version'));
    case 'SOLANA_TX_HEADER_INVALID':
      return new Error(t('Solana 交易消息头无效', 'Invalid Solana message header'));
    case 'SOLANA_TX_ACCOUNTS_INVALID':
      return new Error(t('Solana 交易账户列表无效', 'Invalid Solana staticAccountKeys'));
    case 'SOLANA_CRYPTO_UNAVAILABLE':
      return new Error(t('Ed25519 签名引擎不可用', 'crypto.ed25519SignAsync unavailable'));
    case 'SOLANA_MPC_SIGNATURE_INVALID':
      return new Error(t('NEAR MPC 未返回有效的 64 字节 Ed25519 签名', 'NEAR MPC did not return a valid 64-byte Ed25519 signature'));
    case 'SOLANA_SIGNER_ADDRESS_INVALID':
      return new Error(t('缺少 Solana 钱包地址', 'Missing Solana wallet address'));
    default:
      return err;
  }
}

export function mapSolanaChainsError(
  err: unknown,
  translate?: SolanaTranslate | null
): SolanaMappedError {
  const t: SolanaTranslate = typeof translate === 'function' ? translate : (zh) => zh;
  const e = err as SolanaErrorLike | null;
  const code = e && e.code;
  const rawMsg = e && e.message ? String(e.message) : '';
  const txHash = e && e.txHash ? String(e.txHash) : '';
  const txTag = txHash ? ` (tx: ${txHash})` : '';
  let message: string;
  switch (code) {
    case 'SOLANA_GAS_INSUFFICIENT': {
      const need = Number(e && e.requiredSol);
      const avail = Number(e && e.availableSol);
      const nums = Number.isFinite(need) && Number.isFinite(avail)
        ? t(` (需 ${need.toFixed(5)}, 当前 ${avail.toFixed(5)} SOL)`, ` (Need ${need.toFixed(5)}, Available: ${avail.toFixed(5)} SOL)`)
        : '';
      message = t(`SOL 余额不足以支付交易费与 ATA 租金${nums}`, `Insufficient SOL for gas/ATA rent${nums}`);
      break;
    }
    case 'SOLANA_AMOUNT_TOO_SMALL':
      message = t('转账数量过小', 'Transfer amount too small');
      break;
    case 'SOLANA_TO_INVALID':
      message = t('Solana 收款地址无效', 'Invalid Solana recipient address');
      break;
    case 'SOLANA_FROM_INVALID':
      message = t('Solana 付款地址无效', 'Invalid Solana sender address');
      break;
    case 'SOLANA_ADDRESS_MISSING':
      message = t('缺少 Solana 钱包地址', 'Missing Solana wallet address');
      break;
    case 'SOLANA_SIGNER_REQUIRED':
      message = t('NEAR 主账户或 MPC Solana 地址不可用', 'NEAR Master Account or MPC Solana address unavailable');
      break;
    case 'SOLANA_CRYPTO_UNAVAILABLE':
      message = t('Solana 签名引擎不可用', 'Solana signer unavailable');
      break;
    case 'SOLANA_BLOCKHASH_UNAVAILABLE':
      message = t('无法获取 Solana 最新区块哈希，请稍后重试', 'Unable to get the latest Solana blockhash; please retry');
      break;
    case 'SOLANA_BROADCAST_FAILED':
      message = t('Solana 交易广播失败', 'Solana transaction broadcast failed');
      break;
    case 'SOLANA_TX_FAILED':
      message = t(`Solana 链上交易执行失败${txTag}`, `Solana transaction failed${txTag}`);
      break;
    case 'SOLANA_CONFIRM_TIMEOUT':
      message = t(`Solana 交易确认超时，请到区块浏览器核对结果${txTag}`, `Solana transaction not confirmed yet; check the explorer${txTag}`);
      break;
    case 'SOLANA_MPC_SIGNATURE_INVALID':
      message = t('NEAR MPC 返回的 Solana 签名无效', 'NEAR MPC returned an invalid Solana signature');
      break;
    default:
      message = rawMsg || t('Solana 交易失败', 'Solana transaction failed');
  }
  const mapped = new Error(message) as SolanaMappedError;
  if (e && e.code) mapped.code = e.code;
  if (e && e.txHash) mapped.txHash = e.txHash;
  if (e && Number.isFinite(Number(e.requiredSol))) mapped.requiredSol = Number(e.requiredSol);
  if (e && Number.isFinite(Number(e.availableSol))) mapped.availableSol = Number(e.availableSol);
  return mapped;
}
