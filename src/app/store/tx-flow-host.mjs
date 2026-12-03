// UI 层 · 轻量交易预览与步骤条弹窗宿主（供 Boot/Send/Contracts 使用，避免首屏拖入整个 domain/swap）。

import { $, getContracts, getState, shortenAddr, t, toUserFriendlyError } from './legacy-core.mjs';
import { createTxFlowUi } from './tx-flow-ui.mjs';
import { resolveDefaultRecipientForChain } from '../../domain/swap/route-plan.mjs';
import { isOneClickBestQuote } from '../../domain/swap/quote-select.mjs';
import { getExplorerTxUrl } from '../../domain/wallet/token-detail-format.mjs';

export function resolveWalletEvmAddress(wallet) {
  if (!wallet) return '';
  const contracts = getContracts();
  if (contracts && typeof contracts.resolveWalletEvmSender === 'function') {
    return contracts.resolveWalletEvmSender(wallet) || '';
  }
  return wallet.evmPrivateKey ? (wallet.evmAddress || wallet.mpcEvmAddress || '') : (wallet.mpcEvmAddress || wallet.evmAddress || '');
}

export function getWalletDefaultRecipientForChain(wallet, blockchain) {
  return resolveDefaultRecipientForChain(wallet, blockchain, { resolveEvmAddress: resolveWalletEvmAddress });
}

export function isDirectOneClickQuote(quoteData) {
  return isOneClickBestQuote(quoteData);
}

let __txFlowUiApi = null;
export function __txFlowUi() {
  if (!__txFlowUiApi) {
    __txFlowUiApi = createTxFlowUi({
      $, t, shortenAddr,
      getState,
      getWalletDefaultRecipientForChain,
      isDirectOneClickQuote,
      getExplorerTxUrl,
      toUserFriendlyError
    });
  }
  return __txFlowUiApi;
}

export function isTxFlowBusy() { return __txFlowUi().isTxFlowBusy(); }
export function getTxFlowChainName(chainKey) { return __txFlowUi().getTxFlowChainName(chainKey); }
export function closeTxFlowModal() { return __txFlowUi().closeTxFlowModal(); }
export function formatTxFlowUsd(val) { return __txFlowUi().formatTxFlowUsd(val); }
export function formatTxFlowNum(val, maxDec = 6) { return __txFlowUi().formatTxFlowNum(val, maxDec); }
export function buildSwapTxFlowPlan(input) { return __txFlowUi().buildSwapTxFlowPlan(input); }
export function openTxPreviewModalAsync(previewConfig) { return __txFlowUi().openTxPreviewModalAsync(previewConfig); }
export function createTxStepperController(titleOrConfig, initialSteps = []) { return __txFlowUi().createTxStepperController(titleOrConfig, initialSteps); }
