// Domain 层 · Send 链上转账路由（Domain → ChainAdapter）
// 过渡期：具体链仍由 legacy contracts adapter 执行；Domain 只负责选择适配器与统一参数。
//
// 类型口径：adapters 由 Chains 层组合（legacy contracts / Solana handlers），
// 这里只声明 Domain 真正调用的 chain + sendTransfer；其余字段原样透传。

import { assertChainAdapter, createLegacyContractsAdapters, EVM_CHAIN_KEYS } from '../../chains/index.mjs';
import { createSolanaTransferHandlers } from './solana-transfer.ts';
import type { SolanaContractsPort } from './solana-transfer.ts';
import type { SendAssetLike } from './preflight.ts';

/** 同链转账参数（各链 adapter 自行读取自己需要的字段）。 */
export interface DispatchTransferArgs {
  asset?: SendAssetLike | null;
  wallet?: unknown;
  toAddress?: string | null;
  exactAmt?: unknown;
  avail?: unknown;
  gasBuf?: unknown;
  gasMeta?: Record<string, unknown>;
  isNativeGas?: boolean;
  [field: string]: unknown;
}

/** 同链转账结果（统一 { txHash, tag, fee, netSent }）。 */
export interface DispatchSendResult {
  txHash?: string;
  tag?: string;
  fee?: number | string | null;
  netSent?: number | null;
  [field: string]: unknown;
}

/** ChainAdapter 最小契约（assertChainAdapter 校验后的形状）。 */
export interface DispatchChainAdapter {
  chain: string;
  sendTransfer: (args: DispatchTransferArgs) => Promise<DispatchSendResult> | DispatchSendResult;
  [field: string]: unknown;
}

/** dispatchSendWithAdapters 入参。 */
export interface DispatchSendWithAdaptersArgs extends DispatchTransferArgs {
  adapters?: Record<string, DispatchChainAdapter> | null;
}

/** dispatchSendOnChain 入参（contracts 为过渡期 legacy 能力包）。 */
export interface DispatchSendOnChainArgs extends DispatchTransferArgs {
  contracts?: SolanaContractsPort | null;
}

const assertAdapter = assertChainAdapter as unknown as (
  adapter: unknown,
  expectedChain?: string
) => DispatchChainAdapter;
const createContractsAdapters = createLegacyContractsAdapters as unknown as (
  contracts: unknown,
  options?: { solana?: unknown }
) => Record<string, DispatchChainAdapter>;

function adapterKeyForAsset(asset: SendAssetLike | null | undefined): string {
  const bc = String((asset && asset.blockchain) || '').toLowerCase();
  return EVM_CHAIN_KEYS.includes(bc) ? 'evm' : bc;
}

/**
 * 用已注入的 adapters 执行同链转账。
 * 返回值统一为 { txHash, tag, fee, netSent }；无适配器返回 null。
 */
export async function dispatchSendWithAdapters({
  asset,
  adapters,
  wallet,
  toAddress,
  exactAmt,
  avail,
  gasBuf,
  gasMeta = {},
  isNativeGas = false
}: DispatchSendWithAdaptersArgs = {}): Promise<DispatchSendResult | null> {
  if (!asset || !adapters || typeof adapters !== 'object') return null;
  const key = adapterKeyForAsset(asset);
  const adapter = adapters[key];
  if (!adapter) return null;
  assertAdapter(adapter, key);
  return adapter.sendTransfer({
    asset,
    wallet,
    toAddress,
    exactAmt,
    avail,
    gasBuf,
    gasMeta: gasMeta || {},
    isNativeGas
  });
}

/** 过渡入口：把 NearCAContracts 包成适配器后路由。 */
export async function dispatchSendOnChain({
  contracts,
  ...params
}: DispatchSendOnChainArgs = {}): Promise<DispatchSendResult | null> {
  // Solana 真实构建/签名/广播已搬进 Domain + Chains；缺 RPC 能力时处理器为 null，适配器回退旧实现。
  const adapters = createContractsAdapters(contracts, { solana: createSolanaTransferHandlers({ contracts }) });
  return dispatchSendWithAdapters({ ...params, adapters });
}
