import { describe, expect, it } from 'vitest';
import { resolveEarnPoolAvailableBalance } from '../../src/domain/earn/available.mjs';

describe('earn available balance', () => {
  it('returns null for missing wallet/pool', () => {
    expect(resolveEarnPoolAvailableBalance({ wallet: null, pool: {} })).toBeNull();
    expect(resolveEarnPoolAvailableBalance({ wallet: {}, pool: null })).toBeNull();
  });

  it('sums NEAR native + wrapped balance for Burrow supply', () => {
    const wallet = { nativeBalances: { near: 2 }, nearNep141Balances: { 'wrap.near': { formatted: 3 } } };
    const pool = { isBurrowSupply: true, isNativeWrapSupply: true, tokenContract: 'wrap.near' };
    expect(resolveEarnPoolAvailableBalance({ wallet, pool })).toBe(5);
    expect(resolveEarnPoolAvailableBalance({ wallet: { nativeBalances: {} }, pool })).toBeNull();
  });

  it('sums native + resolved wrap balance for Aave supply', () => {
    const wallet = { nativeBalances: { eth: 1 } };
    const pool = { isAaveV3: true, isNativeWrapSupply: true, chain: 'eth' };
    const contracts = { resolveWalletPoolTokenBalance: () => 2 };
    expect(resolveEarnPoolAvailableBalance({ wallet, pool, contracts })).toBe(3);
    expect(resolveEarnPoolAvailableBalance({ wallet: { nativeBalances: {} }, pool, contracts })).toBe(2);
    expect(resolveEarnPoolAvailableBalance({ wallet: { nativeBalances: { eth: 1 } }, pool })).toBe(1);
  });

  it('uses contract balance for token stake and native balance for native stake', () => {
    const wallet = { nativeBalances: { near: 7 } };
    expect(resolveEarnPoolAvailableBalance({
      wallet,
      pool: { isTokenStake: true, useNativeOrPrecompile: false },
      contracts: { resolveWalletPoolTokenBalance: () => 4 }
    })).toBe(4);
    expect(resolveEarnPoolAvailableBalance({
      wallet,
      pool: { isTokenStake: true, useNativeOrPrecompile: true, chain: 'near' }
    })).toBe(7);
    expect(resolveEarnPoolAvailableBalance({
      wallet,
      pool: { isTokenStake: true, useNativeOrPrecompile: false }
    })).toBe(0);
  });
});
