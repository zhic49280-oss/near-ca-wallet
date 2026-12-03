'use strict';

/**
 * C2-SOL-01 真实接线测试：`contracts.executeSolanaNativeTransfer / executeSolanaSplTransfer`
 * 必须把构建/签名/广播交给 Chains 适配器（经 Domain 包装），并用 mocked JSON-RPC 断言真实签名交易内容。
 * 不触网、不伪造签名：签名由钱包真实 solPrivateSeedHex 产出，再用公钥独立验证。
 */

const {
  test,
  assert,
  nodeCrypto,
  cryptoEngine,
  chainContracts,
  state,
  TEST_MNEMONIC,
  jsonResponse,
  withMockedFetch,
  withMockedStorage
} = require('./helpers.js');

const bundle = require('../src/app-bundle.js');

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

const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function b58decode(value) {
  let num = 0n;
  for (const ch of String(value)) num = num * 58n + BigInt(BASE58_ALPHABET.indexOf(ch));
  const body = num === 0n ? Buffer.alloc(0) : Buffer.from(num.toString(16).padStart(64, '0'), 'hex');
  const zeros = String(value).length - String(value).replace(/^1+/, '').length;
  return Buffer.concat([Buffer.alloc(zeros), body]);
}

function compactU16(bytes, offset = 0) {
  let value = 0;
  let shift = 0;
  let pos = offset;
  for (;;) {
    const el = bytes[pos];
    pos += 1;
    value |= (el & 0x7f) << shift;
    if ((el & 0x80) === 0) break;
    shift += 7;
  }
  return { value, length: pos - offset };
}

function parseSignedTx(base64Tx) {
  const bytes = Buffer.from(base64Tx, 'base64');
  const numSigs = compactU16(bytes, 0);
  const sigStart = numSigs.length;
  const signatures = [];
  for (let i = 0; i < numSigs.value; i += 1) {
    signatures.push(bytes.subarray(sigStart + i * 64, sigStart + (i + 1) * 64));
  }
  const message = bytes.subarray(sigStart + numSigs.value * 64);
  const header = [...message.subarray(0, 3)];
  let pos = 3;
  const keyCount = compactU16(message, pos);
  pos += keyCount.length;
  const keys = [];
  for (let i = 0; i < keyCount.value; i += 1) {
    keys.push(base58Encode(message.subarray(pos + i * 32, pos + (i + 1) * 32)));
  }
  pos += keyCount.value * 32;
  const blockhash = base58Encode(message.subarray(pos, pos + 32));
  pos += 32;
  const ixCount = compactU16(message, pos);
  pos += ixCount.length;
  const instructions = [];
  for (let i = 0; i < ixCount.value; i += 1) {
    const programIdIndex = message[pos];
    pos += 1;
    const accountCount = compactU16(message, pos);
    pos += accountCount.length;
    const accountIndices = [...message.subarray(pos, pos + accountCount.value)];
    pos += accountCount.value;
    const dataLen = compactU16(message, pos);
    pos += dataLen.length;
    const data = [...message.subarray(pos, pos + dataLen.value)];
    pos += dataLen.value;
    instructions.push({ programIdIndex, accountIndices, data });
  }
  return { bytes, numSigs: numSigs.value, signatures, message, header, keys, blockhash, instructions };
}

function base58Encode(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros += 1;
  let num = 0n;
  for (let i = zeros; i < bytes.length; i += 1) num = (num << 8n) | BigInt(bytes[i]);
  let out = '';
  while (num > 0n) {
    out = BASE58_ALPHABET[Number(num % 58n)] + out;
    num /= 58n;
  }
  return '1'.repeat(zeros) + out;
}

function verifyEd25519(rawPubkeyBytes, message, signature) {
  const publicKey = nodeCrypto.createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(rawPubkeyBytes)]),
    format: 'der',
    type: 'spki'
  });
  return nodeCrypto.verify(null, Buffer.from(message), publicKey, Buffer.from(signature));
}

function makeSolanaRpcHandler({ onRawTx, destAtaExists = false } = {}) {
  const body = (payload) => {
    const method = payload && payload.method;
    const id = payload && payload.id;
    if (method === 'getLatestBlockhash') return { jsonrpc: '2.0', id, result: { value: { blockhash: BLOCKHASH } } };
    if (method === 'sendTransaction') {
      if (onRawTx) onRawTx(payload.params[0]);
      return { jsonrpc: '2.0', id, result: '5LegacyWiringSig1111111111111111111111111111111111111111111111111' };
    }
    if (method === 'getSignatureStatuses') {
      return { jsonrpc: '2.0', id, result: { value: [{ confirmationStatus: 'confirmed', err: null }] } };
    }
    if (method === 'getAccountInfo') {
      const address = payload.params[0];
      if (address === USDC_MINT) {
        return { jsonrpc: '2.0', id, result: { value: { owner: TOKEN_PROGRAM, data: { parsed: { info: { decimals: 6 } } } } } };
      }
      return { jsonrpc: '2.0', id, result: { value: destAtaExists ? { owner: TOKEN_PROGRAM } : null } };
    }
    if (method === 'getTokenAccountsByOwner') return { jsonrpc: '2.0', id, result: { value: [] } };
    return { jsonrpc: '2.0', id, result: null };
  };
  return async (_url, opts) => {
    const raw = typeof opts?.body === 'string' ? opts.body : Buffer.from(opts?.body || '{}').toString('utf8');
    const parsed = JSON.parse(raw);
    const out = Array.isArray(parsed) ? parsed.map(body) : body(parsed);
    return jsonResponse(out);
  };
}

async function makeSolWallet(overrides = {}) {
  const sol = await cryptoEngine.deriveSolanaFromSeedAsync(TEST_MNEMONIC, 0);
  const w = {
    id: `w_sol_${Math.random().toString(36).slice(2, 8)}`,
    name: 'SolWiring',
    solAddress: sol.solAddress,
    solPublicKey: sol.solPublicKey,
    solPrivateSeedHex: sol.solPrivateSeedHex,
    nativeBalances: { sol: 1 },
    splBalances: { [USDC_MINT]: 100 }
  };
  assert.ok(w.solAddress, '钱包必须有派生 Solana 地址');
  assert.ok(w.solPrivateSeedHex, '钱包必须有派生 Solana 私钥 seed');
  return Object.assign(w, overrides);
}

test('C2-SOL-01: 旧 executeSolanaNativeTransfer 经 Domain 端口桥接，签名可被公钥验证且 txHash 来自真实广播', async () => {
  const bridgeCalls = [];
  const patched = patchSendPort('executeSolanaNativeTransferOnChain', (originalBridge) => {
    assert.equal(typeof originalBridge, 'function', 'Domain send 端口必须暴露真实桥接函数');
    return async (args) => {
      bridgeCalls.push(args);
      return originalBridge(args);
    };
  });

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const w = await makeSolWallet();
      const DEST = '3JF3sEqM796hk5WFqA6EtmEwJQ9quALszsfJyvXNQKy3';
      let sentRawTx = null;
      await withMockedFetch(makeSolanaRpcHandler({ onRawTx: (raw) => { sentRawTx = raw; } }), async () => {
        const res = await chainContracts.executeSolanaNativeTransfer({
          wallet: w,
          toAddress: DEST,
          amountSol: 0.01,
          gasBuffer: 0.00001
        });
        assert.ok(res && res.txHash, '必须返回真实 txHash');
        assert.equal(res.txHash, '5LegacyWiringSig1111111111111111111111111111111111111111111111111');
        assert.equal(res.explorerUrl, `https://solscan.io/tx/${res.txHash}`);
        assert.ok(sentRawTx, '必须真实广播签名后的交易');
      });

      assert.equal(bridgeCalls.length, 1, '旧层必须走 Chains 桥接，而不是旧的自建交易代码');
      const bridgeArgs = bridgeCalls[0];
      assert.equal(bridgeArgs.wallet, w);
      assert.equal(typeof bridgeArgs.runRpc, 'function', '桥接必须注入真实 RPC 执行器');
      assert.equal(typeof bridgeArgs.cryptoEngine.ed25519SignAsync, 'function', '桥接必须注入真实 Ed25519 签名引擎');
      assert.equal(typeof bridgeArgs.requestMpcSignature, 'function', '桥接必须注入 NEAR MPC 签名回调');
      assert.equal(typeof bridgeArgs.validateBalance, 'function', '桥接必须注入旧层余额校验（先校验后发请求）');

      const tx = parseSignedTx(sentRawTx);
      assert.equal(tx.numSigs, 1);
      assert.equal(tx.keys[0], w.solAddress, 'fee payer 必须是钱包 Solana 地址');
      assert.equal(tx.keys[1], DEST, '第二个账户必须是收款地址');
      assert.equal(tx.blockhash, BLOCKHASH, '必须使用 RPC 返回的真实 blockhash');
      assert.deepEqual(tx.header, [1, 0, 1]);
      // SystemProgram::Transfer(2) + u64 LE(0.01 SOL = 10000000 lamports)
      assert.deepEqual(tx.instructions[0].data, [2, 0, 0, 0, 0x80, 0x96, 0x98, 0, 0, 0, 0, 0]);
      assert.ok(
        verifyEd25519(b58decode(w.solAddress), tx.message, tx.signatures[0]),
        '广播交易的 Ed25519 签名必须能被钱包公钥独立验证'
      );
    });
  } finally {
    patched.restore();
  }
});

test('C2-SOL-01: 旧 executeSolanaSplTransfer 经桥接构建 ATA 幂等创建 + TransferChecked（精度 6）', async () => {
  const bridgeCalls = [];
  const patched = patchSendPort('executeSolanaSplTransferOnChain', (originalBridge) => {
    assert.equal(typeof originalBridge, 'function', 'Domain send 端口必须暴露真实桥接函数');
    return async (args) => {
      bridgeCalls.push(args);
      return originalBridge(args);
    };
  });

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const w = await makeSolWallet();
      const DEST = '3JF3sEqM796hk5WFqA6EtmEwJQ9quALszsfJyvXNQKy3';
      let sentRawTx = null;
      await withMockedFetch(makeSolanaRpcHandler({ onRawTx: (raw) => { sentRawTx = raw; } }), async () => {
        const res = await chainContracts.executeSolanaSplTransfer({
          wallet: w,
          mintAddress: USDC_MINT,
          toAddress: DEST,
          amount: 1.5,
          decimals: 6,
          tokenBalance: 100
        });
        assert.ok(res && res.txHash, 'SPL 转账必须返回真实 txHash');
      });

      assert.equal(bridgeCalls.length, 1, '旧层必须走 Chains 桥接');
      const bridgeArgs = bridgeCalls[0];
      assert.equal(bridgeArgs.mintAddress, USDC_MINT);
      assert.equal(bridgeArgs.amount, 1.5);
      assert.equal(bridgeArgs.decimals, 6);
      assert.equal(bridgeArgs.tokenBalance, 100);
      assert.equal(typeof bridgeArgs.resolveSolBalance, 'function');

      const tx = parseSignedTx(sentRawTx);
      assert.equal(tx.instructions.length, 2, '必须先幂等创建接收方 ATA，再 TransferChecked');
      assert.equal(tx.keys[tx.instructions[0].programIdIndex], ATA_PROGRAM);
      assert.deepEqual(tx.instructions[0].data, [1]);
      assert.equal(tx.keys[tx.instructions[1].programIdIndex], TOKEN_PROGRAM);
      // opcode 12 + u64 LE(1500000) + decimals 6
      assert.deepEqual(tx.instructions[1].data, [12, 0x60, 0xE3, 0x16, 0, 0, 0, 0, 0, 6]);
      assert.ok(
        verifyEd25519(b58decode(w.solAddress), tx.message, tx.signatures[0]),
        'SPL 广播交易的签名必须能被钱包公钥独立验证'
      );
    });
  } finally {
    patched.restore();
  }
});

test('C2-SOL-01: 桥接不可用时旧层直接报错，不发 RPC（不静默伪造成功）', async () => {
  const patched = patchSendPort('executeSolanaNativeTransferOnChain', undefined);

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const w = await makeSolWallet();
      let fetchCount = 0;
      await withMockedFetch(async () => {
        fetchCount += 1;
        return jsonResponse({}, 500);
      }, async () => {
        await assert.rejects(
          () => chainContracts.executeSolanaNativeTransfer({ wallet: w, toAddress: '11111111111111111111111111111111', amountSol: 0.01 }),
          /Solana 转账执行模块不可用|Solana transfer module unavailable/
        );
      });
      assert.equal(fetchCount, 0, '模块不可用时不应对链上发起任何请求');
    });
  } finally {
    patched.restore();
  }
});

test('C2-SOL-FIX-01: SOLANA_CONFIRM_TIMEOUT 映射双语并保留 txHash，toUserFriendlyError 不得改写成“网络不稳定，请重试”', async () => {
  const TX = '5ConfirmTimeoutSig111111111111111111111111111111111111111111111111';
  const patched = patchSendPort('executeSolanaNativeTransferOnChain', () => async () => {
    const err = new Error(`Solana transaction confirmation timed out; please check explorer (tx: ${TX})`);
    err.name = 'SolanaTransferError';
    err.code = 'SOLANA_CONFIRM_TIMEOUT';
    err.txHash = TX;
    throw err;
  });
  const prevLang = state.lang;

  try {
    await withMockedStorage({}, async () => {
      state.initState();
      const w = { id: 'w_sol_timeout', solAddress: '3JF3sEqM796hk5WFqA6EtmEwJQ9quALszsfJyvXNQKy3' };
      const sendCatch = async () => {
        try {
          await chainContracts.executeSolanaNativeTransfer({ wallet: w, toAddress: '11111111111111111111111111111111', amountSol: 0.01 });
        } catch (err) {
          return err;
        }
        return null;
      };

      state.setLanguage('zh');
      const zhErr = await sendCatch();
      assert.ok(zhErr, 'Domain 超时必须向调用方抛错');
      assert.equal(zhErr.code, 'SOLANA_CONFIRM_TIMEOUT', '映射后必须保留原始 code');
      assert.equal(zhErr.txHash, TX, '映射后必须保留交易哈希');
      assert.ok(zhErr.message.includes('区块浏览器') && zhErr.message.includes(TX), `delegate 映射后应为中文且带 txHash: ${zhErr.message}`);
      assert.equal(/timed out|Network connection/i.test(zhErr.message), false);
      const zh = chainContracts.toUserFriendlyError(zhErr);
      assert.ok(zh.includes('区块浏览器') && zh.includes(TX), `zh 文案必须含区块浏览器与 txHash: ${zh}`);
      assert.equal(zh.includes('网络连接超时'), false, `zh 文案不得退化成网络重试: ${zh}`);

      state.setLanguage('en');
      const enErr = await sendCatch();
      assert.ok(enErr, 'Domain 超时必须向调用方抛错');
      assert.equal(enErr.code, 'SOLANA_CONFIRM_TIMEOUT');
      assert.ok(/tx/i.test(enErr.message) && enErr.message.includes(TX), `en 映射文案必须带 tx 与 txHash: ${enErr.message}`);
      const en = chainContracts.toUserFriendlyError(enErr);
      assert.ok(/tx/i.test(en) && en.includes(TX), `en 文案必须带 tx 与 txHash: ${en}`);
      assert.equal(/Network connection timed out/i.test(en), false, `en 文案不得退化成网络重试: ${en}`);
    });
  } finally {
    patched.restore();
    if (prevLang) state.setLanguage(prevLang);
  }
});

test('C2-SOL-FIX-01: SOLANA_GAS_INSUFFICIENT 走真实 Domain 校验，zh 文案含余额不足与所需/可用数字且零网络请求', async () => {
  const prevLang = state.lang;
  try {
    await withMockedStorage({}, async () => {
      state.initState();
      state.setLanguage('zh');
      const sol = await cryptoEngine.deriveSolanaFromSeedAsync(TEST_MNEMONIC, 0);
      const w = {
        id: 'w_sol_gas',
        solAddress: sol.solAddress,
        solPublicKey: sol.solPublicKey,
        solPrivateSeedHex: sol.solPrivateSeedHex,
        nativeBalances: { sol: 0.00001 },
        splBalances: { [USDC_MINT]: 100 }
      };
      let fetchCount = 0;
      await withMockedFetch(async () => {
        fetchCount += 1;
        return jsonResponse({}, 500);
      }, async () => {
        let caught = null;
        try {
          await chainContracts.executeSolanaSplTransfer({
            wallet: w,
            mintAddress: USDC_MINT,
            toAddress: '3JF3sEqM796hk5WFqA6EtmEwJQ9quALszsfJyvXNQKy3',
            amount: 1.5,
            decimals: 6,
            tokenBalance: 100
          });
        } catch (err) {
          caught = err;
        }
        assert.ok(caught, 'SOL 不足以支付手续费时必须抛错');
        assert.equal(caught.code, 'SOLANA_GAS_INSUFFICIENT');
        const zh = chainContracts.toUserFriendlyError(caught);
        assert.ok(zh.includes('余额不足以支付交易费'), `zh 文案必须说明手续费/租金不足: ${zh}`);
        assert.ok(zh.includes('0.00002') && zh.includes('0.00001'), `zh 文案必须含所需/可用数字: ${zh}`);
        assert.equal(zh.includes('网络连接超时'), false);

        state.setLanguage('en');
        const en = chainContracts.toUserFriendlyError(caught);
        assert.ok(/Insufficient SOL/i.test(en) && en.includes('0.00002') && en.includes('0.00001'), `en 文案必须含数字: ${en}`);
      });
      assert.equal(fetchCount, 0, '余额/手续费不足必须在本地拦截，不得发起任何网络请求');
    });
  } finally {
    if (prevLang) state.setLanguage(prevLang);
  }
});

test('C2-SOL-01: dispatchSendOnChain 走 Domain+Chains（旧 executeSolana* 不再被调用），txHash 来自真实 RPC', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = await makeSolWallet();
    const originalNative = chainContracts.executeSolanaNativeTransfer;
    const originalSpl = chainContracts.executeSolanaSplTransfer;
    chainContracts.executeSolanaNativeTransfer = async () => {
      throw new Error('legacy executeSolanaNativeTransfer must not be called');
    };
    chainContracts.executeSolanaSplTransfer = async () => {
      throw new Error('legacy executeSolanaSplTransfer must not be called');
    };
    try {
      let sentRawTx = null;
      await withMockedFetch(makeSolanaRpcHandler({ onRawTx: (raw) => { sentRawTx = raw; } }), async () => {
        const { dispatchSendOnChain } = require('../src/domain/send/index.mjs');
        const res = await dispatchSendOnChain({
          contracts: chainContracts,
          asset: { blockchain: 'sol', symbol: 'SOL' },
          wallet: w,
          toAddress: '11111111111111111111111111111111',
          exactAmt: '0.02',
          avail: 1,
          gasBuf: 0.00001
        });
        assert.ok(res && res.txHash, '同链 SOL 派发必须返回真实 txHash');
        assert.equal(res.tag, 'SOL');
        assert.ok(sentRawTx, '必须真实广播');
        const tx = parseSignedTx(sentRawTx);
        assert.deepEqual(tx.instructions[0].data, [2, 0, 0, 0, 0, 0x2d, 0x31, 0x01, 0, 0, 0, 0]);
        assert.ok(verifyEd25519(b58decode(w.solAddress), tx.message, tx.signatures[0]));
      });
    } finally {
      chainContracts.executeSolanaNativeTransfer = originalNative;
      chainContracts.executeSolanaSplTransfer = originalSpl;
    }
  });
});
