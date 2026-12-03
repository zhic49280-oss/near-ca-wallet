// Infra 层 · 字节工具与 Borsh 基础编码（零依赖，浏览器 + Node 同一份实现）。
// 依赖规则：只依赖本目录与运行环境探测，不依赖 UI / Domain / Chains，不触网。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 字节输入统一用本文件私有的 ByteInput，与 toUint8Array 运行期归一化范围一一对应。
// - Node 原生 crypto 与全局 Buffer 是 JS 边界：最小端口接口 + `as unknown as` 收窄，不写 any。

import { nodeCrypto as rawNodeCrypto } from './env.ts';

/** 字节输入：与 toUint8Array 运行期可接受的形状一一对应。 */
type ByteInput = Uint8Array | ArrayBuffer | ArrayBufferView | number[] | string;

/** Node 原生 crypto 的最小端口（只声明本模块实际调用的方法）。 */
interface NodeRandomPort {
  randomBytes?(length: number): Uint8Array;
}

/** 全局 Buffer 的最小端口（浏览器为 undefined）。 */
interface BufferPort {
  from(bytes: Uint8Array): { toString(encoding: string): string };
  from(text: string, encoding: string): Uint8Array;
}

declare const Buffer: BufferPort | undefined;

const nodeCrypto = rawNodeCrypto as unknown as NodeRandomPort | null;

/** 归一化各种字节输入为 Uint8Array（Uint8Array / ArrayBuffer / 字节数组 / 字符串）。 */
export function toUint8Array(input: ByteInput): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (typeof ArrayBuffer !== 'undefined') {
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (input instanceof ArrayBuffer) {
      return new Uint8Array(input);
    }
  }
  if (Array.isArray(input)) return Uint8Array.from(input);
  if (typeof input === 'string') return new TextEncoder().encode(input);
  throw new TypeError('Expected Uint8Array, ArrayBuffer, byte array, or string');
}

export function concatUint8Arrays(arrs: readonly ByteInput[]): Uint8Array {
  const normalized = arrs.map((a) => toUint8Array(a));
  const total = normalized.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of normalized) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

export function bytesToHex(bytes: ByteInput): string {
  const arr = toUint8Array(bytes);
  let hex = '';
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hexStr: unknown): Uint8Array {
  const clean = String(hexStr || '').trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: ByteInput): string {
  const arr = toUint8Array(bytes);
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(arr).toString('base64');
  }
  throw new Error('Base64 encoding unavailable');
}

export function base64ToBytes(b64: unknown): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(String(b64 || ''), 'base64'));
  }
  throw new Error('Base64 decoding unavailable');
}

/** 密码学安全随机源：WebCrypto 优先，Node randomBytes 兜底，都不可用则显式抛错（绝不伪随机）。 */
export function getRandomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  const cryptoObj =
    typeof window !== 'undefined' && window.crypto
      ? window.crypto
      : typeof globalThis !== 'undefined' && globalThis.crypto
        ? globalThis.crypto
        : null;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(buf);
    return buf;
  }
  if (nodeCrypto && typeof nodeCrypto.randomBytes === 'function') {
    return new Uint8Array(nodeCrypto.randomBytes(length));
  }
  throw new Error('Cryptographically secure random generator unavailable');
}

// ======================== Borsh 编码原语 ========================

export function encodeBorshString(str: unknown): Uint8Array {
  const b = new TextEncoder().encode(String(str));
  const out = new Uint8Array(4 + b.length);
  new DataView(out.buffer).setUint32(0, b.length, true);
  out.set(b, 4);
  return out;
}

export function encodeU32LE(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, Number(n) >>> 0, true);
  return out;
}

export function encodeU64LE(n: bigint | number | string): Uint8Array {
  const out = new Uint8Array(8);
  let v = BigInt(n);
  if (v < 0n || v >= (1n << 64n)) throw new RangeError('u64 out of range');
  for (let i = 0; i < 8; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function encodeU128LE(n: bigint | number | string): Uint8Array {
  const out = new Uint8Array(16);
  let v = BigInt(n);
  if (v < 0n || v >= (1n << 128n)) throw new RangeError('u128 out of range');
  for (let i = 0; i < 16; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}
