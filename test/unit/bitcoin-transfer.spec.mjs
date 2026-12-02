// 真实行为测试：Bitcoin (BTC) BIP-86 Taproot 交易构建 / 签名验签 / 手续费与找零 / 广播。
// 使用真实 secp256k1 Schnorr 签名（crypto-engine）与公开 BIP-86 测试向量地址；不触网。
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  BTC_DUST_SATS,
  BitcoinTransferError,
  bitcoinScriptPubKey,
  buildBitcoinTaprootTx,
  planBitcoinTransferFees
} from '../../src/chains/bitcoin/transfer.mjs';
import { executeBitcoinTransferOnChain } from '../../src/domain/send/bitcoin-transfer.mjs';
import { parseSegwitTx, sumOutputs } from './utxo-tx-helpers.mjs';

const require = createRequire(import.meta.url);
const engine = require('../../src/app-bundle.js').crypto;

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BTC_PATH_SENDER = "m/86'/0'/0'/0/0";
const BTC_PATH_RECEIVER = "m/86'/0'/0'/0/1";
// BIP-86 公开测试向量（与 test/05 一致）
const EXPECTED_SENDER = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr';

async function makeWallet() {
  const sender = await engine.deriveBitcoinFromSeedAsync(MNEMONIC, BTC_PATH_SENDER, true);
  const receiver = await engine.deriveBitcoinFromSeedAsync(MNEMONIC, BTC_PATH_RECEIVER, true);
  return { sender, receiver };
}

function spyCrypto() {
  const signCalls = [];
  const verifyCalls = [];
  const crypto = {
    decodeBech32m: engine.decodeBech32m,
    decodeBech32: engine.decodeBech32,
    base58CheckDecode: engine.base58CheckDecode,
    sha256Bytes: engine.sha256Bytes,
    taggedHash: engine.taggedHash,
    verifySchnorrBip340: (sig, msg, pub) => {
      verifyCalls.push({ msg: Uint8Array.from(msg) });
      return engine.verifySchnorrBip340(sig, msg, pub);
    },
    signSchnorrBip340: (msg, key) => {
      signCalls.push({ msg: Uint8Array.from(msg), key });
      return engine.signSchnorrBip340(msg, key);
    }
  };
  return { crypto, signCalls, verifyCalls };
}

const UTXO = { txid: 'aa'.repeat(32), vout: 0, value: '100000', status: { confirmed: true } };

describe('Bitcoin 地址与脚本', () => {
  it('BIP-86 向量地址派生正确，P2TR 脚本为 5120||x-only', async () => {
    const { sender } = await makeWallet();
    expect(sender.address).toBe(EXPECTED_SENDER);
    const spk = bitcoinScriptPubKey({ crypto: engine, address: sender.address });
    expect(spk[0]).toBe(0x51);
    expect(spk[1]).toBe(0x20);
    expect(spk.length).toBe(34);
  });

  it('无效收款地址抛 BTC_ADDRESS_INVALID', () => {
    try {
      bitcoinScriptPubKey({ crypto: engine, address: 'bc1pinvalid' });
      throw new Error('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(BitcoinTransferError);
      expect(err.code).toBe('BTC_ADDRESS_INVALID');
    }
  });
});

describe('Bitcoin Taproot 交易构建与签名', () => {
  it('2 输出交易：金额/找零/手续费守恒，本地 Schnorr 验签通过', async () => {
    const { sender, receiver } = await makeWallet();
    const { crypto, signCalls, verifyCalls } = spyCrypto();
    const built = buildBitcoinTaprootTx({
      crypto,
      fromAddress: sender.address,
      toAddress: receiver.address,
      amountSats: '50000',
      feeSats: '1500',
      utxos: [UTXO],
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
    });

    expect(built.rawHex.startsWith('020000000001')).toBe(true);
    expect(built.changeSats).toBe('48500');
    const tx = parseSegwitTx(built.rawHex);
    expect(tx.outputs).toHaveLength(2);
    expect(tx.outputs[0].value).toBe(50000n);
    expect(tx.outputs[1].value).toBe(48500n);
    expect(sumOutputs(tx.outputs) + 1500n).toBe(100000n);
    expect(tx.inputs[0]).toEqual({ txid: UTXO.txid, vout: 0 });

    expect(signCalls).toHaveLength(1);
    expect(verifyCalls).toHaveLength(1);
    // Taproot key-path witness = [sig64]；签名必须对签名器实际拿到的 sighash 有效
    expect(tx.witnesses[0]).toHaveLength(1);
    expect(tx.witnesses[0][0].length).toBe(64);
    const xOnly = Buffer.from(bitcoinScriptPubKey({ crypto: engine, address: sender.address }).slice(2));
    expect(engine.verifySchnorrBip340(tx.witnesses[0][0], signCalls[0].msg, xOnly)).toBe(true);
  });

  it('低于粉尘阈值的金额直接拒绝（绝不构建不可花费输出）', async () => {
    const { sender, receiver } = await makeWallet();
    try {
      buildBitcoinTaprootTx({
        crypto: engine,
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountSats: '200',
        feeSats: '1500',
        utxos: [UTXO],
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      });
      throw new Error('should throw');
    } catch (err) {
      expect(err.code).toBe('BTC_AMOUNT_DUST');
      expect(BTC_DUST_SATS).toBe(546n);
    }
  });

  it('余额不足抛 BTC_INSUFFICIENT_UTXO 并带面额', async () => {
    const { sender, receiver } = await makeWallet();
    try {
      buildBitcoinTaprootTx({
        crypto: engine,
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountSats: '90000',
        feeSats: '20000',
        utxos: [UTXO],
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      });
      throw new Error('should throw');
    } catch (err) {
      expect(err.code).toBe('BTC_INSUFFICIENT_UTXO');
      expect(err.availableRaw).toBe('100000');
      expect(err.requiredRaw).toBe('110000');
    }
  });

  it('签名器返回错误长度时立即失败，不生成假签名', async () => {
    const { sender, receiver } = await makeWallet();
    const brokenCrypto = { ...engine, signSchnorrBip340: () => new Uint8Array(10) };
    expect(() =>
      buildBitcoinTaprootTx({
        crypto: brokenCrypto,
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountSats: '50000',
        feeSats: '1500',
        utxos: [UTXO],
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      })
    ).toThrowError(BitcoinTransferError);
  });
});

describe('Bitcoin 手续费规划（旧层 3 输入震荡场景）', () => {
  it('3 × 600 sats、发送 1000 sats、1 sat/vB：最终 272 sats 且不生成 528 sats 找零', () => {
    const plan = planBitcoinTransferFees({
      utxos: [
        { txid: 'a'.repeat(64), vout: 0, value: 600 },
        { txid: 'b'.repeat(64), vout: 1, value: 600 },
        { txid: 'c'.repeat(64), vout: 2, value: 600 }
      ],
      amountSats: 1000,
      feeRateSatVb: 1
    });
    expect(plan.feeSats).toBe('272');
    expect(plan.sendSats).toBe('1000');
    expect(plan.hasChange).toBe(false);
    expect(plan.inputCount).toBe(3);
    expect(plan.satPerVbyte).toBe(1);
  });

  it('费率缺失/非正数直接抛 BTC_FEE_RATE_UNAVAILABLE', () => {
    try {
      planBitcoinTransferFees({ utxos: [UTXO], amountSats: 1000, feeRateSatVb: 0 });
    } catch (err) {
      expect(err.code).toBe('BTC_FEE_RATE_UNAVAILABLE');
    }
  });
});

describe('Bitcoin Domain 转账生命周期', () => {
  function makeTransport({ utxos = [UTXO], feeRate = 1, broadcast = async () => 'cc'.repeat(32) } = {}) {
    const request = vi.fn(async (path) => {
      if (path.startsWith('/address/') && path.endsWith('/utxo')) return utxos;
      if (path.startsWith('/tx/')) return { txid: path.split('/').pop() };
      throw new Error(`unexpected path ${path}`);
    });
    const broadcastSpy = vi.fn(broadcast);
    return { request, broadcast: broadcastSpy, fetchFeeRate: vi.fn(async () => feeRate) };
  }

  it('取 UTXO → 规划 → 构建签名 → 广播，返回 txHash/explorer/fee/change', async () => {
    const { sender, receiver } = await makeWallet();
    const { request, broadcast, fetchFeeRate } = makeTransport();
    const res = await executeBitcoinTransferOnChain({
      fromAddress: sender.address,
      toAddress: receiver.address,
      amountBtc: 0.0005,
      crypto: engine,
      request,
      fetchFeeRate,
      broadcast,
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
    });

    expect(res.ok).toBe(true);
    expect(res.txHash).toBe('cc'.repeat(32));
    expect(res.explorerUrl).toBe(`https://mempool.space/tx/${'cc'.repeat(32)}`);
    expect(res.amountBtc).toBeCloseTo(0.0005, 12);
    expect(res.feeBtc).toBeCloseTo(0.00000156, 12);
    expect(res.changeBtc).toBeCloseTo(0.00049844, 12);
    expect(res.feeRateSatVb).toBe(1);

    const rawHex = broadcast.mock.calls[0][0];
    const tx = parseSegwitTx(rawHex);
    expect(tx.outputs).toHaveLength(2);
    expect(sumOutputs(tx.outputs) + BigInt(Math.round(res.feeBtc * 1e8))).toBe(100000n);
  });

  it('广播返回非 64 位哈希 → BTC_BROADCAST_FAILED，不会假装成功', async () => {
    const { sender, receiver } = await makeWallet();
    const { request, fetchFeeRate } = makeTransport({ broadcast: async () => 'not-a-txid' });
    await expect(
      executeBitcoinTransferOnChain({
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountBtc: 0.0005,
        crypto: engine,
        request,
        fetchFeeRate,
        broadcast: async () => 'not-a-txid',
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      })
    ).rejects.toMatchObject({ code: 'BTC_BROADCAST_FAILED' });
  });

  it('拿不到实时费率 → BTC_FEE_RATE_UNAVAILABLE（发起广播前失败）', async () => {
    const { sender, receiver } = await makeWallet();
    const { request, broadcast } = makeTransport({ feeRate: 0 });
    await expect(
      executeBitcoinTransferOnChain({
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountBtc: 0.0005,
        crypto: engine,
        request,
        fetchFeeRate: async () => 0,
        broadcast,
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      })
    ).rejects.toMatchObject({ code: 'BTC_FEE_RATE_UNAVAILABLE' });
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('未成熟 coinbase UTXO 被过滤 → BTC_NO_UTXOS', async () => {
    const { sender, receiver } = await makeWallet();
    const { request, broadcast } = makeTransport({
      utxos: [{ txid: 'aa'.repeat(32), vout: 0, value: '100000', status: { coinbase: true }, confirmations: 3 }]
    });
    await expect(
      executeBitcoinTransferOnChain({
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountBtc: 0.0005,
        crypto: engine,
        request,
        fetchFeeRate: async () => 1,
        broadcast,
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      })
    ).rejects.toMatchObject({ code: 'BTC_NO_UTXOS' });
  });
});
