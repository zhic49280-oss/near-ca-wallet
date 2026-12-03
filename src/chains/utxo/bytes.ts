// Chains 层 · UTXO 链共享的字节编码工具（纯函数）。
export function concatBytes(list: ReadonlyArray<Uint8Array | null | undefined> | null | undefined): Uint8Array {
  const parts = (Array.isArray(list) ? list : []).map((item) => item || new Uint8Array(0));
  const total = parts.reduce((sum, item) => sum + item.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const item of parts) {
    out.set(item, offset);
    offset += item.length;
  }
  return out;
}

export function encodeVarInt(n: number | string | null | undefined): Uint8Array {
  const v = Number(n);
  if (v < 0xfd) return new Uint8Array([v]);
  if (v <= 0xffff) return new Uint8Array([0xfd, v & 0xff, (v >> 8) & 0xff]);
  return new Uint8Array([0xfe, v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
}

export function encodeU32LE(n: number | string | null | undefined): Uint8Array {
  const v = Number(n);
  return new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
}

export function encodeU64LE(value: number | string | bigint | null | undefined): Uint8Array {
  let v = BigInt(String(value === undefined || value === null ? '0' : value));
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i += 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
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

export function bytesToHex(bytes: Uint8Array | ArrayLike<number> | null | undefined): string {
  return Array.from(bytes || [])
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
