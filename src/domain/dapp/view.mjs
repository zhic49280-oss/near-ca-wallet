// Domain 层 · DApp 钱包视图整形（纯函数）。
//
// 只把钱包记录整理成 DApp 编排需要的**地址级公开信息**（EVM/Solana 地址、NEAR 账户与公钥、
// 已发现账户、是否具备助记词）。私钥、seed、助记词一律不进入返回值，也不在本模块读取。
export function toDappWalletView(wallet, deps = {}) {
  if (!wallet) return null;
  const p = deps && typeof deps === 'object' ? deps : {};
  const resolveEvmSender = typeof p.resolveEvmSender === 'function' ? p.resolveEvmSender : null;
  const getNearSignerCredentials = typeof p.getNearSignerCredentials === 'function' ? p.getNearSignerCredentials : null;
  const hasMnemonic = typeof p.hasMnemonic === 'function' ? p.hasMnemonic : () => false;

  const evmAddress = (resolveEvmSender && resolveEvmSender(wallet)) || wallet.mpcEvmAddress || wallet.evmAddress || '';
  const nearCreds = (getNearSignerCredentials && getNearSignerCredentials(wallet))
    || { accountId: wallet.nearNamedAccount || wallet.nearAddress || '', publicKeyStr: wallet.nearPublicKey || '' };

  return {
    id: wallet.id ? String(wallet.id) : '',
    evmAddress: String(evmAddress || ''),
    solAddress: String(wallet.solAddress || ''),
    nearNamedAccount: String(wallet.nearNamedAccount || ''),
    nearAccountId: String(nearCreds.accountId || wallet.nearNamedAccount || wallet.nearAddress || ''),
    nearPublicKey: String(nearCreds.publicKeyStr || wallet.nearPublicKey || ''),
    discoveredNearAccounts: Array.isArray(wallet.discoveredNearAccounts) ? wallet.discoveredNearAccounts.slice() : [],
    hasMnemonic: Boolean(hasMnemonic(wallet))
  };
}
