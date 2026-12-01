// 真实行为测试：src/infra/storage/caches 的 TTL / 形状校验 / 去重排序 / 旧键迁移。
import { describe, expect, it } from 'vitest';
import { STORAGE_KEYS } from '../../src/infra/storage/keys.mjs';
import { createMemoryStore } from '../../src/infra/storage/local-store.mjs';
import {
  LIVE_TOKENS_TTL_MS,
  STAKING_METRICS_TTL_MS,
  collectCatalogTokens,
  isStaleLocalSvgLogo,
  applyCatalogPrices,
  readLiveTokensCache,
  buildLiveTokensPayload,
  writeLiveTokensCache,
  readStakingMetricsCache,
  applyStakingMetricsToPools,
  buildStakingMetricsPayload,
  readSwapPair,
  writeSwapPair,
} from '../../src/infra/storage/caches.mjs';
import {
  SWAP_ORDER_TTL_MS,
  isSwapOrderExpired,
  saveActiveSwapOrderRecord,
  loadActiveSwapOrderRecord,
  clearSavedSwapOrderRecord
} from '../../src/infra/storage/swap-orders.mjs';

const NOW = 1_700_000_000_000;
const HOUR = 3600_000;

describe('live tokens 缓存：TTL 与形状', () => {
  it('TTL 常量已知答案（24h）', () => {
    expect(LIVE_TOKENS_TTL_MS).toBe(24 * HOUR);
    expect(STAKING_METRICS_TTL_MS).toBe(24 * HOUR);
    expect(SWAP_ORDER_TTL_MS).toBe(24 * HOUR);
  });

  it('新缓存 → 列表 + 更新时间；24h 边界（等于 TTL 仍有效，超过即失效）', () => {
    const fresh = createMemoryStore({
      [STORAGE_KEYS.liveTokens]: JSON.stringify({ updatedAt: NOW - 23 * HOUR, tokens: [{ assetId: 'a' }] })
    });
    expect(readLiveTokensCache(fresh, NOW)).toEqual({ list: [{ assetId: 'a' }], updatedAt: NOW - 23 * HOUR, dexPrices: null, dexSymPrices: null });

    const edge = createMemoryStore({
      [STORAGE_KEYS.liveTokens]: JSON.stringify({ updatedAt: NOW - 24 * HOUR, tokens: [{ assetId: 'a' }] })
    });
    expect(readLiveTokensCache(edge, NOW).list).toHaveLength(1);

    const stale = createMemoryStore({
      [STORAGE_KEYS.liveTokens]: JSON.stringify({ updatedAt: NOW - 24 * HOUR - 1, tokens: [{ assetId: 'a' }] })
    });
    expect(readLiveTokensCache(stale, NOW)).toBeNull();
  });

  it('旧版本缓存形状兼容：裸数组 / tokens 空数组 / 缺失 / 损坏', () => {
    expect(readLiveTokensCache(createMemoryStore({
      [STORAGE_KEYS.liveTokens]: JSON.stringify([{ assetId: 'legacy' }])
    }), NOW)).toEqual({ list: [{ assetId: 'legacy' }], updatedAt: 0, dexPrices: null, dexSymPrices: null });

    const empty = readLiveTokensCache(createMemoryStore({
      [STORAGE_KEYS.liveTokens]: JSON.stringify({ updatedAt: NOW, tokens: [] })
    }), NOW);
    expect(empty).not.toBeNull();
    expect(empty.list).toBeNull();

    expect(readLiveTokensCache(createMemoryStore(), NOW)).toBeNull();
    expect(readLiveTokensCache(createMemoryStore({ [STORAGE_KEYS.liveTokens]: '{oops' }), NOW)).toBeNull();
  });

  it('dexPrices / dexSymPrices 只在对象时透出', () => {
    const cache = readLiveTokensCache(createMemoryStore({
      [STORAGE_KEYS.liveTokens]: JSON.stringify({ updatedAt: NOW, tokens: [{ assetId: 'a' }], dexPrices: { 'near|x': 1 }, dexSymPrices: 'nope' })
    }), NOW);
    expect(cache.dexPrices).toEqual({ 'near|x': 1 });
    expect(cache.dexSymPrices).toBeNull();
  });
});

describe('live tokens 落盘载荷：去重 / 排序 / 上限 / logo 清洗', () => {
  it('按 assetId 小写去重，有价格的排前面，保留已知字段形状', () => {
    const payload = buildLiveTokensPayload([
      { assetId: 'A', symbol: 'A', price: null, name: 'A' },
      { assetId: 'b', symbol: 'B', price: 2, name: 'B', blockchain: 'near', contractAddress: '0x1', decimals: 24 },
      { assetId: 'a', symbol: 'A-dup', price: 9, name: 'A dup' },
      { symbol: 'no-asset-id', price: 3 }
    ], { now: NOW });
    expect(payload.updatedAt).toBe(NOW);
    expect(payload.tokens.map((t) => t.assetId)).toEqual(['b', 'A']);
    expect(payload.tokens[0]).toEqual({
      assetId: 'b', symbol: 'B', name: 'B', blockchain: 'near', contractAddress: '0x1', decimals: 24,
      price: 2, priceUpdatedAt: null, logoURI: ''
    });
    expect(payload.dexPrices).toEqual({ 'near|0x1': 2, 'near|b': 2 });
    // 重复 assetId 的第二条仍然会先写价格索引（旧实现同样在去重前 recordDexPrice），符号索引因此保留首见值。
    expect(payload.dexSymPrices).toEqual({ B: 2, 'A-DUP': 9 });
  });

  it('超过 500 条被截断；空数组不产生载荷', () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ assetId: `a${i}`, symbol: `S${i}`, price: null }));
    expect(buildLiveTokensPayload(many, { now: NOW }).tokens).toHaveLength(500);
    expect(buildLiveTokensPayload([], { now: NOW })).toBeNull();
    expect(buildLiveTokensPayload(null, { now: NOW })).toBeNull();
  });

  it('过期 SVG logo 与超长 data URI 被清空，正常短 URL 保留', () => {
    const staleSvg = '<svg  viewBox="0 0 32 32"\n></svg>';
    const stale = 'data:image/svg+xml;base64,' + Buffer.from(staleSvg).toString('base64');
    const longUri = `https://cdn.example/${'x'.repeat(2100)}.png`;
    const payload = buildLiveTokensPayload([
      { assetId: 'a', symbol: 'AAA', logoURI: stale, price: 1 },
      { assetId: 'b', symbol: 'BBB', logoURI: longUri, price: 1 },
      { assetId: 'c', symbol: 'CCC', logoURI: 'https://cdn.example/ok.png', price: 1 }
    ], { now: NOW });
    const byId = Object.fromEntries(payload.tokens.map((t) => [t.assetId, t]));
    expect(byId.a.logoURI).toBe('');
    expect(byId.b.logoURI).toBe('');
    expect(byId.c.logoURI).toBe('https://cdn.example/ok.png');
  });

  it('isStaleLocalSvgLogo：有远端图标映射的符号也算过期；非 data:svg 不算', () => {
    expect(isStaleLocalSvgLogo({ symbol: '$PONS', logoURI: 'data:image/svg+xml;base64,AAA' }, { PONS: 'https://x/y.png' })).toBe(true);
    expect(isStaleLocalSvgLogo({ symbol: 'PONS', logoURI: 'data:image/svg+xml;base64,AAA' }, { PONS: 'data:image/png;base64,ZZZ' })).toBe(false);
    expect(isStaleLocalSvgLogo({ symbol: 'PONS', logoURI: 'https://x/y.png' }, null)).toBe(false);
    expect(isStaleLocalSvgLogo(null, null)).toBe(false);
  });

  it('writeLiveTokensCache 落到 near_ca_live_tokens_v1', () => {
    const store = createMemoryStore();
    expect(writeLiveTokensCache(store, { updatedAt: NOW, tokens: [] })).toBe(true);
    expect(store.get(STORAGE_KEYS.liveTokens)).toBe('{"updatedAt":1700000000000,"tokens":[]}');
    expect(writeLiveTokensCache(store, null)).toBe(false);
  });
});

describe('目录价格回填', () => {
  it('只回填没有有效价格的代币，contractAddress 优先于 assetId 再退符号', () => {
    const priced = { symbol: 'P', price: 5, blockchain: 'near', contractAddress: '0xdead', assetId: 'nep141:p' };
    const byContract = { symbol: 'Q', price: null, blockchain: 'NEAR', contractAddress: '0xD  EAD'.replace(/\s/g, ''), assetId: 'nep141:q' };
    const byAsset = { symbol: 'R', price: 0, blockchain: 'near', assetId: 'nep141:r' };
    const bySymbol = { symbol: '$S', price: null, blockchain: 'sol' };
    const cache = { dexPrices: { 'near|0xdead': 7, 'near|nep141:r': 8 }, dexSymPrices: { S: 9 } };
    applyCatalogPrices([priced, byContract, byAsset, bySymbol], cache);
    expect(priced.price).toBe(5);
    expect(byContract.price).toBe(7);
    expect(byAsset.price).toBe(8);
    expect(bySymbol.price).toBe(9);
  });

  it('无价格索引 / 空列表时保持原样', () => {
    const token = { symbol: 'X', price: null };
    expect(applyCatalogPrices(null, null)).toEqual([]);
    expect(applyCatalogPrices([token], null)).toEqual([token]);
    expect(token.price).toBeNull();
  });

  it('collectCatalogTokens 摊平静态目录', () => {
    const tokens = collectCatalogTokens({
      UNIFIED_CORE_TOKENS: [{ symbol: 'A' }],
      DEX_CHAIN_TOKENS: { near: [{ symbol: 'B' }], sol: [{ symbol: 'C' }], bad: null }
    });
    expect(tokens.map((t) => t.symbol)).toEqual(['A', 'B', 'C']);
    expect(collectCatalogTokens(null)).toEqual([]);
  });
});

describe('质押指标缓存', () => {
  it('24h 过期与形状校验', () => {
    const valid = createMemoryStore({
      [STORAGE_KEYS.stakingMetrics]: JSON.stringify({ updatedAt: NOW - 2 * HOUR, pools: { astro: { apy: 9.1 } } })
    });
    expect(readStakingMetricsCache(valid, NOW)).toEqual({ byId: { astro: { apy: 9.1 } }, updatedAt: NOW - 2 * HOUR });
    const expired = createMemoryStore({
      [STORAGE_KEYS.stakingMetrics]: JSON.stringify({ updatedAt: NOW - 25 * HOUR, pools: { astro: {} } })
    });
    expect(readStakingMetricsCache(expired, NOW)).toBeNull();
    const noPools = createMemoryStore({
      [STORAGE_KEYS.stakingMetrics]: JSON.stringify({ updatedAt: NOW, pools: [] })
    });
    expect(readStakingMetricsCache(noPools, NOW)).toBeNull();
  });

  it('只填“当前为空”的字段，已有数据不被覆盖', () => {
    const pools = [
      { id: 'astro', apy: null, rate: null, tvlText: '', tvlTokenAmount: undefined, tvlUsd: undefined, stakersCount: null, lockTiers: null, rateRangeText: '' },
      { id: 'keep', apy: 1.1, rate: 0.05, tvlText: 'own', tvlTokenAmount: 1, tvlUsd: 2, stakersCount: 3, lockTiers: [{ days: 1 }], rateRangeText: 'own-range' }
    ];
    const byId = {
      astro: { apy: 9.1, rate: 0.11, tvlText: '12.3M', tvlTokenAmount: 100, tvlUsd: 1200, stakersCount: 42, lockTiers: [{ days: 181 }], rateRangeText: '3.1%–9.1%' },
      keep: { apy: 8.8, rate: 0.9, tvlText: 'cache', tvlTokenAmount: 9, tvlUsd: 9, stakersCount: 9, lockTiers: [{ days: 9 }], rateRangeText: 'cache-range' }
    };
    applyStakingMetricsToPools(pools, byId);
    expect(pools[0]).toEqual({
      id: 'astro', apy: 9.1, rate: 0.11, tvlText: '12.3M', tvlTokenAmount: 100, tvlUsd: 1200,
      stakersCount: 42, lockTiers: [{ days: 181 }], rateRangeText: '3.1%–9.1%'
    });
    expect(pools[1]).toEqual({
      id: 'keep', apy: 1.1, rate: 0.05, tvlText: 'own', tvlTokenAmount: 1, tvlUsd: 2, stakersCount: 3,
      lockTiers: [{ days: 1 }], rateRangeText: 'own-range'
    });
  });

  it('落盘载荷：只保留已知字段；空池列表不写', () => {
    const payload = buildStakingMetricsPayload([{ id: 'astro', apy: 9.1, tvlUsd: Number.NaN, lockTiers: [{ days: 181 }] }], NOW);
    expect(payload).toEqual({
      updatedAt: NOW,
      pools: { astro: { apy: 9.1, rate: null, tvlText: null, tvlTokenAmount: null, tvlUsd: null, stakersCount: null, lockTiers: [{ days: 181 }], rateRangeText: null } }
    });
    expect(buildStakingMetricsPayload([], NOW)).toBeNull();
  });
});

describe('闪兑币对偏好', () => {
  it('读回只含币对，写入忽略金额字段', () => {
    const store = createMemoryStore();
    expect(writeSwapPair(store, { fromAssetId: 'a', toAssetId: 'b', amount: '999' })).toBe(true);
    expect(store.get(STORAGE_KEYS.swapPair)).toBe('{"fromAssetId":"a","toAssetId":"b"}');
    expect(readSwapPair(store)).toEqual({ fromAssetId: 'a', toAssetId: 'b' });
  });

  it('缺失 / 损坏 / 非对象 → null', () => {
    expect(readSwapPair(createMemoryStore())).toBeNull();
    expect(readSwapPair(createMemoryStore({ [STORAGE_KEYS.swapPair]: '{oops' }))).toBeNull();
    expect(readSwapPair(createMemoryStore({ [STORAGE_KEYS.swapPair]: '[]' }))).toBeNull();
  });
});

describe('在途闪兑订单：分键写入与旧公共键迁移', () => {
  const order = { depositAddress: '0xdep', status: 'PENDING', createdAt: NOW - HOUR };

  it('isSwapOrderExpired 边界', () => {
    expect(isSwapOrderExpired({ createdAt: NOW - HOUR }, NOW)).toBe(false);
    expect(isSwapOrderExpired({ createdAt: NOW - 24 * HOUR }, NOW)).toBe(false);
    expect(isSwapOrderExpired({ createdAt: NOW - 24 * HOUR - 1 }, NOW)).toBe(true);
    expect(isSwapOrderExpired({}, NOW)).toBe(false);
    expect(isSwapOrderExpired(null, NOW)).toBe(false);
  });

  it('写入：有 walletId 时分键 + 广播标志；无 walletId 时写公共键且不广播', () => {
    const store = createMemoryStore();
    const perWallet = saveActiveSwapOrderRecord({ store, order, walletId: 'w1' });
    expect(perWallet).toEqual({ emit: true });
    expect(JSON.parse(store.get('near_ca_active_swap_order_v1_w1'))).toEqual({ ...order, walletId: 'w1' });
    expect(store.get(STORAGE_KEYS.activeSwapOrder)).toBeNull();

    const publicKey = saveActiveSwapOrderRecord({ store, order, walletId: '' });
    expect(publicKey).toEqual({ emit: false });
    expect(JSON.parse(store.get(STORAGE_KEYS.activeSwapOrder))).toEqual(order);

    const cleared = saveActiveSwapOrderRecord({ store, order: null, walletId: 'w1' });
    expect(cleared).toEqual({ emit: true });
    expect(store.get('near_ca_active_swap_order_v1_w1')).toBeNull();
  });

  it('读取：分键命中直接返回', () => {
    const store = createMemoryStore({
      'near_ca_active_swap_order_v1_w1': JSON.stringify({ ...order, walletId: 'w1' })
    });
    const plan = loadActiveSwapOrderRecord({ store, walletId: 'w1', currentWalletId: '', now: NOW });
    expect(plan).toEqual({ order: { ...order, walletId: 'w1' }, assign: true, clear: false, emit: false });
  });

  it('迁移分支：旧公共键里没有 walletId → 写入分键、清公共键、广播一次', () => {
    const store = createMemoryStore({ [STORAGE_KEYS.activeSwapOrder]: JSON.stringify(order) });
    const plan = loadActiveSwapOrderRecord({ store, walletId: 'w1', currentWalletId: '', now: NOW });
    expect(plan).toEqual({ order: { ...order, walletId: 'w1' }, assign: true, clear: false, emit: true });
    expect(JSON.parse(store.get('near_ca_active_swap_order_v1_w1'))).toEqual({ ...order, walletId: 'w1' });
    expect(store.get(STORAGE_KEYS.activeSwapOrder)).toBe('');
  });

  it('迁移分支：公共键属于别的钱包 → 搬到它的分键，并要求清空内存里的旧订单', () => {
    const store = createMemoryStore({
      [STORAGE_KEYS.activeSwapOrder]: JSON.stringify({ ...order, walletId: 'wOther' })
    });
    const plan = loadActiveSwapOrderRecord({ store, walletId: 'w1', currentWalletId: 'wOther', now: NOW });
    expect(plan).toEqual({ order: null, assign: false, clear: true, emit: false });
    expect(store.get('near_ca_active_swap_order_v1_wOther')).toBeTruthy();
    expect(store.get(STORAGE_KEYS.activeSwapOrder)).toBe('');
  });

  it('过期：分键删除并广播，公共键清空', () => {
    const expired = { ...order, createdAt: NOW - 25 * HOUR };
    const perWalletStore = createMemoryStore({ 'near_ca_active_swap_order_v1_w1': JSON.stringify({ ...expired, walletId: 'w1' }) });
    expect(loadActiveSwapOrderRecord({ store: perWalletStore, walletId: 'w1', now: NOW })).toEqual({ order: null, assign: false, clear: false, emit: true });
    expect(perWalletStore.get('near_ca_active_swap_order_v1_w1')).toBeNull();

    const publicStore = createMemoryStore({ [STORAGE_KEYS.activeSwapOrder]: JSON.stringify(expired) });
    expect(loadActiveSwapOrderRecord({ store: publicStore, walletId: 'w1', now: NOW })).toEqual({ order: null, assign: false, clear: false, emit: false });
    expect(publicStore.get(STORAGE_KEYS.activeSwapOrder)).toBe('');
  });

  it('无 walletId 时回退读公共键；损坏 JSON 不抛异常', () => {
    const store = createMemoryStore({ [STORAGE_KEYS.activeSwapOrder]: JSON.stringify(order) });
    expect(loadActiveSwapOrderRecord({ store, walletId: '', now: NOW })).toEqual({ order, assign: true, clear: false, emit: false });

    const corrupt = createMemoryStore({ [STORAGE_KEYS.activeSwapOrder]: '{oops' });
    expect(loadActiveSwapOrderRecord({ store: corrupt, walletId: 'w1', now: NOW })).toEqual({ order: null, assign: false, clear: false, emit: false });
  });

  it('清除：分键删除 + 广播；公共键仅清除属于本钱包（或无 walletId）的残留', () => {
    const store = createMemoryStore({
      'near_ca_active_swap_order_v1_w1': JSON.stringify({ ...order, walletId: 'w1' }),
      [STORAGE_KEYS.activeSwapOrder]: JSON.stringify({ ...order, walletId: 'w1' })
    });
    expect(clearSavedSwapOrderRecord({ store, walletId: 'w1' })).toEqual({ emit: true });
    expect(store.get('near_ca_active_swap_order_v1_w1')).toBeNull();
    expect(store.get(STORAGE_KEYS.activeSwapOrder)).toBe('');

    const otherWallet = createMemoryStore({ [STORAGE_KEYS.activeSwapOrder]: JSON.stringify({ ...order, walletId: 'w2' }) });
    expect(clearSavedSwapOrderRecord({ store: otherWallet, walletId: 'w1' })).toEqual({ emit: true });
    expect(otherWallet.get(STORAGE_KEYS.activeSwapOrder)).toBeTruthy();

    const corrupt = createMemoryStore({ [STORAGE_KEYS.activeSwapOrder]: '{oops' });
    expect(clearSavedSwapOrderRecord({ store: corrupt, walletId: 'w1' })).toEqual({ emit: true });
    expect(corrupt.get(STORAGE_KEYS.activeSwapOrder)).toBe('');
  });
});
