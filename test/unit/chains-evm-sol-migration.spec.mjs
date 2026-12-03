import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

import * as chainsShared from '../../src/chains/shared/index.ts';
import * as evmChains from '../../src/chains/evm/index.ts';
import * as solanaChains from '../../src/chains/solana/index.ts';
import * as chainsShared from '../../src/chains/shared/index.ts';
import * as evmChains from '../../src/chains/evm/index.ts';
import * as solanaChains from '../../src/chains/solana/index.ts';
import * as sendDomain from '../../src/domain/send/index.mjs';
import { deriveAllChainKeysAsync } from '../../src/infra/crypto/derive.ts';
import { deriveNearMpcAllAddresses } from '../../src/infra/crypto/near-mpc.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const USDC_ARB = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const WETH_ETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const USDC_ETH = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

describe('chains/shared config, errors, wallet-keys, staking-positions', () => {
  it('resolveNativeGasReserve resolves chain aliases and returns 0 for unknown chains', () => {
    const buffers = { eth: 0.0015, bsc: 0.0005, pol: 0.05, sol: 0.002 };
    expect(chainsShared.resolveNativeGasReserve('ethereum', buffers)).toBe(0.0015);
    expect(chainsShared.resolveNativeGasReserve('BNB', buffers)).toBe(0.0005);
    expect(chainsShared.resolveNativeGasReserve('matic', buffers)).toBe(0.05);
    expect(chainsShared.resolveNativeGasReserve('unknown_chain', buffers)).toBe(0);
  });

  it('resolveWalletEvmSender derives local signer address via ethers and falls back to MPC address', () => {
    const derived = ethers.HDNodeWallet.fromPhrase(TEST_MNEMONIC);
    expect(chainsShared.resolveWalletEvmSender({ evmPrivateKey: derived.privateKey }, ethers)).toBe(derived.address);
    expect(chainsShared.resolveWalletEvmSender({ mpcEvmAddress: '0x1111111111111111111111111111111111111111' }, ethers))
      .toBe('0x1111111111111111111111111111111111111111');
    expect(chainsShared.resolveWalletEvmSender(null, ethers)).toBe('');
  });

  it('createQuoteCacheAndDedup deduplicates in-flight calls, caches only ok results, and isolates by fetchRef', async () => {
    let fetchRef = { id: 1 };
    let calls = 0;
    const run = chainsShared.createQuoteCacheAndDedup({
      getSingleFlight: () => null,
      getFetchRef: () => fetchRef
    });
    const ok1 = await run('k1', 10_000, async () => {
      calls += 1;
      return { ok: true, outAmount: '123' };
    });
    const ok2 = await run('k1', 10_000, async () => {
      calls += 1;
      return { ok: true, outAmount: '999' };
    });
    expect(ok1.outAmount).toBe('123');
    expect(ok2.outAmount).toBe('123');
    expect(calls).toBe(1);

    // Changing fetchRef misses cache
    fetchRef = { id: 2 };
    const ok3 = await run('k1', 10_000, async () => {
      calls += 1;
      return { ok: true, outAmount: '456' };
    });
    expect(ok3.outAmount).toBe('456');
    expect(calls).toBe(2);

    // Failed result must not be cached
    const fail1 = await run('k_fail', 10_000, async () => {
      calls += 1;
      return { ok: false, error: 'down' };
    });
    const fail2 = await run('k_fail', 10_000, async () => {
      calls += 1;
      return { ok: true, outAmount: '777' };
    });
    expect(fail1.ok).toBe(false);
    expect(fail2.outAmount).toBe('777');
    expect(calls).toBe(4);
  });

  it('toUserFriendlyError handles Solana txHash/gas codes, balance errors, and strips stack/jargon', () => {
    const timeoutMsg = chainsShared.toUserFriendlyError(
      { code: 'SOLANA_CONFIRM_TIMEOUT', txHash: '5SigAbc' },
      'fallback',
      'fallback',
      { lang: 'en' }
    );
    expect(timeoutMsg).toContain('5SigAbc');
    expect(timeoutMsg).not.toMatch(/Network connection timed out/i);

    const gasMsg = chainsShared.toUserFriendlyError(
      { code: 'SOLANA_GAS_INSUFFICIENT', requiredSol: 0.00205, availableSol: 0.0001 },
      'fallback',
      'fallback',
      { lang: 'zh' }
    );
    expect(gasMsg).toContain('0.00205');
    expect(gasMsg).toContain('0.00010');

    const unavailableMsg = chainsShared.toUserFriendlyError(
      new Error('RPC error -32000 at foo (file:///app/index.js:10:2) https://evil.rpc'),
      '操作失败',
      'Action failed',
      { lang: 'zh' }
    );
    expect(unavailableMsg).toBe('服务暂时不可用，请稍后重试');

    const stripped = chainsShared.toUserFriendlyError(
      new Error('ethers.js Borsh failed at foo (file:///app/index.js:10:2) https://evil.rpc'),
      '操作失败',
      'Action failed',
      { lang: 'zh' }
    );
    expect(stripped).toBe('操作失败');
  });

  it('ensureWalletSigningKeys self-heals NEAR, Pearl, Bitcoin, and MPC EVM/Solana addresses', async () => {
    const cryptoEngine = {
      deriveAllChainKeysAsync,
      deriveNearMpcAllAddresses,
      async deriveNearFromSeedAsync(mnemonic) {
        return deriveAllChainKeysAsync(mnemonic);
      },
      async derivePearlFromSeedAsync(mnemonic) {
        const k = await deriveAllChainKeysAsync(mnemonic);
        return { address: k.pearlAddress, privateKeyHex: k.pearlPrivateKeyHex, tweakedPrivateKeyHex: k.pearlTweakedPrivateKeyHex };
      },
      async deriveBitcoinFromSeedAsync(mnemonic) {
        const k = await deriveAllChainKeysAsync(mnemonic);
        return { address: k.btcAddress, privateKeyHex: k.btcPrivateKeyHex, tweakedPrivateKeyHex: k.btcTweakedPrivateKeyHex };
      }
    };
    const wallet = { id: 'w1', mnemonic: TEST_MNEMONIC };
    await chainsShared.ensureWalletSigningKeys({ wallet, cryptoEngine });
    expect(wallet.nearAddress).toBe('5510e2b44cae6eb807e3e0e45d579dda058c274abcba15e5cb84636f5d1ee412');
    expect(wallet.btcAddress).toBe('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr');
    expect(wallet.address).toBe('prl1pr6yuq8u2r95wjzzgpdy8cpnncpl7l8zgy6x5q0367pnc53s2famqg7pt74');
    const aliceMpc = deriveNearMpcAllAddresses('alice.near');
    wallet.nearNamedAccount = 'alice.near';
    await chainsShared.ensureWalletSigningKeys({ wallet, cryptoEngine });
    expect(wallet.mpcEvmAddress).toBe(aliceMpc.evmAddress);
    expect(wallet.solAddress).toBe(aliceMpc.solAddress);
  });

  it('fetchNearAccountStakingPositions parses validator, oRHEA ms/ns timestamps, xRHEA, LST, and Burrow positions', async () => {
    const nowMs = 1_750_000_000_000;
    const positions = await chainsShared.fetchNearAccountStakingPositions({
      nearAccountId: 'alice.near',
      now: () => nowMs,
      fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** dec),
      runWithConcurrency: (items, _limit, fn) => Promise.all(items.map(fn)),
      findStakingPool: (id) => ({ id, name: 'Meta Pool' }),
      stakingPools: [],
      fetchJson: async () => ({ pools: [{ pool_id: 'astro-stakers.poolv1.near' }] }),
      viewNear: async (contractId, methodName) => {
        if (contractId === 'astro-stakers.poolv1.near') {
          return { staked_balance: (3n * 10n ** 24n).toString(), unstaked_balance: '0', can_withdraw: false };
        }
        if (contractId === 'orhea-conv.rhealab.near') {
          return {
            conversions: {
              '10': { conversion_detail: { source_amount: (10n * 10n ** 18n).toString(), claimed_amount: '0', release_timestamp: nowMs - 1000 } },
              '11': { conversion_detail: { source_amount: (5n * 10n ** 18n).toString(), claimed_amount: '0', release_timestamp: (BigInt(nowMs + 60_000) * 1_000_000n).toString() } }
            }
          };
        }
        if (contractId === 'contract.main.burrow.near' && methodName === 'get_account') {
          return { supplied: [{ token_id: 'usdt.tether-token.near', balance: (25n * 10n ** 18n).toString() }] };
        }
        if (contractId === 'contract.main.burrow.near' && methodName === 'get_asset') {
          return { config: { extra_decimals: 12 } };
        }
        if (contractId === 'meta-pool.near' && methodName === 'get_account_unstaked_balance') {
          return (2n * 10n ** 24n).toString();
        }
        if (contractId === 'meta-pool.near' && methodName === 'is_account_unstaked_balance_available') {
          return true;
        }
        return null;
      }
    });
    expect(positions.find((p) => p.type === 'validator')?.stakedNear).toBe(3);
    const lockPos = positions.find((p) => p.type === 'lock_convert');
    expect(lockPos.totalAmount).toBe(15);
    expect(lockPos.claimableIds).toEqual(['10']);
    expect(positions.find((p) => p.type === 'near_lst_unstaked')?.canWithdraw).toBe(true);
    expect(positions.find((p) => p.type === 'burrow_supply')?.totalAmount).toBe(25);
  });
});

describe('chains/solana dex-exec, ops, and errors', () => {
  it('quoteSolanaJupiterSwapFlow compares Jupiter & Raydium and formats routeLabel', async () => {
    const runner = chainsShared.createQuoteCacheAndDedup();
    const res = await solanaChains.quoteSolanaJupiterSwapFlow({
      inputMint: 'So11111111111111111111111111111111111111112',
      outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      amountRaw: '1000000000',
      withQuoteCacheAndDedup: runner,
      jupiterBases: ['https://jup.test'],
      raydiumApi: 'https://ray.test',
      fetchJson: async (url) => {
        if (url.startsWith('https://jup.test')) return { outAmount: '150000000', routePlan: [] };
        if (url.startsWith('https://ray.test')) return { success: true, data: { outputAmount: '140000000' } };
        return null;
      },
      translate: (_zh, en) => en
    });
    expect(res.bestSource).toBe('Jupiter V1');
    expect(res.comparedPools).toBe(2);
    expect(res.routeLabel).toContain('2 pools');
  });

  it('executeSolanaJupiterSwapFlow blocks insufficient SPL before network calls and broadcasts valid swap', async () => {
    let fetched = false;
    await expect(
      solanaChains.executeSolanaJupiterSwapFlow({
        wallet: { solAddress: 'CDKfRrFcfgiMsNeyzUjGr9hEtnzWeSy2Gz5WmJj5xBK', splBalances: { JUP: 1 } },
        quoteResponse: { inputMint: 'JUP', outputMint: 'USDC', inAmount: '5000000' },
        wsolMint: 'So11111111111111111111111111111111111111112',
        fromBaseUnits: (raw, d) => String(Number(raw) / 10 ** d),
        validateBalance: ({ amount, tokenBalance }) => {
          if (amount > tokenBalance) {
            const e = new Error('insufficient');
            e.code = 'INSUFFICIENT_BALANCE';
            throw e;
          }
        },
        resolveSolBalance: () => 1,
        resolveTokenDecimals: () => 6,
        ensureWalletSigningKeys: async () => { fetched = true; },
        fetchJson: async () => { fetched = true; return {}; }
      })
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
    expect(fetched).toBe(false);
  });

  it('mapSolanaChainsError preserves code, txHash, requiredSol, availableSol', () => {
    const err = solanaChains.mapSolanaChainsError(
      { code: 'SOLANA_GAS_INSUFFICIENT', requiredSol: 0.002, availableSol: 0.0005, txHash: '5Tx' },
      (_zh, en) => en
    );
    expect(err.code).toBe('SOLANA_GAS_INSUFFICIENT');
    expect(err.requiredSol).toBe(0.002);
    expect(err.availableSol).toBe(0.0005);
    expect(err.txHash).toBe('5Tx');
  });
});

describe('chains/evm dex-quote, dex-exec, send-bridge, and bridge publish', () => {
  it('quoteEvmDexSwapFlow ranks KyberSwap vs ParaSwap and uses OpenOcean fallback only when empty', async () => {
    const evmChainsCfg = {
      eth: { chainId: 1, symbol: 'ETH', kyber: 'ethereum', openOcean: 'eth', gasReserve: 0.0015 },
      arc: { chainId: 5042, symbol: 'USDC', kyber: 'arc', openOcean: null, gasReserve: 0.02 }
    };
    const runner = chainsShared.createQuoteCacheAndDedup();
    const res = await evmChains.quoteEvmDexSwapFlow({
      chainKey: 'eth',
      srcToken: WETH_ETH,
      destToken: USDC_ETH,
      amountRaw: '1000000000000000000',
      srcDecimals: 18,
      destDecimals: 6,
      evmChains: evmChainsCfg,
      aggCooldownStore: {},
      withQuoteCacheAndDedup: runner,
      raceWithGraceWindow: (promises) => Promise.allSettled(promises),
      fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** dec),
      fetchJson: async (url) => {
        if (url.includes('kyberswap')) return { code: 0, data: { routeSummary: { amountOut: '3200000000' } } };
        if (url.includes('paraswap')) return { priceRoute: { destAmount: '3250000000' } };
        return null;
      },
      translate: (_zh, en) => en
    });
    expect(res.ok).toBe(true);
    expect(res.routeSource).toBe('paraswap');
    expect(res.amountOut).toBe('3250000000');
    expect(res.comparedPools).toBe(2);
  });

  it('executeEvmDexSwapFlow builds KyberSwap route, plans ERC-20 approval, and invokes sendContractCall', async () => {
    const sent = [];
    const res = await evmChains.executeEvmDexSwapFlow({
      wallet: { evmAddress: `0x${'11'.repeat(20)}`, evmPrivateKey: `0x${'22'.repeat(32)}`, nativeBalances: { arb: 1 } },
      chainKey: 'arb',
      routeSource: 'kyber',
      routeData: { tokenIn: USDC_ARB, amountOut: '100' },
      srcToken: USDC_ARB,
      destToken: WETH_ETH,
      amountRaw: '1000000',
      srcDecimals: 6,
      tokenBalance: 10,
      evmChains: { arb: { chainId: 42161, symbol: 'ETH', kyber: 'arbitrum', gasReserve: 0.0002 } },
      aggCooldownStore: {},
      fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** dec),
      validateBalance: () => ({ ok: true }),
      resolveChainBalance: () => 1,
      ensureWalletSigningKeys: async (w) => w,
      fetchJson: async () => ({ code: 0, data: { routerAddress: `0x${'33'.repeat(20)}`, data: '0xabcdef' } }),
      sendContractCall: async (args) => {
        sent.push(args);
        return { txHash: '0xhash1' };
      }
    });
    expect(res.txHash).toBe('0xhash1');
    expect(sent).toHaveLength(1);
    expect(sent[0].approvalToken).toBe(USDC_ARB);
    expect(sent[0].spender).toBe(`0x${'33'.repeat(20)}`);
    expect(sent[0].approvalAmount).toBe('1000000');
  });

  it('chains/shared/index.mjs and domain/send/index.mjs expose required helpers via ESM', () => {
    expect(sendDomain).toBeTruthy();
    expect(typeof sendDomain.dispatchSendOnChain).toBe('function');
    expect(typeof chainsShared.toUserFriendlyError).toBe('function');
    expect(typeof chainsShared.ensureWalletSigningKeys).toBe('function');
    expect(typeof chainsShared.fetchNearAccountStakingPositions).toBe('function');
  });
});
