  // 薄壳（C-SHELL 收口）：桥接询价常量与转发；实现见 src/domain/swap/intents-bridge-host.mjs。
  const _bridgeInfraAtLoad = getInfra() || {};
  const ARC_BRIDGE_EVM_CHAINS = _bridgeInfraAtLoad.ARC_BRIDGE_EVM_CHAINS || Object.freeze({});
  const ARC_USDC_CONTRACT = _bridgeInfraAtLoad.ARC_USDC_CONTRACT || '';
  const BASE_USDC_1CLICK_ID = _bridgeInfraAtLoad.BASE_USDC_1CLICK_ID || '';
  const BASE_USDC_EVM = _bridgeInfraAtLoad.BASE_USDC_EVM || '';
  Object.assign(_intentsConsts, { ARC_BRIDGE_EVM_CHAINS, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM });
  const _bridgesHost = () => intentsHosts().bridges;
  const quoteRelayBridge = (...args) => _bridgesHost().quoteRelayBridge(...args);
  const quoteLifiBridge = (...args) => _bridgesHost().quoteLifiBridge(...args);
