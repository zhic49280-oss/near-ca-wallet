import { describe, expect, it } from 'vitest';
import { decryptJson, encryptJson, generateVaultKey } from '../../src/infra/vault/envelope.mjs';
import {
  NativeVaultUnavailableError,
  createNativeCipher,
  getNativeVaultPlugin
} from '../../src/infra/vault/native-cipher.mjs';
import { createMemoryStorage, createVaultStore } from '../../src/infra/vault/vault-store.mjs';

async function createFakePlugin() {
  const key = await generateVaultKey();
  let hasVault = false;
  let unlocked = false;
  const calls = [];
  return {
    calls,
    async getStatus() {
      calls.push('getStatus');
      return { hasVault, biometryType: 'faceID', supportsPasscode: true };
    },
    async setup() {
      calls.push('setup');
      hasVault = true;
      unlocked = true;
    },
    async unlock({ reason } = {}) {
      calls.push(`unlock:${reason || ''}`);
      unlocked = true;
      return { sessionId: 'session-1' };
    },
    async lock() {
      calls.push('lock');
      unlocked = false;
    },
    async encrypt({ plaintext } = {}) {
      calls.push('encrypt');
      if (!unlocked) throw new Error('locked');
      return { envelope: await encryptJson(key, JSON.parse(plaintext)) };
    },
    async decrypt({ ciphertext } = {}) {
      calls.push('decrypt');
      if (!unlocked) throw new Error('locked');
      const payload = await decryptJson(key, JSON.parse(ciphertext));
      return { plaintext: JSON.stringify(payload) };
    },
    async destroy() {
      calls.push('destroy');
      hasVault = false;
      unlocked = false;
    }
  };
}

describe('NativeVault cipher adapter', () => {
  it('discovers the plugin from Capacitor and returns null when absent', async () => {
    const plugin = await createFakePlugin();
    expect(getNativeVaultPlugin({ Capacitor: { Plugins: { NativeVault: plugin } } })).toBe(plugin);
    expect(getNativeVaultPlugin({})).toBeNull();
    expect(() => createNativeCipher({})).toThrowError(NativeVaultUnavailableError);
  });

  it('delegates setup, unlock, encrypt, decrypt, lock and destroy', async () => {
    const plugin = await createFakePlugin();
    const cipher = createNativeCipher({ plugin });
    expect(await cipher.hasKey()).toBe(false);
    await cipher.createKey();
    expect(await cipher.hasKey()).toBe(true);

    const key = await cipher.getKey();
    expect(key.native).toBe(true);
    const envelope = await cipher.encrypt(key, { hello: 'native' });
    expect(envelope).toMatchObject({ v: 1, alg: 'AES-256-GCM' });
    await expect(cipher.decrypt(key, envelope)).resolves.toEqual({ hello: 'native' });

    cipher.lock();
    expect(cipher.isUnlocked()).toBe(false);
    await expect(cipher.encrypt(key, { x: 1 })).rejects.toMatchObject({ code: 'VAULT_LOCKED' });

    await cipher.deleteKey();
    expect(await cipher.hasKey()).toBe(false);
    expect(plugin.calls).toContain('setup');
    expect(plugin.calls).toContain('lock');
    expect(plugin.calls).toContain('destroy');
  });

  it('works as the cipher behind VaultStore', async () => {
    const plugin = await createFakePlugin();
    const cipher = createNativeCipher({ plugin });
    const store = createVaultStore({ storage: createMemoryStorage(), cipher });
    await store.initialize({ wallets: [{ id: 'w1', mnemonic: 'secret' }] });
    store.lock();
    expect(plugin.calls).toContain('lock');
    await expect(store.unlock()).resolves.toEqual({ wallets: [{ id: 'w1', mnemonic: 'secret' }] });
    expect(plugin.calls.some((call) => call.startsWith('unlock:'))).toBe(true);
  });
});
