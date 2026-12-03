// Chains 层 · Solana DApp 请求处理（读请求 + 授权后的签名/广播）。
// 迁移自 src/dapp-browser.js（已删除）。ed25519 seed 与 MPC 签名只在本文件内使用。
import {
  getContractsLib, getCryptoLib, buildRpcError,
  normalizeOriginLabel, ensureApproval, ensureDAppWalletReadyAsync, ensureBiometricAuth
} from '../shared/dapp-request-core.mjs';
import type { DappRequest, DappRequestCtx } from '../shared/dapp-request-core.ts';

/** DApp 请求体（method + params 来自页面，其余字段原样透传）。 */
export interface SolanaDappRequest {
  method?: unknown;
  params?: unknown;
  [field: string]: unknown;
}

/** 钱包对象（只声明本处理器读写的字段）。 */
export interface SolanaDappWallet {
  solAddress?: string;
  solPrivateSeedHex?: string | null;
  solPrivateKeyHex?: string | null;
  [field: string]: unknown;
}

/** 注入的 crypto 端口（base64 往返 / Ed25519 签名）。 */
export interface SolanaDappCrypto {
  base64ToBytes?(base64: string): Uint8Array;
  bytesToBase64?(bytes: Uint8Array): string;
  ed25519SignAsync?(message: Uint8Array, seedHex: string): Promise<Uint8Array>;
  [field: string]: unknown;
}

/** 注入的合约/旧层出口端口（MPC 与 Solana 签名转发）。 */
export interface SolanaDappContracts {
  requestNearMpcChainSignature?(args: Record<string, unknown>): Promise<{ mpcSignature?: { signature?: unknown } } | null>;
  signSolanaBase64Tx?(
    base64Tx: string,
    seedHex: string | null,
    wallet: SolanaDappWallet,
    path: string
  ): Promise<{ signedBase64: string }>;
  signAndBroadcastSolanaBase64Tx?(
    base64Tx: string,
    seedHex: string | null,
    wallet: SolanaDappWallet,
    path: string
  ): Promise<{ txHash: string }>;
  [field: string]: unknown;
}

/** DApp 会话上下文（宿主注入；来源标记与授权回调都在这里）。 */
export interface SolanaDappContext {
  contracts?: unknown;
  crypto?: unknown;
  wallet?: SolanaDappWallet | null;
  autoConnectOrigin?: unknown;
  isOriginConnected?(origin: string, chain: string): boolean;
  isOriginDisconnected?(origin: string, chain: string): boolean;
  markOriginConnected?(origin: string, chain: string): void;
  markOriginDisconnected?(origin: string, chain: string): void;
  [field: string]: unknown;
}

async function handleSolanaRequest(req: SolanaDappRequest & DappRequest, ctx: SolanaDappContext & DappRequestCtx) {
  const contracts = ((ctx && ctx.contracts) || getContractsLib(ctx)) as SolanaDappContracts;
  const crypto = ((ctx && ctx.crypto) || getCryptoLib(ctx)) as SolanaDappCrypto;
  const wallet = ctx && ctx.wallet;
  if (!wallet || !contracts || !crypto) throw buildRpcError(4900, 'Wallet or crypto unavailable');
  await ensureDAppWalletReadyAsync(wallet, contracts, ctx);

  const method = String(req.method || '').trim();
  const params = Array.isArray(req.params) ? req.params : [];
  const arg0 = (params[0] || {}) as Record<string, unknown>;
  const pubKeyStr = wallet.solAddress || '';
  const solSeedHex = wallet.solPrivateSeedHex || wallet.solPrivateKeyHex || null;

  if (method === 'connect') {
    const origin = normalizeOriginLabel(req, ctx);
    const alreadyConnected = Boolean(ctx && typeof ctx.isOriginConnected === 'function' && ctx.isOriginConnected(origin, 'solana'));
    const isDisconnected = Boolean(ctx && typeof ctx.isOriginDisconnected === 'function' && ctx.isOriginDisconnected(origin, 'solana'));
    if (!alreadyConnected && (!(ctx && ctx.autoConnectOrigin) || isDisconnected)) {
      await ensureApproval(req, ctx, {
        kind: 'connect',
        chainLabel: 'Solana',
        account: pubKeyStr,
        summary: `Connect Solana wallet (${pubKeyStr || '--'})`
      });
    }
    if (ctx && typeof ctx.markOriginConnected === 'function') {
      ctx.markOriginConnected(origin, 'solana');
    }
    return { publicKey: pubKeyStr };
  }

  if (method === 'disconnect') {
    const origin = normalizeOriginLabel(req, ctx);
    if (ctx && typeof ctx.markOriginDisconnected === 'function') {
      ctx.markOriginDisconnected(origin, 'solana');
    }
    return true;
  }

  if (method === 'signMessage') {
    const msgBytes: Uint8Array = arg0.messageBase64
      ? (crypto.base64ToBytes as (b: string) => Uint8Array)(String(arg0.messageBase64))
      : (arg0.message instanceof Uint8Array ? arg0.message : new TextEncoder().encode(String(arg0.message || '')));
    let preview = '';
    try { preview = new TextDecoder().decode(msgBytes); } catch (_) { preview = `${msgBytes.length} bytes`; }

    await ensureApproval(req, ctx, {
      kind: 'signMessage',
      chainLabel: 'Solana',
      account: pubKeyStr,
      summary: preview.slice(0, 600)
    });
    await ensureBiometricAuth(req, ctx);

    let sigBytes: Uint8Array;
    if (solSeedHex && typeof crypto.ed25519SignAsync === 'function') {
      sigBytes = await crypto.ed25519SignAsync(msgBytes, solSeedHex);
    } else if (typeof contracts.requestNearMpcChainSignature === 'function') {
      const mpcRes = await contracts.requestNearMpcChainSignature({
        wallet,
        payloadBytes: msgBytes,
        path: 'solana-1',
        domainId: 1
      });
      const sigObj = mpcRes && mpcRes.mpcSignature;
      if (!sigObj || !Array.isArray(sigObj.signature) || sigObj.signature.length !== 64) {
        throw buildRpcError(-32603, 'NEAR MPC did not return a valid 64-byte Ed25519 signature');
      }
      sigBytes = Uint8Array.from(sigObj.signature as number[], (b) => Number(b) & 0xff);
    } else {
      throw buildRpcError(-32603, 'Solana signer unavailable');
    }
    return {
      signatureBase64: (crypto.bytesToBase64 as (b: Uint8Array) => string)(sigBytes),
      publicKey: pubKeyStr
    };
  }

  if (method === 'signTransaction') {
    const b64Tx = String(arg0.transactionBase64 || arg0.transaction || '');
    if (!b64Tx) throw buildRpcError(-32602, 'Missing transactionBase64');
    await ensureApproval(req, ctx, {
      kind: 'signTransaction',
      chainLabel: 'Solana',
      account: pubKeyStr,
      summary: `Sign Solana transaction (${b64Tx.slice(0, 64)}...)`
    });
    await ensureBiometricAuth(req, ctx);
    const signed = await (contracts.signSolanaBase64Tx as NonNullable<SolanaDappContracts['signSolanaBase64Tx']>)(b64Tx, solSeedHex, wallet, 'solana-1');
    return { signedBase64: signed.signedBase64 };
  }

  if (method === 'signAllTransactions') {
    const list = Array.isArray(arg0.transactionsBase64) ? (arg0.transactionsBase64 as string[]) : [];
    if (!list.length) throw buildRpcError(-32602, 'Missing transactionsBase64');
    await ensureApproval(req, ctx, {
      kind: 'signAllTransactions',
      chainLabel: 'Solana',
      account: pubKeyStr,
      summary: `Sign ${list.length} Solana transactions`
    });
    await ensureBiometricAuth(req, ctx);
    const out: string[] = [];
    for (const b64Tx of list) {
      const signed = await (contracts.signSolanaBase64Tx as NonNullable<SolanaDappContracts['signSolanaBase64Tx']>)(b64Tx, solSeedHex, wallet, 'solana-1');
      out.push(signed.signedBase64);
    }
    return { signedBase64List: out };
  }

  if (method === 'signAndSendTransaction') {
    const b64Tx = String(arg0.transactionBase64 || arg0.transaction || '');
    if (!b64Tx) throw buildRpcError(-32602, 'Missing transactionBase64');
    await ensureApproval(req, ctx, {
      kind: 'sendTransaction',
      chainLabel: 'Solana',
      account: pubKeyStr,
      summary: `Approve & send Solana transaction (${b64Tx.slice(0, 64)}...)`
    });
    await ensureBiometricAuth(req, ctx);
    const sent = await (contracts.signAndBroadcastSolanaBase64Tx as NonNullable<SolanaDappContracts['signAndBroadcastSolanaBase64Tx']>)(b64Tx, solSeedHex, wallet, 'solana-1');
    return { signature: sent.txHash, txHash: sent.txHash };
  }

  throw buildRpcError(4200, `Unsupported Solana method: ${method}`);
}

export { handleSolanaRequest };
