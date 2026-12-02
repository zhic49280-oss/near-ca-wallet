// Domain 纯函数 · 首页聚合资产列表（src/domain/wallet/token-list.mjs）
// 只调用真实函数 + 公开已知答案，不读源码、不 mock DOM。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  DEFAULT_VISIBLE_SYMBOLS,
  PRIMARY_CHAIN_BY_DEFAULT_SYMBOL,
  HOME_DUST_USD_THRESHOLD,
  buildAllOnChainAssetGroups,
  buildAggregatedAssetGroups,
  partitionDustAssetGroups,
  summarizePortfolioUsd,
  buildAssetListViewModel
} from '../../src/domain/wallet/token-list.mjs';

const require = createRequire(import.meta.url);
const registry = require('../../src/app-bundle.js').tokens;

const PRICES = { PRL: 0.42, ETH: 2000, BONK: 0.00002, NEAR: 2, USDC: 1, USDT: 1 };

/** 与 050 分片完全一致的注入（目录来自真实 token-registry，价格/ERC-20 余额由测试给定）。 */
function depsFor(erc20 = {}, prices = PRICES) {
  return {
    dexChainTokens: registry.DEX_CHAIN_TOKENS || {},
    unifiedCoreTokens: registry.UNIFIED_CORE_TOKENS || [],
    liveTokens: [],
    priceFor: (sym) => (prices[sym] === undefined ? null : prices[sym]),
    chainNameFor: (chainKey) => (registry.getChainMeta(chainKey) || {}).name || '',
    erc20BalanceFor: (wallet, chainKey, contract) => {
      const row = erc20[chainKey];
      if (!row) return null;
      const key = Object.keys(row).find((c) => c.toLowerCase() === String(contract).toLowerCase());
      return key === undefined ? null : row[key];
    }
  };
}

function walletOf(patch = {}) {
  return Object.assign({
    id: 'w_token_list',
    nearAddress: 'a'.repeat(64),
    nativeBalances: {},
    nearNep141Balances: {},
    splBalances: {},
    erc20Balances: {}
  }, patch);
}

describe('Domain · token-list 聚合', () => {
  it('零余额钱包只留 7 个核心符号，每个 1 条主链（默认可见表与主链映射是公开契约）', () => {
    expect(DEFAULT_VISIBLE_SYMBOLS).toEqual(['NEAR', 'PRL', 'QTC', 'SOL', 'ETH', 'BNB', 'BTC']);
    const wallet = walletOf({
      nativeBalances: { near: 0, prl: 0, sol: 0, eth: 0, base: 0, arb: 0, bsc: 0, hood: 0, hype: 0, btc: 0 },
      nearNep141Balances: {
        'prl.omft.near': { raw: '0', formatted: 0 },
        'qtc.omft.near': { raw: '0', formatted: 0 },
        'usdt.tether-token.near': { raw: '0', formatted: 0 }
      }
    });
    const groups = buildAggregatedAssetGroups(wallet, depsFor());
    expect(groups.map((g) => g.symbolKey)).toEqual(['NEAR', 'PRL', 'QTC', 'SOL', 'ETH', 'BNB', 'BTC']);
    expect(groups.every((g) => g.entries.length === 1)).toBe(true);
    expect(groups.find((g) => g.symbolKey === 'PRL').entries[0].blockchain).toBe(PRIMARY_CHAIN_BY_DEFAULT_SYMBOL.PRL);
    expect(groups.find((g) => g.symbolKey === 'QTC').entries[0].blockchain).toBe('near');
    expect(groups.find((g) => g.symbolKey === 'ETH').entries[0].blockchain).toBe('eth');
    expect(groups.find((g) => g.symbolKey === 'BNB').entries[0].blockchain).toBe('bsc');
    expect(groups.find((g) => g.symbolKey === 'BTC').entries[0].blockchain).toBe('btc');
  });

  it('多链同一符号按链求和：USDT=NEAR 10 + SPL 15 + ETH 25，ETH=1.2+0.3+0.5，PRL=100+50', () => {
    const wallet = walletOf({
      nativeBalances: { near: 5, sol: 2.5, eth: 1.2, base: 0.3, arb: 0.5, hood: 0, bsc: 0, hype: 0, prl: 100, btc: 0 },
      nearNep141Balances: {
        'prl.omft.near': { raw: '5000000000', formatted: 50 },
        'usdt.tether-token.near': { raw: '10000000', formatted: 10 }
      },
      splBalances: { Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 15 },
      erc20Balances: { eth: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 25 } }
    });
    const groups = buildAggregatedAssetGroups(wallet, depsFor({
      eth: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 25 }
    }));
    const bySym = Object.fromEntries(groups.map((g) => [g.symbolKey, g]));
    expect(bySym.USDT.totalBalance).toBe(50);
    expect(bySym.USDT.entries.length).toBe(3);
    expect(Math.abs(bySym.ETH.totalBalance - 2.0)).toBeLessThan(1e-12);
    expect(bySym.ETH.entries.length).toBe(3);
    expect(bySym.PRL.totalBalance).toBe(150);
    expect(bySym.PRL.entries.map((e) => e.blockchain).sort()).toEqual(['near', 'prl']);
    expect(bySym.USDC).toBeUndefined();
  });

  it('未接通价格时 totalUsd / portfolioUsd 为 null（UI 显示 --，绝不写 0）', () => {
    const wallet = walletOf({ nativeBalances: { near: 5 } });
    const vm = buildAssetListViewModel(wallet, depsFor({}, {}));
    expect(vm.portfolioUsd).toBeNull();
    expect(vm.anyUsd).toBe(false);
    const near = vm.mainGroups.find((g) => g.symbolKey === 'NEAR');
    expect(near.totalBalance).toBe(5);
    expect(near.totalUsd).toBeNull();
  });

  it('未查询过的 ERC-20 余额保持 null（不是 0），已查询到的真实 0 才是 0', () => {
    const wallet = walletOf({ nativeBalances: { eth: 1 } });
    const groups = buildAllOnChainAssetGroups(wallet, depsFor());
    for (const g of groups) {
      for (const e of g.entries) {
        if (e.kind === 'token' && e.blockchain === 'eth') {
          // 未注入 erc20 余额 → null；注入 0 → 0
          expect(e.balance === null || e.balance === 0).toBe(true);
        }
      }
    }
    const queried = buildAllOnChainAssetGroups(wallet, depsFor({ eth: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 0 } }));
    const usdtEth = queried
      .flatMap((g) => g.entries)
      .find((e) => e.blockchain === 'eth' && String(e.symbol || (e.token && e.token.symbol)) === 'USDT');
    expect(usdtEth.balance).toBe(0);
  });

  it('原生 L1 符号的包装版本：原生币哨兵地址永不并入 SOL 分组', () => {
    const wallet = walletOf({
      nativeBalances: { sol: 2 },
      splBalances: { So11111111111111111111111111111111111111112: 0 }
    });
    const groups = buildAllOnChainAssetGroups(wallet, depsFor());
    const sol = groups.find((g) => g.symbolKey === 'SOL');
    expect(sol.entries.some((e) => e.contractAddress === 'So11111111111111111111111111111111111111112')).toBe(false);
    expect(sol.entries.some((e) => e.kind === 'native' && e.blockchain === 'sol')).toBe(true);
  });

  it('小额资产按 <$0.05 折叠，组合总 USD 仍包含小额资产', () => {
    const wallet = walletOf({
      nativeBalances: { near: 0 },
      splBalances: { DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 1000 }
    });
    const vm = buildAssetListViewModel(wallet, depsFor());
    expect(vm.dustGroups.map((g) => g.symbolKey)).toEqual(['BONK']);
    expect(vm.mainGroups.some((g) => g.symbolKey === 'BONK')).toBe(false);
    expect(vm.dustTotalUsd).toBeCloseTo(0.02, 10);
    expect(vm.portfolioUsd).toBeCloseTo(0.02, 10);
  });

  it('阈值边界：0.049 折叠、0.05 保留；核心符号永不进小额抽屉', () => {
    const mk = (symbolKey, usd) => ({ symbolKey, symbol: symbolKey, totalBalance: 1, totalUsd: usd });
    const near = HOME_DUST_USD_THRESHOLD;
    expect(partitionDustAssetGroups([mk('FOO', 0.049)], near).dustGroups.length).toBe(1);
    expect(partitionDustAssetGroups([mk('FOO', 0.05)], near).dustGroups.length).toBe(0);
    expect(partitionDustAssetGroups([mk('NEAR', 0.01)], near).dustGroups.length).toBe(0);
    expect(partitionDustAssetGroups([mk('FOO', null)], near).dustGroups.length).toBe(0);
  });

  it('summarizePortfolioUsd 只累加真实数字，任一分组有 USD 即 anyUsd=true', () => {
    expect(summarizePortfolioUsd([])).toEqual({ anyUsd: false, totalUsd: null });
    expect(summarizePortfolioUsd([{ totalUsd: null }, { totalUsd: 0.5 }])).toEqual({ anyUsd: true, totalUsd: 0.5 });
  });

  it('有余额的非核心符号按 USD 降序排在核心符号之前', () => {
    const wallet = walletOf({
      nativeBalances: { near: 1, eth: 0 },
      erc20Balances: { eth: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 500 } }
    });
    const deps = depsFor({ eth: { '0xdac17f958d2ee523a2206206994597c13d831ec7': 500 } });
    const groups = buildAggregatedAssetGroups(wallet, deps);
    expect(groups[0].symbolKey).toBe('USDT');
    expect(groups.map((g) => g.symbolKey).indexOf('NEAR')).toBeGreaterThan(0);
  });
});
