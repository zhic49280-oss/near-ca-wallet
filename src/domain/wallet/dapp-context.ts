// Domain 层 · DApp 只读请求的上下文装配 + 审批明细（纯函数，无 DOM、无密钥）。
//
// 安全边界（本文件的唯一目的）：
// - 只读请求仍然交给旧 dapp-browser 模块解析（RPC 直读/地址查询），但交给它的必须是「降权上下文」：
//   · wallet 只保留地址级视图形状，私钥/助记词/seed 一律剔除；
//   · contracts 只暴露只读白名单函数，executeEvmRawSteps / sendEvmMpcSignedTransaction /
//     requestNearMpcChainSignature / signEvmTypedDataUnified / signAndSendNear* 等签名入口全部不存在；
//   · crypto 只暴露 base64 编解码，ed25519SignAsync / signNep413IntentMessageAsync 等签名原语不存在。
//   于是「签名方法误入只读通道」的后果是报错，而不是真的签名（0 次签名）。
// - 需要签名的方法永远不进这条通道：由 dapp-policy.buildDappWcInvocation 判成 sign 后走 WalletConnect 路径。

/** 地址级钱包视图（授权裁决输入；不含密钥）。 */
export interface DappWalletRefView {
  walletId: string;
  evmAddress: string;
  solAddress: string;
  nearAccountId: string;
}

/** 审批明细（展示形状；chainLabel 可能来自计划对象的任意字段）。 */
export interface DappApprovalDetailsView {
  origin?: unknown;
  method?: unknown;
  account?: unknown;
  kind?: string;
  chainLabel?: unknown;
  summary?: string;
  isHighRisk?: boolean;
  riskWarning?: string;
  requireSecondConfirm?: boolean;
}

/** 允许透传给旧 dapp-browser 的 contracts 只读方法。 */
export const DAPP_READ_ONLY_CONTRACT_METHODS = Object.freeze([
  'callEvmRpc',
  'resolveWalletEvmSender',
  'fromBaseUnits',
  'validateSufficientChainBalance',
  'discoverNearAccountsByPublicKeyAsync'
]);

const WALLET_VIEW_FIELDS = Object.freeze([
  'id',
  'name',
  'evmAddress',
  'mpcEvmAddress',
  'solAddress',
  'nearAddress',
  'nearNamedAccount',
  'nearPublicKey',
  'discoveredNearAccounts'
]);

/**
 * 钱包切换/断开时发给页面的 provider 事件（纯数据，无 DOM、无密钥）。
 * 只有「该来源 + 该命名空间仍被授权」时才下发地址，否则下发空账户。
 */
export function buildAccountsChangedEvents({
  evmAddress = '',
  solAddress = '',
  nearAccountId = '',
  connectedNamespaces = []
}: {
  evmAddress?: string;
  solAddress?: string;
  nearAccountId?: string;
  connectedNamespaces?: readonly string[];
} = {}): Array<[string, string, string]> {
  const yes = (ns: string): boolean => connectedNamespaces.includes(ns);
  const events: Array<[string, string, string]> = [
    ['evm', 'accountsChanged', JSON.stringify(yes('evm') && evmAddress ? [evmAddress] : [])],
    ['solana', yes('solana') && solAddress ? 'accountChanged' : 'disconnect', yes('solana') && solAddress ? JSON.stringify({ publicKey: solAddress }) : 'null'],
    ['near', 'accountsChanged', JSON.stringify(yes('near') && nearAccountId ? [nearAccountId] : [])]
  ];
  return events;
}

/** 全部断开的统一事件载荷。 */
export function buildDisconnectEvents(): Array<[string, string, string]> {
  return [
    ['evm', 'accountsChanged', '[]'],
    ['solana', 'disconnect', 'null'],
    ['near', 'accountsChanged', '[]']
  ];
}

/** 钱包视图：只保留地址与展示字段，任何 *PrivateKey* / mnemonic / seed 字段都不会出现在返回值里。 */
export function toDappWalletViewRecord(wallet: unknown): Record<string, unknown> {
  const view: Record<string, unknown> = {};
  if (!wallet || typeof wallet !== 'object') return view;
  const source = wallet as Record<string, unknown>;
  for (const field of WALLET_VIEW_FIELDS) {
    if (source[field] !== undefined) view[field] = source[field];
  }
  if (Array.isArray(source.discoveredNearAccounts)) {
    view.discoveredNearAccounts = source.discoveredNearAccounts.slice();
  }
  return view;
}

/** 钱包视图（授权裁决用）：地址级，不含任何展示字段之外的信息。 */
export function toDappWalletRef(wallet: unknown): DappWalletRefView {
  const w = (wallet || {}) as Record<string, unknown>;
  return {
    walletId: String(w.id || ''),
    evmAddress: String(w.evmAddress || w.mpcEvmAddress || '').trim().toLowerCase(),
    solAddress: String(w.solAddress || '').trim(),
    nearAccountId: String(w.nearNamedAccount || w.nearAddress || '').trim()
  };
}

function readOnlyContracts(contracts: unknown, wallet: unknown): Record<string, unknown> {
  const facade: Record<string, unknown> = {};
  if (!contracts || typeof contracts !== 'object') return facade;
  const source = contracts as Record<string, unknown>;
  const w = (wallet || {}) as Record<string, unknown>;
  for (const name of DAPP_READ_ONLY_CONTRACT_METHODS) {
    const fn = source[name];
    if (typeof fn === 'function') facade[name] = fn.bind(contracts);
  }
  if (source.EVM_CHAINS && typeof source.EVM_CHAINS === 'object') facade.EVM_CHAINS = source.EVM_CHAINS;

  // 地址查询固定绑定真实 wallet（内部闭包），绝不把 wallet 记录交给调用方。
  facade.resolveWalletEvmSender = () => {
    const resolve = source.resolveWalletEvmSender;
    if (typeof resolve === 'function') return (resolve as (w: unknown) => unknown)(wallet);
    return String(w.mpcEvmAddress || w.evmAddress || '');
  };
  // NEAR 凭证降权：只回 accountId / publicKeyStr，privateKeyStr 永不出现在这里。
  facade.getWalletNearSignerCredentials = () => {
    const getCreds = source.getWalletNearSignerCredentials;
    const creds = (typeof getCreds === 'function' ? (getCreds as (w: unknown) => Record<string, unknown>)(wallet) || {} : {}) as Record<string, unknown>;
    return {
      accountId: String(creds.accountId || w.nearNamedAccount || w.nearAddress || ''),
      publicKeyStr: String(creds.publicKeyStr || w.nearPublicKey || '')
    };
  };
  return facade;
}

function codecCrypto(codecs: unknown): Record<string, unknown> {
  const source = (codecs || {}) as Record<string, unknown>;
  const facade: Record<string, unknown> = {};
  if (typeof source.base64ToBytes === 'function') facade.base64ToBytes = source.base64ToBytes;
  if (typeof source.bytesToBase64 === 'function') facade.bytesToBase64 = source.bytesToBase64;
  return facade;
}

/**
 * 只读 DApp 请求上下文（交给旧 dapp-browser 的 ctx）。
 * hooks 来自旧分片的会话状态；本函数只做装配与降权，不触发任何签名。
 */
export function buildReadOnlyDappContext({
  contracts = null,
  codecs = null,
  wallet = null,
  origin = '',
  url = '',
  title = '',
  activeEvmChainKey = 'eth',
  hooks = {}
}: {
  contracts?: unknown;
  codecs?: unknown;
  wallet?: unknown;
  origin?: unknown;
  url?: unknown;
  title?: unknown;
  activeEvmChainKey?: unknown;
  hooks?: Record<string, unknown>;
} = {}): Record<string, unknown> {
  const hook = (name: string): unknown => (typeof hooks[name] === 'function' ? hooks[name] : undefined);
  const ctx: Record<string, unknown> = {
    wallet: toDappWalletViewRecord(wallet),
    contracts: readOnlyContracts(contracts, wallet),
    crypto: codecCrypto(codecs),
    origin: String(origin || ''),
    nativeOrigin: String(origin || ''),
    url: String(url || origin || ''),
    nativeUrl: String(url || origin || ''),
    title: String(title || ''),
    activeEvmChainKey: String(activeEvmChainKey || 'eth'),
    autoConnectOrigin: false
  };
  const passThrough = [
    'isOriginConnected',
    'isOriginDisconnected',
    'markOriginConnected',
    'markOriginDisconnected',
    'setEvmChain',
    'onSessionChainChanged',
    'requestApprovalAsync',
    'hydrateNearNamedAccountAsync'
  ];
  for (const name of passThrough) {
    const fn = hook(name);
    if (fn) ctx[name] = fn;
  }
  return ctx;
}

const BLIND_SIGN_WARNING = '⚠️ High-risk blind sign (eth_sign): signing raw hashes can drain your wallet assets. Only continue if you fully trust this DApp. (高危盲签：eth_sign 对原始摘要签名可能导致资产被盗，仅在完全信任该应用时继续。)';

function shortHex(value: unknown, limit = 64): string {
  const str = String(value || '');
  return str.length > limit ? `${str.slice(0, limit)}...` : str;
}

/**
 * WC 计划对象 → 旧审批弹窗明细（保持 235 的 DAppApprovePanel 字段与文案口径不变）。
 * 这里只做展示映射：不读密钥，不做签名。
 */
export function buildApprovalDetails({
  plan = {},
  origin = '',
  method = '',
  account = '',
  approval = null
}: {
  plan?: Record<string, unknown>;
  origin?: unknown;
  method?: unknown;
  account?: unknown;
  approval?: Record<string, unknown> | null;
} = {}): DappApprovalDetailsView {
  const kind = String(plan.kind || '');
  const base = { origin: String(origin || '--'), method: String(method || plan.method || '--'), account: String(account || '--') };
  if (kind === 'evm_message_sign' || kind === 'evm_digest_sign') {
    const isBlind = kind === 'evm_digest_sign';
    return {
      ...base,
      kind: isBlind ? 'blindSign' : 'signMessage',
      chainLabel: plan.chainId || 'EVM',
      summary: String(plan.message || '').slice(0, 600),
      ...(isBlind ? { isHighRisk: true, requireSecondConfirm: true, riskWarning: BLIND_SIGN_WARNING } : {})
    };
  }
  if (kind === 'evm_typed_data') {
    let summary = '--';
    try { summary = JSON.stringify(plan.value || plan.domain || {}).slice(0, 800); } catch (_) {}
    return { ...base, kind: 'signTypedData', chainLabel: plan.chainId || 'EVM', summary };
  }
  if (kind === 'evm_transaction') {
    const data = String(plan.data || '0x');
    const approvalLines = approval && Array.isArray(approval.summaryLines) ? approval.summaryLines : [];
    return {
      ...base,
      kind: 'sendTransaction',
      chainLabel: `${plan.chainId || 'EVM'} (${plan.chainKey || ''})`,
      summary: [
        `To: ${plan.to || '(Contract Creation)'}`,
        `Value: ${plan.valueNative} ${plan.symbol || ''}`.trim(),
        ...approvalLines,
        `Data: ${shortHex(data, 128)}`
      ].join('\n'),
      ...(approval && approval.isHighRisk ? { isHighRisk: true } : {}),
      ...(approval && approval.riskWarning ? { riskWarning: String(approval.riskWarning) } : {})
    };
  }
  if (kind === 'solana_message') {
    return { ...base, kind: 'signMessage', chainLabel: 'Solana', summary: String(plan.message || '').slice(0, 600) };
  }
  if (kind === 'solana_transaction_sign') {
    return { ...base, kind: 'signTransaction', chainLabel: 'Solana', summary: `Sign Solana transaction (${shortHex(plan.base64Tx, 64)})` };
  }
  if (kind === 'solana_transaction_send') {
    return { ...base, kind: 'sendTransaction', chainLabel: 'Solana', summary: `Approve & send Solana transaction (${shortHex(plan.base64Tx, 64)})` };
  }
  if (kind === 'solana_transactions_sign') {
    const count = Array.isArray(plan.base64Txs) ? plan.base64Txs.length : 0;
    return { ...base, kind: 'signAllTransactions', chainLabel: 'Solana', summary: `Sign ${count} Solana transactions` };
  }
  if (kind === 'near_message') {
    return {
      ...base,
      kind: 'signMessage',
      chainLabel: 'NEAR',
      summary: `Recipient: ${plan.recipient || '--'}\nMessage: ${String(plan.message || '').slice(0, 500)}`
    };
  }
  if (kind === 'near_transactions') {
    const txs = Array.isArray(plan.txs) ? plan.txs : [];
    const receivers = txs.map((tx) => (tx && tx.receiverId) || '').filter(Boolean).join(', ');
    return {
      ...base,
      kind: txs.length > 1 ? 'sendTransactions' : 'sendTransaction',
      chainLabel: 'NEAR',
      summary: txs.length > 1 ? `Batch ${txs.length} NEAR transactions (${receivers})` : `To: ${receivers || '--'}`
    };
  }
  return { ...base, kind: 'request', chainLabel: plan.chainId || '--', summary: '--' };
}

/** 兼容别名：toDappWalletView（语义名 toDappWalletViewRecord）。 */
export { toDappWalletViewRecord as toDappWalletView };
