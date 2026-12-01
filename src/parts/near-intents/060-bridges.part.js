  // 桥接询价薄 delegate（端点与请求/解析在 src/infra/bridges.mjs，编排在 src/domain/swap/intents-bridge-client.mjs）。
  function getBridgeInfra() {
    const infra = getInfra();
    if (!infra || typeof infra.buildRelayQuoteRequest !== 'function' || typeof infra.buildLifiQuoteRequest !== 'function') {
      throw new Error('Bridge catalog unavailable (src/infra.js missing); run npm run build');
    }
    return infra;
  }

  const _bridgeInfraAtLoad = getInfra() || {};
  const ARC_BRIDGE_EVM_CHAINS = _bridgeInfraAtLoad.ARC_BRIDGE_EVM_CHAINS || Object.freeze({});
  const ARC_USDC_CONTRACT = _bridgeInfraAtLoad.ARC_USDC_CONTRACT || '';
  const BASE_USDC_1CLICK_ID = _bridgeInfraAtLoad.BASE_USDC_1CLICK_ID || '';
  const BASE_USDC_EVM = _bridgeInfraAtLoad.BASE_USDC_EVM || '';

  function quoteRelayBridge(params = {}) {
    return requireNearIntentsClient('quoteRelayBridgeClient', './domain/swap/intents-bridge-client.mjs').quoteRelayBridgeClient(params, {
      getBridgeInfra,
      fetchJson: fetchJsonWithTimeout,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      translate: t
    });
  }

  function quoteLifiBridge(params = {}) {
    return requireNearIntentsClient('quoteLifiBridgeClient', './domain/swap/intents-bridge-client.mjs').quoteLifiBridgeClient(params, {
      getBridgeInfra,
      fetchJson: fetchJsonWithTimeout,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      translate: t
    });
  }
