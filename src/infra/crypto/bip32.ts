// Infra 层 · BIP-32 分层确定性派生（secp256k1）。
// 依赖规则：只依赖 ./hash.ts（HMAC-SHA512）/ ./secp256k1.ts / ./bytes.ts；不触网。
// 规范对照：BIP-32 官方测试向量（见 test/unit/crypto-vectors.spec.mjs）。
//
// 类型口径：节点形状 { privateKey, chainCode }，私钥非硬化派生依赖 secpPointMultiply 的既有前置条件，
// 这里沿用非空断言保持迁移前“真为 null 时同样抛 TypeError”的行为。

import { cryptoHmacSha512Sync, cryptoHmacSha512Async } from './hash.ts';
import { SECP256K1_N, secpMod, secpPointMultiply } from './secp256k1.ts';
import { bytesToHex, hexToBytes } from './bytes.ts';

/** BIP-32 节点（主密钥或派生出的子密钥）。 */
interface Bip32Node {
  privateKey: Uint8Array;
  chainCode: Uint8Array;
}

/** 路径片段：index 为未加硬化位的序号。 */
interface Bip32PathSegment {
  index: number;
  hardened: boolean;
}

export function bip32DeriveMasterKey(seedBytes: Uint8Array): Bip32Node {
  const enc = new TextEncoder();
  const IBytes = cryptoHmacSha512Sync(enc.encode('Bitcoin seed'), seedBytes);
  const k = BigInt('0x' + bytesToHex(IBytes.slice(0, 32)));
  if (k === 0n || k >= SECP256K1_N) throw new Error('Invalid BIP-32 master key');
  return { privateKey: IBytes.slice(0, 32), chainCode: IBytes.slice(32) };
}

export async function bip32DeriveMasterKeyAsync(seedBytes: Uint8Array): Promise<Bip32Node> {
  const enc = new TextEncoder();
  const IBytes = await cryptoHmacSha512Async(enc.encode('Bitcoin seed'), seedBytes);
  const k = BigInt('0x' + bytesToHex(IBytes.slice(0, 32)));
  if (k === 0n || k >= SECP256K1_N) throw new Error('Invalid BIP-32 master key');
  return { privateKey: IBytes.slice(0, 32), chainCode: IBytes.slice(32) };
}

function buildBip32ChildInput(parent: Bip32Node, index: number, hardened: boolean): Uint8Array {
  const actualIndex = hardened ? (index + 0x80000000) >>> 0 : index >>> 0;
  const idxBuf = new Uint8Array(4);
  new DataView(idxBuf.buffer).setUint32(0, actualIndex, false);
  const dataBytes = new Uint8Array(1 + 32 + 4);
  if (hardened) {
    dataBytes[0] = 0;
    dataBytes.set(parent.privateKey, 1);
  } else {
    const privBig = BigInt('0x' + bytesToHex(parent.privateKey));
    const pt = secpPointMultiply(privBig)!;
    dataBytes[0] = pt.y % 2n === 0n ? 0x02 : 0x03;
    const xBytes = hexToBytes(pt.x.toString(16).padStart(64, '0'));
    dataBytes.set(xBytes, 1);
  }
  dataBytes.set(idxBuf, 33);
  return dataBytes;
}

function finishBip32Child(parent: Bip32Node, IBytes: Uint8Array): Bip32Node {
  const IL = IBytes.slice(0, 32);
  const IR = IBytes.slice(32);
  const ilNum = BigInt('0x' + bytesToHex(IL));
  if (ilNum === 0n || ilNum >= SECP256K1_N) {
    throw new Error('Invalid BIP-32 IL scalar derived');
  }
  const ki = secpMod(ilNum + BigInt('0x' + bytesToHex(parent.privateKey)), SECP256K1_N);
  if (ki === 0n) throw new Error('Invalid BIP-32 child key derived');
  return {
    privateKey: hexToBytes(ki.toString(16).padStart(64, '0')),
    chainCode: IR
  };
}

export function parseBip32PathSegments(pathStr: string): Bip32PathSegment[] {
  const parts = String(pathStr || '').trim().split('/');
  if (parts[0] !== 'm' || parts.length < 2) {
    throw new Error(`Invalid BIP-32 derivation path: ${pathStr}`);
  }
  return parts.slice(1).map((part) => {
    const m = part.match(/^(\d+)(['hH]?)$/);
    if (!m) throw new Error(`Invalid BIP-32 path segment: ${part}`);
    const index = Number(m[1]);
    if (!Number.isInteger(index) || index < 0 || index >= 0x80000000) {
      throw new Error(`BIP-32 index out of range: ${part}`);
    }
    return { index, hardened: Boolean(m[2]) };
  });
}

export function bip32DerivePath(master: Bip32Node, pathStr: string): Bip32Node {
  const segments = parseBip32PathSegments(pathStr);
  let curr = master;
  for (const { index, hardened } of segments) {
    const dataBytes = buildBip32ChildInput(curr, index, hardened);
    curr = finishBip32Child(curr, cryptoHmacSha512Sync(curr.chainCode, dataBytes));
  }
  return curr;
}

export async function bip32DerivePathAsync(master: Bip32Node, pathStr: string): Promise<Bip32Node> {
  const segments = parseBip32PathSegments(pathStr);
  let curr = master;
  for (const { index, hardened } of segments) {
    const dataBytes = buildBip32ChildInput(curr, index, hardened);
    curr = finishBip32Child(curr, await cryptoHmacSha512Async(curr.chainCode, dataBytes));
  }
  return curr;
}
