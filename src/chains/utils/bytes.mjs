// Chains 层 · 跨链共享的字节/编码纯函数（单一实现）。
// - 已存在的 UTXO 字节工具（concatBytes / encodeU32LE / encodeU64LE / bytesToHex）直接从
//   `src/chains/utxo/bytes.mjs` 复用，这里只补 base58 / base64 / compact-u16 / u128 / Borsh / SHA-256，
//   不再写第二套实现（AGENTS §7「重复实现删掉」）。
// - 依赖规则：不依赖 UI / Domain；不触网（SHA-256 走平台 crypto.subtle，不可用即抛错，绝不伪造摘要）。

import { concatBytes as concatBytesRaw, encodeU32LE, encodeU64LE, bytesToHex } from '../utxo/bytes.mjs';

export { encodeU32LE, encodeU64LE, bytesToHex };

export const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** 拼接字节数组；null/undefined 项按空数组处理（与 UTXO 旧实现同语义）。 */
export function concatBytes(list) {
  return concatBytesRaw((Array.isArray(list) ? list : []).map((item) => item || new Uint8Array(0)));
}

/** 旧分片沿用 concatUint8Arrays 名字；与 concatBytes 是同一实现。 */
export const concatUint8Arrays = concatBytes;

function toUint8(bytes) {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

export function encodeBase58(bytes) {
  const arr = toUint8(bytes);
  if (arr.length === 0) return '';
  let zeros = 0;
  while (zeros < arr.length && arr[zeros] === 0) zeros += 1;
  let num = 0n;
  for (let i = zeros; i < arr.length; i += 1) num = (num << 8n) | BigInt(arr[i]);
  let out = '';
  while (num > 0n) {
    out = BASE58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  return '1'.repeat(zeros) + out;
}

export class Base58Error extends Error {
  constructor(character) {
    super(`Invalid Base58 character: ${character}`);
    this.name = 'Base58Error';
    this.code = 'BASE58_INVALID';
    this.character = character;
  }
}

export function decodeBase58(value) {
  const clean = String(value === undefined || value === null ? '' : value).trim();
  if (!clean) return new Uint8Array(0);
  let zeros = 0;
  while (zeros < clean.length && clean[zeros] === '1') zeros += 1;
  let num = 0n;
  for (let i = zeros; i < clean.length; i += 1) {
    const idx = BASE58_ALPHABET.indexOf(clean[i]);
    if (idx < 0) throw new Base58Error(clean[i]);
    num = num * 58n + BigInt(idx);
  }
  const bytes = [];
  while (num > 0n) {
    bytes.unshift(Number(num & 0xffn));
    num >>= 8n;
  }
  const out = new Uint8Array(zeros + bytes.length);
  out.set(bytes, zeros);
  return out;
}

export const base58Encode = encodeBase58;
export const base58Decode = decodeBase58;

export function bytesToBase64(bytes) {
  const arr = toUint8(bytes);
  if (typeof Buffer !== 'undefined') return Buffer.from(arr).toString('base64');
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const raw = String(b64 === undefined || b64 === null ? '' : b64);
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(raw, 'base64'));
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function hexToBytes(hexStr) {
  const clean = String(hexStr === undefined || hexStr === null ? '' : hexStr).replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    const err = new Error('Invalid hex string');
    err.code = 'HEX_INVALID';
    throw err;
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Solana compact-u16（base-128 小端变长整数）。 */
export function encodeCompactU16(n) {
  const out = [];
  let val = Number(n) >>> 0;
  for (;;) {
    const elem = val & 0x7f;
    val >>>= 7;
    if (val === 0) {
      out.push(elem);
      break;
    }
    out.push(elem | 0x80);
  }
  return new Uint8Array(out);
}

export function decodeCompactU16(bytes, offset = 0) {
  const arr = toUint8(bytes);
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < arr.length) {
    const elem = arr[pos];
    pos += 1;
    value |= (elem & 0x7f) << shift;
    if ((elem & 0x80) === 0) break;
    shift += 7;
  }
  return { value, length: pos - offset };
}

export function decodeU64LE(bytes, offset = 0) {
  const arr = toUint8(bytes);
  let val = 0n;
  for (let i = 0; i < 8; i += 1) val |= BigInt(arr[offset + i] || 0) << BigInt(i * 8);
  return val;
}

export function encodeU128LE(n) {
  const out = new Uint8Array(16);
  let v = BigInt(n);
  for (let i = 0; i < 16; i += 1) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/** Borsh 字符串：u32 小端长度前缀 + UTF-8 字节。 */
export function encodeBorshString(str) {
  const bytes = new TextEncoder().encode(String(str));
  return concatBytes([encodeU32LE(bytes.length), bytes]);
}

/** SHA-256；平台 crypto.subtle 不可用时抛错（不返回伪造摘要）。 */
export async function sha256BytesAsync(data) {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const subtle = typeof globalThis !== 'undefined' && globalThis.crypto ? globalThis.crypto.subtle : null;
  if (!subtle || typeof subtle.digest !== 'function') {
    const err = new Error('SHA-256 unavailable');
    err.code = 'SHA256_UNAVAILABLE';
    throw err;
  }
  return new Uint8Array(await subtle.digest('SHA-256', buf));
}
