// Chains 层 · EVM 链注册表（纯数据 + 纯函数）：chainId / RPC 节点 / 浏览器 URL / 聚合器 slug / gas 预留。
// 依赖规则：不 import UI / Domain / 旧全局，不持有任何交易、签名或 RPC 状态。
// 旧分片 000-config-evm-chains 的 EVM_CHAINS 字面量已删除，只保留 lazy 代理读取本表（浏览器经
// globalThis.NearCAExecution.evm、Node 旧测试经 运行期 require 拿到同一份数据），禁止出现第二份链表。
// Multicall3 地址等合约常量在 ./multicall.ts，本模块只管「链」这一维。
import { findEvmChainKeyByChainId as findChainKeyByChainId } from './chain-config.ts';

/** 注册表单条链（冻结后的形状）。 */
export interface EvmChainEntry {
  chainId: number;
  name: string;
  symbol: string;
  rpc: string;
  rpcs: readonly string[];
  supportsMulticall3: boolean;
  kyber: string;
  openOcean?: string | null;
  explorer: string;
  gasReserve: number;
}

function chain(entry: EvmChainEntry): EvmChainEntry {
  return Object.freeze({
    ...entry,
    rpcs: Object.freeze([...entry.rpcs]),
    supportsMulticall3: entry.supportsMulticall3 !== false
  });
}

export const EVM_CHAINS: Readonly<Record<string, EvmChainEntry>> = Object.freeze({
  eth: chain({
    chainId: 1,
    name: 'Ethereum',
    symbol: 'ETH',
    rpc: 'https://ethereum-rpc.publicnode.com',
    rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://rpc.flashbots.net'],
    supportsMulticall3: true,
    kyber: 'ethereum',
    openOcean: null,
    explorer: 'https://etherscan.io/tx/',
    gasReserve: 0.0015
  }),
  base: chain({
    chainId: 8453,
    name: 'Base',
    symbol: 'ETH',
    rpc: 'https://mainnet.base.org',
    rpcs: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com', 'https://base.drpc.org'],
    supportsMulticall3: true,
    kyber: 'base',
    openOcean: null,
    explorer: 'https://basescan.org/tx/',
    gasReserve: 0.0002
  }),
  arb: chain({
    chainId: 42161,
    name: 'Arbitrum',
    symbol: 'ETH',
    rpc: 'https://arb1.arbitrum.io/rpc',
    rpcs: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org'],
    supportsMulticall3: true,
    kyber: 'arbitrum',
    openOcean: null,
    explorer: 'https://arbiscan.io/tx/',
    gasReserve: 0.0002
  }),
  bsc: chain({
    chainId: 56,
    name: 'BSC',
    symbol: 'BNB',
    rpc: 'https://bsc-rpc.publicnode.com',
    rpcs: [
      'https://bsc-rpc.publicnode.com',
      'https://bsc-dataseed.bnbchain.org',
      'https://bsc-dataseed1.defibit.io',
      'https://bsc-dataseed1.ninicoin.io'
    ],
    supportsMulticall3: true,
    kyber: 'bsc',
    openOcean: null,
    explorer: 'https://bscscan.com/tx/',
    gasReserve: 0.0005
  }),
  op: chain({
    chainId: 10,
    name: 'Optimism',
    symbol: 'ETH',
    rpc: 'https://mainnet.optimism.io',
    rpcs: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com', 'https://optimism.drpc.org'],
    supportsMulticall3: true,
    kyber: 'optimism',
    openOcean: null,
    explorer: 'https://optimistic.etherscan.io/tx/',
    gasReserve: 0.0002
  }),
  pol: chain({
    chainId: 137,
    name: 'Polygon',
    symbol: 'POL',
    rpc: 'https://polygon-bor-rpc.publicnode.com',
    rpcs: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'],
    supportsMulticall3: true,
    kyber: 'polygon',
    openOcean: null,
    explorer: 'https://polygonscan.com/tx/',
    gasReserve: 0.05
  }),
  avax: chain({
    chainId: 43114,
    name: 'Avalanche',
    symbol: 'AVAX',
    rpc: 'https://api.avax.network/ext/bc/C/rpc',
    rpcs: ['https://api.avax.network/ext/bc/C/rpc', 'https://avalanche-c-chain-rpc.publicnode.com'],
    supportsMulticall3: true,
    kyber: 'avalanche',
    openOcean: null,
    explorer: 'https://snowtrace.io/tx/',
    gasReserve: 0.005
  }),
  hype: chain({
    chainId: 999,
    name: 'HyperEVM',
    symbol: 'HYPE',
    rpc: 'https://rpc.hyperliquid.xyz/evm',
    rpcs: ['https://rpc.hyperliquid.xyz/evm'],
    supportsMulticall3: true,
    kyber: 'hyperevm',
    explorer: 'https://purrsec.com/tx/',
    gasReserve: 0.0005
  }),
  hood: chain({
    chainId: 4663,
    name: 'Robinhood',
    symbol: 'ETH',
    rpc: 'https://rpc.mainnet.chain.robinhood.com',
    rpcs: ['https://rpc.mainnet.chain.robinhood.com'],
    supportsMulticall3: false,
    kyber: 'robinhood',
    explorer: 'https://robinhoodchain.blockscout.com/tx/',
    gasReserve: 0.0002
  }),
  arc: chain({
    chainId: 5042,
    name: 'Arc',
    symbol: 'USDC',
    rpc: 'https://rpc.mainnet.arc.io',
    rpcs: ['https://rpc.mainnet.arc.io'],
    supportsMulticall3: false,
    kyber: 'arc',
    openOcean: null,
    explorer: 'https://explorer.arc.io/tx/',
    gasReserve: 0.02
  })
});

/** 注册表里的链键（顺序与旧分片一致，UI 依赖该顺序展示）。 */
export function listEvmChainKeys(): string[] {
  return Object.keys(EVM_CHAINS);
}

/** 取链配置；未知链返回 null（是否报错由调用方决定，本函数不抛错）。 */
export function getEvmChainConfig(chainKey: unknown): EvmChainEntry | null {
  const key = String(chainKey === undefined || chainKey === null ? '' : chainKey).trim().toLowerCase();
  return key && Object.prototype.hasOwnProperty.call(EVM_CHAINS, key) ? EVM_CHAINS[key] : null;
}

/** chainId → 链键（复用 chain-config.ts 的唯一实现，避免再写一份 find 循环）。 */
export function findEvmChainKeyById(chainId: unknown): string | null {
  return findChainKeyByChainId(EVM_CHAINS, chainId);
}

/** 注册表内该链的 Gas 预留（原生币数量）；未知链返回 null（调用方回落到通用表）。 */
export function getEvmChainGasReserve(chainKey: unknown): number | null {
  const cfg = getEvmChainConfig(chainKey);
  return cfg && typeof cfg.gasReserve === 'number' ? cfg.gasReserve : null;
}
