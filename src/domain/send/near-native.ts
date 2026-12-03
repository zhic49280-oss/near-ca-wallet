// Domain 层 · NEAR 原生转账用例：把 UI/旧调用方提供的签名凭据交给 Chains 适配器。
// 依赖方向：Domain -> Chains，符合分层规则。
//
// 类型口径：rpcPost 与签名凭据由调用方注入（外部边界）；Chains 适配器按真实契约收窄。
import { createNearTransferAdapter, NEAR_EXPLORER_TX } from '../../chains/near/transfer.mjs';

/** NEAR RPC 端口（jsonrpc 请求 → 响应）。 */
export type NearRpcPost = (body: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;

/** NEAR 原生转账成功结果。 */
export interface NearNativeTransferResult {
  txHash: string;
  explorerUrl: string;
  result?: unknown;
  [field: string]: unknown;
}

/** NEAR 适配器（createNearTransferAdapter 的返回子集）。 */
export interface NearTransferAdapter {
  chain: string;
  sendTransfer: (args: {
    accountId?: string | null;
    publicKeyStr?: string | null;
    privateKeyStr?: string | null;
    receiverId?: string | null;
    amountNear?: string | number | null;
  }) => Promise<NearNativeTransferResult>;
}

/** sendNearNativeTransfer 入参。 */
export interface SendNearNativeTransferArgs {
  rpcPost?: NearRpcPost | null;
  accountId?: string | null;
  publicKeyStr?: string | null;
  privateKeyStr?: string | null;
  receiverId?: string | null;
  amountNear?: string | number | null;
  explorerBase?: string;
}

const createAdapter = createNearTransferAdapter as unknown as (args: {
  rpcPost?: NearRpcPost | null;
  explorerBase?: string;
}) => NearTransferAdapter;

export async function sendNearNativeTransfer({
  rpcPost,
  accountId,
  publicKeyStr,
  privateKeyStr,
  receiverId,
  amountNear,
  explorerBase = NEAR_EXPLORER_TX
}: SendNearNativeTransferArgs = {}): Promise<NearNativeTransferResult> {
  const adapter = createAdapter({ rpcPost, explorerBase });
  return adapter.sendTransfer({ accountId, publicKeyStr, privateKeyStr, receiverId, amountNear });
}
