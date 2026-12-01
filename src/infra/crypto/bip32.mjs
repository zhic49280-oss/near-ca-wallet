// Infra 层 · BIP-32 分层确定性派生（secp256k1）。
// 依赖规则：只依赖 ./hash.mjs（HMAC-SHA512）/ ./secp256k1.mjs / ./bytes.mjs；不触网。
// 规范对照：BIP-32 官方测试向量（见 test/unit/crypto-vectors.spec.mjs）。

import { cryptoHmacSha512Sync, cryptoHmacSha512Async } from './hash.mjs';
import { SECP256K1_N, secpMod, secpPointMultiply } from './secp256k1.mjs';
import { bytesToHex, hexToBytes } from './bytes.mjs';

export function bip32DeriveMasterKey(seedBytes) {
  const enc = new TextEncoder();
  const IBytes = cryptoHmacSha512Sync(enc.encode('Bitcoin seed'), seedBytes);
  const k = BigInt('0x' + bytesToHex(IBytes.slice(0, 32)));
  if (k === 0n || k >= SECP256K1_N) throw new Error('Invalid BIP-32 master key');
  return { privateKey: IBytes.slice(0, 32), chainCode: IBytes.slice(32) };
}

export async function bip32DeriveMasterKeyAsync(seedBytes) {
  const enc = new TextEncoder();
  const IBytes = await cryptoHmacSha512Async(enc.encode('Bitcoin seed'), seedBytes);
  const k = BigInt('0x' + bytesToHex(IBytes.slice(0, 32)));
  if (k === 0n || k >= SECP256K1_N) throw new Error('Invalid BIP-32 master key');
  return { privateKey: IBytes.slice(0, 32), chainCode: IBytes.slice(32) };
}

function buildBip32ChildInput(parent, index, hardened) {
  const actualIndex = hardened ? (index + 0x80000000) >>> 0 : index >>> 0;
  const idxBuf = new Uint8Array(4);
  new DataView(idxBuf.buffer).setUint32(0, actualIndex, false);
  const dataBytes = new Uint8Array(1 + 32 + 4);
  if (hardened) {
    dataBytes[0] = 0;
    dataBytes.set(parent.privateKey, 1);
  } else {
    const privBig = BigInt('0x' + bytesToHex(parent.privateKey));
    const pt = secpPointMultiply(privBig);
    dataBytes[0] = pt.y % 2n === 0n ? 0x02 : 0x03;
    const xBytes = hexToBytes(pt.x.toString(16).padStart(64, '0'));
    dataBytes.set(xBytes, 1);
  }
  dataBytes.set(idxBuf, 33);
  return dataBytes;
}

function finishBip32Child(parent, IBytes) {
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

export function parseBip32PathSegments(pathStr) {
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

export function bip32DerivePath(master, pathStr) {
  const segments = parseBip32PathSegments(pathStr);
  let curr = master;
  for (const { index, hardened } of segments) {
    const dataBytes = buildBip32ChildInput(curr, index, hardened);
    curr = finishBip32Child(curr, cryptoHmacSha512Sync(curr.chainCode, dataBytes));
  }
  return curr;
}

export async function bip32DerivePathAsync(master, pathStr) {
  const segments = parseBip32PathSegments(pathStr);
  let curr = master;
  for (const { index, hardened } of segments) {
    const dataBytes = buildBip32ChildInput(curr, index, hardened);
    curr = finishBip32Child(curr, await cryptoHmacSha512Async(curr.chainCode, dataBytes));
  }
  return curr;
}
