import { describe, expect, it } from 'vitest';
import { createWebCipher, createMemoryKeyProvider } from '../../src/infra/vault/key-provider.mjs';
import {
  VAULT_MIGRATION_MARKER_KEY,
  LegacyMigrationError,
  createLegacyWalletMigration
} from '../../src/infra/vault/legacy-migration.mjs';
import {
  PUBLIC_WALLETS_STORAGE_KEY,
  createMemoryStorage,
  createVaultStore
} from '../../src/infra/vault/vault-store.mjs';
import { splitWalletState } from '../../src/domain/wallet/wallet-record.mjs';

const LEGACY_STATE = {
  wallets: [{
    id: 'w1',
    name: 'Main',
    mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    nearPrivateKey: 'ed25519:near-private',
    nearPrivateSeedHex: 'near-seed-hex',
    evmPrivateKey: '0xevm-private',
    solPrivateSeedHex: 'sol-seed-hex',
    privateKeyHex: 'prl-private',
    tweakedPrivateKeyHex: 'prl-tweaked',
    btcPrivateKeyHex: 'btc-private',
    btcTweakedPrivateKeyHex: 'btc-tweaked',
    nearAddress: 'alice.near',
    nativeBalances: { near: '1.5' },
    biometricEnabled: true
  }],
  activeWalletId: 'w1',
  lang: 'zh'
};

function makeMigration({ storage, now = () => 1234, cipherFactory } = {}) {
  const actualStorage = storage || createMemoryStorage({ near_ca_wallets_v1: JSON.stringify(LEGACY_STATE) });
  const keyProvider = createMemoryKeyProvider();
  const cipher = cipherFactory ? cipherFactory(keyProvider) : createWebCipher({ keyProvider });
  const vaultStore = createVaultStore({ storage: actualStorage, cipher, now });
  const migration = createLegacyWalletMigration({
    storage: actualStorage,
    vaultStore,
    splitWalletState,
    now
  });
  return { storage: actualStorage, vaultStore, migration };
}

describe('legacy plaintext wallet migration', () => {
  it('plans public/secret without writing storage', () => {
    const { storage, migration } = makeMigration();
    const before = storage.dump();
    const plan = migration.plan();
    expect(plan.walletCount).toBe(1);
    expect(plan.activeWalletId).toBe('w1');
    expect(plan.publicState.wallets[0].mnemonic).toBeUndefined();
    expect(plan.secretPayload.wallets[0].mnemonic).toBe(LEGACY_STATE.wallets[0].mnemonic);
    expect(storage.dump()).toEqual(before);
  });

  it('encrypts, writes public state, keeps legacy until confirm', async () => {
    const { storage, vaultStore, migration } = makeMigration();
    const result = await migration.migrate();
    expect(result.migrated).toBe(true);
    expect(vaultStore.isInitialized()).toBe(true);
    expect(storage.getItem('near_ca_wallets_v1')).not.toBeNull();
    expect(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)).not.toBeNull();
    expect(storage.getItem(VAULT_MIGRATION_MARKER_KEY)).not.toBeNull();

    const publicState = JSON.parse(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY));
    expect(publicState.wallets[0].mnemonic).toBeUndefined();
    expect(publicState.wallets[0].nearAddress).toBe('alice.near');

    const secret = vaultStore.read();
    expect(secret.wallets[0].mnemonic).toBe(LEGACY_STATE.wallets[0].mnemonic);

    const confirmed = migration.confirm();
    expect(confirmed.confirmed).toBe(true);
    expect(storage.getItem('near_ca_wallets_v1')).toBeNull();
    expect(storage.getItem(VAULT_MIGRATION_MARKER_KEY)).toBeNull();
    expect(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)).not.toBeNull();
  });

  it('is idempotent after a successful migration', async () => {
    const { migration } = makeMigration();
    await migration.migrate();
    const again = await migration.migrate();
    expect(again.alreadyMigrated).toBe(true);
  });

  it('supports the legacy v4 key', async () => {
    const storage = createMemoryStorage({ pearl_user_wallets_v4: JSON.stringify(LEGACY_STATE) });
    const { migration } = makeMigration({ storage });
    const result = await migration.migrate();
    expect(result.sourceKey).toBe('pearl_user_wallets_v4');
    migration.confirm();
    expect(storage.getItem('pearl_user_wallets_v4')).toBeNull();
  });

  it('refuses confirm before migrate', () => {
    const { migration } = makeMigration();
    expect(() => migration.confirm()).toThrowError(LegacyMigrationError);
  });

  it('leaves legacy data untouched when legacy JSON is invalid', async () => {
    const storage = createMemoryStorage({ near_ca_wallets_v1: '{not-json' });
    const { vaultStore, migration } = makeMigration({ storage });
    await expect(migration.migrate()).rejects.toMatchObject({ code: 'MIGRATION_LEGACY_JSON_INVALID' });
    expect(vaultStore.isInitialized()).toBe(false);
    expect(storage.getItem('near_ca_wallets_v1')).toBe('{not-json');
    expect(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)).toBeNull();
  });

  it('rolls back the vault when the encryption round-trip cannot be verified', async () => {
    const storage = createMemoryStorage({ near_ca_wallets_v1: JSON.stringify(LEGACY_STATE) });
    const { vaultStore, migration } = makeMigration({
      storage,
      cipherFactory: (keyProvider) => {
        const real = createWebCipher({ keyProvider });
        return {
          ...real,
          async decrypt() {
            return { wallets: [] };
          }
        };
      }
    });
    await expect(migration.migrate()).rejects.toMatchObject({ code: 'MIGRATION_VERIFY_FAILED' });
    expect(vaultStore.isInitialized()).toBe(false);
    expect(storage.getItem('near_ca_wallets_v1')).not.toBeNull();
    expect(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(VAULT_MIGRATION_MARKER_KEY)).toBeNull();
  });
});
