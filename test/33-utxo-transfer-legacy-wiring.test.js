'use strict';

/**
 * C2-BTC-PRL-01 真实接线测试：旧 `NearCAContracts.executePearlTransfer` / `executeBitcoinTransfer`
 * 必须把构建/签名/广播交给 Chains + Domain，并保留显式“桥接缺失”错误（不在旧分片重建假交易）。
 * 用真实 BIP-340 Schnorr 签名 + mocked HTTP（不触网），断言广播出的原始交易字段。
 */

const { test, assert, chainContracts, TEST_MNEMONIC, withMockedFetch, jsonResponse } = require('./helpers.js');
const cryptoEngine = require('../src/app-bundle.js').crypto;

function readU64LE(buf, offset) {
  return buf.readBigUInt64LE(offset);
}

function parseOutputs(rawHex) {
  const buf = Buffer.from(rawHex, 'hex');
  let o = 0;
  o += 4; // version
  const marker = buf[o];
  const flag = buf[o + 1];
  o += 2;
  const inCount = buf[o];
  o += 1;
  assert.equal(marker, 0x00);
  assert.equal(flag, 0x01);
  for (let i = 0; i < inCount; i += 1) {
    o += 32 + 4; // txid + vout
    const scriptLen = buf[o];
    o += 1 + scriptLen + 4; // script + sequence
  }
  const outCount = buf[o];
  o += 1;
  const outputs = [];
  for (let i = 0; i < outCount; i += 1) {
    const value = readU64LE(buf, o);
    o += 8;
    const spkLen = buf[o];
    o += 1;
    const spk = buf.subarray(o, o + spkLen);
    o += spkLen;
    outputs.push({ value, spk: Buffer.from(spk) });
  }
  return { inCount, outCount, outputs };
}

test('C2-BTC-PRL-01: executePearlTransfer 真实走 Chains 构建/签名/广播', async () => {
  const sender = await cryptoEngine.derivePearlFromSeedAsync(TEST_MNEMONIC, "m/86'/808276'/0'/0/0", true);
  const receiver = await cryptoEngine.derivePearlFromSeedAsync(TEST_MNEMONIC, "m/86'/808276'/0'/0/1", true);
  const wallet = {
    address: sender.address,
    tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex,
    nativeBalances: { prl: 10 }
  };
  let broadcastHex = '';
  await withMockedFetch(
    async (url, opts) => {
      if (url.includes('/api/v2/utxo/')) {
        return jsonResponse([{ txid: '11'.repeat(32), vout: 0, value: '1049344800', confirmations: 10 }]);
      }
      if (url.includes('/api/v2/estimatefee/')) return jsonResponse({ result: '0.0066' });
      if (url.includes('/api/v2/sendtx/') && opts && opts.method === 'POST') {
        broadcastHex = String(opts.body || '');
        return jsonResponse({ result: 'ab'.repeat(32) });
      }
      return jsonResponse({}, 404);
    },
    async () => {
      const res = await chainContracts.executePearlTransfer({
        wallet,
        toAddress: receiver.address,
        amountPrl: 5,
        feeDeductMode: 'extra',
        gasBuffer: 0,
        tokenBalance: 10
      });
      assert.equal(res.ok, true);
      assert.equal(res.txHash, 'ab'.repeat(32));
      assert.equal(res.amountPrl, 5);
      assert.ok(res.feePrl > 0, 'fee must be surfaced');
      assert.ok(res.changePrl > 0, 'change must be surfaced');
    }
  );

  assert.ok(broadcastHex.startsWith('020000000001'), 'broadcast must be a signed SegWit v1 tx');
  const parsed = parseOutputs(broadcastHex);
  assert.equal(parsed.inCount, 1);
  assert.equal(parsed.outCount, 2);
  assert.equal(parsed.outputs[0].value, 500000000n);
  const expectedSpk = Buffer.from(
    cryptoEngine.decodeBech32m(receiver.address).programBytes
  );
  assert.equal(parsed.outputs[0].spk[0], 0x51);
  assert.equal(parsed.outputs[0].spk[1], 0x20);
  assert.deepEqual(parsed.outputs[0].spk.subarray(2), expectedSpk);
});

test('C2-BTC-PRL-01: executeBitcoinTransfer 真实走 Chains 构建/签名/广播', async () => {
  const sender = await cryptoEngine.deriveBitcoinFromSeedAsync(TEST_MNEMONIC, "m/86'/0'/0'/0/0", true);
  const receiver = await cryptoEngine.deriveBitcoinFromSeedAsync(TEST_MNEMONIC, "m/86'/0'/0'/0/1", true);
  const wallet = {
    btcAddress: sender.address,
    btcTweakedPrivateKeyHex: sender.tweakedPrivateKeyHex,
    nativeBalances: { btc: 0.01 }
  };
  let broadcastHex = '';
  await withMockedFetch(
    async (url, opts) => {
      if (url.includes('/address/') && url.includes('/utxo')) {
        return jsonResponse([{ txid: 'aa'.repeat(32), vout: 0, value: '100000', status: { confirmed: true } }]);
      }
      if (url.includes('fees/recommended')) return jsonResponse({ halfHourFee: 1, fastestFee: 1 });
      if (url.includes('fee-estimates')) return jsonResponse({ '2': 1 });
      if (url.endsWith('/tx') && opts && opts.method === 'POST') {
        broadcastHex = String(opts.body || '');
        return jsonResponse('cc'.repeat(32));
      }
      return jsonResponse({}, 404);
    },
    async () => {
      const res = await chainContracts.executeBitcoinTransfer({
        wallet,
        toAddress: receiver.address,
        amountBtc: 0.0005,
        feeDeductMode: 'extra',
        gasBuffer: 0,
        tokenBalance: 0.01
      });
      assert.equal(res.ok, true);
      assert.equal(res.txHash, 'cc'.repeat(32));
      assert.equal(res.explorerUrl, `https://mempool.space/tx/${'cc'.repeat(32)}`);
      assert.ok(res.feeBtc > 0);
      assert.ok(res.changeBtc > 0);
    }
  );

  const parsed = parseOutputs(broadcastHex);
  assert.equal(parsed.inCount, 1);
  assert.equal(parsed.outCount, 2);
  assert.equal(parsed.outputs[0].value, 50000n);
  assert.equal(parsed.outputs[1].value + 50000n + BigInt(Math.round(0.00000156 * 1e8)), 100000n);
});

test('C2-BTC-PRL-01: 桥接缺失时显式报错，绝不在旧分片重建假交易', async () => {
  const sender = await cryptoEngine.derivePearlFromSeedAsync(TEST_MNEMONIC, "m/86'/808276'/0'/0/0", true);
  const bridge = globalThis.NearCAFramework;
  const savedPearlExecute = bridge.executePearlTransferOnChain;
  const savedPearlBuild = bridge.buildPearlTaprootTx;
  const savedBtcExecute = bridge.executeBitcoinTransferOnChain;
  try {
    delete bridge.executePearlTransferOnChain;
    delete bridge.buildPearlTaprootTx;
    delete bridge.executeBitcoinTransferOnChain;
    await assert.rejects(
      chainContracts.executePearlTransfer({
        wallet: { address: sender.address, tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex, nativeBalances: { prl: 10 } },
        toAddress: sender.address,
        amountPrl: 1,
        tokenBalance: 10
      }),
      /转账模块不可用|unavailable/i
    );
    // 交易构建**只有** Chains 一份实现：Domain 桥接缺失时也必须由 Chains 真实构建（不是旧层伪造/重建），
    // 因此这里不再抛“模块不可用”，而是返回真实签名交易。
    const built = chainContracts.buildSignedPearlTaprootTx({
      fromAddress: sender.address,
      toAddress: sender.address,
      amountGrains: '500000',
      feeGrains: '10000',
      utxos: [{ txid: '11'.repeat(32), vout: 0, value: '1000000' }],
      tweakedPrivateKeyHex: sender.tweakedPrivateKeyHex
    });
    assert.match(built.rawHex, /^020000000001/);
    assert.equal(/^[0-9a-f]+$/.test(built.rawHex), true);
  } finally {
    bridge.executePearlTransferOnChain = savedPearlExecute;
    bridge.buildPearlTaprootTx = savedPearlBuild;
    bridge.executeBitcoinTransferOnChain = savedBtcExecute;
  }
});
