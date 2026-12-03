// Infra 层 · 质押/理财池静态表（唯一数据源）。
// 依赖规则：纯数据 + 纯查表，不依赖任何上层、不做 I/O、不读全局、不做国际化。
// 字段语义（apy/rate/tvlText/stakersCount）由指标抓取层在运行期回填；缺值一律 null（UI 显示 `--`），绝不写 0。

import { NEAR_STAKING_POOLS } from './staking-pools-near.mjs';
import { MULTICHAIN_STAKING_POOLS } from './staking-pools-evm-sol.mjs';

export * from './staking-pool-icons.mjs';

export const STAKING_POOLS = [
  ...NEAR_STAKING_POOLS,
  ...MULTICHAIN_STAKING_POOLS
];

/** 池别名表：旧入口（UI 选择值 / 历史 id）→ 规范池 id。 */
export const STAKING_POOL_ALIASES = Object.freeze({
  near: 'metapool_stnear',
  metapool: 'metapool_stnear',
  'meta-pool': 'metapool_stnear',
  stnear: 'metapool_stnear',
  jito: 'jito_sol',
  sol: 'jito_sol',
  jitosol: 'jito_sol',
  lido: 'lido_steth',
  eth: 'lido_steth',
  steth: 'lido_steth'
});

/**
 * 按 id / 别名 / legacyIds 查池；未命中返回 null（不返回占位池）。
 * 别名大小写不敏感，输入两侧空白忽略。
 */
export function findStakingPool(poolId, pools = STAKING_POOLS) {
  const key = String(poolId === undefined || poolId === null ? '' : poolId).toLowerCase().trim();
  if (!key) return null;
  const list = Array.isArray(pools) ? pools : [];
  const aliasId = STAKING_POOL_ALIASES[key];
  if (aliasId) return list.find((p) => p && p.id === aliasId) || null;
  return list.find((p) => p && (p.id === key || (Array.isArray(p.legacyIds) && p.legacyIds.includes(key)))) || null;
}

/** 池 id 列表（保持表内顺序），供 UI/测试核对覆盖面。 */
export function listStakingPoolIds(pools = STAKING_POOLS) {
  return (Array.isArray(pools) ? pools : []).map((p) => (p && p.id) || null).filter(Boolean);
}
