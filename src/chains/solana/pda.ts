// Chains 层 · Solana Program Derived Address（PDA）派生与 Ed25519 曲线判定（纯函数 + 注入 SHA-256）。
// 依赖规则：不依赖 UI / Domain；不触网。

import { base58Encode, concatBytes, sha256BytesAsync } from '../utils/bytes.mjs';

export const SOLANA_PDA_MARKER = 'ProgramDerivedAddress';
const ED25519_P = (1n << 255n) - 19n;
const ED25519_D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;

/** 注入的 SHA-256 端口（Infra crypto 或测试桩）。 */
export type SolanaSha256 = (bytes: Uint8Array) => Promise<Uint8Array> | Uint8Array;

/** PDA 派生入参。 */
export interface SolanaPdaArgs {
  seeds?: unknown[];
  programId?: unknown;
  sha256?: SolanaSha256;
}

/** 派生结果（32 字节 + base58 地址 + bump）。 */
export interface SolanaPdaResult {
  bytes: Uint8Array;
  address: string;
  bump: number;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

/** 32 字节压缩点是否落在 Ed25519 曲线上（PDA 必须落在曲线外）。 */
export function isOnEd25519Curve(bytes: unknown): boolean {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array((bytes as ArrayLike<number>) || []);
  if (arr.length !== 32) return false;
  const le = new Uint8Array(arr);
  le[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(le[i]);
  if (y >= ED25519_P) return false;
  const u = (((y * y) % ED25519_P) - 1n + ED25519_P) % ED25519_P;
  const v = (((ED25519_D * ((y * y) % ED25519_P)) % ED25519_P) + 1n) % ED25519_P;
  if (v === 0n) return false;
  const v3 = (v * v * v) % ED25519_P;
  const v7 = (v3 * v3 * v) % ED25519_P;
  const x = (((u * v3) % ED25519_P) * modPow((u * v7) % ED25519_P, (ED25519_P - 5n) >> 3n, ED25519_P)) % ED25519_P;
  const check = (((v * x) % ED25519_P) * x) % ED25519_P;
  return check === u || check === (ED25519_P - u) % ED25519_P;
}

function seedBytes(seed: unknown): Uint8Array {
  if (seed instanceof Uint8Array) return seed;
  return new TextEncoder().encode(String(seed));
}

/**
 * 按 Solana 规则从 bump=255 递减派生 PDA：[seed..., bump, programId, "ProgramDerivedAddress"]。
 * @returns `{ bytes, address, bump }`
 */
export async function findProgramDerivedAddress({
  seeds = [],
  programId,
  sha256
}: SolanaPdaArgs = {}): Promise<SolanaPdaResult> {
  const programBytes = programId instanceof Uint8Array ? programId : null;
  if (!programBytes) {
    const err = new Error('Solana PDA requires program id bytes') as Error & { code?: string };
    err.code = 'SOLANA_PDA_PROGRAM_REQUIRED';
    throw err;
  }
  const digest: SolanaSha256 = typeof sha256 === 'function' ? sha256 : sha256BytesAsync;
  const marker = new TextEncoder().encode(SOLANA_PDA_MARKER);
  const parts = seeds.map(seedBytes);
  for (let bump = 255; bump >= 0; bump -= 1) {
    const bytes = await digest(concatBytes([...parts, new Uint8Array([bump]), programBytes, marker]));
    if (!isOnEd25519Curve(bytes)) return { bytes, address: base58Encode(bytes), bump };
  }
  const err = new Error('Unable to find Solana PDA') as Error & { code?: string };
  err.code = 'SOLANA_PDA_NOT_FOUND';
  throw err;
}

/**
 * 便捷版：seeds 已解码为字节（旧层 040 的调用约定）。
 * @returns `{ bytes, address, bump }`
 */
export function findSolanaPdaFromBytes({
  seeds = [],
  programIdBytes,
  sha256
}: { seeds?: unknown[]; programIdBytes?: unknown; sha256?: SolanaSha256 } = {}): Promise<SolanaPdaResult> {
  return findProgramDerivedAddress({ seeds, programId: programIdBytes, sha256 });
}
