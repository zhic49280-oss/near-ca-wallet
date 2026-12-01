// Chains · WalletConnect Solana 端口（Domain 计划对象 → 真实签名 / 广播）。
// 边界：seed 只在 chains.solana 签名器内使用；本模块只转交计划对象与注入的 MPC / RPC 端口。
export function createSolanaWcPorts({ wallet, chains, requestMpc = null, runSolanaRpc = null } = {}) {
  const solana = chains && chains.solana;
  if (!solana || typeof solana.signWcSolanaMessage !== 'function') {
    const err = new Error('WalletConnect Solana signer unavailable');
    err.code = 'WC_CHAINS_UNAVAILABLE';
    throw err;
  }
  return {
    signSolanaMessage: (plan) => solana.signWcSolanaMessage({
      wallet,
      message: plan.message,
      requestMpcSignature: requestMpc
    }),
    signSolanaTransaction: (plan) => solana.signWcSolanaTransaction({
      wallet,
      base64Tx: plan.base64Tx,
      requestMpcSignature: requestMpc
    }),
    sendSolanaTransaction: (plan) => solana.sendWcSolanaTransaction({
      wallet,
      base64Tx: plan.base64Tx,
      requestMpcSignature: requestMpc,
      runRpc: (method, params, timeoutMs) => runSolanaRpc(method, params, timeoutMs)
    }),
    signSolanaTransactions: (plan) => solana.signWcSolanaTransactions({
      wallet,
      base64Txs: plan.base64Txs,
      requestMpcSignature: requestMpc
    })
  };
}
