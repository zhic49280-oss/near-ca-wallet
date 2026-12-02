// 真实行为测试：代币注册表（原 src/parts/token-registry/ 六片）并入 Infra 层后的唯一数据源。
// 覆盖：已知代币精度/合约地址、同一地址不同链不混淆、图标回退顺序、索引与价格回填、兼容层引用转发。
// 断言全部是已知答案（公开合约地址与链上 decimals），不做源码字符串断言。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { UNIFIED_CORE_TOKENS } from '../../src/infra/token-catalog-core.mjs';
import { DEX_CHAIN_TOKENS } from '../../src/infra/token-catalog-dex.mjs';
import {
  setLiveDefuseTokens,
  getAllCoreTokens,
  getDexTokensForChain,
  findTokenByAssetId
} from '../../src/infra/token-catalog-index.mjs';
import { TOKEN_ICON_MAP } from '../../src/infra/token-icon-map.mjs';
import { LOCAL_TOKEN_ICON_MAP } from '../../src/infra/token-icon-local-map.mjs';
import { sanitizeImageUrl, normalizePerpBaseSymbol } from '../../src/infra/token-icon-utils.mjs';
import { getChainMeta, getSupportedChains, CHAIN_META } from '../../src/infra/token-chains.mjs';
import {
  resolveTokenIcon,
  renderTokenIconWithBadge,
  getPearlIconSvg,
  getFallbackTokenIconSvg
} from '../../src/infra/token-icons.mjs';
import {
  DEFAULT_NEAR_NEP141_CONTRACTS,
  NEAR_ASSET_DECIMALS,
  isRejectedNearFtIcon
} from '../../src/infra/token-catalog.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const core = (blockchain, symbol) =>
  UNIFIED_CORE_TOKENS.find((t) => t.blockchain === blockchain && t.symbol === symbol);
const dex = (chain, symbol) => DEX_CHAIN_TOKENS[chain].find((t) => t.symbol === symbol);
const EVM_NATIVE_SENTINEL = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';

describe('代币表：已知精度与合约地址（唯一数据源）', () => {
  it('核心表每链原生币/稳定币的精度与合约地址与链上一致', () => {
    expect(core('near', 'NEAR')).toMatchObject({ contractAddress: 'wrap.near', decimals: 24 });
    expect(core('near', 'USDC')).toMatchObject({
      contractAddress: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
      decimals: 6
    });
    expect(core('near', 'USDT')).toMatchObject({ contractAddress: 'usdt.tether-token.near', decimals: 6 });
    expect(core('eth', 'WETH')).toMatchObject({
      contractAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      decimals: 18
    });
    expect(core('eth', 'USDT')).toMatchObject({
      contractAddress: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
      decimals: 6
    });
    expect(core('eth', 'cbBTC')).toMatchObject({ decimals: 8 });
    expect(core('sol', 'SOL')).toMatchObject({
      contractAddress: 'So11111111111111111111111111111111111111112',
      decimals: 9
    });
    expect(core('sol', 'USDC')).toMatchObject({
      contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      decimals: 6
    });
    expect(core('tron', 'USDT')).toMatchObject({
      contractAddress: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
      decimals: 6
    });
    expect(core('bsc', 'BNB')).toMatchObject({ decimals: 18 });
    expect(core('btc', 'BTC')).toMatchObject({ decimals: 8 });
  });

  it('核心表零假价格：price 恒为 null', () => {
    for (const t of UNIFIED_CORE_TOKENS) expect(t.price).toBeNull();
    for (const list of Object.values(DEX_CHAIN_TOKENS)) for (const t of list) expect(t.price).toBeNull();
  });

  it('DEX 表精度：meme 5/6 位、xStocks 8 位、BSC 18 位舍入代币', () => {
    expect(dex('sol', 'BONK')).toMatchObject({ decimals: 5 });
    expect(dex('sol', 'MEW')).toMatchObject({ decimals: 5 });
    expect(dex('sol', 'JUP')).toMatchObject({ decimals: 6 });
    expect(dex('sol', 'RENDER')).toMatchObject({ decimals: 8 });
    expect(dex('sol', 'NVDAx')).toMatchObject({ decimals: 8, category: 'xstock' });
    expect(dex('bsc', 'USDT')).toMatchObject({ decimals: 18 });
    expect(dex('bsc', 'DOGE')).toMatchObject({ decimals: 8 });
    expect(dex('base', 'cbBTC')).toMatchObject({ decimals: 8 });
    expect(dex('arb', 'wstETH')).toMatchObject({ decimals: 18 });
    expect(dex('arc', 'cirBTC')).toMatchObject({ decimals: 8 });
  });

  it('NEAR NEP-141 / 1Click 资产精度表（与旧 token-catalog 同源）', () => {
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['usdt.tether-token.near']).toBe(6);
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['qtc.omft.near']).toBe(12);
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['eth.omft.near']).toBe(18);
    expect(NEAR_ASSET_DECIMALS['nep141:wrap.near']).toBe(24);
    expect(NEAR_ASSET_DECIMALS['1cs_v1:near:nep141:prl.omft.near']).toBe(8);
    expect(isRejectedNearFtIcon('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP')).toBe(true);
    expect(isRejectedNearFtIcon('https://cdn.example/icon.png')).toBe(false);
  });
});

describe('同一地址不同链不混淆', () => {
  it('EVM 原生哨兵地址按链解析到各自的原生币', () => {
    expect(findTokenByAssetId(EVM_NATIVE_SENTINEL, 'eth')).toMatchObject({ symbol: 'ETH', blockchain: 'eth' });
    expect(findTokenByAssetId(EVM_NATIVE_SENTINEL, 'bsc')).toMatchObject({ symbol: 'BNB', blockchain: 'bsc' });
    expect(findTokenByAssetId(EVM_NATIVE_SENTINEL, 'hype')).toMatchObject({ symbol: 'HYPE', blockchain: 'hype' });
    expect(findTokenByAssetId(EVM_NATIVE_SENTINEL, 'hood')).toMatchObject({ symbol: 'ETH', blockchain: 'hood' });
  });

  it('同一合约地址在多链存在时按链返回对应记录（USDe：hype / hood）', () => {
    const USDE = '0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34';
    const onHype = findTokenByAssetId(USDE, 'hype');
    const onHood = findTokenByAssetId(USDE, 'hood');
    expect(onHype).toMatchObject({ symbol: 'USDe', blockchain: 'hype', decimals: 18 });
    expect(onHood).toMatchObject({ symbol: 'USDe', blockchain: 'hood', decimals: 18 });
    expect(onHype).not.toBe(onHood);
    // eth 链没有该合约：命中全局同名记录时 blockchain 保持原链，绝不冒充 eth
    expect(findTokenByAssetId(USDE, 'eth').blockchain).toBe('hype');
  });

  it('同符号不同链的稳定币互不覆盖（USDC eth / sol / near）', () => {
    const ethUsdc = findTokenByAssetId('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'eth');
    const solUsdc = findTokenByAssetId('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'sol');
    const nearUsdc = findTokenByAssetId(
      'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
      'near'
    );
    expect([ethUsdc.blockchain, solUsdc.blockchain, nearUsdc.blockchain]).toEqual(['eth', 'sol', 'near']);
    // eth 的 USDC 地址在 base 链上不存在：回退到全局唯一命中，但 blockchain 仍是 eth（不伪造 base 记录）
    const fallbackHit = findTokenByAssetId('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'base');
    expect(fallbackHit.blockchain).toBe('eth');
    expect(fallbackHit.contractAddress).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
  });
});

describe('图标回退顺序（已知答案）', () => {
  it('本地打包图标优先于 CDN 映射', () => {
    const r = resolveTokenIcon({ symbol: 'NVDAX', blockchain: 'sol' });
    expect(r.primaryUrl).toBe('assets/icons/NVDA.webp');
    expect(r.isPearlSvg).toBe(false);
  });

  it('显式 logoURI 优先于本地打包图标', () => {
    const r = resolveTokenIcon({
      symbol: 'ENA',
      blockchain: 'eth',
      logoURI: 'https://custom.example/ena-override.png'
    });
    expect(r.primaryUrl).toBe('https://custom.example/ena-override.png');
  });

  it('内联 data URI 图标优先于任何 http 回退', () => {
    expect(resolveTokenIcon({ symbol: 'USDT', blockchain: 'eth' }).primaryUrl).toMatch(/^data:image\/svg\+xml/);
    expect(resolveTokenIcon({ symbol: 'RHEA', blockchain: 'near' }).primaryUrl).toMatch(/^data:image\/png;base64,/);
    expect(TOKEN_ICON_MAP.USDT.startsWith('data:image/svg+xml')).toBe(true);
  });

  it('无映射代币回退到 cryptocurrency-icons 远程图，再回退本地圆形 SVG', () => {
    expect(resolveTokenIcon({ symbol: 'ZZZQQ', blockchain: 'eth' }).primaryUrl).toBe(
      'https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/zzzqq.png'
    );
    const noRemote = resolveTokenIcon({ symbol: 'not a symbol', blockchain: 'eth' });
    expect(noRemote.primaryUrl).toBe('');
    expect(noRemote.secondFallbackUrl).toBe('');
    // 有合约地址时补 TrustWallet 资产图作为第 1 回退
    const withContract = resolveTokenIcon({
      symbol: 'ZZZQQ',
      blockchain: 'eth',
      contractAddress: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599'
    });
    expect(withContract.primaryUrl).toBe(
      'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x2260fac5e5542a773aa44fbcfedf7c193bc2c599/logo.png'
    );
    expect(withContract.fallbackUrl).toBe(
      'https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/zzzqq.png'
    );
  });

  it('PRL 走珍珠 SVG；渲染输出含 14px 链角标且转义 XSS', () => {
    expect(resolveTokenIcon({ symbol: 'PRL', blockchain: 'prl' })).toEqual({
      primaryUrl: '',
      fallbackUrl: '',
      secondFallbackUrl: '',
      isPearlSvg: true
    });
    const html = renderTokenIconWithBadge({ symbol: 'USDC', blockchain: 'sol' }, 36, true);
    expect(html).toContain('w-[14px] h-[14px]');
    expect(html).toContain('<img ');
    const pearl = renderTokenIconWithBadge({ symbol: 'PRL', blockchain: 'prl' }, 36, true);
    expect(pearl).toContain('prlShell_');
    const xss = renderTokenIconWithBadge(
      { symbol: '<script>alert(1)</script>', blockchain: 'eth', logoURI: 'javascript:alert(2)' },
      36,
      true
    );
    expect(xss).not.toContain('<script>');
    expect(xss).not.toContain('javascript:');
  });

  it('兜底 SVG 与珍珠 SVG 的尺寸参数被尊重', () => {
    expect(getFallbackTokenIconSvg('USDT', 'tron', 24)).toContain('width="24"');
    expect(getPearlIconSvg(40)).toContain('width="40"');
  });

  it('图标 URL 消毒：拒绝 javascript/data-svg 脚本与 mitte.gg，接受本地与 https', () => {
    expect(sanitizeImageUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeImageUrl('https://x.mitte.gg/a.png')).toBe('');
    expect(sanitizeImageUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBe('');
    expect(sanitizeImageUrl('assets/icons/USDC.png')).toBe('assets/icons/USDC.png');
    expect(sanitizeImageUrl('../assets/icons/USDC.png')).toBe('');
    expect(sanitizeImageUrl('https://cdn.example/a.png')).toBe('https://cdn.example/a.png');
  });
});

describe('链元信息与符号归一', () => {
  it('链别名归一到 canonical key，未知链回退 NET', () => {
    expect(getChainMeta('arbitrum').key).toBe('arb');
    expect(getChainMeta('trx').key).toBe('tron');
    expect(getChainMeta('bnb').key).toBe('bsc');
    expect(getChainMeta('Arbitrum').shortName).toBe('ARB');
    expect(getChainMeta('weird-chain').key).toBe('weird-chain');
    expect(getChainMeta('weird-chain').name).toBe('WEIR');
    expect(getSupportedChains().map((m) => m.key)).toEqual([
      'near', 'eth', 'sol', 'base', 'arb', 'bsc', 'btc', 'tron', 'hype', 'hood', 'arc', 'prl', 'qtc'
    ]);
    expect(Object.keys(CHAIN_META).length).toBeGreaterThanOrEqual(20);
  });

  it('perps 符号归一：去前缀/后缀与 1000x 缩放', () => {
    expect(normalizePerpBaseSymbol('1000000MOG')).toBe('MOG');
    expect(normalizePerpBaseSymbol('1000PEPE')).toBe('PEPE');
    expect(normalizePerpBaseSymbol('kPEPE')).toBe('PEPE');
    expect(normalizePerpBaseSymbol('TSLA-USDC')).toBe('TSLA');
    expect(normalizePerpBaseSymbol('xyz:TSLA')).toBe('TSLA');
    expect(normalizePerpBaseSymbol('PEARL')).toBe('PRL');
    expect(normalizePerpBaseSymbol('$SOL')).toBe('SOL');
  });
});

describe('目录访问器与价格回填', () => {
  it('getAllCoreTokens / getDexTokensForChain 返回副本，改副本不污染唯一数据源', () => {
    const copy = getAllCoreTokens();
    copy[0].price = 123;
    expect(UNIFIED_CORE_TOKENS[0].price).toBeNull();
    const dexCopy = getDexTokensForChain('sol');
    dexCopy[0].price = 456;
    expect(DEX_CHAIN_TOKENS.sol[0].price).toBeNull();
  });

  it('setLiveDefuseTokens 原地回填价格，并通过 findTokenByAssetId 立即生效', () => {
    const before = UNIFIED_CORE_TOKENS.map((t) => t.price);
    try {
      setLiveDefuseTokens([
        { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', price: 3.21, priceUpdatedAt: 'T1' },
        { assetId: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', blockchain: 'eth', price: 1 }
      ]);
      expect(findTokenByAssetId('nep141:wrap.near').price).toBe(3.21);
      expect(findTokenByAssetId('nep141:wrap.near').priceUpdatedAt).toBe('T1');
      expect(DEX_CHAIN_TOKENS.eth.find((t) => t.symbol === 'USDC' && t.contractAddress === '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48').price).toBe(1);
    } finally {
      setLiveDefuseTokens([]);
      UNIFIED_CORE_TOKENS.forEach((t, i) => {
        t.price = before[i];
      });
    }
  });
});

describe('兼容层 NearCATokens 只转发引用（数据表只有一份）', () => {
  const legacyPath = path.join(ROOT, 'src', 'app-bundle.js');
  const infraPath = path.join(ROOT, 'src', 'app-bundle.js');
  const built = fs.existsSync(legacyPath) && fs.existsSync(infraPath);

  it.skipIf(!built)('window.NearCATokens 暴露的是 Infra 打包产物的原对象而非副本', () => {
    const legacy = require(legacyPath).tokens;
    const bundle = require(infraPath).infra;
    expect(legacy.UNIFIED_CORE_TOKENS).toBe(bundle.UNIFIED_CORE_TOKENS);
    expect(legacy.DEX_CHAIN_TOKENS).toBe(bundle.DEX_CHAIN_TOKENS);
    expect(legacy.TOKEN_ICON_MAP).toBe(bundle.TOKEN_ICON_MAP);
    expect(legacy.LOCAL_TOKEN_ICON_MAP).toBe(bundle.LOCAL_TOKEN_ICON_MAP);
    expect(legacy.CHAIN_META).toBe(bundle.CHAIN_META);
    expect(legacy.resolveTokenIcon).toBe(bundle.resolveTokenIcon);
    expect(legacy.setLiveDefuseTokens).toBe(bundle.setLiveDefuseTokens);
    expect(legacy.renderTokenIconWithBadge).toBe(bundle.renderTokenIconWithBadge);
    expect(legacy.findTokenByAssetId).toBe(bundle.findTokenByAssetId);
  });

  it.skipIf(!built)('兼容层改价对旧消费者引用的同一对象可见', () => {
    const legacy = require(legacyPath);
    const same = legacy.UNIFIED_CORE_TOKENS.find((t) => t.assetId === 'nep141:wrap.near');
    try {
      legacy.setLiveDefuseTokens([
        { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', price: 9.99 }
      ]);
      expect(same.price).toBe(9.99);
    } finally {
      legacy.setLiveDefuseTokens([]);
    }
  });
});
