  // 薄壳（C-SHELL 收口）：near.com 机密意图；唯一实现见 src/domain/swap/intents-confidential-host.mjs。
  const _confidentialHost = () => intentsHosts().confidential;
  const authenticateNearcomConfidentialSession = (...args) => _confidentialHost().authenticateNearcomConfidentialSession(...args);
  const fetchNearcomConfidentialBalances = (...args) => _confidentialHost().fetchNearcomConfidentialBalances(...args);
  const quoteNearcomConfidentialSwap = (...args) => _confidentialHost().quoteNearcomConfidentialSwap(...args);
  const requestNearcomConfidentialDeposit = (...args) => _confidentialHost().requestNearcomConfidentialDeposit(...args);
  const fetchNearcomConfidentialDepositStatus = (...args) => _confidentialHost().fetchNearcomConfidentialDepositStatus(...args);
  const executeNearcomConfidentialSwapAndWithdraw = (...args) => _confidentialHost().executeNearcomConfidentialSwapAndWithdraw(...args);
