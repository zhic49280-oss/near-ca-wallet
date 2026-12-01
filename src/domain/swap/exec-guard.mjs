// Domain 层 · Swap 执行阶段的准入守卫（纯函数）。
// 只做三件事：广播结果是否真的拿到 txHash、桥订单是否拿到充值地址、失败码到双语文案的映射。
// 不发网络、不签名、不碰私钥、不写存储；文案 `t` 由旧层注入，错误一律带稳定 code。

export const SWAP_EXEC_CODES = Object.freeze({
  TX_HASH_MISSING: 'SWAP_TX_HASH_MISSING',
  BRIDGE_DEPOSIT_MISSING: 'SWAP_BRIDGE_DEPOSIT_MISSING'
});

function execError(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/** 执行阶段错误码 → 用户文案（中英双语，与旧分片逐字一致，避免行为漂移）。 */
export function describeSwapExecError(error, t) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  const code = error && error.code ? String(error.code) : '';
  if (code === SWAP_EXEC_CODES.TX_HASH_MISSING) {
    return tr('转出失败，请检查余额与网络后重试', 'Transfer failed. Please check balance and network.');
  }
  if (code === SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING) {
    return tr('创建第一阶段跨链订单失败', 'Failed to create Stage 1 cross-chain order');
  }
  return (error && error.message) || code;
}

/**
 * 广播结果终态判定：没有 txHash 就不算“已广播”，绝不当成功继续下一段。
 * 返回 txHash 字符串；缺失时抛 SWAP_TX_HASH_MISSING（带 stageKey，便于定位失败段）。
 */
export function requireSwapTxHash(result, { t = null, stageKey = '', operation = '' } = {}) {
  const txHash = result && result.txHash ? String(result.txHash).trim() : '';
  if (!txHash) {
    throw execError(SWAP_EXEC_CODES.TX_HASH_MISSING, describeSwapExecError({ code: SWAP_EXEC_CODES.TX_HASH_MISSING }, t), {
      stageKey,
      operation,
      txHash: ''
    });
  }
  return txHash;
}

/**
 * 桥订单创建结果校验：必须拿到充值地址、且报价没被判失败，才能发源链交易。
 * 返回 { depositAddress, memo }；缺失/上游 ok:false 时抛 SWAP_BRIDGE_DEPOSIT_MISSING（优先透出上游 error 文案）。
 */
export function requireBridgeDeposit(result, { t = null, stageKey = '', zhMessage = '', enMessage = '' } = {}) {
  const depositAddress = result && result.depositAddress ? String(result.depositAddress).trim() : '';
  // 上游明确失败（ok:false）时即使带了地址也不放行：宁可停下，也不把失败的报价当成可充值订单。
  const upstreamFailed = Boolean(result && result.ok === false);
  if (depositAddress && !upstreamFailed) return { depositAddress, memo: (result && result.memo) || null };
  const tr = typeof t === 'function' ? t : (zh) => zh;
  const fallback = zhMessage || enMessage
    ? tr(zhMessage || '创建第一阶段跨链订单失败', enMessage || 'Failed to create Stage 1 cross-chain order')
    : describeSwapExecError({ code: SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING }, t);
  const upstream = result && result.error ? String(result.error) : '';
  throw execError(SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING, upstream || fallback, { stageKey, depositAddress: '' });
}
