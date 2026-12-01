// Chains 层 · NEAR Chain Signatures（v1.signer）链适配器。
//
// 归属：这里放**有链语义**的部分——网络枚举、signer 合约名、domain_id 含义、NEAR 账户 ID 合法性、
// 以及给上层（Domain/UI）用的地址聚合视图。派生公式本身只有一份，在
// `src/infra/crypto/near-mpc.mjs`（纯密钥材料，无 RPC）；本模块只做策略与校验，绝不重写公式。
//
// 依赖规则：只依赖 Infra（src/infra/crypto/），不依赖 UI / Domain / 旧全局，不触网。

import {
  crypto,
  NEAR_MPC_MAINNET_ROOT_KEY,
  NEAR_MPC_TESTNET_ROOT_KEY,
  NEAR_MPC_MAINNET_ED25519_ROOT_KEY
} from '../../infra/crypto/index.mjs';

export { NEAR_MPC_MAINNET_ROOT_KEY, NEAR_MPC_TESTNET_ROOT_KEY, NEAR_MPC_MAINNET_ED25519_ROOT_KEY };

/** v1.signer 在 NEAR 上的合约名（网络策略，不是派生参数）。 */
export const NEAR_MPC_SIGNER_CONTRACTS = Object.freeze({
  mainnet: 'v1.signer',
  testnet: 'v1.signer-prod.testnet'
});

/** domain_id 语义：0 = secp256k1 域（EVM/BTC），1 = Ed25519 域（Solana）。 */
export const NEAR_MPC_DOMAINS = Object.freeze({ secp256k1: 0, ed25519: 1 });

/** Solana 派生路径与域（Domain 层可复用的唯一来源，避免各处硬编码 'solana-1' / 1）。 */
export const NEAR_MPC_SOLANA_PATH = 'solana-1';
export const NEAR_MPC_SOLANA_DOMAIN = NEAR_MPC_DOMAINS.ed25519;
export const NEAR_MPC_EVM_PATH = 'ethereum-1';

export class NearMpcError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'NearMpcError';
    this.code = code;
  }
}

/** 网络归一化：只接受 mainnet / testnet，其它值显式报错（不静默回退到主网）。 */
export function normalizeNearMpcNetwork(network) {
  const raw = String(network || 'mainnet').trim().toLowerCase();
  if (raw === 'mainnet' || raw === 'testnet') return raw;
  throw new NearMpcError('NEAR_MPC_NETWORK_INVALID', `Unsupported NEAR network for MPC: ${network}`);
}

/** NEAR 账户 ID 合法性（命名账户 / 64 位隐式账户），MPC 派生前置校验。 */
export function normalizeNearMpcAccountId(accountId) {
  const id = String(accountId || '').trim().toLowerCase();
  if (!id) {
    throw new NearMpcError('NEAR_MPC_ACCOUNT_REQUIRED', 'nearAccountId is required for MPC address derivation');
  }
  const isImplicit = /^[a-f0-9]{64}$/.test(id);
  const isNamed = /^(([a-z\d]+[-_])*[a-z\d]+\.)+([a-z\d]+[-_])*[a-z\d]+$/.test(id);
  if (!isImplicit && !isNamed) {
    throw new NearMpcError('NEAR_MPC_ACCOUNT_INVALID', `Invalid NEAR account id: ${accountId}`);
  }
  return id;
}

/** 网络 → v1.signer 合约名。 */
export function resolveNearMpcSignerContract(network = 'mainnet') {
  return NEAR_MPC_SIGNER_CONTRACTS[normalizeNearMpcNetwork(network)];
}

/**
 * 派生 NEAR 主账户控制的外部链地址（EVM + Solana）。
 * 返回结构与旧 `deriveNearMpcAllAddresses` 完全一致，便于上层平滑替换。
 */
export function deriveNearMpcAddresses(accountId, { network = 'mainnet', evmPath, solPath, includeLegacy = false } = {}) {
  const net = normalizeNearMpcNetwork(network);
  const id = normalizeNearMpcAccountId(accountId);
  return crypto.deriveNearMpcAllAddresses(id, {
    network: net,
    signerContract: resolveNearMpcSignerContract(net),
    evmPath: evmPath || NEAR_MPC_EVM_PATH,
    solPath: solPath || NEAR_MPC_SOLANA_PATH,
    includeLegacy
  });
}

/** 派生单个链的 MPC 地址（EVM / Solana / 历史 Pearl、BTC）。 */
export function deriveNearMpcChainAddress(chain, accountId, { network = 'mainnet', path } = {}) {
  const net = normalizeNearMpcNetwork(network);
  const id = normalizeNearMpcAccountId(accountId);
  const options = { network: net, signerContract: resolveNearMpcSignerContract(net) };
  switch (String(chain || '').trim().toLowerCase()) {
    case 'evm':
      return crypto.deriveNearMpcEvmAddress(id, path || NEAR_MPC_EVM_PATH, options);
    case 'sol':
    case 'solana':
      return crypto.deriveNearMpcSolanaAddress(id, path || NEAR_MPC_SOLANA_PATH, options);
    case 'pearl':
      return crypto.deriveNearMpcPearlAddress(id, path || 'pearl-1', options);
    case 'btc':
    case 'bitcoin':
      return crypto.deriveNearMpcBitcoinAddress(id, path || 'bitcoin-1', options);
    default:
      throw new NearMpcError('NEAR_MPC_CHAIN_UNSUPPORTED', `Unsupported MPC chain: ${chain}`);
  }
}
