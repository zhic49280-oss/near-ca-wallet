// 真实行为测试：balance-sync 价格/图标/TVL 展示外观已合并进 Domain（src/domain/wallet/balance-sync-flow.mjs
// 的 createBalanceSyncPriceFacade）。断言已知答案、缺价返回 null（绝不写 0）、缓存随 liveTokens 换新失效。
import { describe, it, expect } from 'vitest';
import { createBalanceSyncPriceFacade } from '../../src/domain/wallet/balance-sync-flow.mjs';

function facade(overrides = {}) {
  const state = { lang: 'zh', liveTokens: [], dynamicSolTokens: [], pricesUpdatedAt: 0, ...overrides.state };
  const tokens = { UNIFIED_CORE_TOKENS: [], DEX_CHAIN_TOKENS: {}, ...overrides.tokens };
  const fac = createBalanceSyncPriceFacade({ getState: () => state, getTokens: () => tokens });
  return { fac, state, tokens };
}

describe('createBalanceSyncPriceFacade · 价格', () => {
  it('无行情返回 null（不是 0）', () => {
    const { fac } = facade();
    expect(fac.getSymbolPrice('NEAR')).toBe(null);
    expect(fac.getTokenUnitPrice({ symbol: 'NEAR' })).toBe(null);
    expect(fac.getTokenUnitPrice({ symbol: 'NEAR', price: 0 })).toBe(null);
  });

  it('liveTokens 提供符号价；换新数组后旧索引失效', () => {
    const { fac, state } = facade();
    state.liveTokens = [{ symbol: 'NEAR', price: 1.5 }];
    expect(fac.getSymbolPrice('NEAR')).toBe(1.5);
    state.liveTokens = [{ symbol: 'NEAR', price: 2.25 }];
    expect(fac.getSymbolPrice('NEAR')).toBe(2.25);
  });

  it('代币单价优先级：token.price > 目录最新价 > 符号价', () => {
    const { fac, state, tokens } = facade();
    state.liveTokens = [{ symbol: 'NEAR', price: 1.5 }];
    tokens.findTokenByAssetId = () => ({ price: 3 });
    expect(fac.getTokenUnitPrice({ symbol: 'NEAR', assetId: 'nep141:wrap.near', price: 2 })).toBe(2);
    expect(fac.getTokenUnitPrice({ symbol: 'NEAR', assetId: 'nep141:wrap.near', price: 0 })).toBe(3);
    expect(fac.getTokenUnitPrice({ symbol: 'NEAR' })).toBe(1.5);
  });
});

describe('createBalanceSyncPriceFacade · 图标与 TVL 文案', () => {
  it('图标：iconMap 命中优先（大写、去 $），其次 liveTokens.logoURI，否则空串', () => {
    const { fac, state, tokens } = facade();
    tokens.TOKEN_ICON_MAP = { NEAR: 'https://icon/near.png' };
    state.liveTokens = [{ symbol: 'SOL', logoURI: 'https://icon/sol.png' }];
    expect(fac.getSymbolIcon('$near')).toBe('https://icon/near.png');
    expect(fac.getSymbolIcon('sol')).toBe('https://icon/sol.png');
    expect(fac.getSymbolIcon('XRP')).toBe('');
    expect(fac.getSymbolIcon('')).toBe('');
  });

  it('池图标：pool.icon > outSymbol > inSymbol', () => {
    const { fac, tokens } = facade();
    tokens.TOKEN_ICON_MAP = { LNEAR: 'https://icon/lne.png', NEAR: 'https://icon/near.png' };
    expect(fac.getPoolIconUrl({ icon: 'https://icon/pool.png' })).toBe('https://icon/pool.png');
    expect(fac.getPoolIconUrl({ outSymbol: 'LNEAR', inSymbol: 'NEAR' })).toBe('https://icon/lne.png');
    expect(fac.getPoolIconUrl({ outSymbol: 'X', inSymbol: 'NEAR' })).toBe('https://icon/near.png');
    expect(fac.getPoolIconUrl({})).toBe('');
    expect(fac.getPoolIconUrl(null)).toBe('');
  });

  it('TVL 紧凑数字：中英两套已知答案，非法值 null', () => {
    const zh = facade().fac;
    expect(zh.formatCompactTvlNum(1_0000_0000)).toBe('1.00亿');
    expect(zh.formatCompactTvlNum(1_2345)).toBe('1万');
    expect(zh.formatCompactTvlNum(0)).toBe(null);
    expect(zh.formatCompactTvlNum('abc')).toBe(null);
    const en = facade({ state: { lang: 'en' } }).fac;
    expect(en.formatCompactTvlNum(1_500_000)).toBe('1.50M');
    expect(en.formatCompactTvlNum(2_000_000_000)).toBe('2.00B');
  });

  it('池 TVL 展示：代币量折算 USD，缺数据退化为 --', () => {
    const { fac } = facade();
    expect(fac.formatPoolTvlDisplay({ tvlTokenAmount: 1_000_000, inSymbol: 'USDC' })).toBe('100万 USDC ($100万)');
    expect(fac.formatPoolTvlDisplay({ tvlTokenAmount: 1_000_000, tvlUsd: 2_500_000, inSymbol: 'USDC' })).toBe('100万 USDC ($250万)');
    expect(fac.formatPoolTvlDisplay({ tvlText: '—' })).toBe('—');
    expect(fac.formatPoolTvlDisplay({})).toBe('--');
    expect(fac.formatPoolTvlDisplay(null)).toBe('--');
  });
});
