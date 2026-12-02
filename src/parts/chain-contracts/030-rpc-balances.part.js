  // 薄壳（C-SHELL 收口）：RPC/余额/记账转发；实现见 src/chains/shared/contracts-runtime.mjs。
  const _rtRpcHost = () => contractsHosts().rt;
  const discoverNearAccountsByPublicKeyAsync = (...args) => _rtRpcHost().discoverNearAccountsByPublicKeyAsync(...args);
  const fetchNearAccountStakingPositionsAsync = (...args) => _rtRpcHost().fetchNearAccountStakingPositionsAsync(...args);
  const fetchSolanaAccountStakingPositionsAsync = (...args) => _rtRpcHost().fetchSolanaAccountStakingPositionsAsync(...args);
  const ensureWalletSigningKeysAsync = (...args) => _rtRpcHost().ensureWalletSigningKeysAsync(...args);
  const resolveWalletChainBalance = (...args) => _rtRpcHost().resolveWalletChainBalance(...args);
  const validateSufficientChainBalance = (...args) => _rtRpcHost().validateSufficientChainBalance(...args);
