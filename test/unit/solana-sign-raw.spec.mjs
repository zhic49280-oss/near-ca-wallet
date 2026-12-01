// Chains · 外部构建交易（Jupiter/Raydium base64）签名位填充真实行为测试。
import { describe, it, expect } from 'vitest';
import { compileSolanaMessage, base58Encode } from '../../src/chains/solana/transfer.mjs';
import { signSolanaTransactionBase64 } from '../../src/chains/solana/sign-raw.mjs';
import { base64ToBytes, bytesToBase64, decodeCompactU16 } from '../../src/chains/utils/bytes.mjs';

const OWNER = 'CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK';
const OTHER = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const SYSTEM = '11111111111111111111111111111111';

function unsignedTx({ signers = [OWNER], accounts = [], blockhash = new Uint8Array(32).fill(9) }) {
  const compiled = compileSolanaMessage({
    feePayer: signers[0],
    instructions: [
      {
        programId: SYSTEM,
        keys: [
          ...signers.map((key) => ({ pubkey: key, isSigner: true, isWritable: true })),
          ...accounts.map((key) => ({ pubkey: key, isSigner: false, isWritable: true }))
        ],
        data: new Uint8Array([2, 0, 0, 0])
      }
    ],
    recentBlockhash: blockhash
  });
  return compiled;
}

function fakeSigner(address, fill = 0xab) {
  return {
    address,
    calls: [],
    async signMessage(messageBytes) {
      this.calls.push(messageBytes.length);
      return new Uint8Array(64).fill(fill);
    }
  };
}

describe('signSolanaTransactionBase64', () => {
  it('单签名者：签名写入签名位，消息字节保持不变', async () => {
    const { unsignedTxBytes, unsignedBase64, messageBytes } = unsignedTx({});
    const signer = fakeSigner(OWNER, 0xab);
    const res = await signSolanaTransactionBase64({ base64Tx: unsignedBase64, signer });

    expect(res.slotIndex).toBe(0);
    expect(res.numReqSigs).toBe(1);
    expect(res.signedBase64).not.toBe(unsignedBase64);
    // 签名位 = 0xab * 64，其后消息字节逐字节一致
    expect(Array.from(res.txBytes.slice(1, 65))).toEqual(Array.from(new Uint8Array(64).fill(0xab)));
    expect(Array.from(res.txBytes.slice(65))).toEqual(Array.from(unsignedTxBytes.slice(65)));
    expect(signer.calls).toEqual([messageBytes.length]);
  });

  it('多签名者：找到自己的槽位（slotIndex 1），不覆盖他人签名', async () => {
    const { unsignedBase64 } = unsignedTx({ signers: [OTHER, OWNER] });
    const signer = fakeSigner(OWNER, 0x7f);
    const res = await signSolanaTransactionBase64({ base64Tx: unsignedBase64, signer });

    expect(res.slotIndex).toBe(1);
    const { length: sigLen } = decodeCompactU16(res.txBytes, 0);
    expect(Array.from(res.txBytes.slice(sigLen, sigLen + 64)).every((b) => b === 0)).toBe(true);
    expect(Array.from(res.txBytes.slice(sigLen + 64, sigLen + 128))).toEqual(Array.from(new Uint8Array(64).fill(0x7f)));
  });

  it('地址不在必需签名列表 → SOLANA_SIGNER_NOT_IN_TX（零填充不产生假签名）', async () => {
    const { unsignedBase64 } = unsignedTx({});
    const signer = fakeSigner(OTHER);
    try {
      await signSolanaTransactionBase64({ base64Tx: unsignedBase64, signer });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('SOLANA_SIGNER_NOT_IN_TX');
      expect(err.message).toMatch(/required signers/i);
    }
  });

  it('签名器返回非 64 字节 → SOLANA_SIGNATURE_INVALID', async () => {
    const { unsignedBase64 } = unsignedTx({});
    const signer = { address: OWNER, signMessage: async () => new Uint8Array(32) };
    await expect(signSolanaTransactionBase64({ base64Tx: unsignedBase64, signer })).rejects.toThrow(/64-byte/);
  });

  it('缺签名器 / 缺地址 → 稳定错误码', async () => {
    const { unsignedBase64 } = unsignedTx({});
    await expect(signSolanaTransactionBase64({ base64Tx: unsignedBase64 })).rejects.toMatchObject({
      code: 'SOLANA_SIGNER_REQUIRED'
    });
    await expect(
      signSolanaTransactionBase64({ base64Tx: unsignedBase64, signer: { address: '', signMessage: async () => new Uint8Array(64) } })
    ).rejects.toMatchObject({ code: 'SOLANA_ADDRESS_MISSING' });
  });

  it('交易消息里的 blockhash 原样保留（除签名位外不改写交易）', async () => {
    const blockhash = new Uint8Array(32).fill(0x5a);
    const { unsignedBase64 } = unsignedTx({ blockhash });
    const res = await signSolanaTransactionBase64({ base64Tx: unsignedBase64, signer: fakeSigner(OWNER) });
    const original = base64ToBytes(unsignedBase64);
    expect(Array.from(res.txBytes.slice(65))).toEqual(Array.from(original.slice(65)));
    expect(Array.from(res.txBytes).includes(0x5a)).toBe(true);
    expect(bytesToBase64(res.txBytes).length).toBeGreaterThan(0);
  });
});
