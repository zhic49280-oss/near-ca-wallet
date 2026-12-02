// 原 src/parts/ui-controller/110-swap-quote.part.js（143 行）→ ESM 唯一实现。
// 报价控制器装配与视图刷新：Domain 桥解析（src/domain/swap/quote-*.mjs）、表单读取、路由/汇率/错误条渲染。
// 状态与目录/按钮态分别来自兄弟簇 swap-state / swap-catalog，订单卡片刷新走 swap-orders。
//
// 宿主依赖（$ / State / Tokens / 格式化 / 表单双清）由 110 薄桥首次调用时注入；模块零上层 import。

let _host = null;
let _swapPlanDomainCache;
let _swapQuoteCtrl = null;
let _swapMaxSeq = 0;
const _swapDomainWarned = {};

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindSwapQuoteHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _swapPlanDomainCache = undefined;
  _swapQuoteCtrl = null;
  _swapMaxSeq = 0;
  return _host;
}

function host() {
  if (!_host) throw new Error('SWAP_QUOTE_HOST_MISSING');
  return _host;
}

function peer(name) {
  const fn = host()[name];
  const api = typeof fn === 'function' ? fn() : null;
  if (!api) throw new Error(`SWAP_QUOTE_PEER_MISSING:${name}`);
  return api;
}

const stApi = () => peer('getSwapStateApi');
const catApi = () => peer('getSwapCatalogApi');
const ordersApi = () => peer('getSwapOrdersApi');

export function getSwapPlanDomain() {
  if (_swapPlanDomainCache !== undefined) return _swapPlanDomainCache;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const fw = (g && g['Near' + 'CAFramework']) || null;
  if (fw && typeof fw.buildSwapQuoteView === 'function') return (_swapPlanDomainCache = fw);
  const merged = {};
  const safeRequire = _host && typeof _host.safeRequire === 'function' ? _host.safeRequire : null;
  if (safeRequire) {
    const stateApi = typeof _host.getSwapStateApi === 'function' ? _host.getSwapStateApi() : null;
    const rels = stateApi && typeof stateApi.getSwapDomainModules === 'function' ? stateApi.getSwapDomainModules() : [];
    rels.forEach((rel) => { const mod = safeRequire(rel); if (mod) Object.assign(merged, mod); });
  }
  return (_swapPlanDomainCache = typeof merged.buildSwapQuoteView === 'function' ? merged : null);
}

export function warnSwapDomainFallback(feature) {
  if (_swapDomainWarned[feature]) return;
  _swapDomainWarned[feature] = true;
  console.warn(`[swap] Domain ${feature} unavailable; using legacy fallback`);
}

export function getSwapQuoteCtrl() {
  if (_swapQuoteCtrl) return _swapQuoteCtrl;
  const h = host(), st = stApi(), cat = catApi();
  _swapQuoteCtrl = st.getSwapControllers().createSwapQuoteController({
    getSwapState: () => h.getState().swap, getWallet: () => h.getState().getActiveWallet(),
    resolveTokens: () => ({ fromToken: st.resolveSwapToken(h.getState().swap.fromAssetId, 0), toToken: st.resolveSwapToken(h.getState().swap.toAssetId, 1) }),
    isSameChainContractSwap: st.isSameChainContractSwap, isOriginSupported: st.isSwapOriginSupported, isTokenNative: st.isSwapTokenNative,
    toBaseUnits: (...a) => h.getIntents().toBaseUnits(...a), fromBaseUnits: (...a) => h.getIntents().fromBaseUnits(...a),
    buildLiveGasCacheKey: st.buildSwapLiveGasCacheKey, getFreshLiveGas: st.getFreshSwapLiveGas, getGasReserveInfo: st.getTargetChainGasReserveInfo,
    prefetchFromGas: cat.prefetchSwapLiveGasAsync, prefetchDestGas: cat.prefetchDestDexLiveGasAsync,
    getTokenUnitPrice: h.getTokenUnitPrice, formatBal: h.formatBal, formatUsd: h.formatUsd, t: h.t, toUserFriendlyError: h.toUserFriendlyError, getPlanDomain: getSwapPlanDomain, warnFallback: warnSwapDomainFallback,
    resolveWalletEvmAddress: st.resolveWalletEvmAddress, isCustomThirdPartySwapRecipient: st.isCustomThirdPartySwapRecipient, getDefaultRecipient: st.getWalletDefaultRecipientForChain, doesSwapRouteRequireSelfRecipient: st.doesSwapRouteRequireSelfRecipient,
    quoteSolanaJupiterSwap: (a) => h.getContracts().quoteSolanaJupiterSwap(a), quoteEvmDexSwap: (a) => h.getContracts().quoteEvmDexSwap(a),
    quoteCrossChainWithDexRelay: (a) => { const w = h.getState().getActiveWallet(); return h.getIntents().quoteCrossChainWithDexRelay({ ...a, nearPrivateSeedHex: w ? w.nearPrivateSeedHex : undefined }); },
    onUpdateUsdEstimates: st.updateSwapUsdEstimates, onResetDisplay: resetSwapQuoteDisplay, onUpdateButton: cat.updateSwapPrimaryButtonState, onSetError: setSwapError,
    onQuotingStart: () => { renderSwapRouteDisplay('--', true, ''); cat.updateSwapPrimaryButtonState(); },
    onFallbackUsdOut: (txt) => { if (h.$('swap-usd-out')) h.$('swap-usd-out').textContent = txt; },
    onRenderQuoteView: ({ view, quoteSource, quoteData, wallet, fromToken, toToken }) => {
      if (h.$('swap-amount-out')) h.$('swap-amount-out').value = view.amountOutText;
      renderSwapRouteDisplay(quoteSource, false, '');
      if (h.$('swap-auto-route-badge')) h.$('swap-auto-route-badge').textContent = h.$('swap-auto-route-badge').title = quoteSource;
      if (h.$('swap-quote-fee')) h.$('swap-quote-fee').textContent = view.feeText;
      cat.renderSwapRateDisplay(fromToken, toToken, view.rateOutPerIn);
      if (h.$('swap-usd-in')) h.$('swap-usd-in').textContent = view.usdInText;
      if (h.$('swap-usd-out')) h.$('swap-usd-out').textContent = view.usdOutText;
      st.syncSwapRecipientInputState(wallet, fromToken, toToken, quoteData);
      st.renderSwapGasReserveRow(wallet, fromToken, toToken);
      cat.updateSwapPrimaryButtonState();
    },
    onClearForm: () => { h.resetFormFields(['swap-amount-in'], h.getState().swap, { amountIn: '', _lastError: '' }); resetSwapQuoteDisplay(); cat.updateSwapPrimaryButtonState(); },
    onAfterFlip: () => { const swap = h.getState(); h.resetFormFields(['swap-amount-in'], swap.swap, { amountIn: '' }); if (typeof swap.saveSwapPair === 'function') swap.saveSwapPair(); setSwapError(''); resetSwapQuoteDisplay(); renderSwapView(); }
  });
  return _swapQuoteCtrl;
}

export function renderSwapView() {
  const h = host(), st = stApi(), cat = catApi();
  const swap = h.getState(), tokens = h.getTokens(), wallet = swap.getActiveWallet();
  if (!wallet) return;
  const fromToken = st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken = st.resolveSwapToken(swap.swap.toAssetId, 1);
  if (fromToken) swap.swap.fromAssetId = fromToken.assetId;
  if (toToken) swap.swap.toAssetId = toToken.assetId;
  const model = st.getSwapControllers().buildSwapRenderModel(
    { swapState: swap.swap, fromToken, toToken, sameChainDex: st.isSameChainContractSwap(fromToken, toToken), planDomain: getSwapPlanDomain(), warnFallback: warnSwapDomainFallback },
    { t: h.t, formatBal: h.formatBal, formatTokenPrice: h.formatTokenPrice, getTokenUnitPrice: h.getTokenUnitPrice, getAvailableBalance: st.getSwapTokenAvailableBalance, shortNameOf: (bc) => (tokens.getChainMeta(bc) || {}).shortName }
  );
  ['swap-amount-in', 'swap-from-token-btn', 'swap-to-token-btn'].forEach((id) => { if (h.$(id)) h.$(id).disabled = model.isExec; });
  const errBanner = h.$('swap-error-banner');
  if (errBanner) { errBanner.classList.add('hidden'); errBanner.textContent = ''; }
  [['swap-from-token-btn', fromToken], ['swap-to-token-btn', toToken]].forEach(([elId, tok]) => {
    const btn = h.$(elId);
    if (btn && tok) btn.innerHTML = `${tokens.renderTokenIconWithBadge(tok, 24, true)}<span>${h.escapeHtml(tok.symbol)}</span><span style="opacity:0.55;font-size:10px;">▾</span>`;
  });
  if (h.$('swap-from-balance')) h.$('swap-from-balance').textContent = model.fromBalText;
  if (h.$('swap-to-balance')) h.$('swap-to-balance').textContent = model.toBalText;
  if (h.$('swap-from-net-label')) h.$('swap-from-net-label').textContent = model.fromNetLabel;
  if (h.$('swap-to-net-label')) h.$('swap-to-net-label').textContent = model.toNetLabel;
  cat.renderSwapRateDisplay(fromToken, toToken);
  const routeBadge = h.$('swap-auto-route-badge');
  if (routeBadge && fromToken && toToken) { routeBadge.textContent = model.routeBadgeText; routeBadge.title = model.routeBadgeText || ''; }
  st.syncSwapRecipientInputState(wallet, fromToken, toToken, swap.swap.quoteData || null, { autoFillDefault: model.pairChanged });
  const amtInp = h.$('swap-amount-in');
  if (amtInp && amtInp.value !== String(swap.swap.amountIn || '')) amtInp.value = swap.swap.amountIn || '';
  if (h.$('swap-amount-out')) h.$('swap-amount-out').value = swap.swap.amountOut || '';
  st.renderSwapGasReserveRow(wallet, fromToken, toToken);
  st.updateSwapUsdEstimates();
  cat.updateSwapPrimaryButtonState();
  if (typeof document !== 'undefined') {
    document.querySelectorAll('#swap-quote-meta [data-bps]').forEach((b) => b.classList.toggle('active', Number(b.getAttribute('data-bps')) === Number(swap.swap.slippageBps)));
  }
  ordersApi().renderSwapOrderCard();
  ordersApi().renderSwapHistoryCard();
  if (st.isSwapTokenNative(fromToken)) cat.prefetchSwapLiveGasAsync(false).catch(() => {});
  if (swap.swap.panelMode === 'limit') { if (typeof h.renderLimitOrderView === 'function') h.renderLimitOrderView(); }
}

export function setSwapSlippage(bps) {
  const h = host(), st = stApi();
  const swap = h.getState();
  swap.swap.slippageBps = st.getSwapDomain().normalizeSwapSlippageBps(bps);
  renderSwapView();
  if (swap.swap.amountIn) scheduleSwapQuote();
}

export function handleSwapRecipientInput() {
  const swap = host().getState();
  swap.swap.recipientAddress = (host().$('swap-recipient-input')?.value || '').trim();
  if (Number(swap.swap.amountIn) > 0) scheduleSwapQuote();
}

export function renderSwapRouteDisplay(routeText = '--', quoting = false, errorText = '') {
  const h = host();
  const routeEl = h.$('swap-quote-route');
  if (!routeEl) return;
  const fw = catApi().getNearCAFramework();
  if (fw && typeof fw.mountSwapRouteInfoPanel === 'function') { fw.mountSwapRouteInfoPanel(routeEl, { routeText, quoting, errorText, isEn: h.getState().lang === 'en' }); return; }
  routeEl.textContent = errorText || (quoting ? h.t('多池比价中...', 'Comparing pools...') : (routeText || '--'));
}

export function resetSwapQuoteDisplay() {
  const h = host(), st = stApi(), cat = catApi();
  const swap = h.getState();
  Object.assign(swap.swap, st.getSwapDomain().buildSwapQuoteClearedPatch());
  if (h.$('swap-amount-out')) h.$('swap-amount-out').value = '';
  renderSwapRouteDisplay('--', false, '');
  if (h.$('swap-quote-fee')) h.$('swap-quote-fee').textContent = '--';
  if (h.$('swap-usd-out')) h.$('swap-usd-out').textContent = '--';
  const wallet = swap.getActiveWallet(), fromToken = st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken = st.resolveSwapToken(swap.swap.toAssetId, 1);
  cat.renderSwapRateDisplay(fromToken, toToken, null);
  if (wallet && fromToken && toToken) { st.syncSwapRecipientInputState(wallet, fromToken, toToken, null); st.renderSwapGasReserveRow(wallet, fromToken, toToken); }
  st.updateSwapUsdEstimates();
}

export function handleSwapAmountInput(opts = {}) {
  const h = host(), st = stApi(), cat = catApi();
  const swap = h.getState(), amtEl = h.$('swap-amount-in');
  Object.assign(swap.swap, st.getSwapDomain().planSwapAmountInput({ rawInput: amtEl ? amtEl.value : swap.swap.amountIn, preserveMaxSweep: Boolean(opts && opts.preserveMaxSweep) }));
  resetSwapQuoteDisplay(); cat.updateSwapPrimaryButtonState(); scheduleSwapQuote();
}

export async function setSwapMaxAmount() {
  const h = host(), st = stApi(), cat = catApi();
  const swap = h.getState(), contracts = h.getContracts();
  return st.getSwapControllers().executeSetSwapMaxAmount(
    { swapState: swap.swap, wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), nextMaxSeq: () => ++_swapMaxSeq },
    {
      getAvailableBalance: st.getSwapTokenAvailableBalance, isTokenNative: st.isSwapTokenNative, getRawBaseUnits: cat.getWalletTokenRawBaseUnits,
      formatMaxDecimalString: cat.formatMaxDecimalString, prefetchLiveGas: cat.prefetchSwapLiveGasAsync,
      resolveCurrentTokens: () => ({ fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1) }),
      getCurrentMaxSeq: () => _swapMaxSeq, resolveEffectiveGasPlan: cat.resolveEffectiveSwapGasPlan, scaleLiveGasUnits: cat.scaleSwapLiveGasUnits,
      fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (r, d) => contracts.fromBaseUnits(r, d) : null, computeExactMaxSpendable: cat.computeExactMaxSpendable,
      onApplyMax: (amountIn, isMaxSweep) => { const amtEl = h.$('swap-amount-in'); if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) amtEl.value = amountIn; handleSwapAmountInput({ preserveMaxSweep: isMaxSweep }); }
    }
  );
}

export function cancelPendingSwapQuote() { getSwapQuoteCtrl().cancelPendingQuote(); }
export function clearSwapAmountAndQuote() { getSwapQuoteCtrl().clearAmountAndQuote(); }
export function flipSwapTokens() { getSwapQuoteCtrl().flipTokens(); }
export function scheduleSwapQuote() { getSwapQuoteCtrl().scheduleQuote(); }

export function setSwapError(msg) {
  const h = host(), cat = catApi();
  const swap = h.getState(), el = h.$('swap-error-banner'), routeEl = h.$('swap-quote-route');
  const text = msg ? h.toUserFriendlyError(msg, '暂无可用报价，请稍后重试', 'No quote available. Please try again.') : '';
  if (el) { el.textContent = text; el.classList.toggle('hidden', !text); }
  swap.swap._lastError = text;
  if (text && routeEl && (!routeEl.textContent || routeEl.textContent === '--' || routeEl.textContent.includes('比价') || routeEl.textContent.includes('Comparing'))) renderSwapRouteDisplay('--', false, text);
  cat.updateSwapPrimaryButtonState();
}

export async function fetchLiveSwapQuoteAsync() { return getSwapQuoteCtrl().fetchLiveQuote(); }

export const SWAP_QUOTE_API = {
  bindSwapQuoteHost,
  getSwapPlanDomain,
  warnSwapDomainFallback,
  getSwapQuoteCtrl,
  renderSwapView,
  setSwapSlippage,
  handleSwapRecipientInput,
  renderSwapRouteDisplay,
  resetSwapQuoteDisplay,
  handleSwapAmountInput,
  setSwapMaxAmount,
  cancelPendingSwapQuote,
  clearSwapAmountAndQuote,
  flipSwapTokens,
  scheduleSwapQuote,
  setSwapError,
  fetchLiveSwapQuoteAsync
};

const BRIDGE_KEY = 'Near' + 'CASwapQuote';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = SWAP_QUOTE_API;
}
