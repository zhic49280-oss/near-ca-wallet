// Chains 层 · 旧分片 chain-contracts 的宿主编排（C-SHELL 收口）。
// 依赖规则：只组装 chains 内部宿主；所有宿主能力由 opts（旧分片壳注入）提供，不 import UI/Domain。
// 删除 src/parts 后：保留 runtime + 各 *-contracts-host.mjs 即为唯一实现，本文件只负责依赖顺序。
import { createContractsRuntime } from './contracts-runtime.mjs';
import { createSolanaContractsHost } from '../solana/contracts-host.mjs';
import { createEvmContractsHost } from '../evm/contracts-host.mjs';
import { createBitcoinContractsHost } from '../bitcoin/contracts-host.mjs';
import { createPearlContractsHost } from '../pearl/contracts-host.mjs';
import { createNearContractsHost } from '../near/contracts-host.mjs';
import { createNearRefDexContractsHost } from '../near/refdex-contracts-host.mjs';
import { createNearStakingContractsHost } from '../near/staking-contracts-host.mjs';
import { createNearStorageContractsHost } from '../near/storage-contracts-host.mjs';
import { createGasContractsHost } from './gas-contracts-host.mjs';

/**
 * 组装旧分片需要的全部 contracts 宿主。
 * 顺序即依赖顺序：后面的宿主只通过 peers 引用前面宿主（peers 由本函数逐步填充，调用期解析）。
 * @param {{root:object, safeRequire:Function, getInfra:Function, getChainsShared:Function,
 *          requireLegacyModule?:Function, consts?:object, getApi?:Function}} opts
 */
export function createContractsHosts(opts = {}) {
  const peers = Object.create(null);
  const rt = createContractsRuntime(opts, peers);
  rt.api = typeof opts.getApi === 'function' ? opts.getApi() : null;
  const hosts = { rt, peers };
  const add = (key, factory) => {
    const host = factory({ rt, consts: opts.consts || {} }, peers);
    hosts[key] = host;
    Object.assign(peers, host);
    return host;
  };
  add('solana', createSolanaContractsHost);
  add('evm', createEvmContractsHost);
  add('bitcoin', createBitcoinContractsHost);
  add('pearl', createPearlContractsHost);
  add('near', createNearContractsHost);
  add('refdex', createNearRefDexContractsHost);
  add('staking', createNearStakingContractsHost);
  add('storage', createNearStorageContractsHost);
  add('gas', createGasContractsHost);
  return hosts;
}
