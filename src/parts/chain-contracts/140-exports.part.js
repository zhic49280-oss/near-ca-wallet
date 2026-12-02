  // 全局出口：只组装指针，不持有实现。键集合 + 顺序 + typeof 与迁移前逐字一致（见 test/unit/legacy-shells.spec.mjs + fixture）。
  // 常量走惰性 getter：唯一实现 src/app/legacy/modules/chain-contracts.mjs 随 framework-ui.js 求值、晚于本片，
  // 浏览器里第一次访问时一定已就绪（迁移前这些常量是本片求值时的值，语义不变）；函数走各片同名转发。
  const __CONST_EXPORT_KEYS = ['DCL_CONTRACT_ID', 'DEFAULT_GAS_BUFFERS', 'EVM_CHAINS', 'KNOWN_REF_V2_POOLS', 'MULTICALL3_ADDRESS', 'NEAR_DCL_POOLS',
    'NEAR_RPC_URL', 'REF_FINANCE_CONTRACT', 'SOLANA_RPC_ENDPOINTS', 'STAKING_POOLS', 'V1_SIGNER_CONTRACT'];
  const api = {};
  for (const key of __CONST_EXPORT_KEYS) Object.defineProperty(api, key, { enumerable: true, configurable: true, get: () => __contractsCore()[key] });
  Object.assign(api, {
    addNearAccessKeyAsync, bitcoinOutputScriptPubKey, buildAddKeyActionBytes, buildDeleteAccountActionBytes, buildDeleteKeyActionBytes, buildSignedBitcoinTaprootTx, buildSignedPearlTaprootTx, buildSolanaCloseOrBurnInstructions,
    buildSolanaStakeDeactivateInstruction, buildSolanaStakeWithdrawInstruction, callEvmRpc, callSolanaRpc, checkNearAccountAvailability, claimRheaOrheaConversion, deactivateSolanaStakeAccount, decodeMulticall3Aggregate3Result,
    deleteNearAccessKeyAsync, deriveMpcEvmAddressAsync, discoverNearAccountsByPublicKeyAsync, encodeMulticall3Aggregate3, encodeNearPublicKeyBorsh, ensureNearNep141StorageRegistered, ensureWalletSigningKeysAsync, estimateDestDexGasAsync,
    estimateLiveNativeGasAsync, executeBitcoinTransfer, executeEvmDexSwap, executeEvmRawSteps, executeEvmTransfer, executeNearDclPoolSwap, executeNearNep141Transfer, executeNearRefFinanceSwap,
    executeNearStorageReclaim, executeOnChainStaking, executePearlTransfer, executePoolStake, executeSolanaJupiterSwap, executeSolanaNativeTransfer, executeSolanaRentReclaim, executeSolanaSplTransfer,
    exitLiquidStakingToken, fetchAllStakingRates, fetchBitcoinNativeBalance, fetchEvmAccountStakingPositionsAsync, fetchEvmChainBalancesBatch, fetchEvmNativeAndErc20Balance, fetchLiveStakingMetrics, fetchNearAccessKeysAsync,
    fetchNearAccountStakingPositionsAsync, fetchPearlNativeBalance, fetchSolanaAccountStakingPositionsAsync, fetchSolanaNativeAndSplBalances, findSolanaPdaAsync, findStakingPool, fromBaseUnits, getNativeGasReserve,
    getWalletNearSignerCredentials, nearRpcPostAsync, pearlOutputScriptPubKey, quoteArcNetworkDexSwap, quoteEvmDexSwap, quoteNearDclPoolSwap, quoteNearRefFinanceSwap, quoteSolanaJupiterSwap,
    raceWithGraceWindow, redeemErc4626Vault, registerNearNamedAccountOnChain, requestNearMpcChainSignature, resolveWalletChainBalance, resolveWalletEvmSender, resolveWalletPoolTokenBalance, rotateNearAccountKeyAsync,
    scanNearReclaimableStorageAsync, scanSolanaReclaimableAccounts, sendEvmContractCall, sendEvmMpcSignedTransaction, signAndBroadcastSolanaBase64Tx, signAndSendNearActionsBatch, signAndSendNearFunctionCall, signAndSendNearTransfer,
    signEvmTypedDataUnified, signSolanaBase64Tx, toBaseUnits, toUserFriendlyError, unstakeFromNearLst, unstakeFromNearValidator, unstakeJupiterDao, unwrapNearToNativeAsync,
    validateSufficientChainBalance, viewNearContractCall, waitForEvmTxConfirmation, waitForSolanaTxConfirmation, withdrawFromAaveV3, withdrawFromBurrow, withdrawFromNearValidator, withdrawSolanaStakeAccount
  });

  if (root) {
    root.NearCAContracts = api;
    root.NearCA = root.NearCA || {};
    root.NearCA.contracts = api;
  }
  if (typeof window !== 'undefined') {
    window.NearCAContracts = api;
    window.NearCA = window.NearCA || {};
    window.NearCA.contracts = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
