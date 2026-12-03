'use strict';

/**
 * C2-EVM-ADAPTER-01 真实接线测试：Swap/Staking/DApp/Earn 共用的 EVM 发送入口
 * `contracts.sendEvmContractCall` 必须把签名方式选择、approve 顺序、广播交给
 * Domain 用例（executeEvmContractCallOnChain / executeEvmStepsOnChain）。
 * 用真实 ethers 签名 + mocked JSON-RPC（不触网），断言广播出的原始交易；
 * 桥接缺失时必须显式回退旧实现并 console.warn 留痕。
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

const ROUTER = '0x3535353535353535353535353535353535353535';
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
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

function secp256k1AffinePointHex(rHex, yParity) {
  const x = BigInt(rHex);
  const alpha = (secpModPow(x, 3n, SECP256K1_P) + 7n) % SECP256K1_P;
  let y = secpModPow(alpha, (SECP256K1_P + 1n) / 4n, SECP256K1_P);
  if (secpModPow(y, 2n, SECP256K1_P) !== alpha) throw new Error('invalid R x-coordinate');
  if (Number(y & 1n) !== (Number(yParity) & 1)) y = SECP256K1_P - y;
  return `0x04${x.toString(16).padStart(64, '0')}${y.toString(16).padStart(64, '0')}`;
}

function makeRpcHandler({ onRawTx, allowance } = {}) {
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
    if (method === 'eth_call') {
      const value = typeof allowance === 'function' ? allowance() : (allowance || 0n);
      return { jsonrpc: '2.0', id, result: `0x${BigInt(value).toString(16).padStart(64, '0')}` };
    }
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
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };
}

async function makeLocalWallet(id = 'w_evm_call') {
  const w = state.normalizeWalletRecord({ id, name: 'EvmCall', mnemonic: TEST_MNEMONIC });
  await chainContracts.ensureWalletSigningKeysAsync(w);
  const derived = ethers.HDNodeWallet.fromPhrase(TEST_MNEMONIC);
  w.evmAddress = derived.address;
  w.evmPrivateKey = derived.privateKey;
  w.evmSignMode = 'local';
  w.nativeBalances.eth = 0.05;
  return w;
}

function withPatchedBridge(name, wrapper, fn) {
  const prevPorts = bundle.getContractsDomainPorts();
  const prevSend = prevPorts && prevPorts.send ? prevPorts.send : {};
  const original = prevSend[name];
  bundle.registerContractsDomainPorts({
    ...prevPorts,
    send: { ...prevSend, [name]: wrapper(original) }
  });
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      bundle.registerContractsDomainPorts(prevPorts);
    });
}

test('C2-EVM-ADAPTER-01: sendEvmContractCall 经 Framework 桥接到 Domain（任意 calldata，真实广播）', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = await makeLocalWallet();
    const calls = [];
    await withPatchedBridge(
      'executeEvmContractCallOnChain',
      (original) => async (args) => {
        calls.push(args);
        return original(args);
      },
      async () => {
        let rawTx = null;
        await withMockedFetch(makeRpcHandler({ onRawTx: (raw) => { rawTx = raw; } }), async () => {
          const res = await chainContracts.sendEvmContractCall({
            wallet: w,
            chainKey: 'eth',
            to: ROUTER,
            data: '0xdeadbeef',
            value: '0'
          });
          assert.ok(res && res.txHash, '必须返回真实 txHash');
          assert.ok(rawTx, '必须真实广播签名后的原始交易');
          assert.equal(res.txHash, ethers.keccak256(rawTx));
          const parsed = ethers.Transaction.from(rawTx);
          assert.equal(parsed.from, w.evmAddress);
          assert.equal(parsed.to, ROUTER);
          assert.equal(parsed.data, '0xdeadbeef');
          assert.equal(parsed.value, 0n);
          assert.equal(parsed.gasLimit, 78000n, '本地路径 gas 估算 65,000 × 1.2 必须保持');
          assert.equal(parsed.maxPriorityFeePerGas, 0n, '真实的 0 priority fee 不能被替换');
        });
        assert.equal(calls.length, 1, '旧层必须走 Domain 桥接，而不是旧签名实现');
        const args = calls[0];
        const adapter = args.adapter;
        assert.equal(typeof adapter, 'object', 'Domain 必须只接收注入适配器');
        assert.equal(adapter.mode, 'local', 'auto 已在 Chains 边界解析为 local');
        assert.equal(adapter.chain, 'eth');
        assert.equal(adapter.chainId, 1);
        assert.equal(args.to, ROUTER);
        assert.equal(args.data, '0xdeadbeef');
        // 私钥边界：Domain 入参必须是注入适配器，不含 wallet / 私钥 / MPC 回调 / mpcPath / ethers。
        assert.equal('wallet' in args, false, 'Domain 不得接收 wallet 对象');
        assert.equal('evmPrivateKey' in args, false, 'Domain 不得接收 EVM 私钥字段');
        assert.equal('requestMpcSignature' in args, false, 'MPC 回调绑定留在旧层闭包，不进 Domain');
        assert.equal('mpcPath' in args, false, 'MPC path 属于 Chains 签名解析，不进 Domain');
        assert.equal('ethers' in args, false, 'ethers 只在 Chains 适配器内部');
        assert.equal(adapter.fromAddress, w.evmAddress);
        assert.equal(typeof adapter.sendCall, 'function');
        assert.equal(typeof adapter.sendSteps, 'function');
        assert.equal(typeof adapter.bufferBps, 'number');
        assert.ok(
          !Object.keys(adapter).some((key) => /wallet|privatekey|signer|ethers/i.test(key)),
          'Domain 可见适配器不得暴露 wallet / 私钥 / signer / ethers'
        );
        assert.ok(
          !JSON.stringify({ mode: adapter.mode, fromAddress: adapter.fromAddress }).includes(w.evmPrivateKey.slice(2)),
          'Domain 可见参数不得包含本地私钥'
        );
      }
    );
  });
});

test('C2-EVM-ADAPTER-01: USDT 归零授权 → 授权 → 主调用顺序与旧实现一致（3 笔真实广播）', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = await makeLocalWallet('w_evm_call_usdt');
    let approved = false;
    const datas = [];
    await withMockedFetch(
      makeRpcHandler({
        allowance: () => (approved ? 100n : 5n),
        onRawTx: (raw) => {
          const parsed = ethers.Transaction.from(raw);
          datas.push(parsed.data);
          if (parsed.data.startsWith('0x095ea7b3')) approved = true;
        }
      }),
      async () => {
        const res = await chainContracts.sendEvmContractCall({
          wallet: w,
          chainKey: 'eth',
          to: ROUTER,
          data: '0xcafebabe',
          approvalToken: USDT,
          spender: ROUTER,
          approvalAmount: '100'
        });
        assert.ok(res && res.txHash);
      }
    );
    assert.equal(datas.length, 3, '必须先归零、再授权、最后主调用');
    assert.ok(datas[0].startsWith('0x095ea7b3') && BigInt(`0x${datas[0].slice(-64)}`) === 0n, '第一笔必须是 approve(0)');
    assert.ok(datas[1].startsWith('0x095ea7b3') && BigInt(`0x${datas[1].slice(-64)}`) === 100n, '第二笔必须是 approve(100)');
    assert.equal(datas[2], '0xcafebabe', '最后一笔才是主调用 calldata');
  });
});

test('C2-EVM-ADAPTER-01: executeEvmRawSteps 整批交给 Domain 批处理，步骤顺序与哈希保真', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = await makeLocalWallet('w_evm_call_steps');
    const batchCalls = [];
    const datas = [];
    await withPatchedBridge(
      'executeEvmStepsOnChain',
      (original) => async (args) => {
        batchCalls.push(args);
        return original(args);
      },
      async () => {
        await withMockedFetch(
          makeRpcHandler({ onRawTx: (raw) => datas.push(ethers.Transaction.from(raw).data) }),
          async () => {
            const res = await chainContracts.executeEvmRawSteps({
              wallet: w,
              chainKey: 'eth',
              steps: [
                { to: ROUTER, data: '0x1111', value: '0', gasLimit: '70000' },
                { to: ROUTER, data: '0x2222', value: '0' }
              ]
            });
            assert.ok(res && res.txHash, '批量执行必须返回最后一步真实 txHash');
          }
        );
      }
    );
    assert.equal(batchCalls.length, 1, 'executeEvmRawSteps 必须整批走 Domain，而不是逐笔旧签名函数');
    assert.equal(batchCalls[0].steps.length, 2);
    assert.equal('wallet' in batchCalls[0], false, '批量步骤同样不得把 wallet 交给 Domain');
    assert.equal(typeof batchCalls[0].adapter.sendSteps, 'function');
    assert.equal(batchCalls[0].adapter.fromAddress, w.evmAddress);
    assert.deepEqual(datas, ['0x1111', '0x2222']);
  });
});

test('C2-EVM-ADAPTER-01: 跨链 batch 每一步发往其解析后的链 RPC（不得复用初始链）', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = await makeLocalWallet('w_evm_call_xchain');
    w.nativeBalances.bsc = 0.05;
    const base = makeRpcHandler();
    const sent = [];
    const handler = async (url, opts) => {
      const raw = typeof opts?.body === 'string' ? opts.body : Buffer.from(opts?.body || '{}').toString('utf8');
      const parsed = JSON.parse(raw);
      const requests = Array.isArray(parsed) ? parsed : [parsed];
      for (const req of requests) {
        if (req && req.method === 'eth_sendRawTransaction') {
          sent.push({ url: String((url && url.url) || url), rawTx: req.params[0] });
        }
      }
      return base(url, opts);
    };
    await withMockedFetch(handler, async () => {
      const res = await chainContracts.executeEvmRawSteps({
        wallet: w,
        chainKey: 'eth',
        steps: [
          { chainId: 1, to: ROUTER, data: '0x5151', value: '0' },
          { chainId: 56, to: ROUTER, data: '0x6262', value: '0' }
        ]
      });
      assert.ok(res && res.txHash, '批量执行必须返回最后一步真实 txHash');
    });
    assert.equal(sent.length, 2, '两笔步骤都必须真实广播');
    assert.ok(!/bsc/i.test(sent[0].url), `第一笔必须发往以太坊 RPC，实际: ${sent[0].url}`);
    assert.ok(/bsc/i.test(sent[1].url), `第二笔必须发往 BSC RPC，实际: ${sent[1].url}`);
    const tx0 = ethers.Transaction.from(sent[0].rawTx);
    const tx1 = ethers.Transaction.from(sent[1].rawTx);
    assert.equal(tx0.chainId, 1n);
    assert.equal(tx1.chainId, 56n);
    assert.equal(tx0.data, '0x5151');
    assert.equal(tx1.data, '0x6262');
  });
});

test('C2-EVM-ADAPTER-01: MPC 钱包经 delegate 注入 requestMpcSignature 并用真实签名广播', async () => {
  const mpcSigner = new ethers.Wallet(MPC_SIGNER_KEY);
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
      const nearId = 'nexus-evm-call-mpc.near';
      const w = state.normalizeWalletRecord({
        id: 'w_evm_call_mpc',
        name: 'EvmCallMpc',
        nearNamedAccount: nearId,
        nearAddress: nearId,
        nearPublicKey: 'ed25519:11111111111111111111111111111111',
        nearPrivateKey: 'ed25519:22222222222222222222222222222222'
      });
      w.nativeBalances.eth = 0.05;
      w.mpcEvmAddress = mpcSigner.address;
      w.evmAddress = mpcSigner.address;
      w.solAddress = 'MpcSolCachedAddress1111111111111111111111111';
      w.solPublicKey = w.solAddress;
      w._mpcDerivedForNearId = w.nearNamedAccount;
      delete w.evmPrivateKey;

      let rawTx = null;
      await withMockedFetch(makeRpcHandler({ onRawTx: (raw) => { rawTx = raw; } }), async () => {
        const res = await chainContracts.sendEvmMpcSignedTransaction({
          wallet: w,
          chainKey: 'eth',
          to: ROUTER,
          data: '0xfeedface',
          value: '0',
          path: 'ethereum-1'
        });
        assert.ok(res && res.txHash, 'MPC 路径必须返回真实 txHash');
        assert.equal(res.txHash, ethers.keccak256(rawTx));
      });

      assert.equal(mpcCalls.length, 1, 'MPC 签名必须真实发起且只发起一次');
      assert.equal(mpcCalls[0].wallet, w);
      assert.equal(mpcCalls[0].path, 'ethereum-1');
      assert.equal(mpcCalls[0].domainId, 0);
      assert.equal(mpcCalls[0].payloadHash32Bytes.length, 32);
      const parsed = ethers.Transaction.from(rawTx);
      assert.equal(parsed.from, mpcSigner.address);
      assert.equal(parsed.data, '0xfeedface');
      assert.equal(parsed.gasLimit, 81250n, 'MPC 路径 gas 估算 65,000 × 1.25 必须保持');
      assert.equal(ethers.hexlify(mpcCalls[0].payloadHash32Bytes), parsed.unsignedHash);
    });
  } finally {
    chainContracts.requestNearMpcChainSignature = originalMpcRequest;
  }
});

test('C2-EVM-ADAPTER-01: sendEvmContractCall 的 mode=mpc 不被本地私钥抢走（WalletConnect 既有语义）', async () => {
  const mpcSigner = new ethers.Wallet(MPC_SIGNER_KEY);
  const originalMpcRequest = chainContracts.requestNearMpcChainSignature;
  const shellReqs = [];
  chainContracts.requestNearMpcChainSignature = async (req) => {
    shellReqs.push(req);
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
      const w = await makeLocalWallet('w_evm_call_mode');
      w.mpcEvmAddress = mpcSigner.address;
      const calls = [];
      const bridgeMpcReqs = [];
      await withPatchedBridge(
        'executeEvmContractCallOnChain',
        (original) => async (args) => {
          calls.push(args);
          return original(args);
        },
        async () => withPatchedBridge(
          'createEvmSignerCapability',
          (original) => (factoryArgs) => {
            const injected = factoryArgs.requestMpcSignature;
            return original({
              ...factoryArgs,
              requestMpcSignature: async (req) => {
                bridgeMpcReqs.push(req);
                return injected(req);
              }
            });
          },
          async () => {
            let rawTx = null;
            await withMockedFetch(makeRpcHandler({ onRawTx: (raw) => { rawTx = raw; } }), async () => {
              const res = await chainContracts.sendEvmContractCall({
                wallet: w,
                mode: 'mpc',
                chainKey: 'eth',
                to: ROUTER,
                data: '0x01020304'
              });
              assert.ok(res && res.txHash);
              assert.equal(res.txHash, ethers.keccak256(rawTx));
            });
            assert.equal(calls[0].adapter.mode, 'mpc');
            assert.equal('wallet' in calls[0], false, 'Domain 入参不得包含 wallet');
            assert.equal('requestMpcSignature' in calls[0], false, 'Domain 入参不得包含 MPC 回调');
            assert.equal('ethers' in calls[0], false, 'ethers 只在 Chains 适配器内部');
            assert.ok(!JSON.stringify({ mode: calls[0].adapter.mode, fromAddress: calls[0].adapter.fromAddress }).includes(w.evmPrivateKey.slice(2)));
            assert.equal(ethers.Transaction.from(rawTx).from, mpcSigner.address, '显式 mode=mpc 时必须用 MPC 地址签名');
            // Chains 注入的 MPC 请求只含签名所需最小字段：钱包与 EVM 私钥由旧层绑定，绝不下传。
            assert.equal(bridgeMpcReqs.length, 1, 'MPC 签名请求必须只发起一次');
            assert.deepEqual(Object.keys(bridgeMpcReqs[0]).sort(), ['domainId', 'path', 'payloadHash32Bytes']);
            assert.equal('wallet' in bridgeMpcReqs[0], false, 'MPC 回调不得收到钱包对象');
            assert.ok(!JSON.stringify(bridgeMpcReqs[0]).includes(w.evmPrivateKey.slice(2)), 'MPC 回调上下文不得包含 EVM 私钥');
            // 旧层（090 requestNearMpcChainSignature）仍拿到钱包，保持原有 NEAR 自愈/签名行为。
            assert.equal(shellReqs[0].wallet, w);
          }
        )
      );
    });
  } finally {
    chainContracts.requestNearMpcChainSignature = originalMpcRequest;
  }
});

test('C2-EVM-ADAPTER-01: Domain 桥接缺失时显式回退旧实现并 console.warn 留痕（不得静默）', async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => { warnings.push(args.join(' ')); };
  try {
    await withPatchedBridge('executeEvmContractCallOnChain', () => undefined, async () => {
      await withMockedStorage({}, async () => {
        state.initState();
        const w = await makeLocalWallet('w_evm_call_legacy');
        let rawTx = null;
        await withMockedFetch(makeRpcHandler({ onRawTx: (raw) => { rawTx = raw; } }), async () => {
          const res = await chainContracts.sendEvmContractCall({
            wallet: w,
            chainKey: 'eth',
            to: ROUTER,
            data: '0xabcdef',
            value: '0'
          });
          assert.ok(res && res.txHash, '旧路径仍必须返回真实 txHash');
          assert.equal(res.txHash, ethers.keccak256(rawTx));
          const parsed = ethers.Transaction.from(rawTx);
          assert.equal(parsed.to, ROUTER);
          assert.equal(parsed.data, '0xabcdef');
          assert.equal(parsed.gasLimit, 78000n, '旧路径 gas 决策必须与迁移前一致');
        });
      });
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.ok(warnings.some((line) => line.includes('Chains bridge unavailable')), '回退旧路径必须留痕');
});

test('C2-EVM-ADAPTER-01: 未知 step chainId 真实路径 fail closed（EVM_UNSUPPORTED_CHAIN，零广播）', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = await makeLocalWallet('w_evm_call_unknown_chain');
    const sent = [];
    const handler = async (url, opts) => {
      const raw = typeof opts?.body === 'string' ? opts.body : Buffer.from(opts?.body || '{}').toString('utf8');
      const parsed = JSON.parse(raw);
      const requests = Array.isArray(parsed) ? parsed : [parsed];
      for (const req of requests) {
        if (req && req.method === 'eth_sendRawTransaction') sent.push({ url: String((url && url.url) || url), rawTx: req.params[0] });
      }
      return makeRpcHandler()(url, opts);
    };
    await withMockedFetch(handler, async () => {
      await assert.rejects(
        chainContracts.executeEvmRawSteps({
          wallet: w,
          chainKey: 'eth',
          steps: [
            { chainId: 1, to: ROUTER, data: '0x1111', value: '0' },
            { chainId: 424242, to: ROUTER, data: '0x2222', value: '0' }
          ]
        }),
        (err) => {
          assert.equal(err.code, 'EVM_UNSUPPORTED_CHAIN', `必须返回稳定错误码，实际: ${err.code}`);
          assert.equal(err.stepIndex, 1, '必须指出出错的步骤索引');
          return true;
        }
      );
    });
    assert.equal(sent.length, 0, `未知链步骤必须零广播（含前置步骤），实际广播 ${sent.length} 笔`);
  });
});
