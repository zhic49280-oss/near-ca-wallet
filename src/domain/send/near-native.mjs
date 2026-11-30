// Domain 层 · NEAR 原生转账用例：把 UI/旧调用方提供的签名凭据交给 Chains 适配器。
// 依赖方向：Domain -> Chains，符合分层规则。
import { createNearTransferAdapter, NEAR_EXPLORER_TX } from '../../chains/near/transfer.mjs';

export async function sendNearNativeTransfer({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  amountNear,
  explorerBase = NEAR_EXPLORER_TX
} = {}) {
  const adapter = createNearTransferAdapter({ rpcPost, explorerBase });
  return adapter.sendTransfer({ accountId, publicKeyStr, privateKeyStr, receiverId, amountNear });
}
