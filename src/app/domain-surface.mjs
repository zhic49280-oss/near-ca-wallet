// Aggregated Domain exports re-exported on main.jsx / NearCAFramework surface.
export {
  splitWalletState,
  splitWalletRecord,
  mergeWalletState,
  planLegacyWalletMigration,
  findSecretLeaks,
  scrubSecretLeaks,
  assertNoSecretFieldLeaks,
  normalizeReceiveNetwork,
  isQtcDepositExpired,
  resolveReceiveNetworkOptions,
  getActiveReceiveOption,
  canCopyReceiveAddress
} from '../domain/wallet/index.mjs';
export {
  createContactRecord,
  isDuplicateContact,
  removeContactById,
  isContactCompatibleWithNetwork
} from '../domain/contacts/index.mjs';
export {
  SEND_LIVE_GAS_TTL_MS,
  isNativeSendAsset,
  resolveSendDecimals,
  resolveWalletNativeBalanceForToken,
  isSendMaxSweepActive,
  resolveSendGasPlan,
  dispatchSendOnChain,
  sendNearNativeTransfer,
  executeEvmTransferOnChain,
  executeEvmContractCallOnChain,
  executeEvmStepsOnChain,
  createEvmSignerCapability,
  createEvmCallAdapter,
  mapEvmSendError,
  createLegacyEvmSender,
  executePearlTransferOnChain,
  executeBitcoinTransferOnChain,
  pearlScriptPubKey,
  pearlTaprootScriptPubKey,
  buildPearlTaprootTx,
  bitcoinScriptPubKey,
  bitcoinTaprootScriptPubKey,
  buildBitcoinTaprootTx,
  executeSolanaNativeTransferOnChain,
  executeSolanaSplTransferOnChain
} from '../domain/send/index.mjs';
export {
  computeSwapPriceImpact,
  getTargetChainGasReserveInfo,
  computeNetSwapOutput,
  validateSwapNearGasRequirement,
  resolveEffectiveSwapGasPlan,
  getSwapOrderStatusLabel,
  hasPendingSwapFollowUp
} from '../domain/swap/index.mjs';
export {
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText,
  resolveEarnPoolAvailableBalance
} from '../domain/earn/index.mjs';
export {
  sanitizePinnedIntervals,
  formatPerpPx,
  formatCompactUsd,
  computePerpTpSlSideEstimate
} from '../domain/perps/index.mjs';
export { resolveLimitPriceOrientation, toLimitDisplayPrice } from '../domain/limit/index.mjs';
export {
  floorToDecimals,
  formatMaxDecimalString,
  computeExactMaxSpendable,
  resolveNativeFeeDeductPlan
} from '../domain/amounts/index.mjs';
