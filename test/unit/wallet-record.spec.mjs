import { describe, expect, it } from 'vitest';
import {
  WalletRecordError,
  assertNoSecretFields,
  assertNoSecretFieldsDeep,
  isSecretField,
  mergeWalletRecord,
  mergeWalletState,
  planLegacyWalletMigration,
  splitWalletRecord,
  splitWalletState
} from '../../src/domain/wallet/wallet-record.mjs';

const LEGACY_WALLET = {
  id: 'w1',
  name: 'Main',
  accountType: 'mpc',
  mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  prlMnemonic: 'prl seed',
  btcMnemonic: 'btc seed',
  legacyEvmMnemonic: 'evm legacy',
  legacySolMnemonic: 'sol legacy',
  nearPrivateKey: 'ed25519:near-private',
  nearPrivateSeedHex: 'near-seed-hex',
  evmPrivateKey: '0xevm-private',
  solPrivateSeedHex: 'sol-seed-hex',
  privateKeyHex: 'prl-private',
  tweakedPrivateKeyHex: 'prl-tweaked',
  btcPrivateKeyHex: 'btc-private',
  btcTweakedPrivateKeyHex: 'btc-tweaked',
  nearAddress: 'alice.near',
  nearPublicKey: 'ed25519:near-public',
  evmAddress: '0x0000000000000000000000000000000000000001',
  solAddress: 'So11111111111111111111111111111111111111112',
  btcAddress: 'bc1qexample',
  address: 'prl-example',
  nativeBalances: { near: '1.5' },
  erc20Balances: { eth: { '0xusdc': 12.5 } },
  biometricEnabled: true,
  webauthnCredentialId: 'credential-id',
  activityHistory: [{ hash: '0x1' }]
};

const LEGACY_STATE = {
  wallets: [LEGACY_WALLET],
  activeWalletId: 'w1',
  lang: 'zh'
};

describe('wallet record split', () => {
  it('moves every secret field out of the public record', () => {
    const { publicRecord, secretRecord } = splitWalletRecord(LEGACY_WALLET);
    for (const field of [
      'mnemonic', 'prlMnemonic', 'btcMnemonic', 'legacyEvmMnemonic', 'legacySolMnemonic',
      'nearPrivateKey', 'nearPrivateSeedHex', 'evmPrivateKey', 'solPrivateSeedHex',
      'privateKeyHex', 'tweakedPrivateKeyHex', 'btcPrivateKeyHex', 'btcTweakedPrivateKeyHex'
    ]) {
      expect(publicRecord[field]).toBeUndefined();
      expect(secretRecord[field]).toBe(LEGACY_WALLET[field]);
    }
    expect(publicRecord.nearAddress).toBe('alice.near');
    expect(publicRecord.nativeBalances).toEqual({ near: '1.5' });
    expect(publicRecord.webauthnCredentialId).toBe('credential-id');
    expect(() => assertNoSecretFields(publicRecord)).not.toThrow();
  });

  it('treats unknown secret-looking fields as secret', () => {
    expect(isSecretField('futureMnemonic')).toBe(true);
    expect(isSecretField('somePrivateKeyHex')).toBe(true);
    expect(isSecretField('someFlag')).toBe(false);
    const { publicRecord, secretRecord } = splitWalletRecord({ id: 'w', someFlag: true, futureMnemonic: 'x' });
    expect(publicRecord.someFlag).toBe(true);
    expect(secretRecord.futureMnemonic).toBe('x');
  });

  it('round-trips public + secret back to the original record', () => {
    const { publicRecord, secretRecord } = splitWalletRecord(LEGACY_WALLET);
    const merged = mergeWalletRecord(publicRecord, secretRecord);
    expect(merged.mnemonic).toBe(LEGACY_WALLET.mnemonic);
    expect(merged.nearAddress).toBe(LEGACY_WALLET.nearAddress);
    expect(merged.nativeBalances).toEqual(LEGACY_WALLET.nativeBalances);
  });

  it('refuses a public record that still contains a secret', () => {
    expect(() => mergeWalletRecord({ id: 'w', mnemonic: 'leak' }, {})).toThrowError(WalletRecordError);
    expect(() => assertNoSecretFields({ mnemonic: 'leak' })).toThrowError(WalletRecordError);
    expect(() => assertNoSecretFieldsDeep({ wallets: [{ mnemonic: 'leak' }] })).toThrowError(WalletRecordError);
  });
});

describe('wallet state split and migration plan', () => {
  it('splits state into public state and secret payload', () => {
    const { publicState, secretPayload } = splitWalletState(LEGACY_STATE);
    expect(publicState.activeWalletId).toBe('w1');
    expect(publicState.lang).toBe('zh');
    expect(publicState.wallets).toHaveLength(1);
    expect(publicState.wallets[0].mnemonic).toBeUndefined();
    expect(publicState.wallets[0].nearAddress).toBe('alice.near');
    expect(secretPayload.wallets).toHaveLength(1);
    expect(secretPayload.wallets[0].id).toBe('w1');
    expect(secretPayload.wallets[0].mnemonic).toBe(LEGACY_WALLET.mnemonic);
    expect(secretPayload.wallets[0].nearAddress).toBeUndefined();
  });

  it('merges secret payload back into public state', () => {
    const { publicState, secretPayload } = splitWalletState(LEGACY_STATE);
    const merged = mergeWalletState(publicState, secretPayload);
    expect(merged.wallets[0].mnemonic).toBe(LEGACY_WALLET.mnemonic);
    expect(merged.wallets[0].evmPrivateKey).toBe(LEGACY_WALLET.evmPrivateKey);
    expect(merged.wallets[0].nearAddress).toBe('alice.near');
  });

  it('plans a migration from the legacy JSON string without writing anything', () => {
    const plan = planLegacyWalletMigration(JSON.stringify(LEGACY_STATE));
    expect(plan.walletCount).toBe(1);
    expect(plan.activeWalletId).toBe('w1');
    expect(plan.publicState.wallets[0].mnemonic).toBeUndefined();
    expect(plan.secretPayload.wallets[0].mnemonic).toBe(LEGACY_WALLET.mnemonic);
  });

  it('rejects invalid legacy JSON and missing secrets', () => {
    expect(() => planLegacyWalletMigration('{not-json')).toThrowError(WalletRecordError);
    const { publicState } = splitWalletState(LEGACY_STATE);
    expect(() => mergeWalletState(publicState, { wallets: [] })).toThrowError(WalletRecordError);
  });
});
