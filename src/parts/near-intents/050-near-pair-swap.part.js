  // 薄壳（C-SHELL 收口）：NEAR 同链币对比价；唯一实现见 src/domain/swap/intents-pair-host.mjs。
  const _pairHost = () => intentsHosts().pair;
  const quoteBestNearPairSwap = (...args) => _pairHost().quoteBestNearPairSwap(...args);
