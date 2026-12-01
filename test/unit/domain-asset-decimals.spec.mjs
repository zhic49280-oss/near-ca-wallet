// 真实行为测试：000-core-utils 的资产精度解析下沉到 Domain（asserts 已知答案表 + 查表优先级）。
// 不读源码字符串：直接调用 resolveKnownAssetDecimals / resolveAssetDecimals 并断言返回值。
import { describe, expect, it, vi } from 'vitest';
import { resolveKnownAssetDecimals, resolveAssetDecimals } from '../../src/domain/swap/amounts.mjs';

const NEAR_USDC = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';

describe('已知资产精度兜底表（唯一实现，逐条已知答案）', () => {
  it.each([
    ['nep141:wrap.near', 24],
    ['near', 24],
    ['NEAR', 24],
    ['nep141:prl.omft.near', 8],
    ['nep141:qtc.omft.near', 12],
    ['nep141:btc.omft.near', 8],
    ['nep141:sol.omft.near', 9],
    ['nep141:eth.omft.near', 18],
    ['nep141:eth.bridge.near', 18],
    ['nep141:usdt.tether-token.near', 6],
    ['nep141:tron-usdt', 6],
    [NEAR_USDC, 6],
    ['nep141:usdc.e', 6],
    ['nep141:arb-usdt', 6]
  ])('%s → %d', (assetId, decimals) => {
    expect(resolveKnownAssetDecimals(assetId)).toBe(decimals);
  });

  it('未知资产返回 null（由调用方给默认值，不在这里猜）', () => {
    expect(resolveKnownAssetDecimals('nep141:unknown.near')).toBeNull();
    expect(resolveKnownAssetDecimals('')).toBeNull();
    expect(resolveKnownAssetDecimals(null)).toBeNull();
  });

  it('NEAR USDC 资产 ID 可由调用方覆盖（与旧分片常量同源）', () => {
    expect(resolveKnownAssetDecimals('nep141:custom-usd', { nearUsdcAssetId: 'nep141:custom-usd' })).toBe(6);
    expect(resolveKnownAssetDecimals('nep141:custom-usd')).toBeNull();
  });
});

describe('精度解析顺序（lookup → 集合 → 缓存 → 兜底表 → 默认值）', () => {
  it('注册表 lookup 优先，且带链提示时原样透传参数', () => {
    const lookup = vi.fn(() => ({ decimals: 7 }));
    expect(resolveAssetDecimals('nep141:x', 'sol', { lookup })).toBe(7);
    expect(lookup).toHaveBeenCalledWith('nep141:x', 'sol');
    const miss = vi.fn(() => null);
    expect(resolveAssetDecimals('nep141:wrap.near', '', { lookup: miss })).toBe(24);
    expect(miss).toHaveBeenCalledWith('nep141:wrap.near');
  });

  it('lookup 返回非数字精度时继续向下查集合', () => {
    const lookup = () => ({ decimals: 'nope' });
    const collections = [[{ assetId: 'nep141:x', blockchain: 'eth', decimals: 9 }]];
    expect(resolveAssetDecimals('nep141:x', 'eth', { lookup, collections })).toBe(9);
  });

  it('集合按链提示过滤：链不匹配的条目不算命中', () => {
    const collections = [[
      { assetId: 'nep141:x', blockchain: 'arc', decimals: 6 },
      { assetId: 'nep141:x', blockchain: 'eth', decimals: 18 }
    ]];
    expect(resolveAssetDecimals('nep141:x', 'eth', { collections })).toBe(18);
    expect(resolveAssetDecimals('nep141:x', 'arc', { collections })).toBe(6);
  });

  it('无链提示时集合里同 ID 的第一条命中即采用', () => {
    const collections = [[{ assetId: 'nep141:x', blockchain: 'arc', decimals: 6 }]];
    expect(resolveAssetDecimals('nep141:x', '', { collections })).toBe(6);
  });

  it('目录缓存（无链过滤）在集合之后生效', () => {
    expect(resolveAssetDecimals('nep141:cached', '', {
      cachedTokens: [{ assetId: 'NEP141:Cached', decimals: 5 }]
    })).toBe(5);
  });

  it('全都查不到时用兜底表，再不行用默认 18', () => {
    expect(resolveAssetDecimals('nep141:prl.omft.near')).toBe(8);
    expect(resolveAssetDecimals('nep141:totally-unknown')).toBe(18);
    expect(resolveAssetDecimals('nep141:totally-unknown', '', { defaultDecimals: 6 })).toBe(6);
  });

  it('ID 大小写不敏感（与旧实现一致）', () => {
    expect(resolveAssetDecimals('NEP141:WRAP.NEAR')).toBe(24);
    const collections = [[{ assetId: 'nep141:Case.Test', decimals: 3 }]];
    expect(resolveAssetDecimals('nep141:case.test', '', { collections })).toBe(3);
  });
});
