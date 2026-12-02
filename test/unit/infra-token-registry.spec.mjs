// 真实行为测试：代币注册表出口下沉到 Infra 层（src/infra/tokens/index.mjs）后的契约。
//
// 覆盖：
// 1) 键集合与顺序 = 迁移前 Object.keys(NearCATokens)（18 键，逐字同序）；
// 2) 属性是活绑定 getter：与 infra 同名导出是同一引用，不是快照副本；
// 3) setLiveDefuseTokens 原地回填价格：经注册表读到的对象立即带新价，旧引用（迁移前的消费者）同步可见；
// 4) 已知答案：USDC/NEAR 的精度与链元信息、perps 符号归一。
import { afterEach, describe, expect, it } from 'vitest';
import {
  TOKEN_REGISTRY,
  TOKEN_REGISTRY_KEYS,
  getTokenRegistry
} from '../../src/infra/tokens/index.mjs';
import { findTokenByAssetId as infraFindTokenByAssetId, setLiveDefuseTokens as infraSetLiveDefuseTokens } from '../../src/infra/token-catalog-index.mjs';
import { UNIFIED_CORE_TOKENS } from '../../src/infra/token-catalog-core.mjs';
import { CHAIN_META } from '../../src/infra/token-chains.mjs';

const EXPECTED_KEYS = [
  'TOKEN_ICON_MAP', 'LOCAL_TOKEN_ICON_MAP', 'CHAIN_META', 'UNIFIED_CORE_TOKENS', 'DEX_CHAIN_TOKENS',
  'getChainMeta', 'getSupportedChains', 'getPearlIconSvg', 'getFallbackTokenIconSvg', 'sanitizeImageUrl',
  'registerDynamicTokenIcons', 'setLiveDefuseTokens', 'resolveTokenIcon', 'normalizePerpBaseSymbol',
  'renderTokenIconWithBadge', 'getAllCoreTokens', 'getDexTokensForChain', 'findTokenByAssetId'
];

afterEach(() => {
  infraSetLiveDefuseTokens([]);
});

describe('infra/tokens · 注册表出口', () => {
  it('键集合与顺序与迁移前逐字一致（Object.keys 顺序即对外契约）', () => {
    expect([...TOKEN_REGISTRY_KEYS]).toEqual(EXPECTED_KEYS);
    expect(Object.keys(TOKEN_REGISTRY)).toEqual(EXPECTED_KEYS);
  });

  it('getTokenRegistry() 返回同一个注册表实例（不是每次新建）', () => {
    expect(getTokenRegistry()).toBe(TOKEN_REGISTRY);
  });

  it('每个键转发 infra 同名导出（同一引用，活绑定 getter 而非快照）', () => {
    expect(TOKEN_REGISTRY.findTokenByAssetId).toBe(infraFindTokenByAssetId);
    expect(TOKEN_REGISTRY.setLiveDefuseTokens).toBe(infraSetLiveDefuseTokens);
    expect(TOKEN_REGISTRY.UNIFIED_CORE_TOKENS).toBe(UNIFIED_CORE_TOKENS);
    expect(TOKEN_REGISTRY.CHAIN_META).toBe(CHAIN_META);
    // getter：不能是可写数据属性（写入必须像迁移前一样无效而不是静默改掉 registry）
    const descriptor = Object.getOwnPropertyDescriptor(TOKEN_REGISTRY, 'resolveTokenIcon');
    expect(typeof descriptor.get).toBe('function');
    expect(descriptor.value).toBeUndefined();
  });

  it('已知答案：NEAR/USDC 精度与合约、链元信息短名', () => {
    const near = TOKEN_REGISTRY.findTokenByAssetId('nep141:wrap.near');
    expect(near.symbol).toBe('NEAR');
    expect(near.decimals).toBe(24);

    const usdc = TOKEN_REGISTRY.findTokenByAssetId('nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1');
    expect(usdc.symbol).toBe('USDC');
    expect(usdc.decimals).toBe(6);

    expect(TOKEN_REGISTRY.getChainMeta('near').shortName).toBe('NEAR');
    expect(TOKEN_REGISTRY.normalizePerpBaseSymbol('kPEPE')).toBe('PEPE');
    expect(TOKEN_REGISTRY.getDexTokensForChain('sol').length).toBeGreaterThan(0);
  });
});

describe('infra/tokens · 价格回填对旧引用原地可见', () => {
  it('setLiveDefuseTokens 后注册表与已导出的 UNIFIED_CORE_TOKENS 看到同一个新价格', () => {
    const token = TOKEN_REGISTRY.findTokenByAssetId('nep141:wrap.near');
    const prevPrice = token.price;
    try {
      TOKEN_REGISTRY.setLiveDefuseTokens([{ assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', price: 4.25 }]);
      expect(token.price).toBe(4.25);
      expect(TOKEN_REGISTRY.findTokenByAssetId('nep141:wrap.near').price).toBe(4.25);
      // 迁移前的消费者持有的是同一条 UNIFIED_CORE_TOKENS 数组：必须一起变，不能出现第二份真值。
      expect(UNIFIED_CORE_TOKENS.find((t) => t.assetId === 'nep141:wrap.near').price).toBe(4.25);
    } finally {
      TOKEN_REGISTRY.setLiveDefuseTokens([]);
      token.price = prevPrice;
    }
  });
});
