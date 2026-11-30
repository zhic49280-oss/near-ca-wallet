import { describe, expect, it } from 'vitest';
import {
  VAULT_ALG,
  VaultCryptoError,
  decryptJson,
  encryptJson,
  generateVaultKey,
  isVaultEnvelope
} from '../../src/infra/vault/envelope.mjs';
import {
  createMemoryKeyProvider,
  createWebCipher
} from '../../src/infra/vault/key-provider.mjs';
import {
  VaultStoreError,
  createMemoryStorage,
  createVaultStore
} from '../../src/infra/vault/vault-store.mjs';

describe('Vault envelope (AES-256-GCM)', () => {
  it('encrypts and decrypts a JSON payload', async () => {
    const key = await generateVaultKey();
    const envelope = await encryptJson(key, { mnemonic: 'abandon abandon', balances: { near: '1' } });
    expect(envelope.alg).toBe(VAULT_ALG);
    expect(isVaultEnvelope(envelope)).toBe(true);
    await expect(decryptJson(key, envelope)).resolves.toEqual({
      mnemonic: 'abandon abandon',
      balances: { near: '1' }
    });
  });

  it('rejects decryption with the wrong key', async () => {
    const key = await generateVaultKey();
    const wrong = await generateVaultKey();
    const envelope = await encryptJson(key, { secret: 'x' });
    await expect(decryptJson(wrong, envelope)).rejects.toMatchObject({ code: 'VAULT_DECRYPT_FAILED' });
  });

  it('rejects a tampered ciphertext', async () => {
    const key = await generateVaultKey();
    const envelope = await encryptJson(key, { secret: 'x' });
    const last = envelope.ct.slice(-4);
    const tampered = { ...envelope, ct: envelope.ct.slice(0, -4) + (last === 'AAAA' ? 'BBBB' : 'AAAA') };
    await expect(decryptJson(key, tampered)).rejects.toMatchObject({ code: 'VAULT_DECRYPT_FAILED' });
  });

  it('binds additional authenticated data', async () => {
    const key = await generateVaultKey();
    const envelope = await encryptJson(key, { secret: 'x' }, { aad: 'wallet:w1' });
    await expect(decryptJson(key, envelope, { aad: 'wallet:w1' })).resolves.toEqual({ secret: 'x' });
    await expect(decryptJson(key, envelope, { aad: 'wallet:w2' })).rejects.toMatchObject({ code: 'VAULT_DECRYPT_FAILED' });
  });

  it('rejects malformed envelopes', async () => {
    const key = await generateVaultKey();
    await expect(decryptJson(key, { v: 1 })).rejects.toMatchObject({ code: 'VAULT_ENVELOPE_INVALID' });
  });

  it('rejects undefined payloads instead of silently encrypting "undefined"', async () => {
    const key = await generateVaultKey();
    await expect(encryptJson(key, undefined)).rejects.toBeInstanceOf(VaultCryptoError);
  });
});

describe('Vault store lifecycle', () => {
  function makeStore(overrides = {}) {
    const storage = overrides.storage || createMemoryStorage();
    const keyProvider = overrides.keyProvider || createMemoryKeyProvider();
    const cipher = overrides.cipher || createWebCipher({ keyProvider, now: () => 1000 });
    const store = createVaultStore({ storage, cipher, now: () => 1000 });
    return { storage, keyProvider, cipher, store };
  }

  it('initializes, locks, unlocks, reads and writes', async () => {
    const { store, storage } = makeStore();
    expect(store.isInitialized()).toBe(false);
    expect(store.isUnlocked()).toBe(false);

    await store.initialize({ wallets: [{ id: 'w1', mnemonic: 'secret' }] });
    expect(store.isInitialized()).toBe(true);
    expect(store.isUnlocked()).toBe(true);
    expect(store.read()).toEqual({ wallets: [{ id: 'w1', mnemonic: 'secret' }] });
    expect(storage.getItem('near_ca_vault_v1')).toContain('"ct"');
    expect(storage.getItem('near_ca_wallets_v1')).toBeNull();

    store.lock();
    expect(store.isUnlocked()).toBe(false);
    expect(() => store.read()).toThrowError(VaultStoreError);
    await expect(store.write({ x: 1 })).rejects.toMatchObject({ code: 'VAULT_LOCKED' });

    await expect(store.unlock()).resolves.toEqual({ wallets: [{ id: 'w1', mnemonic: 'secret' }] });
    await store.write({ wallets: [{ id: 'w1', mnemonic: 'updated' }] });
    expect(store.read()).toEqual({ wallets: [{ id: 'w1', mnemonic: 'updated' }] });

    const meta = store.getMeta();
    expect(meta.createdAt).toBe(1000);
    expect(meta.updatedAt).toBe(1000);
  });

  it('refuses to initialize twice', async () => {
    const { store } = makeStore();
    await store.initialize({ a: 1 });
    await expect(store.initialize({ a: 2 })).rejects.toMatchObject({ code: 'VAULT_ALREADY_INITIALIZED' });
  });

  it('fails to unlock with a different key', async () => {
    const storage = createMemoryStorage();
    const first = makeStore({ storage });
    await first.store.initialize({ a: 1 });

    const secondProvider = createMemoryKeyProvider(await generateVaultKey());
    const secondCipher = createWebCipher({ keyProvider: secondProvider });
    const secondStore = createVaultStore({ storage, cipher: secondCipher });
    await expect(secondStore.unlock()).rejects.toMatchObject({ code: 'VAULT_DECRYPT_FAILED' });
  });

  it('rejects corrupted envelope JSON', async () => {
    const storage = createMemoryStorage({ near_ca_vault_v1: '{not-json' });
    const { store } = makeStore({ storage });
    await expect(store.unlock()).rejects.toMatchObject({ code: 'VAULT_CORRUPTED' });
  });

  it('destroys both ciphertext and the key', async () => {
    const { store, storage, keyProvider } = makeStore();
    await store.initialize({ a: 1 });
    expect(await keyProvider.hasKey()).toBe(true);
    await store.destroy();
    expect(store.isInitialized()).toBe(false);
    expect(store.isUnlocked()).toBe(false);
    expect(storage.getItem('near_ca_vault_v1')).toBeNull();
    expect(await keyProvider.hasKey()).toBe(false);
  });
});
