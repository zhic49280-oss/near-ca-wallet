  // 薄壳（C-SHELL 收口）：1Click 报价；唯一实现见 src/domain/swap/intents-oneclick-host.mjs。
  const _oneclickHost = () => intentsHosts().oneclick;
  const quoteCompositePrlSwap = (...args) => _oneclickHost().quoteCompositePrlSwap(...args);
  const quoteIntentSwapOrWithdraw = (...args) => _oneclickHost().quoteIntentSwapOrWithdraw(...args);
