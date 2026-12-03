// Domain 层 · intents.near 意图构造（纯函数）：只组装 NEP-413 载荷，不签名、不广播。
// 原 src/parts/near-intents/090-intents-exports.part.js 的唯一实现；旧分片只保留薄 delegate。
// 红线：金额统一 String()，不改写精度；memo 只在非空时写入。

/** transfer 意图：把 tokens 转给 receiver_id。 */
export function createTransferIntent({ receiverId, tokens }: { receiverId?: unknown; tokens?: unknown } = {}) {
  return {
    intent: 'transfer',
    receiver_id: receiverId,
    tokens
  };
}

/** token_diff 意图：按 diff 表调整 intents 余额。 */
export function createTokenDiffIntent({ diff }: { diff?: unknown } = {}) {
  return {
    intent: 'token_diff',
    diff
  };
}

/** ft_withdraw 意图：把 token 提到外部 receiver_id。 */
export function createFtWithdrawIntent({ token, receiverId, amount, memo = null }: { token?: unknown; receiverId?: unknown; amount?: unknown; memo?: unknown } = {}): Record<string, unknown> {
  const action: Record<string, unknown> = {
    intent: 'ft_withdraw',
    token,
    receiver_id: receiverId,
    amount: String(amount)
  };
  if (memo) action.memo = memo;
  return action;
}

/** native_withdraw 意图：把 NEAR 提到外部 receiver_id。 */
export function createNativeWithdrawIntent({ receiverId, amount }: { receiverId?: unknown; amount?: unknown } = {}) {
  return {
    intent: 'native_withdraw',
    receiver_id: receiverId,
    amount: String(amount)
  };
}
