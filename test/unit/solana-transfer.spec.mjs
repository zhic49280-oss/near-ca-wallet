import { describe, it, expect, vi } from 'vitest';
import nodeCrypto from 'node:crypto';

import {
  SOLANA_ATA_PROGRAM_ID,
  SOLANA_SOLSCAN_TX,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  base58Decode,
  base58Encode,
  buildCreateAssociatedTokenAccountIdempotentInstruction,
  buildSplTransferCheckedInstruction,
  buildSystemTransferInstruction,
  compileSolanaMessage,
  createLocalSolanaSigner,
  createMpcSolanaSigner,
  decodeCompactU16,
  deriveAssociatedTokenAddress,
  isOnEd25519Curve,
  sendSolanaTransaction
} from '../../src/chains/solana/transfer.mjs';
import {
  executeSolanaNativeTransferOnChain,
  executeSolanaSplTransferOnChain,
  toBaseUnits
} from '../../src/domain/send/solana-transfer.mjs';

const BLOCKHASH = base58Encode(new Uint8Array(32).fill(9));
const TX_SIG = `5${'j'.repeat(87)}`;
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function keypair(seedByte) {
  const seed = Buffer.alloc(32, seedByte);
  const privateKey = nodeCrypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8'
  });
  const publicKey = nodeCrypto.createPublicKey(privateKey);
  const rawPub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    seedHex: seed.toString('hex'),
    address: base58Encode(new Uint8Array(rawPub)),
    publicKey,
    sign: (message) => new Uint8Array(nodeCrypto.sign(null, Buffer.from(message), privateKey))
  };
}

/** 真实 Ed25519 签名引擎（与 NearCACrypto.ed25519SignAsync 同接口）。 */
function engineFor(kp) {
  return { ed25519SignAsync: async (message) => kp.sign(message) };
}

function parseMessage(messageBytes) {
  const header = [...messageBytes.subarray(0, 3)];
  let pos = 3;
  const keyCount = decodeCompactU16(messageBytes, pos);
  pos += keyCount.length;
  const keys = [];
  for (let i = 0; i < keyCount.value; i += 1) {
    keys.push(base58Encode(messageBytes.subarray(pos + i * 32, pos + (i + 1) * 32)));
  }
  pos += keyCount.value * 32;
  const blockhash = base58Encode(messageBytes.subarray(pos, pos + 32));
  pos += 32;
  const ixCount = decodeCompactU16(messageBytes, pos);
  pos += ixCount.length;
  const instructions = [];
  for (let i = 0; i < ixCount.value; i += 1) {
    const programIdIndex = messageBytes[pos];
    pos += 1;
    const accountCount = decodeCompactU16(messageBytes, pos);
    pos += accountCount.length;
    const accountIndices = [...messageBytes.subarray(pos, pos + accountCount.value)];
    pos += accountCount.value;
    const dataLen = decodeCompactU16(messageBytes, pos);
    pos += dataLen.length;
    const data = messageBytes.subarray(pos, pos + dataLen.value);
    pos += dataLen.value;
    instructions.push({ programIdIndex, accountIndices, data: [...data] });
  }
  return { header, keys, blockhash, instructions };
}

function splitSignedTx(base64Tx) {
  const bytes = new Uint8Array(Buffer.from(base64Tx, 'base64'));
  const numSigs = decodeCompactU16(bytes, 0);
  const sigStart = numSigs.length;
  const signatures = [];
  for (let i = 0; i < numSigs.value; i += 1) {
    signatures.push(bytes.subarray(sigStart + i * 64, sigStart + (i + 1) * 64));
  }
  const messageBytes = bytes.subarray(sigStart + numSigs.value * 64);
  return { bytes, numSigs: numSigs.value, signatures, messageBytes };
}

function makeRpc({ blockhash = BLOCKHASH, txSig = TX_SIG, status = { confirmationStatus: 'confirmed', err: null }, sendError = null, accountInfo = null, tokenAccounts = null, overrides = {} } = {}) {
  const calls = [];
  const rpc = async (method, params) => {
    calls.push({ method, params });
    if (overrides[method]) return overrides[method](params, calls);
    if (method === 'getLatestBlockhash') return { value: { blockhash } };
    if (method === 'sendTransaction') {
      if (sendError) throw sendError;
      return txSig;
    }
    if (method === 'getSignatureStatuses') return { value: [status] };
    if (method === 'getAccountInfo') return { value: accountInfo ? accountInfo(params) : null };
    if (method === 'getTokenAccountsByOwner') return { value: tokenAccounts ? tokenAccounts(params) : [] };
    return null;
  };
  return { rpc, calls };
}

describe('Chains · Solana 指令与消息编译', () => {
  it('base58 与系统程序已知向量一致（32 字节零地址 = 111...111）', () => {
    const systemBytes = new Uint8Array(32);
    expect(base58Encode(systemBytes)).toBe(SOLANA_SYSTEM_PROGRAM_ID);
    expect(base58Decode(SOLANA_SYSTEM_PROGRAM_ID)).toEqual(systemBytes);
    expect(base58Encode(base58Decode(SOLANA_TOKEN_PROGRAM_ID))).toBe(SOLANA_TOKEN_PROGRAM_ID);
    expect(base58Encode(base58Decode(SOLANA_ATA_PROGRAM_ID))).toBe(SOLANA_ATA_PROGRAM_ID);
    expect(() => base58Decode('0OIl')).toThrow(/Invalid Base58/);
  });

  it('原生转账消息：单签名、账户顺序 [from,to,system]、ProgramInstruction::Transfer(2) + u64 金额', () => {
    const from = keypair(7);
    const to = keypair(8);
    const ix = buildSystemTransferInstruction({ from: from.address, to: to.address, lamports: '1500000' });
    const compiled = compileSolanaMessage({ feePayer: from.address, instructions: [ix], recentBlockhash: BLOCKHASH });
    const parsed = parseMessage(compiled.messageBytes);

    expect(compiled.numRequiredSignatures).toBe(1);
    expect(parsed.header).toEqual([1, 0, 1]);
    expect(parsed.keys).toEqual([from.address, to.address, SOLANA_SYSTEM_PROGRAM_ID]);
    expect(parsed.blockhash).toBe(BLOCKHASH);
    expect(parsed.instructions).toHaveLength(1);
    expect(parsed.instructions[0].programIdIndex).toBe(2);
    expect(parsed.instructions[0].accountIndices).toEqual([0, 1]);
    // u32 LE opcode 2 + u64 LE 1500000
    expect(parsed.instructions[0].data).toEqual([2, 0, 0, 0, 0x60, 0xE3, 0x16, 0, 0, 0, 0, 0]);
    // 未签名交易 = 1 个 64 字节签名占位 + 消息
    expect(compiled.unsignedTxBytes.length).toBe(1 + 64 + compiled.messageBytes.length);
    expect(compiled.unsignedTxBytes.subarray(65)).toEqual(compiled.messageBytes);
  });

  it('SPL TransferChecked：opcode 12 + u64(最小单位) + u8(decimals)，账户顺序 source/mint/dest/owner', () => {
    const owner = keypair(11);
    const sourceAta = keypair(12);
    const destAta = keypair(13);
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const ix = buildSplTransferCheckedInstruction({
      sourceAta: sourceAta.address,
      mint,
      destAta: destAta.address,
      owner: owner.address,
      amountRaw: '1500000',
      decimals: 6
    });
    expect(ix.programId).toBe(SOLANA_TOKEN_PROGRAM_ID);
    expect(ix.keys.map((k) => [k.pubkey, k.isSigner, k.isWritable])).toEqual([
      [sourceAta.address, false, true],
      [mint, false, false],
      [destAta.address, false, true],
      [owner.address, true, false]
    ]);
    expect([...ix.data]).toEqual([12, 0x60, 0xE3, 0x16, 0, 0, 0, 0, 0, 6]);

    const ix9 = buildSplTransferCheckedInstruction({
      sourceAta: sourceAta.address,
      mint,
      destAta: destAta.address,
      owner: owner.address,
      amountRaw: '1500000000',
      decimals: 9
    });
    expect([...ix9.data]).toEqual([12, 0, 47, 104, 89, 0, 0, 0, 0, 9]);
    expect(() =>
      buildSplTransferCheckedInstruction({ sourceAta: sourceAta.address, mint, destAta: destAta.address, owner: owner.address, amountRaw: '1', decimals: 256 })
    ).toThrow(/decimals/);
    expect(() =>
      buildSplTransferCheckedInstruction({ sourceAta: sourceAta.address, mint, destAta: destAta.address, owner: owner.address, amountRaw: '0', decimals: 6 })
    ).toThrow(/too small/);
  });

  it('ATA CreateIdempotent：opcode 1，6 个账户按 SPL 规范排列', () => {
    const payer = keypair(21);
    const ata = keypair(22);
    const owner = keypair(23);
    const ix = buildCreateAssociatedTokenAccountIdempotentInstruction({
      payer: payer.address,
      ata: ata.address,
      owner: owner.address,
      mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    });
    expect(ix.programId).toBe(SOLANA_ATA_PROGRAM_ID);
    expect([...ix.data]).toEqual([1]);
    expect(ix.keys.map((k) => k.pubkey)).toEqual([
      payer.address,
      ata.address,
      owner.address,
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      SOLANA_SYSTEM_PROGRAM_ID,
      SOLANA_TOKEN_PROGRAM_ID
    ]);
  });

  it('ATA 派生与主网已知答案一致（owner 5tzF... + USDC → Fzbcy...，bump 254），且 PDA 不在曲线上', async () => {
    const owner = '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9';
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const out = await deriveAssociatedTokenAddress({ owner, mint });
    expect(out.address).toBe('FzbcyEZ9m8xjtergWgWDq7mfPoHEbboBF791B6cTpzbq');
    expect(out.bump).toBe(254);
    expect(isOnEd25519Curve(out.bytes)).toBe(false);
    // 对照：真实 Ed25519 公钥必须在曲线上
    expect(isOnEd25519Curve(base58Decode(keypair(31).address))).toBe(true);
    const again = await deriveAssociatedTokenAddress({ owner, mint });
    expect(again.address).toBe(out.address);
  });
});

describe('Chains · Solana 签名与广播生命周期', () => {
  it('用注入的本地签名器真实签名并广播，广播交易的 Ed25519 签名可被公钥验证', async () => {
    const kp = keypair(41);
    const to = keypair(42);
    const { rpc, calls } = makeRpc();
    const signer = createLocalSolanaSigner({ cryptoEngine: engineFor(kp), seedHex: kp.seedHex, address: kp.address });
    const signSpy = vi.spyOn(signer, 'signMessage');

    const out = await sendSolanaTransaction({
      instructions: [buildSystemTransferInstruction({ from: kp.address, to: to.address, lamports: '100000000' })],
      feePayer: kp.address,
      signer,
      runRpc: rpc,
      sleep: async () => {}
    });

    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ txHash: TX_SIG, explorerUrl: `${SOLANA_SOLSCAN_TX}${TX_SIG}` });
    expect(calls.map((c) => c.method)).toEqual(['getLatestBlockhash', 'sendTransaction', 'getSignatureStatuses']);

    const sendCall = calls.find((c) => c.method === 'sendTransaction');
    expect(sendCall.params[1]).toMatchObject({ encoding: 'base64', skipPreflight: false, maxRetries: 3 });
    const signed = splitSignedTx(sendCall.params[0]);
    expect(signed.numSigs).toBe(1);
    expect(signed.messageBytes).toEqual(signSpy.mock.calls[0][0]);
    const valid = nodeCrypto.verify(null, Buffer.from(signed.messageBytes), kp.publicKey, Buffer.from(signed.signatures[0]));
    expect(valid).toBe(true);
    const parsed = parseMessage(signed.messageBytes);
    expect(parsed.keys[0]).toBe(kp.address);
    expect(parsed.keys[1]).toBe(to.address);
  });

  it('广播失败向上抛出（不吞错、不伪造 txHash）', async () => {
    const kp = keypair(43);
    const to = keypair(44);
    const sendError = Object.assign(new Error('rpc simulate failed: insufficient lamports'), { code: 'SOLANA_SIM_FAIL' });
    const { rpc, calls } = makeRpc({ sendError });
    const signer = createLocalSolanaSigner({ cryptoEngine: engineFor(kp), seedHex: kp.seedHex, address: kp.address });

    await expect(
      sendSolanaTransaction({
        instructions: [buildSystemTransferInstruction({ from: kp.address, to: to.address, lamports: '1' })],
        feePayer: kp.address,
        signer,
        runRpc: rpc,
        sleep: async () => {}
      })
    ).rejects.toMatchObject({ message: 'rpc simulate failed: insufficient lamports', code: 'SOLANA_SIM_FAIL', solanaStage: 'broadcast' });
    expect(calls.some((c) => c.method === 'getSignatureStatuses')).toBe(false);
  });

  it('链上交易失败（status.err）抛 SOLANA_TX_FAILED；确认超时抛 SOLANA_CONFIRM_TIMEOUT，都不返回成功', async () => {
    const kp = keypair(45);
    const to = keypair(46);
    const failing = makeRpc({ status: { confirmationStatus: 'processed', err: { InstructionError: [0, 'Custom'] } } });
    const signer = createLocalSolanaSigner({ cryptoEngine: engineFor(kp), seedHex: kp.seedHex, address: kp.address });
    await expect(
      sendSolanaTransaction({
        instructions: [buildSystemTransferInstruction({ from: kp.address, to: to.address, lamports: '1' })],
        feePayer: kp.address,
        signer,
        runRpc: failing.rpc,
        sleep: async () => {}
      })
    ).rejects.toMatchObject({ code: 'SOLANA_TX_FAILED', txHash: TX_SIG });

    const pending = makeRpc({ status: { confirmationStatus: 'processed', err: null } });
    const clock = [0, 0, 60000];
    await expect(
      sendSolanaTransaction({
        instructions: [buildSystemTransferInstruction({ from: kp.address, to: to.address, lamports: '1' })],
        feePayer: kp.address,
        signer,
        runRpc: pending.rpc,
        sleep: async () => {},
        now: () => (clock.length ? clock.shift() : 60000)
      })
    ).rejects.toMatchObject({ code: 'SOLANA_CONFIRM_TIMEOUT', txHash: TX_SIG });
  });

  it('签名器地址与 fee payer 不一致时拒绝签名，不广播', async () => {
    const kp = keypair(47);
    const other = keypair(48);
    const to = keypair(49);
    const { rpc, calls } = makeRpc();
    const signer = createLocalSolanaSigner({ cryptoEngine: engineFor(kp), seedHex: kp.seedHex, address: other.address });
    await expect(
      sendSolanaTransaction({
        instructions: [buildSystemTransferInstruction({ from: kp.address, to: to.address, lamports: '1' })],
        feePayer: kp.address,
        signer,
        runRpc: rpc,
        sleep: async () => {}
      })
    ).rejects.toMatchObject({ code: 'SOLANA_SIGNER_MISMATCH' });
    expect(calls.some((c) => c.method === 'sendTransaction')).toBe(false);
  });

  it('缺少 RPC 执行器时直接拒绝（不留假广播路径）', async () => {
    const kp = keypair(50);
    await expect(
      sendSolanaTransaction({
        instructions: [buildSystemTransferInstruction({ from: kp.address, to: kp.address, lamports: '1' })],
        feePayer: kp.address,
        signer: { address: kp.address, signMessage: async () => new Uint8Array(64) }
      })
    ).rejects.toMatchObject({ code: 'SOLANA_RPC_REQUIRED' });
  });
});

describe('Domain · Solana 原生 / SPL 转账用例', () => {
  it('金额换算与旧 toBaseUnits 一致', () => {
    expect(toBaseUnits('0.1', 9)).toBe('100000000');
    expect(toBaseUnits('1.23456789', 9)).toBe('1234567890');
    expect(toBaseUnits('1.5', 6)).toBe('1500000');
    expect(toBaseUnits('0', 6)).toBe('0');
    expect(toBaseUnits('-1', 6)).toBe('0');
    expect(toBaseUnits('', 6)).toBe('0');
  });

  it('原生转账：先做余额校验再取 blockhash，lamports 正确，签名真实', async () => {
    const kp = keypair(61);
    const to = keypair(62);
    const order = [];
    const { rpc, calls } = makeRpc();
    const validateBalance = vi.fn((args) => { order.push(['validate', args]); });
    const out = await executeSolanaNativeTransferOnChain({
      wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex },
      toAddress: to.address,
      amountSol: 0.1,
      runRpc: (method, params) => { order.push(['rpc', method]); return rpc(method, params); },
      cryptoEngine: engineFor(kp),
      validateBalance,
      sleep: async () => {}
    });

    expect(validateBalance).toHaveBeenCalledTimes(1);
    expect(validateBalance.mock.calls[0][0]).toMatchObject({ chain: 'sol', tokenSymbol: 'SOL', isNative: true, amount: 0.1 });
    expect(order[0][0]).toBe('validate');
    expect(order[1]).toEqual(['rpc', 'getLatestBlockhash']);
    const signed = splitSignedTx(calls.find((c) => c.method === 'sendTransaction').params[0]);
    const parsed = parseMessage(signed.messageBytes);
    expect(parsed.instructions[0].data).toEqual([2, 0, 0, 0, 0, 0xE1, 0xF5, 0x05, 0, 0, 0, 0]);
    expect(out.txHash).toBe(TX_SIG);
  });

  it('没有本地私钥也没有 MPC 凭据：SOLANA_SIGNER_REQUIRED，不发任何 RPC', async () => {
    const kp = keypair(63);
    const to = keypair(64);
    const { rpc, calls } = makeRpc();
    await expect(
      executeSolanaNativeTransferOnChain({
        wallet: { solAddress: kp.address },
        toAddress: to.address,
        amountSol: 0.1,
        runRpc: rpc,
        cryptoEngine: engineFor(kp)
      })
    ).rejects.toMatchObject({ code: 'SOLANA_SIGNER_REQUIRED' });
    expect(calls).toHaveLength(0);
  });

  it('MPC 路径：请求 solana-1 的 64 字节签名，签名覆盖待广播消息并进交易', async () => {
    const mpc = keypair(65);
    const to = keypair(66);
    const { rpc, calls } = makeRpc();
    const requests = [];
    const out = await executeSolanaNativeTransferOnChain({
      wallet: {
        solAddress: mpc.address,
        nearNamedAccount: 'nexus-mpc.near',
        nearAddress: 'nexus-mpc.near',
        nearPublicKey: 'ed25519:111',
        nearPrivateKey: 'ed25519:222'
      },
      toAddress: to.address,
      amountSol: 0.001,
      runRpc: rpc,
      requestMpcSignature: async (req) => {
        requests.push(req);
        return { mpcSignature: { signature: [...mpc.sign(req.payloadBytes)] } };
      },
      sleep: async () => {}
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].path).toBe('solana-1');
    expect(requests[0].domainId).toBe(1);
    const signed = splitSignedTx(calls.find((c) => c.method === 'sendTransaction').params[0]);
    expect(signed.messageBytes).toEqual(new Uint8Array(requests[0].payloadBytes));
    expect(nodeCrypto.verify(null, Buffer.from(signed.messageBytes), mpc.publicKey, Buffer.from(signed.signatures[0]))).toBe(true);
    expect(out.txHash).toBe(TX_SIG);
  });

  it('MPC 返回非 64 字节签名时抛 SOLANA_MPC_SIGNATURE_INVALID，不广播', async () => {
    const mpc = keypair(67);
    const to = keypair(68);
    const { rpc, calls } = makeRpc();
    await expect(
      executeSolanaNativeTransferOnChain({
        wallet: { solAddress: mpc.address, nearNamedAccount: 'x.near', nearPublicKey: 'k', nearPrivateKey: 'k' },
        toAddress: to.address,
        amountSol: 0.001,
        runRpc: rpc,
        requestMpcSignature: async () => ({ mpcSignature: { signature: [1, 2, 3] } })
      })
    ).rejects.toMatchObject({ code: 'SOLANA_MPC_SIGNATURE_INVALID' });
    expect(calls.some((c) => c.method === 'sendTransaction')).toBe(false);
  });

  it('SPL 转账：按 mint 精度换算、创建接收方 ATA + TransferChecked，金额与 decimals 正确', async () => {
    const kp = keypair(71);
    const dest = keypair(72);
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const destAta = await deriveAssociatedTokenAddress({ owner: dest.address, mint });
    const { rpc, calls } = makeRpc({
      accountInfo: (params) => (params[0] === mint ? { owner: SOLANA_TOKEN_PROGRAM_ID, data: { parsed: { info: { decimals: 6 } } } } : { owner: SOLANA_TOKEN_PROGRAM_ID })
    });
    const out = await executeSolanaSplTransferOnChain({
      wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex, splBalances: { [mint]: 100 } },
      mintAddress: mint,
      toAddress: dest.address,
      amount: 1.5,
      tokenBalance: 100,
      runRpc: rpc,
      cryptoEngine: engineFor(kp),
      resolveSolBalance: () => 1,
      sleep: async () => {}
    });

    expect(out.txHash).toBe(TX_SIG);
    const signed = splitSignedTx(calls.find((c) => c.method === 'sendTransaction').params[0]);
    const parsed = parseMessage(signed.messageBytes);
    expect(parsed.instructions).toHaveLength(2);
    const [createIx, transferIx] = parsed.instructions;
    expect(parsed.keys[createIx.programIdIndex]).toBe(SOLANA_ATA_PROGRAM_ID);
    expect(createIx.data).toEqual([1]);
    expect(parsed.keys[transferIx.programIdIndex]).toBe(SOLANA_TOKEN_PROGRAM_ID);
    expect(transferIx.data).toEqual([12, 0x60, 0xE3, 0x16, 0, 0, 0, 0, 0, 6]);
    expect(transferIx.accountIndices.map((i) => parsed.keys[i])).toContain(destAta.address);
  });

  it('SPL 转账显式 decimals=9 时按 9 位换算（同一 1.5 得到 1500000000）', async () => {
    const kp = keypair(73);
    const dest = keypair(74);
    const mint = 'So11111111111111111111111111111111111111112';
    const { rpc, calls } = makeRpc();
    await executeSolanaSplTransferOnChain({
      wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex },
      mintAddress: mint,
      toAddress: dest.address,
      amount: 1.5,
      decimals: 9,
      tokenBalance: 100,
      runRpc: rpc,
      cryptoEngine: engineFor(kp),
      resolveSolBalance: () => 1,
      sleep: async () => {}
    });
    const signed = splitSignedTx(calls.find((c) => c.method === 'sendTransaction').params[0]);
    const parsed = parseMessage(signed.messageBytes);
    expect(parsed.instructions[1].data).toEqual([12, 0, 47, 104, 89, 0, 0, 0, 0, 9]);
  });

  it('SPL 余额不足在发网络请求前拦截；SOL 不足以付 ATA 租金同样拦截且不广播', async () => {
    const kp = keypair(75);
    const dest = keypair(76);
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const { rpc, calls } = makeRpc();
    const validateBalance = vi.fn(() => {
      throw new Error('SPL 余额不足 (当前可用: 0)');
    });
    await expect(
      executeSolanaSplTransferOnChain({
        wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex },
        mintAddress: mint,
        toAddress: dest.address,
        amount: 10,
        tokenBalance: 0,
        runRpc: rpc,
        cryptoEngine: engineFor(kp),
        validateBalance,
        resolveSolBalance: () => 1
      })
    ).rejects.toThrow(/余额不足/);
    expect(calls).toHaveLength(0);

    const lowSol = makeRpc();
    await expect(
      executeSolanaSplTransferOnChain({
        wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex },
        mintAddress: mint,
        toAddress: dest.address,
        amount: 1,
        tokenBalance: 100,
        runRpc: lowSol.rpc,
        cryptoEngine: engineFor(kp),
        resolveSolBalance: () => 0.001
      })
    ).rejects.toMatchObject({ code: 'SOLANA_GAS_INSUFFICIENT', requiredSol: 0.00205 });
    expect(lowSol.calls.some((c) => c.method === 'sendTransaction')).toBe(false);
  });
});
