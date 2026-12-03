// Chains 层 · 旧分片 chain-contracts 的完整宿主编排（供 Node/测试同步初始化 9 个宿主）。
// 浏览器首屏走 ./contracts-host-boot.ts，由各懒加载功能包按需挂载 refdex / staking / storage。
import { createBootContractsHosts, attachContractsSubHosts } from './contracts-host-boot.ts';
import { createNearRefDexContractsHost } from '../near/refdex-contracts-host.mjs';
import { createNearStakingContractsHost } from '../near/staking-contracts-host.mjs';
import { createNearStorageContractsHost } from '../near/storage-contracts-host.mjs';
import * as stakingPoolsModule from '../../infra/staking-pools.mjs';
import type { ContractsHostFactory, ContractsHostOptions, ContractsHosts, StakingPool } from './contracts.ts';

/** stakingPoolsModule 的唯一实现在 Infra（只读同一数组，禁止复制表）。 */
const INFRA_STAKING_POOLS = stakingPoolsModule as unknown as { STAKING_POOLS: StakingPool[] };

/**
 * 同步组装全部 9 个 contracts 宿主（包含 refdex / staking / storage 与 stakingPoolsModule）。
 */
export function createContractsHosts(opts: ContractsHostOptions = {}): ContractsHosts {
  const stakingPools = (opts && opts.stakingPoolsModule) || INFRA_STAKING_POOLS;
  const hosts = createBootContractsHosts({ ...opts, stakingPoolsModule: stakingPools });
  return attachContractsSubHosts(hosts, {
    refdex: createNearRefDexContractsHost as unknown as ContractsHostFactory,
    staking: createNearStakingContractsHost as unknown as ContractsHostFactory,
    storage: createNearStorageContractsHost as unknown as ContractsHostFactory
  }, {
    consts: opts.consts || {},
    stakingPoolsModule: stakingPools
  });
}

export { createBootContractsHosts, attachContractsSubHosts };
