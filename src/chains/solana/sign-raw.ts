// Chains 层 · Solana 外部构建交易（Jupiter / Raydium 返回的 base64 交易）的签名位填充。
// 依赖规则：不依赖 UI / Domain；签名器由调用方注入（本地 seed 或 NEAR MPC），绝不伪造签名。

import { base64ToBytes, bytesToBase64 } from '../utils/bytes.mjs';
import { parseSolanaTxSignerKeys } from './accounts.ts';
import type { SolanaMessageSigner } from './transfer.ts';

export type { SolanaMessageSigner };

/** `signSolanaTransactionBase64` 入参。 */
export interface SolanaSignBase64Args {
  base64Tx?: string;
  signer?: SolanaMessageSigner | null;
}

/** 签名结果（回填签名位后的交易字节）。 */
export interface SolanaSignedBase64Tx {
  txBytes: Uint8Array;
  signedBase64: string;
  slotIndex: number;
  numReqSigs: number;
}

function normalizeSignature(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value as number[], (byte) => Number(byte) & 0xff);
  return null;
}

/**
 * 用注入的签名器签一笔外部构建的 Solana 交易，并把签名写回对应签名位。
 * @param args.base64Tx 未签名交易（base64）
 * @param args.signer `{ address, signMessage(bytes) }`
 */
export async function signSolanaTransactionBase64({
  base64Tx,
  signer
}: SolanaSignBase64Args = {}): Promise<SolanaSignedBase64Tx> {
  if (!signer || typeof signer.signMessage !== 'function') {
    const err = new Error('A real Solana signer is required') as Error & { code?: string };
    err.code = 'SOLANA_SIGNER_REQUIRED';
    throw err;
  }
  const address = String(signer.address || '').trim();
  if (!address) {
    const err = new Error('Missing Solana wallet address') as Error & { code?: string };
    err.code = 'SOLANA_ADDRESS_MISSING';
    throw err;
  }
  const txBytes = base64ToBytes(base64Tx as string);
  const { lenBytes, msgBytes, numReqSigs, staticAccountKeys } = parseSolanaTxSignerKeys(txBytes);
  const slotIndex = staticAccountKeys.slice(0, numReqSigs).indexOf(address);
  if (slotIndex < 0) {
    const err = new Error('Wallet Solana address not found in required signers') as Error & {
      code?: string;
      address?: string;
    };
    err.code = 'SOLANA_SIGNER_NOT_IN_TX';
    err.address = address;
    throw err;
  }
  const sig = normalizeSignature(await signer.signMessage(msgBytes));
  if (!sig || sig.length !== 64) {
    const err = new Error('Solana signer returned no valid 64-byte signature') as Error & { code?: string };
    err.code = 'SOLANA_SIGNATURE_INVALID';
    throw err;
  }
  txBytes.set(sig, lenBytes + slotIndex * 64);
  return { txBytes, signedBase64: bytesToBase64(txBytes), slotIndex, numReqSigs };
}
