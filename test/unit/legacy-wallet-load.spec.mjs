// 真实行为测试：store/state-publish + store/state-shell 在读取路径（loadWallets / initState / saveWallets）的 secret 处理。
// 红线：字段型秘密（mnemonic / 各链私钥）绝不能经 normalizeWalletRecord 装配进钱包 state；
// 无法安全拆进 vault 的旧记录必须走带 code 的显式失败路径，且旧明文保持原样供重试。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as walletRecordDomain from '../../src/domain/wallet/wallet-record.ts';
import * as secretScanDomain from '../../src/domain/wallet/secret-scan.ts';
import * as walletSession from '../../src/domain/wallet/session.ts';
import * as infraStorage from '../../src/infra/storage/index.ts';
import * as stateCore from '../../src/app/store/state-core.mjs';
import * as stateShell from '../../src/app/store/state-shell.mjs';
import { createStatePublish } from '../../src/app/store/state-publish.mjs';
import { I18N_DICT } from '../../src/app/i18n/dict.mjs';

const MNEMONIC_12 = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const EVM_KEY_HEX = `0x${'ab'.repeat(32)}`;
const LEGACY_KEY = 'pearl_user_wallets_v4';
const PRIMARY_KEY = 'near_ca_wallets_v1';
const PUBLIC_KEY = 'near_ca_wallet_public_v1';
const VAULT_KEY = 'near_ca_vault_v1';

const FULL_WALLET_DOMAIN = Object.assign({}, walletRecordDomain, secretScanDomain);
let currentWalletDomain = FULL_WALLET_DOMAIN;

function createStateInstance() {
  const safeGet = (key) => {
    try { return globalThis.localStorage ? globalThis.localStorage.getItem(key) : null; } catch (_) { return null; }
  };
  const safeRemove = (key) => {
    try { if (globalThis.localStorage) globalThis.localStorage.removeItem(key); } catch (_) {}
  };
  const safeSet = (key, val) => {
    if (!globalThis.localStorage) return false;
    try { globalThis.localStorage.setItem(key, val); return true; } catch (_) { return false; }
  };
  const localStore = () => ({ get: safeGet, set: safeSet, remove: safeRemove });
  const persistJsonKey = (key, value) => { try { return safeSet(key, JSON.stringify(value)); } catch (_) { return false; } };

  const state = {
    wallets: [],
    activeWalletId: null,
    activeTab: 'wallet',
    lang: 'zh',
    currentLang: 'zh',
    liveTokens: [],
    favoriteTokenIds: [],
    contacts: [],
    walletSecrets: null,
    walletSecretLeaks: null,
    walletLoadError: null,
    vaultInitialized: false,
    vault: null,
    swap: {},
    staking: {},
    perp: { markets: [], candles: [] },
    getActiveWallet() {
      return Array.isArray(this.wallets) && this.wallets.length
        ? (this.wallets.find((w) => w && w.id === this.activeWalletId) || this.wallets[0] || null)
        : null;
    }
  };

  const published = createStatePublish({
    state,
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
    localStore,
    persistJsonKey,
    safeStorage: { get: safeGet, set: safeSet, remove: safeRemove },
    getWalletDomain: () => currentWalletDomain,
    emitStateTopic: () => {},
    walletSessionFn: (name) => (typeof walletSession[name] === 'function' ? walletSession[name] : null),
    normalizeWalletRecord: stateCore.normalizeWalletRecord,
    t: (zh, en) => (state.lang === 'en' ? en : zh),
    getActiveWallet: () => state.getActiveWallet()
  });

  Object.assign(state, published, {
    normalizeWalletRecord: stateCore.normalizeWalletRecord,
    initState: () => {
      stateShell.bindStateShellHost({
        state,
        safeStorageSet: safeSet,
        LANG_STORAGE_KEY: 'near_ca_lang_v1',
        emitStateTopic: () => {},
        i18nDict: I18N_DICT,
        langListeners: [],
        getWalletSession: () => walletSession
      });
      return stateShell.initState();
    }
  });
  return state;
}

const state = createStateInstance();

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(String(key), String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

function jsonState(wallets, activeWalletId) {
  return JSON.stringify({ wallets, activeWalletId });
}

beforeEach(() => {
  currentWalletDomain = FULL_WALLET_DOMAIN;
  globalThis.localStorage = createMemoryStorage();
  state.wallets = [];
  state.activeWalletId = null;
  state.walletSecretLeaks = null;
  state.walletLoadError = null;
  state.vaultInitialized = false;
  state.vault = null;
});

afterEach(() => {
  currentWalletDomain = FULL_WALLET_DOMAIN;
  stateShell.bindStateShellHost(null);
});

describe('state.loadWallets：legacy 明文记录里的字段型秘密 fail-closed', () => {
  it('mnemonic / evmPrivateKey 记录被拒绝，且任何 secret 值都不进入 state', () => {
    const raw = jsonState([{ id: 'legacy_w1', name: 'Legacy', mnemonic: MNEMONIC_12, evmPrivateKey: EVM_KEY_HEX }], 'legacy_w1');
    globalThis.localStorage.setItem(LEGACY_KEY, raw);

    let error = null;
    try {
      state.loadWallets();
    } catch (err) {
      error = err;
    }

    expect(error).toBeTruthy();
    expect(error.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(error.leakPaths).toEqual(['wallets[0].mnemonic', 'wallets[0].evmPrivateKey']);
    expect(error.message).toContain('wallets[0].mnemonic');
    expect(error.message).not.toContain('abandon');
    expect(error.message).not.toContain(EVM_KEY_HEX);

    expect(state.wallets).toEqual([]);
    expect(state.walletLoadError).toBeNull();
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks, error.leakPaths])).not.toContain('abandon');
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks, error.leakPaths])).not.toContain(EVM_KEY_HEX);

    // 旧明文不能被删除/改写，下一次 vault 迁移失败重试还要用它
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBe(raw);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
  });

  it('initState 捕获带 code 的失败但不吞掉：walletLoadError 可见，boot 不崩', () => {
    globalThis.localStorage.setItem(LEGACY_KEY, jsonState([{ id: 'w1', mnemonic: MNEMONIC_12 }], 'w1'));

    expect(() => state.initState()).not.toThrow();
    expect(state.wallets).toEqual([]);
    expect(state.walletLoadError).toEqual({
      code: 'WALLET_LEGACY_SECRETS_BLOCKED',
      leakPaths: ['wallets[0].mnemonic']
    });
    expect(JSON.stringify(state.walletLoadError)).not.toContain('abandon');
  });

  it('干净（public-only）旧记录照常装配，且 state 里没有任何 secret 键', () => {
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState([{ id: 'clean_w1', name: 'Clean', accountType: 'standard', nearAddress: 'alice.near', nativeBalances: { near: 2.5 } }], 'clean_w1')
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(wallets[0].id).toBe('clean_w1');
    expect(wallets[0].nearAddress).toBe('alice.near');
    expect(wallets[0].nativeBalances.near).toBe(2.5);
    expect(wallets[0].mnemonic).toBeUndefined();
    expect(state.walletSecretLeaks).toBeNull();
    expect(state.walletLoadError).toBeNull();
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);

    // 迁移后的 public 记录同样不含 secret 键（无 vault 时只写公开投影）
    const persisted = JSON.parse(globalThis.localStorage.getItem(PRIMARY_KEY));
    expect(persisted.wallets[0].mnemonic).toBeUndefined();
    expect(secretScanDomain.findSecretLeaks(persisted)).toEqual([]);
  });

  it('只有字符串值里残留 secret（非字段）时清空后继续装配，只记录路径', () => {
    const embedded = JSON.stringify({ mnemonic: MNEMONIC_12 });
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState([{ id: 'str_w1', name: 'Str', accountType: 'standard', nearAddress: 'bob.near', backupMeta: embedded }], 'str_w1')
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(wallets[0].id).toBe('str_w1');
    expect(state.walletSecretLeaks).toEqual(['wallets[0].backupMeta']);
    expect(JSON.stringify(wallets)).not.toContain('abandon');
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
  });

  it('vault public 状态里出现 EVM_PRIVATE_KEY 变体时归入 secret，不进入 state', () => {
    state.vaultInitialized = true;
    globalThis.localStorage.setItem(VAULT_KEY, '{"v":1}');
    globalThis.localStorage.setItem(
      PUBLIC_KEY,
      jsonState([{ id: 'pub_w1', nearAddress: 'carol.near', EVM_PRIVATE_KEY: 'marker-evm' }], 'pub_w1')
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(wallets[0].id).toBe('pub_w1');
    expect(wallets[0].EVM_PRIVATE_KEY).toBeUndefined();
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks])).not.toContain('marker-evm');
  });
});

function nestedPrivateKey(levels) {
  let node = { privateKey: EVM_KEY_HEX };
  for (let index = 0; index < levels; index += 1) node = { level: node };
  return node;
}

describe('state.loadWallets：扫描预算耗尽时 fail-closed', () => {
  it('嵌套超过扫描深度的 privateKey 不会被静默漏过后装配进 state', () => {
    const raw = jsonState([{ id: 'deep_w1', nearAddress: 'deep.near', payload: nestedPrivateKey(80) }], 'deep_w1');
    globalThis.localStorage.setItem(LEGACY_KEY, raw);

    let error = null;
    try {
      state.loadWallets();
    } catch (err) {
      error = err;
    }

    expect(error).toBeTruthy();
    expect(error.code).toBe('WALLET_SECRET_SCAN_INCOMPLETE');
    expect(error.message).toContain('depth');
    expect(state.wallets).toEqual([]);
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks, error.message, error.leakPaths])).not.toContain(EVM_KEY_HEX);
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('超过 5,000 节点后隐藏的 privateKey 仍被拦截，只暴露路径', () => {
    const nodes = [];
    for (let index = 0; index < 6000; index += 1) nodes.push({ index });
    nodes.push({ privateKey: EVM_KEY_HEX });
    const raw = jsonState([{ id: 'nodes_w1', nearAddress: 'nodes.near', cache: nodes }], 'nodes_w1');
    globalThis.localStorage.setItem(LEGACY_KEY, raw);

    let error = null;
    try {
      state.loadWallets();
    } catch (err) {
      error = err;
    }

    expect(error).toBeTruthy();
    expect(error.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(error.leakPaths).toEqual(['wallets[0].cache[6000].privateKey']);
    expect(state.wallets).toEqual([]);
    expect(JSON.stringify([state.wallets, error.message, error.leakPaths])).not.toContain(EVM_KEY_HEX);
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('2 万+ 长度的 JSON 字符串里残留 mnemonic 时清空该值后才装配', () => {
    const embedded = JSON.stringify({ note: 'n'.repeat(25000), mnemonic: MNEMONIC_12 });
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState([{ id: 'long_w1', name: 'Long', accountType: 'standard', nearAddress: 'long.near', backupMeta: embedded }], 'long_w1')
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(wallets[0].id).toBe('long_w1');
    expect(state.walletSecretLeaks).toEqual(['wallets[0].backupMeta']);
    expect(String(wallets[0].backupMeta === undefined ? '' : wallets[0].backupMeta)).not.toContain('abandon');
    expect(JSON.stringify(wallets)).not.toContain('abandon');
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
    expect(state.walletLoadError).toBeNull();
  });
});

describe('state.saveWallets：vault 模式下安全扫描失败不得回退明文存储', () => {
  it('splitWalletState 因预算耗尽拒绝时返回 false，且不写 public / legacy 任何键', () => {
    state.vaultInitialized = true;
    state.vault = { isUnlocked: () => true, writeSecretPayload: () => Promise.resolve(true) };
    state.wallets = [{ id: 'big_w1', nearAddress: 'big.near', payload: nestedPrivateKey(80) }];

    const saved = state.saveWallets();

    expect(saved).toBe(false);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(PUBLIC_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });
});

describe('state.loadWallets：Domain 检查器桥接缺失时 fail-closed', () => {
  function withoutWalletDomain(run) {
    return withWalletDomain(null, run);
  }

  it('无桥接时读取含 mnemonic 的 legacy wallet 显式拒绝，不装配也不带出 secret', () => {
    const raw = jsonState([{ id: 'bridge_w1', nearAddress: 'bridge.near', mnemonic: MNEMONIC_12 }], 'bridge_w1');
    globalThis.localStorage.setItem(LEGACY_KEY, raw);

    const error = withoutWalletDomain(() => {
      try {
        state.loadWallets();
        return null;
      } catch (err) {
        return err;
      }
    });

    expect(error).toBeTruthy();
    expect(error.code).toBe('WALLET_SECRET_SCAN_UNAVAILABLE');
    expect(state.wallets).toEqual([]);
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks, error.message, error.leakPaths])).not.toContain('abandon');
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBe(raw);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
  });

  it('无桥接时 initState 记录稳定 code，不静默吞错', () => {
    globalThis.localStorage.setItem(LEGACY_KEY, jsonState([{ id: 'bridge_w2', mnemonic: MNEMONIC_12 }], 'bridge_w2'));

    withoutWalletDomain(() => {
      expect(() => state.initState()).not.toThrow();
    });

    expect(state.wallets).toEqual([]);
    expect(state.walletLoadError).toEqual({ code: 'WALLET_SECRET_SCAN_UNAVAILABLE', leakPaths: [] });
    expect(JSON.stringify(state.walletLoadError)).not.toContain('abandon');
  });
});

function withWalletDomain(value, run) {
  const saved = currentWalletDomain;
  currentWalletDomain = value;
  try {
    return run();
  } finally {
    currentWalletDomain = saved;
  }
}

describe('state.saveWallets：vault 模式下 Domain bridge 缺失/不完整必须 fail-closed', () => {
  const vaultStub = () => ({ isUnlocked: () => true, writeSecretPayload: () => Promise.resolve(true) });

  it('完全无 Domain 守卫端口时返回 false，任何明文键都不写入', () => {
    state.vaultInitialized = true;
    state.vault = vaultStub();
    state.wallets = [{ id: 'vault_w1', nearAddress: 'vault.near', mnemonic: MNEMONIC_12 }];

    const saved = withWalletDomain(null, () => state.saveWallets());

    expect(saved).toBe(false);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(PUBLIC_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('bridge 不完整（缺 splitWalletState / findSecretLeaks 等）同样拒绝写盘', () => {
    state.vaultInitialized = true;
    state.vault = vaultStub();
    state.wallets = [{ id: 'vault_w2', nearAddress: 'vault2.near', mnemonic: MNEMONIC_12 }];

    const partialBridge = { assertNoSecretFieldLeaks: secretScanDomain.assertNoSecretFieldLeaks };
    const saved = withWalletDomain(partialBridge, () => state.saveWallets());

    expect(saved).toBe(false);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(PUBLIC_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });
});

describe('state.loadWallets：字符串值里带前缀 / 大小写变体的助记词清空后不泄漏', () => {
  it('note 字段带 "Recovery phrase: ..." 前缀时清空该值后装配', () => {
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState(
        [{ id: 'prefix_w1', name: 'Prefix', accountType: 'standard', nearAddress: 'prefix.near', note: `Recovery phrase: ${MNEMONIC_12}` }],
        'prefix_w1'
      )
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(state.walletSecretLeaks).toEqual(['wallets[0].note']);
    expect(String(wallets[0].note === undefined ? '' : wallets[0].note)).not.toContain('abandon');
    expect(JSON.stringify(state.wallets)).not.toContain('abandon');
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
    expect(state.walletLoadError).toBeNull();
  });

  it('大写助记词变体与 JSON.stringify 包裹的前缀文本同样清空', () => {
    const upper = MNEMONIC_12.toUpperCase();
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState(
        [
          {
            id: 'upper_w1',
            name: 'Upper',
            accountType: 'standard',
            nearAddress: 'upper.near',
            note: upper,
            backupMeta: JSON.stringify(`seed saved: ${MNEMONIC_12}`)
          }
        ],
        'upper_w1'
      )
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(state.walletSecretLeaks).toEqual(['wallets[0].note', 'wallets[0].backupMeta']);
    const serialized = JSON.stringify(state.wallets).toLowerCase();
    expect(serialized).not.toContain('abandon');
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
  });
});

describe('state.saveWallets：vault 已初始化但 runtime 缺失必须 fail-closed', () => {
  it('vaultInitialized=true 且 vault=null 时返回 false，不写任何明文键', () => {
    state.vaultInitialized = true;
    state.vault = null;
    state.wallets = [{ id: 'no_runtime_w1', nearAddress: 'noruntime.near', mnemonic: MNEMONIC_12 }];

    const saved = state.saveWallets();

    expect(saved).toBe(false);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(PUBLIC_KEY)).toBeNull();
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });
});

describe('state.initState：读取被拒绝时清空内存里的旧 wallet secret', () => {
  it('预置含 mnemonic 的内存 wallet + 字段型秘密 legacy storage：拒绝后旧 secret 不残留', () => {
    state.wallets = [{ id: 'stale_w1', nearAddress: 'stale.near', mnemonic: MNEMONIC_12 }];
    state.activeWalletId = 'stale_w1';
    state.walletSecrets = { v: 1, wallets: [{ id: 'stale_w1', mnemonic: MNEMONIC_12 }] };
    globalThis.localStorage.setItem(LEGACY_KEY, jsonState([{ id: 'legacy_w3', mnemonic: MNEMONIC_12 }], 'legacy_w3'));

    expect(() => state.initState()).not.toThrow();

    expect(state.walletLoadError.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(state.wallets).toEqual([]);
    expect(state.walletSecrets).toBeNull();
    expect(state.activeWalletId).toBeNull();
    expect(JSON.stringify([state.wallets, state.walletSecrets, state.activeWalletId])).not.toContain('abandon');
  });

  it('预置含 mnemonic 的内存 wallet + 无桥接：UNAVAILABLE 路径同样清空旧 secret', () => {
    state.wallets = [{ id: 'stale_w2', nearAddress: 'stale2.near', mnemonic: MNEMONIC_12 }];
    state.activeWalletId = 'stale_w2';
    globalThis.localStorage.setItem(LEGACY_KEY, jsonState([{ id: 'legacy_w4', nearAddress: 'clean.near' }], 'legacy_w4'));

    withWalletDomain(null, () => {
      expect(() => state.initState()).not.toThrow();
    });

    expect(state.walletLoadError.code).toBe('WALLET_SECRET_SCAN_UNAVAILABLE');
    expect(state.wallets).toEqual([]);
    expect(JSON.stringify([state.wallets, state.walletSecrets])).not.toContain('abandon');
  });

  it('直接 loadWallets 抛错时也先复位预置的旧 secret', () => {
    state.wallets = [{ id: 'stale_w5', nearAddress: 'stale5.near', mnemonic: MNEMONIC_12 }];
    globalThis.localStorage.setItem(LEGACY_KEY, jsonState([{ id: 'legacy_w5', mnemonic: MNEMONIC_12 }], 'legacy_w5'));

    expect(() => state.loadWallets()).toThrowError();

    expect(state.wallets).toEqual([]);
    expect(JSON.stringify(state.wallets)).not.toContain('abandon');
  });
});

describe('state.loadWallets：JSON 编码后的字符串标量/多层编码清空后不泄漏', () => {
  it('字段值是 JSON.stringify(纯助记词) 时清空该值后继续装配', () => {
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState(
        [{ id: 'scalar_w1', name: 'Scalar', accountType: 'standard', nearAddress: 'scalar.near', backupMeta: JSON.stringify(MNEMONIC_12) }],
        'scalar_w1'
      )
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(state.walletSecretLeaks).toEqual(['wallets[0].backupMeta']);
    expect(String(wallets[0].backupMeta === undefined ? '' : wallets[0].backupMeta)).not.toContain('abandon');
    expect(JSON.stringify(state.wallets)).not.toContain('abandon');
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
  });

  it('双重 JSON.stringify 的对象字符串同样清空后装配', () => {
    const twice = JSON.stringify(JSON.stringify({ mnemonic: MNEMONIC_12 }));
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState(
        [{ id: 'twice_w1', name: 'Twice', accountType: 'standard', nearAddress: 'twice.near', backupMeta: twice }],
        'twice_w1'
      )
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(state.walletSecretLeaks).toEqual(['wallets[0].backupMeta']);
    expect(String(wallets[0].backupMeta === undefined ? '' : wallets[0].backupMeta)).not.toContain('abandon');
    expect(JSON.stringify(state.wallets)).not.toContain('abandon');
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
  });
});
