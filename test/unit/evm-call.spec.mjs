import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  EvmTransferError
} from '../../src/chains/evm/transfer.mjs';
import {
  EVM_ZERO_RESET_APPROVE_TOKENS,
  encodeErc20ApproveData,
  planEvmApproval
} from '../../src/chains/evm/call.mjs';
import {
  executeEvmContractCallOnChain,
  executeEvmStepsOnChain,
  mapEvmSendError
} from '../../src/domain/send/evm-call.mjs';
import { createEvmSignerCapability } from '../../src/chains/evm/signer.mjs';
import { createEvmCallAdapter } from '../../src/chains/evm/adapter.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

// 公开测试向量私钥（以太坊文档用 0x46 重复），对应地址 0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F。
const TEST_PK = '0x4646464646464646464646464646464646464646464646464646464646464646';
const TEST_ADDRESS = '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F';
const ROUTER = '0x3535353535353535353535353535353535353535';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const GWEI = 1000000000n;
const EXPLORER = 'https://etherscan.io/tx/';
const BSC_EXPLORER = 'https://bscscan.com/tx/';
const EVM_CHAIN_BY_ID = {
  1: { chainKey: 'eth', chainId: 1, explorerBase: EXPLORER },
  56: { chainKey: 'bsc', chainId: 56, explorerBase: BSC_EXPLORER }
};

function makeProvider(overrides = {}) {
  const allowances = overrides.allowances || [0n];
  const state = {
    broadcasts: [],
    estimates: [],
    allowanceQueries: [],
    allowanceCursor: 0,
    nonce: overrides.nonce !== undefined ? overrides.nonce : 7
  };
  const provider = {
    state,
    async getNetwork() { return { chainId: 1n, name: 'eth' }; },
    async getBlockNumber() { return 1; },
    async call(tx) {
      state.allowanceQueries.push(tx);
      const idx = Math.min(state.allowanceCursor, allowances.length - 1);
      state.allowanceCursor += 1;
      return `0x${BigInt(allowances[idx]).toString(16).padStart(64, '0')}`;
    },
    async getTransactionCount() {
      const nonce = state.nonce;
      state.nonce += 1;
      return nonce;
    },
    async getFeeData() {
      return overrides.feeData || { maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 2n * GWEI };
    },
    async estimateGas(tx) {
      state.estimates.push(tx);
      return overrides.estimate !== undefined ? overrides.estimate : 65000n;
    },
    async broadcastTransaction(raw) {
      state.broadcasts.push(raw);
      return { hash: ethers.keccak256(raw) };
    }
  };
  return provider;
}

function receiptFor(provider, { revertPrefix = null, timeout = false } = {}) {
  return async (txHash) => {
    if (timeout) return null;
    const raw = provider.state.broadcasts.find((item) => ethers.keccak256(item) === txHash);
    const parsed = raw ? ethers.Transaction.from(raw) : null;
    const reverted = Boolean(revertPrefix && parsed && String(parsed.data).startsWith(revertPrefix));
    return { status: reverted ? '0x0' : '0x1', blockNumber: '0x10' };
  };
}

// Chains 边界解析不透明签名能力：Domain 只接收注入的适配器（不含 wallet / 私钥 / ethers）。
function capability(wallet, extra = {}) {
  return createEvmSignerCapability({ wallet, ethers, ...extra });
}

function adapterFor(provider, cap, extra = {}) {
  return createEvmCallAdapter({
    ethers,
    capability: cap,
    chainKey: 'eth',
    chainId: 1,
    explorerBase: EXPLORER,
    runWithProvider: async (task) => task(provider),
    getReceipt: receiptFor(provider),
    ...extra
  });
}

function callDeps(provider, wallet, capExtra = {}, adapterExtra = {}) {
  return { adapter: adapterFor(provider, capability(wallet, capExtra), adapterExtra) };
}

function parsedBroadcast(provider, index = 0) {
  return ethers.Transaction.from(provider.state.broadcasts[index]);
}

// Domain 只依赖端口：用一个不含 ethers / RPC / signer 的 stub adapter 证明编排可注入。
function stubAdapter({ mode = 'local', allowances = [5n, 100n], plan } = {}) {
  const calls = [];
  let allowanceCursor = 0;
  const approvalPlan = plan || {
    steps: [
      { to: USDT, data: '0xapprove0', purpose: 'approve-reset' },
      { to: USDT, data: '0xapprove1', purpose: 'approve' }
    ],
    required: 100n
  };
  const adapter = {
    chain: 'eth',
    chainId: 1,
    explorerBase: EXPLORER,
    mode,
    fromAddress: TEST_ADDRESS,
    bufferBps: mode === 'mpc' ? 12500 : 12000,
    buffers: { localEstimateBps: 12000, mpcEstimateBps: 12500, approvalLocalBps: 10000, approvalMpcBps: 12500 },
    error: (code, message, extra) => Object.assign(new Error(message || code), { code }, extra),
    validateAddress: (address) => /^0x[0-9a-fA-F]{40}$/.test(String(address)),
    isNativeToken: () => false,
    encodeTransferData: () => '0x',
    needsApproval: ({ approvalToken, spender, approvalAmount }) => Boolean(approvalToken && spender && approvalAmount),
    readAllowance: async () => allowances[Math.min(allowanceCursor++, allowances.length - 1)],
    planApproval: () => approvalPlan,
    sendCall: async (params) => {
      calls.push(params);
      const txHash = `0x${String(calls.length).padStart(64, '0')}`;
      return { txHash, explorerUrl: `${EXPLORER}${txHash}`, receipt: { status: '0x1' } };
    },
    sendTransfer: async () => ({ txHash: '0xtransfer', explorerUrl: '', receipt: { status: '0x1' } }),
    sendSteps: async ({ steps }) => {
      steps.forEach((step) => calls.push({ ...step, batch: true }));
      return { results: steps.map((step) => ({ txHash: '0xbatch', purpose: step.purpose || null })), last: { txHash: '0xbatch' } };
    }
  };
  return { adapter, calls };
}

describe('Chains · EVM approve 计划', () => {
  it('额度足够时不生成步骤；USDT 非 0 额度先归零；普通代币只授权一次', () => {
    expect(planEvmApproval({ ethers, tokenAddress: USDC, spender: ROUTER, amountRaw: '100', currentAllowance: 100n }))
      .toMatchObject({ needed: false, steps: [] });

    const usdtPlan = planEvmApproval({ ethers, tokenAddress: USDT, spender: ROUTER, amountRaw: '100', currentAllowance: 5n });
    expect(usdtPlan.needed).toBe(true);
    expect(usdtPlan.steps.map((step) => step.purpose)).toEqual(['approve-reset', 'approve']);
    expect(BigInt(`0x${usdtPlan.steps[0].data.slice(-64)}`)).toBe(0n);
    expect(BigInt(`0x${usdtPlan.steps[1].data.slice(-64)}`)).toBe(100n);
    expect(EVM_ZERO_RESET_APPROVE_TOKENS).toContain(USDT.toLowerCase());

    const usdcPlan = planEvmApproval({ ethers, tokenAddress: USDC, spender: ROUTER, amountRaw: '100', currentAllowance: 5n });
    expect(usdcPlan.steps.map((step) => step.purpose)).toEqual(['approve']);
  });

  it('拒绝非法 spender / 非正额度，不生成假授权', () => {
    expect(() => encodeErc20ApproveData({ ethers, spender: '0x1234', amountRaw: '1' }))
      .toThrowError(expect.objectContaining({ code: 'EVM_SPENDER_INVALID' }));
    expect(() => planEvmApproval({ ethers, tokenAddress: USDC, spender: ROUTER, amountRaw: '0', currentAllowance: 0n }))
      .toThrowError(expect.objectContaining({ code: 'EVM_APPROVAL_AMOUNT_TOO_SMALL' }));
  });
});

describe('Chains · EVM 发送适配器（注入端口）', () => {
  it('适配器只暴露非敏感端口，不含 wallet / ethers / privateKey / signer', () => {
    const provider = makeProvider();
    const adapter = adapterFor(provider, capability({ evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK }, { mode: 'local' }));
    expect(adapter.mode).toBe('local');
    expect(adapter.fromAddress).toBe(TEST_ADDRESS);
    expect(adapter.chain).toBe('eth');
    expect(adapter.chainId).toBe(1);
    expect(Object.keys(adapter).sort()).toEqual([
      'bufferBps', 'buffers', 'chain', 'chainId', 'encodeTransferData', 'error', 'explorerBase',
      'fromAddress', 'isNativeToken', 'mode', 'needsApproval', 'planApproval', 'readAllowance',
      'sendCall', 'sendSteps', 'sendTransfer', 'validateAddress'
    ]);
    expect('wallet' in adapter).toBe(false);
    expect('ethers' in adapter).toBe(false);
    expect('signer' in adapter).toBe(false);
    expect(Object.keys(adapter).some((key) => /privatekey/i.test(key))).toBe(false);
    expect(JSON.stringify(adapter)).not.toContain(TEST_PK.slice(2));
    expect(adapter.buffers).toEqual({
      localEstimateBps: 12000,
      mpcEstimateBps: 12500,
      approvalLocalBps: 10000,
      approvalMpcBps: 12500
    });
  });

  it('Domain 只通过注入端口编排：stub adapter 无 ethers/RPC 也能完成 approve → 主调用', async () => {
    const { adapter, calls } = stubAdapter();
    const out = await executeEvmContractCallOnChain({
      adapter,
      to: ROUTER,
      data: '0xdeadbeef',
      approvalToken: USDT,
      spender: ROUTER,
      approvalAmount: '100'
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ to: USDT, data: '0xapprove0', bufferBps: 10000 });
    expect(calls[1]).toMatchObject({ to: USDT, data: '0xapprove1', bufferBps: 10000 });
    expect(calls[2]).toMatchObject({ to: ROUTER, data: '0xdeadbeef', bufferBps: 12000 });
    expect(out.txHash).toBe('0x0000000000000000000000000000000000000000000000000000000000000003');
    expect(out.approvalTxHashes).toEqual([
      '0x0000000000000000000000000000000000000000000000000000000000000001',
      '0x0000000000000000000000000000000000000000000000000000000000000002'
    ]);
    expect(out.mode).toBe('local');
  });

  it('MPC 适配器：授权步骤使用 MPC 缓冲，主调用沿用适配器 bufferBps', async () => {
    const { adapter, calls } = stubAdapter({ mode: 'mpc' });
    await executeEvmContractCallOnChain({
      adapter,
      to: ROUTER,
      data: '0xfeed',
      approvalToken: USDC,
      spender: ROUTER,
      approvalAmount: '100'
    });
    expect(calls[0].bufferBps).toBe(12500);
    expect(calls[1].bufferBps).toBe(12500);
  });
});

describe('Domain · EVM 通用发送（真实签名 + mock RPC）', () => {
  it('任意 calldata：本地私钥签名，from/to/data/gas/txHash 全部来自真实交易', async () => {
    const provider = makeProvider();
    const out = await executeEvmContractCallOnChain({
      ...callDeps(provider, { evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK }, { mode: 'local' }),
      to: ROUTER,
      data: '0x12345678',
      value: '0'
    });

    expect(provider.state.broadcasts).toHaveLength(1);
    const parsed = parsedBroadcast(provider);
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(parsed.to).toBe(ROUTER);
    expect(parsed.data).toBe('0x12345678');
    expect(parsed.value).toBe(0n);
    expect(parsed.gasLimit).toBe(78000n); // 65000 × 1.2
    expect(out.txHash).toBe(parsed.hash);
    expect(out.txHash).toBe(ethers.keccak256(provider.state.broadcasts[0]));
    expect(out.explorerUrl).toBe(`${EXPLORER}${out.txHash}`);
    expect(out.mode).toBe('local');
    expect(out.receipt.status).toBe('0x1');
    // 私钥只存在于 Chains 签名流程内：Domain 入参/返回结果不得携带私钥。
    expect(JSON.stringify(out)).not.toContain(TEST_PK.slice(2));
  });

  it('Chains 边界返回的 opaque capability 不含钱包/私钥，只暴露 address 与 signTransaction', () => {
    const cap = capability({ evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK }, { mode: 'local' });
    expect(cap.mode).toBe('local');
    expect(cap.fromAddress).toBe(TEST_ADDRESS);
    expect(Object.keys(cap).sort()).toEqual(['bufferBps', 'fromAddress', 'mode', 'signer']);
    expect('wallet' in cap).toBe(false);
    expect('evmPrivateKey' in cap).toBe(false);
    expect(Object.keys(cap.signer).sort()).toEqual(['address', 'signTransaction']);
    expect(JSON.stringify(cap)).not.toContain(TEST_PK.slice(2));
  });

  it('Domain 缺少注入适配器时拒绝（EVM_SIGNER_REQUIRED），不广播也不伪造', async () => {
    const provider = makeProvider();
    await expect(
      executeEvmContractCallOnChain({
        to: ROUTER,
        data: '0x1234'
      })
    ).rejects.toMatchObject({ code: 'EVM_SIGNER_REQUIRED' });
    expect(provider.state.broadcasts).toHaveLength(0);
  });

  it('适配器端口不完整时拒绝（EVM_ADAPTER_INVALID），不发交易', async () => {
    const { adapter } = stubAdapter();
    const broken = { ...adapter, readAllowance: undefined };
    await expect(
      executeEvmContractCallOnChain({ adapter: broken, to: ROUTER, data: '0x1234' })
    ).rejects.toMatchObject({ code: 'EVM_ADAPTER_INVALID' });
  });

  it('approve → 主调用严格按顺序执行，归零与额度都真实广播，nonce 递增', async () => {
    // 第一次读 allowance = 5（需要授权），approve 回执后再读 = 100（已生效）。
    const provider = makeProvider({ allowances: [5n, 100n] });
    const out = await executeEvmContractCallOnChain({
      ...callDeps(provider, { evmAddress: TEST_ADDRESS, evmPrivateKey: TEST_PK }, { mode: 'local' }),
      to: ROUTER,
      data: '0xabcdef01',
      approvalToken: USDT,
      spender: ROUTER,
      approvalAmount: '100'
    });

    expect(provider.state.broadcasts).toHaveLength(3);
    const [resetTx, approveTx, mainTx] = [0, 1, 2].map((i) => parsedBroadcast(provider, i));
    expect(resetTx.to).toBe(USDT);
    expect(resetTx.data.startsWith('0x095ea7b3')).toBe(true);
    expect(BigInt(`0x${resetTx.data.slice(-64)}`)).toBe(0n);
    expect(approveTx.to).toBe(USDT);
    expect(BigInt(`0x${approveTx.data.slice(-64)}`)).toBe(100n);
    expect(mainTx.to).toBe(ROUTER);
    expect(mainTx.data).toBe('0xabcdef01');
    expect([resetTx.nonce, approveTx.nonce, mainTx.nonce]).toEqual([7, 8, 9]);
    // 授权步骤沿用旧层：本地路径不放大（65000），主调用 1.2 倍。
    expect([resetTx.gasLimit, approveTx.gasLimit, mainTx.gasLimit]).toEqual([65000n, 65000n, 78000n]);
    expect(out.approvalTxHashes).toHaveLength(2);
    expect(out.txHash).toBe(mainTx.hash);
    expect(provider.state.allowanceQueries).toHaveLength(2);
  });

  it('allowance 已足够时跳过授权，只广播主调用', async () => {
    const provider = makeProvider({ allowances: [1000n] });
    const out = await executeEvmContractCallOnChain({
      ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }),
      to: ROUTER,
      data: '0xdeadbeef',
      approvalToken: USDC,
      spender: ROUTER,
      approvalAmount: '100'
    });
    expect(provider.state.broadcasts).toHaveLength(1);
    expect(out.approvalTxHashes).toEqual([]);
    expect(parsedBroadcast(provider).data).toBe('0xdeadbeef');
  });

  it('MPC 路径：requestMpcSignature 只收到 32 字节 unsignedHash / path / domainId，不含钱包与 EVM 私钥', async () => {
    const signingKey = new ethers.SigningKey(TEST_PK);
    const localKey = `0x${'11'.repeat(32)}`;
    // WalletConnect 场景：钱包同时带本地私钥，但 mode='mpc' 必须走 MPC，且回调不得收到钱包或私钥。
    const wallet = { mpcEvmAddress: TEST_ADDRESS, evmPrivateKey: localKey };
    const requestMpcSignature = vi.fn(async ({ payloadHash32Bytes, path }) => {
      const sig = signingKey.sign(payloadHash32Bytes);
      return {
        mpcSignature: {
          big_r: { affine_point: `04${sig.r.slice(2)}` },
          s: { scalar: sig.s.slice(2) },
          recovery_id: sig.yParity
        },
        path
      };
    });
    const provider = makeProvider();
    const out = await executeEvmContractCallOnChain({
      ...callDeps(provider, wallet, { mode: 'mpc', requestMpcSignature }),
      to: ROUTER,
      data: '0x55667788',
      value: '1'
    });

    expect(requestMpcSignature).toHaveBeenCalledTimes(1);
    const req = requestMpcSignature.mock.calls[0][0];
    expect(Object.keys(req).sort()).toEqual(['domainId', 'path', 'payloadHash32Bytes']);
    expect('wallet' in req).toBe(false);
    expect(JSON.stringify(req)).not.toContain('11'.repeat(32));
    expect(req.path).toBe('ethereum-1');
    expect(req.domainId).toBe(0);
    expect(req.payloadHash32Bytes).toHaveLength(32);

    const parsed = parsedBroadcast(provider);
    expect(parsed.from).toBe(TEST_ADDRESS);
    expect(parsed.to).toBe(ROUTER);
    expect(parsed.data).toBe('0x55667788');
    expect(parsed.gasLimit).toBe(81250n); // 65000 × 1.25
    expect(ethers.hexlify(req.payloadHash32Bytes)).toBe(parsed.unsignedHash);
    expect(out.mode).toBe('mpc');
    expect(out.txHash).toBe(parsed.hash);
    expect(JSON.stringify(out)).not.toContain(localKey.slice(2));
  });

  it('MPC 路径显式 gasPrice 时沿用旧 override 语义（type 0 + 1.2 倍 gas + 调用方下限）', async () => {
    const signingKey = new ethers.SigningKey(TEST_PK);
    const requestMpcSignature = vi.fn(async ({ payloadHash32Bytes }) => {
      const sig = signingKey.sign(payloadHash32Bytes);
      return {
        mpcSignature: {
          big_r: { affine_point: `04${sig.r.slice(2)}` },
          s: { scalar: sig.s.slice(2) },
          recovery_id: sig.yParity
        }
      };
    });
    const provider = makeProvider();
    await executeEvmContractCallOnChain({
      ...callDeps(provider, { mpcEvmAddress: TEST_ADDRESS }, { mode: 'mpc', requestMpcSignature }),
      to: ROUTER,
      data: '0x99',
      gasPriceWei: String(1500000000n),
      gasLimit: '90000'
    });

    const parsed = parsedBroadcast(provider);
    expect(parsed.type).toBe(0);
    expect(parsed.gasPrice).toBe(1500000000n);
    expect(parsed.gasLimit).toBe(90000n);
  });

  it('主调用 revert：抛 EVM_TX_REVERTED（带 txHash + stage=main），不重试不伪造成功', async () => {
    const provider = makeProvider();
    let caught = null;
    try {
      await executeEvmContractCallOnChain({
        ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }, {
          getReceipt: async () => ({ status: '0x0', blockNumber: '0x10' })
        }),
        to: ROUTER,
        data: '0x1234'
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ code: 'EVM_TX_REVERTED', stage: 'main' });
    expect(caught.txHash).toBe(parsedBroadcast(provider).hash);
    expect(provider.state.broadcasts).toHaveLength(1);
  });

  it('回执超时：抛 EVM_RECEIPT_TIMEOUT（带已广播 txHash），不会静默成功', async () => {
    const provider = makeProvider();
    await expect(
      executeEvmContractCallOnChain({
        ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }, {
          getReceipt: async () => null,
          timeoutMs: 0
        }),
        to: ROUTER,
        data: '0x1234'
      })
    ).rejects.toMatchObject({ code: 'EVM_RECEIPT_TIMEOUT', stage: 'main' });
    expect(provider.state.broadcasts).toHaveLength(1);
  });

  it('授权回执成功但额度仍未生效：抛 EVM_APPROVAL_NOT_EFFECTIVE 且不广播主调用', async () => {
    const provider = makeProvider({ allowances: [5n, 5n] });
    await expect(
      executeEvmContractCallOnChain({
        ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }),
        to: ROUTER,
        data: '0x1234',
        approvalToken: USDC,
        spender: ROUTER,
        approvalAmount: '100'
      })
    ).rejects.toMatchObject({
      code: 'EVM_APPROVAL_NOT_EFFECTIVE',
      stage: 'approval',
      requiredAllowance: '100',
      actualAllowance: '5'
    });
    expect(provider.state.broadcasts).toHaveLength(1);
  });

  it('批量步骤按顺序执行，返回最后一步结果与全部步骤；中途 revert 立即中断并标记 stepIndex', async () => {
    const provider = makeProvider();
    const out = await executeEvmStepsOnChain({
      ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }),
      steps: [
        { chainId: 1, to: ROUTER, data: '0xaaaa' },
        { chainId: 1, to: ROUTER, data: '0xbbbb', gasLimit: '70000' }
      ]
    });
    expect(provider.state.broadcasts).toHaveLength(2);
    expect(parsedBroadcast(provider, 0).data).toBe('0xaaaa');
    expect(parsedBroadcast(provider, 1).data).toBe('0xbbbb');
    expect(out.steps).toHaveLength(2);
    expect(out.txHash).toBe(parsedBroadcast(provider, 1).hash);

    const revertProvider = makeProvider();
    await expect(
      executeEvmStepsOnChain({
        ...callDeps(revertProvider, { evmPrivateKey: TEST_PK }, { mode: 'local' }, {
          getReceipt: receiptFor(revertProvider, { revertPrefix: '0xbbbb' })
        }),
        steps: [
          { chainId: 1, to: ROUTER, data: '0xaaaa' },
          { chainId: 1, to: ROUTER, data: '0xbbbb' },
          { chainId: 1, to: ROUTER, data: '0xcccc' }
        ]
      })
    ).rejects.toMatchObject({ code: 'EVM_TX_REVERTED', stepIndex: 1 });
    expect(revertProvider.state.broadcasts).toHaveLength(2);
  });

  it('跨链 batch：每一步的 RPC 执行器 / 回执查询都绑定其解析后的链，而不是初始链', async () => {
    const ethProvider = makeProvider();
    const bscProvider = makeProvider({ nonce: 3 });
    const adapter = createEvmCallAdapter({
      ethers,
      capability: capability({ evmPrivateKey: TEST_PK }, { mode: 'local' }),
      chainKey: 'eth',
      chainId: 1,
      explorerBase: EXPLORER,
      runWithProvider: async (task) => task(ethProvider),
      getReceipt: receiptFor(ethProvider)
    });
    const out = await executeEvmStepsOnChain({
      adapter,
      steps: [
        { chainId: 1, to: ROUTER, data: '0xaaaa' },
        { chainId: 56, to: ROUTER, data: '0xbbbb' }
      ],
      resolveChain: (cid) => EVM_CHAIN_BY_ID[cid] || null,
      createChainDeps: (chain) => (chain.chainKey === 'bsc'
        ? { runWithProvider: async (task) => task(bscProvider), getReceipt: receiptFor(bscProvider) }
        : { runWithProvider: async (task) => task(ethProvider), getReceipt: receiptFor(ethProvider) })
    });

    // 关键回归：第二笔绝不能落到初始链（eth）的 RPC 上。
    expect(ethProvider.state.broadcasts).toHaveLength(1);
    expect(bscProvider.state.broadcasts).toHaveLength(1);
    const ethTx = ethers.Transaction.from(ethProvider.state.broadcasts[0]);
    const bscTx = ethers.Transaction.from(bscProvider.state.broadcasts[0]);
    expect(ethTx.chainId).toBe(1n);
    expect(ethTx.data).toBe('0xaaaa');
    expect(bscTx.chainId).toBe(56n);
    expect(bscTx.data).toBe('0xbbbb');
    expect(out.steps[0].explorerUrl.startsWith(EXPLORER)).toBe(true);
    expect(out.steps[1].explorerUrl.startsWith(BSC_EXPLORER)).toBe(true);
    expect(out.txHash).toBe(bscTx.hash);
  });

  it('跨链 batch 缺少按链 RPC 工厂时显式拒绝（EVM_CROSS_CHAIN_BATCH_UNSUPPORTED），一笔都不广播', async () => {
    const provider = makeProvider();
    await expect(
      executeEvmStepsOnChain({
        ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }),
        steps: [
          { chainId: 1, to: ROUTER, data: '0xaaaa' },
          { chainId: 56, to: ROUTER, data: '0xbbbb' }
        ]
      })
    ).rejects.toMatchObject({ code: 'EVM_CROSS_CHAIN_BATCH_UNSUPPORTED' });
    expect(provider.state.broadcasts).toHaveLength(0);
  });

  it('显式但不支持的 step chainId（resolver 返回 null）在任何 RPC/广播前 fail closed，一笔都不广播', async () => {
    const provider = makeProvider();
    const factoryCalls = [];
    await expect(
      executeEvmStepsOnChain({
        ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }),
        steps: [
          { chainId: 424242, to: ROUTER, data: '0xdead' },
          { chainId: 1, to: ROUTER, data: '0xbeef' }
        ],
        resolveChain: (cid) => EVM_CHAIN_BY_ID[cid] || null,
        createChainDeps: (chain) => {
          factoryCalls.push(chain.chainKey);
          return { runWithProvider: async (task) => task(provider), getReceipt: receiptFor(provider) };
        }
      })
    ).rejects.toMatchObject({ code: 'EVM_UNSUPPORTED_CHAIN', stepIndex: 0, chainId: 424242 });
    expect(provider.state.broadcasts).toHaveLength(0);
    expect(provider.state.estimates).toHaveLength(0);
    expect(factoryCalls).toHaveLength(0);
  });

  it('显式 chainId 等于初始链时仍正常发送（同链继承不受 fail-closed 影响）', async () => {
    const provider = makeProvider();
    const out = await executeEvmStepsOnChain({
      ...callDeps(provider, { evmPrivateKey: TEST_PK }, { mode: 'local' }),
      steps: [{ chainId: 1, to: ROUTER, data: '0xcafe' }],
      resolveChain: (cid) => EVM_CHAIN_BY_ID[cid] || null,
      createChainDeps: () => ({ runWithProvider: async (task) => task(provider), getReceipt: receiptFor(provider) })
    });
    expect(provider.state.broadcasts).toHaveLength(1);
    expect(ethers.Transaction.from(provider.state.broadcasts[0]).chainId).toBe(1n);
    expect(out.txHash).toBe(ethers.keccak256(provider.state.broadcasts[0]));
  });
});

describe('Domain · EVM 错误文案映射（t 由旧层注入）', () => {
  it('授权/主调用失败映射为中文与英文，保留 code/txHash/stage', () => {
    const approvalErr = new EvmTransferError('EVM_TX_REVERTED', 'On-chain transaction reverted', {
      txHash: '0xabc',
      stage: 'approval'
    });
    const zh = mapEvmSendError(approvalErr, (zhText) => zhText);
    expect(zh.message).toContain('授权交易执行失败');
    expect(zh.message).toContain('0xabc');
    expect(zh.code).toBe('EVM_TX_REVERTED');
    expect(zh.txHash).toBe('0xabc');
    expect(zh.stage).toBe('approval');

    const mainErr = new EvmTransferError('EVM_RECEIPT_TIMEOUT', 'timeout', { txHash: '0xdef', stage: 'main' });
    const en = mapEvmSendError(mainErr, (_zhText, enText) => enText);
    expect(en.message).toContain('timed out');
    expect(en.message).toContain('0xdef');

    const unknown = new Error('network unreachable');
    expect(mapEvmSendError(unknown, (zhText) => zhText)).toBe(unknown);
  });
});
