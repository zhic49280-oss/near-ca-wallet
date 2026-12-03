// Domain 层 · DApp 钱包视图整形（纯函数）。
//
// 只把钱包记录整理成 DApp 编排需要的**地址级公开信息**（EVM/Solana 地址、NEAR 账户与公钥、
// 已发现账户、是否具备助记词）。私钥、seed、助记词一律不进入返回值，也不在本模块读取。

/** 钱包记录（字段原样保留，只声明本模块读取的键）。 */
export interface DappWalletRecord {
  id?: unknown;
  mpcEvmAddress?: unknown;
  evmAddress?: unknown;
  solAddress?: unknown;
  nearNamedAccount?: unknown;
  nearAddress?: unknown;
  nearPublicKey?: unknown;
  discoveredNearAccounts?: unknown;
  [field: string]: unknown;
}

/** NEAR 签名凭据（注入端口返回）。 */
export interface DappNearCredentials {
  accountId?: unknown;
  publicKeyStr?: unknown;
}

/** 注入端口：地址解析 / NEAR 凭据 / 助记词存在性。 */
export interface DappWalletViewDeps {
  resolveEvmSender?: (wallet: DappWalletRecord) => unknown;
  getNearSignerCredentials?: (wallet: DappWalletRecord) => DappNearCredentials | null | undefined;
  hasMnemonic?: (wallet: DappWalletRecord) => unknown;
}

/** 对外视图（只含公开地址信息）。 */
export interface DappWalletView {
  id: string;
  evmAddress: string;
  solAddress: string;
  nearNamedAccount: string;
  nearAccountId: string;
  nearPublicKey: string;
  discoveredNearAccounts: unknown[];
  hasMnemonic: boolean;
}

export function toDappWalletView(wallet: DappWalletRecord | null | undefined, deps: DappWalletViewDeps = {}): DappWalletView | null {
  if (!wallet) return null;
  const p: DappWalletViewDeps = deps && typeof deps === 'object' ? deps : {};
  const resolveEvmSender = typeof p.resolveEvmSender === 'function' ? p.resolveEvmSender : null;
  const getNearSignerCredentials = typeof p.getNearSignerCredentials === 'function' ? p.getNearSignerCredentials : null;
  const hasMnemonic: (wallet: DappWalletRecord) => unknown = typeof p.hasMnemonic === 'function' ? p.hasMnemonic : () => false;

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
