// Domain 层 · 旧分片 src/parts/near-intents/060 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts 与全局桥，不 import UI/Domain/旧全局。

import type { HostBag, HostFn } from './intents-host-types.ts';

export function createIntentsBridgeHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { getInfra, DEFAULT_TIMEOUT_MS, requireNearIntentsClient, t, fetchJsonWithTimeout } = rt;
  const { consts } = opts || {};
  const { ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM } = consts || {};
    // 桥接询价薄 delegate（端点与请求/解析在 src/infra/bridges.mjs，编排在 src/domain/swap/intents-bridge-client.ts）。
    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;
    function getBridgeInfra(): Record<string, HostFn> {
      const infra = getInfra() as Record<string, HostFn> | null;
      if (!infra || typeof infra.buildRelayQuoteRequest !== 'function' || typeof infra.buildLifiQuoteRequest !== 'function') {
        throw new Error('Bridge catalog unavailable (src/infra.js missing); run npm run build');
      }
      return infra as Record<string, HostFn>;
    }

    const _bridgeInfraAtLoad = getInfra() || {};
    function quoteRelayBridge(params: Record<string, unknown> = {}) {
      return requireClient('quoteRelayBridgeClient', './domain/swap/intents-bridge-client.ts').quoteRelayBridgeClient(params, {
        getBridgeInfra,
        fetchJson: fetchJsonWithTimeout,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        translate: t
      });
    }

    function quoteLifiBridge(params: Record<string, unknown> = {}) {
      return requireClient('quoteLifiBridgeClient', './domain/swap/intents-bridge-client.ts').quoteLifiBridgeClient(params, {
        getBridgeInfra,
        fetchJson: fetchJsonWithTimeout,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        translate: t
      });
    }
  return { ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM, getBridgeInfra, _bridgeInfraAtLoad, quoteRelayBridge, quoteLifiBridge };
}
