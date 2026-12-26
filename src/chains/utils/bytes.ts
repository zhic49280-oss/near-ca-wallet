// Chains 层 · 跨链共享的字节/编码纯函数（实现全部复用 Infra crypto，本文件只保留链上专用编码）。
import {
  concatBytes,
  hexToBytes,
  bytesToBase64,
  base64ToBytes,
  encodeBorshString,
  encodeU128LE,
  encodeU32LE,
  encodeU64LE,
  bytesToHex
} from '../../infra/crypto/bytes.ts';
import { sha256BytesAsync } from '../../infra/crypto/hash.ts';

export {
  concatBytes,
  hexToBytes,
  bytesToBase64,
  base64ToBytes,
  encodeBorshString,
  encodeU128LE,
  encodeU32LE,
  encodeU64LE,
  bytesToHex,
  sha256BytesAsync
};

/** 旧分片沿用 concatUint8Arrays 名字；与 concatBytes 是同一实现。 */
export const concatUint8Arrays = concatBytes;

export const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function toUint8(bytes: Uint8Array | ArrayLike<number>): Uint8Array {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

export function encodeBase58(bytes: Uint8Array | ArrayLike<number>): string {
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
  declare code: string;
  declare character: string;
  constructor(character: string) {
    super(`Invalid Base58 character: ${character}`);
    this.name = 'Base58Error';
    this.code = 'BASE58_INVALID';
    this.character = character;
  }
}

export function decodeBase58(value: unknown): Uint8Array {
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

/** Solana compact-u16（base-128 小端变长整数）。 */
export function encodeCompactU16(n: unknown): Uint8Array {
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

export function decodeCompactU16(bytes: Uint8Array | ArrayLike<number>, offset = 0): { value: number; length: number } {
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

export function decodeU64LE(bytes: Uint8Array | ArrayLike<number>, offset = 0): bigint {
  const arr = toUint8(bytes);
  let val = 0n;
  for (let i = 0; i < 8; i += 1) val |= BigInt(arr[offset + i] || 0) << BigInt(i * 8);
  return val;
}
