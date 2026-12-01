// Chains 层 · EVM 交易组装：chainId / nonce 校验 + 连续两笔交易 nonce 递增（真实签名后回读字段）。
// 依赖全部注入（provider / 回执查询），签名用真实本地私钥，不伪造哈希。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  buildEvmTxRequest,
  createLocalEvmSigner,
  sendEvmTransfer
} from '../../src/chains/evm/transfer.mjs';
import { normalizeEvmChainId } from '../../src/chains/evm/chain-config.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

const TEST_PK = '0x4646464646464646464646464646464646464646464646464646464646464646';
const TEST_ADDRESS = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F';
const RECIPIENT = '0x3535353535353535353535353535353535353535';
const GWEI = 1000000000n;

function makeProvider(startNonce) {
  const state = { nonces: [], broadcasts: [] };
  return {
    state,
    async getTransactionCount() {
      // 真实节点按 pending 返回「已用 nonce 数」：每广播一笔就 +1
      state.nonces.push(startNonce + state.broadcasts.length);
      return startNonce + state.broadcasts.length;
    },
    async getFeeData() {
      return { maxFeePerGas: 20n * GWEI, maxPriorityFeePerGas: GWEI };
    },
    async estimateGas() {
      return 21000n;
    },
    async broadcastTransaction(raw) {
      state.broadcasts.push(raw);
      return { hash: ethers.keccak256(raw) };
    }
  };
}

const okReceipt = async () => ({ status: '0x1', blockNumber: '0x10' });

describe('EVM 交易组装 · chainId 与 nonce 校验', () => {
  it('缺少 chainId / nonce / gasLimit 时必须拒绝（不构建半成品交易）', () => {
    expect(() => buildEvmTxRequest({ nonce: 1, gasLimit: 21000n })).toThrowError(
      expect.objectContaining({ code: 'EVM_CHAIN_CONFIG_MISSING' })
    );
    expect(() => buildEvmTxRequest({ chainId: 8453, gasLimit: 21000n })).toThrowError(
      expect.objectContaining({ code: 'EVM_NONCE_UNAVAILABLE' })
    );
    expect(() => buildEvmTxRequest({ chainId: 8453, nonce: 1 })).toThrowError(
      expect.objectContaining({ code: 'EVM_GAS_LIMIT_MISSING' })
    );
  });

  it('normalizeEvmChainId 只接受正整数 / 十进制串 / 0x 十六进制', () => {
    expect(normalizeEvmChainId(8453)).toBe(8453);
    expect(normalizeEvmChainId('8453')).toBe(8453);
    expect(normalizeEvmChainId('0x2105')).toBe(8453);
    for (const bad of [0, -1, 'abc', '0x', '', null, undefined, 1.5]) {
      expect(normalizeEvmChainId(bad)).toBeNull();
    }
  });
});

describe('EVM 交易组装 · 连续转账 nonce 递增且字段真实（签名后回读）', () => {
  it('两笔连续转账 nonce 7 → 8，chainId / to / value 与入参一致', async () => {
    const provider = makeProvider(7);
    const signer = createLocalEvmSigner({ ethers, privateKey: TEST_PK });
    expect(signer.address).toBe(TEST_ADDRESS);
    const runWithProvider = async (task) => task(provider);

    const first = await sendEvmTransfer({
      ethers,
      chainKey: 'base',
      chainId: 8453,
      explorerBase: 'https://basescan.org/tx/',
      fromAddress: TEST_ADDRESS,
      to: RECIPIENT,
      value: '1000',
      gasLimit: 21000n,
      signer,
      runWithProvider,
      getReceipt: okReceipt
    });
    const second = await sendEvmTransfer({
      ethers,
      chainKey: 'base',
      chainId: 8453,
      explorerBase: 'https://basescan.org/tx/',
      fromAddress: TEST_ADDRESS,
      to: RECIPIENT,
      value: '2000',
      gasLimit: 21000n,
      signer,
      runWithProvider,
      getReceipt: okReceipt
    });

    expect(provider.state.nonces).toEqual([7, 8]);
    expect(first.explorerUrl).toBe(`https://basescan.org/tx/${first.txHash}`);
    expect(second.txHash).not.toBe(first.txHash);

    const decodedFirst = ethers.Transaction.from(provider.state.broadcasts[0]);
    const decodedSecond = ethers.Transaction.from(provider.state.broadcasts[1]);
    expect(decodedFirst.nonce).toBe(7);
    expect(decodedSecond.nonce).toBe(8);
    expect(decodedFirst.chainId).toBe(8453n);
    expect(decodedFirst.to.toLowerCase()).toBe(RECIPIENT);
    expect(decodedFirst.value).toBe(1000n);
    expect(decodedSecond.value).toBe(2000n);
    // 真实签名：from 复原为本地私钥地址
    expect(decodedFirst.from.toLowerCase()).toBe(TEST_ADDRESS.toLowerCase());
  });

  it('工厂给出的 nonce 与签名内容必须一致（不被 fake provider 的错值带偏）', async () => {
    const provider = makeProvider(0);
    const signer = createLocalEvmSigner({ ethers, privateKey: TEST_PK });
    await sendEvmTransfer({
      ethers,
      chainKey: 'eth',
      chainId: 1,
      explorerBase: 'https://etherscan.io/tx/',
      fromAddress: TEST_ADDRESS,
      to: RECIPIENT,
      value: '1',
      gasLimit: 21000n,
      signer,
      runWithProvider: async (task) => task(provider),
      getReceipt: okReceipt
    });
    const decoded = ethers.Transaction.from(provider.state.broadcasts[0]);
    expect(decoded.nonce).toBe(0);
    expect(decoded.chainId).toBe(1n);
  });
});
