// 真实行为测试：Solana 余额/签名能力下沉 + NEAR FT 规划/批量结果整形（C-SOL/NEAR-SINK-03）。
// 含旧分片接线断言：040/050/060/080 的剩余链内逻辑必须经 Chains 完成，确认失败错误必须保留 txHash。
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as bitcoinChains from '../../src/chains/bitcoin/index.ts';
import * as pearlChains from '../../src/chains/pearl/index.ts';
import * as chainsShared from '../../src/chains/shared/index.ts';
import { createBitcoinContractsHost } from '../../src/chains/bitcoin/contracts-host.ts';
import { createPearlContractsHost } from '../../src/chains/pearl/contracts-host.ts';
import { createSolanaContractsHost } from '../../src/chains/solana/contracts-host.ts';
import * as bitcoinChains from '../../src/chains/bitcoin/index.ts';
import * as pearlChains from '../../src/chains/pearl/index.ts';
import * as chainsShared from '../../src/chains/shared/index.ts';
import { createBitcoinContractsHost } from '../../src/chains/bitcoin/contracts-host.ts';
import { createPearlContractsHost } from '../../src/chains/pearl/contracts-host.ts';
import { createSolanaContractsHost } from '../../src/chains/solana/contracts-host.ts';
import { createNearContractsHost } from '../../src/chains/near/contracts-host.mjs';
import * as infraMod from '../../src/infra/index.mjs';
import * as cryptoMod from '../../src/infra/crypto/index.mjs';
import * as amountsDomain from '../../src/domain/amounts/index.mjs';

vi.mock('../../src/chains/bitcoin/index.ts', { spy: true });
vi.mock('../../src/chains/pearl/index.ts', { spy: true });
import {
  resolveSolanaFeeAta,
  shapeSolanaNativeAndSplBalances
} from '../../src/chains/solana/balances.ts';
import { resolveSolanaSignerCapability } from '../../src/chains/solana/signers.ts';
import { broadcastAndConfirmSolanaTransaction } from '../../src/chains/solana/rpc.ts';
import {
  NEAR_FT_STORAGE_GAS_MARGIN_NEAR,
  NEAR_FT_STORAGE_MIN_YOCTO,
  assertNearFtTransferTargets,
  isValidNearAccountIdSyntax,
  nearYoctoToNumber,
  planNearFtTransferStorage
} from '../../src/chains/near/ft-transfer.mjs';
import { shapeNearBatchOutcome } from '../../src/chains/near/actions.ts';
import { encodeBase58 } from '../../src/chains/utils/bytes.mjs';

const engine = cryptoMod.crypto;

function createHostInstances() {
  const rt = {
    root: {},
    getInfra: () => infraMod,
    getChainsShared: () => chainsShared,
    SOLANA_RPC_ENDPOINTS: ['https://api.mainnet-beta.solana.com'],
    _solRpcCooldownUntil: Object.create(null),
    DEFAULT_TIMEOUT_MS: 8000,
    V1_SIGNER_CONTRACT: 'v1.signer',
    NEAR_EXPLORER_TX: 'https://nearblocks.io/txns/',
    getNearRpcPool: () => ({ run: async () => ({}) }),
    translateInfraRequestError: (err, infra) => chainsShared.translateInfraRequestError(err, infra, (zh) => zh),
    getCryptoEngine: () => engine,
    t: (zh) => zh,
    toBaseUnits: amountsDomain.toBaseUnits,
    fromBaseUnits: amountsDomain.fromBaseUnits,
    base64ToBytes: cryptoMod.base64ToBytes,
    fetchJsonWithTimeout: (url, options = {}, timeoutMs = 8000) => chainsShared.fetchJsonWithTimeout({ url, options, timeoutMs, infra: infraMod, translate: (zh) => zh }),
    fetchFastNearAccountFt: async () => ({}),
    ensureWalletSigningKeysAsync: async (w) => w,
    resolveWalletChainBalance: () => 0,
    validateSufficientChainBalance: () => {},
    withQuoteCacheAndDedup: (_k, _ttl, fn) => fn(),
    toUserFriendlyError: (err, z, e) => chainsShared.toUserFriendlyError(err, z, e, { lang: 'zh' }),
    api: {}
  };
  return {
    bitcoin: createBitcoinContractsHost({ rt }, {}),
    pearl: createPearlContractsHost({ rt }, {}),
    solana: createSolanaContractsHost({ rt }, {}),
    near: createNearContractsHost({ rt }, {})
  };
}

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const TX_SIG = '5VERv8NMyQhZ8V6TZkjVJjYv6xTGwWsxxLt6hN2w8pQhYb5cMkZ4qXvBtKjYdHhcnvvPZfP8oY5oSW8jSH1k3aB';

const originalFetch = globalThis.fetch;

function jsonRes(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'OK',
    text: async () => text
  };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('Solana 余额整形与费用账户（Chains 唯一实现）', () => {
  it('lamports → SOL、SPL 代币聚合、请求过但无 ATA 的 mint 补零', () => {
    const splRes = {
      value: [
        {
          pubkey: 'AtaFixture1111111111111111111111111111111111',
          account: {
            data: { parsed: { info: { mint: USDC_MINT, tokenAmount: { amount: '2500000', decimals: 6 } } } }
          }
        }
      ]
    };
    const shaped = shapeSolanaNativeAndSplBalances({
      solAddress: ' CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK ',
      balanceRes: { value: 1_500_000_000 },
      splRes,
      token2022Res: { value: [] },
      mintAddresses: [USDC_MINT, JUP_MINT]
    });

    expect(shaped.solAddress).toBe('CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK');
    expect(shaped.nativeLamports).toBe('1500000000');
    expect(shaped.nativeSol).toBe(1.5);
    expect(shaped.tokens[USDC_MINT]).toEqual({ raw: '2500000', decimals: 6, formatted: 2.5, hasAta: true });
    expect(shaped.tokens[JUP_MINT]).toEqual({ raw: '0', decimals: 0, formatted: 0, hasAta: false });
    expect(shaped.ataMints[USDC_MINT]).toBe(true);
    expect(shaped.splFetchFailed).toBe(false);
  });

  it('代币账户两路都失败时 splFetchFailed=true 且不补零（调用方保留旧缓存）', () => {
    const shaped = shapeSolanaNativeAndSplBalances({
      solAddress: 'addr',
      balanceRes: { value: 1_000_000_000 },
      splRes: null,
      token2022Res: null,
      mintAddresses: [USDC_MINT]
    });
    expect(shaped.nativeSol).toBe(1);
    expect(shaped.splFetchFailed).toBe(true);
    expect(shaped.tokens[USDC_MINT]).toBeUndefined();
  });

  it('费用账户（ATA）：一次 RPC 解析并按 owner:mint 缓存，失败返回 null 不写缓存', async () => {
    const cache = {};
    const runRpc = vi.fn(async () => ({ value: [{ pubkey: 'FeeAta111', account: { data: {} } }] }));
    expect(await resolveSolanaFeeAta({ runRpc, owner: 'owner1', mint: USDC_MINT, cache })).toBe('FeeAta111');
    expect(cache[`owner1:${USDC_MINT}`]).toBe('FeeAta111');
    expect(await resolveSolanaFeeAta({ runRpc, owner: 'owner1', mint: USDC_MINT, cache })).toBe('FeeAta111');
    expect(runRpc).toHaveBeenCalledTimes(1);

    const failing = vi.fn(async () => {
      throw new Error('429 Too Many Requests');
    });
    expect(await resolveSolanaFeeAta({ runRpc: failing, owner: 'owner2', mint: USDC_MINT, cache })).toBeNull();
    expect(cache[`owner2:${USDC_MINT}`]).toBeUndefined();
  });
});

describe('Solana 签名能力解析（私钥只在 Chains）', () => {
  it('本地 seed → 由 seed 推导地址并产出真实 Ed25519 签名', async () => {
    const seedHex = '11'.repeat(32);
    const expectedAddr = encodeBase58(await engine.ed25519PublicKeyFromSeedAsync(seedHex));
    const signer = await resolveSolanaSignerCapability({ seedHex, cryptoEngine: engine });
    expect(signer.address).toBe(expectedAddr);
    const sig = await signer.signMessage(new Uint8Array([1, 2, 3]));
    expect(sig.length).toBe(64);
  });

  it('无本地 seed 时走 MPC 端口；地址缺失抛 SOLANA_SIGNER_ADDRESS_INVALID', async () => {
    const addr = encodeBase58(await engine.ed25519PublicKeyFromSeedAsync('22'.repeat(32)));
    const mpcSigner = await resolveSolanaSignerCapability({
      mpcAddress: addr,
      mpcWallet: { solAddress: addr },
      requestMpcSignature: async () => new Uint8Array(64)
    });
    expect(mpcSigner.address).toBe(addr);
    expect(typeof mpcSigner.signMessage).toBe('function');

    const healed = await resolveSolanaSignerCapability({
      mpcWallet: { id: 'w1' },
      resolveAddress: async () => ({ solAddress: addr }),
      requestMpcSignature: async () => new Uint8Array(64)
    });
    expect(healed.address).toBe(addr);

    await expect(
      resolveSolanaSignerCapability({ seedHex: null, mpcAddress: '', cryptoEngine: engine })
    ).rejects.toMatchObject({ code: 'SOLANA_SIGNER_ADDRESS_INVALID' });
  });
});

describe('Solana 确认超时保留 txHash', () => {
  it('确认超时抛 SOLANA_CONFIRM_TIMEOUT 且带 txHash，不重发交易', async () => {
    const runRpc = vi.fn(async (method) => (method === 'sendTransaction' ? TX_SIG : { value: [null] }));
    await expect(
      broadcastAndConfirmSolanaTransaction({
        runRpc,
        signedBase64: 'AAAA',
        confirmTimeoutMs: 1,
        sleep: async () => {}
      })
    ).rejects.toMatchObject({ code: 'SOLANA_CONFIRM_TIMEOUT', txHash: TX_SIG });
    expect(runRpc.mock.calls.filter(([method]) => method === 'sendTransaction')).toHaveLength(1);
  });

  it('旧 040 分片把链上失败映射成用户文案时保留 code/txHash', async () => {
    globalThis.fetch = vi.fn(async () =>
      jsonRes({
        jsonrpc: '2.0',
        id: 1,
        result: { value: [{ err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'confirmed' }] }
      })
    );
    const hosts = createHostInstances();
    const err = await hosts.solana.waitForSolanaTxConfirmation(TX_SIG, 2000).catch((e) => e);
    expect(err.code).toBe('SOLANA_TX_FAILED');
    expect(err.txHash).toBe(TX_SIG);
    expect(String(err.message)).toContain(TX_SIG);
  });
});

describe('NEAR FT 账户校验与存储押金规划', () => {
  it('账户归一（小写）+ 语法校验（命名/隐式 64 hex/非法字符）', () => {
    expect(assertNearFtTransferTargets({ contractId: 'USDT.tether-token.near', receiverId: 'Bob.NEAR' })).toEqual({
      contract: 'usdt.tether-token.near',
      dest: 'bob.near'
    });
    const implicit = 'a'.repeat(64);
    expect(assertNearFtTransferTargets({ contractId: 'wrap.near', receiverId: implicit }).dest).toBe(implicit);

    expect(isValidNearAccountIdSyntax('alice.near')).toBe(true);
    expect(isValidNearAccountIdSyntax('sub.alice-01.near')).toBe(true);
    expect(isValidNearAccountIdSyntax('alice@near')).toBe(false);
    expect(isValidNearAccountIdSyntax('-alice.near')).toBe(false);
    expect(isValidNearAccountIdSyntax('a'.repeat(65))).toBe(false);

    expect(() => assertNearFtTransferTargets({ contractId: '', receiverId: 'bob.near' })).toThrowError(/contract/i);
    expect(() => assertNearFtTransferTargets({ contractId: 'wrap.near', receiverId: '' })).toThrowError(/recipient/i);
    expect(() => assertNearFtTransferTargets({ contractId: 'wrap.near', receiverId: 'bob amb' })).toThrowError(
      /recipient/i
    );
  });

  it('存储押金：已注册不补、未注册取 bounds（缺省 0.00125 NEAR）、查询失败不猜', () => {
    expect(nearYoctoToNumber(NEAR_FT_STORAGE_MIN_YOCTO)).toBe(0.00125);

    const registered = planNearFtTransferStorage({ storage: { fetched: true, total: '1' } });
    expect(registered.needsStorageDeposit).toBe(false);
    expect(registered.registered).toBe(true);

    const unregistered = planNearFtTransferStorage({
      storage: { fetched: true, total: null },
      storageMinBound: '1250000000000000000000000',
      nearBalance: 5
    });
    expect(unregistered.needsStorageDeposit).toBe(true);
    expect(unregistered.storageDepositYocto).toBe('1250000000000000000000000');
    expect(unregistered.nearRequired).toBeCloseTo(1.25 + NEAR_FT_STORAGE_GAS_MARGIN_NEAR, 12);

    const fallback = planNearFtTransferStorage({ storage: { fetched: true, total: null }, storageMinBound: 'nope' });
    expect(fallback.storageDepositYocto).toBe(NEAR_FT_STORAGE_MIN_YOCTO);
    expect(fallback.nearRequired).toBeCloseTo(0.00125 + NEAR_FT_STORAGE_GAS_MARGIN_NEAR, 12);

    const unknown = planNearFtTransferStorage({ storage: { fetched: false, total: null } });
    expect(unknown).toEqual({
      needsStorageDeposit: false,
      registered: false,
      storageUnknown: true,
      storageDepositYocto: null,
      nearRequired: null
    });
  });

  it('批量 action 结果整形：缺字段补空值，不伪造成功', () => {
    const minimal = shapeNearBatchOutcome({ result: null, txHash: 'H1', signerId: 'a.near', receiverId: 'b.near' });
    expect(minimal).toEqual({
      status: { SuccessValue: '' },
      transaction: { signer_id: 'a.near', receiver_id: 'b.near', hash: 'H1' },
      receipts_outcome: []
    });

    const full = shapeNearBatchOutcome({
      result: {
        status: { SuccessValue: 'AA==' },
        transaction: { hash: 'H2' },
        receipts_outcome: [{ id: 1 }],
        extra: 7
      },
      txHash: 'calc',
      successValueB64: 'BB==',
      signerId: 's.near',
      receiverId: 'r.near'
    });
    expect(full.transaction.hash).toBe('H2');
    expect(full.transaction.signer_id).toBe('s.near');
    expect(full.status).toEqual({ SuccessValue: 'AA==' });
    expect(full.receipts_outcome).toEqual([{ id: 1 }]);
    expect(full.extra).toBe(7);
  });
});

describe('宿主接线：BTC / Pearl 余额整形与 NEAR FT 账户校验都走 Chains', () => {
  it('fetchBitcoinNativeBalance / fetchPearlNativeBalance 调用 Chains 整形函数', async () => {
    const hosts = createHostInstances();
    globalThis.fetch = vi.fn(async (url) =>
      String(url).includes('blockbook')
        ? jsonRes({ balance: '1049344800', unconfirmedBalance: '0' })
        : jsonRes({
            chain_stats: { funded_txo_sum: 150000, spent_txo_sum: 50000 },
            mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0 }
          })
    );

    const btc = await hosts.bitcoin.fetchBitcoinNativeBalance('bc1ptest');
    expect(btc.formatted).toBeCloseTo(0.001, 12);
    expect(btc.confirmedRaw).toBe('100000');
    expect(bitcoinChains.shapeBitcoinAddressBalance).toHaveBeenCalled();

    const prl = await hosts.pearl.fetchPearlNativeBalance('prl1test');
    expect(prl.formatted).toBeCloseTo(10.493448, 12);
    expect(prl.confirmedRaw).toBe('1049344800');
    expect(pearlChains.shapePearlAddressBalance).toHaveBeenCalled();
    expect(pearlChains.buildPearlApiUrl).toHaveBeenCalled();
  });

  it('executeNearNep141Transfer 在发网络前拦截非法收款账户', async () => {
    const hosts = createHostInstances();
    const err = await hosts.near
      .executeNearNep141Transfer({
        wallet: { nearNamedAccount: 'alice.near', nearPublicKey: 'ed25519:x', nearPrivateKey: 'ed25519:y' },
        tokenContract: 'wrap.near',
        receiverId: 'bob amb',
        amount: 1
      })
      .catch((e) => e);
    expect(String(err.message)).toMatch(/格式无效|Invalid NEAR token contract or recipient/i);
  });
});
