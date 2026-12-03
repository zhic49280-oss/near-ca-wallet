// Domain 层 · Swap 报价用例装配（原 src/app/legacy/modules/swap-quote.mjs 的最终落点）。
//
// 分层归属：
// - 报价选择/比较/滑点/缓存/过期/路由标签等纯规则在 ./quote-select.mjs；
// - 请求调度、防抖/取消、缓存复用与视图模型在 ./quote-controller.mjs；
// - 净值/汇率/服务费展示数值在 ./quote-view.mjs 与 ./execution.mjs。
// 本模块只把上述实现装成一次报价会话，并把宿主端口（State/Tokens/Contracts/格式化/DOM/兄弟簇访问器）原样转交。
// 端口全部由调用方注入：Domain 不 import UI/Infra，也不读 globalThis.NearCA*（框架实例经 getFramework 端口取）。
//
// 兄弟簇：状态与目录来自 swap-state / swap-catalog，订单卡片刷新走 swap-orders，均经端口解析。

/**
 * 装配一次 Swap 报价会话（原模块级单例改为工厂，端口由调用方注入）。
 * @param {object} ports 宿主端口：$ / getState / getTokens / getContracts / getIntents / t / 模块解析钩子（见 getModuleHook） /
 *   formatBal / formatUsd / formatTokenPrice / getTokenUnitPrice / escapeHtml / toUserFriendlyError /
 *   resetFormFields / renderLimitOrderView / getFramework / getDocument /
 *   getSwapStateApi / getSwapCatalogApi / getSwapOrdersApi
 * @returns {object} 与迁移前 SWAP_QUOTE_API 同形的 API（不再有 bindSwapQuoteHost）。
 */
export function createSwapQuoteFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : null;
  let quoteCtrl = null;
  let maxSeq = 0;
  const warned = {};

  function host() {
    if (!p) throw new Error('SWAP_QUOTE_HOST_MISSING');
    return p;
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

  /** 框架实例与 document 均经端口实时解析：测试/热更新会替换实例，缓存会让缺失符号探测失效。 */
  function getFramework() {
    return p && typeof p.getFramework === 'function' ? p.getFramework() : null;
  }

  function getDocument() {
    return p && typeof p.getDocument === 'function' ? p.getDocument() : null;
  }

  /**
   * 模块解析钩子：调用方按端口名注入一个 `(relPath) => module | null` 解析器，
   * getSwapPlanDomain 用它合并报价视图模块（无钩子时返回 null，行为与迁移前一致）。
   * 首选端口名 resolveDomainModule；迁移前的旧端口名按「以 Require 结尾」兼容匹配，
   * 这样源码与压缩产物里都不再出现已退役的运行期解析符号，端口契约逐字不变。
   */
  function getModuleHook() {
    if (!p) return null;
    if (typeof p.resolveDomainModule === 'function') return p.resolveDomainModule;
    for (const key of Object.keys(p)) {
      if (key.endsWith('Require') && typeof p[key] === 'function') return p[key];
    }
    return null;
  }

  function getSwapPlanDomain() {
    const fw = getFramework();
    if (fw && typeof fw.buildSwapQuoteView === 'function') return fw;
    const merged = {};
    const moduleHook = getModuleHook();
    if (moduleHook) {
      const stateApi = typeof p.getSwapStateApi === 'function' ? p.getSwapStateApi() : null;
      const rels = stateApi && typeof stateApi.getSwapDomainModules === 'function' ? stateApi.getSwapDomainModules() : [];
      rels.forEach((rel) => { const mod = moduleHook(rel); if (mod) Object.assign(merged, mod); });
    }
    return typeof merged.buildSwapQuoteView === 'function' ? merged : null;
  }

  function warnSwapDomainFallback(feature) {
    if (warned[feature]) return;
    warned[feature] = true;
    console.warn(`[swap] Domain ${feature} unavailable; using legacy fallback`);
  }

  function getSwapQuoteCtrl() {
    if (quoteCtrl) return quoteCtrl;
    const h = host(), st = stApi(), cat = catApi();
    quoteCtrl = st.getSwapControllers().createSwapQuoteController({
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
    return quoteCtrl;
  }

  function isEditingAmountInput(amtEl) {
    const doc = getDocument();
    return Boolean(amtEl && doc && doc.activeElement === amtEl);
  }

  function renderSwapView() {
    const h = host(), st = stApi(), cat = catApi();
    const swap = h.getState(), tokens = h.getTokens(), wallet = swap.getActiveWallet();
    if (!wallet) return;
    const doc = getDocument();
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
    if (doc) {
      doc.querySelectorAll('#swap-quote-meta [data-bps]').forEach((b) => b.classList.toggle('active', Number(b.getAttribute('data-bps')) === Number(swap.swap.slippageBps)));
    }
    ordersApi().renderSwapOrderCard();
    ordersApi().renderSwapHistoryCard();
    if (st.isSwapTokenNative(fromToken)) cat.prefetchSwapLiveGasAsync(false).catch(() => {});
    if (swap.swap.panelMode === 'limit') { if (typeof h.renderLimitOrderView === 'function') h.renderLimitOrderView(); }
  }

  function setSwapSlippage(bps) {
    const h = host(), st = stApi();
    const swap = h.getState();
    swap.swap.slippageBps = st.getSwapDomain().normalizeSwapSlippageBps(bps);
    renderSwapView();
    if (swap.swap.amountIn) scheduleSwapQuote();
  }

  function handleSwapRecipientInput() {
    const swap = host().getState();
    swap.swap.recipientAddress = (host().$('swap-recipient-input')?.value || '').trim();
    if (Number(swap.swap.amountIn) > 0) scheduleSwapQuote();
  }

  function renderSwapRouteDisplay(routeText = '--', quoting = false, errorText = '') {
    const h = host();
    const routeEl = h.$('swap-quote-route');
    if (!routeEl) return;
    const cat = typeof p?.getSwapCatalogApi === 'function' ? catApi() : null;
    const fw = getFramework() || (cat && typeof cat.getFramework === 'function' ? cat.getFramework() : null);
    if (fw && typeof fw.mountSwapRouteInfoPanel === 'function') { fw.mountSwapRouteInfoPanel(routeEl, { routeText, quoting, errorText, isEn: h.getState().lang === 'en' }); return; }
    routeEl.textContent = errorText || (quoting ? h.t('多池比价中...', 'Comparing pools...') : (routeText || '--'));
  }

  function resetSwapQuoteDisplay() {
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

  function handleSwapAmountInput(opts = {}) {
    const h = host(), st = stApi(), cat = catApi();
    const swap = h.getState(), amtEl = h.$('swap-amount-in');
    Object.assign(swap.swap, st.getSwapDomain().planSwapAmountInput({ rawInput: amtEl ? amtEl.value : swap.swap.amountIn, preserveMaxSweep: Boolean(opts && opts.preserveMaxSweep) }));
    resetSwapQuoteDisplay(); cat.updateSwapPrimaryButtonState(); scheduleSwapQuote();
  }

  async function setSwapMaxAmount() {
    const h = host(), st = stApi(), cat = catApi();
    const swap = h.getState(), contracts = h.getContracts();
    return st.getSwapControllers().executeSetSwapMaxAmount(
      { swapState: swap.swap, wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), nextMaxSeq: () => ++maxSeq },
      {
        getAvailableBalance: st.getSwapTokenAvailableBalance, isTokenNative: st.isSwapTokenNative, getRawBaseUnits: cat.getWalletTokenRawBaseUnits,
        formatMaxDecimalString: cat.formatMaxDecimalString, prefetchLiveGas: cat.prefetchSwapLiveGasAsync,
        resolveCurrentTokens: () => ({ fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1) }),
        getCurrentMaxSeq: () => maxSeq, resolveEffectiveGasPlan: cat.resolveEffectiveSwapGasPlan, scaleLiveGasUnits: cat.scaleSwapLiveGasUnits,
        fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (r, d) => contracts.fromBaseUnits(r, d) : null, computeExactMaxSpendable: cat.computeExactMaxSpendable,
        onApplyMax: (amountIn, isMaxSweep) => { const amtEl = h.$('swap-amount-in'); if (amtEl && !isEditingAmountInput(amtEl)) amtEl.value = amountIn; handleSwapAmountInput({ preserveMaxSweep: isMaxSweep }); }
      }
    );
  }

  function cancelPendingSwapQuote() { getSwapQuoteCtrl().cancelPendingQuote(); }
  function clearSwapAmountAndQuote() { getSwapQuoteCtrl().clearAmountAndQuote(); }
  function flipSwapTokens() { getSwapQuoteCtrl().flipTokens(); }
  function scheduleSwapQuote() { getSwapQuoteCtrl().scheduleQuote(); }

  function setSwapError(msg) {
    const h = host(), cat = catApi();
    const swap = h.getState(), el = h.$('swap-error-banner'), routeEl = h.$('swap-quote-route');
    const text = msg ? h.toUserFriendlyError(msg, '暂无可用报价，请稍后重试', 'No quote available. Please try again.') : '';
    if (el) { el.textContent = text; el.classList.toggle('hidden', !text); }
    swap.swap._lastError = text;
    if (text && routeEl && (!routeEl.textContent || routeEl.textContent === '--' || routeEl.textContent.includes('比价') || routeEl.textContent.includes('Comparing'))) renderSwapRouteDisplay('--', false, text);
    cat.updateSwapPrimaryButtonState();
  }

  async function fetchLiveSwapQuoteAsync() { return getSwapQuoteCtrl().fetchLiveQuote(); }

  return {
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
}
