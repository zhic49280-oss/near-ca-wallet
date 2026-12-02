// UI 层 · 兑换状态外观（迁移自 legacy/modules/swap-state.mjs）。
//
// 规则全在 src/domain/swap/*：本模块只做「读 State / 目录缓存 / 调 Domain / 把结果写回 DOM」，
// 并向同簇（swap-catalog / swap-quote / swap-orders）提供 getSwapStateApi 的同一份实现。
// Domain 一律真 ESM import（不再读 NearCAExecution / NearCAFramework 全局，也不再 运行期 require）。
import * as swapDomain from '../../domain/swap/index.mjs';

export const SWAP_LIVE_GAS_TTL_MS = 15_000;
/** Domain 模块清单（swap-quote 的预览计划按此顺序合并，保持与迁移前一致）。 */
const SWAP_DOMAIN_MODULES = [
  './domain/swap/execution.mjs', './domain/swap/catalog.mjs', './domain/swap/form-state.mjs',
  './domain/swap/button-state.mjs', './domain/swap/price-impact.mjs', './domain/swap/amounts.mjs',
  './domain/swap/quote-select.mjs', './domain/swap/quote-view.mjs', './domain/swap/preflight.mjs',
  './domain/swap/route-plan.mjs', './domain/swap/stage-amount.mjs', './domain/swap/recovery.mjs',
  './domain/swap/origin-deposit.mjs', './domain/swap/catalog-controller.mjs',
  './domain/swap/quote-controller.mjs', './domain/swap/order-controller.mjs'
];

export function getSwapDomainModules() { return SWAP_DOMAIN_MODULES.slice(); }

/**
 * 创建兑换状态 API。
 *
 * @param {object} deps 宿主端口：$ / getState / getTokens / getContracts / getIntents / t / evmChainKeys /
 *   getSymbolPrice / formatBal / formatUsd / getTokenUnitPrice / getWalletNativeBalanceForToken /
 *   getSwapCatalogApi（仅按钮态刷新；同簇单向依赖）
 */
export function createSwapState(deps = {}) {
  const _deps = deps && typeof deps === 'object' ? deps : null;
  let _swapCatalogCacheState = { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };

  function host() {
    if (!_deps) throw new Error('SWAP_STATE_HOST_MISSING');
    return _deps;
  }

  /** 单测用：把实例缓存恢复到冷启动。 */
  function resetSwapStateModule() {
    _swapCatalogCacheState = { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };
  }

  function getSwapDomain() { return swapDomain; }
  function getSwapControllers() { return swapDomain; }

  function getSwapTokenCatalog() {
    const h = host();
    const st = h.getState();
    const tokens = h.getTokens();
    return swapDomain.resolveCachedSwapCatalog(_swapCatalogCacheState, {
      coreTokens: tokens.UNIFIED_CORE_TOKENS || [], prlPrice: h.getSymbolPrice('PRL'),
      dexTokens: Object.values(tokens.DEX_CHAIN_TOKENS || {}).flat(), dynamicTokens: st.dynamicSolTokens || [], liveTokens: st.liveTokens || []
    });
  }

  function resolveSwapToken(assetId, fallbackIdx = 0) { return swapDomain.findSwapCatalogToken(getSwapTokenCatalog(), assetId, fallbackIdx); }

  function getSwapTokenAvailableBalance(token) {
    const h = host();
    const wallet = h.getState().getActiveWallet();
    return (!wallet || !token) ? null : h.getWalletNativeBalanceForToken(wallet, token.blockchain, token.symbol, token.contractAddress);
  }

  function isSameChainContractSwap(fromToken, toToken) { return swapDomain.isSameChainContractSwap(fromToken, toToken, host().evmChainKeys); }
  function isPrlSwapToken(tok) { return swapDomain.isPrlSwapToken(tok); }
  function isSwapOriginSupported(token) { return swapDomain.isSwapOriginSupported(token, host().evmChainKeys); }

  function getSwapExecutionModule() {
    return typeof swapDomain.getTargetChainGasReserveInfo === 'function' ? swapDomain : null;
  }

  function getSwapExecutionBridge() {
    const mod = getSwapExecutionModule();
    if (!mod) throw new Error('Swap execution Domain module unavailable (src/domain/swap/execution.mjs)');
    return mod;
  }

  function getSwapExecutionDeps() {
    const h = host();
    const contracts = h.getContracts(), intents = h.getIntents();
    return {
      evmChainKeys: h.evmChainKeys, destGasTtlMs: SWAP_LIVE_GAS_TTL_MS, now: () => Date.now(),
      gasBuffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {}, t: h.t,
      fromBaseUnits: intents && typeof intents.fromBaseUnits === 'function' ? (r, d) => intents.fromBaseUnits(r, d) : null,
      getDestDexLiveGas: () => (h.getState().swap && h.getState().swap._destDexLiveGas) || null,
      isNativeSwapToken: isSwapTokenNative, isSameChainContractSwap, isPrlSwapToken, isDirectOneClickQuote,
      buildLiveGasCacheKey: buildSwapLiveGasCacheKey, getFreshLiveGas: getFreshSwapLiveGas, resolveNearPlan: resolveSwapNearGasRequirementPlan
    };
  }

  function resolveSwapNearRouteNeeds(opts = {}) { return swapDomain.resolveSwapNearRouteNeeds(opts, getSwapExecutionDeps()); }
  function buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken = null, toToken = null, quoteData = null) { return swapDomain.buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData, getSwapExecutionDeps()); }

  function getFreshSwapLiveGas(cacheKey) {
    const c = host().getState().swap && host().getState().swap._liveGas;
    return (c && c.key === cacheKey && (Date.now() - c.ts) < SWAP_LIVE_GAS_TTL_MS && c.data) ? c.data : null;
  }

  function resolveSwapNearGasRequirementPlan(opts = {}) { return swapDomain.resolveSwapNearGasRequirementPlan(opts, getSwapExecutionDeps()); }
  function validateSwapNearGasRequirement(options = {}) { return getSwapExecutionBridge().validateSwapNearGasRequirement(options, getSwapExecutionDeps()); }

  function resolveWalletEvmAddress(wallet) {
    if (!wallet) return '';
    const contracts = host().getContracts();
    if (contracts && typeof contracts.resolveWalletEvmSender === 'function') return contracts.resolveWalletEvmSender(wallet) || '';
    return wallet.evmPrivateKey ? (wallet.evmAddress || wallet.mpcEvmAddress || '') : (wallet.mpcEvmAddress || wallet.evmAddress || '');
  }

  function getWalletDefaultRecipientForChain(wallet, blockchain) {
    return swapDomain.resolveDefaultRecipientForChain(wallet, blockchain, { resolveEvmAddress: resolveWalletEvmAddress });
  }

  function getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode = 'auto', quoteData = null) {
    return getSwapExecutionBridge().getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode, quoteData, getSwapExecutionDeps());
  }

  function computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride = null) {
    return getSwapExecutionBridge().computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride, getSwapExecutionDeps());
  }

  function updateSwapDetailsSummary() {
    const h = host();
    const sumEl = h.$('swap-details-summary');
    if (sumEl) sumEl.textContent = `${h.t('滑点', 'Slippage')} ${(Number(h.getState().swap.slippageBps || 100) / 100).toString()}%`;
  }

  function toggleSwapDetails() {
    const $ = host().$;
    const body = $('swap-details-body'), btn = $('swap-details-toggle');
    if (body && btn) btn.setAttribute('aria-expanded', body.classList.toggle('hidden') ? 'false' : 'true');
  }

  function renderSwapGasReserveRow(wallet, fromToken, toToken) {
    const h = host();
    const $ = h.$;
    const view = swapDomain.buildSwapGasReserveView({ wallet, fromToken, toToken, swapState: h.getState().swap }, { t: h.t, getGasReserveInfo: getTargetChainGasReserveInfo });
    if ($('swap-details-summary')) $('swap-details-summary').textContent = view.summaryText;
    const row = $('swap-gas-reserve-row');
    if (!row) return;
    row.classList.toggle('hidden', !view.showSelector);
    if (!view.showSelector) return;
    if ($('swap-gas-reserve-label')) $('swap-gas-reserve-label').textContent = view.labelText;
    const autoBtn = row.querySelector('[data-gas-mode="auto"]'), extraBtn = row.querySelector('[data-gas-mode="extra"]');
    if (autoBtn) autoBtn.textContent = view.autoText;
    if (extraBtn) extraBtn.textContent = view.extraText;
    row.querySelectorAll('[data-gas-mode]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-gas-mode') === view.activeMode));
  }

  function setSwapGasReserveMode(mode) {
    const h = host();
    const $ = h.$;
    const st = h.getState();
    st.swap.gasReserveMode = mode === 'extra' ? 'extra' : 'auto';
    const wallet = st.getActiveWallet(), fromToken = resolveSwapToken(st.swap.fromAssetId, 0), toToken = resolveSwapToken(st.swap.toAssetId, 1);
    renderSwapGasReserveRow(wallet, fromToken, toToken);
    const netUpdate = swapDomain.computeGasReserveNetUpdate(
      { wallet, fromToken, toToken, gasReserveMode: st.swap.gasReserveMode, quoteData: st.swap.quoteData },
      { getGasReserveInfo: getTargetChainGasReserveInfo, computeNetOut: computeNetSwapOutput, formatBal: h.formatBal, formatUsd: h.formatUsd, getTokenUnitPrice: h.getTokenUnitPrice }
    );
    if (netUpdate) {
      st.swap.amountOut = netUpdate.amountOut; st.swap._usdOutVal = netUpdate.usdOutVal;
      if ($('swap-amount-out')) $('swap-amount-out').value = netUpdate.amountOut;
      if ($('swap-usd-out')) $('swap-usd-out').textContent = netUpdate.usdOutText;
    }
    const catalogApi = typeof h.getSwapCatalogApi === 'function' ? h.getSwapCatalogApi() : null;
    if (catalogApi && typeof catalogApi.updateSwapPrimaryButtonState === 'function') catalogApi.updateSwapPrimaryButtonState();
  }

  function isSwapTokenNative(tok) { return swapDomain.isSwapTokenNative(tok); }
  function isDirectOneClickQuote(quoteData) { return swapDomain.isOneClickBestQuote(quoteData); }

  function isCustomThirdPartySwapRecipient(wallet, toToken) {
    return swapDomain.isCustomThirdPartySwapRecipient(wallet, toToken, host().getState().swap.recipientAddress || '', { getDefaultRecipient: getWalletDefaultRecipientForChain });
  }

  function doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData = null) {
    const intents = host().getIntents();
    return swapDomain.doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData, {
      evmChainKeys: host().evmChainKeys,
      resolveOneClickAssetId: intents && typeof intents.resolveOneClickAssetId === 'function' ? (tok, bc) => intents.resolveOneClickAssetId(tok, bc) : null
    });
  }

  function syncSwapRecipientInputState(wallet, fromToken, toToken, quoteData = null, opts = {}) {
    const h = host();
    const st = h.getState(), recInput = h.$('swap-recipient-input'), contactsBtn = h.$('swap-recipient-contacts-btn');
    if (!recInput) return false;
    const intents = h.getIntents();
    const plan = swapDomain.planSwapRecipientInputState(
      { wallet, fromToken, toToken, quoteData, recipientAddress: st.swap.recipientAddress || '', opts },
      { evmChainKeys: h.evmChainKeys, getDefaultRecipient: getWalletDefaultRecipientForChain, resolveOneClickAssetId: intents && typeof intents.resolveOneClickAssetId === 'function' ? (tok, bc) => intents.resolveOneClickAssetId(tok, bc) : null }
    );
    if (plan.autoFill) st.swap.recipientAddress = plan.nextRecipientAddress;
    recInput.disabled = plan.locked;
    if (contactsBtn) contactsBtn.disabled = plan.locked;
    if ((typeof document !== 'undefined' ? document.activeElement : null) !== recInput) recInput.value = plan.displayValue;
    return plan.locked;
  }

  function computeSwapPriceImpact(usdIn, usdOut) { return swapDomain.computeSwapPriceImpact(usdIn, usdOut); }

  function updateSwapPriceImpactUI() {
    const h = host();
    const st = h.getState(), banner = h.$('swap-price-impact-banner');
    if (!banner) return null;
    const view = swapDomain.buildSwapPriceImpactView(
      { hasQuote: Boolean(st.swap.quoteData && Number(st.swap.amountOut) > 0), usdInVal: st.swap._usdInVal, usdOutVal: st.swap._usdOutVal },
      { t: h.t, formatUsd: h.formatUsd }
    );
    banner.classList.toggle('hidden', !view.warn);
    banner.classList.toggle('is-critical', Boolean(view.warn && view.isCritical));
    banner.classList.toggle('is-high', Boolean(view.warn && !view.isCritical));
    banner.textContent = view.message;
    return view.impact;
  }

  function updateSwapUsdEstimates() {
    const h = host(), $ = h.$;
    const st = h.getState();
    const plan = swapDomain.computeSwapUsdEstimatesPlan(
      { swapState: st.swap, wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1) },
      { formatUsd: h.formatUsd, getTokenUnitPrice: h.getTokenUnitPrice, getGasReserveInfo: getTargetChainGasReserveInfo, computeNetOut: computeNetSwapOutput }
    );
    st.swap._usdInVal = plan.usdInVal;
    if ($('swap-usd-in')) $('swap-usd-in').textContent = plan.usdInText;
    if (plan.updateUsdOut) { st.swap._usdOutVal = plan.usdOutVal; if ($('swap-usd-out')) $('swap-usd-out').textContent = plan.usdOutText; }
  }

  return {
    resetSwapStateModule,
    getSwapDomainModules,
    SWAP_LIVE_GAS_TTL_MS,
    getSwapDomain,
    getSwapControllers,
    getSwapTokenCatalog,
    resolveSwapToken,
    getSwapTokenAvailableBalance,
    isSameChainContractSwap,
    isPrlSwapToken,
    isSwapOriginSupported,
    getSwapExecutionModule,
    getSwapExecutionBridge,
    getSwapExecutionDeps,
    resolveSwapNearRouteNeeds,
    buildSwapLiveGasCacheKey,
    getFreshSwapLiveGas,
    resolveSwapNearGasRequirementPlan,
    validateSwapNearGasRequirement,
    resolveWalletEvmAddress,
    getWalletDefaultRecipientForChain,
    getTargetChainGasReserveInfo,
    computeNetSwapOutput,
    updateSwapDetailsSummary,
    toggleSwapDetails,
    renderSwapGasReserveRow,
    setSwapGasReserveMode,
    isSwapTokenNative,
    isDirectOneClickQuote,
    isCustomThirdPartySwapRecipient,
    doesSwapRouteRequireSelfRecipient,
    syncSwapRecipientInputState,
    computeSwapPriceImpact,
    updateSwapPriceImpactUI,
    updateSwapUsdEstimates
  };
}
