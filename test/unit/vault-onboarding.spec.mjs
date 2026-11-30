import { describe, expect, it } from 'vitest';
import { decryptJson, encryptJson, generateVaultKey } from '../../src/infra/vault/envelope.mjs';
import { createMemoryKeyProvider, createWebCipher } from '../../src/infra/vault/key-provider.mjs';
import {
  LEGACY_WALLETS_STORAGE_KEY,
  LEGACY_WALLETS_STORAGE_KEY_V4,
  PUBLIC_WALLETS_STORAGE_KEY,
  VAULT_STORAGE_KEY,
  createMemoryStorage,
  createVaultStore
} from '../../src/infra/vault/vault-store.mjs';
import { createVaultRuntime } from '../../src/infra/vault/vault-runtime.mjs';
import {
  SECRET_FIELDS,
  assertNoSecretFieldsDeep,
  mergeWalletState,
  splitWalletState
} from '../../src/domain/wallet/wallet-record.mjs';

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// 与 onboarding buildWalletFromMnemonic 生成的字段一致：public 地址 + 全部派生私钥。
function buildOnboardedWallet(id = 'near_ca_new_1') {
  return {
    id,
    name: 'New Wallet',
    mnemonic: TEST_MNEMONIC,
    nearNamedAccount: '',
    nearAddress: 'a'.repeat(64),
    nearPublicKey: 'ed25519:public',
    nearPrivateKey: 'ed25519:private',
    nearPrivateSeedHex: 'near-seed-hex',
    mpcEvmAddress: '0x1111111111111111111111111111111111111111',
    evmAddress: '0x1111111111111111111111111111111111111111',
    solAddress: 'So11111111111111111111111111111111111111112',
    solPublicKey: 'So11111111111111111111111111111111111111112',
    address: 'pearl-address',
    privateKeyHex: 'pearl-private-hex',
    tweakedPrivateKeyHex: 'pearl-tweaked-hex',
    btcAddress: 'bc1qexampleexampleexampleexampleexample',
    btcPrivateKeyHex: 'btc-private-hex',
    btcTweakedPrivateKeyHex: 'btc-tweaked-hex'
  };
}

function buildState(wallets) {
  return { wallets, activeWalletId: wallets[0] ? wallets[0].id : null };
}

function createWebRuntime(storage) {
  const cipher = createWebCipher({ keyProvider: createMemoryKeyProvider() });
  return createVaultRuntime({ storage, splitWalletState, cipher });
}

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
    async unlock() {
      calls.push('unlock');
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

describe('Onboarding vault creation (create/import wallet)', () => {
  it('creates a vault for a brand-new wallet instead of writing plaintext', async () => {
    const storage = createMemoryStorage();
    const runtime = createWebRuntime(storage);
    const state = buildState([buildOnboardedWallet()]);

    expect(runtime.isInitialized()).toBe(false);
    const result = await runtime.initializeFromState(state);

    expect(result).toMatchObject({ initialized: true, walletCount: 1, mode: 'web' });
    expect(runtime.isInitialized()).toBe(true);
    expect(runtime.isUnlocked()).toBe(true);

    // 密文落盘，明文不落盘
    const vaultRaw = storage.getItem(VAULT_STORAGE_KEY);
    expect(vaultRaw).toBeTruthy();
    expect(vaultRaw).not.toContain(TEST_MNEMONIC);
    expect(vaultRaw).not.toContain('near-seed-hex');

    // public 状态只留地址，没有 secret
    const publicRaw = storage.getItem(PUBLIC_WALLETS_STORAGE_KEY);
    expect(publicRaw).toBeTruthy();
    expect(publicRaw).not.toContain(TEST_MNEMONIC);
    const publicState = JSON.parse(publicRaw);
    expect(() => assertNoSecretFieldsDeep(publicState, 'public state')).not.toThrow();
    expect(publicState.wallets[0].nearAddress).toBe('a'.repeat(64));
    expect(publicState.activeWalletId).toBe('near_ca_new_1');

    // 旧明文 key 不应存在（新用户本来没有；写入后也不允许出现）
    expect(storage.getItem(LEGACY_WALLETS_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(LEGACY_WALLETS_STORAGE_KEY_V4)).toBeNull();

    expect(runtime.getSecretPayload().wallets[0].mnemonic).toBe(TEST_MNEMONIC);

    // 锁定后必须重新解锁才能拿到 secret
    runtime.lock();
    expect(runtime.getSecretPayload()).toBeNull();
    const unlockedSecret = await runtime.unlock();
    expect(unlockedSecret.wallets[0].mnemonic).toBe(TEST_MNEMONIC);
  });

  it('removes stale plaintext written earlier in the onboarding flow', async () => {
    // 真实流程里 discoverNearAccounts 的回调可能先用旧 saveWallets 写了明文
    const stale = JSON.stringify(buildState([buildOnboardedWallet()]));
    const storage = createMemoryStorage({ [LEGACY_WALLETS_STORAGE_KEY]: stale });
    const runtime = createWebRuntime(storage);

    await runtime.initializeFromState(buildState([buildOnboardedWallet()]));

    expect(storage.getItem(LEGACY_WALLETS_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(VAULT_STORAGE_KEY)).toBeTruthy();
  });

  it('import path keeps every derived chain key and merges back to the full wallet', async () => {
    const storage = createMemoryStorage();
    const runtime = createWebRuntime(storage);
    const wallet = buildOnboardedWallet();
    const publicState = JSON.parse(JSON.stringify(splitWalletState(buildState([wallet])).publicState));

    await runtime.initializeFromState(buildState([wallet]));
    runtime.lock();
    const secret = await runtime.unlock();

    for (const field of SECRET_FIELDS) {
      if (wallet[field] === undefined) continue;
      expect(secret.wallets[0][field], `secret field ${field} must survive`).toBe(wallet[field]);
    }

    const merged = mergeWalletState(publicState, secret);
    expect(merged.wallets[0]).toEqual(wallet);
  });

  it('refuses to write secrets when the vault is locked instead of dropping them', async () => {
    const storage = createMemoryStorage();
    const runtime = createWebRuntime(storage);
    await runtime.initializeFromState(buildState([buildOnboardedWallet()]));
    runtime.lock();

    const before = storage.getItem(PUBLIC_WALLETS_STORAGE_KEY);
    await expect(runtime.initializeFromState(buildState([buildOnboardedWallet('near_ca_new_2')])))
      .rejects.toMatchObject({ code: 'VAULT_LOCKED' });
    expect(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)).toBe(before);
  });

  it('updates an unlocked existing vault for wallets added after onboarding', async () => {
    const storage = createMemoryStorage();
    const runtime = createWebRuntime(storage);
    const first = buildOnboardedWallet('near_ca_new_1');
    const second = { ...buildOnboardedWallet('near_ca_new_2'), name: 'Second', nearAddress: 'b'.repeat(64) };

    await runtime.initializeFromState(buildState([first]));
    await runtime.initializeFromState(buildState([first, second]));

    const publicState = JSON.parse(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY));
    expect(publicState.wallets).toHaveLength(2);
    expect(publicState.wallets[1].nearAddress).toBe('b'.repeat(64));
    expect(publicState.wallets[1].mnemonic).toBeUndefined();
    expect(storage.getItem(LEGACY_WALLETS_STORAGE_KEY)).toBeNull();

    const secret = runtime.getSecretPayload();
    expect(secret.wallets).toHaveLength(2);
    expect(secret.wallets[1].mnemonic).toBe(TEST_MNEMONIC);
  });

  it('native path: setup + single encrypt, verified by decrypt, with no extra biometric unlock prompt', async () => {
    const storage = createMemoryStorage();
    const plugin = await createFakeNativePlugin();
    const runtime = createVaultRuntime({ nativePlugin: plugin, storage, splitWalletState });

    const result = await runtime.initializeFromState(buildState([buildOnboardedWallet()]));

    expect(result.mode).toBe('native');
    expect(plugin.calls.filter((c) => c === 'setup')).toHaveLength(1);
    expect(plugin.calls.filter((c) => c === 'encrypt')).toHaveLength(1);
    expect(plugin.calls.filter((c) => c === 'decrypt')).toHaveLength(1);
    expect(plugin.calls.filter((c) => c.startsWith('unlock'))).toHaveLength(0);
    expect(storage.getItem(LEGACY_WALLETS_STORAGE_KEY)).toBeNull();
  });

  it('detects a tampered envelope during the round-trip verification', async () => {
    const storage = createMemoryStorage();
    const store = createVaultStore({
      storage,
      cipher: createWebCipher({ keyProvider: createMemoryKeyProvider() })
    });

    await store.initialize({ v: 1, wallets: [{ id: 'w1', mnemonic: TEST_MNEMONIC }] });
    await expect(store.verifyRoundTrip()).resolves.toBe(true);

    const envelope = JSON.parse(storage.getItem(VAULT_STORAGE_KEY));
    const ct = envelope.ct;
    envelope.ct = (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1);
    storage.setItem(VAULT_STORAGE_KEY, JSON.stringify(envelope));

    await expect(store.verifyRoundTrip()).rejects.toMatchObject({ code: 'VAULT_DECRYPT_FAILED' });
  });

  it('refuses round-trip verification when locked', async () => {
    const storage = createMemoryStorage();
    const store = createVaultStore({
      storage,
      cipher: createWebCipher({ keyProvider: createMemoryKeyProvider() })
    });
    await store.initialize({ v: 1, wallets: [] });
    store.lock();
    await expect(store.verifyRoundTrip()).rejects.toMatchObject({ code: 'VAULT_LOCKED' });
  });
});
