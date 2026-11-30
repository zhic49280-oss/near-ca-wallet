import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  ARC_USDC_PRECOMPILE,
  EvmTransferError,
  buildEvmTxRequest,
  createLocalEvmSigner,
  createMpcEvmSigner,
  encodeErc20TransferData,
  getEvmFallbackGasLimit,
  isEvmReceiptSuccess,
  isNativeEvmToken,
  resolveEvmGasLimit,
  sendEvmTransfer,
  waitForEvmReceipt
} from '../../src/chains/evm/transfer.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

// 公开测试向量私钥（以太坊文档用 0x46 重复），对应地址 0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F。
const TEST_PK = '0x4646464646464646464646464646464646464646464646464646464646464646';
const TEST_ADDRESS = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F';
const RECIPIENT = '0x3535353535353535353535353535353535353535';
const GWEI = 1000000000n;

function makeProvider(overrides = {}) {
  const state = {
    broadcastCalls: [],
    estimateCalls: [],
    nonceQueries: []
  };
  const provider = {
    state,
    async getTransactionCount(address, tag) {
      state.nonceQueries.push([address, tag]);
      return overrides.nonce !== undefined ? overrides.nonce : 7;
    },
    async getFeeData() {
      if (overrides.feeError) throw overrides.feeError;
      return overrides.feeData !== undefined
        ? overrides.feeData
        : { maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 3n * GWEI / 2n };
    },
    async estimateGas(tx) {
      state.estimateCalls.push(tx);
      if (overrides.estimateError) throw overrides.estimateError;
      return overrides.estimate !== undefined ? overrides.estimate : 21000n;
    },
    async broadcastTransaction(raw) {
      state.broadcastCalls.push(raw);
      if (overrides.broadcastError) throw overrides.broadcastError;
      return overrides.broadcastResult !== undefined
        ? overrides.broadcastResult
        : { hash: ethers.keccak256(raw), wait: async () => ({ status: 1 }) };
    }
  };
  return provider;
}

function makeReceiptPoller(receipt = { status: '0x1', blockNumber: '0x2' }) {
  const calls = [];
  const getReceipt = async (txHash) => {
    calls.push(txHash);
    return typeof receipt === 'function' ? receipt(txHash, calls.length) : receipt;
  };
  getReceipt.calls = calls;
  return getReceipt;
}

describe('EVM transfer · 交易字段构建', () => {
  it('构建 EIP-1559 字段：type 2 + 注入的 chainId/nonce/费用/金额', () => {
    const tx = buildEvmTxRequest({
      chainId: 8453,
      nonce: 11,
      to: RECIPIENT,
      data: '0x',
      value: '2500000000000000',
      gasLimit: 21000n,
      feeData: { maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 2n * GWEI }
    });
    expect(tx).toMatchObject({ type: 2, chainId: 8453, nonce: 11, to: RECIPIENT, value: 2500000000000000n, gasLimit: 21000n });
    expect(tx.maxFeePerGas).toBe(30n * GWEI);
    expect(tx.maxPriorityFeePerGas).toBe(2n * GWEI);
    expect(tx.gasPrice).toBeUndefined();
  });

  it('priority 超过 maxFee 时夹到 maxFee，缺失 priority 时按 maxFee/4 推导', () => {
    const clamped = buildEvmTxRequest({
      chainId: 1, nonce: 0, to: RECIPIENT, gasLimit: 21000n,
      feeData: { maxFeePerGas: 10n * GWEI, maxPriorityFeePerGas: 40n * GWEI }
    });
    expect(clamped.maxPriorityFeePerGas).toBe(10n * GWEI);

    const derived = buildEvmTxRequest({
      chainId: 1, nonce: 0, to: RECIPIENT, gasLimit: 21000n,
      feeData: { maxFeePerGas: 8n * GWEI, maxPriorityFeePerGas: null }
    });
    expect(derived.maxPriorityFeePerGas).toBe(2n * GWEI);
  });

  it('显式 gasPriceWei 退化为 type 0；无 EIP-1559 费用时用 legacy gasPrice 兜底', () => {
    const overridden = buildEvmTxRequest({
      chainId: 137, nonce: 3, to: RECIPIENT, gasLimit: 21000n,
      feeData: { maxFeePerGas: 30n * GWEI },
      gasPriceWei: '120000000000'
    });
    expect(overridden.type).toBe(0);
    expect(overridden.gasPrice).toBe(120000000000n);
    expect(overridden.maxFeePerGas).toBeUndefined();

    const legacyDefault = buildEvmTxRequest({ chainId: 1, nonce: 0, gasLimit: 21000n, feeData: {} });
    expect(legacyDefault.type).toBe(0);
    expect(legacyDefault.gasPrice).toBe(1000000000n);
  });

  it('缺少 chainId / nonce / gasLimit 时拒绝构建，而不是猜默认值', () => {
    expect(() => buildEvmTxRequest({ nonce: 0, gasLimit: 21000n })).toThrow(/chainId/i);
    expect(() => buildEvmTxRequest({ chainId: 1, gasLimit: 21000n })).toThrow(/nonce/i);
    expect(() => buildEvmTxRequest({ chainId: 1, nonce: 0 })).toThrow(/gasLimit/i);
  });
});

describe('EVM transfer · gasLimit 决策与原生/ERC-20 识别', () => {
  it('节点估算值放大 12%（本地私钥）或 12.5%（MPC），且不低于调用方下限', () => {
    expect(resolveEvmGasLimit({ estimate: 100000n, chainKey: 'eth', bufferBps: 12000 })).toBe(120000n);
    expect(resolveEvmGasLimit({ estimate: 100000n, chainKey: 'eth', bufferBps: 12500 })).toBe(125000n);
    expect(resolveEvmGasLimit({ estimate: 60000n, callerGasLimit: 90000n, chainKey: 'eth', bufferBps: 12000 })).toBe(90000n);
  });

  it('显式原生转账 gas 直接用调用方值，估算失败回退链默认值', () => {
    expect(resolveEvmGasLimit({ estimate: 50000n, callerGasLimit: 21000n, explicitTransferGas: true, chainKey: 'eth' })).toBe(21000n);
    expect(resolveEvmGasLimit({ estimate: null, chainKey: 'eth', hasData: false })).toBe(21000n);
    expect(resolveEvmGasLimit({ estimate: null, chainKey: 'arb', hasData: true })).toBe(600000n);
    expect(resolveEvmGasLimit({ estimate: null, chainKey: 'base', hasData: true })).toBe(350000n);
    expect(getEvmFallbackGasLimit('eth', false)).toBe(21000n);
  });

  it('原生 sentinel / Arc 预编译 / 空合约都按原生处理', () => {
    expect(isNativeEvmToken(null)).toBe(true);
    expect(isNativeEvmToken('')).toBe(true);
    expect(isNativeEvmToken('0xEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE')).toBe(true);
    expect(isNativeEvmToken(ARC_USDC_PRECOMPILE)).toBe(true);
    expect(isNativeEvmToken('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')).toBe(false);
  });

  it('ERC-20 transfer calldata 对已知输入给出已知答案', () => {
    const data = encodeErc20TransferData({ ethers, to: RECIPIENT, amountRaw: '1000000' });
    expect(data).toBe(`0xa9059cbb000000000000000000000000${RECIPIENT.slice(2)}00000000000000000000000000000000000000000000000000000000000f4240`);
    expect(() => encodeErc20TransferData({ ethers, to: RECIPIENT, amountRaw: '0' })).toThrow(/too small/i);
    expect(() => encodeErc20TransferData({ ethers, to: '0x1234', amountRaw: '1' })).toThrow(/recipient/i);
  });
});

describe('EVM transfer · 真实签名与广播', () => {
  it('本地私钥签名后可解回同一地址/链/金额，txHash 等于 keccak256(raw)', async () => {
    const signer = createLocalEvmSigner({ ethers, privateKey: TEST_PK });
    expect(signer.address).toBe(TEST_ADDRESS);
    const provider = makeProvider();
    const getReceipt = makeReceiptPoller();

    const out = await sendEvmTransfer({
      ethers,
      chainKey: 'eth',
      chainId: 1,
      explorerBase: 'https://etherscan.io/tx/',
      fromAddress: TEST_ADDRESS,
      to: RECIPIENT,
      value: '1000000000000000000',
      signer,
      runWithProvider: async (task) => task(provider),
      getReceipt
    });

    expect(provider.state.nonceQueries[0]).toEqual([TEST_ADDRESS, 'pending']);
    expect(provider.state.broadcastCalls).toHaveLength(1);
    const raw = provider.state.broadcastCalls[0];
    const parsed = ethers.Transaction.from(raw);
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(parsed.to).toBe(RECIPIENT);
    expect(Number(parsed.chainId)).toBe(1);
    expect(parsed.nonce).toBe(7);
    expect(parsed.value).toBe(1000000000000000000n);
    expect(parsed.gasLimit).toBe(25200n); // 21000 * 1.2
    expect(parsed.maxFeePerGas).toBe(30n * GWEI);
    expect(parsed.maxPriorityFeePerGas).toBe(3n * GWEI / 2n);
    expect(parsed.type).toBe(2);
    expect(out.txHash).toBe(ethers.keccak256(raw));
    expect(parsed.hash).toBe(out.txHash);
    expect(out.explorerUrl).toBe(`https://etherscan.io/tx/${out.txHash}`);
    expect(out.receipt).toEqual({ status: '0x1', blockNumber: '0x2' });
    expect(getReceipt.calls).toEqual([out.txHash]);
  });

  it('广播失败时向上抛出真实错误（保留 code）且不产生假 txHash', async () => {
    const signer = createLocalEvmSigner({ ethers, privateKey: TEST_PK });
    const broadcastError = Object.assign(new Error('insufficient funds for gas * price + value'), { code: 'INSUFFICIENT_FUNDS' });
    const provider = makeProvider({ broadcastError });
    const getReceipt = makeReceiptPoller();

    await expect(
      sendEvmTransfer({
        ethers,
        chainKey: 'eth',
        chainId: 1,
        fromAddress: TEST_ADDRESS,
        to: RECIPIENT,
        value: '1',
        signer,
        runWithProvider: async (task) => task(provider),
        getReceipt
      })
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS', evmStage: 'broadcast' });
    expect(getReceipt.calls).toHaveLength(0);
  });

  it('广播未返回 txHash 时立即失败，不进入回执轮询', async () => {
    const signer = createLocalEvmSigner({ ethers, privateKey: TEST_PK });
    const provider = makeProvider({ broadcastResult: {} });
    const getReceipt = makeReceiptPoller();

    await expect(
      sendEvmTransfer({
        ethers, chainKey: 'eth', chainId: 1, fromAddress: TEST_ADDRESS, to: RECIPIENT, value: '1',
        signer, runWithProvider: async (task) => task(provider), getReceipt
      })
    ).rejects.toMatchObject({ code: 'EVM_TX_HASH_MISSING' });
    expect(getReceipt.calls).toHaveLength(0);
  });

  it('没有真实签名器时拒绝发交易（不允许伪造签名）', async () => {
    const provider = makeProvider();
    await expect(
      sendEvmTransfer({
        ethers, chainKey: 'eth', chainId: 1, fromAddress: TEST_ADDRESS, to: RECIPIENT, value: '1',
        signer: { address: TEST_ADDRESS },
        runWithProvider: async (task) => task(provider),
        getReceipt: makeReceiptPoller()
      })
    ).rejects.toMatchObject({ code: 'EVM_SIGNER_REQUIRED' });
    expect(provider.state.broadcastCalls).toHaveLength(0);
  });
});

describe('EVM transfer · 回执与失败面', () => {
  it('receipt.status = 0x0 视为 revert 并带上 txHash', async () => {
    const signer = createLocalEvmSigner({ ethers, privateKey: TEST_PK });
    const provider = makeProvider();

    await expect(
      sendEvmTransfer({
        ethers, chainKey: 'eth', chainId: 1, fromAddress: TEST_ADDRESS, to: RECIPIENT, value: '1',
        signer,
        runWithProvider: async (task) => task(provider),
        getReceipt: makeReceiptPoller({ status: '0x0', blockNumber: '0x10' })
      })
    ).rejects.toMatchObject({ code: 'EVM_TX_REVERTED' });
  });

  it('回执超出等待窗口时报超时（不是成功）', async () => {
    const signer = createLocalEvmSigner({ ethers, privateKey: TEST_PK });
    const provider = makeProvider();

    await expect(
      sendEvmTransfer({
        ethers, chainKey: 'eth', chainId: 1, fromAddress: TEST_ADDRESS, to: RECIPIENT, value: '1',
        signer,
        runWithProvider: async (task) => task(provider),
        getReceipt: async () => null,
        timeoutMs: 1,
        pollMs: 1,
        sleep: async () => {}
      })
    ).rejects.toMatchObject({ code: 'EVM_RECEIPT_TIMEOUT' });
  });

  it('waitForEvmReceipt：未确认返回 null，确认后返回回执，status 0 抛 revert', async () => {
    expect(isEvmReceiptSuccess({ status: '0x1' })).toBe(true);
    expect(isEvmReceiptSuccess({ status: 1 })).toBe(true);
    expect(isEvmReceiptSuccess({ status: '0x0' })).toBe(false);
    expect(isEvmReceiptSuccess(null)).toBe(false);

    let calls = 0;
    const pendingThenMined = async () => {
      calls += 1;
      return calls < 3 ? null : { status: '0x1', blockNumber: '0x5' };
    };
    const receipt = await waitForEvmReceipt({ getReceipt: pendingThenMined, txHash: '0xabc', timeoutMs: 10000, sleep: async () => {} });
    expect(receipt).toEqual({ status: '0x1', blockNumber: '0x5' });
    expect(calls).toBe(3);

    await expect(
      waitForEvmReceipt({ getReceipt: async () => ({ status: '0x0', blockNumber: '0x6' }), txHash: '0xdef', timeoutMs: 1000, sleep: async () => {} })
    ).rejects.toBeInstanceOf(EvmTransferError);
  });
});

describe('EVM transfer · MPC 外部分片签名', () => {
  function mpcSignerFrom(keyHex, overrideAddress = TEST_ADDRESS) {
    const signingKey = new ethers.SigningKey(keyHex);
    const signDigest = vi.fn(async (digest) => {
      const sig = signingKey.sign(digest);
      return { r: sig.r, s: sig.s, yParity: sig.yParity };
    });
    return {
      signer: createMpcEvmSigner({ ethers, address: overrideAddress, signDigest }),
      signDigest
    };
  }

  it('对未签名哈希签名后可复原发送地址并序列化交易', async () => {
    const { signer, signDigest } = mpcSignerFrom(TEST_PK);
    const provider = makeProvider({ feeData: { maxFeePerGas: 20n * GWEI, maxPriorityFeePerGas: 2n * GWEI } });

    const out = await sendEvmTransfer({
      ethers, chainKey: 'base', chainId: 8453, fromAddress: TEST_ADDRESS, to: RECIPIENT, value: '42',
      signer, bufferBps: 12500,
      runWithProvider: async (task) => task(provider),
      getReceipt: makeReceiptPoller()
    });

    expect(signDigest).toHaveBeenCalledTimes(1);
    expect(signDigest.mock.calls[0][0]).toHaveLength(32);
    const parsed = ethers.Transaction.from(provider.state.broadcastCalls[0]);
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(Number(parsed.chainId)).toBe(8453);
    expect(parsed.gasLimit).toBe(26250n); // 21000 * 1.25
    expect(out.txHash).toBe(parsed.hash);
  });

  it('外部签名恢复出的地址与发送地址不一致时抛错（不广播）', async () => {
    const otherKey = `0x${'11'.repeat(32)}`;
    const { signer } = mpcSignerFrom(otherKey, TEST_ADDRESS);
    const provider = makeProvider();

    await expect(
      sendEvmTransfer({
        ethers, chainKey: 'eth', chainId: 1, fromAddress: TEST_ADDRESS, to: RECIPIENT, value: '1',
        signer, runWithProvider: async (task) => task(provider), getReceipt: makeReceiptPoller()
      })
    ).rejects.toMatchObject({ code: 'EVM_SIGNER_MISMATCH' });
    expect(provider.state.broadcastCalls).toHaveLength(0);
  });
});
