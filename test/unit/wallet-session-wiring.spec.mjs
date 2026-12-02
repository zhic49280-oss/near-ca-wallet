// 接线测试：state-shell + state-publish 必须真的调用 Domain（session.mjs）。
// 做法：把带 spy 的 Domain 门面通过 bindStateShellHost + createStatePublish 端口注入，
// 断言"判定由 Domain 给出、且存储按判定执行"（不读源码字符串）。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as walletRecordDomain from '../../src/domain/wallet/wallet-record.mjs';
import * as secretScanDomain from '../../src/domain/wallet/secret-scan.mjs';
import * as infraStorage from '../../src/infra/storage/index.mjs';
import { normalizeWalletRecord } from '../../src/app/store/state-core.mjs';
import { createStatePublish } from '../../src/app/store/state-publish.mjs';
import { bindStateShellHost, initState, walletSessionFn } from '../../src/app/store/state-shell.mjs';
import { I18N_BRIDGE } from '../../src/app/i18n/dict.mjs';

const PRIMARY_KEY = 'near_ca_wallets_v1';
const LEGACY_KEY = 'pearl_user_wallets_v4';
const PUBLIC_KEY = 'near_ca_wallet_public_v1';
const VAULT_KEY = 'near_ca_vault_v1';
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(String(key), String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

function loadState(walletSession) {
  const safeStorage = {
    get: (k) => { try { return globalThis.localStorage.getItem(k); } catch (_) { return null; } },
    set: (k, v) => { try { globalThis.localStorage.setItem(k, v); return true; } catch (_) { return false; } },
    remove: (k) => { try { globalThis.localStorage.removeItem(k); } catch (_) {} }
  };
  const st = {
    wallets: [],
    activeWalletId: null,
    lang: 'zh',
    currentLang: 'zh',
    vault: null,
    vaultInitialized: false,
    walletSecrets: null,
    walletSecretLeaks: null,
    walletLoadError: null,
    contacts: [],
    favoriteTokenIds: [],
    liveTokens: [],
    pricesUpdatedAt: null,
    perp: {},
    swap: {},
    staking: {},
    getActiveWallet() {
      return Array.isArray(this.wallets) && this.wallets.length
        ? (this.wallets.find((w) => w && w.id === this.activeWalletId) || this.wallets[0] || null)
        : null;
    }
  };
  bindStateShellHost({
    state: st,
    safeStorageSet: safeStorage.set,
    LANG_STORAGE_KEY: 'near_ca_lang_v1',
    emitStateTopic: () => {},
    i18nDict: I18N_BRIDGE.dict,
    langListeners: [],
    getWalletSession: () => walletSession
  });
  const published = createStatePublish({
    state: st,
    keys: {
      WALLETS_STORAGE_KEY: PRIMARY_KEY,
      CONTACTS_STORAGE_KEY: 'near_ca_contacts_v1',
      FAV_TOKENS_STORAGE_KEY: 'near_ca_fav_tokens_v1',
      PERP_SNAPSHOT_STORAGE_KEY: 'near_ca_perp_snapshot_v1',
      PERP_CANDLES_STORAGE_KEY: 'near_ca_perp_candles_v1',
      SWAP_PAIR_STORAGE_KEY: 'near_ca_swap_pair_v1',
      ACTIVE_SWAP_ORDER_STORAGE_KEY: 'near_ca_active_swap_order_v1',
      DEFAULT_FAVORITE_TOKEN_IDS: []
    },
    storage: (name, ...args) => (typeof infraStorage[name] === 'function' ? infraStorage[name](...args) : null),
    localStore: () => safeStorage,
    persistJsonKey: (key, value) => {
      try { return safeStorage.set(key, JSON.stringify(value)); } catch (_) { return false; }
    },
    safeStorage,
    getWalletDomain: () => ({ ...walletRecordDomain, ...secretScanDomain }),
    emitStateTopic: () => {},
    walletSessionFn,
    normalizeWalletRecord,
    t: (zh, en) => (st.lang === 'en' ? en : zh),
    getActiveWallet: () => st.getActiveWallet(),
    tokenRegistry: () => null,
    getContracts: () => null,
    getIntents: () => null
  });
  Object.assign(st, published, { initState });
  return st;
}

const guardOk = () => ({ available: true, missing: [] });

beforeEach(() => {
  globalThis.localStorage = createMemoryStorage();
});

describe('state.saveWallets：载荷与写盘判定来自 Domain', () => {
  it('用 Domain 返回的载荷落盘（而不是自己拼 state.wallets）', () => {
    const buildWalletStoragePayload = vi.fn(() => ({ wallets: [{ id: 'from-domain' }], activeWalletId: 'from-domain' }));
    const decideWalletSave = vi.fn(() => ({ allowed: true, mode: 'legacy_plaintext', writePublic: true, writeSecret: true, code: '' }));
    const state = loadState({ buildWalletStoragePayload, decideWalletSave, checkWalletSecretGuard: guardOk });

    state.vaultInitialized = false;
    state.wallets = [{ id: 'original', nearAddress: 'orig.near' }];
    expect(state.saveWallets()).toBe(true);

    expect(buildWalletStoragePayload).toHaveBeenCalledTimes(1);
    expect(buildWalletStoragePayload.mock.calls[0][0]).toMatchObject({ wallets: [{ id: 'original', nearAddress: 'orig.near' }] });
    expect(decideWalletSave).toHaveBeenCalledTimes(1);
    expect(decideWalletSave.mock.calls[0][0]).toMatchObject({ vaultInitialized: false, guardAvailable: true });
    const persisted = JSON.parse(globalThis.localStorage.getItem(PRIMARY_KEY));
    expect(persisted.wallets[0].id).toBe('from-domain');
    expect(persisted.activeWalletId).toBe('from-domain');
  });

  it('Domain 判定拒绝 → 一个键都不写（vault 模式无明文兜底）', () => {
    const state = loadState({
      buildWalletStoragePayload: () => ({ wallets: [], activeWalletId: null }),
      decideWalletSave: () => ({ allowed: false, mode: 'blocked', code: 'WALLET_SAVE_BLOCKED_VAULT_UNAVAILABLE' }),
      checkWalletSecretGuard: guardOk
    });
    state.vaultInitialized = true;
    state.vault = { isUnlocked: () => true, writeSecretPayload: () => Promise.resolve(true) };
    state.wallets = [{ id: 'w1', nearAddress: 'a.near', mnemonic: MNEMONIC }];

    expect(state.saveWallets()).toBe(false);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(PUBLIC_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('Domain 判定 vault 模式 + 允许写 secret → 真写 vault，public 不含助记词', () => {
    const writeSecretPayload = vi.fn(() => Promise.resolve(true));
    const state = loadState({
      buildWalletStoragePayload: (payload) => payload,
      decideWalletSave: () => ({ allowed: true, mode: 'vault', writePublic: true, writeSecret: true, code: '' }),
      checkWalletSecretGuard: guardOk
    });
    state.vaultInitialized = true;
    state.vault = { isUnlocked: () => true, writeSecretPayload };
    state.wallets = [{ id: 'w1', nearAddress: 'a.near', mnemonic: MNEMONIC }];

    expect(state.saveWallets()).toBe(true);
    expect(writeSecretPayload).toHaveBeenCalledTimes(1);
    expect(writeSecretPayload.mock.calls[0][0].wallets[0].mnemonic).toBe(MNEMONIC);
    const publicRaw = globalThis.localStorage.getItem(PUBLIC_KEY);
    expect(publicRaw).toContain('a.near');
    expect(publicRaw).not.toContain('abandon');
  });

  it('缺 walletSession（只有 secret 守卫）→ vault 模式保存失败且零明文写盘', () => {
    const state = loadState({});
    state.vaultInitialized = true;
    state.vault = { isUnlocked: () => true, writeSecretPayload: () => Promise.resolve(true) };
    state.wallets = [{ id: 'w1', nearAddress: 'a.near', mnemonic: MNEMONIC }];

    expect(state.saveWallets()).toBe(false);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(PUBLIC_KEY)).toBeNull();
  });
});

describe('state.loadWallets：加载计划 / public 索引来自 Domain', () => {
  it('Domain 给出拒绝计划 → 抛出该稳定 code，且不装配任何记录', () => {
    const planWalletLoad = vi.fn(() => ({ source: 'rejected', available: false, code: 'WALLET_LOAD_PLAN_INVALID' }));
    const state = loadState({ planWalletLoad });
    globalThis.localStorage.setItem(PRIMARY_KEY, JSON.stringify({ wallets: [{ id: 'raw' }] }));

    let error = null;
    try {
      state.loadWallets();
    } catch (err) {
      error = err;
    }
    expect(planWalletLoad).toHaveBeenCalledTimes(1);
    expect(planWalletLoad.mock.calls[0][0]).toMatchObject({
      vaultInitialized: false,
      hasPrimaryBlob: true,
      hasPublicBlob: false,
      splitAvailable: true
    });
    expect(error && error.code).toBe('WALLET_LOAD_PLAN_INVALID');
    expect(state.wallets).toEqual([]);
  });

  it('Domain 给出的 public 索引直接成为 state（含 activeWalletId 修正）', () => {
    const buildPublicWalletIndex = vi.fn(() => ({
      wallets: [{ id: 'idx', nearAddress: 'idx.near' }],
      activeWalletId: 'idx',
      selfHealed: false
    }));
    const state = loadState({
      planWalletLoad: () => ({ source: 'legacy_primary', available: true, parseLegacy: true, migratedFromLegacy: false, code: '' }),
      shouldPersistAfterLoad: () => false,
      buildPublicWalletIndex,
      requireWalletSecretGuard: () => ({})
    });
    globalThis.localStorage.setItem(PRIMARY_KEY, JSON.stringify({ wallets: [{ id: 'raw', nearAddress: 'raw.near' }], activeWalletId: 'raw' }));

    const wallets = state.loadWallets();

    expect(buildPublicWalletIndex).toHaveBeenCalledTimes(1);
    const args = buildPublicWalletIndex.mock.calls[0][0];
    expect(args.records).toEqual([{ id: 'raw', nearAddress: 'raw.near' }]);
    expect(args.requestedActiveId).toBe('raw');
    expect(typeof args.normalizeRecord).toBe('function');
    expect(typeof args.toPublicRecord).toBe('function');
    expect(wallets.map((w) => w.id)).toEqual(['idx']);
    expect(state.activeWalletId).toBe('idx');
  });

  it('Domain 缺 public 索引能力 → 拒绝装配（WALLET_SESSION_DOMAIN_UNAVAILABLE）', () => {
    const state = loadState({
      planWalletLoad: () => ({ source: 'legacy_primary', available: true, parseLegacy: true, migratedFromLegacy: false, code: '' }),
      requireWalletSecretGuard: () => ({})
    });
    globalThis.localStorage.setItem(PRIMARY_KEY, JSON.stringify({ wallets: [{ id: 'raw', nearAddress: 'raw.near' }] }));

    expect(() => state.loadWallets()).toThrowError(
      expect.objectContaining({ code: 'WALLET_SESSION_DOMAIN_UNAVAILABLE' })
    );
    expect(state.wallets).toEqual([]);
  });
});

describe('state.initState：错误分类来自 Domain，并按其补丁清空内存钱包', () => {
  it('loadWallets 抛错 → 调用 classifyWalletLoadError 并应用 statePatch', () => {
    const classifyWalletLoadError = vi.fn(() => ({
      code: 'WALLET_LEGACY_SECRETS_BLOCKED',
      blocked: true,
      toast: 'legacy_secrets_blocked',
      leakPaths: ['wallets[0].mnemonic'],
      statePatch: {
        wallets: [],
        walletSecrets: null,
        activeWalletId: null,
        walletSecretLeaks: ['wallets[0].mnemonic'],
        walletLoadError: { code: 'WALLET_LEGACY_SECRETS_BLOCKED', leakPaths: ['wallets[0].mnemonic'] }
      }
    }));
    const state = loadState({
      planWalletLoad: () => {
        throw Object.assign(new Error('blocked'), {
          code: 'WALLET_LEGACY_SECRETS_BLOCKED',
          leakPaths: ['wallets[0].mnemonic']
        });
      },
      classifyWalletLoadError
    });
    state.wallets = [{ id: 'stale', mnemonic: MNEMONIC }];
    state.walletSecrets = { stale: true };
    state.activeWalletId = 'stale';

    expect(() => state.initState()).not.toThrow();

    expect(classifyWalletLoadError).toHaveBeenCalledTimes(1);
    expect(classifyWalletLoadError.mock.calls[0][0].code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(state.wallets).toEqual([]);
    expect(state.walletSecrets).toBeNull();
    expect(state.activeWalletId).toBeNull();
    expect(state.walletSecretLeaks).toEqual(['wallets[0].mnemonic']);
    expect(state.walletLoadError).toEqual({ code: 'WALLET_LEGACY_SECRETS_BLOCKED', leakPaths: ['wallets[0].mnemonic'] });
    expect(JSON.stringify(state.walletLoadError)).not.toContain('abandon');
  });

  it('vault public 状态缺失拆分能力时拒绝读取（不回退 legacy 明文）', () => {
    const state = loadState({
      planWalletLoad: () => ({ source: 'rejected', available: false, code: 'WALLET_SECRET_SCAN_UNAVAILABLE' })
    });
    globalThis.localStorage.setItem(VAULT_KEY, '{"v":1}');
    globalThis.localStorage.setItem(PUBLIC_KEY, JSON.stringify({ wallets: [{ id: 'p1', nearAddress: 'p.near' }] }));
    globalThis.localStorage.setItem(LEGACY_KEY, JSON.stringify({ wallets: [{ id: 'l1', mnemonic: MNEMONIC }] }));

    expect(() => state.loadWallets()).toThrowError(expect.objectContaining({ code: 'WALLET_SECRET_SCAN_UNAVAILABLE' }));
    expect(state.wallets).toEqual([]);
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toContain('wallets');
  });
});
