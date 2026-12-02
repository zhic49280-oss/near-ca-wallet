// 真实行为测试：src/infra/prices.mjs（缓存/TTL/来源冷却/软上限/回退链）与接线。
// 红线断言：任何缺失价格必须是 null（UI 显示 --），绝不能是 0 或默认价。
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  createPriceService,
  isPriceCacheFresh,
  isAuxSourceCooling,
  markAuxSourceCool,
  settleWithSoftCap,
  selectCatalogBase,
  PRICE_CACHE_TTL_MS
} from '../../src/infra/prices.mjs';
import {
  buildCatalogIndex,
  pickBestPairPrices,
  parsePrlscanPrice,
  parseHyperliquidMidPrice,
  parseXStockCatalog,
  parseCoinGeckoMarkets,
  parseRefPriceCatalog,
  parseKyberCatalog,
  sanitizeHttpImageUrl,
  shouldSkipCatalogItem,
  resolveTokenLogo,
  hydrateRegistryPrices,
  CANONICAL_PRICE_SYMBOLS
} from '../../src/infra/prices-catalog.mjs';

const require = createRequire(import.meta.url);
const SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

function baseConstants(overrides = {}) {
  return {
    oneClickApiUrl: 'https://oc.test',
    jupiterBaseUrl: 'https://jup.test',
    solDexscreenMints: ['MintA'],
    arcUsdcContract: '0x3600000000000000000000000000000000000000',
    evmNativeSentinelLower: SENTINEL,
    deadSymbolRegex: /^(DEADTOKEN)$/i,
    networkLabels: { near: 'NEAR Protocol', sol: 'Solana' },
    ...overrides
  };
}

function makeRegistry(tokens = [], extra = {}) {
  const published = [];
  const registry = {
    UNIFIED_CORE_TOKENS: tokens,
    DEX_CHAIN_TOKENS: { near: [], sol: [], arc: [] },
    LOCAL_TOKEN_ICON_MAP: {},
    TOKEN_ICON_MAP: {},
    setLiveDefuseTokens: (list) => published.push(list),
    published,
    ...extra
  };
  return registry;
}

function makeService({ registry, requestJson, now, fetchRef }) {
  return createPriceService({
    requestJson,
    getRegistry: () => registry,
    normalizeDefuseToken: (item) => ({
      ...item,
      price: Number.isFinite(Number(item.price)) && Number(item.price) > 0 ? Number(item.price) : null
    }),
    constants: baseConstants(),
    now,
    fetchRef
  });
}

describe('价格缓存 TTL', () => {
  it('TTL 为 90s：89_999ms 命中，90_000ms 起过期（绝对值，不随常量自证）', () => {
    expect(PRICE_CACHE_TTL_MS).toBe(90_000);
    const cache = { ts: 1_000, list: [{ symbol: 'NEAR' }], fetchRef: 'f1' };
    expect(isPriceCacheFresh(cache, { fetchRef: 'f1', now: 1_000 + 89_999 })).toBe(true);
    expect(isPriceCacheFresh(cache, { fetchRef: 'f1', now: 1_000 + 90_000 })).toBe(false);
  });

  it('fetch 实现变了（浏览器热更新/测试替换）不命中缓存', () => {
    const cache = { ts: 1_000, list: [{ symbol: 'NEAR' }], fetchRef: 'f1' };
    expect(isPriceCacheFresh(cache, { fetchRef: 'f2', now: 1_100 })).toBe(false);
  });

  it('空列表或缺失缓存不算新鲜', () => {
    expect(isPriceCacheFresh(null, {})).toBe(false);
    expect(isPriceCacheFresh({ ts: 1, list: [], fetchRef: null }, { now: 2 })).toBe(false);
  });
});

describe('来源冷却', () => {
  it('冷却只对同一 fetch 实现生效，到期自动解除', () => {
    const cooldown = {};
    markAuxSourceCool(cooldown, 'prlscan', 1_000, { fetchRef: 'f1', now: 5_000 });
    expect(isAuxSourceCooling(cooldown, 'prlscan', { fetchRef: 'f1', now: 5_500 })).toBe(true);
    expect(isAuxSourceCooling(cooldown, 'prlscan', { fetchRef: 'f1', now: 6_000 })).toBe(false);
    expect(isAuxSourceCooling(cooldown, 'prlscan', { fetchRef: 'f2', now: 5_500 })).toBe(false);
  });
});

describe('行情软上限', () => {
  it('慢源被截断为 null，快源正常返回', async () => {
    const results = await settleWithSoftCap([
      (sig) => Promise.resolve({ ok: true, data: 1 }),
      () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, data: 2 }), 200))
    ], 20);
    expect(results[0]).toEqual({ status: 'fulfilled', value: { ok: true, data: 1 } });
    expect(results[1]).toEqual({ status: 'fulfilled', value: null });
  });

  it('抛错的源变成 rejected，不影响其他源', async () => {
    const results = await settleWithSoftCap([
      () => Promise.reject(new Error('boom')),
      () => Promise.resolve('ok')
    ], 50);
    expect(results[0].status).toBe('rejected');
    expect(results[1]).toEqual({ status: 'fulfilled', value: 'ok' });
  });
});

describe('目录基础列表选择', () => {
  it('1Click 成功 > 上次目录 > 注册表核心代币', () => {
    expect(selectCatalogBase({ oneClickOk: true, oneClickData: [1], lastCatalog: [2], coreTokens: [3] })).toEqual([1]);
    expect(selectCatalogBase({ oneClickOk: false, oneClickData: null, lastCatalog: [2], coreTokens: [3] })).toEqual([2]);
    expect(selectCatalogBase({ oneClickOk: false, lastCatalog: [], coreTokens: [3] })).toEqual([3]);
  });
});

describe('目录索引与来源解析', () => {
  it('assetId 优先、同符号只认正数价格、哨兵地址不进链合约索引', () => {
    const list = [
      { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', price: 3.25 },
      { assetId: 'nep141:wrap2.near', symbol: 'NEAR', blockchain: 'near', price: 9.99 },
      { assetId: 'nep141:native.near', symbol: 'ETH', blockchain: 'near', contractAddress: SENTINEL, price: 2500 },
      { assetId: 'nep141:zero.near', symbol: 'SOL', blockchain: 'near', price: 0 }
    ];
    const idx = buildCatalogIndex(list, { sentinelLower: SENTINEL });
    expect(idx.byCanonicalSymbol.get('NEAR').price).toBe(3.25);
    expect(idx.byCanonicalSymbol.has('SOL')).toBe(false);
    expect(idx.byChainContract.size).toBe(0);
    expect(CANONICAL_PRICE_SYMBOLS.has('NEAR')).toBe(true);
  });

  it('DexScreener 取流动性最高的交易对', () => {
    const prices = pickBestPairPrices([
      { baseToken: { address: 'Mint1' }, priceUsd: '1.00', liquidity: { usd: 10 } },
      { baseToken: { address: 'MINT1' }, priceUsd: '2.50', liquidity: { usd: 900 } },
      { baseToken: { address: 'Mint1' }, priceUsd: '9.99', liquidity: { usd: 100 } },
      { baseToken: { address: 'Mint2' }, priceUsd: '0', liquidity: { usd: 100_000 } }
    ]);
    expect(prices.get('mint1')).toBe(2.5);
    expect(prices.has('mint2')).toBe(false);
  });

  it('PRL/HYPE 缺失或非正数一律 null（不是 0）', () => {
    expect(parsePrlscanPrice(null)).toBeNull();
    expect(parsePrlscanPrice({ price_usd: '0' })).toBeNull();
    expect(parsePrlscanPrice({ price_usd: '1.71' })).toBe(1.71);
    expect(parseHyperliquidMidPrice({})).toBeNull();
    expect(parseHyperliquidMidPrice({ HYPE: 'abc' })).toBeNull();
    expect(parseHyperliquidMidPrice({ HYPE: '24.5' })).toBe(24.5);
  });

  it('xStock / CoinGecko / Ref 解析跳过非法值并清洗图片地址', () => {
    const x = parseXStockCatalog([
      { id: 'MintX', symbol: 'tslax', usdPrice: 400, icon: 'https://i.test/x.png' },
      { id: 'MintY', symbol: 'BAD', usdPrice: 0 }
    ]);
    expect(x.byMint.mintx).toBe(400);
    expect(x.bySymbol.TSLAX).toBe(400);
    expect(x.icons.TSLAX).toBe('https://i.test/x.png');
    expect(x.bySymbol.BAD).toBeUndefined();

    const cg = parseCoinGeckoMarkets([
      { id: 'near', symbol: 'near', current_price: 3.3, image: 'https://img.test/near.png' },
      { id: 'evil', symbol: 'EVIL', current_price: 0, image: 'javascript:alert(1)' }
    ]);
    expect(cg.priceBySymbol.NEAR).toBe(3.3);
    expect(cg.priceBySymbol.EVIL).toBeUndefined();
    expect(cg.imageById.evil).toBeUndefined();
    expect(sanitizeHttpImageUrl('javascript:alert(1)')).toBe('');

    expect(parseRefPriceCatalog({ 'a.near': { price: '0' }, 'b.near': { price: '2' } })).toEqual({ 'b.near': 2 });
  });

  it('下架/测试网/黑名单符号被过滤', () => {
    const dead = /^(DEADTOKEN)$/i;
    expect(shouldSkipCatalogItem({ assetId: 'x', symbol: 'DEADTOKEN' }, dead)).toBe(true);
    expect(shouldSkipCatalogItem({ assetId: 'x', symbol: 'OLD (DEPRECATED)' }, dead)).toBe(true);
    expect(shouldSkipCatalogItem({ assetId: 'x', symbol: 'TESTNEBULA' }, dead)).toBe(true);
    expect(shouldSkipCatalogItem({ assetId: 'x', symbol: 'NEAR' }, dead)).toBe(false);
    expect(shouldSkipCatalogItem({ symbol: 'NEAR' }, dead)).toBe(true);
  });

  it('Kyber 发现代币不带臆造价格（price 为 null，等待真实行情）', () => {
    const parsed = parseKyberCatalog([
      { chainId: 5042, address: '0xAbC', symbol: 'NEWT', name: 'New Token', decimals: 6, logoURI: 'https://i.test/n.png' }
    ], { sentinelLower: SENTINEL, networkLabels: {} });
    expect(parsed.discoveryTokens).toHaveLength(1);
    expect(parsed.discoveryTokens[0]).toMatchObject({
      assetId: 'arc:0xabc',
      price: null,
      decimals: 6,
      logoURI: 'https://i.test/n.png'
    });
    expect(parsed.iconByContract['0xabc']).toBe('https://i.test/n.png');
  });

  it('图标回退链：内置 data:image > 本地打包图 > 已有 https > Ref 合约图', () => {
    const registry = {
      TOKEN_ICON_MAP: { QTC: 'data:image/svg+xml;base64,AAA' },
      LOCAL_TOKEN_ICON_MAP: { NEAR: 'assets/icons/near.svg' }
    };
    expect(resolveTokenLogo({ symbol: 'QTC' }, { registry })).toContain('data:image/');
    expect(resolveTokenLogo({ symbol: 'NEAR' }, { registry })).toBe('assets/icons/near.svg');
    expect(resolveTokenLogo({ symbol: 'X', logoURI: 'https://i.test/x.png' }, { registry })).toBe('https://i.test/x.png');
    expect(resolveTokenLogo(
      { symbol: 'Y', contractAddress: 'ref.near' },
      { registry: { TOKEN_ICON_MAP: {}, LOCAL_TOKEN_ICON_MAP: {} }, refIcons: { byContract: { 'ref.near': 'https://i.test/y.png' }, bySymbol: {} } }
    )).toBe('https://i.test/y.png');
  });
});

describe('注册表价格回退链（缺失即 null）', () => {
  const indexes = buildCatalogIndex([
    { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', price: 3.25, contractAddress: 'wrap.near' },
    { assetId: 'nep141:jup.sol', symbol: 'JUP', blockchain: 'sol', price: 0.2 }
  ]);
  const aux = {
    refPriceByContract: { 'refprice.near': 0.5 },
    dexPriceByMint: new Map([['mintjup', 0.2521]]),
    jup: { byMint: { mintsol: 111 }, bySymbol: { XSTOCK: 222 }, icons: {} },
    prlPrice: 1.71,
    hypePrice: 24.5,
    cg: { priceBySymbol: { ETH: 2500 } },
    arcPrices: { '0xarc': 0.99 },
    arcLogos: {},
    canonicalSymbols: CANONICAL_PRICE_SYMBOLS
  };

  it('1Click assetId / 链合约 / 主流符号按顺序补齐', () => {
    const tokens = [{ assetId: 'NEP141:WRAP.NEAR', symbol: 'NEAR', blockchain: 'near', contractAddress: 'wrap.near' }];
    const { updated } = hydrateRegistryPrices(tokens, { indexes, aux, sentinelLower: SENTINEL });
    expect(tokens[0].price).toBe(3.25);
    expect(updated.has(tokens[0])).toBe(true);
  });

  it('NEAR Ref 合约价与 Solana DexScreener / xStock 兜底生效', () => {
    const tokens = [
      { assetId: 'nep141:refprice.near', symbol: 'RHEA', blockchain: 'near', contractAddress: 'refprice.near' },
      { assetId: 'sol:mintjup', symbol: 'JUP', blockchain: 'sol', contractAddress: 'mintjup' },
      { assetId: 'sol:mintsol', symbol: 'XXX', blockchain: 'sol', contractAddress: 'mintsol' }
    ];
    hydrateRegistryPrices(tokens, { indexes, aux, sentinelLower: SENTINEL });
    expect(tokens[0].price).toBe(0.5);
    expect(tokens[1].price).toBe(0.2521);
    expect(tokens[2].price).toBe(111);
  });

  it('PRL / HYPE / CoinGecko 别名兜底，Arc 合约价最后兜底', () => {
    const tokens = [
      { assetId: 'prl:1', symbol: 'PRL', blockchain: 'prl' },
      { assetId: 'hype:1', symbol: 'WHYPE', blockchain: 'hype' },
      { assetId: 'evm:1', symbol: 'WETH', blockchain: 'eth', contractAddress: SENTINEL },
      { assetId: 'arc:0xarc', symbol: 'THING', blockchain: 'arc', contractAddress: '0xArc' }
    ];
    hydrateRegistryPrices(tokens, { indexes, aux, sentinelLower: SENTINEL });
    expect(tokens[0].price).toBe(1.71);
    expect(tokens[1].price).toBe(24.5);
    expect(tokens[2].price).toBe(2500);
    expect(tokens[3].price).toBe(0.99);
  });

  it('所有来源都没有时价格是 null，不是 0（UI 显示 --）', () => {
    const tokens = [{ assetId: 'nep141:unknown.near', symbol: 'ZZZ', blockchain: 'near', contractAddress: 'zzz.near' }];
    hydrateRegistryPrices(tokens, { indexes, aux, sentinelLower: SENTINEL });
    expect(tokens[0].price).toBeNull();
    expect(tokens[0].price).not.toBe(0);
  });
});

describe('createPriceService：真实编排行为', () => {
  function buildService(overrides = {}) {
    const calls = [];
    const registry = overrides.registry || makeRegistry([
      { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', contractAddress: 'wrap.near', decimals: 24 }
    ]);
    const requestJson = overrides.requestJson || (async (url) => {
      calls.push(url);
      if (url.endsWith('/tokens')) {
        return {
          ok: true,
          status: 200,
          data: [
            { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', decimals: 24, price: 3.25, contractAddress: 'wrap.near' },
            { assetId: 'nep141:noprice.near', symbol: 'NOPRICE', blockchain: 'near', decimals: 18 },
            { assetId: 'nep141:dead.near', symbol: 'DEADTOKEN', blockchain: 'near', decimals: 18, price: 7 }
          ]
        };
      }
      return { ok: false, status: 404, data: null };
    });
    let nowMs = 1_000_000;
    let ref = 'fetch-1';
    const service = makeService({
      registry,
      requestJson,
      now: () => nowMs,
      fetchRef: () => ref
    });
    return { service, registry, calls, advance: (ms) => { nowMs += ms; }, setRef: (r) => { ref = r; } };
  }

  it('过滤下架代币、保留真实价、缺失价格为 null', async () => {
    const { service } = buildService();
    const list = await service.fetchLiveTokenPrices();
    expect(list.map((t) => t.symbol)).toEqual(['NEAR', 'NOPRICE']);
    expect(list[0].price).toBe(3.25);
    expect(list[1].price).toBeNull();
    expect(list[1].price).not.toBe(0);
  });

  it('useCache 命中 TTL 内不重复请求；过期后重新拉取', async () => {
    const { service, calls, advance } = buildService();
    await service.fetchLiveTokenPrices();
    const afterFirst = calls.filter((u) => u.endsWith('/tokens')).length;
    await service.fetchLiveTokenPrices({ useCache: true });
    expect(calls.filter((u) => u.endsWith('/tokens')).length).toBe(afterFirst);
    advance(90_000);
    await service.fetchLiveTokenPrices({ useCache: true });
    expect(calls.filter((u) => u.endsWith('/tokens')).length).toBe(afterFirst + 1);
  });

  it('并发调用只打一次 1Click 目录（单飞）', async () => {
    const { service, calls } = buildService();
    const [a, b] = await Promise.all([service.fetchLiveTokenPrices(), service.fetchLiveTokenPrices()]);
    expect(a).toBe(b);
    expect(calls.filter((u) => u.endsWith('/tokens')).length).toBe(1);
  });

  it('全部来源失败且无历史目录 → 返回 null（不给假价格）', async () => {
    const { service } = buildService({ requestJson: async () => ({ ok: false, status: 404, data: null }) });
    expect(await service.fetchLiveTokenPrices()).toBeNull();
  });

  it('onFastUpdate 在 1Click 成功后立即回调快速目录', async () => {
    const { service } = buildService();
    const seen = [];
    await service.fetchLiveTokenPrices({ onFastUpdate: (list) => seen.push(list.length) });
    expect(seen).toEqual([2]);
  });

  it('seedCache 只接受真实目录，并把本地打包图升级为 logoURI', async () => {
    const { service, registry } = buildService({
      registry: makeRegistry([], { LOCAL_TOKEN_ICON_MAP: { NEAR: 'assets/icons/near.svg' } })
    });
    service.seedCache([{ assetId: 'nep141:wrap.near', symbol: 'NEAR', logoURI: 'https://remote.test/near.png' }], 555);
    const catalog = service.getCatalog();
    expect(catalog[0].logoURI).toBe('assets/icons/near.svg');
    expect(service.getCache().ts).toBe(555);
    expect(registry.published.length).toBe(1);
  });
});

describe('旧分片接线：020-prices 必须调用 Infra 价格服务', () => {
  function loadIntents(infra) {
    const intentsPath = require.resolve('../../src/app-bundle.js');
    delete require.cache[intentsPath];
    const surface = require(intentsPath);
    // 产物求值会发布真实 NearCAInfra；注入的桩必须在 require 之后安装（模块按调用期解析）。
    if (infra === undefined) delete globalThis.NearCAInfra;
    else globalThis.NearCAInfra = infra;
    return surface;
  }

  it('注入的 Infra 服务被调用，缺失价格原样透传 null', async () => {
    const fetchLiveTokenPrices = vi.fn(async () => [{ symbol: 'NEAR', price: null }]);
    const createPriceService = vi.fn(() => ({
      fetchLiveTokenPrices,
      seedCache: vi.fn(),
      getCatalog: () => []
    }));
    const intents = loadIntents({ createPriceService });
    const list = await intents.fetchLiveDefuseTokenPrices({ useCache: true });
    expect(createPriceService).toHaveBeenCalledTimes(1);
    expect(fetchLiveTokenPrices).toHaveBeenCalledWith({ useCache: true });
    expect(list[0].price).toBeNull();
    delete globalThis.NearCAInfra;
  });

  it('Infra 缺 createPriceService 时告警并返回 null（不返回 0/假价）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const intents = loadIntents({});
    expect(await intents.fetchLiveDefuseTokenPrices()).toBeNull();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('[prices]'))).toBe(true);
    warn.mockRestore();
    delete globalThis.NearCAInfra;
  });
});
