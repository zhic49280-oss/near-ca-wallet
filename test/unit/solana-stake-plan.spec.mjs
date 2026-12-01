// Chains · Solana 质押（Jupiter DAO 锁仓指令 / 原生质押撤资 lamports）真实行为测试。
import { describe, it, expect, vi } from 'vitest';

import {
  SOLANA_JUPITER_DAO,
  SOLANA_JUPITER_DAO_DISCRIMINATORS,
  buildJupiterDaoLockInstructions,
  resolveStakeWithdrawLamports,
  jupiterDaoEscrowExists
} from '../../src/chains/solana/staking.mjs';
import { encodeU64LE } from '../../src/chains/utils/bytes.mjs';

const OWNER = 'CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK';
const ENC = new TextEncoder();

function hex(bytes) {
  return Buffer.from(bytes).toString('hex');
}

describe('Jupiter DAO 锁仓指令（Anchor）', () => {
  it('escrow 不存在时生成 4 条指令：new_escrow → toggle_max_lock → ATA → increase_locked_amount', async () => {
    const runRpc = vi.fn(async () => ({ value: null }));
    const plan = await buildJupiterDaoLockInstructions({ owner: OWNER, amountRaw: '5000000', runRpc });
    expect(plan.escrowExists).toBe(false);
    expect(plan.instructions).toHaveLength(4);
    const [newEscrow, toggle, ata, increase] = plan.instructions;
    expect(hex(newEscrow.data)).toBe(SOLANA_JUPITER_DAO_DISCRIMINATORS.newEscrow);
    expect(hex(toggle.data)).toBe(SOLANA_JUPITER_DAO_DISCRIMINATORS.toggleMaxLock);
    expect(ata.data).toEqual(new Uint8Array([1]));
    // increase_locked_amount = discriminator || u64 LE(amount)
    expect(hex(increase.data)).toBe(
      SOLANA_JUPITER_DAO_DISCRIMINATORS.increaseLockedAmount + Buffer.from(encodeU64LE(5000000n)).toString('hex')
    );
    // 只有 new_escrow 需要 owner 作为签名者（isSigner=true 两次：payer + owner）
    expect(newEscrow.keys.filter((k) => k.isSigner)).toHaveLength(2);
    expect(newEscrow.keys.every((k) => k.isSigner ? k.pubkey === OWNER : true)).toBe(true);
    // increase_locked_amount 的 owner 是签名者但只读（与 Anchor 账户表一致）
    expect(increase.keys.find((k) => k.pubkey === OWNER)).toEqual({ pubkey: OWNER, isSigner: true, isWritable: false });
    // escrow 由 locker + owner 派生，必须与源码内 escrow 地址一致且是合法 base58
    expect(plan.escrowAddress).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(newEscrow.keys[1].pubkey).toBe(plan.escrowAddress);
    expect(ata.keys[1].pubkey).toBe(plan.escrowTokensAddress);
  });

  it('escrow 已存在时只保留 ATA + increase 两条指令（不重复初始化）', async () => {
    const runRpc = vi.fn(async () => ({ value: { lamports: 1 } }));
    const plan = await buildJupiterDaoLockInstructions({ owner: OWNER, amountRaw: '1', runRpc });
    expect(plan.escrowExists).toBe(true);
    expect(plan.instructions).toHaveLength(2);
    expect(hex(plan.instructions[1].data).startsWith(SOLANA_JUPITER_DAO_DISCRIMINATORS.increaseLockedAmount)).toBe(true);
  });

  it('PDA 派生是确定性的：同一 owner 两次一致，不同 owner 不同', async () => {
    const first = await buildJupiterDaoLockInstructions({ owner: OWNER, amountRaw: '10', runRpc: null });
    const second = await buildJupiterDaoLockInstructions({ owner: OWNER, amountRaw: '10', runRpc: null });
    const other = await buildJupiterDaoLockInstructions({ owner: 'So11111111111111111111111111111111111111112', amountRaw: '10', runRpc: null });
    expect(second.escrowAddress).toBe(first.escrowAddress);
    expect(other.escrowAddress).not.toBe(first.escrowAddress);
    expect(other.sourceTokensAddress).not.toBe(first.sourceTokensAddress);
    // 未注入 runRpc 时按“escrow 不存在”处理（Anchor 会重建），绝不猜测已存在
    expect(first.escrowExists).toBe(false);
    expect(first.instructions).toHaveLength(4);
  });

  it('金额非法/缺少 owner 时本地拒绝，不发任何 RPC', async () => {
    const runRpc = vi.fn(async () => ({ value: null }));
    await expect(buildJupiterDaoLockInstructions({ owner: OWNER, amountRaw: '0', runRpc })).rejects.toMatchObject({
      code: 'SOLANA_STAKE_AMOUNT_INVALID'
    });
    await expect(buildJupiterDaoLockInstructions({ owner: '', amountRaw: '5', runRpc })).rejects.toMatchObject({
      code: 'SOLANA_OWNER_REQUIRED'
    });
    expect(runRpc).not.toHaveBeenCalled();
  });

  it('默认地址常量与主网 Jupiter DAO 治理程序/锁仓器一致', () => {
    expect(SOLANA_JUPITER_DAO.voterProgramId).toBe('voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj');
    expect(SOLANA_JUPITER_DAO.lockerAddress).toBe('CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN');
    expect(ENC.encode('Escrow')).toHaveLength(6);
  });
});

describe('原生质押账户撤资 lamports', () => {
  it('显式 lamports 优先，不查链', async () => {
    const runRpc = vi.fn();
    const lamports = await resolveStakeWithdrawLamports({ runRpc, stakeAccount: 'StakeAcct111', lamports: '2500000000' });
    expect(lamports).toBe(2500000000n);
    expect(runRpc).not.toHaveBeenCalled();
  });

  it('未给 lamports 时读 getAccountInfo.lamports', async () => {
    const runRpc = vi.fn(async () => ({ value: { lamports: 1500000000 } }));
    await expect(resolveStakeWithdrawLamports({ runRpc, stakeAccount: 'StakeAcct222' })).resolves.toBe(1500000000n);
  });

  it('可提取为 0 时抛 SOLANA_STAKE_EMPTY（稳定 code）', async () => {
    await expect(
      resolveStakeWithdrawLamports({ runRpc: vi.fn(async () => ({ value: { lamports: 0 } })), stakeAccount: 'StakeAcct333' })
    ).rejects.toMatchObject({ code: 'SOLANA_STAKE_EMPTY' });
  });

  it('缺少质押账户地址直接拒绝', async () => {
    await expect(resolveStakeWithdrawLamports({ runRpc: vi.fn(), stakeAccount: '' })).rejects.toMatchObject({
      code: 'SOLANA_STAKE_ACCOUNT_REQUIRED'
    });
  });

  it('escrow 存在性判定：RPC 抛错按不存在处理（不阻断后续 Anchor 重建）', async () => {
    await expect(jupiterDaoEscrowExists({ runRpc: vi.fn(async () => { throw new Error('boom'); }), escrowAddress: 'X' })).resolves.toBe(false);
    await expect(jupiterDaoEscrowExists({ runRpc: vi.fn(async () => ({ value: { lamports: 1 } })), escrowAddress: 'X' })).resolves.toBe(true);
  });
});
