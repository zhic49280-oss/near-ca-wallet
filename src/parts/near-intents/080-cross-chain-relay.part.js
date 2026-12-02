  // 薄壳（C-SHELL 收口）：跨链中继；唯一实现见 src/domain/swap/intents-relay-host.mjs。
  const _relayHost = () => intentsHosts().relay;
  const signAndPublishNep413Intent = (...args) => _relayHost().signAndPublishNep413Intent(...args);
  const fetchSwapOrderStatus = (...args) => _relayHost().fetchSwapOrderStatus(...args);
  const submitExternalDepositTxHash = (...args) => _relayHost().submitExternalDepositTxHash(...args);
