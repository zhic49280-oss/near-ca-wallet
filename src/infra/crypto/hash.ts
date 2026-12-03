// Infra 层 · 哈希与 MAC 原语（SHA-256 / SHA-512 / Keccak-256 / SHA3-256 / HMAC-SHA512）。
// 依赖规则：只依赖 ./bytes.mjs 与运行环境探测；不触网、不依赖任何上层。
// Node 下优先用原生 crypto（结果与纯 JS 逐位一致），浏览器下走纯 JS / WebCrypto。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 字节输入统一用 ByteInput（Uint8Array / ArrayBuffer / 视图 / 字节数组 / 字符串），与
//   bytes.mjs 的 toUint8Array 运行期归一化范围一一对应，不新增也不放宽。
// - Node 原生 crypto 是 JS 边界：用最小端口接口 + `as unknown as` 收窄，不写 any。
// - 同步 / 异步签名保持原样：*Bytes 同步、*BytesAsync 返回 Promise，绝不把同步实现包成异步。

import { nodeCrypto as rawNodeCrypto } from './env.mjs';
import { toUint8Array } from './bytes.mjs';

/** 字节输入：与 toUint8Array 运行期可接受的形状一一对应。 */
export type ByteInput = Uint8Array | ArrayBuffer | ArrayBufferView | number[] | string;

/** Node 原生 crypto 的最小端口（只声明本模块实际调用的方法，不假装完整 Node API）。 */
interface NodeHasher {
  update(data: Uint8Array | ArrayBufferView): NodeHasher;
  digest(): Uint8Array;
}
interface NodeHmac {
  update(data: Uint8Array | ArrayBufferView): NodeHasher;
}
interface NodeCryptoHashPort {
  createHash?(algorithm: string): NodeHasher;
  createHmac?(algorithm: string, key: Uint8Array): NodeHmac;
}

const nodeCrypto = rawNodeCrypto as unknown as NodeCryptoHashPort | null;

/**
 * WebCrypto 边界：DOM lib 把 BufferSource 收窄成 Uint8Array<ArrayBuffer>，而 bytes.mjs 的
 * toUint8Array 可能返回共享视图（Uint8Array<ArrayBufferLike>）。这里只做类型收窄，不复制字节——
 * 视图的 byteOffset/byteLength 语义由 WebCrypto 原生处理，与迁移前完全一致。
 */
const asBufferSource = (bytes: Uint8Array): BufferSource => bytes as unknown as BufferSource;

// ======================== SHA-256 ========================

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

export function sha256Bytes(data: ByteInput): Uint8Array {
  const bytes = toUint8Array(data);
  if (nodeCrypto && nodeCrypto.createHash) {
    return new Uint8Array(nodeCrypto.createHash('sha256').update(bytes).digest());
  }
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const bitLen = bytes.length * 8;
  const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);

  let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const W = new Uint32Array(64);
  for (let i = 0; i < totalLen; i += 64) {
    for (let j = 0; j < 16; j++) W[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(W[j - 15], 7) ^ rotr(W[j - 15], 18) ^ (W[j - 15] >>> 3);
      const s1 = rotr(W[j - 2], 17) ^ rotr(W[j - 2], 19) ^ (W[j - 2] >>> 10);
      W[j] = (W[j - 16] + s0 + W[j - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[j] + W[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H = [
      (H[0] + a) >>> 0, (H[1] + b) >>> 0, (H[2] + c) >>> 0, (H[3] + d) >>> 0,
      (H[4] + e) >>> 0, (H[5] + f) >>> 0, (H[6] + g) >>> 0, (H[7] + h) >>> 0
    ];
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i], false);
  return out;
}

export async function sha256BytesAsync(data: ByteInput): Promise<Uint8Array> {
  const buf = toUint8Array(data);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', asBufferSource(buf)));
  }
  return sha256Bytes(buf);
}

// ======================== SHA-512 ========================
// 纯 JS 实现用 32 位 hi/lo 字对，保证浏览器同步路径可用（无 WebCrypto 时）。

const SHA512_K_HI = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  0xca273ece, 0xd186b8c7, 0xeada7dd6, 0xf57d4f7f, 0x06f067aa, 0x0a637dc5, 0x113f9804, 0x1b710b35,
  0x28db77f5, 0x32caab7b, 0x3c9ebe0a, 0x431d67c4, 0x4cc5d4be, 0x597f299c, 0x5fcb6fab, 0x6c44198c
];
const SHA512_K_LO = [
  0xd728ae22, 0x23ef65cd, 0xec4d3b2f, 0x8189dbbc, 0xf348b538, 0xb605d019, 0xaf194f9b, 0xda6d8118,
  0xa3030242, 0x45706fbe, 0x4ee4b28c, 0xd5ffb4e2, 0xf27b896f, 0x3b1696b1, 0x25c71235, 0xcf692694,
  0x9ef14ad2, 0x384f25e3, 0x8b8cd5b5, 0x77ac9c65, 0x592b0275, 0x6ea6e483, 0xbd41fbd4, 0x831153b5,
  0xee66dfab, 0x2db43210, 0x98fb213f, 0xbeef0ee4, 0x3da88fc2, 0x930aa725, 0xe003826f, 0x0a0e6e70,
  0x46d22ffc, 0x5c26c926, 0x5ac42aed, 0x9d95b3df, 0x8baf63de, 0x3c77b2a8, 0x47edaee6, 0x1482353b,
  0x4cf10364, 0xbc423001, 0xd0f89791, 0x0654be30, 0xd6ef5218, 0x5565a910, 0x5771202a, 0x32bbd1b8,
  0xb8d2d0c8, 0x5141ab53, 0xdf8eeb99, 0xe19b48a8, 0xc5c95a63, 0xe3418acb, 0x7763e373, 0xd6b2b8a3,
  0x5defb2fc, 0x43172f60, 0xa1f0ab72, 0x1a6439ec, 0x23631e28, 0xde82bde9, 0xb2c67915, 0xe372532b,
  0xea26619c, 0x21c0c207, 0xcde0eb1e, 0xee6ed178, 0x72176fba, 0xa2c898a6, 0xbef90dae, 0x131c471b,
  0x23047d84, 0x40c72493, 0x15c9bebc, 0x9c100d4c, 0xcb3e42b6, 0xfc657e2a, 0x3ad6faec, 0x4a475817
];

export function sha512BytesPure(bytes: Uint8Array): Uint8Array {
  const len = bytes.length;
  const totalLen = Math.ceil((len + 17) / 128) * 128;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  const bitLenLo = (len * 8) >>> 0;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  view.setUint32(totalLen - 4, bitLenLo, false);
  view.setUint32(totalLen - 8, bitLenHi, false);

  const Hhi = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const Hlo = new Uint32Array([0xf3bcc908, 0x84caa73b, 0xfe94f82b, 0x5f1d36f1, 0xade682d1, 0x2b3e6c1f, 0xfb41bd6b, 0x137e2179]);

  const Whi = new Uint32Array(80);
  const Wlo = new Uint32Array(80);

  for (let off = 0; off < totalLen; off += 128) {
    for (let i = 0; i < 16; i++) {
      Whi[i] = view.getUint32(off + i * 8, false);
      Wlo[i] = view.getUint32(off + i * 8 + 4, false);
    }
    for (let i = 16; i < 80; i++) {
      // s0 = rotr(1) ^ rotr(8) ^ shr(7) on W[i-15]
      const x0h = Whi[i - 15], x0l = Wlo[i - 15];
      const s0h = (((x0h >>> 1) | (x0l << 31)) ^ ((x0h >>> 8) | (x0l << 24)) ^ (x0h >>> 7)) >>> 0;
      const s0l = (((x0l >>> 1) | (x0h << 31)) ^ ((x0l >>> 8) | (x0h << 24)) ^ ((x0l >>> 7) | (x0h << 25))) >>> 0;

      // s1 = rotr(19) ^ rotr(61) ^ shr(6) on W[i-2]
      const x1h = Whi[i - 2], x1l = Wlo[i - 2];
      const s1h = (((x1h >>> 19) | (x1l << 13)) ^ ((x1l >>> 29) | (x1h << 3)) ^ (x1h >>> 6)) >>> 0;
      const s1l = (((x1l >>> 19) | (x1h << 13)) ^ ((x1h >>> 29) | (x1l << 3)) ^ ((x1l >>> 6) | (x1h << 26))) >>> 0;

      // W[i] = W[i-16] + s0 + W[i-7] + s1
      const l1 = Wlo[i - 16] + s0l;
      const c1 = l1 > 0xffffffff ? 1 : 0;
      const l2 = (l1 >>> 0) + Wlo[i - 7];
      const c2 = l2 > 0xffffffff ? 1 : 0;
      const l3 = (l2 >>> 0) + s1l;
      const c3 = l3 > 0xffffffff ? 1 : 0;
      Wlo[i] = l3 >>> 0;
      Whi[i] = (Whi[i - 16] + s0h + Whi[i - 7] + s1h + c1 + c2 + c3) >>> 0;
    }

    let ah = Hhi[0], al = Hlo[0];
    let bh = Hhi[1], bl = Hlo[1];
    let ch = Hhi[2], cl = Hlo[2];
    let dh = Hhi[3], dl = Hlo[3];
    let eh = Hhi[4], el = Hlo[4];
    let fh = Hhi[5], fl = Hlo[5];
    let gh = Hhi[6], gl = Hlo[6];
    let hh = Hhi[7], hl = Hlo[7];

    for (let i = 0; i < 80; i++) {
      // S1 = rotr(14) ^ rotr(18) ^ rotr(41) on e
      const S1h = (((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23))) >>> 0;
      const S1l = (((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23))) >>> 0;
      const chh = ((eh & fh) ^ (~eh & gh)) >>> 0;
      const chl = ((el & fl) ^ (~el & gl)) >>> 0;

      // t1 = h + S1 + ch + K[i] + W[i]
      let lo = hl + S1l;
      let carry = lo > 0xffffffff ? 1 : 0;
      lo = (lo >>> 0) + chl;
      carry += lo > 0xffffffff ? 1 : 0;
      lo = (lo >>> 0) + SHA512_K_LO[i];
      carry += lo > 0xffffffff ? 1 : 0;
      lo = (lo >>> 0) + Wlo[i];
      carry += lo > 0xffffffff ? 1 : 0;
      const t1l = lo >>> 0;
      const t1h = (hh + S1h + chh + SHA512_K_HI[i] + Whi[i] + carry) >>> 0;

      // S0 = rotr(28) ^ rotr(34) ^ rotr(39) on a
      const S0h = (((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25))) >>> 0;
      const S0l = (((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25))) >>> 0;
      const majh = ((ah & bh) ^ (ah & ch) ^ (bh & ch)) >>> 0;
      const majl = ((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0;

      const t2sumL = S0l + majl;
      const t2c = t2sumL > 0xffffffff ? 1 : 0;
      const t2l = t2sumL >>> 0;
      const t2h = (S0h + majh + t2c) >>> 0;

      hh = gh; hl = gl;
      gh = fh; gl = fl;
      fh = eh; fl = el;
      const edl = dl + t1l;
      el = edl >>> 0;
      eh = (dh + t1h + (edl > 0xffffffff ? 1 : 0)) >>> 0;
      dh = ch; dl = cl;
      ch = bh; cl = bl;
      bh = ah; bl = al;
      const nal = t1l + t2l;
      al = nal >>> 0;
      ah = (t1h + t2h + (nal > 0xffffffff ? 1 : 0)) >>> 0;
    }

    const addH = [ah, bh, ch, dh, eh, fh, gh, hh];
    const addL = [al, bl, cl, dl, el, fl, gl, hl];
    for (let i = 0; i < 8; i++) {
      const sl = Hlo[i] + addL[i];
      Hlo[i] = sl >>> 0;
      Hhi[i] = (Hhi[i] + addH[i] + (sl > 0xffffffff ? 1 : 0)) >>> 0;
    }
  }

  const out = new Uint8Array(64);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) {
    ov.setUint32(i * 8, Hhi[i], false);
    ov.setUint32(i * 8 + 4, Hlo[i], false);
  }
  return out;
}

export function sha512Bytes(data: ByteInput): Uint8Array {
  const bytes = toUint8Array(data);
  if (nodeCrypto && nodeCrypto.createHash) {
    return new Uint8Array(nodeCrypto.createHash('sha512').update(bytes).digest());
  }
  return sha512BytesPure(bytes);
}

export async function sha512BytesAsync(data: ByteInput): Promise<Uint8Array> {
  const buf = toUint8Array(data);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    const hash = await globalThis.crypto.subtle.digest('SHA-512', asBufferSource(buf));
    return new Uint8Array(hash);
  }
  return sha512Bytes(buf);
}

// ======================== Keccak-256 / SHA3-256 ========================
// Keccak-f[1600] sponge：Keccak-256 用 0x01 后缀（以太坊），NIST SHA3-256 用 0x06。

const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
];
const KECCAK_ROTC = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44];
const KECCAK_PILN = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1];
const MASK64 = 0xffffffffffffffffn;

function rotl64(x: bigint, n: number): bigint {
  const k = BigInt(n);
  return ((x << k) | (x >> (64n - k))) & MASK64;
}

function keccakSponge256(input: ByteInput, domainSuffix: number): Uint8Array {
  const data = toUint8Array(input);
  const rate = 136; // 1088 bits
  const blockCount = Math.floor(data.length / rate) + 1;
  const padded = new Uint8Array(blockCount * rate);
  padded.set(data);
  padded[data.length] ^= domainSuffix;
  padded[padded.length - 1] ^= 0x80;

  const st = new Array<bigint>(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < 17; i++) {
      let lane = 0n;
      for (let b = 0; b < 8; b++) {
        lane |= BigInt(padded[off + i * 8 + b]) << BigInt(b * 8);
      }
      st[i] ^= lane;
    }
    for (let r = 0; r < 24; r++) {
      const bc = new Array<bigint>(5);
      for (let i = 0; i < 5; i++) {
        bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
      }
      for (let i = 0; i < 5; i++) {
        const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
        for (let j = 0; j < 25; j += 5) st[j + i] ^= t;
      }
      let t = st[1];
      for (let i = 0; i < 24; i++) {
        const j = KECCAK_PILN[i];
        const tmp = st[j];
        st[j] = rotl64(t, KECCAK_ROTC[i]);
        t = tmp;
      }
      for (let j = 0; j < 25; j += 5) {
        const s0 = st[j], s1 = st[j + 1], s2 = st[j + 2], s3 = st[j + 3], s4 = st[j + 4];
        st[j] = s0 ^ ((~s1 & MASK64) & s2);
        st[j + 1] = s1 ^ ((~s2 & MASK64) & s3);
        st[j + 2] = s2 ^ ((~s3 & MASK64) & s4);
        st[j + 3] = s3 ^ ((~s4 & MASK64) & s0);
        st[j + 4] = s4 ^ ((~s0 & MASK64) & s1);
      }
      st[0] ^= KECCAK_RC[r];
    }
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    const lane = st[i];
    for (let b = 0; b < 8; b++) {
      out[i * 8 + b] = Number((lane >> BigInt(b * 8)) & 0xffn);
    }
  }
  return out;
}

export function keccak256Bytes(input: ByteInput): Uint8Array {
  return keccakSponge256(input, 0x01);
}

export function sha3_256Bytes(input: ByteInput): Uint8Array {
  if (nodeCrypto && nodeCrypto.createHash) {
    try {
      return new Uint8Array(nodeCrypto.createHash('sha3-256').update(toUint8Array(input)).digest());
    } catch (_) {}
  }
  return keccakSponge256(input, 0x06);
}

// ======================== HMAC-SHA512 ========================

export function cryptoHmacSha512Sync(key: ByteInput, data: ByteInput): Uint8Array {
  const keyBuf = toUint8Array(key);
  const dataBuf = toUint8Array(data);
  if (nodeCrypto && nodeCrypto.createHmac) {
    return new Uint8Array(nodeCrypto.createHmac('sha512', keyBuf).update(dataBuf).digest());
  }
  const blockSize = 128;
  const k = keyBuf.length > blockSize ? sha512BytesPure(keyBuf) : keyBuf;
  const ipad = new Uint8Array(blockSize + dataBuf.length);
  const opad = new Uint8Array(blockSize + 64);
  for (let i = 0; i < blockSize; i++) {
    const kb = i < k.length ? k[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  ipad.set(dataBuf, blockSize);
  const inner = sha512BytesPure(ipad);
  opad.set(inner, blockSize);
  return sha512BytesPure(opad);
}

export async function cryptoHmacSha512Async(key: ByteInput, data: ByteInput): Promise<Uint8Array> {
  const keyBuf = toUint8Array(key);
  const dataBuf = toUint8Array(data);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    try {
      const cryptoKey = await globalThis.crypto.subtle.importKey(
        'raw',
        asBufferSource(keyBuf),
        { name: 'HMAC', hash: 'SHA-512' },
        false,
        ['sign']
      );
      const sig = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, asBufferSource(dataBuf));
      return new Uint8Array(sig);
    } catch (_) {}
  }
  return cryptoHmacSha512Sync(keyBuf, dataBuf);
}

/** BIP-340/BIP-341 的 tagged hash：sha256(tag) || sha256(tag) || msg。 */
export function taggedHash(tag: ByteInput, msgBytes: ArrayLike<number>): Uint8Array {
  const tagHash = sha256Bytes(tag);
  const combined = new Uint8Array(64 + msgBytes.length);
  combined.set(tagHash, 0);
  combined.set(tagHash, 32);
  combined.set(msgBytes, 64);
  return sha256Bytes(combined);
}
