// 接线测试：旧分片（110/130）的薄 delegate 必须把真实执行交给 Domain 执行用例，
// 并在桥接缺失时显式回退旧实现 + console.warn 留痕。这里加载真实产物 src/chain-contracts.js
// （npm run build 生成），注入 spy 桥接观察端口形状与调用，不依赖源码字符串匹配。
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const bundle = require('../../src/app-bundle.js');
const contracts = bundle.contracts;

const WALLET_WITHOUT_KEYS = { nearAddress: 'alice.near', nativeBalances: { near: 5 } };

describe('legacy shard delegates · earn', () => {
  beforeEach(() => { bundle.installContractsDomainPorts(); });
  afterEach(() => { bundle.installContractsDomainPorts(); vi.restoreAllMocks(); });

  it('routes NEAR staking through contracts domain earn port with injected ports', async () => {
    const captured = [];
    bundle.installContractsDomainPorts({
      earn: {
        executeEarnStake: async ({ request, ports }) => {
          captured.push({ request, ports });
          return { txHash: 'bridge-tx', poolId: request.poolId, amount: Number(request.amount) };
        }
      }
    });
    const res = await contracts.executeOnChainStaking({ wallet: WALLET_WITHOUT_KEYS, poolId: 'metapool_stnear', amount: 2 });
    expect(res).toEqual({ txHash: 'bridge-tx', poolId: 'metapool_stnear', amount: 2 });
    expect(captured).toHaveLength(1);
    expect(captured[0].request).toMatchObject({ poolId: 'metapool_stnear', amount: 2 });
    const ports = captured[0].ports;
    for (const name of ['findPool', 'readChainBalance', 'readTokenBalance', 'readWrappedBalance', 'readWrappedRaw', 'validateBalance', 'ensureSigningKeys', 'ensureStorage', 'nearCall', 'fromBaseUnits']) {
      expect(typeof ports[name], `port ${name}`).toBe('function');
    }
    expect(ports.explorerBase).toMatch(/^https?:\/\//);
    expect(ports.findPool('metapool_stnear')).toMatchObject({ chain: 'near' });
    // 端口不发请求：读余额是纯本地读取。
    expect(ports.readChainBalance('near')).toBe(5);
    expect(ports.readWrappedBalance('wrap.near')).toBe(0);
  });

  it('falls back to the legacy executor with a warning when the bridge is missing', async () => {
    bundle.installContractsDomainPorts({ earn: null });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(contracts.executeOnChainStaking({ wallet: WALLET_WITHOUT_KEYS, poolId: 'metapool_stnear', amount: 2 }))
      .rejects.toThrowError(/NEAR 私钥不可用|NEAR private key unavailable/);
    expect(warn.mock.calls.some((args) => String(args[0]).includes('Domain execute bridge unavailable'))).toBe(true);
  });

  it('keeps the public alias identical to the delegate', () => {
    expect(contracts.executePoolStake).toBe(contracts.executeOnChainStaking);
  });
});

describe('legacy shard delegates · limit / DCL', () => {
  beforeEach(() => { bundle.installContractsDomainPorts(); });
  afterEach(() => { bundle.installContractsDomainPorts(); vi.restoreAllMocks(); });

  it('routes DCL swaps through injected limit port with swap ports', async () => {
    const captured = [];
    bundle.installContractsDomainPorts({
      limit: {
        executeNearDclSwap: async ({ request, ports }) => {
          captured.push({ request, ports });
          return { txHash: 'dcl-tx', amountIn: request.amountRaw, tokenIn: request.tokenIn };
        },
        executeNearRefSwap: async ({ request, ports }) => {
          captured.push({ request, ports });
          return { txHash: 'ref-tx', amountIn: request.amountRaw };
        }
      }
    });
    const dcl = await contracts.executeNearDclPoolSwap({
      wallet: WALLET_WITHOUT_KEYS, tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '1000', inputDecimals: 6
    });
    expect(dcl).toEqual({ txHash: 'dcl-tx', amountIn: '1000', tokenIn: 'usdc.near' });
    const ports = captured[0].ports;
    for (const name of ['validateBalance', 'ensureSigningKeys', 'getSender', 'quoteDcl', 'quoteRef', 'readWrapBalance', 'prepareFunding', 'nearCall', 'unwrap']) {
      expect(typeof ports[name], `port ${name}`).toBe('function');
    }
    expect(ports.explorerBase).toMatch(/^https?:\/\//);

    const ref = await contracts.executeNearRefFinanceSwap({
      wallet: WALLET_WITHOUT_KEYS, tokenIn: 'wrap.near', tokenOut: 'usdc.near', amountRaw: '10', inputDecimals: 24
    });
    expect(ref).toEqual({ txHash: 'ref-tx', amountIn: '10' });
  });

  it('reports missing signer credentials through the port, not a fake success', async () => {
    const signals = [];
    bundle.installContractsDomainPorts({
      limit: {
        executeNearDclSwap: async ({ ports }) => {
          ports.validateBalance({ tokenSymbol: 'NEAR', amount: 1, isNative: false, gasBuffer: 0.01, tokenBalance: 1, useChainBalance: false });
          await ports.ensureSigningKeys();
          return { sender: ports.getSender() };
        }
      }
    });
    await expect(contracts.executeNearDclPoolSwap({
      wallet: WALLET_WITHOUT_KEYS, tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '1000', inputDecimals: 6
    })).rejects.toThrowError(/NEAR|签名/);
    expect(signals).toEqual([]);
  });

  it('runs the same Domain executor when no browser bridge is present (no second legacy implementation)', async () => {
    // 桥接缺失时不再回退旧执行器：改为 safeRequire 同一份 Domain 模块，因此入参校验与文案完全一致。
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(contracts.executeNearDclPoolSwap({ wallet: null, tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '1000' }))
      .rejects.toThrowError(/钱包对象不可用|Wallet is required/);
    await expect(contracts.executeNearRefFinanceSwap({ wallet: null, tokenIn: 'wrap.near', tokenOut: 'usdc.near', amountRaw: '10' }))
      .rejects.toThrowError(/钱包对象不可用|Wallet is required/);
    expect(warn.mock.calls.some((args) => String(args[0]).includes('falling back to legacy'))).toBe(false);
  });

  it('rejects a non-positive swap amount before any signing (Domain validation, localized)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(contracts.executeNearDclPoolSwap({
      wallet: WALLET_WITHOUT_KEYS, tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '0'
    })).rejects.toThrowError(/兑换数量必须大于 0|Swap amount must be positive/);
    expect(warn.mock.calls.some((args) => String(args[0]).includes('falling back to legacy'))).toBe(false);
  });
});

describe('legacy shard delegates · real domain execution (stubbed signing boundary)', () => {
  const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

  beforeEach(() => { bundle.installContractsDomainPorts(); });
  afterEach(() => { bundle.installContractsDomainPorts(); vi.restoreAllMocks(); });

  it('drives xRHEA stake through Domain and the real NEAR call boundary', async () => {
    const cryptoEngine = require('../../src/app-bundle.js').crypto;
    const keys = await cryptoEngine.deriveAllChainKeysAsync(MNEMONIC);
    bundle.installContractsDomainPorts({ earn: await import('../../src/domain/earn/index.mjs') });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline in unit test'));
    const sent = [];
    const original = contracts.signAndSendNearFunctionCall;
    contracts.signAndSendNearFunctionCall = async (params) => {
      sent.push(params);
      return `tx_${params.receiverId}_${params.methodName}`;
    };
    try {
      const wallet = {
        nearNamedAccount: 'alice.near',
        nearPublicKey: keys.nearPublicKey,
        nearPrivateKey: keys.nearPrivateKey,
        nativeBalances: { near: 5 },
        nearNep141Balances: { 'token.rhealab.near': { raw: '100000000000000000000', formatted: 100 } }
      };
      const res = await contracts.executeOnChainStaking({ wallet, poolId: 'rhea_xrhea', amount: 10 });
      expect(res.poolId).toBe('rhea_xrhea');
      expect(res.txHash).toBe('tx_token.rhealab.near_ft_transfer_call');
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        receiverId: 'token.rhealab.near',
        methodName: 'ft_transfer_call',
        gas: '80000000000000',
        depositYocto: '1'
      });
      expect(JSON.parse(sent[0].argsJson)).toEqual({
        receiver_id: 'xtoken.rhealab.near',
        amount: '10000000000000000000',
        msg: ''
      });
    } finally {
      contracts.signAndSendNearFunctionCall = original;
    }
  });

  it('drives Burrow wNEAR supply through Domain (wrap -> supply order)', async () => {
    const cryptoEngine = require('../../src/app-bundle.js').crypto;
    const keys = await cryptoEngine.deriveAllChainKeysAsync(MNEMONIC);
    bundle.installContractsDomainPorts({ earn: await import('../../src/domain/earn/index.mjs') });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline in unit test'));
    const sent = [];
    const original = contracts.signAndSendNearFunctionCall;
    contracts.signAndSendNearFunctionCall = async (params) => {
      sent.push(`${params.receiverId}:${params.methodName}:${params.depositYocto}`);
      return `tx_${sent.length}`;
    };
    try {
      const wallet = {
        nearNamedAccount: 'alice.near',
        nearPublicKey: keys.nearPublicKey,
        nearPrivateKey: keys.nearPrivateKey,
        nativeBalances: { near: 3 },
        nearNep141Balances: { 'wrap.near': { raw: '0', formatted: 0 } }
      };
      const res = await contracts.executeOnChainStaking({ wallet, poolId: 'burrow_near_wnear', amount: 2 });
      expect(res.txHash).toBe('tx_2');
      expect(sent).toEqual([
        'wrap.near:near_deposit:2000000000000000000000000',
        'wrap.near:ft_transfer_call:1'
      ]);
    } finally {
      contracts.signAndSendNearFunctionCall = original;
    }
  });
});
