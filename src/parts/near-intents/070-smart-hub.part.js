  // 薄壳（C-SHELL 收口）：Smart Hub 路由；唯一实现见 src/domain/swap/intents-smarthub-host.mjs。
  const _smarthubHost = () => intentsHosts().smarthub;
  const quoteSmartHubRoute = (...args) => _smarthubHost().quoteSmartHubRoute(...args);
  const quoteCrossChainWithDexRelay = (...args) => _smarthubHost().quoteCrossChainWithDexRelay(...args);
