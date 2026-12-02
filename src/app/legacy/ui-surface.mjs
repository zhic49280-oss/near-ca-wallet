// F4 终局入口：旧 src/parts/ui-controller（43 片）+ state/crypto/token-registry/chain-contracts/near-intents
// 全部汇入 ESM 表面层。求值顺序 = 迁移前 index.html 的脚本顺序（infra -> state -> crypto/tokens/contracts/intents
// -> ui-controller），随后发布全部旧全局；DOMContentLoaded 之后启动编排。
//
// 唯一实现仍在 src/app/legacy/modules/*.mjs（35 个 ESM 模块）；本文件与 surface/*.mjs 只是旧全局出口面。
// 已下沉到新层的出口：代币注册表 src/infra/tokens/、密码学 src/infra/crypto/surface.mjs、
// 兑换执行器适配 src/domain/swap/exec-adapters.mjs、语言/启动装配 src/app/store/state-shell.mjs。
import './index.mjs';
import '../store/state-surface.mjs';
import { dismissConfirmDialog, ensureEthersLoaded, ensureMiningProLoaded, ensureQrcodeLoaded, formatTokenPrice, formatUsd, loadScriptOnce, showConfirmDialogAsync } from '../store/legacy-core.mjs';
import { installCryptoGlobals } from '../../infra/crypto/surface.mjs';
import { TOKEN_REGISTRY } from '../../infra/tokens/index.mjs';
import * as infraNamespace from '../../infra/index.mjs';
import { confirmDAppApproval, disconnectAllDAppOrigins, disconnectDAppOrigin, launchDAppUrl, openDAppBrowserSheet, openDAppFromInput, rejectDAppApproval, setDAppCatalogFilter } from './surface/dapp.mjs';
import { bindEarnWiringPorts, executeEarnPositionAction, executeSelectedStake, formatPoolApyText, handleEarnPoolSearch, refreshEarnMetricsAsync, refreshStakingMetrics, renderEarnView, selectEarnLockTier, selectStakingPool, setEarnMaxAmount, setEarnPoolFilter, updateEarnEstimatedOut } from '../store/earn-wiring.mjs';
import { addContactFromSheet, addNearMnemonicKeyOnlyFromSheet, bindHubWiringPorts, bindNearDomainFromHub, bindOrReplacePrlMnemonicUI, checkNearDomainAvailabilityUI, confirmRotateNearAccountKey, deleteContactById, deleteNearAccessKeyFromSheet, executeNearStorageReclaimUI, executeSolRentReclaimUI, generateRotateMnemonicInSheet, openContactsPicker, openContactsSheet, openMiningProSheet, openNearAccessKeysSheet, openNearAccountSheet, openNearStorageReclaimSheet, openSolRentReclaimSheet, openWalletAddressesSheet, pickContactAddress, refreshNearAccessKeysSheet, registerNearDomainFromHub, removeSavedMiner, renderHubBiometricCardAsync, renderMiningTelemetry, renderNearAccountSummary, restoreDefaultPrlAccountUI, runMiningDeepQuery, saveCurrentMinerAddress, scanNearStorageReclaimUI, scanSolRentReclaimUI, selectSavedMiner, setMiningPoolKey, testBiometricAuthNow, toggleNearBindDrawer, toggleNearStorageItem, toggleSolRentItem } from '../store/hub-wiring.mjs';
import { bootstrapApp, handleIncomingAppUrl, isAppInBackground, renderAll } from './surface/lifecycle.mjs';
import { applyLimitRateOffset, applyLimitRateOffsetByIndex, cancelLimitOrderUI, claimLimitOrderUI, evaluateLimitOrderState, executeLimitOrderAction, flipLimitTokens, handleLimitInput, handleLimitRateInput, refreshLimitMarketContextAsync, refreshLimitOrdersAsync, renderLimitOrderView, resolveLimitPriceOrientation, setLimitChain, setLimitExpiryDays, setLimitMaxAmount, setLimitOrdersTab, setSwapPanelMode, stepLimitDclPoint, toggleLimitPriceOrientation, toggleLimitSplitTicks, wrapNativeForLimitUI } from './surface/limit.mjs';
import { closeAllSheets, openSheet, switchTab, toggleLanguage } from './surface/navigation.mjs';
import { cancelOnboardSubPanel, confirmCreateWallet, confirmImportWallet, copyPendingMnemonic, copyTextValue, deleteWalletById, openBackupKeysSheet, openCreateWalletFlow, openImportWalletFlow, openWalletSwitcherSheet, startAdditionalWalletCreate, startAdditionalWalletImport, switchActiveWallet, toggleBackupKeysReveal, validateOnboardImportLive } from './surface/onboarding.mjs';
import { backToPerpOverview, cancelPerpOrderUI, clearPerpCandleInspection, clearPerpMarketSearch, clearPerpOverviewSearch, closePerpPositionUI, evaluatePerpArbDepositState, evaluatePerpArbDepositUI, evaluatePerpOneClickState, evaluatePerpOrderState, evaluatePerpOrderUI, evaluatePerpWithdrawState, evaluatePerpWithdrawUI, executePerpArbBridgeDepositUI, executePerpBatchAction, executePerpOneClickDepositUI, executePerpOrderUI, executePerpWithdrawUI, fillPerpBboPrice, fillPerpLimitPrice, formatPerpAxisTime, formatPerpCandleTime, handlePerpIntervalPick, handlePerpLimitPriceInput, handlePerpMarginInput, handlePerpOverviewSearch, inspectPerpCandle, jumpFromPerpToSwap, loadOlderPerpCandlesAsync, loadPerpIntervalPrefs, openPerpFundingSheet, openPerpIntervalSheet, openPerpMarketsSheet, openPerpPositionTpSlSheet, openPerpTradeScreen, pausePerpOneClickDepositPolling, quickTransferSpotToPerpUI, refreshPerpDataAsync, refreshPerpOrderbookAndCandlesAsync, renderPerpCandleSvg, renderPerpMarketsSheet, renderPerpOrderbook, renderPerpOverviewPanel, renderPerpView, resumePerpOneClickDepositPolling, reversePerpPositionUI, savePerpIntervalPrefs, schedulePerpOneClickQuote, selectPerpMarket, setPerpArbMax, setPerpBottomTab, setPerpChartInterval, setPerpFundingTab, setPerpLeverage, setPerpMarginMode, setPerpMarginPercent, setPerpMarketFilter, setPerpOneClickMax, setPerpOrderType, setPerpOverviewCategory, setPerpSide, setPerpWithdrawMax, startPerpOneClickDepositPolling, stopPerpOneClickDepositPolling, submitPerpOrderWithSide, submitPerpPositionTpSlUI, syncPerpInputUnitUI, toggleCurrentPerpFavorite, togglePerpFavorite, togglePerpInputUnit, togglePerpIntervalEditMode, togglePerpOverviewSort, togglePerpReduceOnly, updatePerpFundingCountdown, updatePerpTpSlEstimateTooltip } from './surface/perps.mjs';
import { APP_LOCK_TIMEOUT_MS, _cachedBioProfile, clearAppLock, detectDeviceBiometricProfileAsync, engageAppLock, getNativeSecurityPlugin, handleAppVisibilityChange, isAppLocked, registerOrVerifyWebAuthnPasskeyAsync, requestBiometricAuth, setBackgroundPrivacyBlur, shouldEnableAppLockForWallet, unlockAppLockNow, verifySecurityAuthAsync } from './surface/security.mjs';
import { EVM_CHAIN_KEYS, applySendMaxSpendableFix, executeUnifiedSend, handleSendAmountInput, handleSendAssetChange, handleSendRecipientInput, openSendSheet, pasteToSendAddress, prefetchSendLiveGasAsync, resolveEffectiveSendGasPlan, setSendMaxAmount, setSendTargetEvmChain, updateSendAvailabilityUI } from './surface/send.mjs';
import { applySwapMaxSpendableFix, closeTxFlowModal, computeExactMaxSpendable, computeNetSwapOutput, computeSwapPriceImpact, createTxStepperController, doesSwapRouteRequireSelfRecipient, evaluateSwapButtonState, fetchLiveSwapQuoteAsync, flipSwapTokens, floorToDecimals, formatMaxDecimalString, getSwapTokenCatalog, getTargetChainGasReserveInfo, getTxFlowChainName, getWalletTokenRawBaseUnits, handleSwapAmountInput, handleSwapRecipientInput, isSwapOriginSupported, openTxPreviewModalAsync, prefetchSwapLiveGasAsync, renderSwapView, resolveEffectiveSwapGasPlan, resolveNativeFeeDeductPlan, resolveSwapToken, resolveWalletEvmAddress, setSwapGasReserveMode, setSwapMaxAmount, setSwapSlippage, toggleSwapDetails, toggleSwapRateOrientation, validateSwapNearGasRequirement } from './surface/swap.mjs';
import { clearActiveSwapOrder, copySwapOrderDeposit, executeActiveSwap, openLimitTokenPicker, openTokenPicker, refreshActiveSwapOrderStatus, renderSwapOrderCard, renderTokenPickerList, resumeActiveSwapFollowUp, selectSwapToken, setTokenPickerChain, submitSwapOrderTxHash, toggleFavoriteSwapToken, toggleTokenPickerMoreChains } from './surface/swap-exec.mjs';
import { applyOptimisticChainSpend, buildAggregatedAssetGroups, buildAllOnChainAssetGroups, computePtrPullDistance, copyActiveNearId, copyReceiveAddress, copyTokenDetailAddress, ensureStakingMetricsFresh, focusMpcInspector, formatPoolTvlDisplay, getExplorerAddressUrl, getExplorerTxUrl, getMergedTokenHistoryItems, getPoolIconUrl, getSymbolPrice, initHomePullToRefresh, jumpToNearDomainManager, navigateBackFromTxDetail, navigateBackFromTxHistory, openAllMiningPayoutHistorySheet, openAllTokenHistorySheet, openReceiveSheet, openTokenDetailPool, openTokenDetailSheet, openTxDetailSheet, partitionDustAssetGroups, quickActionSendFromEntry, quickActionSwapFromEntry, reconcileFetchedChainBalance, recordWalletActivity, refreshAllBalancesAsync, renderCompactTxPreviewHtml, renderTokenDetailSheet, renderUnifiedAssetList, requireBalanceSyncDomain, selectReceiveNetwork, setTokenDetailChain, startAutoPriceAndBalanceSync, stopAutoPriceAndBalanceSync, toggleHomeDustAssets, tokenDetailAction } from './surface/wallet.mjs';
import { approveWcProposal, approveWcRequest, closeQrScannerSheet, disconnectWcSession, extractWcPairingUri, handleIncomingWcDeepLink, handleQrScanResultAsync, handleQrScannerFileSelect, openQrScannerSheet, openWalletConnectSheet, pairWalletConnectUri, parseScannedAddressPayload, pasteToWcUri, reconnectWcRelayerIfNeeded, rejectWcProposal, rejectWcRequest, resolveWcMetadata, saveWalletConnectProjectId, toggleWcAdvancedSettings, triggerQrScannerFileInput } from './surface/wc.mjs';
import { createNearStorageReclaimController } from '../../chains/near/storage.mjs';
import './surface/security.mjs';
import './surface/navigation.mjs';
import './surface/onboarding.mjs';
import './surface/wallet.mjs';
import './surface/send.mjs';
import './surface/swap.mjs';
import './surface/swap-exec.mjs';
import './surface/limit.mjs';
import './surface/perps.mjs';
import './surface/wc.mjs';
import './surface/dapp.mjs';
import './surface/lifecycle.mjs';
import '../../chains/shared/contracts-surface.mjs';
import './surface/intents.mjs';

const root = globalThis;

// hub / earn 旧出口装配已上提 src/app/store/{hub,earn}-wiring.mjs；跨表面端口在这里一次性注入，
// 避免 store ↔ legacy/surface 静态互引（no-circular 门禁）。绑定必须在任何渲染/动作入口之前完成。
bindEarnWiringPorts({
  openSheet, verifySecurityAuthAsync, closeTxFlowModal, createTxStepperController, getTxFlowChainName,
  openTxPreviewModalAsync, formatPoolTvlDisplay, getPoolIconUrl, recordWalletActivity, refreshAllBalancesAsync, renderTokenDetailSheet
});
bindHubWiringPorts({
  openSheet, closeAllSheets, renderAll, openBackupKeysSheet,
  detectDeviceBiometricProfileAsync, getNativeSecurityPlugin, requestBiometricAuth, verifySecurityAuthAsync,
  getCachedBioProfile: () => _cachedBioProfile,
  getEvmChainKeys: () => EVM_CHAIN_KEYS, handleSendRecipientInput,
  closeTxFlowModal, createTxStepperController, doesSwapRouteRequireSelfRecipient, getSwapTokenCatalog,
  openTxPreviewModalAsync, resolveSwapToken, resolveWalletEvmAddress,
  getSymbolPrice, refreshAllBalancesAsync, renderCompactTxPreviewHtml, requireBalanceSyncDomain,
  createNearStorageReclaimController
});

// 旧全局出口（原 surface/infra-globals.mjs、surface/crypto.mjs、surface/tokens.mjs 的构造已上提到组合根）。
// 发布的是各层唯一实现的同一引用：Infra 命名空间 / Crypto 引擎 / 代币注册表，绝不复制。
if (root) {
  root.NearCAInfra = infraNamespace;
  root.NearCA = root.NearCA || {};
  root.NearCA.infra = infraNamespace;
  root.NearCATokens = TOKEN_REGISTRY;
}
installCryptoGlobals({ root });

  const NearCAUI = {
  bootstrapApp, initHomePullToRefresh, loadScriptOnce, ensureEthersLoaded, ensureQrcodeLoaded, ensureMiningProLoaded, formatTokenPrice, formatUsd, renderAll, switchTab, toggleLanguage,
  detectDeviceBiometricProfileAsync, registerOrVerifyWebAuthnPasskeyAsync, requestBiometricAuth, verifySecurityAuthAsync, APP_LOCK_TIMEOUT_MS, shouldEnableAppLockForWallet, engageAppLock, clearAppLock, isAppLocked, unlockAppLockNow, handleAppVisibilityChange,
  setBackgroundPrivacyBlur, renderHubBiometricCardAsync, testBiometricAuthNow, refreshAllBalancesAsync, applyOptimisticChainSpend, reconcileFetchedChainBalance, getMergedTokenHistoryItems, computePtrPullDistance, getExplorerAddressUrl, getExplorerTxUrl, startAutoPriceAndBalanceSync,
  stopAutoPriceAndBalanceSync, buildAllOnChainAssetGroups, buildAggregatedAssetGroups, partitionDustAssetGroups, toggleHomeDustAssets, renderUnifiedAssetList, openTokenDetailSheet, setTokenDetailChain, renderTokenDetailSheet, openAllTokenHistorySheet, openAllMiningPayoutHistorySheet,
  openTxDetailSheet, navigateBackFromTxHistory, navigateBackFromTxDetail, tokenDetailAction, copyTokenDetailAddress, recordWalletActivity, openSendSheet, setSendTargetEvmChain, handleSendAmountInput, applySendMaxSpendableFix, setSendMaxAmount,
  resolveEffectiveSendGasPlan, prefetchSendLiveGasAsync, executeUnifiedSend, openReceiveSheet, renderSwapView, renderSwapOrderCard, refreshActiveSwapOrderStatus, clearActiveSwapOrder, getTargetChainGasReserveInfo, computeNetSwapOutput, toggleSwapDetails,
  toggleSwapRateOrientation, setSwapGasReserveMode, fetchLiveSwapQuoteAsync, toggleFavoriteSwapToken, renderTokenPickerList, isSwapOriginSupported, validateSwapNearGasRequirement, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable,
  resolveNativeFeeDeductPlan, resolveEffectiveSwapGasPlan, prefetchSwapLiveGasAsync, setSwapMaxAmount, applySwapMaxSpendableFix, setLimitMaxAmount, evaluateSwapButtonState, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact, formatPoolApyText, executeActiveSwap,
  resumeActiveSwapFollowUp, setSwapPanelMode, setLimitChain, openLimitTokenPicker, renderLimitOrderView, resolveLimitPriceOrientation, toggleLimitPriceOrientation, evaluateLimitOrderState, stepLimitDclPoint, applyLimitRateOffset, applyLimitRateOffsetByIndex,
  toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, wrapNativeForLimitUI, executeLimitOrderAction, refreshLimitMarketContextAsync, refreshLimitOrdersAsync, claimLimitOrderUI, cancelLimitOrderUI, renderPerpView, renderPerpOverviewPanel,
  renderPerpOrderbook, updatePerpFundingCountdown, renderPerpCandleSvg, formatPerpCandleTime, formatPerpAxisTime, inspectPerpCandle, clearPerpCandleInspection, loadOlderPerpCandlesAsync, clearPerpOverviewSearch, clearPerpMarketSearch, renderPerpMarketsSheet,
  handlePerpMarginInput, handlePerpLimitPriceInput, evaluatePerpOrderState, evaluatePerpOrderUI, refreshPerpDataAsync, refreshPerpOrderbookAndCandlesAsync, openPerpMarketsSheet, selectPerpMarket, backToPerpOverview, openPerpTradeScreen, handlePerpOverviewSearch,
  setPerpOverviewCategory, togglePerpOverviewSort, togglePerpFavorite, toggleCurrentPerpFavorite, setPerpSide, setPerpMarginMode, setPerpOrderType, updatePerpTpSlEstimateTooltip, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage,
  setPerpMarginPercent, togglePerpInputUnit, syncPerpInputUnitUI, fillPerpLimitPrice, setPerpBottomTab, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, reversePerpPositionUI,
  executePerpBatchAction, cancelPerpOrderUI, setPerpChartInterval, openPerpIntervalSheet, togglePerpIntervalEditMode, handlePerpIntervalPick, loadPerpIntervalPrefs, savePerpIntervalPrefs, setPerpMarketFilter, openPerpFundingSheet, setPerpFundingTab,
  quickTransferSpotToPerpUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState, evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, schedulePerpOneClickQuote,
  startPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, stopPerpOneClickDepositPolling, executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, refreshStakingMetrics, ensureStakingMetricsFresh, refreshEarnMetricsAsync, renderEarnView,
  setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, selectStakingPool, executeSelectedStake, executeEarnPositionAction, openMiningProSheet, runMiningDeepQuery, openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri,
  pairWalletConnectUri, approveWcProposal, rejectWcProposal, approveWcRequest, rejectWcRequest, disconnectWcSession, openQrScannerSheet, closeQrScannerSheet, triggerQrScannerFileInput, handleQrScannerFileSelect, parseScannedAddressPayload,
  handleQrScanResultAsync, openContactsSheet, openSolRentReclaimSheet, openNearStorageReclaimSheet, scanNearStorageReclaimUI, toggleNearStorageItem, executeNearStorageReclaimUI, openWalletSwitcherSheet, switchActiveWallet, openBackupKeysSheet, toggleBackupKeysReveal,
  openWalletAddressesSheet, bindOrReplacePrlMnemonicUI, restoreDefaultPrlAccountUI, openNearAccountSheet, checkNearDomainAvailabilityUI, toggleNearBindDrawer, toggleWcAdvancedSettings, registerNearDomainFromHub, bindNearDomainFromHub, openNearAccessKeysSheet, refreshNearAccessKeysSheet,
  deleteNearAccessKeyFromSheet, generateRotateMnemonicInSheet, addNearMnemonicKeyOnlyFromSheet, confirmRotateNearAccountKey, toggleTokenPickerMoreChains, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins,
  confirmDAppApproval, rejectDAppApproval, setTokenPickerChain, renderNearAccountSummary, renderMiningTelemetry, isAppInBackground, openSheet, closeAllSheets, showConfirmDialogAsync, dismissConfirmDialog, extractWcPairingUri,
  handleIncomingWcDeepLink, reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata,
  };
  const globalHandlers = {
  switchTab, toggleLanguage, openCreateWalletFlow, confirmCreateWallet, openImportWalletFlow, validateOnboardImportLive, confirmImportWallet, cancelOnboardSubPanel, copyPendingMnemonic, openWalletSwitcherSheet, switchActiveWallet,
  deleteWalletById, startAdditionalWalletCreate, startAdditionalWalletImport, openBackupKeysSheet, toggleBackupKeysReveal, openWalletAddressesSheet, bindOrReplacePrlMnemonicUI, restoreDefaultPrlAccountUI, openNearAccountSheet, checkNearDomainAvailabilityUI, toggleNearBindDrawer,
  toggleWcAdvancedSettings, openNearAccessKeysSheet, refreshNearAccessKeysSheet, deleteNearAccessKeyFromSheet, generateRotateMnemonicInSheet, addNearMnemonicKeyOnlyFromSheet, confirmRotateNearAccountKey, testBiometricAuthNow, unlockAppLockNow, copyTextValue, copyActiveNearId,
  jumpToNearDomainManager, focusMpcInspector, refreshAllBalancesAsync, applyOptimisticChainSpend, reconcileFetchedChainBalance, getMergedTokenHistoryItems, computePtrPullDistance, getExplorerAddressUrl, getExplorerTxUrl, startAutoPriceAndBalanceSync, stopAutoPriceAndBalanceSync,
  openTokenDetailSheet, setTokenDetailChain, openAllTokenHistorySheet, openAllMiningPayoutHistorySheet, openTxDetailSheet, navigateBackFromTxHistory, navigateBackFromTxDetail, tokenDetailAction, copyTokenDetailAddress, openTokenDetailPool, recordWalletActivity,
  quickActionSwapFromEntry, quickActionSendFromEntry, openSendSheet, setSendTargetEvmChain, handleSendAssetChange, updateSendAvailabilityUI, handleSendRecipientInput, setSendMaxAmount, handleSendAmountInput, applySendMaxSpendableFix, pasteToSendAddress,
  executeUnifiedSend, openReceiveSheet, selectReceiveNetwork, copyReceiveAddress, setSwapSlippage, toggleSwapDetails, toggleSwapRateOrientation, setSwapGasReserveMode, handleSwapRecipientInput, handleSwapAmountInput, setSwapMaxAmount,
  applySwapMaxSpendableFix, flipSwapTokens, openTokenPicker, setTokenPickerChain, toggleFavoriteSwapToken, renderTokenPickerList, selectSwapToken, executeActiveSwap, copySwapOrderDeposit, refreshActiveSwapOrderStatus, submitSwapOrderTxHash,
  resumeActiveSwapFollowUp, clearActiveSwapOrder, setSwapPanelMode, setLimitChain, openLimitTokenPicker, handleLimitInput, handleLimitRateInput, setLimitMaxAmount, flipLimitTokens, toggleLimitPriceOrientation, applyLimitRateOffset,
  applyLimitRateOffsetByIndex, stepLimitDclPoint, toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, wrapNativeForLimitUI, executeLimitOrderAction, refreshLimitOrdersAsync, claimLimitOrderUI, cancelLimitOrderUI, isSwapOriginSupported,
  validateSwapNearGasRequirement, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable, resolveNativeFeeDeductPlan, resolveEffectiveSwapGasPlan, prefetchSwapLiveGasAsync, evaluateSwapButtonState, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact,
  formatPoolApyText, renderLimitOrderView, resolveLimitPriceOrientation, evaluateLimitOrderState, refreshLimitMarketContextAsync, renderPerpView, renderPerpOverviewPanel, renderPerpOrderbook, updatePerpFundingCountdown, renderPerpCandleSvg, formatPerpCandleTime,
  formatPerpAxisTime, inspectPerpCandle, clearPerpCandleInspection, loadOlderPerpCandlesAsync, clearPerpOverviewSearch, clearPerpMarketSearch, renderPerpMarketsSheet, handlePerpMarginInput, handlePerpLimitPriceInput, evaluatePerpOrderState, evaluatePerpOrderUI,
  refreshPerpDataAsync, refreshPerpOrderbookAndCandlesAsync, openPerpMarketsSheet, selectPerpMarket, backToPerpOverview, openPerpTradeScreen, handlePerpOverviewSearch, setPerpOverviewCategory, togglePerpOverviewSort, togglePerpFavorite, toggleCurrentPerpFavorite,
  setPerpSide, setPerpMarginMode, setPerpOrderType, updatePerpTpSlEstimateTooltip, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage, setPerpMarginPercent, togglePerpInputUnit, syncPerpInputUnitUI, fillPerpLimitPrice,
  setPerpBottomTab, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, reversePerpPositionUI, executePerpBatchAction, cancelPerpOrderUI, setPerpChartInterval, openPerpIntervalSheet,
  togglePerpIntervalEditMode, handlePerpIntervalPick, loadPerpIntervalPrefs, savePerpIntervalPrefs, setPerpMarketFilter, openPerpFundingSheet, setPerpFundingTab, quickTransferSpotToPerpUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState,
  evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, schedulePerpOneClickQuote, startPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, stopPerpOneClickDepositPolling,
  executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, refreshStakingMetrics, setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, selectStakingPool, setEarnMaxAmount, updateEarnEstimatedOut, executeSelectedStake,
  executeEarnPositionAction, registerNearDomainFromHub, bindNearDomainFromHub, openMiningProSheet, setMiningPoolKey, saveCurrentMinerAddress, selectSavedMiner, removeSavedMiner, runMiningDeepQuery, openContactsSheet, openContactsPicker,
  openSolRentReclaimSheet, scanSolRentReclaimUI, toggleSolRentItem, executeSolRentReclaimUI, openNearStorageReclaimSheet, scanNearStorageReclaimUI, toggleNearStorageItem, executeNearStorageReclaimUI, addContactFromSheet, deleteContactById, pickContactAddress,
  openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri, pairWalletConnectUri, approveWcProposal, rejectWcProposal, approveWcRequest, rejectWcRequest, disconnectWcSession, openQrScannerSheet, closeQrScannerSheet,
  triggerQrScannerFileInput, handleQrScannerFileSelect, parseScannedAddressPayload, handleQrScanResultAsync, toggleTokenPickerMoreChains, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins,
  confirmDAppApproval, rejectDAppApproval, renderNearAccountSummary, renderMiningTelemetry, isAppInBackground, openSheet, closeAllSheets, showConfirmDialogAsync, dismissConfirmDialog, extractWcPairingUri, handleIncomingWcDeepLink,
  reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata,
  };
  if (root) {
    root.NearCAUI = NearCAUI;
    root.NearCA = root.NearCA || {};
    root.NearCA.ui = NearCAUI;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.NearCAUI = NearCAUI;
    globalThis.NearCA = globalThis.NearCA || {};
    globalThis.NearCA.ui = NearCAUI;
    Object.assign(globalThis, globalHandlers);
  }
  if (typeof window !== 'undefined') {
    window.NearCAUI = NearCAUI;
    window.NearCA = window.NearCA || {};
    window.NearCA.ui = NearCAUI;
    Object.assign(window, globalHandlers);
  }

// Node 旧单测（node --test / Vitest）直接 require 构建产物：导出与迁移前同名的旧表面。
// 键集合 = 迁移前各 classic script 的 module.exports 并集 + ui/state/crypto/tokens/contracts/intents/infra 命名空间。
// 浏览器不使用这个键（vite footer 只在 CommonJS 下读取它）。
const legacySurface = {
  ...(root.NearCAInfra || {}),
  ...(root.NearCACrypto || {}),
  ...(root.NearCATokens || {}),
  ...(root.NearCAContracts || {}),
  ...(root.NearCAIntents || {}),
  ...(root.NearCAState || {}),
  ...NearCAUI,
  ui: NearCAUI,
  state: root.NearCAState,
  crypto: root.NearCACrypto,
  tokens: root.NearCATokens,
  contracts: root.NearCAContracts,
  intents: root.NearCAIntents,
  infra: root.NearCAInfra
};
root.__NEARCA_NODE_SURFACE__ = legacySurface;

export { NearCAUI, globalHandlers, legacySurface };
