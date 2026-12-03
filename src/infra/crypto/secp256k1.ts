// Infra 层 · secp256k1 曲线运算 + BIP-340 Schnorr 签名 + BIP-341/86 Taproot 地址。
// 依赖规则：只依赖 ./math.ts / ./bytes.ts / ./hash.ts / ./encoding.ts；不触网。
// 私钥只作为入参出现，不缓存、不落盘、不返回给上层（密钥保管在 src/infra/vault/）。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 仿射点用 SecpPoint、Jacobian 点用 SecpJacobian；非法点返回 null 的分支原样保留。
// - 迁移前依赖既有前置条件解引用点坐标的地方仍用非空断言（运行期行为不变：真的为 null 时同样抛 TypeError）。

import { modNormalize, modPow } from './math.ts';
import { concatUint8Arrays, bytesToHex, hexToBytes, getRandomBytes } from './bytes.ts';
import { taggedHash } from './hash.ts';
import { encodeBech32m } from './encoding.ts';

/** secp256k1 仿射点。 */
interface SecpPoint {
  x: bigint;
  y: bigint;
}

/** secp256k1 Jacobian 点（内部运算用）。 */
interface SecpJacobian {
  x: bigint;
  y: bigint;
  z: bigint;
}

export const SECP256K1_P = BigInt('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F');
export const SECP256K1_N = BigInt('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141');
const SECP256K1_GX = BigInt('0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798');
const SECP256K1_GY = BigInt('0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8');

export function secpMod(a: bigint, b: bigint = SECP256K1_P): bigint {
  return modNormalize(a, b);
}

function secpModInverse(a: bigint, m: bigint = SECP256K1_P): bigint {
  const n = secpMod(a, m);
  if (n === 0n) throw new Error('Zero has no modular inverse');
  let [old_r, r] = [n, m];
  let [old_s, s] = [1n, 0n];
  while (r !== 0n) {
    const q = old_r / r;
    [old_r, r] = [r, old_r - q * r];
    [old_s, s] = [s, old_s - q * s];
  }
  return secpMod(old_s, m);
}

function secpJacDouble(P: SecpJacobian | null): SecpJacobian | null {
  if (!P || P.y === 0n || P.z === 0n) return null;
  const X1 = P.x;
  const Y1 = P.y;
  const Z1 = P.z;
  const A = secpMod(X1 * X1);
  const B = secpMod(Y1 * Y1);
  const C = secpMod(B * B);
  const xPlusB = secpMod(X1 + B);
  const D = secpMod(2n * (secpMod(xPlusB * xPlusB) - A - C));
  const E = secpMod(3n * A);
  const F = secpMod(E * E);
  const X3 = secpMod(F - 2n * D);
  const Y3 = secpMod(E * (D - X3) - 8n * C);
  const Z3 = secpMod(2n * Y1 * Z1);
  if (Z3 === 0n) return null;
  return { x: X3, y: Y3, z: Z3 };
}

function secpJacAdd(P: SecpJacobian | null, Q: SecpJacobian | null): SecpJacobian | null {
  if (!P || P.z === 0n) return Q;
  if (!Q || Q.z === 0n) return P;
  const Z1Z1 = secpMod(P.z * P.z);
  const Z2Z2 = secpMod(Q.z * Q.z);
  const U1 = secpMod(P.x * Z2Z2);
  const U2 = secpMod(Q.x * Z1Z1);
  const S1 = secpMod(P.y * Q.z * Z2Z2);
  const S2 = secpMod(Q.y * P.z * Z1Z1);
  const H = secpMod(U2 - U1);
  const r = secpMod(2n * (S2 - S1));
  if (H === 0n) {
    return r === 0n ? secpJacDouble(P) : null;
  }
  const twoH = secpMod(2n * H);
  const I = secpMod(twoH * twoH);
  const J = secpMod(H * I);
  const V = secpMod(U1 * I);
  const X3 = secpMod(r * r - J - 2n * V);
  const Y3 = secpMod(r * (V - X3) - 2n * S1 * J);
  const zSum = secpMod(P.z + Q.z);
  const Z3 = secpMod((secpMod(zSum * zSum) - Z1Z1 - Z2Z2) * H);
  if (Z3 === 0n) return null;
  return { x: X3, y: Y3, z: Z3 };
}

function secpJacToAffine(P: SecpJacobian | null): SecpPoint | null {
  if (!P || P.z === 0n) return null;
  const zInv = secpModInverse(P.z);
  const zInv2 = secpMod(zInv * zInv);
  const zInv3 = secpMod(zInv2 * zInv);
  return {
    x: secpMod(P.x * zInv2),
    y: secpMod(P.y * zInv3)
  };
}

export function secpPointAdd(p1: SecpPoint | null, p2: SecpPoint | null): SecpPoint | null {
  if (!p1) return p2;
  if (!p2) return p1;
  if (p1.x === p2.x && secpMod(p1.y + p2.y) === 0n) return null;
  let m;
  if (p1.x === p2.x && p1.y === p2.y) {
    if (p1.y === 0n) return null;
    m = secpMod(3n * p1.x * p1.x * secpModInverse(2n * p1.y));
  } else {
    m = secpMod((p2.y - p1.y) * secpModInverse(p2.x - p1.x));
  }
  const x3 = secpMod(m * m - p1.x - p2.x);
  const y3 = secpMod(m * (p1.x - x3) - p1.y);
  return { x: x3, y: y3 };
}

export function secpPointMultiply(
  k: bigint,
  p: SecpPoint | null = { x: SECP256K1_GX, y: SECP256K1_GY }
): SecpPoint | null {
  if (!p) return null;
  let scalar = secpMod(k, SECP256K1_N);
  if (scalar === 0n) return null;
  let curr: SecpJacobian | null = { x: p.x, y: p.y, z: 1n };
  let res: SecpJacobian | null = null;
  while (scalar > 0n) {
    if (scalar & 1n) res = secpJacAdd(res, curr);
    scalar >>= 1n;
    if (scalar > 0n) curr = secpJacDouble(curr);
  }
  return secpJacToAffine(res);
}

// ======================== BIP-340 Schnorr ========================

export function tapTweakHash(pubKeyXBytes: Uint8Array): Uint8Array {
  return taggedHash('TapTweak', pubKeyXBytes);
}

export function signSchnorrBip340(
  msg32Bytes: Uint8Array | string,
  privKeyInput: Uint8Array | string,
  auxRand32: Uint8Array | null = null
): Uint8Array {
  const msgBytes = msg32Bytes instanceof Uint8Array ? msg32Bytes : hexToBytes(String(msg32Bytes || ''));
  if (msgBytes.length !== 32) throw new Error('BIP-340 message must be 32 bytes');
  const privHex =
    typeof privKeyInput === 'string'
      ? privKeyInput.replace(/^0x/i, '').padStart(64, '0')
      : bytesToHex(privKeyInput).padStart(64, '0');
  const d0 = BigInt('0x' + privHex);
  if (d0 <= 0n || d0 >= SECP256K1_N) throw new Error('Invalid BIP-340 private key');
  const P = secpPointMultiply(d0)!;
  const d = P.y % 2n === 0n ? d0 : SECP256K1_N - d0;
  const dBytes = hexToBytes(d.toString(16).padStart(64, '0'));
  const pXBytes = hexToBytes(P.x.toString(16).padStart(64, '0'));

  const aux = auxRand32 instanceof Uint8Array && auxRand32.length === 32 ? auxRand32 : getRandomBytes(32);
  const auxHash = taggedHash('BIP0340/aux', aux);
  const t = new Uint8Array(32);
  for (let i = 0; i < 32; i++) t[i] = dBytes[i] ^ auxHash[i];

  const rand = taggedHash('BIP0340/nonce', concatUint8Arrays([t, pXBytes, msgBytes]));
  const k0 = BigInt('0x' + bytesToHex(rand)) % SECP256K1_N;
  if (k0 === 0n) throw new Error('BIP-340 nonce generation failed');
  const R = secpPointMultiply(k0)!;
  const k = R.y % 2n === 0n ? k0 : SECP256K1_N - k0;
  const rXBytes = hexToBytes(R.x.toString(16).padStart(64, '0'));

  const eHash = taggedHash('BIP0340/challenge', concatUint8Arrays([rXBytes, pXBytes, msgBytes]));
  const e = BigInt('0x' + bytesToHex(eHash)) % SECP256K1_N;
  const s = secpMod(k + e * d, SECP256K1_N);
  const sBytes = hexToBytes(s.toString(16).padStart(64, '0'));
  return concatUint8Arrays([rXBytes, sBytes]);
}

export function liftXSecp256k1(x: bigint): SecpPoint | null {
  if (x < 0n || x >= SECP256K1_P) return null;
  const ySq = secpMod(modPow(x, 3n, SECP256K1_P) + 7n, SECP256K1_P);
  const y = modPow(ySq, (SECP256K1_P + 1n) / 4n, SECP256K1_P);
  if (secpMod(y * y, SECP256K1_P) !== ySq) return null;
  return { x, y: y % 2n === 0n ? y : SECP256K1_P - y };
}

export function verifySchnorrBip340(
  sig64Bytes: Uint8Array | string,
  msg32Bytes: Uint8Array | string,
  pubKeyX32Bytes: Uint8Array | string
): boolean {
  const sig = sig64Bytes instanceof Uint8Array ? sig64Bytes : hexToBytes(String(sig64Bytes || ''));
  const msg = msg32Bytes instanceof Uint8Array ? msg32Bytes : hexToBytes(String(msg32Bytes || ''));
  const pkX = pubKeyX32Bytes instanceof Uint8Array ? pubKeyX32Bytes : hexToBytes(String(pubKeyX32Bytes || ''));
  if (sig.length !== 64 || msg.length !== 32 || pkX.length !== 32) return false;
  const P = liftXSecp256k1(BigInt('0x' + bytesToHex(pkX)));
  if (!P) return false;
  const r = BigInt('0x' + bytesToHex(sig.slice(0, 32)));
  const s = BigInt('0x' + bytesToHex(sig.slice(32, 64)));
  if (r >= SECP256K1_P || s >= SECP256K1_N) return false;
  const eHash = taggedHash('BIP0340/challenge', concatUint8Arrays([sig.slice(0, 32), pkX, msg]));
  const e = BigInt('0x' + bytesToHex(eHash)) % SECP256K1_N;
  const sG = secpPointMultiply(s);
  const eP = e === 0n ? null : secpPointMultiply(e, P);
  const negEP = eP ? { x: eP.x, y: secpMod(SECP256K1_P - eP.y, SECP256K1_P) } : null;
  const R = secpPointAdd(sG, negEP);
  if (!R || R.y % 2n !== 0n || R.x !== r) return false;
  return true;
}

// ======================== BIP-341 / BIP-86 Taproot 地址 ========================

export function privateKeyToTaprootAddress(
  privBytes: Uint8Array,
  useTapTweak = true,
  path = "m/86'/808276'/0'/0/0",
  hrp = 'prl'
): {
  address: string;
  privateKeyHex: string;
  tweakedPrivateKeyHex?: string;
  pubkeyHex: string;
  path: string;
} {
  const privHex = bytesToHex(privBytes);
  let priv = BigInt('0x' + privHex);
  if (priv <= 0n || priv >= SECP256K1_N) {
    throw new Error('Invalid Taproot private key scalar');
  }
  let pt = secpPointMultiply(priv);
  if (!pt) throw new Error('Invalid Taproot public key');

  if (useTapTweak) {
    if (pt.y % 2n !== 0n) {
      priv = secpMod(SECP256K1_N - priv, SECP256K1_N);
      pt = { x: pt.x, y: secpMod(SECP256K1_P - pt.y, SECP256K1_P) };
    }
    const pxHex = pt.x.toString(16).padStart(64, '0');
    const pxBytes = hexToBytes(pxHex);
    const tBytes = tapTweakHash(pxBytes);
    const tBig = BigInt('0x' + bytesToHex(tBytes));
    if (tBig >= SECP256K1_N) {
      throw new Error('Invalid BIP-341 TapTweak scalar >= n');
    }
    const tPt = secpPointMultiply(tBig);
    const Q = secpPointAdd(pt, tPt);
    if (!Q) throw new Error('Invalid BIP-341 tweaked point at infinity');
    const qxHex = Q.x.toString(16).padStart(64, '0');
    const qxBytes = Array.from(hexToBytes(qxHex));
    const address = encodeBech32m(hrp, 1, qxBytes);
    const tweakedPriv = secpMod(priv + tBig, SECP256K1_N);
    return {
      address,
      privateKeyHex: `0x${privHex}`,
      tweakedPrivateKeyHex: `0x${tweakedPriv.toString(16).padStart(64, '0')}`,
      pubkeyHex: qxHex,
      path
    };
  }

  const xHex = pt.x.toString(16).padStart(64, '0');
  const xBytes = Array.from(hexToBytes(xHex));
  const address = encodeBech32m(hrp, 1, xBytes);
  return {
    address,
    privateKeyHex: `0x${privHex}`,
    pubkeyHex: xHex,
    path
  };
}
