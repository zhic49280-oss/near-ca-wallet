import { describe, expect, it } from 'vitest';
import { decryptJson, encryptJson, generateVaultKey } from '../../src/infra/vault/envelope.mjs';
import { createVaultRuntime } from '../../src/infra/vault/vault-runtime.mjs';
import {
  PUBLIC_WALLETS_STORAGE_KEY,
  createMemoryStorage
} from '../../src/infra/vault/vault-store.mjs';
import { splitWalletState } from '../../src/domain/wallet/wallet-record.mjs';

const LEGACY_STATE = {
  wallets: [{
    id: 'w1',
    name: 'Main',
    mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    nearPrivateKey: 'ed25519:near-private',
    evmPrivateKey: '0xevm-private',
    solPrivateSeedHex: 'sol-seed-hex',
    nearAddress: 'alice.near',
    nativeBalances: { near: '1.5' }
  }],
  activeWalletId: 'w1',
  lang: 'zh'
};

async function createFakeNativePlugin() {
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
      return { envelope: await encryptJson(key, JSON.parse(plaintext)) };
    },
    async decrypt({ ciphertext } = {}) {
      calls.push('decrypt');
      return { plaintext: JSON.stringify(await decryptJson(key, JSON.parse(ciphertext))) };
    },
    async destroy() {
      calls.push('destroy');
      hasVault = false;
      unlocked = false;
    }
  };
}

describe('Vault runtime composition', () => {
  it('migrates legacy plaintext, writes public state, and unlocks secrets', async () => {
    const storage = createMemoryStorage({ near_ca_wallets_v1: JSON.stringify(LEGACY_STATE) });
    const plugin = await createFakeNativePlugin();
    const runtime = createVaultRuntime({ nativePlugin: plugin, storage, splitWalletState });

    expect(runtime.mode).toBe('native');
    expect(runtime.isInitialized()).toBe(false);
    const result = await runtime.migrateFromLegacy();
    expect(result.migrated).toBe(true);
    expect(runtime.isInitialized()).toBe(true);
    expect(runtime.isUnlocked()).toBe(true);
    expect(storage.getItem('near_ca_wallets_v1')).not.toBeNull();

    const publicState = JSON.parse(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY));
    expect(publicState.wallets[0].mnemonic).toBeUndefined();
    expect(publicState.wallets[0].nearAddress).toBe('alice.near');

    runtime.confirm();
    expect(storage.getItem('near_ca_wallets_v1')).toBeNull();

    const secret = runtime.getSecretPayload();
    expect(secret.wallets[0].mnemonic).toBe(LEGACY_STATE.wallets[0].mnemonic);

    runtime.lock();
    expect(runtime.isUnlocked()).toBe(false);
    const unlocked = await runtime.unlock();
    expect(unlocked.wallets[0].mnemonic).toBe(LEGACY_STATE.wallets[0].mnemonic);

    const unlocksBeforeWrite = plugin.calls.filter((call) => call.startsWith('unlock:')).length;
    await runtime.writeSecretPayload({
      v: 1,
      wallets: [{ id: 'w1', mnemonic: 'updated mnemonic' }]
    });
    expect(plugin.calls.filter((call) => call.startsWith('unlock:')).length).toBe(unlocksBeforeWrite);
    expect(runtime.getSecretPayload().wallets[0].mnemonic).toBe('updated mnemonic');
  });

  it('does not read secrets before unlock', async () => {
    const storage = createMemoryStorage({ near_ca_wallets_v1: JSON.stringify(LEGACY_STATE) });
    const plugin = await createFakeNativePlugin();
    const runtime = createVaultRuntime({ nativePlugin: plugin, storage, splitWalletState });
    await runtime.migrateFromLegacy();
    runtime.lock();
    expect(runtime.getSecretPayload()).toBeNull();
    await expect(runtime.writeSecretPayload({ v: 1, wallets: [] })).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
  });
});
