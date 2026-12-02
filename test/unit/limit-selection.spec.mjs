// 限价单币种目录 / 选择器过滤 / 默认币对 / 可卖余额 / Max 计划（Domain selection.mjs）真实行为测试。
// 全部直接调用真实函数断言运行结果；价格缺失必须是 null（界面 `--`），绝不补 0。
import { describe, expect, it } from 'vitest';
import {
  buildNearLimitTokenList,
  buildEvmLimitTokenList,
  buildLimitTokenListForChain,
  selectLimitPickerTokens,
  resolveLimitDefaultPair,
  computeLimitNearTokenBalance,
  shouldShowLimitWrapButton,
  resolveLimitTokenPrice,
  planLimitMaxAmount,
  resolveLimitMaxAmountText
} from '../../src/domain/limit/selection.mjs';

const CATALOG = [
  { blockchain: 'near', contractAddress: 'token.rhealab.near', symbol: 'RHEA', name: 'Rhea', decimals: 24, assetId: 'nep141:token.rhealab.near', logoURI: 'rhea.png', price: 0.42 },
  { blockchain: 'near', contractAddress: 'wrap.near', symbol: 'WNEAR', decimals: 24, price: 3.5 },
  { blockchain: 'sol', contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', decimals: 6 },
  { blockchain: 'sol', contractAddress: 'So11111111111111111111111111111111111111112', symbol: 'SOL', decimals: 9 },
  { blockchain: 'base', contractAddress: '0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', decimals: 6 }
];

const NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const isEvmNativeSentinel = (addr) => String(addr || '').toLowerCase() === NATIVE_SENTINEL;

describe('NEAR DCL 币种目录', () => {
  it('builds entries from meta first, catalog second, and never invents a price', () => {
    const priceOf = (symbol) => ({ WRAP: 3.5, RHEA: 0.42, OTOKEN: null }[symbol] ?? null);
    const list = buildNearLimitTokenList({
      allowed: ['wrap.near', 'token.rhealab.near', 'otoken.rhealab.near'],
      metaMap: { 'token.rhealab.near': { symbol: 'RHEA', name: 'Rhea', decimals: 18, assetId: 'nep141:token.rhealab.near' } },
      // 目录里只有 RHEA：wrap.near 走「无元数据/无目录」路径
      catalog: [CATALOG[0]],
      priceOf,
      iconOf: (symbol) => (symbol === 'WRAP' ? 'icon-wrap.png' : '')
    });

    // wrap.near：无元数据 → 符号取合约前缀大写、精度默认 18、价格来自注入行情
    expect(list[0]).toMatchObject({
      symbol: 'WRAP', name: 'WRAP', blockchain: 'near', assetId: 'nep141:wrap.near',
      contractAddress: 'wrap.near', decimals: 18, networkName: 'NEAR DCL', price: 3.5, logoURI: 'icon-wrap.png'
    });
    // token.rhealab.near：元数据精度 18 优先于目录 24；价格取目录命中值 0.42（而不是注入值）
    expect(list[1]).toMatchObject({
      symbol: 'RHEA', name: 'Rhea', decimals: 18, assetId: 'nep141:token.rhealab.near',
      logoURI: 'rhea.png', price: 0.42
    });
    // 没有任何真实价格的币种保留 null（UI 显示 --），不是 0
    expect(list[2].price).toBeNull();
    expect(list[2].symbol).toBe('OTOKEN');
    expect(list[2].logoURI).toBe('');
  });

  it('dispatches near / sol / evm token lists by chain', () => {
    const near = buildLimitTokenListForChain({
      chain: 'near', catalog: CATALOG, nearAllowed: ['wrap.near'], priceOf: () => 3.5
    });
    expect(near.map((t) => t.symbol)).toEqual(['WNEAR']);

    const sol = buildLimitTokenListForChain({
      chain: 'sol', catalog: CATALOG, isSolanaEligible: (item) => item.symbol === 'SOL'
    });
    expect(sol.map((t) => t.symbol)).toEqual(['SOL']);

    const base = buildLimitTokenListForChain({ chain: 'base', catalog: CATALOG, priceOf: () => 1 });
    expect(base).toHaveLength(1);
    expect(base[0].symbol).toBe('USDC');
  });
});

describe('EVM 目录去重与兜底币', () => {
  it('dedupes by lowercase contract, keeps catalog order, and appends missing fallbacks with live price', () => {
    const list = buildEvmLimitTokenList({
      chain: 'base',
      catalog: [
        { blockchain: 'base', contractAddress: '0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', decimals: 6 },
        { blockchain: 'base', contractAddress: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', decimals: 6 },
        { blockchain: 'eth', contractAddress: '0xother', symbol: 'OTHER', decimals: 18 }
      ],
      fallbacks: [
        { contractAddress: '0x4200000000000000000000000000000000000006', symbol: 'WETH', decimals: 18 }
      ],
      priceOf: (symbol) => (symbol === 'WETH' ? 2650 : null)
    });
    expect(list.map((t) => t.symbol)).toEqual(['USDC', 'WETH']);
    expect(list[1]).toMatchObject({ contractAddress: '0x4200000000000000000000000000000000000006', price: 2650 });
  });

  it('does not invent a price for a fallback token missing from the price feed', () => {
    const list = buildEvmLimitTokenList({
      chain: 'base', catalog: [], fallbacks: [{ contractAddress: '0xabc', symbol: 'XYZ' }], priceOf: () => null
    });
    expect(list).toHaveLength(1);
    expect(list[0].price).toBeNull();
  });
});

describe('选择器过滤（两端互斥）', () => {
  const list = [
    { contractAddress: 'token.rhealab.near', symbol: 'RHEA' },
    { contractAddress: 'otoken.rhealab.near', symbol: 'RHEA-L' },
    { contractAddress: 'wrap.near', symbol: 'WNEAR' }
  ];

  it('limits NEAR buy side to the sell token counter tokens', () => {
    const buySide = selectLimitPickerTokens({
      side: 'to', chain: 'near', list, limitState: { sellContract: 'token.rhealab.near' },
      counterTokens: ['otoken.rhealab.near']
    });
    expect(buySide.map((t) => t.symbol)).toEqual(['RHEA-L']);
    const sellSide = selectLimitPickerTokens({ side: 'from', chain: 'near', list, counterTokens: ['otoken.rhealab.near'] });
    expect(sellSide).toHaveLength(3);
  });

  it('excludes the opposite contract on sol/evm and hides the native gas sentinel on EVM sell side', () => {
    const sol = selectLimitPickerTokens({
      side: 'from', chain: 'sol', list, limitState: { sellContract: 'EPjF', buyContract: 'So111' }
    });
    expect(sol.map((t) => t.contractAddress)).toEqual(['token.rhealab.near', 'otoken.rhealab.near', 'wrap.near']);

    const evmList = [{ contractAddress: NATIVE_SENTINEL, symbol: 'ETH' }, { contractAddress: '0xUSDC', symbol: 'USDC' }, { contractAddress: '0xWETH', symbol: 'WETH' }];
    const evmSell = selectLimitPickerTokens({
      side: 'from', chain: 'base', list: evmList, limitState: { buyContract: '0xWETH' }, isEvmNativeSentinel
    });
    expect(evmSell.map((t) => t.symbol)).toEqual(['USDC']);
    const evmBuy = selectLimitPickerTokens({
      side: 'to', chain: 'base', list: evmList, limitState: { sellContract: '0xUSDC' }, isEvmNativeSentinel
    });
    expect(evmBuy.map((t) => t.symbol)).toEqual(['ETH', 'WETH']);
  });
});

describe('默认币对补位', () => {
  const nearList = [
    { contractAddress: 'token.rhealab.near', symbol: 'RHEA' },
    { contractAddress: 'otoken.rhealab.near', symbol: 'RHEA-L' },
    { contractAddress: 'other.near', symbol: 'OTHER' }
  ];

  it('pairs the NEAR preferred sell token with its preferred counter token', () => {
    const pair = resolveLimitDefaultPair({ chain: 'near', list: nearList, limitState: {}, counterTokens: ['other.near', 'otoken.rhealab.near'] });
    expect(pair.sellToken.symbol).toBe('RHEA');
    expect(pair.buyToken.symbol).toBe('RHEA-L');
  });

  it('replaces a buy token that is not a valid counter for the sell token', () => {
    const pair = resolveLimitDefaultPair({
      chain: 'near', list: nearList,
      limitState: { sellContract: 'other.near', buyContract: 'token.rhealab.near' },
      counterTokens: ['otoken.rhealab.near']
    });
    expect(pair.sellToken.symbol).toBe('OTHER');
    expect(pair.buyToken.symbol).toBe('RHEA-L');
  });

  it('defaults Solana to USDC → SOL and EVM to a non-native token → wrapped native', () => {
    const solList = [
      { contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC' },
      { contractAddress: 'So11111111111111111111111111111111111111112', symbol: 'SOL' }
    ];
    const sol = resolveLimitDefaultPair({ chain: 'sol', list: solList, limitState: {} });
    expect(sol.sellToken.symbol).toBe('USDC');
    expect(sol.buyToken.symbol).toBe('SOL');

    const evmList = [
      { contractAddress: NATIVE_SENTINEL, symbol: 'ETH' },
      { contractAddress: '0xUSDC', symbol: 'USDC' },
      { contractAddress: '0xWETH', symbol: 'WETH' }
    ];
    const evm = resolveLimitDefaultPair({
      chain: 'base', list: evmList, limitState: { sellContract: NATIVE_SENTINEL }, wrappedNative: '0xWETH', isEvmNativeSentinel
    });
    expect(evm.sellToken.symbol).toBe('USDC');
    expect(evm.buyToken.symbol).toBe('WETH');
  });

  it('returns empty tokens when the catalog is empty instead of guessing', () => {
    expect(resolveLimitDefaultPair({ chain: 'near', list: [], limitState: {} })).toEqual({ sellToken: null, buyToken: null });
  });
});

describe('wrap.near 可卖余额与 Max 计划', () => {
  it('adds native NEAR minus gas and (only when unregistered) the DCL storage deposit', () => {
    expect(computeLimitNearTokenBalance({
      wrappedFormatted: 1, nativeNear: 5, gasReserve: 0.05, storageDeposit: 0.5, storageRegistered: false
    })).toBeCloseTo(5.45, 10);
    expect(computeLimitNearTokenBalance({
      wrappedFormatted: 1, nativeNear: 5, gasReserve: 0.05, storageDeposit: 0.5, storageRegistered: true
    })).toBeCloseTo(5.95, 10);
    // 原生不足抵扣预留时只算 wNEAR，不出现负数
    expect(computeLimitNearTokenBalance({
      wrappedFormatted: 2, nativeNear: 0.1, gasReserve: 0.05, storageDeposit: 0.5, storageRegistered: false
    })).toBe(2);
  });

  it('shows the wrap button only when the sell side is the wrapped coin and native balance covers it', () => {
    expect(shouldShowLimitWrapButton({ chain: 'near', sellContract: 'wrap.near', nativeBalance: 5 })).toBe(true);
    expect(shouldShowLimitWrapButton({ chain: 'near', sellContract: 'wrap.near', nativeBalance: 0.05 })).toBe(false);
    expect(shouldShowLimitWrapButton({ chain: 'near', sellContract: 'token.rhealab.near', nativeBalance: 5 })).toBe(false);
    const evmConfig = { wrappedNative: '0x4200000000000000000000000000000000000006', gasReserve: 0.0002 };
    expect(shouldShowLimitWrapButton({ chain: 'base', sellContract: '0x4200000000000000000000000000000000000006', nativeBalance: 0.01, evmConfig })).toBe(true);
    expect(shouldShowLimitWrapButton({ chain: 'base', sellContract: '0x4200000000000000000000000000000000000006', nativeBalance: 0.0001, evmConfig })).toBe(false);
  });

  it('resolves token USD price with the wNEAR → NEAR fallback and returns null when missing', () => {
    expect(resolveLimitTokenPrice({ token: { symbol: 'USDC', price: 1 } })).toBe(1);
    expect(resolveLimitTokenPrice({ token: { symbol: 'wNEAR', price: 0 }, fallbackOf: (s) => (s === 'NEAR' ? 3.5 : null) })).toBe(3.5);
    expect(resolveLimitTokenPrice({ token: { symbol: 'XYZ', price: 0 }, fallbackOf: () => null })).toBeNull();
    expect(resolveLimitTokenPrice({ token: null })).toBeNull();
  });

  it('reserves the Solana gas fee for native SOL but not for other tokens', () => {
    const solNative = planLimitMaxAmount({
      chain: 'sol', sellContract: 'So11111111111111111111111111111111111111112', sellBalance: 2,
      solNativeMint: 'So11111111111111111111111111111111111111112', solGasReserve: 0.005
    });
    expect(solNative.amount).toBeCloseTo(1.995, 10);
    expect(solNative.isSolNative).toBe(true);
    expect(solNative.preferRawUnits).toBe(false);

    const nearWrap = planLimitMaxAmount({ chain: 'near', sellContract: 'wrap.near', sellBalance: 10 });
    expect(nearWrap.amount).toBe(10);
    expect(nearWrap.preferRawUnits).toBe(false);

    const nearToken = planLimitMaxAmount({ chain: 'near', sellContract: 'token.rhealab.near', sellBalance: 10 });
    expect(nearToken.preferRawUnits).toBe(true);
    expect(planLimitMaxAmount({ chain: 'near', sellContract: 'x', sellBalance: null }).amount).toBe(0);
  });

  it('formats the Max text through the injected formatter, using raw units only when the plan asks for them', () => {
    const calls = [];
    const formatMax = (value, decimals, rawUnits) => {
      calls.push({ value, decimals, rawUnits });
      return `fmt:${value}:${decimals}:${rawUnits === null ? 'null' : rawUnits}`;
    };

    const solNative = resolveLimitMaxAmountText({
      chain: 'sol',
      sellContract: 'So11111111111111111111111111111111111111112',
      sellBalance: 2,
      solNativeMint: 'So11111111111111111111111111111111111111112',
      decimals: 9,
      rawUnits: '1995000000',
      formatMax
    });
    // Solana 原生币扣 0.005 Gas 预留，且不用 raw 单位（原生币走十进制格式化）
    expect(solNative.plan.amount).toBeCloseTo(1.995, 10);
    expect(solNative.text).toBe('fmt:1.995:9:null');

    const nearToken = resolveLimitMaxAmountText({
      chain: 'near', sellContract: 'token.rhealab.near', sellBalance: 10, decimals: 24, rawUnits: '10000000000000000000000000', formatMax
    });
    expect(nearToken.text).toBe('fmt:10:24:10000000000000000000000000');

    expect(resolveLimitMaxAmountText({ chain: 'near', sellContract: 'x', sellBalance: 0, formatMax }).text).toBe('0');
    // 没有 formatter 端口时给十进制串，不返回 undefined
    expect(resolveLimitMaxAmountText({ chain: 'near', sellContract: 'x', sellBalance: 3 }).text).toBe('3');
    expect(calls.length).toBe(2);
  });
});
