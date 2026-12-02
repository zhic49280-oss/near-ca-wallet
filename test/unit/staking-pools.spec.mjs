// Infra · 质押/理财池静态表真实行为测试（原 010-staking-pools-data 分片下沉）。
// 断言真实数据与查表结果（21 个池、别名、legacyIds、共享引用），不读源码文本。
import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import {
  STAKING_POOLS,
  STAKING_POOL_ALIASES,
  findStakingPool,
  listStakingPoolIds
} from '../../src/infra/staking-pools.mjs';

const require = createRequire(import.meta.url);
const contracts = require('../../src/app-bundle.js').contracts;
// Node 下 src/infra.js（esbuild 打包产物）与 src/infra/*.mjs（ESM 源）是两个模块实例：
// 旧分片的引用必须指向「打包产物」那一份；ESM 源只用来做数据一致性对照。
const infraBundle = require('../../src/app-bundle.js').infra;

const POOL_IDS = [
  'rhea_rnear', 'rhea_xrhea', 'rhea_orhea_convert', 'metapool_stnear', 'linear_near', 'stader_nearx',
  'burrow_near_wnear', 'burrow_near_usdt', 'jito_sol', 'jupiter_jup', 'jupiter_sol', 'marinade_msol',
  'sanctum_inf', 'lido_steth', 'arc_steak_usdc', 'aave_base_usdc', 'aave_eth_usdc', 'aave_arb_usdc',
  'aave_eth_weth', 'ethena_susde', 'hyper_khype'
];

describe('STAKING_POOLS 静态表', () => {
  it('保持迁移前的 21 个池与顺序（UI 列表顺序不允许漂移）', () => {
    expect(listStakingPoolIds()).toEqual(POOL_IDS);
    expect(STAKING_POOLS).toHaveLength(21);
  });

  it('每个池都有 id / 链 / 图标，且 id 唯一', () => {
    const ids = STAKING_POOLS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const pool of STAKING_POOLS) {
      expect(pool.chain, pool.id).toBeTruthy();
      expect(String(pool.icon), pool.id).toMatch(/^(data:image\/|https:\/\/)/);
      expect(pool.apy).toBeNull();
      expect(pool.rate).toBeNull();
    }
  });

  it('链归属与合约地址是已知答案（新增链必须显式改表）', () => {
    expect(findStakingPool('metapool_stnear')).toMatchObject({ chain: 'near', contract: 'meta-pool.near', decimals: 24 });
    expect(findStakingPool('jito_sol')).toMatchObject({ chain: 'sol', mintOut: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn' });
    expect(findStakingPool('lido_steth')).toMatchObject({ chain: 'eth', contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84' });
    expect(findStakingPool('aave_arb_usdc')).toMatchObject({
      chain: 'arb',
      aTokenAddress: '0x724dc807b04555b71ed48a6896b6f41593b8c637'
    });
    expect(findStakingPool('arc_steak_usdc')).toMatchObject({ isErc4626: true, outDecimals: 18 });
  });
});

describe('findStakingPool 别名与容错', () => {
  it('旧 UI 选择值 → 规范池（大小写/空白不敏感）', () => {
    for (const alias of ['near', 'NEAR', ' metapool ', 'meta-pool', 'stNEAR']) {
      expect(findStakingPool(alias), alias).toBe(findStakingPool('metapool_stnear'));
    }
    for (const alias of ['jito', 'sol', 'JitoSOL']) {
      expect(findStakingPool(alias), alias).toBe(findStakingPool('jito_sol'));
    }
    for (const alias of ['lido', 'eth', 'stETH']) {
      expect(findStakingPool(alias), alias).toBe(findStakingPool('lido_steth'));
    }
    expect(Object.keys(STAKING_POOL_ALIASES)).toHaveLength(10);
  });

  it('legacyIds 兜底命中（表内显式声明的历史 id）', () => {
    expect(findStakingPool('metapool_stnear').legacyIds).toEqual(['near']);
    expect(findStakingPool('jito_sol').legacyIds).toEqual(['jito']);
    expect(findStakingPool('lido_steth').legacyIds).toEqual(['lido']);
  });

  it('未知/空输入返回 null（不返回占位池）', () => {
    for (const bad of [null, undefined, '', '  ', 'nope', 'nearx']) {
      expect(findStakingPool(bad), String(bad)).toBeNull();
    }
    expect(findStakingPool('metapool_stnear', [])).toBeNull();
  });
});

describe('旧分片 010 只做引用转发', () => {
  it('NearCAContracts.STAKING_POOLS 与 Infra 打包产物是同一个数组（指标回填对旧消费者立即可见）', () => {
    expect(contracts.STAKING_POOLS).toBe(infraBundle.STAKING_POOLS);
    const target = contracts.STAKING_POOLS.find((p) => p.id === 'metapool_stnear');
    target.stakersCount = 1234;
    expect(infraBundle.findStakingPool('metapool_stnear').stakersCount).toBe(1234);
    expect(contracts.findStakingPool('metapool_stnear').stakersCount).toBe(1234);
    target.stakersCount = null;
  });

  it('ESM 源与打包产物数据逐项一致（同一份表，无第二份副本漂移）', () => {
    expect(STAKING_POOLS).toStrictEqual(infraBundle.STAKING_POOLS);
    for (const id of POOL_IDS) {
      expect(infraBundle.findStakingPool(id)).toStrictEqual(findStakingPool(id));
    }
    expect(infraBundle.findStakingPool('near').id).toBe(findStakingPool('metapool_stnear').id);
    expect(infraBundle.findStakingPool('nope')).toBeNull();
  });
});
