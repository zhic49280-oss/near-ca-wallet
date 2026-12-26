import { concatBytes, encodeU32LE, encodeU64LE, bytesToHex } from '../../infra/crypto/bytes.ts';
export { concatBytes, encodeU32LE, encodeU64LE, bytesToHex };

// Chains 层 · UTXO 链共享的字节编码工具（纯函数）。
export function encodeVarInt(n: number | string | null | undefined): Uint8Array {
  const v = Number(n);
  if (v < 0xfd) return new Uint8Array([v]);
  if (v <= 0xffff) return new Uint8Array([0xfd, v & 0xff, (v >> 8) & 0xff]);
  return new Uint8Array([0xfe, v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
}

/** 交易哈希 hex（显示序）→ 交易内的字节序。 */
export function reverseHexBytes(hexStr: string | null | undefined): Uint8Array {
  const clean = String(hexStr || '').replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    const err: Error & { code?: string } = new Error('Invalid transaction id hex');
    err.code = 'UTXO_TXID_INVALID';
    throw err;
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[out.length - 1 - i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

