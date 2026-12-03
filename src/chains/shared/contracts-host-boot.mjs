// Chains 层 · 首屏最小 Contracts 宿主编排（仅装配 solana / evm / bitcoin / pearl / near / gas；
// refdex / staking / storage 子宿主随 Swap / Earn / Limit / Hub-Tools 功能包延迟挂载）。
import { createContractsRuntime } from './contracts-runtime.mjs';
import { createSolanaContractsHost } from '../solana/contracts-host.mjs';
import { createEvmContractsHost } from '../evm/contracts-host.mjs';
import { createBitcoinContractsHost } from '../bitcoin/contracts-host.mjs';
import { createPearlContractsHost } from '../pearl/contracts-host.mjs';
import { createNearContractsHost } from '../near/contracts-host.mjs';
import { createGasContractsHost } from './gas-contracts-host.mjs';

const DEFERRED_KEYS = ['refdex', 'staking', 'storage'];

function addHost(hosts, key, factory, opts) {
  const host = factory({ rt: hosts.rt, consts: opts.consts || {} }, hosts.peers);
  hosts[key] = host;
  Object.assign(hosts.peers, host);
  return host;
}

/**
 * 组装首屏必需的 chains contracts 宿主，并预留 refdex / staking / storage 延迟槽位。
 * 注意 `gas` 放最后，使其 `peers` 能引用前面各链宿主（含延迟挂载后填入 peers 的方法）。
 */
export function createBootContractsHosts(opts = {}) {
  const peers = Object.create(null);
  const rt = createContractsRuntime(opts, peers);
  rt.api = typeof opts.getApi === 'function' ? opts.getApi() : null;
  const hosts = { rt, peers, _consts: opts.consts || {}, _attached: Object.create(null) };
  for (const key of DEFERRED_KEYS) hosts[key] = Object.create(null);

  addHost(hosts, 'solana', createSolanaContractsHost, opts);
  addHost(hosts, 'evm', createEvmContractsHost, opts);
  addHost(hosts, 'bitcoin', createBitcoinContractsHost, opts);
  addHost(hosts, 'pearl', createPearlContractsHost, opts);
  addHost(hosts, 'near', createNearContractsHost, opts);
  // viewNearContractCall 现已在 near 宿主提供；写入 peers 供 gas/staking/storage 调用。
  if (hosts.near && typeof hosts.near.viewNearContractCall === 'function') {
    hosts.refdex.viewNearContractCall = hosts.near.viewNearContractCall;
  }
  addHost(hosts, 'gas', createGasContractsHost, opts);
  return hosts;
}

/**
 * 延迟或同步挂载可选 sub-host（refdex / staking / storage）及可选 stakingPoolsModule（幂等）。
 */
export function attachContractsSubHosts(hosts, subFactories = {}, extra = {}) {
  if (!hosts || typeof hosts !== 'object') return hosts;
  if (extra && extra.stakingPoolsModule && hosts.rt && typeof hosts.rt.setStakingPoolsModule === 'function') {
    hosts.rt.setStakingPoolsModule(extra.stakingPoolsModule);
  }
  const consts = (extra && extra.consts) || hosts._consts || {};
  for (const key of ['refdex', 'staking', 'storage']) {
    const factory = subFactories && subFactories[key];
    if (typeof factory !== 'function') continue;
    if (hosts._attached && hosts._attached[key]) continue;
    addHost(hosts, key, factory, { consts });
    if (hosts._attached) hosts._attached[key] = true;
  }
  return hosts;
}
