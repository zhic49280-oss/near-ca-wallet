// Domain 层 · 旧分片 src/parts/near-intents/080 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as relayDomainModule from './relay.mjs';
import * as relayExecDomainModule from './relay-exec.mjs';

export function createIntentsRelayHost(opts, peers) {
  const { rt } = opts || {};
  const { SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, requireNearIntentsClient, getCryptoEngine, getContractsEngine, getContractsHelper, t, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals } = rt;
  const { consts } = opts || {};
  const { ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM } = consts || {};
  const quoteBestNearPairSwap = (...args) => peers.quoteBestNearPairSwap(...args);
  const quoteIntentSwapOrWithdraw = (...args) => peers.quoteIntentSwapOrWithdraw(...args);
  const quoteCompositePrlSwap = (...args) => peers.quoteCompositePrlSwap(...args);
  const quoteRelayBridge = (...args) => peers.quoteRelayBridge(...args);
  const quoteLifiBridge = (...args) => peers.quoteLifiBridge(...args);
  const quoteSmartHubRoute = (...args) => peers.quoteSmartHubRoute(...args);
  const getOneClickService = (...args) => peers.getOneClickService(...args);
  const warnOneClickInfraFallback = (...args) => peers.warnOneClickInfraFallback(...args);
  const resolveOneClickAssetId = (...args) => peers.resolveOneClickAssetId(...args);
  const quoteNearcomConfidentialSwap = (...args) => peers.quoteNearcomConfidentialSwap(...args);
    // 跨链中继薄 delegate（决策在 src/domain/swap/relay.mjs & relay-exec.mjs，编排在 intents-relay-client.mjs）。
    let _relayDomainCache;
    const _relayDomainWarned = {};
    const _relayCooldownState = { until: 0 };
    const _relayDeduperState = { deduper: null };

    function getRelayDomain() {
      if (_relayDomainCache) return _relayDomainCache;
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
      if (bridge && typeof bridge.selectRelayQuote === 'function') return (_relayDomainCache = bridge);
      const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
      if (fw && typeof fw.selectRelayQuote === 'function') return (_relayDomainCache = fw);
      const mod = relayDomainModule;
      return mod && typeof mod.selectRelayQuote === 'function' ? (_relayDomainCache = mod) : null;
    }

    function warnRelayDomainFallback(feature) {
      if (_relayDomainWarned[feature]) return;
      _relayDomainWarned[feature] = true;
      console.warn(`[relay] Domain ${feature} unavailable; using legacy path`);
    }

    function getRelayExecDomain() {
      const domain = getRelayDomain();
      if (domain && typeof domain.classifyLegacyRelayRoute === 'function' && typeof domain.normalizeArcAssetContract === 'function') return domain;
      const mod = relayExecDomainModule;
      if (mod && typeof mod.classifyLegacyRelayRoute === 'function') return mod;
      warnRelayDomainFallback('relayExec');
      return null;
    }

    function _execQuoteCrossChainWithDexRelay(params = {}) {
      return requireNearIntentsClient('execQuoteCrossChainWithDexRelayClient', './domain/swap/intents-relay-client.mjs').execQuoteCrossChainWithDexRelayClient(params, {
        relayDomain: getRelayDomain(),
        warnFallback: warnRelayDomainFallback,
        legacyQuote: quoteCrossChainWithDexRelayLegacy,
        quoteSmartHubRoute,
        quoteNearcomConfidentialSwap,
        resolveOneClickAssetId,
        translate: t
      });
    }

    function quoteCrossChainWithDexRelayLegacy(params = {}) {
      return requireNearIntentsClient('quoteCrossChainWithDexRelayLegacyClient', './domain/swap/intents-relay-client.mjs').quoteCrossChainWithDexRelayLegacyClient(params, {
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

    function signAndPublishNep413Intent(params = {}) {
      return requireNearIntentsClient('signAndPublishNep413IntentClient', './domain/swap/intents-relay-publish.mjs').signAndPublishNep413IntentClient(params, {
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

    function fetchSwapOrderStatus(depositAddress) {
      return requireNearIntentsClient('fetchSwapOrderStatusClient', './domain/swap/intents-relay-publish.mjs').fetchSwapOrderStatusClient(depositAddress, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        relayDomain: getRelayDomain(),
        translate: t
      });
    }

    function submitExternalDepositTxHash(params = {}) {
      return requireNearIntentsClient('submitExternalDepositTxHashClient', './domain/swap/intents-relay-publish.mjs').submitExternalDepositTxHashClient(params, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        relayDomain: getRelayDomain(),
        deduperState: _relayDeduperState,
        translate: t
      });
    }
  return { ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM, _relayDomainWarned, _relayCooldownState, _relayDeduperState, getRelayDomain, warnRelayDomainFallback, getRelayExecDomain, _execQuoteCrossChainWithDexRelay, quoteCrossChainWithDexRelayLegacy, signAndPublishNep413Intent, fetchSwapOrderStatus, submitExternalDepositTxHash };
}
