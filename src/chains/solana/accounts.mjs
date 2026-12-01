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
} from './transfer.mjs';

export { SOLANA_SOLSCAN_TX, SOLANA_TOKEN_2022_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID, SOLANA_WSOL_MINT };

export const SOLANA_STAKE_PROGRAM_ID = 'Stake11111111111111111111111111111111111111';
export const SOLANA_SYSVAR_CLOCK = 'SysvarC1ock11111111111111111111111111111111';
export const SOLANA_SYSVAR_STAKE_HISTORY = 'SysvarStakeHistory1111111111111111111111111';
export const SOLANA_RENT_DUST_USD = 0.01;

function toBytes(value) {
  return value instanceof Uint8Array ? value : new Uint8Array(value || []);
}

/** 把 getTokenAccountsByOwner(jsonParsed) 的 value[] 解析成扁平代币账户列表。 */
export function parseOwnedTokenAccounts(result) {
  const list = result && Array.isArray(result.value) ? result.value : [];
  const out = [];
  for (const item of list) {
    const info = item && item.account && item.account.data && item.account.data.parsed && item.account.data.parsed.info;
    if (!info || !info.mint || !info.tokenAmount) continue;
    out.push({
      ataAddress: item.pubkey || null,
      programId: (item.account && item.account.owner) || null,
      mint: String(info.mint),
      decimals: Number(info.tokenAmount.decimals) || 0,
      rawAmount: String(info.tokenAmount.amount || '0'),
      lamports: Number((item.account && item.account.lamports) || 0),
      state: info.state || null,
      extensions: Array.isArray(info.extensions) ? info.extensions : []
    });
  }
  return out;
}

/**
 * 合并 SPL + Token-2022 账户（同一 mint 多个 ATA 求和）。
 * 只返回原始数量与精度；展示格式化由调用方完成。
 * @returns {{ tokens: Record<string, { raw: string, decimals: number, hasAta: boolean }>, ataMints: Record<string, true> }}
 */
export function aggregateTokenHoldings(accountLists) {
  const tokens = {};
  const ataMints = {};
  const lists = Array.isArray(accountLists) ? accountLists : [accountLists];
  for (const list of lists) {
    for (const account of Array.isArray(list) ? list : []) {
      if (!account || !account.mint) continue;
      const mint = account.mint;
      ataMints[mint] = true;
      let raw;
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
export function firstTokenAccountPubkey(result) {
  const list = result && Array.isArray(result.value) ? result.value : [];
  const first = list[0];
  return first && first.pubkey ? first.pubkey : null;
}

function hasWithheldTransferFee(extensions) {
  return (Array.isArray(extensions) ? extensions : []).some(
    (ext) => ext && ext.extension === 'transferFeeAmount' && Number((ext.state && ext.state.withheldAmount) || 0) > 0
  );
}

/**
 * 单个代币账户 → 租金回收候选（空账户 / 粉尘）。
 * toUiAmount(raw, decimals) 由调用方注入（Domain 金额换算），这里不做展示格式化。
 * @returns {Object | null} null 表示不可回收（冻结 / 有未提取转账费 / 结构不完整）
 */
export function classifyReclaimableAccount({ account, fallbackProgramId = null, priceResolver = null, toUiAmount } = {}) {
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
export function compareReclaimPriority(a, b) {
  const rank = (x) => (x && x.isEmpty ? 0 : x && x.isDust ? 1 : 2);
  return rank(a) - rank(b) || Number((b && b.lamports) || 0) - Number((a && a.lamports) || 0);
}

/** 候选汇总：空账户数、粉尘数、可回收 SOL 总量（只统计空/粉尘账户）。 */
export function summarizeReclaimableAccounts(accounts) {
  const list = (Array.isArray(accounts) ? accounts : []).filter(Boolean);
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
export function buildCloseOrBurnInstructions({ ownerAddress, accounts = [] } = {}) {
  const ownerStr = String(ownerAddress || '').trim();
  if (!ownerStr) {
    const err = new Error('Missing Solana owner address');
    err.code = 'SOLANA_OWNER_REQUIRED';
    throw err;
  }
  const instructions = [];
  for (const acc of Array.isArray(accounts) ? accounts : []) {
    if (!acc || !acc.ataAddress || !acc.mint) continue;
    if (acc.hasWithheldFee) continue;
    const tokenProgram = acc.programId === SOLANA_TOKEN_2022_PROGRAM_ID ? SOLANA_TOKEN_2022_PROGRAM_ID : SOLANA_TOKEN_PROGRAM_ID;
    let rawAmount;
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
 * @returns {{ amountRaw: bigint, escrowEndsAtSec: number, isMaxLock: boolean } | null}
 */
export function parseJupiterEscrowAccount(dataBytes) {
  const buf = toBytes(dataBytes);
  if (buf.length < 129) return null;
  const amountRaw = decodeU64LE(buf, 105);
  const escrowEndsAtSec = Number(BigInt.asIntN(64, decodeU64LE(buf, 121)));
  const isMaxLock = buf.length >= 162 ? buf[161] === 1 : false;
  return { amountRaw, escrowEndsAtSec, isMaxLock };
}

/** Jupiter DAO Locker（CVMdMd…）锁仓总量：账户数据 offset 73 的 u64 LE。 */
export const SOLANA_JUP_LOCKER_LOCKED_OFFSET = 73;

export function parseJupiterLockerLockedAmount(dataBytes) {
  const buf = toBytes(dataBytes);
  if (buf.length < SOLANA_JUP_LOCKER_LOCKED_OFFSET + 8) return null;
  return decodeU64LE(buf, SOLANA_JUP_LOCKER_LOCKED_OFFSET);
}

/** getEpochInfo 响应 → 当前 epoch（无效返回 null）。 */
export function parseEpochNumber(epochInfoRes) {
  const epoch = epochInfoRes && Number(epochInfoRes.epoch);
  return Number.isFinite(epoch) ? epoch : null;
}

/**
 * getProgramAccounts(Stake111…) → 原生质押持仓。
 * 只保留租金余额 > 0.001 SOL 的账户；deactivationEpoch 为 u64::MAX 表示未停用。
 */
export function parseNativeStakeAccounts(stakeAccountsRes, currentEpoch = null) {
  const list = Array.isArray(stakeAccountsRes)
    ? stakeAccountsRes
    : stakeAccountsRes && Array.isArray(stakeAccountsRes.result)
      ? stakeAccountsRes.result
      : [];
  const out = [];
  for (const item of list) {
    if (!item || !item.account) continue;
    let lamports;
    try {
      lamports = BigInt(item.account.lamports || 0);
    } catch (_) {
      continue;
    }
    if (lamports <= 1_000_000n) continue;
    const info = item.account.data && item.account.data.parsed && item.account.data.parsed.info;
    const delegation = (info && info.stake && info.stake.delegation) || {};
    const voter = delegation.voter || 'Solana Validator';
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
export function buildStakeDeactivateInstruction({ stakeAccount, authority } = {}) {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, 5, true);
  return {
    programId: SOLANA_STAKE_PROGRAM_ID,
    keys: [
      { pubkey: stakeAccount, isSigner: false, isWritable: true },
      { pubkey: SOLANA_SYSVAR_CLOCK, isSigner: false, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: false }
    ],
    data
  };
}

/** StakeInstruction::Withdraw（opcode 4 + u64 lamports）。 */
export function buildStakeWithdrawInstruction({ stakeAccount, recipient, authority, lamports } = {}) {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 4, true);
  view.setBigUint64(4, BigInt(lamports || 0), true);
  return {
    programId: SOLANA_STAKE_PROGRAM_ID,
    keys: [
      { pubkey: stakeAccount, isSigner: false, isWritable: true },
      { pubkey: recipient, isSigner: false, isWritable: true },
      { pubkey: SOLANA_SYSVAR_CLOCK, isSigner: false, isWritable: false },
      { pubkey: SOLANA_SYSVAR_STAKE_HISTORY, isSigner: false, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: false }
    ],
    data
  };
}

/**
 * 解析待签交易：签名数量、消息区间、必需签名数与静态账户列表。
 * 支持 legacy 与 versioned v0（msgBytes[0] 高位置位）。
 */
export function parseSolanaTxSignerKeys(txBytes) {
  const bytes = toBytes(txBytes);
  const { value: numSigs, length: lenBytes } = decodeCompactU16(bytes, 0);
  const msgOffset = lenBytes + numSigs * 64;
  if (msgOffset >= bytes.length) {
    const err = new Error('Invalid Solana transaction format');
    err.code = 'SOLANA_TX_FORMAT_INVALID';
    throw err;
  }
  const msgBytes = bytes.slice(msgOffset);
  const isVersioned = (msgBytes[0] & 0x80) !== 0;
  if (isVersioned && (msgBytes[0] & 0x7f) !== 0) {
    const err = new Error('Unsupported Solana transaction version');
    err.code = 'SOLANA_TX_VERSION_UNSUPPORTED';
    throw err;
  }
  let pos = isVersioned ? 1 : 0;
  if (pos + 3 >= msgBytes.length) {
    const err = new Error('Invalid Solana message header');
    err.code = 'SOLANA_TX_HEADER_INVALID';
    throw err;
  }
  const numReqSigs = msgBytes[pos];
  pos += 3;
  const { value: numKeys, length: keysLenBytes } = decodeCompactU16(msgBytes, pos);
  pos += keysLenBytes;
  if (numSigs < numReqSigs || numKeys < numReqSigs || pos + numKeys * 32 > msgBytes.length) {
    const err = new Error('Invalid Solana staticAccountKeys');
    err.code = 'SOLANA_TX_ACCOUNTS_INVALID';
    throw err;
  }
  const staticAccountKeys = [];
  for (let i = 0; i < numKeys; i += 1) {
    staticAccountKeys.push(base58Encode(msgBytes.slice(pos + i * 32, pos + (i + 1) * 32)));
  }
  return { numSigs, lenBytes, msgBytes, numReqSigs, staticAccountKeys, versioned: isVersioned };
}
