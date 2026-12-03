// Chains 层 · Solana 账户/交易数据整形（纯函数）：SPL/Token-2022 代币账户、ATA 检测、租金回收候选、
// Jupiter DAO escrow、原生质押账户、质押指令、交易签名位解析。
// 依赖规则：不依赖 UI / Domain；不触网、不读全局；金额展示格式化由调用方注入（toUiAmount）。
// 不产生假数据：解析不到字段返回 null / 跳过，绝不用默认值伪装成真实持仓。

import {
  base58Encode,
  concatBytes,
  decodeCompactU16,
  decodeU64LE,
  encodeU64LE
} from '../utils/bytes.mjs';
import {
  SOLANA_SOLSCAN_TX,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  SOLANA_WSOL_MINT
} from './transfer.ts';
import type { SolanaInstruction } from './transfer.ts';

export { SOLANA_SOLSCAN_TX, SOLANA_TOKEN_2022_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID, SOLANA_WSOL_MINT };

export const SOLANA_STAKE_PROGRAM_ID = 'Stake11111111111111111111111111111111111111';
export const SOLANA_SYSVAR_CLOCK = 'SysvarC1ock11111111111111111111111111111111';
export const SOLANA_SYSVAR_STAKE_HISTORY = 'SysvarStakeHistory1111111111111111111111111';
export const SOLANA_RENT_DUST_USD = 0.01;

/** SPL/Token-2022 代币账户（parseOwnedTokenAccounts 的整形结果）。 */
export interface SolanaOwnedTokenAccount {
  ataAddress: string | null;
  programId: string | null;
  mint: string;
  decimals: number;
  rawAmount: string;
  lamports: number;
  state: unknown;
  extensions: unknown[];
  [field: string]: unknown;
}

/** 合并后的持仓（同一 mint 多 ATA 求和）。 */
export interface SolanaTokenHolding {
  raw: string;
  decimals: number;
  hasAta: boolean;
}

/** aggregateTokenHoldings 结果。 */
export interface SolanaTokenHoldings {
  tokens: Record<string, SolanaTokenHolding>;
  ataMints: Record<string, true>;
}

/** 租金回收候选（classifyReclaimableAccount 结果）。 */
export interface SolanaReclaimableAccount {
  ataAddress?: string | null;
  programId?: string | null;
  mint: string;
  lamports: number;
  rentSol: number;
  decimals: number;
  rawAmount: string;
  uiAmount: number;
  isEmpty: boolean;
  usdValue: number | null;
  isDust: boolean;
  [field: string]: unknown;
}

/** 原生质押持仓（parseNativeStakeAccounts 结果）。 */
export interface SolanaNativeStakePosition {
  type: 'sol_validator';
  chain: 'sol';
  symbol: 'SOL';
  title: string;
  subtitle: string;
  amount: number;
  lamports: string;
  isDeactivating: boolean;
  isReadyToWithdraw: boolean;
  isCoolingDown: boolean;
  deactivationEpoch: number | null;
  [field: string]: unknown;
}

/** Jupiter escrow 解析结果。 */
export interface SolanaJupiterEscrow {
  amountRaw: bigint;
  escrowEndsAtSec: number;
  isMaxLock: boolean;
}

/** 待签交易的签名位信息。 */
export interface SolanaTxSignerKeys {
  numSigs: number;
  lenBytes: number;
  msgBytes: Uint8Array;
  numReqSigs: number;
  staticAccountKeys: string[];
  versioned: boolean;
}

function toBytes(value: unknown): Uint8Array {
  return value instanceof Uint8Array ? value : new Uint8Array((value as ArrayLike<number>) || []);
}

/** 把 getTokenAccountsByOwner(jsonParsed) 的 value[] 解析成扁平代币账户列表。 */
export function parseOwnedTokenAccounts(result: unknown): SolanaOwnedTokenAccount[] {
  const res = result as { value?: unknown } | null;
  const list: unknown[] = res && Array.isArray(res.value) ? (res.value as unknown[]) : [];
  const out: SolanaOwnedTokenAccount[] = [];
  for (const rawItem of list) {
    const item = rawItem as {
      pubkey?: string;
      account?: {
        owner?: string;
        lamports?: number;
        data?: { parsed?: { info?: Record<string, unknown> } };
      };
    } | null;
    const info = item && item.account && item.account.data && item.account.data.parsed && item.account.data.parsed.info;
    if (!info || !info.mint || !info.tokenAmount) continue;
    const tokenAmount = info.tokenAmount as { decimals?: unknown; amount?: unknown };
    out.push({
      ataAddress: item.pubkey || null,
      programId: (item.account && item.account.owner) || null,
      mint: String(info.mint),
      decimals: Number(tokenAmount.decimals) || 0,
      rawAmount: String(tokenAmount.amount || '0'),
      lamports: Number((item.account && item.account.lamports) || 0),
      state: info.state || null,
      extensions: Array.isArray(info.extensions) ? (info.extensions as unknown[]) : []
    });
  }
  return out;
}

/**
 * 合并 SPL + Token-2022 账户（同一 mint 多个 ATA 求和）。
 * 只返回原始数量与精度；展示格式化由调用方完成。
 */
export function aggregateTokenHoldings(accountLists: unknown): SolanaTokenHoldings {
  const tokens: Record<string, SolanaTokenHolding> = {};
  const ataMints: Record<string, true> = {};
  const lists = Array.isArray(accountLists) ? accountLists : [accountLists];
  for (const list of lists) {
    for (const account of Array.isArray(list) ? (list as SolanaOwnedTokenAccount[]) : []) {
      if (!account || !account.mint) continue;
      const mint = account.mint;
      ataMints[mint] = true;
      let raw: bigint;
      try {
        raw = BigInt(account.rawAmount || '0');
      } catch (_) {
        raw = 0n;
      }
      const prev = tokens[mint];
      if (!prev) {
        tokens[mint] = { raw: raw.toString(), decimals: account.decimals || 0, hasAta: true };
      } else {
        const sum = BigInt(prev.raw) + raw;
        tokens[mint] = { raw: sum.toString(), decimals: account.decimals || prev.decimals, hasAta: true };
      }
    }
  }
  return { tokens, ataMints };
}

/** getTokenAccountsByOwner 返回的第一个账户地址（手续费 ATA 解析用）；没有返回 null。 */
export function firstTokenAccountPubkey(result: unknown): string | null {
  const res = result as { value?: unknown } | null;
  const list: unknown[] = res && Array.isArray(res.value) ? (res.value as unknown[]) : [];
  const first = list[0] as { pubkey?: string } | null | undefined;
  return first && first.pubkey ? first.pubkey : null;
}

function hasWithheldTransferFee(extensions: unknown): boolean {
  return (Array.isArray(extensions) ? (extensions as unknown[]) : []).some(
    (rawExt) => {
      const ext = rawExt as { extension?: unknown; state?: { withheldAmount?: unknown } } | null;
      return Boolean(ext && ext.extension === 'transferFeeAmount' && Number((ext.state && ext.state.withheldAmount) || 0) > 0);
    }
  );
}

/** `classifyReclaimableAccount` 入参。 */
export interface SolanaClassifyReclaimArgs {
  account?: SolanaOwnedTokenAccount | null;
  fallbackProgramId?: string | null;
  priceResolver?: ((mint: string) => number | null | undefined) | null;
  toUiAmount?: (raw: string, decimals: number) => number;
}

/**
 * 单个代币账户 → 租金回收候选（空账户 / 粉尘）。
 * toUiAmount(raw, decimals) 由调用方注入（Domain 金额换算），这里不做展示格式化。
 * 返回 null 表示不可回收（冻结 / 有未提取转账费 / 结构不完整）。
 */
export function classifyReclaimableAccount({
  account,
  fallbackProgramId = null,
  priceResolver = null,
  toUiAmount
}: SolanaClassifyReclaimArgs = {}): SolanaReclaimableAccount | null {
  if (!account || !account.mint) return null;
  if (account.state === 'frozen') return null;
  if (hasWithheldTransferFee(account.extensions)) return null;
  const rawAmount = String(account.rawAmount || '0');
  const lamports = Number(account.lamports || 0);
  const rentSol = lamports / 1e9;
  const decimals = Number(account.decimals || 0);
  const uiAmount = typeof toUiAmount === 'function' ? Number(toUiAmount(rawAmount, decimals)) : 0;
  let isEmpty = false;
  try {
    isEmpty = BigInt(rawAmount) === 0n;
  } catch (_) {
    return null;
  }
  const priceUsd = !isEmpty && typeof priceResolver === 'function' ? priceResolver(account.mint) : null;
  const usdValue =
    priceUsd !== null && priceUsd !== undefined && Number.isFinite(Number(priceUsd)) ? uiAmount * Number(priceUsd) : null;
  return {
    ataAddress: account.ataAddress,
    programId: account.programId || fallbackProgramId,
    mint: account.mint,
    lamports,
    rentSol,
    decimals,
    rawAmount,
    uiAmount,
    isEmpty,
    usdValue,
    isDust: !isEmpty && usdValue !== null && usdValue < SOLANA_RENT_DUST_USD
  };
}

/** 回收优先级：空账户优先，其次粉尘，再按租金从大到小。 */
export function compareReclaimPriority(a: SolanaReclaimableAccount | null, b: SolanaReclaimableAccount | null): number {
  const rank = (x: SolanaReclaimableAccount | null) => (x && x.isEmpty ? 0 : x && x.isDust ? 1 : 2);
  return rank(a) - rank(b) || Number((b && b.lamports) || 0) - Number((a && a.lamports) || 0);
}

/** 候选汇总：空账户数、粉尘数、可回收 SOL 总量（只统计空/粉尘账户）。 */
export function summarizeReclaimableAccounts(accounts: unknown): {
  accounts: SolanaReclaimableAccount[];
  emptyCount: number;
  dustCount: number;
  totalReclaimableSol: number;
} {
  const list = (Array.isArray(accounts) ? (accounts as SolanaReclaimableAccount[]) : []).filter(Boolean);
  const sorted = list.slice().sort(compareReclaimPriority);
  const emptyCount = list.filter((a) => a.isEmpty).length;
  const dustCount = list.filter((a) => a.isDust).length;
  const totalReclaimableSol = list
    .filter((a) => a.isEmpty || a.isDust)
    .reduce((sum, a) => sum + Number(a.rentSol || 0), 0);
  return { accounts: sorted, emptyCount, dustCount, totalReclaimableSol };
}

/**
 * SPL Burn(opcode 8) + CloseAccount(opcode 9) 指令。非 WSOL 且余额 > 0 时先烧掉代币再关账户。
 * 有未提取转账费（Token-2022）的账户不可关闭，必须先剔除（见 classifyReclaimableAccount）。
 */
export function buildCloseOrBurnInstructions({
  ownerAddress,
  accounts = []
}: { ownerAddress?: unknown; accounts?: unknown } = {}): SolanaInstruction[] {
  const ownerStr = String(ownerAddress || '').trim();
  if (!ownerStr) {
    const err = new Error('Missing Solana owner address') as Error & { code?: string };
    err.code = 'SOLANA_OWNER_REQUIRED';
    throw err;
  }
  const instructions: SolanaInstruction[] = [];
  for (const acc of Array.isArray(accounts) ? (accounts as SolanaReclaimableAccount[]) : []) {
    if (!acc || !acc.ataAddress || !acc.mint) continue;
    if (acc.hasWithheldFee) continue;
    const tokenProgram = acc.programId === SOLANA_TOKEN_2022_PROGRAM_ID ? SOLANA_TOKEN_2022_PROGRAM_ID : SOLANA_TOKEN_PROGRAM_ID;
    let rawAmount: bigint;
    try {
      rawAmount = BigInt(String(acc.rawAmount === undefined || acc.rawAmount === null ? '0' : acc.rawAmount));
    } catch (_) {
      rawAmount = 0n;
    }
    if (rawAmount > 0n && acc.mint !== SOLANA_WSOL_MINT) {
      instructions.push({
        programId: tokenProgram,
        keys: [
          { pubkey: acc.ataAddress, isSigner: false, isWritable: true },
          { pubkey: acc.mint, isSigner: false, isWritable: true },
          { pubkey: ownerStr, isSigner: true, isWritable: false }
        ],
        data: concatBytes([new Uint8Array([8]), encodeU64LE(rawAmount)])
      });
    }
    instructions.push({
      programId: tokenProgram,
      keys: [
        { pubkey: acc.ataAddress, isSigner: false, isWritable: true },
        { pubkey: ownerStr, isSigner: false, isWritable: true },
        { pubkey: ownerStr, isSigner: true, isWritable: false }
      ],
      data: new Uint8Array([9])
    });
  }
  return instructions;
}

/**
 * Jupiter DAO Locker escrow 账户（base64 账户数据）→ 质押金额/解锁时间。
 * 布局：offset 105 = amount(u64 LE)，121 = escrowEndsAt(i64 LE)，161 = isMaxLock(bool)
 */
export function parseJupiterEscrowAccount(dataBytes: unknown): SolanaJupiterEscrow | null {
  const buf = toBytes(dataBytes);
  if (buf.length < 129) return null;
  const amountRaw = decodeU64LE(buf, 105);
  const escrowEndsAtSec = Number(BigInt.asIntN(64, decodeU64LE(buf, 121)));
  const isMaxLock = buf.length >= 162 ? buf[161] === 1 : false;
  return { amountRaw, escrowEndsAtSec, isMaxLock };
}

/** Jupiter DAO Locker（CVMdMd…）锁仓总量：账户数据 offset 73 的 u64 LE。 */
export const SOLANA_JUP_LOCKER_LOCKED_OFFSET = 73;

export function parseJupiterLockerLockedAmount(dataBytes: unknown): bigint | null {
  const buf = toBytes(dataBytes);
  if (buf.length < SOLANA_JUP_LOCKER_LOCKED_OFFSET + 8) return null;
  return decodeU64LE(buf, SOLANA_JUP_LOCKER_LOCKED_OFFSET);
}

/** getEpochInfo 响应 → 当前 epoch（无效返回 null）。 */
export function parseEpochNumber(epochInfoRes: unknown): number | null {
  const epoch = epochInfoRes ? Number((epochInfoRes as { epoch?: unknown }).epoch) : Number.NaN;
  return Number.isFinite(epoch) ? epoch : null;
}

/**
 * getProgramAccounts(Stake111…) → 原生质押持仓。
 * 只保留租金余额 > 0.001 SOL 的账户；deactivationEpoch 为 u64::MAX 表示未停用。
 */
export function parseNativeStakeAccounts(
  stakeAccountsRes: unknown,
  currentEpoch: number | null = null
): SolanaNativeStakePosition[] {
  const res = stakeAccountsRes as { result?: unknown } | null;
  const list: unknown[] = Array.isArray(stakeAccountsRes)
    ? (stakeAccountsRes as unknown[])
    : res && Array.isArray(res.result)
      ? (res.result as unknown[])
      : [];
  const out: SolanaNativeStakePosition[] = [];
  for (const rawItem of list) {
    const item = rawItem as {
      pubkey?: string;
      account?: {
        lamports?: number | string;
        data?: { parsed?: { info?: Record<string, unknown> } };
      };
    } | null;
    if (!item || !item.account) continue;
    let lamports: bigint;
    try {
      lamports = BigInt(item.account.lamports || 0);
    } catch (_) {
      continue;
    }
    if (lamports <= 1_000_000n) continue;
    const info = item.account.data && item.account.data.parsed && item.account.data.parsed.info;
    const stake = (info && (info.stake as { delegation?: Record<string, unknown> } | undefined)) || null;
    const delegation: Record<string, unknown> = (stake && stake.delegation) || {};
    const voter = (delegation.voter as string) || 'Solana Validator';
    const deactEpoch = String(delegation.deactivationEpoch || '');
    const isDeactivating = Boolean(deactEpoch && deactEpoch !== '18446744073709551615');
    const isReadyToWithdraw = Boolean(isDeactivating && currentEpoch !== null && currentEpoch > Number(deactEpoch));
    out.push({
      type: 'sol_validator',
      chain: 'sol',
      symbol: 'SOL',
      title: voter,
      subtitle: item.pubkey || '',
      amount: Number(lamports) / 1e9,
      lamports: lamports.toString(),
      isDeactivating,
      isReadyToWithdraw,
      isCoolingDown: Boolean(isDeactivating && !isReadyToWithdraw),
      deactivationEpoch: isDeactivating ? Number(deactEpoch) : null
    });
  }
  return out;
}

/** StakeInstruction::Deactivate（opcode 5）。 */
export function buildStakeDeactivateInstruction({
  stakeAccount,
  authority
}: { stakeAccount?: unknown; authority?: unknown } = {}): SolanaInstruction {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, 5, true);
  return {
    programId: SOLANA_STAKE_PROGRAM_ID,
    keys: [
      { pubkey: String(stakeAccount || ''), isSigner: false, isWritable: true },
      { pubkey: SOLANA_SYSVAR_CLOCK, isSigner: false, isWritable: false },
      { pubkey: String(authority || ''), isSigner: true, isWritable: false }
    ],
    data
  };
}

/** StakeInstruction::Withdraw（opcode 4 + u64 lamports）。 */
export function buildStakeWithdrawInstruction({
  stakeAccount,
  recipient,
  authority,
  lamports
}: { stakeAccount?: unknown; recipient?: unknown; authority?: unknown; lamports?: unknown } = {}): SolanaInstruction {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 4, true);
  view.setBigUint64(4, BigInt((lamports as string | number | bigint) || 0), true);
  return {
    programId: SOLANA_STAKE_PROGRAM_ID,
    keys: [
      { pubkey: String(stakeAccount || ''), isSigner: false, isWritable: true },
      { pubkey: String(recipient || ''), isSigner: false, isWritable: true },
      { pubkey: SOLANA_SYSVAR_CLOCK, isSigner: false, isWritable: false },
      { pubkey: SOLANA_SYSVAR_STAKE_HISTORY, isSigner: false, isWritable: false },
      { pubkey: String(authority || ''), isSigner: true, isWritable: false }
    ],
    data
  };
}

/**
 * 解析待签交易：签名数量、消息区间、必需签名数与静态账户列表。
 * 支持 legacy 与 versioned v0（msgBytes[0] 高位置位）。
 */
export function parseSolanaTxSignerKeys(txBytes: unknown): SolanaTxSignerKeys {
  const bytes = toBytes(txBytes);
  const { value: numSigs, length: lenBytes } = decodeCompactU16(bytes, 0);
  const msgOffset = lenBytes + numSigs * 64;
  if (msgOffset >= bytes.length) {
    const err = new Error('Invalid Solana transaction format') as Error & { code?: string };
    err.code = 'SOLANA_TX_FORMAT_INVALID';
    throw err;
  }
  const msgBytes = bytes.slice(msgOffset);
  const isVersioned = (msgBytes[0] & 0x80) !== 0;
  if (isVersioned && (msgBytes[0] & 0x7f) !== 0) {
    const err = new Error('Unsupported Solana transaction version') as Error & { code?: string };
    err.code = 'SOLANA_TX_VERSION_UNSUPPORTED';
    throw err;
  }
  let pos = isVersioned ? 1 : 0;
  if (pos + 3 >= msgBytes.length) {
    const err = new Error('Invalid Solana message header') as Error & { code?: string };
    err.code = 'SOLANA_TX_HEADER_INVALID';
    throw err;
  }
  const numReqSigs = msgBytes[pos];
  pos += 3;
  const { value: numKeys, length: keysLenBytes } = decodeCompactU16(msgBytes, pos);
  pos += keysLenBytes;
  if (numSigs < numReqSigs || numKeys < numReqSigs || pos + numKeys * 32 > msgBytes.length) {
    const err = new Error('Invalid Solana staticAccountKeys') as Error & { code?: string };
    err.code = 'SOLANA_TX_ACCOUNTS_INVALID';
    throw err;
  }
  const staticAccountKeys: string[] = [];
  for (let i = 0; i < numKeys; i += 1) {
    staticAccountKeys.push(base58Encode(msgBytes.slice(pos + i * 32, pos + (i + 1) * 32)));
  }
  return { numSigs, lenBytes, msgBytes, numReqSigs, staticAccountKeys, versioned: isVersioned };
}
