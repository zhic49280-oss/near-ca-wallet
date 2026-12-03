// Chains 层 · WalletConnect Solana 签名适配（solana_signMessage / solana_signTransaction /
// solana_signAndSendTransaction / solana_signAllTransactions）。
// 边界（安全红线）：seed 只在本模块内交给 createLocalSolanaSigner（Ed25519 由 Infra 执行）；
// MPC 分支只把消息字节 + path + domainId 交给注入回调。返回值只含 base58 签名 / base64 交易，
// 绝不携带 seed、seed hex 或助记词。
// 依赖规则：不 import UI / Domain / 旧分片；RPC 广播与 MPC 回调由调用方注入。
import { decodeBase58, encodeBase58 } from '../utils/bytes.mjs';
import {
  createLocalSolanaSigner,
  createMpcSolanaSigner,
  isValidSolanaAddress
} from './transfer.ts';
import { signSolanaTransactionBase64 } from './sign-raw.ts';
import type { SolanaMessageSigner } from './sign-raw.ts';
import { broadcastAndConfirmSolanaTransaction } from './rpc.ts';
import type { SolanaRunRpc } from './rpc.ts';

const BASE58_MESSAGE_RE = /^[1-9A-HJ-NP-Za-km-z]{8,}$/;

/** WalletConnect Solana 钱包对象（只声明本模块读写的字段）。 */
export interface SolanaWcWallet {
  solAddress?: string;
  solPrivateSeedHex?: string | null;
  [field: string]: unknown;
}

/** MPC 签名端口（消息字节 + path + domainId）。 */
export type SolanaWcMpcRequest = (request: Record<string, unknown>) => Promise<{ signature?: unknown } | null | undefined> | { signature?: unknown } | null | undefined;

/** 注入的 crypto 引擎（Ed25519 签名 / 公钥派生）。 */
export interface SolanaWcCryptoEngine {
  ed25519SignAsync?(message: Uint8Array, seedHex: string): Promise<Uint8Array>;
  ed25519PublicKeyFromSeedAsync?(seedHex: string): Promise<Uint8Array>;
  [field: string]: unknown;
}

/** `resolveSolanaSigner` 入参。 */
export interface SolanaWcSignerArgs {
  wallet?: SolanaWcWallet | null;
  requestMpcSignature?: SolanaWcMpcRequest | null;
  cryptoEngine?: SolanaWcCryptoEngine | null;
  path?: string;
}

function solanaError(code: string, message: string, extra: Record<string, unknown> = {}): Error & { code?: string } {
  const err = new Error(message || code) as Error & { code?: string };
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function resolveSolanaSigner({
  wallet,
  requestMpcSignature = null,
  cryptoEngine = null,
  path = 'solana-1'
}: SolanaWcSignerArgs = {}): SolanaMessageSigner {
  if (!wallet) throw solanaError('SOLANA_WALLET_REQUIRED', 'Wallet is required');
  const address = String(wallet.solAddress || '').trim();
  if (!isValidSolanaAddress(address)) throw solanaError('SOLANA_SIGNER_ADDRESS_INVALID', 'Missing Solana wallet address');
  const seedHex = String(wallet.solPrivateSeedHex || '').trim();
  if (seedHex) return createLocalSolanaSigner({ cryptoEngine, seedHex, address });
  if (typeof requestMpcSignature !== 'function') {
    throw solanaError('SOLANA_SIGNER_REQUIRED', 'Solana signer unavailable');
  }
  return createMpcSolanaSigner({ requestMpcSignature, wallet, address, path, domainId: 1 });
}

function messageBytesFromPayload(message: unknown): Uint8Array {
  const raw = String(message === undefined || message === null ? '' : message);
  if (BASE58_MESSAGE_RE.test(raw)) {
    try {
      return decodeBase58(raw);
    } catch (_) {}
  }
  return new TextEncoder().encode(raw);
}

/** solana_signMessage → `{ signature }`（base58）。 */
export async function signWcSolanaMessage({
  wallet,
  message,
  requestMpcSignature = null,
  cryptoEngine = null
}: SolanaWcSignerArgs & { message?: unknown } = {}) {
  const signer = resolveSolanaSigner({ wallet, requestMpcSignature, cryptoEngine });
  const sigBytes = await signer.signMessage(messageBytesFromPayload(message));
  return { signature: encodeBase58(sigBytes) };
}

function signatureOffset(txBytes: Uint8Array, slotIndex: number): number {
  return (txBytes[0] < 0x80 ? 1 : 2) + (slotIndex || 0) * 64;
}

/** solana_signTransaction → `{ signature, transaction }`（签名只写回签名位）。 */
export async function signWcSolanaTransaction({
  wallet,
  base64Tx,
  requestMpcSignature = null,
  cryptoEngine = null
}: SolanaWcSignerArgs & { base64Tx?: string } = {}) {
  if (!base64Tx) throw solanaError('SOLANA_TX_FORMAT_INVALID', 'Missing Solana transaction');
  const signer = resolveSolanaSigner({ wallet, requestMpcSignature, cryptoEngine });
  const signed = await signSolanaTransactionBase64({ base64Tx, signer });
  const offset = signatureOffset(signed.txBytes, signed.slotIndex);
  return {
    signature: encodeBase58(signed.txBytes.slice(offset, offset + 64)),
    transaction: signed.signedBase64
  };
}

/** solana_signAndSendTransaction → `{ signature: txHash }`；签名 + 广播 + 确认全部在链层完成。 */
export async function sendWcSolanaTransaction({
  wallet,
  base64Tx,
  requestMpcSignature = null,
  cryptoEngine = null,
  runRpc = null,
  explorerBase = ''
}: SolanaWcSignerArgs & { base64Tx?: string; runRpc?: SolanaRunRpc | null; explorerBase?: string } = {}) {
  if (typeof runRpc !== 'function') throw solanaError('SOLANA_RPC_REQUIRED', 'Solana RPC port is required');
  const signed = await signWcSolanaTransaction({ wallet, base64Tx, requestMpcSignature, cryptoEngine });
  const sent = await broadcastAndConfirmSolanaTransaction({ runRpc, signedBase64: signed.transaction, explorerBase });
  const txHash = sent && (sent.txHash || sent);
  if (!txHash) throw solanaError('SOLANA_TX_HASH_MISSING', 'Solana node returned no transaction signature');
  return { signature: String(txHash) };
}

/** solana_signAllTransactions → `{ transactions }`。任一笔失败即整体失败（不返回半成品）。 */
export async function signWcSolanaTransactions({
  wallet,
  base64Txs = [],
  requestMpcSignature = null,
  cryptoEngine = null
}: SolanaWcSignerArgs & { base64Txs?: unknown } = {}) {
  const list = Array.isArray(base64Txs) ? base64Txs : [];
  if (list.length === 0) throw solanaError('SOLANA_TX_FORMAT_INVALID', 'Missing Solana transactions');
  const signer = resolveSolanaSigner({ wallet, requestMpcSignature, cryptoEngine });
  const transactions: string[] = [];
  for (const base64Tx of list) {
    const signed = await signSolanaTransactionBase64({ base64Tx: String(base64Tx || ''), signer });
    transactions.push(signed.signedBase64);
  }
  return { transactions };
}
