// Chains · Solana 账户/交易整形真实行为测试：代币账户聚合、ATA、租金回收分类、Jupiter escrow/locker、原生质押、交易签名位。
import { describe, it, expect } from 'vitest';
import {
  SOLANA_JUP_LOCKER_LOCKED_OFFSET,
  SOLANA_RENT_DUST_USD,
  SOLANA_STAKE_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  SOLANA_WSOL_MINT,
  aggregateTokenHoldings,
  buildCloseOrBurnInstructions,
  buildStakeDeactivateInstruction,
  buildStakeWithdrawInstruction,
  classifyReclaimableAccount,
  compareReclaimPriority,
  firstTokenAccountPubkey,
  parseEpochNumber,
  parseJupiterEscrowAccount,
  parseJupiterLockerLockedAmount,
  parseNativeStakeAccounts,
  parseOwnedTokenAccounts,
  parseSolanaTxSignerKeys,
  summarizeReclaimableAccounts
} from '../../src/chains/solana/accounts.mjs';
import { compileSolanaMessage, base58Encode, encodeU64LE } from '../../src/chains/solana/transfer.mjs';
import { decodeCompactU16, decodeU64LE, hexToBytes } from '../../src/chains/utils/bytes.mjs';

const OWNER = 'CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const ATA_A = '5B3v3n5r5V6n6X7x8Y9yAzB1c2d3e4f5g6h7i8j9k1l2';
const ATA_B = '6C4w4o6s6W7o7Y8y9Z0zB1C2d3e4f5g6h7i8j9k1l2m3';

function tokenAccount({ pubkey, mint, amount, decimals, ownerProgram, state, extensions, lamports }) {
  return {
    pubkey,
    account: {
      lamports: lamports ?? 2_039_280,
      owner: ownerProgram || SOLANA_TOKEN_PROGRAM_ID,
      data: {
        parsed: {
          info: {
            mint,
            state,
            extensions,
            tokenAmount: { amount, decimals }
          }
        }
      }
    }
  };
}

describe('parseOwnedTokenAccounts / aggregateTokenHoldings', () => {
  it('解析 jsonParsed 账户并跳过结构不完整的项', () => {
    const res = {
      value: [
        tokenAccount({ pubkey: ATA_A, mint: USDC, amount: '2500000', decimals: 6 }),
        { pubkey: 'broken', account: {} },
        tokenAccount({ pubkey: ATA_B, mint: JUP, amount: '0', decimals: 6 })
      ]
    };
    const parsed = parseOwnedTokenAccounts(res);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ ataAddress: ATA_A, mint: USDC, decimals: 6, rawAmount: '2500000' });
  });

  it('同一 mint 的多个 ATA 求和（SPL + Token-2022 合并）', () => {
    const spl = parseOwnedTokenAccounts({ value: [tokenAccount({ pubkey: ATA_A, mint: USDC, amount: '2500000', decimals: 6 })] });
    const t22 = parseOwnedTokenAccounts({
      value: [tokenAccount({ pubkey: ATA_B, mint: USDC, amount: '1000000', decimals: 6, ownerProgram: SOLANA_TOKEN_2022_PROGRAM_ID })]
    });
    const { tokens, ataMints } = aggregateTokenHoldings([spl, t22]);
    expect(tokens[USDC]).toEqual({ raw: '3500000', decimals: 6, hasAta: true });
    expect(ataMints[USDC]).toBe(true);
  });

  it('空输入返回空聚合（不产生假持仓）', () => {
    expect(aggregateTokenHoldings([[], []])).toEqual({ tokens: {}, ataMints: {} });
    expect(aggregateTokenHoldings([null])).toEqual({ tokens: {}, ataMints: {} });
  });

  it('firstTokenAccountPubkey 取第一个 ATA，没有返回 null', () => {
    expect(firstTokenAccountPubkey({ value: [{ pubkey: ATA_A }] })).toBe(ATA_A);
    expect(firstTokenAccountPubkey({ value: [] })).toBeNull();
    expect(firstTokenAccountPubkey(null)).toBeNull();
  });
});

describe('租金回收候选分类与汇总', () => {
  const toUiAmount = (raw, decimals) => Number(raw) / 10 ** decimals;
  const base = { ataAddress: ATA_A, mint: USDC, programId: SOLANA_TOKEN_PROGRAM_ID, lamports: 2_039_280, decimals: 6 };

  it('空账户 → isEmpty，可回收租金 0.00203928 SOL', () => {
    const acc = classifyReclaimableAccount({ account: { ...base, rawAmount: '0' }, toUiAmount });
    expect(acc.isEmpty).toBe(true);
    expect(acc.isDust).toBe(false);
    expect(acc.rentSol).toBeCloseTo(0.00203928, 8);
  });

  it('粉尘判定使用注入的价格（<$0.01）', () => {
    const dust = classifyReclaimableAccount({
      account: { ...base, rawAmount: '1000' },
      priceResolver: () => 1,
      toUiAmount
    });
    expect(dust.isEmpty).toBe(false);
    expect(dust.usdValue).toBeCloseTo(0.001, 6);
    expect(dust.isDust).toBe(true);

    const notDust = classifyReclaimableAccount({
      account: { ...base, rawAmount: '50000000' },
      priceResolver: () => 1,
      toUiAmount
    });
    expect(notDust.isDust).toBe(false);
    expect(SOLANA_RENT_DUST_USD).toBe(0.01);
  });

  it('冻结 / 有未提取转账费 / 结构不完整 → 不可回收', () => {
    expect(classifyReclaimableAccount({ account: { ...base, rawAmount: '0', state: 'frozen' }, toUiAmount })).toBeNull();
    expect(
      classifyReclaimableAccount({
        account: {
          ...base,
          rawAmount: '0',
          extensions: [{ extension: 'transferFeeAmount', state: { withheldAmount: '5' } }]
        },
        toUiAmount
      })
    ).toBeNull();
    expect(classifyReclaimableAccount({ account: null, toUiAmount })).toBeNull();
  });

  it('排序：空账户优先 → 粉尘 → 其他，再按租金降序；汇总只统计空/粉尘', () => {
    const accounts = [
      { isEmpty: false, isDust: false, lamports: 9, rentSol: 0.9 },
      { isEmpty: true, isDust: false, lamports: 1, rentSol: 0.1 },
      { isEmpty: false, isDust: true, lamports: 5, rentSol: 0.5 }
    ];
    expect(accounts.slice().sort(compareReclaimPriority).map((a) => a.lamports)).toEqual([1, 5, 9]);
    const summary = summarizeReclaimableAccounts(accounts);
    expect(summary.emptyCount).toBe(1);
    expect(summary.dustCount).toBe(1);
    expect(summary.totalReclaimableSol).toBeCloseTo(0.6, 8);
  });
});

describe('Close / Burn 指令（opcode 8/9）', () => {
  it('空账户只发 CloseAccount；非 WSOL 粉尘先 Burn 再 Close', () => {
    const ixs = buildCloseOrBurnInstructions({
      ownerAddress: OWNER,
      accounts: [
        { ataAddress: ATA_A, mint: USDC, programId: SOLANA_TOKEN_PROGRAM_ID, rawAmount: '0' },
        { ataAddress: ATA_B, mint: JUP, programId: SOLANA_TOKEN_2022_PROGRAM_ID, rawAmount: '500' }
      ]
    });
    expect(ixs).toHaveLength(3);
    expect(ixs[0].programId).toBe(SOLANA_TOKEN_PROGRAM_ID);
    expect(ixs[0].data[0]).toBe(9);
    expect(ixs[1].programId).toBe(SOLANA_TOKEN_2022_PROGRAM_ID);
    expect(ixs[1].data[0]).toBe(8);
    expect(Array.from(ixs[1].data.slice(1))).toEqual(Array.from(encodeU64LE(500)));
    expect(ixs[2].data[0]).toBe(9);
  });

  it('WSOL 有余额时只 Close（不烧原生 SOL）', () => {
    const ixs = buildCloseOrBurnInstructions({
      ownerAddress: OWNER,
      accounts: [{ ataAddress: ATA_A, mint: SOLANA_WSOL_MINT, programId: SOLANA_TOKEN_PROGRAM_ID, rawAmount: '1000' }]
    });
    expect(ixs).toHaveLength(1);
    expect(ixs[0].data[0]).toBe(9);
  });

  it('缺 owner 抛 SOLANA_OWNER_REQUIRED', () => {
    try {
      buildCloseOrBurnInstructions({ ownerAddress: '', accounts: [] });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('SOLANA_OWNER_REQUIRED');
    }
  });
});

describe('Jupiter escrow / locker 字节布局', () => {
  it('escrow：amount@105、endsAt@121（有符号）、isMaxLock@161', () => {
    const buf = new Uint8Array(162);
    buf.set(encodeU64LE(12_345_000_000n), 105);
    buf.set(encodeU64LE(1_800_000_000n), 121);
    buf[161] = 1;
    const parsed = parseJupiterEscrowAccount(buf);
    expect(parsed.amountRaw).toBe(12_345_000_000n);
    expect(parsed.escrowEndsAtSec).toBe(1_800_000_000);
    expect(parsed.isMaxLock).toBe(true);
    expect(parseJupiterEscrowAccount(new Uint8Array(100))).toBeNull();
  });

  it('escrow 结束时间为负（i64）也如实读出', () => {
    const buf = new Uint8Array(129);
    buf.set(encodeU64LE(18446744073709551615n), 121); // -1 as i64
    expect(parseJupiterEscrowAccount(buf).escrowEndsAtSec).toBe(-1);
  });

  it('locker：offset 73 的锁定总量', () => {
    const buf = new Uint8Array(SOLANA_JUP_LOCKER_LOCKED_OFFSET + 8);
    buf.set(encodeU64LE(987_654_321n), SOLANA_JUP_LOCKER_LOCKED_OFFSET);
    expect(parseJupiterLockerLockedAmount(buf)).toBe(987_654_321n);
    expect(parseJupiterLockerLockedAmount(new Uint8Array(40))).toBeNull();
    expect(SOLANA_JUP_LOCKER_LOCKED_OFFSET).toBe(73);
  });
});

describe('原生质押账户解析', () => {
  const stakeItem = (lamports, deactivationEpoch, voter) => ({
    pubkey: 'StakeAcct111',
    account: {
      lamports,
      data: { parsed: { info: { stake: { delegation: { voter, deactivationEpoch } } } } }
    }
  });

  it('活跃质押：未停用，无冷却期', () => {
    const [pos] = parseNativeStakeAccounts([stakeItem(2_000_000_000, '18446744073709551615', 'Vote111')], 100);
    expect(pos).toMatchObject({
      type: 'sol_validator',
      chain: 'sol',
      title: 'Vote111',
      amount: 2,
      isDeactivating: false,
      isReadyToWithdraw: false,
      isCoolingDown: false,
      deactivationEpoch: null
    });
  });

  it('停用中：epoch 未过 → 冷却；已过 → 可提取', () => {
    const cooling = parseNativeStakeAccounts([stakeItem(2_000_000_000, '105', 'Vote111')], 100)[0];
    expect(cooling.isDeactivating).toBe(true);
    expect(cooling.isCoolingDown).toBe(true);
    expect(cooling.isReadyToWithdraw).toBe(false);

    const ready = parseNativeStakeAccounts([stakeItem(2_000_000_000, '105', 'Vote111')], 106)[0];
    expect(ready.isReadyToWithdraw).toBe(true);
    expect(ready.isCoolingDown).toBe(false);
    expect(ready.deactivationEpoch).toBe(105);
  });

  it('租金 <= 0.001 SOL 的账户不算持仓；全国 result 形状兼容', () => {
    expect(parseNativeStakeAccounts([stakeItem(1_000_000, '18446744073709551615', 'Vote111')], 1)).toEqual([]);
    const wrapped = parseNativeStakeAccounts(
      { result: [stakeItem(5_000_000_000, '18446744073709551615', 'Vote222')] },
      1
    );
    expect(wrapped).toHaveLength(1);
    expect(wrapped[0].amount).toBe(5);
  });

  it('parseEpochNumber 只接受有限数值', () => {
    expect(parseEpochNumber({ epoch: 321 })).toBe(321);
    expect(parseEpochNumber({ epoch: 'oops' })).toBeNull();
    expect(parseEpochNumber(null)).toBeNull();
  });
});

describe('质押指令（Stake program opcode 4/5）', () => {
  it('Deactivate = opcode 5 + Clock sysvar', () => {
    const ix = buildStakeDeactivateInstruction({ stakeAccount: '11111111111111111111111111111111', authority: '11111111111111111111111111111111' });
    expect(ix.programId).toBe(SOLANA_STAKE_PROGRAM_ID);
    expect(new DataView(ix.data.buffer).getUint32(0, true)).toBe(5);
    expect(ix.keys[1].pubkey).toBe('SysvarC1ock11111111111111111111111111111111');
  });

  it('Withdraw = opcode 4 + u64 lamports', () => {
    const ix = buildStakeWithdrawInstruction({
      stakeAccount: '11111111111111111111111111111111',
      recipient: '11111111111111111111111111111111',
      authority: '11111111111111111111111111111111',
      lamports: '1000000000'
    });
    const view = new DataView(ix.data.buffer);
    expect(view.getUint32(0, true)).toBe(4);
    expect(view.getBigUint64(4, true)).toBe(1_000_000_000n);
  });
});

describe('交易签名位解析', () => {
  it('legacy 与 versioned v0 都能解析出必需签名数与静态账户', () => {
    const compiled = compileSolanaMessage({
      feePayer: OWNER,
      instructions: [
        {
          programId: '11111111111111111111111111111111',
          keys: [
            { pubkey: OWNER, isSigner: true, isWritable: true },
            { pubkey: USDC, isSigner: false, isWritable: true }
          ],
          data: new Uint8Array([2, 0, 0, 0])
        }
      ],
      recentBlockhash: new Uint8Array(32).fill(7)
    });
    const parsed = parseSolanaTxSignerKeys(compiled.unsignedTxBytes);
    expect(parsed.numReqSigs).toBe(1);
    expect(parsed.staticAccountKeys[0]).toBe(OWNER);
    expect(parsed.staticAccountKeys).toContain('11111111111111111111111111111111');
    const { value: numKeys, length: keysLen } = decodeCompactU16(parsed.msgBytes, 3);
    const blockhashStart = 3 + keysLen + numKeys * 32;
    expect(Array.from(parsed.msgBytes.slice(blockhashStart, blockhashStart + 32))).toEqual(Array.from(new Uint8Array(32).fill(7)));
    expect(parsed.staticAccountKeys).toHaveLength(numKeys);
  });

  it('版本号非法 / 账户表越界 → 稳定错误码', () => {
    // 1 个签名位 + 消息首字节 0x81 → versioned 且版本号 1（不支持）
    const versioned = new Uint8Array(1 + 64 + 5);
    versioned[0] = 1;
    versioned[65] = 0x81;
    try {
      parseSolanaTxSignerKeys(versioned);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('SOLANA_TX_VERSION_UNSUPPORTED');
    }

    const truncated = hexToBytes('01');
    try {
      parseSolanaTxSignerKeys(truncated);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('SOLANA_TX_FORMAT_INVALID');
    }
  });

  it('decodeU64LE 与 escrow 布局互为逆运算', () => {
    expect(decodeU64LE(encodeU64LE(42n), 0)).toBe(42n);
  });
});
