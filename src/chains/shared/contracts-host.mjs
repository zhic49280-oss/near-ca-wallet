// Chains 层 · 旧分片 chain-contracts 的完整宿主编排（供 Node/测试同步初始化 9 个宿主）。
// 浏览器首屏走 ./contracts-host-boot.mjs，由各懒加载功能包按需挂载 refdex / staking / storage。
import { createBootContractsHosts, attachContractsSubHosts } from './contracts-host-boot.mjs';
import { createNearRefDexContractsHost } from '../near/refdex-contracts-host.mjs';
import { createNearStakingContractsHost } from '../near/staking-contracts-host.mjs';
import { createNearStorageContractsHost } from '../near/storage-contracts-host.mjs';
import * as stakingPoolsModule from '../../infra/staking-pools.mjs';

/**
 * 同步组装全部 9 个 contracts 宿主（包含 refdex / staking / storage 与 stakingPoolsModule）。
 * @param {{root:object, getInfra:Function, getChainsShared:Function,
 *          requireLegacyModule?:Function, consts?:object, getApi?:Function}} opts
 */
export function createContractsHosts(opts = {}) {
  const hosts = createBootContractsHosts({ ...opts, stakingPoolsModule: (opts && opts.stakingPoolsModule) || stakingPoolsModule });
  return attachContractsSubHosts(hosts, {
    refdex: createNearRefDexContractsHost,
    staking: createNearStakingContractsHost,
    storage: createNearStorageContractsHost
  }, {
    consts: opts.consts || {},
    stakingPoolsModule: (opts && opts.stakingPoolsModule) || stakingPoolsModule
  });
}

export { createBootContractsHosts, attachContractsSubHosts };
