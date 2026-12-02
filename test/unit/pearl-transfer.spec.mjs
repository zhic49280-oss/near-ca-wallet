// 真实行为测试：Pearl (PRL) Taproot 交易构建 / 签名 / 手续费与找零 / 广播 / 核验。
// 使用真实 secp256k1 Schnorr 签名（crypto-engine）与公开 BIP-39 测试助记词；不触网。
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  PEARL_DUST_GRAINS,
  PearlTransferError,
  buildPearlTaprootTx,
  pearlScriptPubKey,
  pearlTaprootScriptPubKey,
  planPearlTransferFees,
  waitForPearlTransaction
} from '../../src/chains/pearl/transfer.mjs';
import { executePearlTransferOnChain } from '../../src/domain/send/pearl-transfer.mjs';
import { decimalToBaseUnits, baseUnitsToNumber } from '../../src/domain/amounts/base-units.mjs';
import { parseSegwitTx, sumOutputs } from './utxo-tx-helpers.mjs';

const require = createRequire(import.meta.url);
const engine = require('../../src/app-bundle.js').crypto;

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PRL_PATH_SENDER = "m/86'/808276'/0'/0/0";
const PRL_PATH_RECEIVER = "m/86'/808276'/0'/0/1";

async function makeWallet() {
  const sender = await engine.derivePearlFromSeedAsync(MNEMONIC, PRL_PATH_SENDER, true);
  const receiver = await engine.derivePearlFromSeedAsync(MNEMONIC, PRL_PATH_RECEIVER, true);
  return { sender, receiver };
}

function spyCrypto() {
  const signCalls = [];
  const crypto = {
    decodeBech32m: engine.decodeBech32m,
    sha256Bytes: engine.sha256Bytes,
    taggedHash: engine.taggedHash,
    verifySchnorrBip340: engine.verifySchnorrBip340,
    signSchnorrBip340: (msg, key) => {
      signCalls.push({ msg: Uint8Array.from(msg), key });
      return engine.signSchnorrBip340(msg, key);
    }
  };
  return { crypto, signCalls };
}

const UTXO = { txid: '11'.repeat(32), vout: 0, value: '1049344800', confirmations: 10 };

describe('Pearl 脚本与地址', () => {
  it('P2TR 地址生成 5120||x-only 脚本', async () => {
    const { sender } = await makeWallet();
    const spk = pearlScriptPubKey({ crypto: engine, address: sender.address });
    expect(spk.length).toBe(34);
    expect(spk[0]).toBe(0x51);
    expect(spk[1]).toBe(0x20);
    const decoded = engine.decodeBech32m(sender.address);
    expect(Buffer.from(spk.subarray(2)).toString('hex')).toBe(Buffer.from(decoded.programBytes).toString('hex'));
    expect(Buffer.from(pearlTaprootScriptPubKey({ crypto: engine, address: sender.address }))).toEqual(Buffer.from(spk));
  });

  it('无效地址抛 PEARL_ADDRESS_INVALID', async () => {
    const { sender } = await makeWallet();
    const bad = sender.address.slice(0, -1);
    expect(() => pearlScriptPubKey({ crypto: engine, address: bad })).toThrowError(PearlTransferError);
    try {
      pearlScriptPubKey({ crypto: engine, address: bad });
    } catch (err) {
      expect(err.code).toBe('PEARL_ADDRESS_INVALID');
    }
  });
});

describe('Pearl Taproot 交易构建与签名', () => {
  it('构建 2 输出交易：收款金额、找零、手续费守恒，且签名可被 Schnorr 验证', async () => {
    const { sender, receiver } = await makeWallet();
    const { crypto, signCalls } = spyCrypto();
    const built = buildPearlTaprootTx({
      crypto,
      fromAddress: sender.address,
      toAddress: receiver.address,
      amountGrains: '500000000',
      feeGrains: '100000',
      utxos: [UTXO],
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
    });

    expect(built.inputCount).toBe(1);
    expect(built.outputCount).toBe(2);
    expect(built.changeGrains).toBe(String(1049344800 - 500000000 - 100000));
    expect(built.rawHex.startsWith('020000000001')).toBe(true);

    const tx = parseSegwitTx(built.rawHex);
    expect(tx.marker).toBe(0x00);
    expect(tx.flag).toBe(0x01);
    expect(tx.inputs).toHaveLength(1);
    expect(tx.inputs[0]).toEqual({ txid: UTXO.txid, vout: 0 });
    expect(tx.outputs).toHaveLength(2);
    expect(tx.outputs[0].value).toBe(500000000n);
    expect(tx.outputs[1].value).toBe(BigInt(built.changeGrains));
    expect(sumOutputs(tx.outputs) + 100000n).toBe(BigInt(UTXO.value));
    // 收款输出脚本必须等于独立计算的 P2TR SPK
    expect(tx.outputs[0].spk).toEqual(Buffer.from(pearlScriptPubKey({ crypto: engine, address: receiver.address })));

    // 每个输入调用一次真实签名器，且签名是对它记录的 sighash 的有效 BIP-340 签名
    expect(signCalls).toHaveLength(1);
    expect(signCalls[0].key).toBe(sender.tweakedPrivateKeyHex);
    const witness = tx.witnesses[0];
    expect(witness).toHaveLength(1);
    expect(witness[0].length).toBe(64);
    const xOnly = Buffer.from(pearlTaprootScriptPubKey({ crypto: engine, address: sender.address }).slice(2));
    expect(engine.verifySchnorrBip340(witness[0], signCalls[0].msg, xOnly)).toBe(true);
  });

  it('多输入按面额降序选择，每个输入各自签名', async () => {
    const { sender, receiver } = await makeWallet();
    const { crypto, signCalls } = spyCrypto();
    const utxos = [
      { txid: '22'.repeat(32), vout: 1, value: '30000' },
      { txid: '33'.repeat(32), vout: 2, value: '40000' }
    ];
    const built = buildPearlTaprootTx({
      crypto,
      fromAddress: sender.address,
      toAddress: receiver.address,
      amountGrains: '60000',
      feeGrains: '10000',
      utxos,
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
    });
    expect(built.inputCount).toBe(2);
    const tx = parseSegwitTx(built.rawHex);
    expect(tx.inputs.map((i) => i.txid)).toEqual(['33'.repeat(32), '22'.repeat(32)]);
    expect(signCalls).toHaveLength(2);
  });

  it('余额不足时在本地抛 PEARL_INSUFFICIENT_UTXO，带可用/所需面额', async () => {
    const { sender, receiver } = await makeWallet();
    try {
      buildPearlTaprootTx({
        crypto: engine,
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountGrains: '2000000000',
        feeGrains: '100000',
        utxos: [UTXO],
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      });
      throw new Error('should throw');
    } catch (err) {
      expect(err.code).toBe('PEARL_INSUFFICIENT_UTXO');
      expect(err.availableRaw).toBe('1049344800');
      expect(err.requiredRaw).toBe('2000100000');
    }
  });

  it('手续费为 0 或金额低于粉尘阈值必须拒绝', async () => {
    const { sender, receiver } = await makeWallet();
    const base = {
      crypto: engine,
      fromAddress: sender.address,
      toAddress: receiver.address,
      utxos: [UTXO],
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
    };
    expect(() => buildPearlTaprootTx({ ...base, amountGrains: '500000', feeGrains: '0' })).toThrowError(
      PearlTransferError
    );
    try {
      buildPearlTaprootTx({ ...base, amountGrains: '545', feeGrains: '10000' });
    } catch (err) {
      expect(err.code).toBe('PEARL_AMOUNT_TOO_SMALL');
      expect(PEARL_DUST_GRAINS).toBe(546n);
    }
  });
});

describe('Pearl 手续费规划（546 粉尘边界）', () => {
  it('1,000,000 grains 单输入 + 0.015 PRL/KB：2 输出收敛到 234000，1 输出为永不高估', () => {
    const twoOut = planPearlTransferFees({
      utxos: [{ txid: 'f'.repeat(64), vout: 0, value: 1000000 }],
      amountGrains: 765454,
      feePerKb: 0.015
    });
    expect(twoOut.feeGrains).toBe('234000');
    expect(twoOut.hasChange).toBe(true);

    // 765455 时找零 545 < 546：体积降为 1 输出，最终仍取较大手续费 234000（旧层防低估行为）
    const oneOut = planPearlTransferFees({
      utxos: [{ txid: 'f'.repeat(64), vout: 0, value: 1000000 }],
      amountGrains: 765455,
      feePerKb: 0.015
    });
    expect(oneOut.feeGrains).toBe('234000');
    expect(BigInt(oneOut.sendGrains) + BigInt(oneOut.feeGrains)).toBeLessThanOrEqual(1000000n);
  });

  it('feeDeductMode=internal 时手续费从转账金额里扣', () => {
    const plan = planPearlTransferFees({
      utxos: [{ txid: 'f'.repeat(64), vout: 0, value: 100000000 }],
      amountGrains: 50000000,
      feePerKb: 0.0066,
      feeDeductMode: 'internal'
    });
    expect(BigInt(plan.sendGrains)).toBe(50000000n - BigInt(plan.feeGrains));
  });
});

describe('Pearl Domain 转账生命周期', () => {
  function makeTransport({ utxos = [UTXO], estimate = { result: '0.0066' }, broadcastResult = { result: 'ab'.repeat(32) } } = {}) {
    const calls = [];
    const request = vi.fn(async (path, options = {}) => {
      calls.push({ path, options });
      if (path.startsWith('/api/v2/utxo/')) return utxos;
      if (path === '/api/v2/estimatefee/2') return estimate;
      if (path === '/api/v2/sendtx/') return broadcastResult;
      if (path.startsWith('/api/v2/tx/')) return { txid: path.split('/').pop() };
      throw new Error(`unexpected path ${path}`);
    });
    return { request, calls };
  }

  it('取 UTXO → 规划 → 构建签名 → 广播，返回 txHash/fee/change 且广播体是真实交易', async () => {
    const { sender, receiver } = await makeWallet();
    const { request, calls } = makeTransport();
    const res = await executePearlTransferOnChain({
      fromAddress: sender.address,
      toAddress: receiver.address,
      amountPrl: 5,
      crypto: engine,
      request,
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
    });

    expect(res.ok).toBe(true);
    expect(res.txHash).toBe('ab'.repeat(32));
    expect(res.amountPrl).toBe(5);
    // 0.0066 PRL/KB × 156 vB = 102,960 grains
    expect(res.feePrl).toBeCloseTo(0.0010296, 10);
    expect(res.changePrl).toBeCloseTo(1049344800 / 1e8 - 5 - 0.0010296, 10);

    const broadcastCall = calls.find((c) => c.path === '/api/v2/sendtx/');
    expect(broadcastCall.options.method).toBe('POST');
    const tx = parseSegwitTx(broadcastCall.options.body);
    expect(tx.outputs).toHaveLength(2);
    expect(tx.outputs[0].value).toBe(500000000n);
    expect(sumOutputs(tx.outputs) + BigInt(Math.round(res.feePrl * 1e8))).toBe(BigInt(UTXO.value));
  });

  it('广播失败（节点返回 error）→ PEARL_BROADCAST_FAILED', async () => {
    const { sender, receiver } = await makeWallet();
    const { request } = makeTransport({ broadcastResult: { error: 'txn-mempool-conflict' } });
    await expect(
      executePearlTransferOnChain({
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountPrl: 5,
        crypto: engine,
        request,
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      })
    ).rejects.toMatchObject({ code: 'PEARL_BROADCAST_FAILED', serverError: 'txn-mempool-conflict' });
  });

  it('仅成熟 UTXO 可用：未成熟 coinbase 全部被过滤 → PEARL_UTXOS_IMMATURE', async () => {
    const { sender, receiver } = await makeWallet();
    const { request } = makeTransport({
      utxos: [{ txid: 'aa'.repeat(32), vout: 0, value: '1000000000', coinbase: true, confirmations: 12 }]
    });
    await expect(
      executePearlTransferOnChain({
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountPrl: 1,
        crypto: engine,
        request,
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
      })
    ).rejects.toMatchObject({ code: 'PEARL_UTXOS_IMMATURE' });
  });

  it('可选核验：节点可见后返回 verified=true；不可见时超时抛错', async () => {
    const { sender, receiver } = await makeWallet();
    const { request } = makeTransport();
    const res = await executePearlTransferOnChain({
      fromAddress: sender.address,
      toAddress: receiver.address,
      amountPrl: 5,
      crypto: engine,
      request,
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex,
      verifyTimeoutMs: 1000
    });
    expect(res.verified).toBe(true);

    const failingTransport = vi.fn(async (path, options = {}) => {
      if (path.startsWith('/api/v2/utxo/')) return [UTXO];
      if (path === '/api/v2/estimatefee/2') return { result: '0.0066' };
      if (path === '/api/v2/sendtx/') return { result: 'cd'.repeat(32) };
      if (path.startsWith('/api/v2/tx/')) throw new Error('404');
      throw new Error('unexpected');
    });
    await expect(
      executePearlTransferOnChain({
        fromAddress: sender.address,
        toAddress: receiver.address,
        amountPrl: 5,
        crypto: engine,
        request: failingTransport,
        tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex,
        verifyTimeoutMs: 5,
        pollMs: 1
      })
    ).rejects.toMatchObject({ code: 'PEARL_TX_VERIFY_TIMEOUT' });
  });
});

describe('waitForPearlTransaction', () => {
  it('轮询到节点返回交易后立即结束；超时返回 null', async () => {
    let clock = 0;
    const seen = [];
    const tx = await waitForPearlTransaction({
      getTx: async (hash) => {
        seen.push(hash);
        return seen.length >= 3 ? { txid: hash } : null;
      },
      txHash: 'ef'.repeat(32),
      timeoutMs: 10000,
      pollMs: 10,
      sleep: async () => {
        clock += 10;
      },
      now: () => clock
    });
    expect(tx).toEqual({ txid: 'ef'.repeat(32) });
    expect(seen).toHaveLength(3);

    clock = 0;
    const none = await waitForPearlTransaction({
      getTx: async () => null,
      txHash: 'ef'.repeat(32),
      timeoutMs: 30,
      pollMs: 10,
      sleep: async () => {
        clock += 10;
      },
      now: () => clock
    });
    expect(none).toBeNull();
  });
});

describe('金额换算', () => {
  it('十进制字符串 ↔ 最小单位保持精度，不产生浮点尾部误差', () => {
    expect(decimalToBaseUnits('0.00829954', 8)).toBe('829954');
    expect(decimalToBaseUnits('5', 8)).toBe('500000000');
    expect(decimalToBaseUnits(1e-7, 8)).toBe('10');
    expect(decimalToBaseUnits('0', 8)).toBeNull();
    expect(decimalToBaseUnits('-1', 8)).toBeNull();
    expect(baseUnitsToNumber('829954', 8)).toBeCloseTo(0.00829954, 12);
  });
});
