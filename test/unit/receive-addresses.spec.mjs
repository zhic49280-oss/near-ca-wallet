import { describe, expect, it } from 'vitest';
import {
  QTC_DEPOSIT_TTL_MS,
  normalizeReceiveNetwork,
  isQtcDepositExpired,
  resolveReceiveNetworkOptions,
  getActiveReceiveOption,
  canCopyReceiveAddress
} from '../../src/domain/wallet/receive-addresses.mjs';

const NOW = 1_800_000_000_000;

function wallet(overrides = {}) {
  return {
    id: 'w1',
    nearAddress: 'alice.near',
    nearNamedAccount: '',
    evmAddress: '0xEvmLocal',
    mpcEvmAddress: '0xEvmMpc',
    evmPrivateKey: '0xabc',
    solAddress: 'So1ana',
    btcAddress: 'bc1qbtc',
    address: 'prl_addr',
    qtcDepositAddress: 'qtc_deposit',
    qtcDepositAddressAt: NOW - 1000,
    ...overrides
  };
}

describe('receive-addresses', () => {
  it('normalizes EVM aliases to evm and leaves other networks intact', () => {
    for (const key of ['eth', 'base', 'arb', 'op', 'pol', 'bsc', 'hype', 'hood', 'avax', 'arc']) {
      expect(normalizeReceiveNetwork(key)).toBe('evm');
    }
    expect(normalizeReceiveNetwork('NEAR')).toBe('near');
    expect(normalizeReceiveNetwork('')).toBe('near');
  });

  it('treats missing, stale and future-invalid QTC timestamps as expired', () => {
    expect(isQtcDepositExpired({}, NOW)).toBe(true);
    expect(isQtcDepositExpired({ qtcDepositAddress: 'x', qtcDepositAddressAt: 0 }, NOW)).toBe(true);
    expect(isQtcDepositExpired({ qtcDepositAddress: 'x', qtcDepositAddressAt: NOW - QTC_DEPOSIT_TTL_MS - 1 }, NOW)).toBe(true);
    expect(isQtcDepositExpired({ qtcDepositAddress: 'x', qtcDepositAddressAt: NOW - QTC_DEPOSIT_TTL_MS + 1 }, NOW)).toBe(false);
  });

  it('builds six network options with EVM local-key preference and translated labels', () => {
    const options = resolveReceiveNetworkOptions(wallet(), {
      now: NOW,
      labels: { btc: 'BTC 主网', qtc: 'QTC 收款' }
    });
    expect(options.map((o) => o.key)).toEqual(['near', 'evm', 'sol', 'btc', 'prl', 'qtc']);
    expect(options.find((o) => o.key === 'near').addr).toBe('alice.near');
    expect(options.find((o) => o.key === 'evm').addr).toBe('0xEvmLocal');
    expect(options.find((o) => o.key === 'btc').label).toBe('BTC 主网');
    expect(options.find((o) => o.key === 'qtc').label).toBe('QTC 收款');
    expect(options.find((o) => o.key === 'qtc').addr).toBe('qtc_deposit');
  });

  it('prefers MPC EVM address when no local EVM key exists and hides expired QTC address', () => {
    const options = resolveReceiveNetworkOptions(wallet({ evmPrivateKey: '', qtcDepositAddressAt: 0 }), { now: NOW });
    expect(options.find((o) => o.key === 'evm').addr).toBe('0xEvmMpc');
    expect(options.find((o) => o.key === 'qtc').addr).toBe('');
  });

  it('falls back to the first option and rejects copying empty or expired QTC addresses', () => {
    const options = resolveReceiveNetworkOptions(wallet({ qtcDepositAddressAt: 0 }), { now: NOW });
    const active = getActiveReceiveOption(options, 'missing');
    expect(active.key).toBe('near');
    expect(getActiveReceiveOption([], 'near')).toBeNull();

    expect(canCopyReceiveAddress(active, wallet(), NOW)).toBe(true);
    expect(canCopyReceiveAddress({ key: 'near', addr: '--' }, wallet(), NOW)).toBe(false);
    expect(canCopyReceiveAddress({ key: 'qtc', addr: 'qtc_deposit' }, wallet({ qtcDepositAddressAt: 0 }), NOW)).toBe(false);
  });
});
