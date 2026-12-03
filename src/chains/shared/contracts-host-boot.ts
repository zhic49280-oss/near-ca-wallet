// Chains 层 · 首屏最小 Contracts 宿主编排（仅装配 solana / evm / bitcoin / pearl / near / gas；
// refdex / staking / storage 子宿主随 Swap / Earn / Limit / Hub-Tools 功能包延迟挂载）。
import { createContractsRuntime } from './contracts-runtime.ts';
import { createSolanaContractsHost } from '../solana/contracts-host.mjs';
import { createEvmContractsHost } from '../evm/contracts-host.mjs';
import { createBitcoinContractsHost } from '../bitcoin/contracts-host.mjs';
import { createPearlContractsHost } from '../pearl/contracts-host.mjs';
import { createNearContractsHost } from '../near/contracts-host.mjs';
import { createGasContractsHost } from './gas-contracts-host.mjs';
import type {
  ContractsHostFactory,
  ContractsHostOptions,
  ContractsHosts,
  HostNamespace,
  SubHostExtra
} from './contracts.ts';

/** 首屏不装配、留给功能包延迟挂载的 sub-host。 */
const DEFERRED_KEYS = ['refdex', 'staking', 'storage'] as const;

/** addHost 可写入的宿主槽位（首屏 6 个 + 延迟 3 个）。 */
type HostKey = 'solana' | 'evm' | 'bitcoin' | 'pearl' | 'near' | 'gas' | (typeof DEFERRED_KEYS)[number];

function addHost(hosts: ContractsHosts, key: HostKey, factory: ContractsHostFactory, opts: ContractsHostOptions): HostNamespace {
  const host = factory({ rt: hosts.rt, consts: opts.consts || {} }, hosts.peers);
  hosts[key] = host;
  Object.assign(hosts.peers, host);
  return host;
}

/**
 * 组装首屏必需的 chains contracts 宿主，并预留 refdex / staking / storage 延迟槽位。
 * 注意 `gas` 放最后，使其 `peers` 能引用前面各链宿主（含延迟挂载后填入 peers 的方法）。
 */
export function createBootContractsHosts(opts: ContractsHostOptions = {}): ContractsHosts {
  const peers: HostNamespace = Object.create(null);
  const rt = createContractsRuntime(opts, peers);
  // 与迁移前的 rt.api = ... 等价（契约对象允许附加 api 指针，供旧出口读取）。
  Object.assign(rt, { api: typeof opts.getApi === 'function' ? opts.getApi() : null });
  const hosts = {} as ContractsHosts;
  hosts.rt = rt;
  hosts.peers = peers;
  hosts._consts = opts.consts || {};
  hosts._attached = Object.create(null);
  for (const key of DEFERRED_KEYS) hosts[key] = Object.create(null);

  addHost(hosts, 'solana', createSolanaContractsHost as unknown as ContractsHostFactory, opts);
  addHost(hosts, 'evm', createEvmContractsHost as unknown as ContractsHostFactory, opts);
  addHost(hosts, 'bitcoin', createBitcoinContractsHost as unknown as ContractsHostFactory, opts);
  addHost(hosts, 'pearl', createPearlContractsHost as unknown as ContractsHostFactory, opts);
  addHost(hosts, 'near', createNearContractsHost as unknown as ContractsHostFactory, opts);
  // viewNearContractCall 现已在 near 宿主提供；写入 peers 供 gas/staking/storage 调用。
  if (hosts.near && typeof hosts.near.viewNearContractCall === 'function') {
    hosts.refdex.viewNearContractCall = hosts.near.viewNearContractCall;
  }
  addHost(hosts, 'gas', createGasContractsHost as unknown as ContractsHostFactory, opts);
  return hosts;
}

/**
 * 延迟或同步挂载可选 sub-host（refdex / staking / storage）及可选 stakingPoolsModule（幂等）。
 */
export function attachContractsSubHosts(
  hosts: ContractsHosts,
  subFactories: Record<string, ContractsHostFactory> = {},
  extra: SubHostExtra = {}
): ContractsHosts {
  if (!hosts || typeof hosts !== 'object') return hosts;
  if (extra && extra.stakingPoolsModule && hosts.rt && typeof hosts.rt.setStakingPoolsModule === 'function') {
    hosts.rt.setStakingPoolsModule(extra.stakingPoolsModule);
  }
  const consts = (extra && extra.consts) || hosts._consts || {};
  for (const key of ['refdex', 'staking', 'storage'] as HostKey[]) {
    const factory = subFactories && subFactories[key];
    if (typeof factory !== 'function') continue;
    if (hosts._attached && hosts._attached[key]) continue;
    addHost(hosts, key, factory, { consts });
    if (hosts._attached) hosts._attached[key] = true;
  }
  return hosts;
}
