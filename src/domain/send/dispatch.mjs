// Domain 层 · Send 链上转账路由（Domain → ChainAdapter）
// 过渡期：具体链仍由 legacy contracts adapter 执行；Domain 只负责选择适配器与统一参数。

import { assertChainAdapter, createLegacyContractsAdapters, EVM_CHAIN_KEYS } from '../../chains/index.mjs';
import { createSolanaTransferHandlers } from './solana-transfer.mjs';

function adapterKeyForAsset(asset) {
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
} = {}) {
  if (!asset || !adapters || typeof adapters !== 'object') return null;
  const key = adapterKeyForAsset(asset);
  const adapter = adapters[key];
  if (!adapter) return null;
  assertChainAdapter(adapter, key);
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
export async function dispatchSendOnChain({ contracts, ...params } = {}) {
  // Solana 真实构建/签名/广播已搬进 Domain + Chains；缺 RPC 能力时处理器为 null，适配器回退旧实现。
  const adapters = createLegacyContractsAdapters(contracts, { solana: createSolanaTransferHandlers({ contracts }) });
  return dispatchSendWithAdapters({ ...params, adapters });
}
