// Chains 层 · DApp JSON-RPC 命名空间路由（唯一入口，保持旧 handleDAppRpcRequest 行为）。
// 命名空间判定与桥接标记还原在公共运行时；这里只按 namespace 分发到对应链适配器。
import { getCryptoLib, restoreBridgeMarkers, inferNamespace } from './dapp-request-core.mjs';
import { handleEvmRequest } from '../evm/dapp-request.mjs';
import { handleSolanaRequest } from '../solana/dapp-request.mjs';
import { handleNearRequest } from '../near/dapp-request.mjs';

export async function handleDAppRpcRequest(req = {}, ctx = {}) {
  const crypto = (ctx && ctx.crypto) || getCryptoLib(ctx);
  const restoredReq = restoreBridgeMarkers(req, crypto);
  const ns = inferNamespace(restoredReq);
  if (ns === 'solana') return handleSolanaRequest(restoredReq, ctx);
  if (ns === 'near') return handleNearRequest(restoredReq, ctx);
  return handleEvmRequest(restoredReq, ctx);
}
