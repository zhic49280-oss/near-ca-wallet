// Chains 层 · Solana 签名能力解析（本地 seed / NEAR MPC）：私钥只在本模块内转成不透明签名器。
// 旧分片（040-solana）只注入钱包引擎与 MPC 回调，不再自己从 seed 推导地址、也不持有 seed 分支。
// 依赖规则：Chains 不依赖 UI / Domain；不做国际化（错误只带 code，由旧层映射文案）。

import { base58Encode } from '../utils/bytes.mjs';
import {
  SolanaTransferError,
  createLocalSolanaSigner,
  createMpcSolanaSigner
} from './transfer.ts';
import type {
  SolanaCryptoEngine,
  SolanaMessageSigner,
  SolanaMpcSignatureRequest
} from './transfer.ts';

/** `resolveSolanaSignerCapability` 入参。 */
export interface SolanaResolveSignerArgs {
  /** 本地 Ed25519 seed（hex）。 */
  seedHex?: string | null;
  /** 已知 Solana 地址（MPC 钱包的 solAddress）。 */
  mpcAddress?: string;
  /** MPC 钱包（传给 MPC 签名器用于链签名请求）。 */
  mpcWallet?: unknown;
  /** 钱包签名引擎（ed25519PublicKeyFromSeedAsync / ed25519SignAsync）。 */
  cryptoEngine?: SolanaCryptoEngine | null;
  /** NEAR MPC 签名端口。 */
  requestMpcSignature?: SolanaMpcSignatureRequest | null;
  /** MPC 派生路径。 */
  path?: string;
  /** 地址自愈端口（缺字段的历史钱包）。 */
  resolveAddress?: ((wallet: unknown) => Promise<unknown>) | null;
}

/**
 * 解析 Solana 签名能力：
 * - 有本地 seed → 本地 Ed25519 签名器（地址优先用调用方已知的 mpcAddress，否则按 seed 推导）；
 * - 无本地 seed 但有 MPC 钱包 → NEAR MPC 签名器（chain signature，路径默认 solana-1）；
 * - 两者都没有 → 抛 `SOLANA_SIGNER_ADDRESS_INVALID` / `SOLANA_SIGNER_REQUIRED`（绝不返回空签名器）。
 */
export async function resolveSolanaSignerCapability({
  seedHex = null,
  mpcAddress = '',
  mpcWallet = null,
  cryptoEngine = null,
  requestMpcSignature = null,
  path = 'solana-1',
  resolveAddress = null
}: SolanaResolveSignerArgs = {}): Promise<SolanaMessageSigner> {
  let signerAddr = String(mpcAddress || '').trim();
  if (!signerAddr && seedHex && cryptoEngine && typeof cryptoEngine.ed25519PublicKeyFromSeedAsync === 'function') {
    signerAddr = base58Encode(await cryptoEngine.ed25519PublicKeyFromSeedAsync(seedHex));
  }
  const resolveFn = resolveAddress;
  if (!signerAddr && mpcWallet && typeof resolveFn === 'function') {
    const resolved = await Promise.resolve()
      .then(() => resolveFn(mpcWallet))
      .catch(() => null);
    signerAddr = String((resolved && (resolved as { solAddress?: string }).solAddress) || '').trim();
  }
  if (!signerAddr) {
    throw new SolanaTransferError('SOLANA_SIGNER_ADDRESS_INVALID', 'Missing Solana wallet address');
  }
  if (seedHex) {
    return createLocalSolanaSigner({ cryptoEngine, seedHex, address: signerAddr });
  }
  if (mpcWallet) {
    return createMpcSolanaSigner({
      requestMpcSignature,
      wallet: mpcWallet,
      address: signerAddr,
      path: path || 'solana-1'
    });
  }
  throw new SolanaTransferError('SOLANA_SIGNER_REQUIRED', 'Solana signing credentials unavailable');
}
