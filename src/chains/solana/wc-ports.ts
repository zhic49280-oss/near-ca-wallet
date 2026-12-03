// Chains · WalletConnect Solana 端口（Domain 计划对象 → 真实签名 / 广播）。
// 边界：seed 只在 chains.solana 签名器内使用；本模块只转交计划对象与注入的 MPC / RPC 端口。

/** WalletConnect Solana 计划对象（Domain 侧构造）。 */
export interface SolanaWcPlan {
  message?: unknown;
  base64Tx?: string;
  base64Txs?: string[];
  [field: string]: unknown;
}

/** 注入的 Solana 签名/广播能力（chains.solana 出口面）。 */
export interface SolanaWcChainsSurface {
  signWcSolanaMessage(args: Record<string, unknown>): Promise<unknown> | unknown;
  signWcSolanaTransaction(args: Record<string, unknown>): Promise<unknown> | unknown;
  sendWcSolanaTransaction(args: Record<string, unknown>): Promise<unknown> | unknown;
  signWcSolanaTransactions(args: Record<string, unknown>): Promise<unknown> | unknown;
}

/** 注入的 MPC / RPC 端口。 */
export type SolanaWcRequestMpc = (request: Record<string, unknown>) => Promise<unknown> | unknown;
export type SolanaWcRunRpc = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown> | unknown;

/** 端口装配入参。 */
export interface SolanaWcPortsArgs {
  wallet?: unknown;
  chains?: { solana?: SolanaWcChainsSurface } | null;
  requestMpc?: SolanaWcRequestMpc | null;
  runSolanaRpc?: SolanaWcRunRpc | null;
}

export function createSolanaWcPorts({
  wallet,
  chains,
  requestMpc = null,
  runSolanaRpc = null
}: SolanaWcPortsArgs = {}) {
  const solana = chains && chains.solana;
  if (!solana || typeof solana.signWcSolanaMessage !== 'function') {
    const err = new Error('WalletConnect Solana signer unavailable') as Error & { code?: string };
    err.code = 'WC_CHAINS_UNAVAILABLE';
    throw err;
  }
  return {
    signSolanaMessage: (plan: SolanaWcPlan) => solana.signWcSolanaMessage({
      wallet,
      message: plan.message,
      requestMpcSignature: requestMpc
    }),
    signSolanaTransaction: (plan: SolanaWcPlan) => solana.signWcSolanaTransaction({
      wallet,
      base64Tx: plan.base64Tx,
      requestMpcSignature: requestMpc
    }),
    sendSolanaTransaction: (plan: SolanaWcPlan) => solana.sendWcSolanaTransaction({
      wallet,
      base64Tx: plan.base64Tx,
      requestMpcSignature: requestMpc,
      runRpc: (method: string, params: unknown, timeoutMs?: number) =>
        (runSolanaRpc as SolanaWcRunRpc)(method, params, timeoutMs)
    }),
    signSolanaTransactions: (plan: SolanaWcPlan) => solana.signWcSolanaTransactions({
      wallet,
      base64Txs: plan.base64Txs,
      requestMpcSignature: requestMpc
    })
  };
}
