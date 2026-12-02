import { describe, it, expect, vi } from 'vitest';
import nodeCrypto from 'node:crypto';

import { createLegacyContractsAdapters } from '../../src/chains/legacy/contracts-adapter.mjs';
import { base58Encode, deriveAssociatedTokenAddress, SOLANA_TOKEN_PROGRAM_ID, SOLANA_WSOL_MINT } from '../../src/chains/solana/transfer.mjs';
import { dispatchSendOnChain, dispatchSendWithAdapters } from '../../src/domain/send/dispatch.mjs';
import { createSolanaTransferHandlers } from '../../src/domain/send/solana-transfer.mjs';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const BLOCKHASH = base58Encode(new Uint8Array(32).fill(9));
const TX_SIG = `5${'k'.repeat(87)}`;
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function keypair(seedByte) {
  const seed = Buffer.alloc(32, seedByte);
  const privateKey = nodeCrypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8'
  });
  const rawPub = nodeCrypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    seedHex: seed.toString('hex'),
    address: base58Encode(new Uint8Array(rawPub)),
    sign: (message) => new Uint8Array(nodeCrypto.sign(null, Buffer.from(message), privateKey))
  };
}

function solanaContracts(kp, { mintDecimals = 6, destAtaExists = true } = {}) {
  const calls = [];
  const contracts = {
    callSolanaRpc: vi.fn(async (method, params) => {
      calls.push({ method, params });
      if (method === 'getLatestBlockhash') return { value: { blockhash: BLOCKHASH } };
      if (method === 'sendTransaction') return TX_SIG;
      if (method === 'getSignatureStatuses') return { value: [{ confirmationStatus: 'confirmed', err: null }] };
      if (method === 'getAccountInfo') {
        if (params[0] === USDC_MINT) return { value: { owner: SOLANA_TOKEN_PROGRAM_ID, data: { parsed: { info: { decimals: mintDecimals } } } } };
        return { value: destAtaExists ? { owner: SOLANA_TOKEN_PROGRAM_ID } : null };
      }
      if (method === 'getTokenAccountsByOwner') return { value: [] };
      return null;
    }),
    validateSufficientChainBalance: vi.fn(),
    resolveWalletChainBalance: vi.fn(() => 1),
    ensureWalletSigningKeysAsync: vi.fn(async () => {}),
    requestNearMpcChainSignature: vi.fn(async () => ({ mpcSignature: { signature: [...kp.sign(new Uint8Array(32))] } })),
    executeSolanaNativeTransfer: vi.fn(async () => ({ txHash: 'legacy_native' })),
    executeSolanaSplTransfer: vi.fn(async () => ({ txHash: 'legacy_spl' }))
  };
  return { contracts, calls };
}

describe('Chains · contracts-adapter Solana 分支接线', () => {
  it('注入 Domain 处理器后走真实实现，不再调用旧 executeSolanaNativeTransfer', async () => {
    const { contracts } = solanaContracts(keypair(81));
    const native = vi.fn(async () => ({ txHash: TX_SIG }));
    const spl = vi.fn(async () => ({ txHash: 'spl_hash' }));
    const adapters = createLegacyContractsAdapters(contracts, {
      solana: { executeNativeTransfer: native, executeSplTransfer: spl }
    });

    const res = await adapters.sol.sendTransfer({
      asset: { blockchain: 'sol', symbol: 'SOL' },
      wallet: { solAddress: 'wallet' },
      toAddress: 'dest',
      exactAmt: '1'
    });
    expect(native).toHaveBeenCalledWith({ wallet: { solAddress: 'wallet' }, toAddress: 'dest', amountSol: '1' });
    expect(contracts.executeSolanaNativeTransfer).not.toHaveBeenCalled();
    expect(res).toEqual({ txHash: TX_SIG, tag: 'SOL', fee: null, netSent: null });
  });

  it('SPL 分支把 mint/decimals/tokenBalance 传给 Domain，返回符号标签', async () => {
    const { contracts } = solanaContracts(keypair(82));
    const spl = vi.fn(async () => ({ txHash: 'spl_hash' }));
    const native = vi.fn(async () => ({ txHash: 'native_hash' }));
    const adapters = createLegacyContractsAdapters(contracts, {
      solana: { executeNativeTransfer: native, executeSplTransfer: spl }
    });

    const res = await adapters.sol.sendTransfer({
      asset: { blockchain: 'sol', symbol: 'USDC', contractAddress: USDC_MINT, decimals: 6 },
      wallet: { solAddress: 'wallet' },
      toAddress: 'dest',
      exactAmt: '2.5',
      avail: 30
    });
    expect(spl).toHaveBeenCalledWith({
      wallet: { solAddress: 'wallet' },
      mintAddress: USDC_MINT,
      toAddress: 'dest',
      amount: '2.5',
      decimals: 6,
      tokenBalance: 30
    });
    expect(native).not.toHaveBeenCalled();
    expect(res).toEqual({ txHash: 'spl_hash', tag: 'USDC (Solana)', fee: null, netSent: null });
  });

  it('wSOL 视为原生 SOL 分支（与旧行为一致）', async () => {
    const { contracts } = solanaContracts(keypair(83));
    const native = vi.fn(async () => ({ txHash: 'native_hash' }));
    const spl = vi.fn(async () => ({ txHash: 'spl_hash' }));
    const adapters = createLegacyContractsAdapters(contracts, {
      solana: { executeNativeTransfer: native, executeSplTransfer: spl }
    });
    await adapters.sol.sendTransfer({
      asset: { blockchain: 'sol', symbol: 'SOL', contractAddress: SOLANA_WSOL_MINT },
      wallet: {},
      toAddress: 'dest',
      exactAmt: '1'
    });
    expect(native).toHaveBeenCalledTimes(1);
    expect(spl).not.toHaveBeenCalled();
  });

  it('Domain 处理器不可用时显式回退旧 executeSolana*，参数保持兼容', async () => {
    const { contracts } = solanaContracts(keypair(84));
    const adapters = createLegacyContractsAdapters(contracts, { solana: null });

    const nativeRes = await adapters.sol.sendTransfer({
      asset: { blockchain: 'sol', symbol: 'SOL' },
      wallet: { id: 'w' },
      toAddress: 'dest',
      exactAmt: '1'
    });
    expect(nativeRes).toEqual({ txHash: 'legacy_native', tag: 'SOL', fee: null, netSent: null });
    expect(contracts.executeSolanaNativeTransfer).toHaveBeenCalledWith({ wallet: { id: 'w' }, toAddress: 'dest', amountSol: '1' });

    const splRes = await adapters.sol.sendTransfer({
      asset: { blockchain: 'sol', symbol: 'USDC', contractAddress: USDC_MINT, decimals: 6 },
      wallet: { id: 'w' },
      toAddress: 'dest',
      exactAmt: '2',
      avail: 5
    });
    expect(splRes).toEqual({ txHash: 'legacy_spl', tag: 'USDC (Solana)', fee: null, netSent: null });
    expect(contracts.executeSolanaSplTransfer).toHaveBeenCalledWith({
      wallet: { id: 'w' },
      mintAddress: USDC_MINT,
      toAddress: 'dest',
      amount: '2',
      decimals: 6,
      tokenBalance: 5
    });
  });

  it('处理器没有返回 txHash 时报错，不伪造哈希', async () => {
    const { contracts } = solanaContracts(keypair(85));
    const adapters = createLegacyContractsAdapters(contracts, {
      solana: { executeNativeTransfer: async () => ({}), executeSplTransfer: async () => ({}) }
    });
    await expect(
      adapters.sol.sendTransfer({ asset: { blockchain: 'sol', symbol: 'SOL' }, wallet: {}, toAddress: 'd', exactAmt: '1' })
    ).rejects.toMatchObject({ code: 'CHAIN_ADAPTER_TX_HASH_MISSING' });
  });
});

describe('Domain · dispatchSendOnChain Solana 端到端接线', () => {
  it('真实签名广播：txHash 来自注入 RPC 返回的签名，旧 executeSolana* 未被调用', async () => {
    const kp = keypair(86);
    const { contracts, calls } = solanaContracts(kp);

    const res = await dispatchSendOnChain({
      contracts,
      asset: { blockchain: 'sol', symbol: 'SOL' },
      wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex, nativeBalances: { sol: 1 } },
      toAddress: '11111111111111111111111111111111',
      exactAmt: '0.01',
      avail: 1,
      gasBuf: 0.001
    });

    expect(res).toEqual({ txHash: TX_SIG, tag: 'SOL', fee: null, netSent: null });
    expect(contracts.executeSolanaNativeTransfer).not.toHaveBeenCalled();
    expect(calls.map((c) => c.method)).toEqual(['getLatestBlockhash', 'sendTransaction', 'getSignatureStatuses']);
    const sentTx = calls.find((c) => c.method === 'sendTransaction').params[0];
    expect(Buffer.from(sentTx, 'base64').length).toBeGreaterThan(100);
  });

  it('支持通过 cryptoEngine 端口注入 Ed25519 签名器（不读全局）', async () => {
    const kp = keypair(89);
    const signSpy = vi.fn(async (message) => kp.sign(message));
    const { contracts, calls } = solanaContracts(kp);
    const adapters = createLegacyContractsAdapters(contracts, {
      solana: createSolanaTransferHandlers({ contracts, cryptoEngine: { ed25519SignAsync: signSpy } })
    });

    const res = await dispatchSendWithAdapters({
      adapters,
      asset: { blockchain: 'sol', symbol: 'SOL' },
      wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex, nativeBalances: { sol: 1 } },
      toAddress: '11111111111111111111111111111111',
      exactAmt: '0.01',
      avail: 1,
      gasBuf: 0.001
    });

    expect(res.txHash).toBe(TX_SIG);
    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.method)).toEqual(['getLatestBlockhash', 'sendTransaction', 'getSignatureStatuses']);
  });

  it('SPL 派发：先做余额校验，再按 mint 精度构建 TransferChecked', async () => {
    const kp = keypair(87);
    const { contracts, calls } = solanaContracts(kp);
    const dest = keypair(88);

    const res = await dispatchSendOnChain({
      contracts,
      asset: { blockchain: 'sol', symbol: 'USDC', contractAddress: USDC_MINT, decimals: 6 },
      wallet: { solAddress: kp.address, solPrivateSeedHex: kp.seedHex, nativeBalances: { sol: 1 } },
      toAddress: dest.address,
      exactAmt: '2.5',
      avail: 30,
      gasBuf: 0.001
    });

    expect(res.tag).toBe('USDC (Solana)');
    expect(res.txHash).toBe(TX_SIG);
    expect(contracts.validateSufficientChainBalance).toHaveBeenCalledWith(
      expect.objectContaining({ chain: 'sol', isNative: false, tokenBalance: 30 })
    );
    const sentTx = Buffer.from(calls.find((c) => c.method === 'sendTransaction').params[0], 'base64');
    // 2.5 USDC(6) = 2500000 = 0x2625A0，TransferChecked 数据以 opcode 12 + u64 + decimals(6) 结尾
    const amountLE = Buffer.from([0xa0, 0x25, 0x26, 0, 0, 0, 0, 0, 6]);
    expect(sentTx.includes(amountLE)).toBe(true);
    const destAta = await deriveAssociatedTokenAddress({ owner: dest.address, mint: USDC_MINT });
    expect(sentTx.includes(base58DecodeAsBuffer(destAta.address))).toBe(true);
  });

  it('contracts 缺少 callSolanaRpc 时返回 null 处理器并回退旧路径（不静默吞掉）', async () => {
    const legacy = { executeSolanaNativeTransfer: vi.fn(async () => ({ txHash: 'legacy_hash' })) };
    const res = await dispatchSendOnChain({
      contracts: legacy,
      asset: { blockchain: 'sol', symbol: 'SOL' },
      wallet: { id: 'w' },
      toAddress: 'dest',
      exactAmt: '1'
    });
    expect(res).toEqual({ txHash: 'legacy_hash', tag: 'SOL', fee: null, netSent: null });
    expect(legacy.executeSolanaNativeTransfer).toHaveBeenCalledTimes(1);
  });
});

function base58DecodeAsBuffer(address) {
  // 用于断言 ATA 公钥确实出现在交易字节中（独立于被测模块的解码实现）
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let num = 0n;
  for (const ch of address) num = num * 58n + BigInt(ALPHABET.indexOf(ch));
  const hex = num.toString(16).padStart(64, '0');
  return Buffer.from(hex, 'hex');
}
