import { describe, expect, it } from 'vitest';
import {
  SEND_LIVE_GAS_TTL_MS,
  isNativeSendAsset,
  resolveSendDecimals,
  resolveWalletNativeBalanceForToken,
  isSendMaxSweepActive,
  resolveSendGasPlan
} from '../../src/domain/send/send-asset.mjs';

describe('send-asset', () => {
  it('detects native assets and wrapped/native placeholders', () => {
    expect(isNativeSendAsset({ kind: 'native' })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'prl', contractAddress: '' })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'btc' })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'sol', contractAddress: 'So11111111111111111111111111111111111111112' })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'eth', contractAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'near', contractAddress: 'wrap.near' })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'arc', contractAddress: '0x3600000000000000000000000000000000000000' })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'eth', contractAddress: '0xtoken' })).toBe(false);
    expect(isNativeSendAsset(null)).toBe(false);
  });

  it('uses 18 decimals only for native Arc and otherwise asset decimals/fallback', () => {
    expect(resolveSendDecimals({ blockchain: 'arc', kind: 'native', decimals: 6 })).toBe(18);
    expect(resolveSendDecimals({ blockchain: 'arc', contractAddress: '0xtoken', decimals: 6 })).toBe(6);
    expect(resolveSendDecimals({ blockchain: 'eth', decimals: 18 })).toBe(18);
    expect(resolveSendDecimals({ blockchain: 'eth' }, 8)).toBe(8);
  });

  it('resolves native, NEP-141, SPL and ERC20 balances', () => {
    const wallet = {
      nativeBalances: { near: 1, sol: 2, prl: 3, btc: 4, eth: 5 },
      nearNep141Balances: { 'usdt.near': { formatted: 6 }, 'wrap.near': { formatted: 9 } },
      splBalances: { SoToken: 7 }
    };
    expect(resolveWalletNativeBalanceForToken(wallet, 'near', 'NEAR')).toBe(1);
    expect(resolveWalletNativeBalanceForToken(wallet, 'near', 'USDT', 'usdt.near')).toBe(6);
    expect(resolveWalletNativeBalanceForToken(wallet, 'near', 'WNEAR', 'wrap.near')).toBe(9);
    expect(resolveWalletNativeBalanceForToken(wallet, 'near', 'NEAR', 'wrap.near')).toBe(1);
    expect(resolveWalletNativeBalanceForToken({ ...wallet, nearNep141Balances: {} }, 'near', 'WNEAR', 'wrap.near')).toBeNull();
    expect(resolveWalletNativeBalanceForToken(wallet, 'sol', 'SOL')).toBe(2);
    expect(resolveWalletNativeBalanceForToken(wallet, 'prl', 'PRL')).toBe(3);
    expect(resolveWalletNativeBalanceForToken(wallet, 'btc', 'BTC')).toBe(4);
    expect(resolveWalletNativeBalanceForToken(wallet, 'sol', 'USDC', 'SoToken')).toBe(7);
    expect(resolveWalletNativeBalanceForToken(wallet, 'eth', 'USDC', '0xtoken', () => 8)).toBe(8);
    expect(resolveWalletNativeBalanceForToken(wallet, 'eth', 'USDC', '0xtoken')).toBeNull();
    expect(resolveWalletNativeBalanceForToken(null, 'near', 'NEAR')).toBeNull();
  });

  it('keeps max sweep only for the same asset and amount', () => {
    const state = { _isMaxSweep: true, _maxSweepKey: 'near', _maxSweepAmount: '1.5' };
    expect(isSendMaxSweepActive(state, { key: 'near' }, ' 1.5 ')).toBe(true);
    expect(isSendMaxSweepActive(state, { key: 'evm' }, '1.5')).toBe(false);
    expect(isSendMaxSweepActive(state, { key: 'near' }, '2')).toBe(false);
    expect(isSendMaxSweepActive(null, { key: 'near' }, '1.5')).toBe(false);
  });

  it('uses fresh live gas, then SOL fallback, then configured buffer', () => {
    const now = 1_800_000_000_000;
    const asset = { blockchain: 'near', kind: 'native' };
    const fresh = resolveSendGasPlan({
      asset,
      walletKey: 'w1',
      liveGasCache: { key: 'w1:near:transfer', ts: now - 1000, data: { gasReserve: 0.01, exactFeeBaseUnits: '100' } },
      buffers: { near: 0.02 },
      now
    });
    expect(fresh.gasBuffer).toBe(0.01);
    expect(fresh.exactFeeBaseUnits).toBe('100');
    expect(fresh.liveGas).not.toBeNull();

    const stale = resolveSendGasPlan({
      asset,
      walletKey: 'w1',
      liveGasCache: { key: 'w1:near:transfer', ts: now - SEND_LIVE_GAS_TTL_MS - 1, data: { gasReserve: 0.01 } },
      buffers: { near: 0.02 },
      now
    });
    expect(stale.liveGas).toBeNull();
    expect(stale.gasBuffer).toBe(0.02);

    const sol = resolveSendGasPlan({ asset: { blockchain: 'sol', kind: 'native' }, now });
    expect(sol.gasBuffer).toBe(0.000005);
    expect(sol.exactFeeBaseUnits).toBe('5000');

    const token = resolveSendGasPlan({ asset: { blockchain: 'eth', contractAddress: '0xtoken' }, now });
    expect(token).toEqual({ isNative: false, gasBuffer: null, exactFeeBaseUnits: null, liveGas: null });
  });
});
