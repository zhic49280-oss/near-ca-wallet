// Domain 层 · DApp 结果整形（纯函数，无密钥、无网络）。
//
// 为什么要整形：签名结果来自 WalletConnect 规划路径（Chains wc-signer 的返回形状），
// 而页面里注入的 provider 仍按原 provider API 读取字段（signatureBase64 / signedBase64 / 终局回执）。
// 这里只做「字段搬运 + 编码转换」，绝不构造任何签名或交易哈希：没有签名结果就是空，绝不兜底。

/** NEAR 原始回执（宽松视图：RPC/缓存字段形状由链层决定）。 */
export interface NearRawOutcome {
  txHash?: unknown;
  transaction?: { hash?: unknown; [key: string]: unknown } | null;
  status?: unknown;
  result?: unknown;
  transaction_outcome?: unknown;
  receipts_outcome?: unknown[];
  [key: string]: unknown;
}

/** NEAR 终局回执缓存项（successValueB64 为缓存里的原始 base64）。 */
export interface NearOutcomeCache {
  txHash?: string;
  result?: unknown;
  successValueB64?: unknown;
  [key: string]: unknown;
}

function requireCodec(codecs: unknown, name: string): (...args: unknown[]) => unknown {
  const source = codecs as Record<string, unknown> | null | undefined;
  if (!codecs || typeof source?.[name] !== 'function') {
    throw new Error(`DApp result codec unavailable: ${name}`);
  }
  return source[name] as (...args: unknown[]) => unknown;
}

/**
 * WC 签名结果 → 注入 provider 期望的形状。
 * - solana signMessage: Chains 返回 base58 签名 → provider 要 base64（signatureBase64）
 * - solana signTransaction: Chains 返回 { transaction } → provider 要 { signedBase64 }
 * - solana signAllTransactions: { transactions } → { signedBase64List }
 * - solana signAndSendTransaction: { signature: txHash } → { signature, txHash }
 * - evm: 原样返回（签名字符串 / 交易哈希）
 * - near signMessage: 补一个 signatureBase58 兼容位（有则带，没有就不编）
 */
export function adaptDappResult({
  namespace,
  method,
  result,
  codecs = null
}: {
  namespace?: unknown;
  method?: unknown;
  result?: unknown;
  codecs?: unknown;
} = {}): unknown {
  const ns = String(namespace || '').toLowerCase();
  const res = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;

  if (ns === 'solana') {
    if (method === 'signMessage') {
      const base58 = String(res.signature || '');
      if (!base58) throw new Error('Solana signer returned no signature');
      const toBytes = requireCodec(codecs, 'base58ToBytes');
      const toBase64 = requireCodec(codecs, 'bytesToBase64');
      return { signatureBase64: toBase64(toBytes(base58)), publicKey: String(res.publicKey || '') };
    }
    if (method === 'signTransaction') {
      return { signedBase64: String(res.transaction || '') };
    }
    if (method === 'signAllTransactions') {
      return { signedBase64List: Array.isArray(res.transactions) ? res.transactions.map((x) => String(x || '')) : [] };
    }
    if (method === 'signAndSendTransaction') {
      const txHash = String(res.signature || res.txHash || '');
      return { signature: txHash, txHash };
    }
    return result;
  }

  if (ns === 'near' && method === 'signMessage') {
    // Chains 的 NEP-413 结果已包含 { signature(base64), publicKey, accountId, nonceBase64 }，
    // 页面按同一字段读取；有 signatureBase58 就透传，没有就不编。
    return res;
  }

  return result;
}

/**
 * NEAR 终局回执整形（原旧分片 buildFinalExecutionOutcome 的纯逻辑迁移）。
 * 只读 rawOutcome 与注入的缓存，不查询 RPC、不生成哈希：rawOutcome 没有哈希时就是空串。
 */
export function buildNearFinalExecutionOutcome({
  accountId = '',
  publicKey = '',
  receiverId = '',
  rawOutcome = null,
  extraHashes = [],
  cachedOutcome = null
}: {
  accountId?: string;
  publicKey?: string;
  receiverId?: string;
  rawOutcome?: NearRawOutcome | string | null;
  extraHashes?: unknown[];
  cachedOutcome?: NearOutcomeCache | null;
} = {}): Record<string, unknown> {
  const isObj = rawOutcome && typeof rawOutcome === 'object';
  const raw = isObj ? rawOutcome as NearRawOutcome : null;
  let txHash = raw
    ? String(raw.txHash || (raw.transaction && raw.transaction.hash) || '')
    : String(rawOutcome || '');
  if (!txHash && Array.isArray(extraHashes) && extraHashes.length) {
    txHash = String(extraHashes[extraHashes.length - 1] || '');
  }
  const cached = cachedOutcome && (!txHash || cachedOutcome.txHash === txHash) ? cachedOutcome : null;
  const rpcRes = raw ? (
    (raw.transaction && raw.status ? raw : null)
      || (raw.result && typeof raw.result === 'object' ? raw.result as NearRawOutcome : null)
      || (cached && cached.result && typeof cached.result === 'object' ? cached.result as NearRawOutcome : null)
  ) : (cached && cached.result && typeof cached.result === 'object' ? cached.result as NearRawOutcome : null);
  const resolvedHash = String((rpcRes && rpcRes.transaction && rpcRes.transaction.hash) || txHash || '');
  const defaultStatus = cached && typeof cached.successValueB64 === 'string'
    ? { SuccessValue: cached.successValueB64 }
    : { SuccessValue: '' };
  const status = (rpcRes && rpcRes.status) || defaultStatus;
  const transaction = (rpcRes && rpcRes.transaction) || {
    signer_id: String(accountId || ''),
    public_key: String(publicKey || ''),
    receiver_id: String(receiverId || ''),
    hash: resolvedHash,
    actions: []
  };
  const transactionOutcome = (rpcRes && rpcRes.transaction_outcome) || {
    id: resolvedHash,
    outcome: { status, logs: [], receipt_ids: [], gas_burnt: 0 }
  };
  const receiptsOutcome = rpcRes && Array.isArray(rpcRes.receipts_outcome) ? rpcRes.receipts_outcome : [];
  const txHashes = Array.isArray(extraHashes) && extraHashes.length
    ? extraHashes.filter(Boolean)
    : (resolvedHash ? [resolvedHash] : []);
  return {
    ...(rpcRes && typeof rpcRes === 'object' ? rpcRes : {}),
    status,
    transaction,
    transaction_outcome: transactionOutcome,
    receipts_outcome: receiptsOutcome,
    txHash: resolvedHash,
    transactionHashes: txHashes
  };
}
