// 首屏核心 Domain 导出面（避免主包拖入 Perps / Earn / Limit / Swap 重型实现）。
export {
  splitWalletState,
  splitWalletRecord,
  mergeWalletState,
  planLegacyWalletMigration
} from '../domain/wallet/wallet-record.mjs';
export {
  findSecretLeaks,
  scrubSecretLeaks,
  assertNoSecretFieldLeaks
} from '../domain/wallet/secret-scan.mjs';
export {
  normalizeReceiveNetwork,
  isQtcDepositExpired,
  resolveReceiveNetworkOptions,
  getActiveReceiveOption,
  canCopyReceiveAddress
} from '../domain/wallet/receive-addresses.mjs';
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
  floorToDecimals,
  formatMaxDecimalString,
  computeExactMaxSpendable,
  resolveNativeFeeDeductPlan
} from '../domain/amounts/index.mjs';
