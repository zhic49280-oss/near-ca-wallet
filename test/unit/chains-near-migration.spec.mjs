// 行为单元测试：验证 NEAR / Staking / Storage / Ref-DCL 迁移到 src/chains/near/*.mjs 后的真实执行、
// ESM 模块导出（无私钥泄漏）、本地前置校验、交易构造与错误映射（零源码字符串断言）。
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as txExecMod from '../../src/chains/near/tx-exec.mjs';
import * as keysExecMod from '../../src/chains/near/keys-exec.mjs';
import * as stakingMetricsMod from '../../src/chains/near/staking-metrics.mjs';
import * as stakingExecMod from '../../src/chains/near/staking-exec.mjs';
import * as refDexExecMod from '../../src/chains/near/ref-dex-exec.mjs';
import * as storageMiscMod from '../../src/chains/near/storage-misc.mjs';
import * as earnMultichainExitMod from '../../src/chains/near/earn-multichain-exit.mjs';
import {
  executeNearActionsBatch,
  executeNearNativeTransfer,
  executeNearNep141TransferFlow,
  postNearRpc,
  sendNearActionsWithOutcome
} from '../../src/chains/near/tx-exec.mjs';
import {
  executeRegisterNearNamedAccount,
  executeRequestNearMpcSignature,
  executeRotateNearAccountKey,
  runNearMpcOp
} from '../../src/chains/near/keys-exec.mjs';
import {
  createStakingMetricsCollector,
  readEvmContractCall,
  resolveNearPriceFromRegistry
} from '../../src/chains/near/staking-metrics.mjs';
import {
  executeLegacyMultiChainStaking,
  resolveWalletPoolTokenBalance
} from '../../src/chains/near/staking-exec.mjs';
import {
  localizeLimitSwapError,
  quoteNearDclWithFallback,
  unwrapNearToNative
} from '../../src/chains/near/ref-dex-exec.mjs';
import {
  executeNearStorageReclaimFlow,
  executeNearStorageScan,
  executeWithdrawFromBurrow
} from '../../src/chains/near/storage-misc.mjs';
import {
  executeRedeemErc4626Vault,
  executeUnstakeJupiterDao
} from '../../src/chains/near/earn-multichain-exit.mjs';

const require = createRequire(import.meta.url);
const zh = (z) => z;
const en = (_z, e) => e;

describe('chains-near-esm：7 个 NEAR Chains 模块直接 ESM 导出且私钥零泄漏', () => {
  it('7 个 NEAR Chains 模块只导出函数且不含任何钱包/私钥字段', () => {
    const modules = {
      txExec: txExecMod,
      keysExec: keysExecMod,
      stakingMetrics: stakingMetricsMod,
      stakingExec: stakingExecMod,
      refDexExec: refDexExecMod,
      storageMisc: storageMiscMod,
      earnMultichainExit: earnMultichainExitMod
    };
    const forbidden = new Set(['privateKey', 'nearPrivateKey', 'mnemonic', 'wallet', 'secretKey', 'seed', 'nearPrivateSeedHex']);
    for (const [name, mod] of Object.entries(modules)) {
      const entries = Object.entries(mod);
      expect(entries.length, `${name} must export functions`).toBeGreaterThan(0);
      for (const [k, v] of entries) {
        expect(forbidden.has(k), `${name}.${k} must not leak secret keys`).toBe(false);
        expect(typeof v).toBe('function');
      }
    }
  });
});

describe('tx-exec.mjs：RPC 池、Native 转账与 NEP-141 存储押金闭环', () => {
  it('postNearRpc 遇到 Infra abort 错误走 translateInfraError', async () => {
    const infra = { ERR_ABORTED: 'ERR_ABORTED', success: (v) => v, retry: () => {} };
    const pool = { run: async () => { const e = new Error('raw'); e.code = 'ERR_ABORTED'; throw e; } };
    await expect(postNearRpc({
      infra,
      pool,
      fetchJson: async () => ({}),
      classify: () => ({ accept: true }),
      translateInfraError: () => new Error('请求已取消'),
      payload: {},
      translate: zh
    })).rejects.toThrow('请求已取消');
  });

  it('executeNearNativeTransfer 缺收款地址或金额非正数时不发网络请求', async () => {
    let rpcCalled = false;
    await expect(executeNearNativeTransfer({
      accountChains: { shapeNearSignerCredentials: () => ({}) },
      ensureSigningKeys: async (w) => w,
      validateBalance: () => {},
      toBaseUnits: () => '0',
      rpcPost: async () => { rpcCalled = true; },
      receiverId: '',
      amountNear: '1',
      translate: en
    })).rejects.toThrow('Missing NEAR recipient account');
    expect(rpcCalled).toBe(false);
  });

  it('executeNearNep141TransferFlow 在确认未注册时先补 storage_deposit 再发 ft_transfer', async () => {
    const calls = [];
    const wallet = {
      nearNamedAccount: 'alice.near',
      nearPublicKey: 'ed25519:pk',
      nearPrivateKey: 'ed25519:sk',
      nearBalance: 2.0,
      nearNep141Balances: { 'usdt.tether-token.near': { formatted: 50 } }
    };
    const res = await executeNearNep141TransferFlow({
      accountChains: {
        shapeNearSignerCredentials: (w) => ({ accountId: w.nearNamedAccount, publicKeyStr: w.nearPublicKey, privateKeyStr: w.nearPrivateKey }),
        queryNearStorageBalance: async () => ({ fetched: true, registered: false, total: null }),
        queryNearStorageMinimum: async () => '1250000000000000000000',
        queryNearFtBalance: async () => '50000000'
      },
      ensureSigningKeys: async (w) => w,
      validateBalance: () => {},
      resolveChainBalance: () => 2.0,
      toBaseUnits: (amt, dec) => String(BigInt(Math.round(Number(amt) * 10 ** dec))),
      fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** dec),
      rpcPost: async () => ({}),
      signFunctionCall: async (p) => { calls.push(p); return `tx_${p.methodName}`; },
      explorerBase: 'https://nearblocks.io/txns/',
      translate: en,
      wallet,
      tokenContract: 'usdt.tether-token.near',
      receiverId: 'bob.near',
      amount: 10,
      decimals: 6,
      tokenSymbol: 'USDt'
    });

    expect(res.txHash).toBe('tx_ft_transfer');
    expect(calls.map((c) => c.methodName)).toEqual(['storage_deposit', 'ft_transfer']);
    expect(calls[0].depositYocto).toBe('1250000000000000000000');
    expect(JSON.parse(calls[1].argsJson)).toEqual({ receiver_id: 'bob.near', amount: '10000000' });
  });

  it('executeNearActionsBatch 与 sendNearActionsWithOutcome 完整传递结果与回执回调', async () => {
    let lastOutcome = null;
    const out = await sendNearActionsWithOutcome({
      accountChains: {
        sendNearActions: async () => ({ txHash: 'BATCH_TX', successValueB64: 'e30=', result: { status: { SuccessValue: 'e30=' } } })
      },
      cryptoEngine: { ed25519SignAsync: async () => new Uint8Array(64) },
      rpcPost: async () => ({}),
      accountId: 'alice.near',
      publicKeyStr: 'ed25519:pk',
      privateKeyStr: 'ed25519:sk',
      receiverId: 'bob.near',
      actionsBytes: new Uint8Array([1]),
      onOutcome: (s) => { lastOutcome = s; }
    });
    expect(lastOutcome.txHash).toBe('BATCH_TX');

    const batch = await executeNearActionsBatch({
      accountChains: {
        shapeNearSignerCredentials: (w) => ({ accountId: w.nearNamedAccount, publicKeyStr: w.nearPublicKey, privateKeyStr: w.nearPrivateKey }),
        encodeActionList: () => ({ bytes: new Uint8Array([2]), count: 1 }),
        shapeNearBatchOutcome: ({ txHash, signerId, receiverId }) => ({ status: { SuccessValue: '' }, transaction: { hash: txHash, signer_id: signerId, receiver_id: receiverId }, receipts_outcome: [] })
      },
      ensureSigningKeys: async (w) => w,
      sendActionsWithOutcome: async () => out,
      explorerBase: 'https://nearblocks.io/txns/',
      wallet: { nearNamedAccount: 'alice.near', nearPublicKey: 'ed25519:pk', nearPrivateKey: 'ed25519:sk' },
      receiverId: 'bob.near',
      actions: [{ type: 'Transfer', amountNear: '1' }]
    });
    expect(batch.txHash).toBe('BATCH_TX');
    expect(batch.outcome.transaction.signer_id).toBe('alice.near');
  });
});

describe('keys-exec.mjs：换钥保护、命名账户余额预检与 MPC 解码', () => {
  it('executeRotateNearAccountKey 遇到 NEAR_KEYS_ROTATE_UNCONFIRMED 抛出安全中文文案', async () => {
    await expect(executeRotateNearAccountKey({
      keysChains: {
        rotateNearAccessKey: async () => { const e = new Error('unconfirmed'); e.code = 'NEAR_KEYS_ROTATE_UNCONFIRMED'; throw e; }
      },
      cryptoEngine: { deriveNearFromSeedAsync: async () => ({ nearPublicKey: 'ed25519:new', nearPrivateKey: 'ed25519:newsk' }) },
      wallet: { nearNamedAccount: 'alice.near', nearPublicKey: 'ed25519:old', nearPrivateKey: 'ed25519:oldsk' },
      newMnemonic: 'test mnemonic',
      ensureSigningKeys: async (w) => w,
      getCreds: (w) => ({ accountId: w.nearNamedAccount, publicKeyStr: w.nearPublicKey, privateKeyStr: w.nearPrivateKey }),
      validateBalance: () => {},
      rpcPost: async () => ({}),
      translate: zh
    })).rejects.toThrow('新密钥已提交但尚未在链上确认');
  });

  it('executeRegisterNearNamedAccount 非法域名本地拦截且零 RPC', async () => {
    let called = false;
    await expect(executeRegisterNearNamedAccount({
      accountChains: {},
      newAccountId: 'bad_domain.testnet',
      rpcPost: async () => { called = true; },
      translate: en
    })).rejects.toThrow('Enter a valid .near account ID');
    expect(called).toBe(false);
  });

  it('executeRequestNearMpcSignature + runNearMpcOp 正确组装请求并解码 SuccessValue', async () => {
    const res = await executeRequestNearMpcSignature({
      mpcChains: {
        buildMpcSignRequest: () => ({ requestBody: { request: { payload: [1], path: 'ethereum-1', key_version: 0 } }, isEddsa: false }),
        decodeMpcSuccessValueJson: (b64) => JSON.parse(Buffer.from(b64, 'base64').toString('utf8'))
      },
      wallet: { nearNamedAccount: 'alice.near', nearPublicKey: 'ed25519:pk', nearPrivateKey: 'ed25519:sk' },
      payloadHash32Bytes: new Uint8Array(32),
      ensureSigningKeys: async (w) => w,
      validateBalance: () => {},
      fromBaseUnits: () => '0.000001',
      decodeBase64: (s) => Uint8Array.from(Buffer.from(s, 'base64')),
      v1SignerContract: 'v1.signer',
      explorerBase: 'https://nearblocks.io/txns/',
      isDirectCall: () => true,
      directCallWithOutcome: async () => ({
        txHash: 'MPC_1',
        successValueB64: Buffer.from(JSON.stringify({ big_r: { affine_point: '02aa' } })).toString('base64')
      }),
      translate: en
    });
    expect(res.txHash).toBe('MPC_1');
    expect(res.domainId).toBe(0);
    expect(res.mpcSignature).toEqual({ big_r: { affine_point: '02aa' } });

    expect(() => runNearMpcOp({
      mpcChains: {},
      run: () => { const e = new Error('bad'); e.code = 'NEAR_MPC_EDDSA_PAYLOAD_TOO_LARGE'; throw e; },
      translate: zh
    })).toThrow('1232');
  });
});

describe('staking-metrics.mjs & staking-exec.mjs：指标缓存、单飞与多链质押执行', () => {
  it('readEvmContractCall 对 0x 或未知链返回 null，有效结果返回 hex', async () => {
    expect(await readEvmContractCall({ evmChains: {}, callEvmRpc: async () => ({ result: '0x01' }), chainKey: 'eth', to: '0x1', data: '0x2' })).toBeNull();
    expect(await readEvmContractCall({ evmChains: { eth: { chainId: 1 } }, callEvmRpc: async () => ({ result: '0x' }), chainKey: 'eth', to: '0x1', data: '0x2' })).toBeNull();
    expect(await readEvmContractCall({ evmChains: { eth: { chainId: 1 } }, callEvmRpc: async () => ({ result: '0x1234' }), chainKey: 'eth', to: '0x1', data: '0x2' })).toBe('0x1234');
  });

  it('createStakingMetricsCollector 单飞去重并在 TTL 内命中内存缓存', async () => {
    let collectCalls = 0;
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v) };
    const pools = [{ id: 'p1', apy: 5.5 }];
    const run = createStakingMetricsCollector({
      getMetricsDomain: () => ({
        STAKING_METRICS_CACHE_TTL_MS: 300_000,
        LLAMA_FRESH_TTL_MS: 60_000,
        LLAMA_STALE_TTL_MS: 3_600_000,
        collectStakingMetrics: async () => {
          collectCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return { persistLlama: true, llamaCache: { ts: Date.now(), data: [{ pool: 'x' }] } };
        }
      }),
      getPorts: () => ({ pools }),
      getStorage: () => storage
    });

    const [a, b] = await Promise.all([run({}), run({})]);
    expect(a).toBe(pools);
    expect(b).toBe(pools);
    expect(collectCalls).toBe(1);
    expect(JSON.parse(store.get('near_ca_llama_pools_v1')).data).toEqual([{ pool: 'x' }]);

    await run({ useCache: true });
    expect(collectCalls).toBe(1);
    expect(resolveNearPriceFromRegistry({
      getTokenRegistry: () => ({ LIVE_DEFUSE_TOKENS: [{ symbol: 'NEAR', price: 4.25 }] }),
      getGlobalState: () => null
    })).toBe(4.25);
  });

  it('resolveWalletPoolTokenBalance 与 executeLegacyMultiChainStaking 正确处理 Burrow wNEAR+NEAR 组合余额', async () => {
    const wallet = {
      nearNamedAccount: 'alice.near',
      nearPublicKey: 'ed25519:pk',
      nearPrivateKey: 'ed25519:sk',
      nearBalance: 2.0,
      nativeBalances: { near: 2.0 },
      nearNep141Balances: { 'wrap.near': { raw: '1000000000000000000000000', formatted: 1.0 } },
      erc20Balances: { base_0xabc: 42 }
    };
    expect(resolveWalletPoolTokenBalance(wallet, { chain: 'base', isTokenStake: true, tokenContract: '0xAbC' }, () => 0)).toBe(42);

    const validated = [];
    const pool = { id: 'burrow_near_wnear', chain: 'near', chainLabel: 'NEAR', inSymbol: 'NEAR', outSymbol: 'bNEAR', isTokenStake: true, isBurrowSupply: true, isNativeWrapSupply: true, tokenContract: 'wrap.near', contract: 'contract.main.burrow.near', decimals: 24 };
    const res = await executeLegacyMultiChainStaking({
      wallet,
      poolId: 'burrow_near_wnear',
      amount: 2.5,
      ports: {
        t: en,
        explorerBase: 'https://nearblocks.io/txns/',
        defaultGasBuffers: { near: 0.05 },
        findPool: () => pool,
        resolveChainBalance: () => 2.0,
        validateBalance: (v) => validated.push(v),
        ensureSigningKeys: async (w) => w,
        requireNearStakeChains: () => ({
          executeNearStakeSession: async () => 'BURROW_TX'
        })
      }
    });
    expect(res.txHash).toBe('BURROW_TX');
    expect(validated[0].isNative).toBe(false);
    expect(validated[0].tokenBalance).toBe(3.0); // 1 wNEAR + 2 NEAR
  });
});

describe('ref-dex-exec.mjs & storage-misc.mjs & earn-multichain-exit.mjs：链上参数与错误文案', () => {
  it('quoteNearDclWithFallback、localizeLimitSwapError 与 unwrapNearToNative 行为正确', async () => {
    const refDexChains = require('../../src/chains/near/ref-dex.mjs');
    const same = await quoteNearDclWithFallback({
      refDexChains, dclContractId: 'dclv2.ref-labs.near', dclPools: {},
      tokenIn: 'near', tokenOut: 'wrap.near', amountRaw: '100', translate: en
    });
    expect(same.ok).toBe(false);
    expect(same.error).toBe('Invalid quote parameters');

    expect(localizeLimitSwapError({ code: 'LIMIT_SWAP_NO_TX_HASH' }, zh).message).toBe('NEAR 兑换未返回交易哈希');
    const calls = [];
    await unwrapNearToNative({ resolvedWallet: { nearPublicKey: 'pk', nearPrivateKey: 'sk' }, accountId: 'alice.near', amountYocto: '0', signFunctionCall: async (c) => calls.push(c) });
    expect(calls).toHaveLength(0);
    await unwrapNearToNative({ resolvedWallet: { nearPublicKey: 'pk', nearPrivateKey: 'sk' }, accountId: 'alice.near', amountYocto: '500', signFunctionCall: async (c) => { calls.push(c); return 'UNWRAP_TX'; } });
    expect(calls[0].methodName).toBe('near_withdraw');
    expect(calls[0].depositYocto).toBe('1');
  });

  it('storage-misc.mjs 扫描/注销与 Burrow max 提取跳过多余 get_asset RPC', async () => {
    const viewCalls = [];
    const storageTools = await import('../../src/domain/tools/near-storage.mjs');
    const earnRedeem = await import('../../src/domain/earn/redeem.mjs');
    const earnErrors = await import('../../src/domain/earn/errors.mjs');

    const scanRes = await executeNearStorageScan({
      tools: storageTools,
      nearAccountId: 'ALICE.near',
      fetchAccountFt: async () => ({ tokens: [{ contract_id: 'usdc.near', balance: '0' }] }),
      viewContractCall: async (cid, method) => {
        viewCalls.push(`${cid}:${method}`);
        if (cid === 'usdc.near' && method === 'storage_balance_of') return { total: '1250000000000000000000', available: '0' };
        if (cid === 'usdc.near' && method === 'ft_balance_of') return '0';
        return null;
      },
      registry: { DEX_CHAIN_TOKENS: { near: [{ contractAddress: 'usdc.near', symbol: 'USDC', decimals: 6 }] } },
      fromBaseUnits: (r) => r,
      translate: en
    });
    expect(scanRes.emptyCount).toBe(1);
    expect(scanRes.accounts[0].contractId).toBe('usdc.near');

    await expect(executeNearStorageReclaimFlow({
      tools: storageTools,
      storageChains: { sendStorageUnregister: async () => 'UNREG_TX' },
      wallet: { nearNamedAccount: 'alice.near', nearPublicKey: 'pk', nearPrivateKey: 'sk', nearBalance: 1 },
      contracts: [],
      ensureSigningKeys: async (w) => w,
      resolveChainBalance: () => 1,
      validateBalance: () => {},
      viewContractCall: async () => '0',
      signFunctionCall: async () => 'UNREG_TX',
      translate: zh
    })).rejects.toThrow();

    const burrowViewCalls = [];
    const sent = [];
    const wRes = await executeWithdrawFromBurrow({
      wallet: { nearNamedAccount: 'alice.near', nearPublicKey: 'pk', nearPrivateKey: 'sk', nearBalance: 1 },
      tokenContract: 'wrap.near',
      amount: 'max',
      earnRedeem,
      earnErrors,
      ensureSigningKeys: async (w) => w,
      resolveChainBalance: () => 1,
      viewContractCall: async (cid, m) => { burrowViewCalls.push(`${cid}:${m}`); return null; },
      signFunctionCall: async (c) => { sent.push(c); return 'BURROW_W'; },
      explorerBase: 'https://nearblocks.io/txns/',
      translate: en
    });
    expect(wRes.txHash).toBe('BURROW_W');
    expect(burrowViewCalls).toEqual([]);
    expect(sent[0].methodName).toBe('execute');
  });

  it('earn-multichain-exit.mjs 处理 Ethena sUSDe 冷却与 Jupiter DAO Escrow 解码', async () => {
    const earnRedeem = await import('../../src/domain/earn/redeem.mjs');
    const earnExit = await import('../../src/domain/earn/exit.mjs');
    const earnErrors = await import('../../src/domain/earn/errors.mjs');
    const ethers = require('../../ethers.umd.min.js');

    const sentEvm = [];
    const ethenaRes = await executeRedeemErc4626Vault({
      wallet: { evmPrivateKey: '0x' + '11'.repeat(32), evmAddress: '0x1111111111111111111111111111111111111111', nativeBalances: { eth: 0.5 } },
      poolId: 'ethena_susde',
      shares: 'max',
      mode: 'auto',
      findPool: () => ({ id: 'ethena_susde', chain: 'eth', chainLabel: 'Ethereum', contract: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', isErc4626: true }),
      earnRedeem,
      earnErrors,
      ensureSigningKeys: async (w) => w,
      resolveChainBalance: () => 0.5,
      gasBuffers: { eth: 0.005 },
      getEthersLib: () => ethers,
      resolveEvmSender: (w) => w.evmAddress,
      ethReadCall: async (_chain, _to, data) => {
        if (data.startsWith('0x70a08231')) return '0x' + (1000n).toString(16).padStart(64, '0');
        if (data.startsWith('0x35269315')) return '0x' + (604800n).toString(16).padStart(64, '0');
        return '0x' + '0'.repeat(128);
      },
      sliceEvmUint256WordHex: (hex, idx) => BigInt('0x' + hex.replace(/^0x/, '').slice(idx * 64, (idx + 1) * 64)).toString(),
      sendEvmContractCall: async (tx) => { sentEvm.push(tx); return { txHash: 'ETHENA_CD' }; },
      translate: en
    });
    expect(ethenaRes.step).toBe('cooldown_started');
    expect(sentEvm[0].data.startsWith('0x')).toBe(true);

    // Construct a 162-byte Jupiter Escrow buffer with amount=5000000 (offset 105), endsAt=0 (offset 121), isMaxLock=1 (offset 161)
    const escrowBuf = new Uint8Array(162);
    new DataView(escrowBuf.buffer).setBigUint64(105, 5_000_000n, true);
    escrowBuf[161] = 1;
    const sentSol = [];
    const jupRes = await executeUnstakeJupiterDao({
      wallet: { solAddress: '11111111111111111111111111111111', solPrivateSeedHex: '22'.repeat(32), nativeBalances: { sol: 1 } },
      action: 'auto',
      earnExit,
      earnErrors,
      ensureSigningKeys: async (w) => w,
      resolveChainBalance: () => 1,
      gasBuffers: { sol: 0.01 },
      splTokenProgramId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      findSolanaPdaAsync: async () => ({ address: 'EscrowPda11111111111111111111111111111111', bytes: new Uint8Array(32) }),
      base58Decode: () => new Uint8Array(32),
      base64ToBytes: (b) => Uint8Array.from(Buffer.from(b, 'base64')),
      hexToBytes: (h) => Uint8Array.from(Buffer.from(h, 'hex')),
      decodeU64LE: (buf, off) => new DataView(buf.buffer, buf.byteOffset + off, 8).getBigUint64(0, true),
      callSolanaRpc: async () => ({ value: { data: [Buffer.from(escrowBuf).toString('base64')] } }),
      buildAndBroadcastSolanaInstructions: async ({ instructions }) => { sentSol.push(...instructions); return { txHash: 'JUP_CD' }; },
      translate: en
    });
    expect(jupRes.step).toBe('cooldown_started');
    expect(Buffer.from(sentSol[0].data).toString('hex')).toBe('a39da184b36b7f8f00');
  });
});
