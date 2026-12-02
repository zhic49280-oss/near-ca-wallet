// 真实行为测试：src/infra/storage/wallet-store 的读取来源选择、public/secret 拆分写盘、旧块迁移清理。
// 所有断言基于已知答案（键名、JSON 形状、分支结果），不做源码字符串匹配。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../src/infra/storage/keys.mjs';
import { createMemoryStore } from '../../src/infra/storage/local-store.mjs';
import * as infraStorage from '../../src/infra/storage/index.mjs';
import * as walletRecordDomain from '../../src/domain/wallet/wallet-record.mjs';
import * as secretScanDomain from '../../src/domain/wallet/secret-scan.mjs';
import * as walletSession from '../../src/domain/wallet/session.mjs';
import * as stateCore from '../../src/app/store/state-core.mjs';
import { createStatePublish } from '../../src/app/store/state-publish.mjs';
import {
  readWalletSnapshot,
  selectWalletRaw,
  parseWalletPayload,
  walletRecordsOf,
  requestedWalletIdOf,
  splitPublicWalletState,
  writePlaintextWalletPayload,
  writeVaultWalletSplit,
  pruneLegacyWalletBlob,
  readContactsSnapshot,
  writeContactsPayload,
  pruneLegacyContactsBlob,
  readFavoriteTokenIds,
  writeFavoriteTokenIds
} from '../../src/infra/storage/wallet-store.mjs';

describe('钱包存储快照：来源标志', () => {
  it('空存储 → 四个标志全 false / null', () => {
    const snap = readWalletSnapshot(createMemoryStore());
    expect(snap).toEqual({
      publicRaw: null,
      primaryRaw: null,
      legacyRaw: null,
      hasVaultBlob: false,
      hasPublicBlob: false,
      hasPrimaryBlob: false,
      hasLegacyBlob: false
    });
  });

  it('空串算“有块”（hasPrimaryBlob/hasLegacyBlob 用 !== null）', () => {
    const snap = readWalletSnapshot(createMemoryStore({ [STORAGE_KEYS.wallets]: '', [STORAGE_KEYS.legacyWallets]: '' }));
    expect(snap.hasPrimaryBlob).toBe(true);
    expect(snap.hasLegacyBlob).toBe(true);
    expect(snap.hasPublicBlob).toBe(false);
    expect(snap.hasVaultBlob).toBe(false);
  });

  it('vault / public 同时存在时如实上报', () => {
    const snap = readWalletSnapshot(createMemoryStore({
      [STORAGE_KEYS.publicWallets]: '{"wallets":[]}',
      [STORAGE_KEYS.vault]: '{"v":1}'
    }));
    expect(snap.hasPublicBlob).toBe(true);
    expect(snap.hasVaultBlob).toBe(true);
    expect(snap.publicRaw).toBe('{"wallets":[]}');
    expect(snap.primaryRaw).toBeNull();
  });

  it('selectWalletRaw 按 Domain 计划的来源取原始串', () => {
    const snap = { publicRaw: 'P', primaryRaw: 'M', legacyRaw: 'L' };
    expect(selectWalletRaw(snap, 'vault_public')).toBe('P');
    expect(selectWalletRaw(snap, 'legacy_primary')).toBe('M');
    expect(selectWalletRaw(snap, 'legacy_fallback')).toBe('L');
    expect(selectWalletRaw(snap, 'empty')).toBeNull();
    expect(selectWalletRaw(snap, 'rejected')).toBeNull();
    expect(selectWalletRaw(null, 'legacy_primary')).toBeNull();
  });
});

describe('旧明文解析', () => {
  it('parseWalletPayload：非法 JSON / 空串 / parse=false 都返回 null', () => {
    expect(parseWalletPayload('{"wallets":[{"id":"w1"}]}')).toEqual({ wallets: [{ id: 'w1' }] });
    expect(parseWalletPayload('[{"id":"w1"}]')).toEqual([{ id: 'w1' }]);
    expect(parseWalletPayload('{oops')).toBeNull();
    expect(parseWalletPayload('')).toBeNull();
    expect(parseWalletPayload(null)).toBeNull();
    expect(parseWalletPayload('{"wallets":[]}', false)).toBeNull();
  });

  it('walletRecordsOf / requestedWalletIdOf：对象、裸数组、垃圾值', () => {
    expect(walletRecordsOf({ wallets: [{ id: 'w1' }], activeWalletId: 'w1' })).toEqual([{ id: 'w1' }]);
    expect(walletRecordsOf([{ id: 'w2' }])).toEqual([{ id: 'w2' }]);
    expect(walletRecordsOf(null)).toEqual([]);
    expect(walletRecordsOf({ wallets: 'nope' })).toEqual([]);
    expect(requestedWalletIdOf({ wallets: [], activeWalletId: 'w1' })).toBe('w1');
    expect(requestedWalletIdOf([{ id: 'w1' }])).toBeUndefined();
    expect(requestedWalletIdOf(null)).toBeUndefined();
  });
});

describe('vault public 块拆分', () => {
  const splitWalletState = (state) => ({
    publicState: {
      wallets: (state.wallets || []).map((w) => ({ id: w.id, nearAddress: w.nearAddress })),
      activeWalletId: state.activeWalletId
    }
  });

  it('取出 wallets 与 activeWalletId；缺失 activeWalletId 时回退首条 id', () => {
    const result = splitPublicWalletState(splitWalletState, JSON.stringify({ wallets: [{ id: 'w1' }, { id: 'w2' }] }));
    expect(result.wallets).toEqual([{ id: 'w1', nearAddress: undefined }, { id: 'w2', nearAddress: undefined }]);
    expect(result.activeWalletId).toBe('w1');
  });

  it('声明了 activeWalletId 时原样返回', () => {
    const result = splitPublicWalletState(splitWalletState, JSON.stringify({ wallets: [{ id: 'w1' }], activeWalletId: 'w1' }));
    expect(result.activeWalletId).toBe('w1');
  });

  it('损坏的 public 块必须整体失败（不允许静默清空）', () => {
    expect(() => splitPublicWalletState(splitWalletState, '{broken')).toThrow(SyntaxError);
    expect(() => splitPublicWalletState(null, '{}')).toThrow('splitWalletState unavailable');
  });
});

describe('写盘：旧明文 / vault 拆分 / 迁移清理', () => {
  it('旧明文写盘落到主键并保留已知形状', () => {
    const store = createMemoryStore();
    const payload = { wallets: [{ id: 'w1' }], activeWalletId: 'w1' };
    expect(writePlaintextWalletPayload(store, payload)).toBe(true);
    expect(store.get(STORAGE_KEYS.wallets)).toBe('{"wallets":[{"id":"w1"}],"activeWalletId":"w1"}');
    expect(writePlaintextWalletPayload(store, null)).toBe(false);
  });

  it('vault 模式：public 落 public 键，secret 交给注入的写入函数（不落任何返回值）', async () => {
    const store = createMemoryStore();
    const writeSecretPayload = vi.fn(async () => true);
    const publicState = { wallets: [{ id: 'w1' }], activeWalletId: 'w1' };
    const saved = writeVaultWalletSplit(store, { publicState, secretPayload: { w1: { mnemonic: 'x' } }, writeSecret: true, writeSecretPayload });
    expect(saved).toBe(true);
    expect(store.get(STORAGE_KEYS.publicWallets)).toBe('{"wallets":[{"id":"w1"}],"activeWalletId":"w1"}');
    expect(store.get(STORAGE_KEYS.wallets)).toBeNull();
    expect(writeSecretPayload).toHaveBeenCalledWith({ w1: { mnemonic: 'x' } });
    await Promise.resolve();
  });

  it('vault 模式：writeSecret=false（锁定）时只写 public，不碰 secret', () => {
    const store = createMemoryStore();
    const writeSecretPayload = vi.fn(async () => true);
    writeVaultWalletSplit(store, { publicState: { wallets: [] }, secretPayload: { a: 1 }, writeSecret: false, writeSecretPayload });
    expect(store.get(STORAGE_KEYS.publicWallets)).toBe('{"wallets":[]}');
    expect(writeSecretPayload).not.toHaveBeenCalled();
  });

  it('迁移成功后才删旧块；重复调用保持幂等', () => {
    const store = createMemoryStore({ [STORAGE_KEYS.legacyWallets]: '{"wallets":[]}' });
    expect(pruneLegacyWalletBlob(store)).toBe(true);
    expect(store.get(STORAGE_KEYS.legacyWallets)).toBeNull();
    expect(pruneLegacyWalletBlob(store)).toBe(true);
  });
});

describe('联系人：旧键迁移分支', () => {
  it('主键缺失 → 回退旧键并标记 migrated', () => {
    const store = createMemoryStore({ [STORAGE_KEYS.legacyContacts]: '[{"address":"a.near"}]' });
    expect(readContactsSnapshot(store)).toEqual({ raw: '[{"address":"a.near"}]', migrated: true });
    expect(pruneLegacyContactsBlob(store)).toBe(true);
    expect(store.get(STORAGE_KEYS.legacyContacts)).toBeNull();
  });

  it('主键存在（含空串）→ 不迁移，也不读旧键', () => {
    const store = createMemoryStore({ [STORAGE_KEYS.contacts]: '', [STORAGE_KEYS.legacyContacts]: '[{"address":"a.near"}]' });
    expect(readContactsSnapshot(store)).toEqual({ raw: '', migrated: false });
  });

  it('写盘：非数组按空数组落盘（保持旧行为）', () => {
    const store = createMemoryStore();
    expect(writeContactsPayload(store, undefined)).toBe(true);
    expect(store.get(STORAGE_KEYS.contacts)).toBe('[]');
  });
});

describe('自选代币：形状校验与默认值', () => {
  it('缺失 / 损坏 / 非数组 → 默认列表的副本', () => {
    const defaults = ['nep141:wrap.near', 'nep141:sol.omft.near'];
    const empty = readFavoriteTokenIds(createMemoryStore(), defaults);
    expect(empty).toEqual(defaults);
    expect(empty).not.toBe(defaults);
    empty.push('x');
    expect(defaults).toHaveLength(2);
    expect(readFavoriteTokenIds(createMemoryStore({ [STORAGE_KEYS.favoriteTokens]: '{oops' }), defaults)).toEqual(defaults);
    expect(readFavoriteTokenIds(createMemoryStore({ [STORAGE_KEYS.favoriteTokens]: '{"a":1}' }), defaults)).toEqual(defaults);
    expect(readFavoriteTokenIds(createMemoryStore({ [STORAGE_KEYS.favoriteTokens]: '' }), defaults)).toEqual(defaults);
  });

  it('数组 → trim / 去空 / 保序；写回 JSON 数组', () => {
    const store = createMemoryStore({ [STORAGE_KEYS.favoriteTokens]: '[" a ","",null,"b"]' });
    expect(readFavoriteTokenIds(store, ['d'])).toEqual(['a', 'b']);
    expect(writeFavoriteTokenIds(store, ['a', 'b'])).toBe(true);
    expect(store.get(STORAGE_KEYS.favoriteTokens)).toBe('["a","b"]');
    expect(writeFavoriteTokenIds(store, null)).toBe(true);
    expect(store.get(STORAGE_KEYS.favoriteTokens)).toBe('[]');
  });
});

describe('接线：state-publish 持久化读写确实走 Infra 存储层', () => {
  let state;

  beforeEach(() => {
    const store = new Map();
    const safeGet = (k) => (store.has(k) ? store.get(k) : null);
    const safeSet = (k, v) => { store.set(String(k), String(v)); return true; };
    const safeRemove = (k) => { store.delete(k); };
    globalThis.localStorage = {
      getItem: safeGet,
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: safeRemove,
      get length() { return store.size; },
      key: (i) => Array.from(store.keys())[i] || null
    };

    const localStore = () => ({ get: safeGet, set: safeSet, remove: safeRemove });
    const persistJsonKey = (k, val) => safeSet(k, JSON.stringify(val));
    const walletDomain = Object.assign({}, walletRecordDomain, secretScanDomain);
    state = {
      wallets: [],
      activeWalletId: null,
      favoriteTokenIds: [],
      vaultInitialized: false,
      vault: null,
      getActiveWallet() { return this.wallets[0] || null; }
    };
    Object.assign(state, createStatePublish({
      state,
      keys: {
        WALLETS_STORAGE_KEY: STORAGE_KEYS.wallets,
        CONTACTS_STORAGE_KEY: STORAGE_KEYS.contacts,
        FAV_TOKENS_STORAGE_KEY: STORAGE_KEYS.favoriteTokens,
        DEFAULT_FAVORITE_TOKEN_IDS: []
      },
      storage: (name, ...args) => (typeof infraStorage[name] === 'function' ? infraStorage[name](...args) : null),
      localStore,
      persistJsonKey,
      safeStorage: { get: safeGet, set: safeSet, remove: safeRemove },
      getWalletDomain: () => walletDomain,
      emitStateTopic: () => {},
      walletSessionFn: (name) => (typeof walletSession[name] === 'function' ? walletSession[name] : null),
      normalizeWalletRecord: stateCore.normalizeWalletRecord,
      t: (zh) => zh,
      getActiveWallet: () => state.getActiveWallet()
    }));
  });

  it('saveWallets 明文模式写到 near_ca_wallets_v1，loadWallets 能读回同一份 public 投影', () => {
    state.wallets = [{ id: 'w1', name: 'Main', nearAddress: 'alice.near', erc20Balances: { eth: { '0xabc': 1.5 } } }];
    state.activeWalletId = 'w1';
    expect(state.saveWallets()).toBe(true);
    const raw = globalThis.localStorage.getItem('near_ca_wallets_v1');
    expect(JSON.parse(raw)).toEqual({
      wallets: [{ id: 'w1', name: 'Main', nearAddress: 'alice.near', erc20Balances: { eth: { '0xabc': 1.5 } } }],
      activeWalletId: 'w1'
    });

    const loaded = state.loadWallets();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('w1');
    expect(loaded[0].nearAddress).toBe('alice.near');
    expect(state.activeWalletId).toBe('w1');
  });

  it('旧明文键（pearl_user_wallets_v4）迁移：装配 → 回写主键 → 删除旧键', () => {
    globalThis.localStorage.setItem('pearl_user_wallets_v4', JSON.stringify({
      wallets: [{ id: 'legacy1', name: 'Legacy', nearAddress: 'bob.near' }],
      activeWalletId: 'legacy1'
    }));
    const loaded = state.loadWallets();
    expect(loaded.map((w) => w.id)).toEqual(['legacy1']);
    expect(globalThis.localStorage.getItem('pearl_user_wallets_v4')).toBeNull();
    expect(JSON.parse(globalThis.localStorage.getItem('near_ca_wallets_v1')).activeWalletId).toBe('legacy1');
  });

  it('自选代币写盘走 Infra（near_ca_fav_tokens_v1）并可读回', () => {
    state.favoriteTokenIds = ['nep141:wrap.near', 'nep141:usdt.tether-token.near'];
    state.saveFavoriteTokens();
    expect(globalThis.localStorage.getItem('near_ca_fav_tokens_v1')).toBe('["nep141:wrap.near","nep141:usdt.tether-token.near"]');
    state.favoriteTokenIds = [];
    expect(state.loadFavoriteTokens()).toEqual(['nep141:wrap.near', 'nep141:usdt.tether-token.near']);
  });
});

