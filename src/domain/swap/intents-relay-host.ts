// Domain 层 · 旧分片 src/parts/near-intents/080 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as relayDomainModule from './relay.ts';
import * as relayExecDomainModule from './relay-exec.ts';

import type { HostBag, HostFn } from './intents-host-types.ts';

/** relay Domain 命名空间（成员按运行期真实形状收窄）。 */
type RelayDomainBag = Record<string, HostFn>;

export function createIntentsRelayHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, requireNearIntentsClient, getCryptoEngine, getContractsEngine, getContractsHelper, t, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals } = rt;
  const { consts } = opts || {};
  const { ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM } = consts || {};
  const quoteBestNearPairSwap = (...args: unknown[]) => peers.quoteBestNearPairSwap(...args);
  const quoteIntentSwapOrWithdraw = (...args: unknown[]) => peers.quoteIntentSwapOrWithdraw(...args);
  const quoteCompositePrlSwap = (...args: unknown[]) => peers.quoteCompositePrlSwap(...args);
  const quoteRelayBridge = (...args: unknown[]) => peers.quoteRelayBridge(...args);
  const quoteLifiBridge = (...args: unknown[]) => peers.quoteLifiBridge(...args);
  const quoteSmartHubRoute = (...args: unknown[]) => peers.quoteSmartHubRoute(...args);
  const getOneClickService = (...args: unknown[]) => peers.getOneClickService(...args);
  const warnOneClickInfraFallback = (...args: unknown[]) => peers.warnOneClickInfraFallback(...args);
  const resolveOneClickAssetId = (...args: unknown[]) => peers.resolveOneClickAssetId(...args);
  const quoteNearcomConfidentialSwap = (...args: unknown[]) => peers.quoteNearcomConfidentialSwap(...args);
    // 跨链中继薄 delegate（决策在 src/domain/swap/relay.ts & relay-exec.ts，编排在 intents-relay-client.ts）。
    let _relayDomainCache: RelayDomainBag | null | undefined;
    const _relayDomainWarned: Record<string, unknown> = {};
    const _relayCooldownState = { until: 0 };
    const _relayDeduperState = { deduper: null };

    function getRelayDomain(): RelayDomainBag | null {
      if (_relayDomainCache) return _relayDomainCache;
      const mod = relayDomainModule as unknown as RelayDomainBag;
      return mod && typeof mod.selectRelayQuote === 'function' ? (_relayDomainCache = mod) : null;
    }

    function warnRelayDomainFallback(feature: string): void {
      if (_relayDomainWarned[feature]) return;
      _relayDomainWarned[feature] = true;
      console.warn(`[relay] Domain ${feature} unavailable; using legacy path`);
    }

    function getRelayExecDomain(): RelayDomainBag | null {
      const domain = getRelayDomain();
      if (domain && typeof domain.classifyLegacyRelayRoute === 'function' && typeof domain.normalizeArcAssetContract === 'function') return domain;
      const mod = relayExecDomainModule as unknown as RelayDomainBag;
      if (mod && typeof mod.classifyLegacyRelayRoute === 'function') return mod;
      warnRelayDomainFallback('relayExec');
      return null;
    }

    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;

    function _execQuoteCrossChainWithDexRelay(params: Record<string, unknown> = {}) {
      return requireClient('execQuoteCrossChainWithDexRelayClient', './domain/swap/intents-relay-client.ts').execQuoteCrossChainWithDexRelayClient(params, {
        relayDomain: getRelayDomain(),
        warnFallback: warnRelayDomainFallback,
        legacyQuote: quoteCrossChainWithDexRelayLegacy,
        quoteSmartHubRoute,
        quoteNearcomConfidentialSwap,
        resolveOneClickAssetId,
        translate: t
      });
    }

    function quoteCrossChainWithDexRelayLegacy(params: Record<string, unknown> = {}) {
      return requireClient('quoteCrossChainWithDexRelayLegacyClient', './domain/swap/intents-relay-client.ts').quoteCrossChainWithDexRelayLegacyClient(params, {
        execDomain: getRelayExecDomain(),
        contracts: getContractsHelper(),
        resolveOneClickAssetId,
        resolveTokenDecimals,
        fromBaseUnits,
        quoteBestNearPairSwap,
        quoteIntentSwapOrWithdraw,
        quoteCompositePrlSwap,
        quoteRelayBridge,
        quoteLifiBridge,
        arcBridgeEvmChains: ARC_BRIDGE_EVM_CHAINS,
        arcUsdcContract: ARC_USDC_CONTRACT,
        baseUsdc1ClickId: BASE_USDC_1CLICK_ID,
        baseUsdcEvm: BASE_USDC_EVM,
        translate: t
      });
    }

    function signAndPublishNep413Intent(params: Record<string, unknown> = {}) {
      return requireClient('signAndPublishNep413IntentClient', './domain/swap/intents-relay-publish.mjs').signAndPublishNep413IntentClient(params, {
        relayDomain: getRelayDomain(),
        warnFallback: warnRelayDomainFallback,
        getCryptoEngine,
        getContractsEngine,
        fetchJson: fetchJsonWithTimeout,
        solverRelayUrl: SOLVER_RELAY_URL,
        intentsContractId: INTENTS_CONTRACT_ID,
        cooldownState: _relayCooldownState,
        translate: t
      });
    }

    function fetchSwapOrderStatus(depositAddress: unknown) {
      return requireClient('fetchSwapOrderStatusClient', './domain/swap/intents-relay-publish.mjs').fetchSwapOrderStatusClient(depositAddress, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        relayDomain: getRelayDomain(),
        translate: t
      });
    }

    function submitExternalDepositTxHash(params: Record<string, unknown> = {}) {
      return requireClient('submitExternalDepositTxHashClient', './domain/swap/intents-relay-publish.mjs').submitExternalDepositTxHashClient(params, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        relayDomain: getRelayDomain(),
        deduperState: _relayDeduperState,
        translate: t
      });
    }
  return { ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM, _relayDomainWarned, _relayCooldownState, _relayDeduperState, getRelayDomain, warnRelayDomainFallback, getRelayExecDomain, _execQuoteCrossChainWithDexRelay, quoteCrossChainWithDexRelayLegacy, signAndPublishNep413Intent, fetchSwapOrderStatus, submitExternalDepositTxHash };
}
