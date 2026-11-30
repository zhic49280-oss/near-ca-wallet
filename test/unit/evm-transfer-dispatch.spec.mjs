import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { executeEvmTransferOnChain } from '../../src/domain/send/evm-transfer.mjs';
import { createEvmSignerCapability } from '../../src/chains/evm/signer.mjs';
import { createEvmCallAdapter } from '../../src/chains/evm/adapter.mjs';
import { createLegacyContractsAdapters } from '../../src/chains/legacy/contracts-adapter.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

const TEST_PK = '0x4646464646464646464646464646464646464646464646464646464646464646';
const TEST_ADDRESS = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F';
const RECIPIENT = '0x3535353535353535353535353535353535353535';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const GWEI = 1000000000n;

function makeProvider(overrides = {}) {
  const state = { broadcastCalls: [] };
  return {
    state,
    async getTransactionCount() { return overrides.nonce !== undefined ? overrides.nonce : 4; },
    async getFeeData() { return overrides.feeData || { maxFeePerGas: 20n * GWEI, maxPriorityFeePerGas: 1n * GWEI }; },
    async estimateGas() { return overrides.estimate !== undefined ? overrides.estimate : 65000n; },
    async broadcastTransaction(raw) {
      state.broadcastCalls.push(raw);
      return { hash: ethers.keccak256(raw) };
    }
  };
}

const minedReceipt = { status: '0x1', blockNumber: '0x9' };

// Chains 边界解析不透明签名能力并组装适配器：Domain 只接收 adapter（不含 wallet / 私钥 / ethers）。
function capability(wallet, extra = {}) {
  return createEvmSignerCapability({ wallet, ethers, ...extra });
}

function adapterFor(provider, cap, extra = {}) {
  return createEvmCallAdapter({
    ethers,
    capability: cap,
    chainKey: 'eth',
    chainId: 1,
    explorerBase: 'https://etherscan.io/tx/',
    runWithProvider: async (task) => task(provider),
    getReceipt: async () => minedReceipt,
    ...extra
  });
}

function transferDeps(provider, wallet, capExtra = {}, adapterExtra = {}) {
  return { adapter: adapterFor(provider, capability(wallet, capExtra), adapterExtra) };
}

describe('Domain · EVM 转账用例', () => {
  it('原生转账：本地私钥签名，金额按 wei 传入，to 为收款地址，data 0x', async () => {
    const provider = makeProvider();
    const out = await executeEvmTransferOnChain({
      ...transferDeps(provider, { evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK }),
      toAddress: RECIPIENT,
      amountRaw: '1500000000000000'
    });

    const parsed = ethers.Transaction.from(provider.state.broadcastCalls[0]);
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(parsed.to).toBe(RECIPIENT);
    expect(parsed.value).toBe(1500000000000000n);
    expect(parsed.data).toBe('0x');
    expect(parsed.gasLimit).toBe(78000n); // 65000 * 1.2（本地私钥路径 buffer 12%）
    expect(out.txHash).toBe(parsed.hash);
    expect(out.explorerUrl).toBe(`https://etherscan.io/tx/${out.txHash}`);
    expect(out.receipt).toEqual(minedReceipt);
  });

  it('ERC-20 转账：to 为代币合约，data 为 transfer calldata，value 0', async () => {
    const provider = makeProvider();
    await executeEvmTransferOnChain({
      ...transferDeps(provider, { evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK }),
      toAddress: RECIPIENT,
      amountRaw: '2500000',
      tokenContract: USDC
    });

    const parsed = ethers.Transaction.from(provider.state.broadcastCalls[0]);
    expect(parsed.to).toBe(USDC);
    expect(parsed.value).toBe(0n);
    expect(parsed.data).toBe(
      `0xa9059cbb000000000000000000000000${RECIPIENT.slice(2)}00000000000000000000000000000000000000000000000000000000002625a0`
    );
  });

  it('MPC 路径：走注入的 MPC 签名回调，gas 缓冲 12.5%，地址与签名者一致', async () => {
    const signingKey = new ethers.SigningKey(TEST_PK);
    const requestMpcSignature = vi.fn(async ({ payloadHash32Bytes, path }) => {
      const sig = signingKey.sign(payloadHash32Bytes);
      return {
        mpcSignature: {
          big_r: { affine_point: `0x04${sig.r.slice(2)}` },
          s: { scalar: sig.s.slice(2) },
          recovery_id: sig.yParity
        },
        path
      };
    });
    const provider = makeProvider();

    const out = await executeEvmTransferOnChain({
      ...transferDeps(provider, { mpcEvmAddress: TEST_ADDRESS }, { requestMpcSignature }),
      toAddress: RECIPIENT,
      amountRaw: '1000'
    });

    expect(requestMpcSignature).toHaveBeenCalledTimes(1);
    expect(requestMpcSignature.mock.calls[0][0].path).toBe('ethereum-1');
    expect(requestMpcSignature.mock.calls[0][0].payloadHash32Bytes).toHaveLength(32);
    const parsed = ethers.Transaction.from(provider.state.broadcastCalls[0]);
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(parsed.gasLimit).toBe(81250n); // 65000 * 1.25
    expect(out.txHash).toBe(parsed.hash);
  });

  it('MPC 回调返回无效签名时抛错，不广播', async () => {
    const provider = makeProvider();
    await expect(
      executeEvmTransferOnChain({
        ...transferDeps(provider, { mpcEvmAddress: TEST_ADDRESS }, { requestMpcSignature: async () => ({ mpcSignature: {} }) }),
        toAddress: RECIPIENT,
        amountRaw: '1000'
      })
    ).rejects.toMatchObject({ code: 'EVM_MPC_SIGNATURE_INVALID' });
    expect(provider.state.broadcastCalls).toHaveLength(0);
  });

  it('没有私钥也没有 MPC 回调时拒绝执行（不伪造签名）', async () => {
    const provider = makeProvider();
    // Chains 边界解析签名能力时就必须拒绝：Domain 根本不会收到 wallet 或半成品适配器。
    expect(() => capability({ evmAddress: TEST_ADDRESS }))
      .toThrowError(expect.objectContaining({ code: 'EVM_SIGNER_REQUIRED' }));
    await expect(
      executeEvmTransferOnChain({
        toAddress: RECIPIENT,
        amountRaw: '1000'
      })
    ).rejects.toMatchObject({ code: 'EVM_SIGNER_REQUIRED' });
    expect(provider.state.broadcastCalls).toHaveLength(0);
  });

  it('Domain 入参只有适配器：不含 wallet / evmPrivateKey / ethers / signer', async () => {
    const provider = makeProvider();
    const deps = transferDeps(provider, { evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK });
    const adapter = deps.adapter;
    expect('wallet' in adapter).toBe(false);
    expect('evmPrivateKey' in adapter).toBe(false);
    expect('ethers' in adapter).toBe(false);
    expect('signer' in adapter).toBe(false);
    expect(JSON.stringify({ deps })).not.toContain(TEST_PK.slice(2));
    const out = await executeEvmTransferOnChain({
      adapter,
      toAddress: RECIPIENT,
      amountRaw: '1000'
    });
    expect(out.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('本地私钥路径以私钥派生地址为准（忽略钱包记录里的其他地址，保持旧行为）', async () => {
    const provider = makeProvider();
    await executeEvmTransferOnChain({
      ...transferDeps(provider, {
        evmAddress: `0x${'11'.repeat(20)}`,
        mpcEvmAddress: `0x${'22'.repeat(20)}`,
        evmPrivateKey: TEST_PK
      }),
      toAddress: RECIPIENT,
      amountRaw: '1000'
    });
    const parsed = ethers.Transaction.from(provider.state.broadcastCalls[0]);
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(parsed.to).toBe(RECIPIENT);
  });
});

describe('Chains · legacy contracts-adapter EVM 派发一致性', () => {
  function makeContracts(provider) {
    return {
      // 桩：模拟旧 executeEvmTransfer 的职责（金额人类可读 → 最小单位），执行体已换成 Chains 适配器。
      executeEvmTransfer: vi.fn(async (params) =>
        executeEvmTransferOnChain({
          ...transferDeps(provider, { evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK }),
          toAddress: params.toAddress,
          amountRaw: ethers.parseUnits(String(params.amount), 18).toString(),
          tokenContract: params.tokenContract,
          gasPriceWei: params.gasPriceWei,
          gasLimit: params.gasLimit
        })
      )
    };
  }

  it('适配器返回 { txHash, tag:"EVM", fee:null, netSent:null }，txHash 来自真实签名广播', async () => {
    const provider = makeProvider();
    const contracts = makeContracts(provider);
    const adapters = createLegacyContractsAdapters(contracts);

    const result = await adapters.evm.sendTransfer({
      asset: { blockchain: 'base', contractAddress: null, decimals: 18, symbol: 'ETH' },
      wallet: { evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK },
      toAddress: RECIPIENT,
      exactAmt: '0.5',
      avail: 1,
      isNativeGas: true,
      gasBuf: 0.0001,
      gasMeta: { gasLimit: 21000 }
    });

    expect(contracts.executeEvmTransfer).toHaveBeenCalledTimes(1);
    const parsed = ethers.Transaction.from(provider.state.broadcastCalls[0]);
    expect(result).toEqual({ txHash: parsed.hash, tag: 'EVM', fee: null, netSent: null });
    expect(result.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('非 EVM 资产交给 evm 适配器时报 mismatch，不触发任何转账', async () => {
    const provider = makeProvider();
    const contracts = makeContracts(provider);
    const adapters = createLegacyContractsAdapters(contracts);

    await expect(
      adapters.evm.sendTransfer({
        asset: { blockchain: 'near', symbol: 'NEAR' },
        wallet: {},
        toAddress: RECIPIENT,
        exactAmt: '1'
      })
    ).rejects.toMatchObject({ code: 'CHAIN_ADAPTER_MISMATCH' });
    expect(contracts.executeEvmTransfer).not.toHaveBeenCalled();
  });
});
