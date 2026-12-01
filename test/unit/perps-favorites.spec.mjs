import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  PERP_FAVORITES_STORAGE_KEY,
  DEFAULT_PERP_FAVORITES,
  readPerpFavorites,
  writePerpFavorites,
  togglePerpFavoriteInStorage,
  isPerpFavoriteInList
} from '../../src/domain/perps/favorites.mjs';
import {
  readPerpFavoritesShared,
  writePerpFavoritesShared,
  togglePerpFavoriteShared,
  subscribePerpFavorites,
  isPerpFavorite,
  resetPerpFavoritesCache
} from '../../src/app/store/usePerpFavorites.js';

function fakeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map)
  };
}

describe('perps favorites domain store', () => {
  it('falls back to default watchlist when storage is empty, broken or not an array', () => {
    expect(readPerpFavorites(fakeStorage())).toEqual([...DEFAULT_PERP_FAVORITES]);
    expect(readPerpFavorites(fakeStorage({ [PERP_FAVORITES_STORAGE_KEY]: '{not json' }))).toEqual([...DEFAULT_PERP_FAVORITES]);
    expect(readPerpFavorites(fakeStorage({ [PERP_FAVORITES_STORAGE_KEY]: '{"a":1}' }))).toEqual([...DEFAULT_PERP_FAVORITES]);
    expect(readPerpFavorites(null)).toEqual([...DEFAULT_PERP_FAVORITES]);
  });

  it('reads persisted watchlist verbatim and drops empty/duplicate entries', () => {
    const storage = fakeStorage({ [PERP_FAVORITES_STORAGE_KEY]: JSON.stringify(['ETH', '', 'ETH', 'BTC']) });
    expect(readPerpFavorites(storage)).toEqual(['ETH', 'BTC']);
  });

  it('writes normalized list under the legacy storage key', () => {
    const storage = fakeStorage();
    const written = writePerpFavorites(storage, ['SOL', 'SOL', '', 'BTC']);
    expect(written).toEqual(['SOL', 'BTC']);
    expect(storage.dump()[PERP_FAVORITES_STORAGE_KEY]).toBe(JSON.stringify(['SOL', 'BTC']));
    expect(readPerpFavorites(storage)).toEqual(['SOL', 'BTC']);
  });

  it('toggles a coin to the front and removes it again on the second toggle', () => {
    const storage = fakeStorage({ [PERP_FAVORITES_STORAGE_KEY]: JSON.stringify(['BTC', 'ETH']) });
    const added = togglePerpFavoriteInStorage(storage, 'HYPE');
    expect(added.added).toBe(true);
    expect(added.list).toEqual(['HYPE', 'BTC', 'ETH']);
    expect(readPerpFavorites(storage)).toEqual(['HYPE', 'BTC', 'ETH']);
    const removed = togglePerpFavoriteInStorage(storage, 'HYPE');
    expect(removed.added).toBe(false);
    expect(removed.list).toEqual(['BTC', 'ETH']);
  });

  it('ignores blank coins and matches watchlist entries case-insensitively', () => {
    const storage = fakeStorage({ [PERP_FAVORITES_STORAGE_KEY]: JSON.stringify(['BTC']) });
    expect(togglePerpFavoriteInStorage(storage, '   ').list).toEqual(['BTC']);
    expect(isPerpFavoriteInList(['xyz:CRCL'], 'xyz:CRCL')).toBe(true);
    expect(isPerpFavoriteInList(['xyz:crcl'], 'XYZ:CRCL')).toBe(true);
    expect(isPerpFavoriteInList(['BTC'], 'ETH')).toBe(false);
    expect(isPerpFavoriteInList(['BTC'], '')).toBe(false);
  });
});

describe('perps favorites UI store (single source for Preact)', () => {
  let originalStorage;
  let storage;

  beforeEach(() => {
    originalStorage = globalThis.localStorage;
    storage = fakeStorage({ [PERP_FAVORITES_STORAGE_KEY]: JSON.stringify(['BTC', 'ETH']) });
    globalThis.localStorage = storage;
    resetPerpFavoritesCache();
  });

  afterEach(() => {
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
    resetPerpFavoritesCache();
  });

  it('always reflects the real storage value (no stale snapshot for external writes)', () => {
    expect(readPerpFavoritesShared()).toEqual(['BTC', 'ETH']);
    storage.setItem(PERP_FAVORITES_STORAGE_KEY, JSON.stringify(['SOL']));
    expect(readPerpFavoritesShared()).toEqual(['SOL']);
  });

  it('notifies subscribers with the new list on toggle and exposes isFavorite', () => {
    const seen = [];
    const off = subscribePerpFavorites((list) => seen.push(list));
    expect(readPerpFavoritesShared()).toEqual(['BTC', 'ETH']);

    const after = togglePerpFavoriteShared('SOL');
    expect(after).toEqual(['SOL', 'BTC', 'ETH']);
    expect(seen).toEqual([['SOL', 'BTC', 'ETH']]);
    expect(isPerpFavorite('SOL')).toBe(true);
    expect(isPerpFavorite('sol')).toBe(true);
    expect(isPerpFavorite('DOGE')).toBe(false);
    expect(JSON.parse(storage.dump()[PERP_FAVORITES_STORAGE_KEY])).toEqual(['SOL', 'BTC', 'ETH']);

    off();
    togglePerpFavoriteShared('SOL');
    expect(seen.length).toBe(1);
    expect(readPerpFavoritesShared()).toEqual(['BTC', 'ETH']);
  });

  it('writes explicit lists, persists them and notifies subscribers', () => {
    const seen = [];
    const off = subscribePerpFavorites((list) => seen.push(list));
    expect(writePerpFavoritesShared(['ETH'])).toEqual(['ETH']);
    expect(seen).toEqual([['ETH']]);
    expect(readPerpFavoritesShared()).toEqual(['ETH']);
    expect(JSON.parse(storage.dump()[PERP_FAVORITES_STORAGE_KEY])).toEqual(['ETH']);
    off();
  });
});
