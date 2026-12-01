// Infra 层 · NEAR 代币目录（src/infra/token-catalog.mjs）真实行为测试。
// 精度表 / 图标回退规则 / 记录归一全部用已知答案对照；不读源码文本。
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_NEAR_NEP141_CONTRACTS,
  DEAD_ONECLICK_SYMBOL_REGEX,
  EVM_NATIVE_SENTINEL_LOWER,
  NEAR_ASSET_DECIMALS,
  SOL_DEXSCREENER_MINTS,
  isExcludedAutoNearContract,
  isRejectedNearFtIcon,
  mergeNearFtIconResults,
  normalizeNep141ContractsInput,
  normalizeTokenRecord,
  planNearFtIconLookups
} from '../../src/infra/token-catalog.mjs';

const USDC_NEAR = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';

describe('代币精度表（已知答案）', () => {
  it('默认 NEP-141 精度表与链上真实精度一致', () => {
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['prl.omft.near']).toBe(8);
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['qtc.omft.near']).toBe(12);
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['usdt.tether-token.near']).toBe(6);
    expect(DEFAULT_NEAR_NEP141_CONTRACTS[USDC_NEAR]).toBe(6);
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['lst.rhealab.near']).toBe(24);
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['token.rhealab.near']).toBe(18);
    expect(Object.keys(DEFAULT_NEAR_NEP141_CONTRACTS)).toHaveLength(14);
  });

  it('资产 ID 精度表覆盖 wrap/PRL/QTC/USDC 的两种写法', () => {
    expect(NEAR_ASSET_DECIMALS['nep141:wrap.near']).toBe(24);
    expect(NEAR_ASSET_DECIMALS['nep141:prl.omft.near']).toBe(8);
    expect(NEAR_ASSET_DECIMALS['1cs_v1:near:nep141:prl.omft.near']).toBe(8);
    expect(NEAR_ASSET_DECIMALS['nep141:qtc.omft.near']).toBe(12);
    expect(NEAR_ASSET_DECIMALS['1cs_v1:near:nep141:qtc.omft.near']).toBe(12);
    expect(NEAR_ASSET_DECIMALS[`nep141:${USDC_NEAR}`]).toBe(6);
    expect(NEAR_ASSET_DECIMALS['nep141:usdt.tether-token.near']).toBe(6);
  });

  it('其余常量是稳定只读数据', () => {
    expect(EVM_NATIVE_SENTINEL_LOWER).toBe('0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');
    expect(SOL_DEXSCREENER_MINTS).toHaveLength(19);
    expect(SOL_DEXSCREENER_MINTS[0]).toBe('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    expect(DEAD_ONECLICK_SYMBOL_REGEX.test('FOGO')).toBe(true);
    expect(DEAD_ONECLICK_SYMBOL_REGEX.test('WNEAR')).toBe(false);
  });
});

describe('合约清单归一（旧行为等价）', () => {
  it('null/undefined 返回默认表副本（新对象，不是同一引用）', () => {
    const copy = normalizeNep141ContractsInput(null);
    expect(copy).toEqual({ ...DEFAULT_NEAR_NEP141_CONTRACTS });
    expect(copy).not.toBe(DEFAULT_NEAR_NEP141_CONTRACTS);
    copy['prl.omft.near'] = 99;
    expect(DEFAULT_NEAR_NEP141_CONTRACTS['prl.omft.near']).toBe(8);
  });

  it('数组入参：已知合约用默认表，未知合约交给注入的 decimals 解析器', () => {
    const asked = [];
    const map = normalizeNep141ContractsInput(['prl.omft.near', 'unknown.near', { contractId: 'custom.near', decimals: 7 }], (assetId) => {
      asked.push(assetId);
      return 9;
    });
    expect(map).toEqual({ 'prl.omft.near': 8, 'unknown.near': 9, 'custom.near': 7 });
    expect(asked).toEqual(['nep141:unknown.near']); // 已知合约不再问解析器
  });

  it('对象入参：字符串值是“别名 -> 合约”，数字值是“合约 -> 精度”', () => {
    const alias = normalizeNep141ContractsInput({ PRL: 'prl.omft.near', QTC: ' qtc.omft.near ' }, () => 18);
    expect(alias).toEqual({ 'prl.omft.near': 8, 'qtc.omft.near': 12 });

    const direct = normalizeNep141ContractsInput({ 'a.near': 7, 'b.near': 8, 'c.near': null, '': 1 }, () => 18);
    expect(direct).toEqual({ 'a.near': 7, 'b.near': 8, 'c.near': 18 });
  });
});

describe('自动发现代币的排除规则', () => {
  it('旧合约 / 测试网 / LP / 质押凭证被排除，正常代币不被排除', () => {
    expect(isExcludedAutoNearContract('')).toBe(true);
    expect(isExcludedAutoNearContract('aa-harvest-moon.near')).toBe(true);
    expect(isExcludedAutoNearContract('TOKEN-DEPRECATED.near')).toBe(true);
    expect(isExcludedAutoNearContract('testnebula.near')).toBe(true);
    expect(isExcludedAutoNearContract('lp-1234.near')).toBe(true);
    expect(isExcludedAutoNearContract('farm-x.near')).toBe(true);
    expect(isExcludedAutoNearContract('lockup.near')).toBe(true);
    expect(isExcludedAutoNearContract('shadow.near')).toBe(true);
    expect(isExcludedAutoNearContract('prl.omft.near')).toBe(false);
    expect(isExcludedAutoNearContract('lst.rhealab.near')).toBe(false);
  });
});

describe('图标回退规则', () => {
  it('空 / 1x1 占位 gif / 已知死链都被拒绝，正常 https 图标通过', () => {
    expect(isRejectedNearFtIcon('')).toBe(true);
    expect(isRejectedNearFtIcon(null)).toBe(true);
    expect(isRejectedNearFtIcon('data:image/png;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAA')).toBe(true);
    expect(isRejectedNearFtIcon('https://ref-new-1.s3.amazonaws.com/abc.png')).toBe(true);
    expect(isRejectedNearFtIcon('https://assets.example.com/orhea.png')).toBe(false);
  });

  it('规划去重：同一合约（大小写不敏感）只查一次，缓存命中直接进 bySymbol 回退，顺序稳定', () => {
    const cache = new Map([['lst.rhealab.near', 'https://cached/lst.png']]);
    const plan = planNearFtIconLookups([
      { contractAddress: 'oToken.rhealab.near', symbol: '$ORHEA' },
      { contractAddress: 'OTOKEN.rhealab.near', symbol: 'oRHEA' }, // 同合约，大小写不同 → 去重
      { contractAddress: 'lst.rhealab.near', symbol: 'LST' }, // 缓存命中
      { contractAddress: 'wrap.near', symbol: 'NEAR' }, // 跳过表
      { symbol: 'NOADDR' },
      { contractAddress: 'token.rhealab.near', symbol: 'RHEA' }
    ], { cachedIcons: cache });

    expect(plan.pending.map((p) => p.cid)).toEqual(['oToken.rhealab.near', 'token.rhealab.near']);
    expect(plan.byContract['lst.rhealab.near']).toBe('https://cached/lst.png');
    expect(plan.bySymbol.LST).toBe('https://cached/lst.png');
    expect(plan.bySymbol.ORHEA).toBeUndefined(); // 待查项还没结果，不能伪造
  });

  it('待查列表上限 24 个', () => {
    const tokens = Array.from({ length: 30 }, (_, i) => ({ contractAddress: `t${i}.near`, symbol: `T${i}` }));
    const plan = planNearFtIconLookups(tokens);
    expect(plan.pending).toHaveLength(24);
    expect(plan.pending[23].cid).toBe('t23.near');
  });

  it('合并结果：按合约写入，同符号只保留第一个图标', () => {
    const plan = planNearFtIconLookups([{ contractAddress: 'a.near', symbol: 'A' }, { contractAddress: 'b.near', symbol: 'A' }]);
    const merged = mergeNearFtIconResults(plan, [
      { cidLower: 'a.near', symUpper: 'A', icon: 'https://x/a.png' },
      { cidLower: 'b.near', symUpper: 'A', icon: 'https://x/b.png' },
      { cidLower: 'c.near', symUpper: '', icon: '' } // 无图标不写入
    ]);
    expect(merged.byContract).toEqual({ 'a.near': 'https://x/a.png', 'b.near': 'https://x/b.png' });
    expect(merged.bySymbol).toEqual({ A: 'https://x/a.png' });
  });
});

describe('代币记录归一', () => {
  it('符号/名称兜底、精度兜底 18、非法价格归 null', () => {
    expect(normalizeTokenRecord({ assetId: 'nep141:wrap.near', blockchain: 'near', decimals: '24', price: '1.5', symbol: 'NEAR' }, { networkLabels: { near: 'NEAR Protocol' } })).toEqual({
      symbol: 'NEAR',
      name: 'NEAR',
      blockchain: 'near',
      assetId: 'nep141:wrap.near',
      decimals: 24,
      contractAddress: null,
      coingeckoId: null,
      price: 1.5,
      priceUpdatedAt: null,
      networkName: 'NEAR Protocol'
    });

    const fallback = normalizeTokenRecord({ blockchain: 'zzz', price: 0 });
    expect(fallback.symbol).toBe('TOKEN');
    expect(fallback.name).toBe('Token');
    expect(fallback.decimals).toBe(18);
    expect(fallback.price).toBeNull();
    expect(fallback.networkName).toBe('ZZZ');
  });

  it('Hyperliquid spot / HyperEVM 分开标注', () => {
    expect(normalizeTokenRecord({ blockchain: 'hypercore', assetId: 'nep245:v2:hip1:1' }, { networkLabels: { hypercore: 'Hyperliquid' } }).networkName)
      .toBe('Hyperliquid (Spot)');
    expect(normalizeTokenRecord({ blockchain: 'hypercore', assetId: 'nep141:hypercore:erc20:0x1' }, { networkLabels: { hypercore: 'Hyperliquid' } }).networkName)
      .toBe('Hyperliquid (HyperEVM)');
    expect(normalizeTokenRecord({ blockchain: 'hypercore', assetId: 'x' }, { networkLabels: { hypercore: 'Hyperliquid' } }).networkName)
      .toBe('Hyperliquid');
  });
});
