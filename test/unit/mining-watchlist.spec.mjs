import { describe, it, expect, afterEach } from 'vitest';
import { createMiningWatchlist } from '../../src/domain/mining/watchlist.mjs';
import { cleanMinerAddress, validatePearlAddress } from '../../src/chains/pearl/mining-address.mjs';
import { encodeBech32m } from '../../src/infra/crypto/encoding.mjs';
import { createDynamicLocalStore } from '../../src/infra/storage/local-store.mjs';
import { SAVED_MINERS_STORAGE_KEY } from '../../src/domain/mining/constants.mjs';

const ADDR_A = 'prl1pr6yuq8u2r95wjzzgpdy8cpnncpl7l8zgy6x5q0367pnc53s2famqg7pt74';
const ADDR_B = encodeBech32m('prl', 1, new Uint8Array(32).fill(7));

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get: (k) => (map.has(k) ? map.get(k) : null),
    set: (k, v) => { map.set(k, String(v)); return true; }
  };
}

const deps = (storage, clock = ['2026-12-02T00:00:00.000Z']) => ({
  storage,
  cleanMinerAddress,
  validatePearlAddress,
  now: () => {
    const iso = clock[0];
    if (clock.length > 1) clock.shift();
    return new Date(iso);
  }
});

describe('Domain · 矿工收藏（storage 端口注入）', () => {
  afterEach(() => {
    delete globalThis.localStorage;
  });

  it('新增：label 去空白、poolHint 默认 auto、时间戳落盘键不变', () => {
    const storage = fakeStorage();
    const wl = createMiningWatchlist(deps(storage));
    const list = wl.addSavedMinerAddress(`solo:${ADDR_A}:rig`, '  my rig  ');
    expect(list).toEqual([{
      address: ADDR_A,
      label: 'my rig',
      poolHint: 'auto',
      addedAt: '2026-12-02T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z'
    }]);
    expect(storage.map.get(SAVED_MINERS_STORAGE_KEY)).toBe(JSON.stringify(list));
    expect(SAVED_MINERS_STORAGE_KEY).toBe('near_ca_saved_miners_v1');
  });

  it('新地址置顶、同地址更新保留 addedAt 并刷新 updatedAt', () => {
    const clock = [
      '2026-12-02T00:00:00.000Z',
      '2026-12-02T01:00:00.000Z',
      '2026-12-02T02:00:00.000Z',
      '2026-12-02T02:00:00.000Z'
    ];
    const storage = fakeStorage();
    const wl = createMiningWatchlist(deps(storage, clock));
    wl.addSavedMinerAddress(ADDR_A, 'first');
    wl.addSavedMinerAddress(ADDR_B, 'second');
    expect(wl.getSavedMinerAddresses().map((x) => x.label)).toEqual(['second', 'first']);

    const updated = wl.addSavedMinerAddress(ADDR_A.toUpperCase(), '', 'kryptex');
    const a = updated.find((x) => x.address === ADDR_A);
    expect(a.label).toBe('first');
    expect(a.poolHint).toBe('kryptex');
    expect(a.addedAt).toBe('2026-12-02T00:00:00.000Z');
    expect(a.updatedAt).toBe('2026-12-02T02:00:00.000Z');
  });

  it('读取过滤非法条目并归一地址/字段类型', () => {
    const storage = fakeStorage({
      [SAVED_MINERS_STORAGE_KEY]: JSON.stringify([
        { address: ADDR_A, label: 123, poolHint: null },
        { address: 'bc1qnotpearl' },
        { address: `${ADDR_B}/worker`, label: 'b', poolHint: 'herominers', addedAt: '2026-01-01T00:00:00.000Z' }
      ])
    });
    const wl = createMiningWatchlist(deps(storage));
    expect(wl.getSavedMinerAddresses()).toEqual([
      { address: ADDR_A, label: '', poolHint: 'auto', addedAt: null, updatedAt: null },
      { address: ADDR_B, label: 'b', poolHint: 'herominers', addedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
    ]);
  });

  it('损坏 JSON 回落到内存副本（不抛错）', () => {
    const storage = fakeStorage();
    const wl = createMiningWatchlist(deps(storage));
    wl.addSavedMinerAddress(ADDR_A, 'mem');
    storage.map.set(SAVED_MINERS_STORAGE_KEY, '{not json');
    expect(wl.getSavedMinerAddresses()).toHaveLength(1);
    expect(wl.getSavedMinerAddresses()[0].label).toBe('mem');
  });

  it('无 storage 时退化为进程内内存', () => {
    const wl = createMiningWatchlist(deps(null));
    wl.addSavedMinerAddress(ADDR_A);
    expect(wl.getSavedMinerAddresses()).toHaveLength(1);
    expect(wl.removeSavedMinerAddress(ADDR_A)).toEqual([]);
  });

  it('无效地址抛 INVALID_PEARL_ADDRESS，不写入', () => {
    const storage = fakeStorage();
    const wl = createMiningWatchlist(deps(storage));
    expect(() => wl.addSavedMinerAddress('bc1qbad')).toThrowError(/Invalid Pearl miner address/);
    expect(storage.map.size).toBe(0);
  });

  it('Infra 动态句柄每次调用重新探测 localStorage（ESM 单例安全）', () => {
    const wl = createMiningWatchlist({
      storage: createDynamicLocalStore(),
      cleanMinerAddress,
      validatePearlAddress
    });
    expect(wl.getSavedMinerAddresses()).toEqual([]);
    const map = new Map();
    globalThis.localStorage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
      key: () => null,
      length: 0
    };
    wl.addSavedMinerAddress(ADDR_A, 'later');
    expect(map.get(SAVED_MINERS_STORAGE_KEY)).toContain(ADDR_A);
    expect(wl.getSavedMinerAddresses()[0].label).toBe('later');
  });
});
