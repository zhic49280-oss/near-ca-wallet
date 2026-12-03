// Chains 层 · EVM 链配置解析与 RPC 端点选择。
// 依赖规则：链配置由调用方注入（旧层 EVM_CHAINS），节点池复用 src/infra/rpc-pool.ts；
// 本模块不 import UI / Domain / 旧全局，也不持有任何交易/签名状态。
import { createRpcPool, shouldCooldownHttpError, type RpcPool, type RpcShouldCooldown } from '../../infra/rpc-pool.ts';
import { EvmTransferError } from './erc20.ts';

/** 注入的链配置（旧层 EVM_CHAINS 单条：只声明本模块真正读取的字段）。 */
export interface EvmChainConfigLike {
  chainId?: number | string;
  symbol?: string;
  explorer?: string;
  rpc?: string;
  rpcs?: string[];
  [field: string]: unknown;
}

/** 解析后的链配置。 */
export interface ResolvedEvmChainConfig {
  key: string;
  chainId: number;
  symbol: string;
  explorer: string;
  cfg: EvmChainConfigLike;
  endpoints: string[];
}

/** 单链 RPC 列表：优先 rpcs[]，退回单条 rpc；空列表返回 []（调用方须显式失败，不得伪造节点）。 */
export function resolveEvmRpcEndpoints(cfg: unknown): string[] {
  if (!cfg || typeof cfg !== 'object') return [];
  const source = cfg as EvmChainConfigLike;
  const list = Array.isArray(source.rpcs) ? source.rpcs.filter((url) => typeof url === 'string' && url.trim()) : [];
  if (list.length > 0) return list.slice();
  return typeof source.rpc === 'string' && source.rpc.trim() ? [source.rpc] : [];
}

/** 取链配置；未知链直接抛确定性错误（不触网、不冷却节点）。 */
export function resolveEvmChainConfig(chains: unknown, chainKey: unknown): ResolvedEvmChainConfig {
  const key = String(chainKey || '').toLowerCase();
  const table = (chains && typeof chains === 'object' ? chains : null) as Record<string, EvmChainConfigLike | undefined> | null;
  const cfg = table ? table[key] : null;
  if (!cfg) throw new EvmTransferError('EVM_UNSUPPORTED_CHAIN', `Unsupported EVM chain: ${chainKey}`);
  const endpoints = resolveEvmRpcEndpoints(cfg);
  if (endpoints.length === 0) {
    throw new EvmTransferError('EVM_RPC_ENDPOINTS_MISSING', `EVM chain ${key} has no RPC endpoint configured`);
  }
  return { key, chainId: Number(cfg.chainId), symbol: cfg.symbol || '', explorer: cfg.explorer || '', cfg, endpoints };
}

/** chainId → 链键（旧层多处用 Object.keys(...).find 手写循环，这里收敛成一处）。 */
export function findEvmChainKeyByChainId(chains: unknown, chainId: unknown): string | null {
  const target = Number(chainId);
  const table = (chains && typeof chains === 'object' ? chains : null) as Record<string, EvmChainConfigLike> | null;
  if (!Number.isFinite(target) || !table) return null;
  for (const key of Object.keys(table)) {
    if (Number(table[key] && table[key].chainId) === target) return key;
  }
  return null;
}

/**
 * 为一条链创建节点池（复用 infra 的冷却/对冲/换节点实现）。
 * cooldownStore 由调用方传入，保证同一进程内多条链共享同一张冷却表。
 */
export function createEvmRpcPoolForChain({
  cfg,
  cooldownStore = null,
  defaultCooldownMs = 90_000,
  shouldCooldown = shouldCooldownHttpError,
  now = () => Date.now()
}: {
  cfg?: unknown;
  cooldownStore?: Record<string, number> | null;
  defaultCooldownMs?: number;
  shouldCooldown?: RpcShouldCooldown;
  now?: () => number;
} = {}): RpcPool {
  if (resolveEvmRpcEndpoints(cfg).length === 0) {
    throw new EvmTransferError('EVM_RPC_ENDPOINTS_MISSING', 'EVM chain has no RPC endpoint configured');
  }
  return createRpcPool({
    endpoints: () => resolveEvmRpcEndpoints(cfg),
    defaultCooldownMs,
    shouldCooldown,
    cooldownStore,
    now
  });
}

/** 多签 / MPC 路径的 chainId 归一：只接受正整数（数字、十进制串、0x 十六进制），其余返回 null。 */
export function normalizeEvmChainId(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? value : null;
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (!raw) return null;
  const parsed = /^0x[0-9a-f]+$/i.test(raw) ? parseInt(raw, 16) : (/^\d+$/.test(raw) ? Number(raw) : NaN);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}
