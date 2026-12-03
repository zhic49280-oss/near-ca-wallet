// UI 层 · 统一发送弹窗装配（原 src/app/legacy/surface/send.mjs，装配上提到 store）。
//
// 唯一实现：src/app/store/send-sheet.mjs（弹窗编排）与 src/app/store/send-receipt.mjs（回执/确认摘要），
// 字段区/回执/路由摘要仍由 Preact 面板独占渲染。本文件只做宿主端口注入与同名转发。
// 会反向依赖本文件的旧表面（navigation / swap / swap-exec）经 store/host-ports.mjs 惰性端口表解析；
// 本文件自身可静态 import 单向依赖的下沉模块（wallet-host / security-host / store/*）。

import { shared } from './legacy-shared-state.mjs';
import { $, ensureEthersLoaded, formatBal, getContracts, getCrypto, getIntents, getState, getTokens, isValidHttpsUrl, resetFormFields, shortenAddr, showToast, t, toUserFriendlyError } from './legacy-core.mjs';
import { DEFAULT_VISIBLE_SYMBOLS, applyOptimisticChainSpend, buildAllOnChainAssetGroups, getExplorerTxUrl, getSymbolPrice, openTxDetailSheet, recordWalletActivity, refreshAllBalancesAsync } from './wallet-host.mjs';
import { verifySecurityAuthAsync } from './security-host.mjs';
import { hostDeps, legacyHostPort } from './host-ports.mjs';
import { setPanelProps } from './useWalletStore.js';
import { resolveWalletNativeBalanceForToken } from '../../domain/send/index.mjs';
import { createSendReceipt } from './send-receipt.mjs';
import { createSendSheet } from './send-sheet.mjs';

// ==================== Unified Send Sheet ====================
// 唯一实现 src/app/store/send-sheet.mjs；字段区/回执/路由摘要仍由 Preact 面板独占渲染。
export const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
const __defaultSendFramework = {
  setPanelProps,
  resolveWalletNativeBalanceForToken
};
export function __sendFramework() {
  return legacyHostPort('testHooks.sendFramework')
    || legacyHostPort('testHooks.framework')
    || __defaultSendFramework;
}

const __sendSheetApi = createSendSheet(hostDeps({
  $, getState, getTokens, getContracts, getIntents, getCrypto,
  t, showToast, formatBal, shortenAddr, toUserFriendlyError, resetFormFields, ensureEthersLoaded,
  buildAllOnChainAssetGroups,
  recordWalletActivity, applyOptimisticChainSpend, verifySecurityAuthAsync, refreshAllBalancesAsync,
  resetSendTxReceipt, renderSendTxReceipt, buildSendTxFlowPlan,
  evmChainKeys: EVM_CHAIN_KEYS, defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
  getCrossQuoteTimer: () => shared.sendCrossQuoteTimer, setCrossQuoteTimer: (v) => { shared.sendCrossQuoteTimer = v; },
  getFramework: __sendFramework
}));

export function __sendSheet() { return __sendSheetApi; }

export function openSendSheet(opts = {}) { return __sendSheet().openSendSheet(opts); }
export function handleSendAssetChange(symbol) { return __sendSheet().handleSendAssetChange(symbol); }
export function getSelectedSendAsset() { return __sendSheet().getSelectedSendAsset(); }
export function updateSendAvailabilityUI(sourceKey) { return __sendSheet().updateSendAvailabilityUI(sourceKey); }
export function handleSendAmountInput(opts = {}) { return __sendSheet().handleSendAmountInput(opts); }
export function applySendMaxSpendableFix() { return __sendSheet().applySendMaxSpendableFix(); }
export function setSendMaxAmount() { return __sendSheet().setSendMaxAmount(); }
export function pasteToSendAddress() { return __sendSheet().pasteToSendAddress(); }
export function handleSendRecipientInput(value) { return __sendSheet().handleSendRecipientInput(value); }
export function executeUnifiedSend() { return __sendSheet().executeUnifiedSend(); }
export function renderSendEvmChainPills() { return __sendSheet().renderSendEvmChainPills(); }
export function setSendTargetEvmChain(chainKey) { return __sendSheet().setSendTargetEvmChain(chainKey); }
export function resolveEffectiveSendGasPlan(wallet, asset) { return __sendSheet().resolveEffectiveSendGasPlan(wallet, asset); }
export function prefetchSendLiveGasAsync(force = false) { return __sendSheet().prefetchSendLiveGasAsync(force); }
export function checkChainAddressValid(crypto, net, addr) { return __sendSheet().checkChainAddressValid(crypto, net, addr); }
export function getSendSourceEntriesForWallet(wallet) { return __sendSheet().getSendSourceEntriesForWallet(wallet); }
export function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) { return __sendSheet().getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress); }
export function isNativeSendAsset(asset) { return __sendSheet().isNativeSendAsset(asset); }
export function sendDec(asset, fallback = 8) { return __sendSheet().sendDec(asset, fallback); }
export function requireSendDomain(feature) { return __sendSheet().requireSendDomain(feature); }
export function pushSendPanelProps(slotId, props) { return __sendSheet().pushSendPanelProps(slotId, props); }

// 回执面板（#send-tx-receipt）与确认步骤摘要：唯一实现 src/app/store/send-receipt.mjs，
// 视图模型在 src/domain/send/{receipt,preview}.mjs；本文件只做宿主注入与同名转发。
const __sendReceiptApi = createSendReceipt(hostDeps({
  $, t, formatBal, shortenAddr, isValidHttpsUrl, getExplorerTxUrl, openTxDetailSheet, getSymbolPrice
}));

export function __sendReceipt() { return __sendReceiptApi; }
export function resetSendTxReceipt() { return __sendReceipt().resetSendTxReceipt(); }
export function renderSendTxReceipt(args) { return __sendReceipt().renderSendTxReceipt(args); }
export function buildSendTxFlowPlan(args) { return __sendReceipt().buildSendTxFlowPlan(args); }

// ==================== Send 执行/跨链报价 ====================
// 唯一实现在 src/app/store/send-sheet.mjs；这里只保留同名转发（定时器句柄仍在 shared）。
export function scheduleSendCrossQuoteAsync(args) { return __sendSheet().scheduleSendCrossQuoteAsync(args); }
export function updateSendRoutePreview(triggerAsyncQuote = true) { return __sendSheet().updateSendRoutePreview(triggerAsyncQuote); }
export function isOneClickAsset(tok, chain) { return __sendSheet().isOneClickAsset(tok, chain); }
export function resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain = 'eth') { return __sendSheet().resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain); }
export async function dispatchOnChainSend(args) { return __sendSheet().dispatchOnChainSend(args); }

// 兼容出口：旧层通过 __sendFramework 取 Preact 挂载点；__sendSheetApi 供接线测试断言同一实现。
export { __sendSheetApi };
