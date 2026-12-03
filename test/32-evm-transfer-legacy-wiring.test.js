'use strict';

/**
 * C2-EVM-02 真实接线测试：`contracts.executeEvmTransfer` 必须把构建/签名/广播交给
 * Chains 适配器（经 Domain 包装），并保留显式旧路径兜底。
 * 用真实 ethers 签名 + mocked JSON-RPC（不触网），断言广播出的原始交易字段。
 */

const {
  test,
  assert,
  chainContracts,
  state,
  TEST_MNEMONIC,
  withMockedFetch,
  withMockedStorage
} = require('./helpers.js');

const ethers = require('../ethers.umd.min.js');
const bundle = require('../src/app-bundle.js');
bundle.installContractsDomainPorts({ getEthers: () => ethers });

function patchSendPort(name, nextOrWrapper) {
  const prevPorts = bundle.getContractsDomainPorts();
  const prevSend = prevPorts && prevPorts.send ? prevPorts.send : {};
  const original = prevSend[name];
  const nextFn = typeof nextOrWrapper === 'function' ? nextOrWrapper(original) : nextOrWrapper;
  bundle.registerContractsDomainPorts({
    ...prevPorts,
    send: { ...prevSend, [name]: nextFn }
  });
  return {
    original,
    restore: () => bundle.registerContractsDomainPorts(prevPorts)
  };
}

const USDC_ARB = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const RECIPIENT = `0x${'22'.repeat(20)}`;
// 仅用于在测试中模拟 NEAR MPC 的 secp256k1 签名（MPC 密钥在 v1.signer 合约内，本测试用等价私钥产出真实签名）。
const MPC_SIGNER_KEY = `0x${'7a'.repeat(32)}`;

const SECP256K1_P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;

function secpModPow(base, exp, mod) {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

// NEAR v1.signer 返回 big_r.affine_point = 04||X_R||Y_R；用真实 R 点（由 r 与 yParity 复原）构造该形状。
function secp256k1AffinePointHex(rHex, yParity) {
  const x = BigInt(rHex);
  const alpha = (secpModPow(x, 3n, SECP256K1_P) + 7n) % SECP256K1_P;
  let y = secpModPow(alpha, (SECP256K1_P + 1n) / 4n, SECP256K1_P);
  if (secpModPow(y, 2n, SECP256K1_P) !== alpha) throw new Error('invalid R x-coordinate');
  if (Number(y & 1n) !== (Number(yParity) & 1)) y = SECP256K1_P - y;
  return `0x04${x.toString(16).padStart(64, '0')}${y.toString(16).padStart(64, '0')}`;
}

function makeRpcHandler(onRawTx) {
  const receipt = (hash) => ({ transactionHash: hash, blockNumber: '0x10', status: '0x1' });
  const block = {
    hash: `0x${'1'.repeat(64)}`,
    parentHash: `0x${'0'.repeat(64)}`,
    number: '0x10',
    timestamp: '0x67000000',
    nonce: '0x0000000000000000',
    difficulty: '0x0',
    gasLimit: '0x1c9c380',
    gasUsed: '0x0',
    miner: `0x${'0'.repeat(40)}`,
    extraData: '0x',
    baseFeePerGas: '0x5f5e100',
    transactions: []
  };
  const handle = (payload) => {
    const method = payload && payload.method;
    const id = payload && payload.id;
    if (method === 'eth_getTransactionCount') return { jsonrpc: '2.0', id, result: '0x1' };
    if (method === 'eth_estimateGas') return { jsonrpc: '2.0', id, result: '0xfde8' }; // 65,000
    if (method === 'eth_gasPrice') return { jsonrpc: '2.0', id, result: '0x5f5e100' }; // 1 gwei
    if (method === 'eth_maxPriorityFeePerGas') return { jsonrpc: '2.0', id, result: '0x0' };
    if (method === 'eth_feeHistory') return { jsonrpc: '2.0', id, result: { oldestBlock: '0xf', baseFeePerGas: ['0x5f5e100'], gasUsedRatio: [0.1] } };
    if (method === 'eth_getBlockByNumber') return { jsonrpc: '2.0', id, result: block };
    if (method === 'eth_sendRawTransaction') {
      if (onRawTx) onRawTx(payload.params[0]);
      return { jsonrpc: '2.0', id, result: ethers.keccak256(payload.params[0]) };
    }
    if (method === 'eth_getTransactionReceipt') return { jsonrpc: '2.0', id, result: receipt(payload.params[0]) };
    return { jsonrpc: '2.0', id, result: '0x1' };
  };
  return async (_url, opts) => {
    const raw = typeof opts?.body === 'string' ? opts.body : Buffer.from(opts?.body || '{}').toString('utf8');
    const parsed = JSON.parse(raw);
    const body = Array.isArray(parsed) ? parsed.map(handle) : handle(parsed);
    // 用真实 Response（ethers 的 FetchRequest 需要 headers.forEach / arrayBuffer）
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };
}

async function makeLocalWallet() {
  const w = state.normalizeWalletRecord({ id: 'w_evm_transfer', name: 'EvmTransfer', mnemonic: TEST_MNEMONIC });
  await chainContracts.ensureWalletSigningKeysAsync(w);
  const derived = ethers.HDNodeWallet.fromPhrase(TEST_MNEMONIC);
  w.evmAddress = derived.address;
  w.evmPrivateKey = derived.privateKey;
  w.evmSignMode = 'local';
  w.nativeBalances.arb = 0.001;
  return w;
}

function transferParams(w) {
  return {
    wallet: w,
    chainKey: 'arb',
    toAddress: RECIPIENT,
    amount: 10,
    decimals: 6,
    tokenContract: USDC_ARB,
    tokenBalance: 50
  };
}

test('C2-EVM-02: 旧 executeEvmTransfer 经 Domain 端口桥接到 Chains，广播字段与金额/代币一致', async () => {
  const bridgeCalls = [];
  const patched = patchSendPort('executeEvmTransferOnChain', (originalBridge) => {
    assert.equal(typeof originalBridge, 'function', 'Domain send 端口必须暴露真实桥接函数');
    return async (args) => {
      bridgeCalls.push(args);
      return originalBridge(args);
    };
  });

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const w = await makeLocalWallet();
      let sentRawTx = null;
      await withMockedFetch(makeRpcHandler((raw) => { sentRawTx = raw; }), async () => {
        const res = await chainContracts.executeEvmTransfer(transferParams(w));
        assert.ok(res && res.txHash, '必须返回真实 txHash');
        assert.ok(sentRawTx, '必须真实广播签名后的原始交易');
        assert.equal(res.txHash, ethers.keccak256(sentRawTx), 'txHash 必须来自真实广播的原始交易');
        assert.ok(res.receipt && String(res.receipt.status).toLowerCase() === '0x1', '必须带回成功回执');
      });

      assert.equal(bridgeCalls.length, 1, '旧层必须走 Chains 桥接，而不是旧签名函数');
      const bridgeArgs = bridgeCalls[0];
      const adapter = bridgeArgs.adapter;
      assert.equal(typeof adapter, 'object', 'Domain 必须只接收注入的 EVM 发送适配器');
      assert.equal(adapter.chain, 'arb');
      assert.equal(adapter.chainId, 42161, 'chainId 必须来自真实链配置');
      assert.equal(adapter.fromAddress, w.evmAddress);
      assert.equal(adapter.mode, 'local', 'auto 已在 Chains 边界解析为实际签名模式');
      assert.equal(bridgeArgs.tokenContract, USDC_ARB);
      assert.equal(bridgeArgs.amountRaw, '10000000', '10 USDC(6位) 必须换算为最小单位');
      assert.equal(bridgeArgs.toAddress, RECIPIENT);
      // 私钥边界：Domain 入参只能是注入适配器，不含 wallet / 私钥 / MPC 回调 / ethers / signer。
      assert.equal('wallet' in bridgeArgs, false, 'Domain 不得接收 wallet 对象');
      assert.equal('evmPrivateKey' in bridgeArgs, false, 'Domain 不得接收 EVM 私钥字段');
      assert.equal('requestMpcSignature' in bridgeArgs, false, 'MPC 回调绑定留在 Chains/旧层闭包');
      assert.equal('ethers' in bridgeArgs, false, 'ethers 只在 Chains 适配器内部');
      assert.equal(typeof adapter.sendTransfer, 'function');
      assert.equal(typeof adapter.sendCall, 'function');
      assert.ok(
        !Object.keys(adapter).some((key) => /wallet|privatekey|signer|ethers/i.test(key)),
        'Domain 可见适配器不得暴露 wallet / 私钥 / signer / ethers'
      );
      assert.ok(!JSON.stringify({ mode: adapter.mode, fromAddress: adapter.fromAddress }).includes(w.evmPrivateKey.slice(2)));

      const parsed = ethers.Transaction.from(sentRawTx);
      assert.equal(parsed.from, w.evmAddress);
      assert.equal(parsed.to, USDC_ARB, 'ERC-20 转账目标必须是代币合约');
      assert.equal(parsed.value, 0n);
      assert.ok(parsed.data.startsWith('0xa9059cbb'), 'data 必须是 transfer(address,uint256)');
      assert.equal(parsed.gasLimit, 78000n, '估算 65,000 × 1.2 必须保持 78,000（行为不回退）');
      assert.equal(parsed.maxPriorityFeePerGas, 0n, '真实的 0 priority fee 不能被替换');
    });
  } finally {
    patched.restore();
  }
});

test('C2-EVM-02: 桥接不可用时显式回退旧签名路径，行为与 Chains 路径一致（gas/priority 不变）', async () => {
  const patched = patchSendPort('executeEvmTransferOnChain', undefined);

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const w = await makeLocalWallet();
      let sentRawTx = null;
      await withMockedFetch(makeRpcHandler((raw) => { sentRawTx = raw; }), async () => {
        const res = await chainContracts.executeEvmTransfer(transferParams(w));
        assert.ok(res && res.txHash, '回退路径仍必须返回真实 txHash');
        assert.ok(sentRawTx, '回退路径必须真实广播');
        assert.equal(res.txHash, ethers.keccak256(sentRawTx));
      });
      const parsed = ethers.Transaction.from(sentRawTx);
      assert.equal(parsed.to, USDC_ARB);
      assert.equal(parsed.gasLimit, 78000n);
      assert.equal(parsed.maxPriorityFeePerGas, 0n);
    });
  } finally {
    patched.restore();
  }
});

test('C2-EVM-FIX-01: MPC 钱包（无本地私钥）经桥接注入 requestMpcSignature，用真实签名广播', async () => {
  const mpcSigner = new ethers.Wallet(MPC_SIGNER_KEY);

  const bridgeCalls = [];
  const patched = patchSendPort('executeEvmTransferOnChain', (originalBridge) => async (args) => {
    bridgeCalls.push(args);
    return originalBridge(args);
  });

  // 模拟 NEAR v1.signer 的返回形状：big_r.affine_point = 04||X||Y，s.scalar 为裸 hex，recovery_id 为 yParity。
  const originalMpcRequest = chainContracts.requestNearMpcChainSignature;
  const mpcCalls = [];
  chainContracts.requestNearMpcChainSignature = async (req) => {
    mpcCalls.push(req);
    const sig = mpcSigner.signingKey.sign(req.payloadHash32Bytes);
    return {
      mpcSignature: {
        big_r: { affine_point: secp256k1AffinePointHex(sig.r, sig.yParity) },
        s: { scalar: sig.s.replace(/^0x/i, '') },
        recovery_id: sig.yParity
      }
    };
  };

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const nearId = 'nexus-mpc-wiring.near';
      const w = state.normalizeWalletRecord({
        id: 'w_evm_mpc_transfer',
        name: 'EvmMpcTransfer',
        nearNamedAccount: nearId,
        nearAddress: nearId,
        nearPublicKey: 'ed25519:11111111111111111111111111111111',
        nearPrivateKey: 'ed25519:22222222222222222222222222222222'
      });
      assert.ok(w, 'MPC 钱包记录必须可归一化');
      // 真实缓存钱包形态：MPC 地址与派生来源缓存一致，ensureWalletSigningKeysAsync 不再重写地址。
      w.nativeBalances.arb = 0.05;
      w.mpcEvmAddress = mpcSigner.address;
      w.evmAddress = mpcSigner.address;
      w.solAddress = 'MpcSolCachedAddress1111111111111111111111111';
      w.solPublicKey = w.solAddress;
      w._mpcDerivedForNearId = w.nearNamedAccount || w.nearAddress;
      delete w.evmPrivateKey;
      delete w.legacyEvmMnemonic;

      let sentRawTx = null;
      await withMockedFetch(makeRpcHandler((raw) => { sentRawTx = raw; }), async () => {
        const res = await chainContracts.executeEvmTransfer({
          wallet: w,
          chainKey: 'arb',
          toAddress: RECIPIENT,
          amount: 0.001
        });

        assert.equal(w.evmPrivateKey, undefined, '本用例必须走 MPC 路径（无本地私钥）');
        assert.ok(res && res.txHash, 'MPC 路径必须返回真实 txHash');
        assert.ok(sentRawTx, 'MPC 路径必须真实广播签名后的原始交易');
        assert.equal(res.txHash, ethers.keccak256(sentRawTx), 'txHash 必须来自真实广播的原始交易');
        assert.ok(res.receipt && String(res.receipt.status).toLowerCase() === '0x1', '必须带回成功回执');
      });

      assert.equal(bridgeCalls.length, 1, '旧层必须走 Chains 桥接');
      const bridgeArgs = bridgeCalls[0];
      // 签名能力与发送适配器在 Chains 边界解析，Domain 只收 adapter；MPC 钱包绑定留在旧层闭包。
      assert.equal('wallet' in bridgeArgs, false, 'Domain 不得接收 wallet 对象');
      assert.equal('requestMpcSignature' in bridgeArgs, false, 'MPC 回调不进 Domain');
      assert.equal(bridgeArgs.adapter.fromAddress, w.mpcEvmAddress);
      assert.equal(bridgeArgs.adapter.mode, 'mpc');
      assert.equal(typeof bridgeArgs.adapter.sendTransfer, 'function');
      assert.equal(bridgeArgs.adapter.chainId, 42161);
      assert.equal(bridgeArgs.amountRaw, '1000000000000000', '0.001 ETH 必须换算为 18 位最小单位');

      assert.equal(mpcCalls.length, 1, 'MPC 签名必须真实发起且只发起一次');
      assert.equal(mpcCalls[0].wallet, w);
      assert.equal(mpcCalls[0].path, 'ethereum-1');
      assert.equal(mpcCalls[0].domainId, 0);
      assert.ok(mpcCalls[0].payloadHash32Bytes instanceof Uint8Array, '待签摘要必须是 32 字节原始哈希');
      assert.equal(mpcCalls[0].payloadHash32Bytes.length, 32);

      const parsed = ethers.Transaction.from(sentRawTx);
      assert.equal(parsed.from, mpcSigner.address, '广播交易 from 必须是 MPC EVM 地址');
      assert.equal(parsed.from.toLowerCase(), w.mpcEvmAddress.toLowerCase());
      assert.equal(parsed.to, RECIPIENT, '原生转账目标必须是收款地址');
      assert.equal(parsed.value, ethers.parseEther('0.001'));
      assert.equal(parsed.chainId, 42161n);
      assert.equal(parsed.gasLimit, 81250n, 'MPC 路径 gas 估算 65,000 × 1.25 必须保持 81,250');
      assert.equal(parsed.maxPriorityFeePerGas, 0n, '真实的 0 priority fee 不能被替换');
      assert.equal(
        ethers.hexlify(mpcCalls[0].payloadHash32Bytes),
        parsed.unsignedHash,
        'MPC 签名的摘要必须正是被广播交易的 unsignedHash'
      );
    });
  } finally {
    chainContracts.requestNearMpcChainSignature = originalMpcRequest;
    patched.restore();
  }
});

test('C2-EVM-02: Chains 抛出的 revert 必须冒泡给调用方，不静默成功', async () => {
  const patched = patchSendPort('executeEvmTransferOnChain', () => async () => {
    const err = new Error('On-chain transaction reverted');
    err.code = 'EVM_TX_REVERTED';
    throw err;
  });

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const w = await makeLocalWallet();
      let broadcastCount = 0;
      await withMockedFetch(makeRpcHandler(() => { broadcastCount += 1; }), async () => {
        await assert.rejects(
          () => chainContracts.executeEvmTransfer(transferParams(w)),
          (err) => err && err.code === 'EVM_TX_REVERTED'
        );
      });
      assert.equal(broadcastCount, 0, 'revert 情况下不应有二次广播');
    });
  } finally {
    patched.restore();
  }
});
