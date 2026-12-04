// F4 终局入口（按需懒加载组合面）：
// 核心钱包 / 首页 / 发送 / 安全 / 引导保持同步直连；
// Swap / Limit / Perps / Earn / Hub-Tools 通过 lazyFeatureMethod 延迟到对应分包。
// NearCAUI 与 globalHandlers 维持与基线快照逐项一致的键顺序与 `typeof === 'function'` 契约。

import { state } from '../store/state-surface.mjs';
import {
  dismissConfirmDialog,
  ensureEthersLoaded,
  ensureMiningProLoaded,
  ensureQrcodeLoaded,
  formatTokenPrice,
  formatUsd,
  loadScriptOnce,
  showConfirmDialogAsync
} from '../store/legacy-core.mjs';
import {
  ensureFeatureLoaded,
  getLoadedFeature,
  isFeatureDomCommitted,
  lazyFeatureMethod,
  whenFeatureDomCommitted
} from '../store/feature-loader.mjs';
import { clearPbkdf2Cache, crypto as cryptoEngine } from '../../infra/crypto/index.ts';
import { TOKEN_REGISTRY } from '../../infra/tokens/index.ts';
import * as infraNamespace from '../../infra/boot.ts';
import { bootstrapApp, handleIncomingAppUrl, isAppInBackground, renderAll } from '../store/lifecycle.mjs';
import { closeAllSheets, openSheet, switchTab, toggleLanguage } from '../store/navigation-host.mjs';
import {
  cancelOnboardSubPanel,
  confirmCreateWallet,
  confirmImportWallet,
  copyPendingMnemonic,
  copyTextValue,
  deleteWalletById,
  openBackupKeysSheet,
  openCreateWalletFlow,
  openImportWalletFlow,
  openWalletSwitcherSheet,
  startAdditionalWalletCreate,
  startAdditionalWalletImport,
  switchActiveWallet,
  toggleBackupKeysReveal,
  validateOnboardImportLive
} from '../store/onboarding-host.mjs';
import {
  APP_LOCK_TIMEOUT_MS,
  clearAppLock,
  detectDeviceBiometricProfileAsync,
  engageAppLock,
  handleAppVisibilityChange,
  isAppLocked,
  registerOrVerifyWebAuthnPasskeyAsync,
  requestBiometricAuth,
  setBackgroundPrivacyBlur,
  shouldEnableAppLockForWallet,
  unlockAppLockNow,
  verifySecurityAuthAsync
} from '../store/security-host.mjs';
import {
  applySendMaxSpendableFix,
  executeUnifiedSend,
  handleSendAmountInput,
  handleSendAssetChange,
  handleSendRecipientInput,
  openSendSheet,
  pasteToSendAddress,
  prefetchSendLiveGasAsync,
  resolveEffectiveSendGasPlan,
  setSendMaxAmount,
  setSendTargetEvmChain,
  updateSendAvailabilityUI
} from '../store/send-host.mjs';
import {
  applyOptimisticChainSpend,
  buildAggregatedAssetGroups,
  buildAllOnChainAssetGroups,
  computePtrPullDistance,
  copyActiveNearId,
  copyReceiveAddress,
  copyTokenDetailAddress,
  ensureStakingMetricsFresh,
  focusMpcInspector,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  getMergedTokenHistoryItems,
  getSymbolPrice,
  initHomePullToRefresh,
  jumpToNearDomainManager,
  navigateBackFromTxDetail,
  navigateBackFromTxHistory,
  openAllMiningPayoutHistorySheet,
  openAllTokenHistorySheet,
  openReceiveSheet,
  openTokenDetailPool,
  openTokenDetailSheet,
  openTxDetailSheet,
  partitionDustAssetGroups,
  quickActionSendFromEntry,
  quickActionSwapFromEntry,
  reconcileFetchedChainBalance,
  recordWalletActivity,
  refreshAllBalancesAsync,
  renderTokenDetailSheet,
  renderUnifiedAssetList,
  selectReceiveNetwork,
  setTokenDetailChain,
  startAutoPriceAndBalanceSync,
  stopAutoPriceAndBalanceSync,
  toggleHomeDustAssets,
  tokenDetailAction
} from '../store/wallet-host.mjs';
import { api as contractsApi } from '../../chains/shared/contracts-surface.ts';
import {
  getContractsDomainPorts,
  installBootContractsDomainPorts as installContractsDomainPorts,
  registerContractsDomainPorts
} from './contracts-ports-boot.mjs';
import { NearCAIntents as intentsApi } from '../store/intents.mjs';

const lazySwap = (k) => lazyFeatureMethod('swap', k);
const lazyLimit = (k) => lazyFeatureMethod('limit', k);
const lazyPerps = (k) => lazyFeatureMethod('perps', k);
const lazyEarn = (k) => lazyFeatureMethod('earn', k);
const lazyHub = (k) => lazyFeatureMethod('hub-tools', k);

// 惰性功能包装（维持命名引用稳定，同键在 NearCAUI 与 globalHandlers 共享同一函数实例）。
const renderSwapView = lazySwap('renderSwapView');
const renderSwapOrderCard = lazySwap('renderSwapOrderCard');
const refreshActiveSwapOrderStatus = lazySwap('refreshActiveSwapOrderStatus');
const clearActiveSwapOrder = lazySwap('clearActiveSwapOrder');
const getTargetChainGasReserveInfo = lazySwap('getTargetChainGasReserveInfo');
const computeNetSwapOutput = lazySwap('computeNetSwapOutput');
const toggleSwapDetails = lazySwap('toggleSwapDetails');
const toggleSwapRateOrientation = lazySwap('toggleSwapRateOrientation');
const setSwapGasReserveMode = lazySwap('setSwapGasReserveMode');
const fetchLiveSwapQuoteAsync = lazySwap('fetchLiveSwapQuoteAsync');
const toggleFavoriteSwapToken = lazySwap('toggleFavoriteSwapToken');
const renderTokenPickerList = lazySwap('renderTokenPickerList');
const isSwapOriginSupported = lazySwap('isSwapOriginSupported');
const validateSwapNearGasRequirement = lazySwap('validateSwapNearGasRequirement');
const floorToDecimals = lazySwap('floorToDecimals');
const formatMaxDecimalString = lazySwap('formatMaxDecimalString');
const getWalletTokenRawBaseUnits = lazySwap('getWalletTokenRawBaseUnits');
const computeExactMaxSpendable = lazySwap('computeExactMaxSpendable');
const resolveNativeFeeDeductPlan = lazySwap('resolveNativeFeeDeductPlan');
const resolveEffectiveSwapGasPlan = lazySwap('resolveEffectiveSwapGasPlan');
const prefetchSwapLiveGasAsync = lazySwap('prefetchSwapLiveGasAsync');
const setSwapMaxAmount = lazySwap('setSwapMaxAmount');
const applySwapMaxSpendableFix = lazySwap('applySwapMaxSpendableFix');
const evaluateSwapButtonState = lazySwap('evaluateSwapButtonState');
const doesSwapRouteRequireSelfRecipient = lazySwap('doesSwapRouteRequireSelfRecipient');
const computeSwapPriceImpact = lazySwap('computeSwapPriceImpact');
const executeActiveSwap = lazySwap('executeActiveSwap');
const resumeActiveSwapFollowUp = lazySwap('resumeActiveSwapFollowUp');
const setSwapSlippage = lazySwap('setSwapSlippage');
const handleSwapRecipientInput = lazySwap('handleSwapRecipientInput');
const handleSwapAmountInput = lazySwap('handleSwapAmountInput');
const flipSwapTokens = lazySwap('flipSwapTokens');
const openTokenPicker = lazySwap('openTokenPicker');
const setTokenPickerChain = lazySwap('setTokenPickerChain');
const selectSwapToken = lazySwap('selectSwapToken');
const copySwapOrderDeposit = lazySwap('copySwapOrderDeposit');
const submitSwapOrderTxHash = lazySwap('submitSwapOrderTxHash');
const toggleTokenPickerMoreChains = lazySwap('toggleTokenPickerMoreChains');

const setLimitMaxAmount = lazyLimit('setLimitMaxAmount');
const setSwapPanelMode = (mode) => {
  const loaded = getLoadedFeature('limit');
  const limitDomReady = isFeatureDomCommitted('tab:limit')
    || Boolean(typeof document !== 'undefined' && typeof document.getElementById === 'function' && document.getElementById('swap-limit-panel'))
    || typeof window === 'undefined';
  if (loaded && typeof loaded.setSwapPanelMode === 'function' && limitDomReady) {
    return loaded.setSwapPanelMode(mode);
  }
  return ensureFeatureLoaded('limit')
    .then(() => whenFeatureDomCommitted('tab:limit'))
    .then((m) => (getLoadedFeature('limit') || m)?.setSwapPanelMode?.(mode));
};
const setLimitChain = lazyLimit('setLimitChain');
// 选币器控制器属于 swap 特性（swap-exec-ui 的 tokenPicker），limit 特性只提供表单/挂单；
// 之前绑到 lazyLimit 会得到 undefined，点击币种按钮无任何反应。
const openLimitTokenPicker = lazySwap('openLimitTokenPicker');
const handleLimitInput = lazyLimit('handleLimitInput');
const handleLimitRateInput = lazyLimit('handleLimitRateInput');
const flipLimitTokens = lazyLimit('flipLimitTokens');
const renderLimitOrderView = lazyLimit('renderLimitOrderView');
const resolveLimitPriceOrientation = lazyLimit('resolveLimitPriceOrientation');
const toggleLimitPriceOrientation = lazyLimit('toggleLimitPriceOrientation');
const evaluateLimitOrderState = lazyLimit('evaluateLimitOrderState');
const stepLimitDclPoint = lazyLimit('stepLimitDclPoint');
const applyLimitRateOffset = lazyLimit('applyLimitRateOffset');
const applyLimitRateOffsetByIndex = lazyLimit('applyLimitRateOffsetByIndex');
const toggleLimitSplitTicks = lazyLimit('toggleLimitSplitTicks');
const setLimitExpiryDays = lazyLimit('setLimitExpiryDays');
const setLimitOrdersTab = lazyLimit('setLimitOrdersTab');
const wrapNativeForLimitUI = lazyLimit('wrapNativeForLimitUI');
const executeLimitOrderAction = lazyLimit('executeLimitOrderAction');
const refreshLimitMarketContextAsync = lazyLimit('refreshLimitMarketContextAsync');
const refreshLimitOrdersAsync = lazyLimit('refreshLimitOrdersAsync');
const claimLimitOrderUI = lazyLimit('claimLimitOrderUI');
const cancelLimitOrderUI = lazyLimit('cancelLimitOrderUI');

const renderPerpView = lazyPerps('renderPerpView');
const renderPerpOverviewPanel = lazyPerps('renderPerpOverviewPanel');
const renderPerpOrderbook = lazyPerps('renderPerpOrderbook');
const updatePerpFundingCountdown = lazyPerps('updatePerpFundingCountdown');
const renderPerpCandleSvg = lazyPerps('renderPerpCandleSvg');
const formatPerpCandleTime = lazyPerps('formatPerpCandleTime');
const formatPerpAxisTime = lazyPerps('formatPerpAxisTime');
const inspectPerpCandle = lazyPerps('inspectPerpCandle');
const clearPerpCandleInspection = lazyPerps('clearPerpCandleInspection');
const loadOlderPerpCandlesAsync = lazyPerps('loadOlderPerpCandlesAsync');
const clearPerpOverviewSearch = lazyPerps('clearPerpOverviewSearch');
const clearPerpMarketSearch = lazyPerps('clearPerpMarketSearch');
const renderPerpMarketsSheet = lazyPerps('renderPerpMarketsSheet');
const handlePerpMarginInput = lazyPerps('handlePerpMarginInput');
const handlePerpLimitPriceInput = lazyPerps('handlePerpLimitPriceInput');
const evaluatePerpOrderState = lazyPerps('evaluatePerpOrderState');
const evaluatePerpOrderUI = lazyPerps('evaluatePerpOrderUI');
const refreshPerpDataAsync = lazyPerps('refreshPerpDataAsync');
const refreshPerpOrderbookAndCandlesAsync = lazyPerps('refreshPerpOrderbookAndCandlesAsync');
const openPerpMarketsSheet = lazyPerps('openPerpMarketsSheet');
const selectPerpMarket = lazyPerps('selectPerpMarket');
const backToPerpOverview = lazyPerps('backToPerpOverview');
const openPerpTradeScreen = lazyPerps('openPerpTradeScreen');
const handlePerpOverviewSearch = lazyPerps('handlePerpOverviewSearch');
const setPerpOverviewCategory = lazyPerps('setPerpOverviewCategory');
const togglePerpOverviewSort = lazyPerps('togglePerpOverviewSort');
const togglePerpFavorite = lazyPerps('togglePerpFavorite');
const toggleCurrentPerpFavorite = lazyPerps('toggleCurrentPerpFavorite');
const setPerpSide = lazyPerps('setPerpSide');
const setPerpMarginMode = lazyPerps('setPerpMarginMode');
const setPerpOrderType = lazyPerps('setPerpOrderType');
const updatePerpTpSlEstimateTooltip = lazyPerps('updatePerpTpSlEstimateTooltip');
const fillPerpBboPrice = lazyPerps('fillPerpBboPrice');
const togglePerpReduceOnly = lazyPerps('togglePerpReduceOnly');
const setPerpLeverage = lazyPerps('setPerpLeverage');
const setPerpMarginPercent = lazyPerps('setPerpMarginPercent');
const togglePerpInputUnit = lazyPerps('togglePerpInputUnit');
const syncPerpInputUnitUI = lazyPerps('syncPerpInputUnitUI');
const fillPerpLimitPrice = lazyPerps('fillPerpLimitPrice');
const setPerpBottomTab = lazyPerps('setPerpBottomTab');
const executePerpOrderUI = lazyPerps('executePerpOrderUI');
const submitPerpOrderWithSide = lazyPerps('submitPerpOrderWithSide');
const closePerpPositionUI = lazyPerps('closePerpPositionUI');
const openPerpPositionTpSlSheet = lazyPerps('openPerpPositionTpSlSheet');
const submitPerpPositionTpSlUI = lazyPerps('submitPerpPositionTpSlUI');
const reversePerpPositionUI = lazyPerps('reversePerpPositionUI');
const executePerpBatchAction = lazyPerps('executePerpBatchAction');
const cancelPerpOrderUI = lazyPerps('cancelPerpOrderUI');
const setPerpChartInterval = lazyPerps('setPerpChartInterval');
const openPerpIntervalSheet = lazyPerps('openPerpIntervalSheet');
const togglePerpIntervalEditMode = lazyPerps('togglePerpIntervalEditMode');
const handlePerpIntervalPick = lazyPerps('handlePerpIntervalPick');
const loadPerpIntervalPrefs = lazyPerps('loadPerpIntervalPrefs');
const savePerpIntervalPrefs = lazyPerps('savePerpIntervalPrefs');
const setPerpMarketFilter = lazyPerps('setPerpMarketFilter');
const openPerpFundingSheet = lazyPerps('openPerpFundingSheet');
const setPerpFundingTab = lazyPerps('setPerpFundingTab');
const quickTransferSpotToPerpUI = lazyPerps('quickTransferSpotToPerpUI');
const evaluatePerpOneClickState = lazyPerps('evaluatePerpOneClickState');
const evaluatePerpArbDepositState = lazyPerps('evaluatePerpArbDepositState');
const evaluatePerpWithdrawState = lazyPerps('evaluatePerpWithdrawState');
const evaluatePerpArbDepositUI = lazyPerps('evaluatePerpArbDepositUI');
const evaluatePerpWithdrawUI = lazyPerps('evaluatePerpWithdrawUI');
const setPerpOneClickMax = lazyPerps('setPerpOneClickMax');
const setPerpArbMax = lazyPerps('setPerpArbMax');
const setPerpWithdrawMax = lazyPerps('setPerpWithdrawMax');
const jumpFromPerpToSwap = lazyPerps('jumpFromPerpToSwap');
const schedulePerpOneClickQuote = lazyPerps('schedulePerpOneClickQuote');
const startPerpOneClickDepositPolling = lazyPerps('startPerpOneClickDepositPolling');
const pausePerpOneClickDepositPolling = lazyPerps('pausePerpOneClickDepositPolling');
const resumePerpOneClickDepositPolling = lazyPerps('resumePerpOneClickDepositPolling');
const stopPerpOneClickDepositPolling = lazyPerps('stopPerpOneClickDepositPolling');
const executePerpOneClickDepositUI = lazyPerps('executePerpOneClickDepositUI');
const executePerpArbBridgeDepositUI = lazyPerps('executePerpArbBridgeDepositUI');
const executePerpWithdrawUI = lazyPerps('executePerpWithdrawUI');

const formatPoolApyText = lazyEarn('formatPoolApyText');
const refreshStakingMetrics = lazyEarn('refreshStakingMetrics');
const refreshEarnMetricsAsync = lazyEarn('refreshEarnMetricsAsync');
const renderEarnView = lazyEarn('renderEarnView');
const setEarnPoolFilter = lazyEarn('setEarnPoolFilter');
const handleEarnPoolSearch = lazyEarn('handleEarnPoolSearch');
const selectEarnLockTier = lazyEarn('selectEarnLockTier');
const selectStakingPool = lazyEarn('selectStakingPool');
const setEarnMaxAmount = lazyEarn('setEarnMaxAmount');
const updateEarnEstimatedOut = lazyEarn('updateEarnEstimatedOut');
const executeSelectedStake = lazyEarn('executeSelectedStake');
const executeEarnPositionAction = lazyEarn('executeEarnPositionAction');

const renderHubBiometricCardAsync = lazyHub('renderHubBiometricCardAsync');
const testBiometricAuthNow = lazyHub('testBiometricAuthNow');
const openMiningProSheet = lazyHub('openMiningProSheet');
const setMiningPoolKey = lazyHub('setMiningPoolKey');
const saveCurrentMinerAddress = lazyHub('saveCurrentMinerAddress');
const selectSavedMiner = lazyHub('selectSavedMiner');
const removeSavedMiner = lazyHub('removeSavedMiner');
const runMiningDeepQuery = lazyHub('runMiningDeepQuery');
const openWalletConnectSheet = lazyHub('openWalletConnectSheet');
const saveWalletConnectProjectId = lazyHub('saveWalletConnectProjectId');
const pasteToWcUri = lazyHub('pasteToWcUri');
const pairWalletConnectUri = lazyHub('pairWalletConnectUri');
const approveWcProposal = lazyHub('approveWcProposal');
const rejectWcProposal = lazyHub('rejectWcProposal');
const approveWcRequest = lazyHub('approveWcRequest');
const rejectWcRequest = lazyHub('rejectWcRequest');
const disconnectWcSession = lazyHub('disconnectWcSession');
const openQrScannerSheet = lazyHub('openQrScannerSheet');
const closeQrScannerSheet = lazyHub('closeQrScannerSheet');
const triggerQrScannerFileInput = lazyHub('triggerQrScannerFileInput');
const handleQrScannerFileSelect = lazyHub('handleQrScannerFileSelect');
const parseScannedAddressPayload = lazyHub('parseScannedAddressPayload');
const handleQrScanResultAsync = lazyHub('handleQrScanResultAsync');
const openContactsSheet = lazyHub('openContactsSheet');
const openContactsPicker = lazyHub('openContactsPicker');
const openSolRentReclaimSheet = lazyHub('openSolRentReclaimSheet');
const scanSolRentReclaimUI = lazyHub('scanSolRentReclaimUI');
const toggleSolRentItem = lazyHub('toggleSolRentItem');
const executeSolRentReclaimUI = lazyHub('executeSolRentReclaimUI');
const openNearStorageReclaimSheet = lazyHub('openNearStorageReclaimSheet');
const scanNearStorageReclaimUI = lazyHub('scanNearStorageReclaimUI');
const toggleNearStorageItem = lazyHub('toggleNearStorageItem');
const executeNearStorageReclaimUI = lazyHub('executeNearStorageReclaimUI');
const addContactFromSheet = lazyHub('addContactFromSheet');
const deleteContactById = lazyHub('deleteContactById');
const pickContactAddress = lazyHub('pickContactAddress');
const openWalletAddressesSheet = lazyHub('openWalletAddressesSheet');
const bindOrReplacePrlMnemonicUI = lazyHub('bindOrReplacePrlMnemonicUI');
const restoreDefaultPrlAccountUI = lazyHub('restoreDefaultPrlAccountUI');
const openNearAccountSheet = lazyHub('openNearAccountSheet');
const checkNearDomainAvailabilityUI = lazyHub('checkNearDomainAvailabilityUI');
const toggleNearBindDrawer = lazyHub('toggleNearBindDrawer');
const toggleWcAdvancedSettings = lazyHub('toggleWcAdvancedSettings');
const registerNearDomainFromHub = lazyHub('registerNearDomainFromHub');
const bindNearDomainFromHub = lazyHub('bindNearDomainFromHub');
const openNearAccessKeysSheet = lazyHub('openNearAccessKeysSheet');
const refreshNearAccessKeysSheet = lazyHub('refreshNearAccessKeysSheet');
const deleteNearAccessKeyFromSheet = lazyHub('deleteNearAccessKeyFromSheet');
const generateRotateMnemonicInSheet = lazyHub('generateRotateMnemonicInSheet');
const addNearMnemonicKeyOnlyFromSheet = lazyHub('addNearMnemonicKeyOnlyFromSheet');
const confirmRotateNearAccountKey = lazyHub('confirmRotateNearAccountKey');
const openDAppBrowserSheet = lazyHub('openDAppBrowserSheet');
const openDAppFromInput = lazyHub('openDAppFromInput');
const launchDAppUrl = lazyHub('launchDAppUrl');
const setDAppCatalogFilter = lazyHub('setDAppCatalogFilter');
const disconnectDAppOrigin = lazyHub('disconnectDAppOrigin');
const disconnectAllDAppOrigins = lazyHub('disconnectAllDAppOrigins');
const confirmDAppApproval = lazyHub('confirmDAppApproval');
const rejectDAppApproval = lazyHub('rejectDAppApproval');
const renderNearAccountSummary = lazyHub('renderNearAccountSummary');
const renderMiningTelemetry = lazyHub('renderMiningTelemetry');
const extractWcPairingUri = lazyHub('extractWcPairingUri');
const handleIncomingWcDeepLink = lazyHub('handleIncomingWcDeepLink');
const reconnectWcRelayerIfNeeded = lazyHub('reconnectWcRelayerIfNeeded');
const resolveWcMetadata = lazyHub('resolveWcMetadata');

const root = globalThis;
if (root) root.__clearPbkdf2Cache = clearPbkdf2Cache;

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
  handleIncomingWcDeepLink, reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata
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
  applyLimitRateOffsetByIndex, stepLimitDclPoint, toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, wrapNativeForLimitUI, executeLimitOrderAction, refreshLimitMarketContextAsync, refreshLimitOrdersAsync, claimLimitOrderUI, cancelLimitOrderUI, isSwapOriginSupported,
  validateSwapNearGasRequirement, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable, resolveNativeFeeDeductPlan, resolveEffectiveSwapGasPlan, prefetchSwapLiveGasAsync, evaluateSwapButtonState, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact,
  formatPoolApyText, renderLimitOrderView, resolveLimitPriceOrientation, evaluateLimitOrderState, renderPerpView, renderPerpOverviewPanel, renderPerpOrderbook, updatePerpFundingCountdown, renderPerpCandleSvg, formatPerpCandleTime,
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
  reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata
  };

if (typeof globalThis !== 'undefined') Object.assign(globalThis, globalHandlers);
if (typeof window !== 'undefined') Object.assign(window, globalHandlers);

const legacySurface = {
  ...infraNamespace,
  ...cryptoEngine,
  ...TOKEN_REGISTRY,
  ...contractsApi,
  ...intentsApi,
  ...state,
  ...NearCAUI,
  ui: NearCAUI,
  state,
  crypto: cryptoEngine,
  tokens: TOKEN_REGISTRY,
  contracts: contractsApi,
  intents: intentsApi,
  infra: infraNamespace,
  registerContractsDomainPorts,
  getContractsDomainPorts,
  installContractsDomainPorts
};
root.__NEARCA_NODE_SURFACE__ = legacySurface;

export { NearCAUI, globalHandlers, legacySurface };
