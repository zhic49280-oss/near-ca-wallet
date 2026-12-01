// 真实行为测试：src/infra/storage 的键常量、内存句柄与 JSON 容错。
// 键值是与历史存储兼容的唯一来源，全部用已知答案（不能“读源码比对字符串”）。
import { describe, expect, it } from 'vitest';
import {
  STORAGE_KEYS,
  ACTIVE_SWAP_ORDER_KEY_PREFIX,
  activeSwapOrderKey
} from '../../src/infra/storage/keys.mjs';
import {
  createMemoryStore,
  createLocalStore,
  parseJson,
  readJson,
  writeJson,
  safeGet,
  safeSet,
  safeRemove,
  isPlainObject,
  hasWalletConnectSessions,
  WC_SESSION_KEY_PREFIX
} from '../../src/infra/storage/local-store.mjs';

describe('存储键：与历史版本逐字一致', () => {
  it('STORAGE_KEYS 全量已知答案', () => {
    expect(STORAGE_KEYS).toEqual({
      wallets: 'near_ca_wallets_v1',
      legacyWallets: 'pearl_user_wallets_v4',
      publicWallets: 'near_ca_wallet_public_v1',
      vault: 'near_ca_vault_v1',
      contacts: 'near_ca_contacts_v1',
      legacyContacts: 'pearl_contacts_v1',
      lang: 'near_ca_lang_v1',
      favoriteTokens: 'near_ca_fav_tokens_v1',
      liveTokens: 'near_ca_live_tokens_v1',
      stakingMetrics: 'near_ca_staking_metrics_v3',
      perpSnapshot: 'near_ca_perp_snapshot_v1',
      perpCandles: 'near_ca_perp_candles_v1',
      swapPair: 'near_ca_swap_pair_v1',
      activeSwapOrder: 'near_ca_active_swap_order_v1',
      wcProjectId: 'near_ca_wc_project_id',
      legacyWcProjectId: 'pearl_wc_project_id'
    });
    expect(Object.isFrozen(STORAGE_KEYS)).toBe(true);
  });

  it('单钱包订单键：后缀拼接与空白归一', () => {
    expect(ACTIVE_SWAP_ORDER_KEY_PREFIX).toBe('near_ca_active_swap_order_v1');
    expect(activeSwapOrderKey('w1')).toBe('near_ca_active_swap_order_v1_w1');
    expect(activeSwapOrderKey('  w1  ')).toBe('near_ca_active_swap_order_v1_w1');
    expect(activeSwapOrderKey('')).toBe('near_ca_active_swap_order_v1');
    expect(activeSwapOrderKey('   ')).toBe('near_ca_active_swap_order_v1');
    expect(activeSwapOrderKey(undefined)).toBe('near_ca_active_swap_order_v1');
    expect(activeSwapOrderKey(null)).toBe('near_ca_active_swap_order_v1');
  });
});

describe('内存句柄：与 localStorage 同形', () => {
  it('读写删与 keys 枚举', () => {
    const store = createMemoryStore({ a: '1' });
    expect(store.get('a')).toBe('1');
    expect(store.get('missing')).toBeNull();
    expect(store.set('b', 2)).toBe(true);
    expect(store.get('b')).toBe('2');
    expect(store.keys().sort()).toEqual(['a', 'b']);
    expect(store.remove('a')).toBe(true);
    expect(store.get('a')).toBeNull();
    expect(store.keys()).toEqual(['b']);
  });

  it('抛异常的宿主句柄被吞掉，不把异常抛给上层', () => {
    const hostile = {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('QuotaExceededError'); },
      removeItem() { throw new Error('SecurityError'); }
    };
    const store = createLocalStore(hostile);
    expect(store.get('k')).toBeNull();
    expect(store.set('k', 'v')).toBe(false);
    expect(store.remove('k')).toBe(false);
    expect(store.keys()).toEqual([]);
  });

  it('setItem 返回 false 时透传失败（例如旧分片的配额保护）', () => {
    const store = createLocalStore({ getItem: () => null, setItem: () => false, removeItem: () => {} });
    expect(store.set('k', 'v')).toBe(false);
  });
});

describe('JSON 容错', () => {
  it('parseJson 已知答案', () => {
    expect(parseJson('{"a":1}', null)).toEqual({ a: 1 });
    expect(parseJson('[1,2]', [])).toEqual([1, 2]);
    expect(parseJson('', 'fallback')).toBe('fallback');
    expect(parseJson(null, 'fallback')).toBe('fallback');
    expect(parseJson('{oops', 'fallback')).toBe('fallback');
    expect(parseJson('null', 'fallback')).toBe('fallback');
    expect(parseJson('0', 'fallback')).toBe(0);
  });

  it('readJson / writeJson 往返；undefined 不落盘', () => {
    const store = createMemoryStore();
    expect(writeJson(store, 'k', { a: [1, null] })).toBe(true);
    expect(store.get('k')).toBe('{"a":[1,null]}');
    expect(readJson(store, 'k', null)).toEqual({ a: [1, null] });
    expect(readJson(store, 'missing', 'fb')).toBe('fb');
    expect(writeJson(store, 'u', undefined)).toBe(false);
    expect(store.get('u')).toBeNull();
  });

  it('safeGet / safeSet / safeRemove 直接操作句柄', () => {
    const store = createMemoryStore();
    expect(safeSet(store, 'k', 'v')).toBe(true);
    expect(safeGet(store, 'k')).toBe('v');
    expect(safeRemove(store, 'k')).toBe(true);
    expect(safeGet(store, 'k')).toBeNull();
    expect(safeSet(store, '', 'v')).toBe(false);
  });

  it('isPlainObject 排除数组与 null', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(null)).toBe(false);
    expect(isPlainObject('x')).toBe(false);
  });
});

describe('WalletConnect 会话探测', () => {
  it('空壳不算会话，真实会话才算', () => {
    expect(WC_SESSION_KEY_PREFIX).toBe('wc@2:');
    expect(hasWalletConnectSessions(createMemoryStore({ 'wc@2:client:session': '{}' }))).toBe(false);
    expect(hasWalletConnectSessions(createMemoryStore({ 'wc@2:client:session': '[]' }))).toBe(false);
    expect(hasWalletConnectSessions(createMemoryStore({ 'wc@2:client:session': '' }))).toBe(false);
    expect(hasWalletConnectSessions(createMemoryStore({ 'wc@2:other': '{"topic":"t"}' }))).toBe(false);
    expect(hasWalletConnectSessions(createMemoryStore({ 'wc@2:client:session': '{"topic":"t"}' }))).toBe(true);
    expect(hasWalletConnectSessions(createMemoryStore({}))).toBe(false);
  });
});
