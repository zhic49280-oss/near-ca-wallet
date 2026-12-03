// Chains 层 · Solana 质押：Jupiter DAO 锁仓（escrow/lock）指令编排、原生质押账户撤资数量解析。
// 归属：Anchor 指令 discriminator、账户顺序、PDA 种子、lamports 读取属链语义。
// 不负责：预算/余额前置校验、签名广播（transfer.ts）、双语文案、池子展示字段。
// 依赖规则：只依赖 Chains 自身（pda/transfer/accounts/utils），不做任何网络写入。

import { base58Decode, encodeU64LE, sha256BytesAsync } from '../utils/bytes.mjs';
import { findProgramDerivedAddress } from './pda.ts';
import {
  SOLANA_ATA_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID
} from './transfer.ts';
import { SOLANA_STAKE_PROGRAM_ID } from './accounts.ts';
import type { SolanaInstruction } from './transfer.ts';

export type { SolanaInstruction };

/** 注入的只读 RPC 端口。 */
export type SolanaStakeRunRpc = (method: string, params: unknown[], timeoutMs?: number) => Promise<unknown>;

export class SolanaStakeError extends Error {
  code: string;
  details: Record<string, unknown>;
  [field: string]: unknown;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'SolanaStakeError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

/** Jupiter DAO 治理锁仓主网地址（池子配置缺省时的唯一来源）。 */
export const SOLANA_JUPITER_DAO = Object.freeze({
  voterProgramId: 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj',
  lockerAddress: 'CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN',
  jupMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
});

/** Anchor 指令 discriminator（sha256('global:<name>')[:8]，公开已知常量）。 */
export const SOLANA_JUPITER_DAO_DISCRIMINATORS = Object.freeze({
  newEscrow: 'd8b68f0bdc2656b9',
  toggleMaxLock: 'a39da184b36b7f8f01',
  increaseLockedAmount: '05a87635482ecb92'
});

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function concatBytes(...parts: Array<Uint8Array | ArrayLike<number>>): Uint8Array {
  const arrays = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const total = arrays.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of arrays) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function requireOwner(owner: unknown): string {
  const value = String(owner || '').trim();
  if (!value) throw new SolanaStakeError('SOLANA_OWNER_REQUIRED', 'Solana owner address is required');
  return value;
}

function normalizeRawAmount(amountRaw: unknown): string {
  const text = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
  if (!/^\d+$/.test(text) || BigInt(text) <= 0n) {
    throw new SolanaStakeError('SOLANA_STAKE_AMOUNT_INVALID', 'Stake amount must be a positive integer string');
  }
  return text;
}

/** `buildJupiterDaoLockInstructions` 入参。 */
export interface SolanaJupiterLockArgs {
  owner?: unknown;
  voterProgramId?: string;
  lockerAddress?: string;
  jupMint?: string;
  amountRaw?: unknown;
  runRpc?: SolanaStakeRunRpc | null;
  escrowTimeoutMs?: number;
}

/**
 * Jupiter DAO 锁仓指令（Anchor：new_escrow → toggle_max_lock → ATA CreateIdempotent → increase_locked_amount）。
 * escrow 已存在时跳过前两条（与链上 Anchor 语义一致）；返回的指令对象可直接交给 transfer.ts 编译发送。
 * `runRpc` 只用于 getAccountInfo 判断 escrow 是否存在：读不到按“不存在”处理（Anchor 侧会重建），绝不伪造金额。
 */
export async function buildJupiterDaoLockInstructions({
  owner,
  voterProgramId = SOLANA_JUPITER_DAO.voterProgramId,
  lockerAddress = SOLANA_JUPITER_DAO.lockerAddress,
  jupMint = SOLANA_JUPITER_DAO.jupMint,
  amountRaw,
  runRpc = null,
  escrowTimeoutMs = 5000
}: SolanaJupiterLockArgs = {}) {
  const ownerKey = requireOwner(owner);
  const rawAmount = normalizeRawAmount(amountRaw);
  const voter = String(voterProgramId || '').trim();
  const locker = String(lockerAddress || '').trim();
  const mint = String(jupMint || '').trim();
  if (!voter || !locker || !mint) {
    throw new SolanaStakeError('SOLANA_JUPITER_DAO_CONFIG_INVALID', 'Jupiter DAO program/locker/mint are required');
  }
  const tokProg = SOLANA_TOKEN_PROGRAM_ID;
  const ataProg = SOLANA_ATA_PROGRAM_ID;
  const sysProg = SOLANA_SYSTEM_PROGRAM_ID;

  const escrow = await findProgramDerivedAddress({
    seeds: [[new TextEncoder().encode('Escrow'), base58Decode(locker), base58Decode(ownerKey)]],
    programId: base58Decode(voter),
    sha256: sha256BytesAsync
  });
  const escrowTokens = await findProgramDerivedAddress({
    seeds: [[escrow.bytes, base58Decode(tokProg), base58Decode(mint)]],
    programId: base58Decode(ataProg),
    sha256: sha256BytesAsync
  });
  const sourceTokens = await findProgramDerivedAddress({
    seeds: [[base58Decode(ownerKey), base58Decode(tokProg), base58Decode(mint)]],
    programId: base58Decode(ataProg),
    sha256: sha256BytesAsync
  });

  const escrowExists = await jupiterDaoEscrowExists({ runRpc, escrowAddress: escrow.address, timeoutMs: escrowTimeoutMs });

  const instructions: SolanaInstruction[] = [];
  if (!escrowExists) {
    instructions.push({
      programId: voter,
      keys: [
        { pubkey: locker, isSigner: false, isWritable: true },
        { pubkey: escrow.address, isSigner: false, isWritable: true },
        { pubkey: ownerKey, isSigner: true, isWritable: true },
        { pubkey: ownerKey, isSigner: true, isWritable: true },
        { pubkey: sysProg, isSigner: false, isWritable: false }
      ],
      data: hexToBytes(SOLANA_JUPITER_DAO_DISCRIMINATORS.newEscrow)
    });
    instructions.push({
      programId: voter,
      keys: [
        { pubkey: locker, isSigner: false, isWritable: true },
        { pubkey: escrow.address, isSigner: false, isWritable: true },
        { pubkey: ownerKey, isSigner: true, isWritable: false }
      ],
      data: hexToBytes(SOLANA_JUPITER_DAO_DISCRIMINATORS.toggleMaxLock)
    });
  }
  instructions.push({
    programId: ataProg,
    keys: [
      { pubkey: ownerKey, isSigner: true, isWritable: true },
      { pubkey: escrowTokens.address, isSigner: false, isWritable: true },
      { pubkey: escrow.address, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: sysProg, isSigner: false, isWritable: false },
      { pubkey: tokProg, isSigner: false, isWritable: false }
    ],
    data: new Uint8Array([1]) // AssociatedTokenAccount::CreateIdempotent
  });
  instructions.push({
    programId: voter,
    keys: [
      { pubkey: locker, isSigner: false, isWritable: true },
      { pubkey: escrow.address, isSigner: false, isWritable: true },
      { pubkey: escrowTokens.address, isSigner: false, isWritable: true },
      { pubkey: ownerKey, isSigner: true, isWritable: false },
      { pubkey: sourceTokens.address, isSigner: false, isWritable: true },
      { pubkey: tokProg, isSigner: false, isWritable: false }
    ],
    data: concatBytes(hexToBytes(SOLANA_JUPITER_DAO_DISCRIMINATORS.increaseLockedAmount), encodeU64LE(rawAmount))
  });

  return {
    owner: ownerKey,
    voterProgramId: voter,
    lockerAddress: locker,
    jupMint: mint,
    amountRaw: rawAmount,
    escrowAddress: escrow.address,
    escrowTokensAddress: escrowTokens.address,
    sourceTokensAddress: sourceTokens.address,
    escrowExists,
    instructions
  };
}

/** escrow 是否已存在：由调用方注入 runRpc，纯读，缺省视为不存在（Anchor 会重建，绝不伪造结果）。 */
export async function jupiterDaoEscrowExists({
  runRpc,
  escrowAddress,
  timeoutMs = 5000
}: { runRpc?: SolanaStakeRunRpc | null; escrowAddress?: unknown; timeoutMs?: number } = {}): Promise<boolean> {
  if (typeof runRpc !== 'function' || !escrowAddress) return false;
  const info = await runRpc('getAccountInfo', [escrowAddress, { encoding: 'base64' }], timeoutMs).catch(() => null);
  return Boolean(info && (info as { value?: unknown }).value);
}

/**
 * 原生质押账户可提取 lamports：显式传入优先；否则读账户余额。
 * 读不到或为 0 时抛 `SOLANA_STAKE_EMPTY`（用户可见文案由调用方映射）。
 */
export async function resolveStakeWithdrawLamports({
  runRpc,
  stakeAccount,
  lamports = null,
  timeoutMs = 5000
}: {
  runRpc?: SolanaStakeRunRpc | null;
  stakeAccount?: unknown;
  lamports?: string | number | bigint | null;
  timeoutMs?: number;
} = {}): Promise<bigint> {
  const account = String(stakeAccount || '').trim();
  if (!account) throw new SolanaStakeError('SOLANA_STAKE_ACCOUNT_REQUIRED', 'Missing Solana stake account address');
  let amount = 0n;
  if (lamports !== null && lamports !== undefined && lamports !== '') {
    amount = BigInt(lamports);
  } else {
    if (typeof runRpc !== 'function') throw new SolanaStakeError('SOLANA_RPC_REQUIRED', 'runRpc is required');
    const info = await runRpc('getAccountInfo', [account, { encoding: 'base64' }], timeoutMs).catch(() => null);
    const value = info ? (info as { value?: { lamports?: string | number } | null }).value : null;
    amount = BigInt((value && value.lamports) || 0);
  }
  if (amount <= 0n) {
    throw new SolanaStakeError('SOLANA_STAKE_EMPTY', 'Stake account has 0 withdrawable lamports', { stakeAccount: account });
  }
  return amount;
}

/** 原生质押程序 id（供上层判定 getProgramAccounts 归属，唯一来源在 accounts.ts）。 */
export const SOLANA_STAKE_PROGRAM = SOLANA_STAKE_PROGRAM_ID;
