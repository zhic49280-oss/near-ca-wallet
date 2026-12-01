// Domain 纯函数 · 代币选择器搜索/筛选/排序（src/domain/wallet/token-picker.mjs）
import { describe, it, expect } from 'vitest';
import {
  PINNED_PICKER_CHAINS,
  PICKER_ROW_LIMIT,
  normalizePickerQuery,
  matchesTokenQuery,
  buildPickerCatalogForSide,
  buildPickerChainOrdering,
  resolvePickerChainFilter,
  buildPickerChainBar,
  buildFavoritePickerTokens,
  buildPickerRows,
  buildLimitPickerRows,
  shouldSearchDynamicSolTokens,
  mergeDynamicSolTokens
} from '../../src/domain/wallet/token-picker.mjs';

const tok = (symbol, blockchain, patch = {}) => Object.assign({
  symbol,
  blockchain,
  name: `${symbol} Token`,
  networkName: `${blockchain} net`,
  assetId: `asset:${blockchain}:${symbol}`,
  contractAddress: `0x${symbol.toLowerCase()}`
}, patch);

const CATALOG = [
  tok('NEAR', 'near'),
  tok('USDC', 'near'),
  tok('USDC', 'eth'),
  tok('WETH', 'eth'),
  tok('SOL', 'sol'),
  tok('HYPE', 'hype'),
  tok('PRL', 'prl'),
  tok('BONK', 'sol')
];

describe('Domain · token-picker', () => {
  it('查询归一：trim + 小写，空值安全', () => {
    expect(normalizePickerQuery('  USDC ')).toBe('usdc');
    expect(normalizePickerQuery(undefined)).toBe('');
    expect(normalizePickerQuery(null)).toBe('');
  });

  it('查询匹配字段：符号/名称/网络/合约地址；空查询命中全部', () => {
    const t = tok('USDC', 'eth', { contractAddress: '0xdAC17F958D2ee523a2206206994597C13D831ec7' });
    expect(matchesTokenQuery(t, '')).toBe(true);
    expect(matchesTokenQuery(t, 'usdc')).toBe(true);
    expect(matchesTokenQuery(t, 'USDC Token')).toBe(true);
    expect(matchesTokenQuery(t, 'eth net')).toBe(true);
    expect(matchesTokenQuery(t, '0xdac17f95')).toBe(true);
    expect(matchesTokenQuery(t, 'bonk')).toBe(false);
    // 限价侧不含 networkName 字段
    expect(matchesTokenQuery(t, 'eth net', ['symbol', 'name', 'contractAddress'])).toBe(false);
  });

  it('源链选择器只保留可作为源链的代币；目标链不限', () => {
    const onlyNear = (x) => x.blockchain === 'near';
    expect(buildPickerCatalogForSide({ catalog: CATALOG, isFromPicker: true, isOriginSupported: onlyNear }).map((x) => x.blockchain))
      .toEqual(['near', 'near']);
    expect(buildPickerCatalogForSide({ catalog: CATALOG, isFromPicker: false, isOriginSupported: onlyNear })).toHaveLength(CATALOG.length);
  });

  it('链顺序：置顶链按固定顺序，arc 恒在，未知链追加在末尾', () => {
    const { orderedChains, availableChainSet } = buildPickerChainOrdering({ pickerCatalog: CATALOG });
    expect(orderedChains).toEqual(['near', 'sol', 'eth', 'arc', 'hype', 'prl']);
    expect(availableChainSet.has('bonk')).toBe(false);
    expect(availableChainSet.has('arc')).toBe(true);
  });

  it('已选链失效（换边后源链不支持）时回落 all', () => {
    const set = new Set(['near', 'sol']);
    expect(resolvePickerChainFilter({ chainFilter: 'hype', availableChainSet: set })).toBe('all');
    expect(resolvePickerChainFilter({ chainFilter: 'near', availableChainSet: set })).toBe('near');
    expect(resolvePickerChainFilter({
      chainFilter: 'sol',
      availableChainSet: set,
      isFromPicker: true,
      isOriginSupported: (x) => x.blockchain === 'near'
    })).toBe('all');
  });

  it('胶囊条：置顶可见链 + 当前选中链临时补位 + 更多网络顺序', () => {
    const { availableChainSet } = buildPickerChainOrdering({ pickerCatalog: CATALOG });
    const bar = buildPickerChainBar({ activeChain: 'hype', availableChainSet });
    expect(bar.pinnedVisible).toEqual(['near', 'sol', 'eth', 'arc']); // 目录里没有的置顶链不显示，arc 恒在
    expect(bar.tempExtraChain).toBe('hype');
    expect(bar.moreOrder).toContain('hype');
    const stable = buildPickerChainBar({ activeChain: 'near', availableChainSet });
    expect(stable.tempExtraChain).toBe('');
  });

  it('自选：只保留目录中存在的自选代币，顺序按自选顺序，favSet 小写', () => {
    const { favTokens, favSet } = buildFavoritePickerTokens({
      favoriteTokenIds: ['asset:eth:WETH', 'missing:id', 'asset:near:USDC'],
      pickerCatalog: CATALOG
    });
    expect(favTokens.map((t) => `${t.blockchain}:${t.symbol}`)).toEqual(['eth:WETH', 'near:USDC']);
    expect(favSet.has('asset:eth:weth')).toBe(true);
    expect(favSet.has('missing:id')).toBe(true);
  });

  it('行排序：有余额优先（USD 降序 → 余额降序），余额未知不当作 0 排到有余额前面', () => {
    const balances = {
      'asset:eth:USDC': null,
      'asset:near:USDC': 10,
      'asset:near:NEAR': 1,
      'asset:sol:SOL': 0
    };
    const tokens = [
      tok('USDC', 'eth'),
      tok('NEAR', 'near', { assetId: 'asset:near:NEAR' }),
      tok('USDC', 'near'),
      tok('SOL', 'sol')
    ];
    tokens[0].price = 1;
    tokens[1].price = 2;
    tokens[2].price = 1;
    tokens[3].price = 100;
    const rows = buildPickerRows({
      pickerCatalog: tokens,
      balanceFor: (t) => (balances[t.assetId] === undefined ? null : balances[t.assetId])
    });
    expect(rows.map((r) => r.tok.assetId)).toEqual(['asset:near:USDC', 'asset:near:NEAR', 'asset:eth:USDC', 'asset:sol:SOL']);
    expect(rows.find((r) => r.tok.assetId === 'asset:eth:USDC').bal).toBeNull();
  });

  it('行过滤：链筛选 + 查询；结果按 80 行截断', () => {
    const rows = buildPickerRows({ pickerCatalog: CATALOG, query: 'usdc', chainFilter: 'eth' });
    expect(rows.map((r) => `${r.tok.blockchain}:${r.tok.symbol}`)).toEqual(['eth:USDC']);
    const many = Array.from({ length: 120 }, (_, i) => tok(`T${i}`, 'near', { assetId: `asset:near:T${i}` }));
    expect(buildPickerRows({ pickerCatalog: many })).toHaveLength(PICKER_ROW_LIMIT);
    expect(PICKER_ROW_LIMIT).toBe(80);
  });

  it('限价侧行：单链目录、余额优先、查询字段不含 networkName', () => {
    const catalog = [tok('USDC', 'near', { assetId: 'c1' }), tok('WETH', 'near', { assetId: 'c2' })];
    const rows = buildLimitPickerRows({ catalog, balanceFor: (t) => (t.assetId === 'c2' ? 3 : 0) });
    expect(rows.map((r) => r.tok.assetId)).toEqual(['c2', 'c1']);
    expect(buildLimitPickerRows({ catalog, query: 'near net' })).toHaveLength(0);
    expect(buildLimitPickerRows({ catalog, query: 'usdc' })).toHaveLength(1);
  });

  it('Solana 联想只在 all/sol 且查询 ≥2 字符时触发；合并去重并保留尾部 120 条', () => {
    expect(shouldSearchDynamicSolTokens({ activeChain: 'all', query: 'us' })).toBe(true);
    expect(shouldSearchDynamicSolTokens({ activeChain: 'all', query: 'u' })).toBe(false);
    expect(shouldSearchDynamicSolTokens({ activeChain: 'eth', query: 'usdc' })).toBe(false);
    const current = [{ assetId: 'a' }];
    const merged = mergeDynamicSolTokens({ current, hits: [{ assetId: 'A' }, { assetId: 'b' }] });
    expect(merged.map((x) => x.assetId)).toEqual(['a', 'b']);
    const big = mergeDynamicSolTokens({ current: [], hits: Array.from({ length: 130 }, (_, i) => ({ assetId: `x${i}` })) });
    expect(big).toHaveLength(120);
    expect(big[big.length - 1].assetId).toBe('x129');
    expect(current).toHaveLength(1);
  });
});
