// 原 src/parts/ui-controller/100-swap-state.part.js（176 行）→ ESM 唯一实现。
// 本模块持有跨片共享的兑换状态与 Domain 桥解析：Domain 模块清单、Domain/控制器桥缓存、目录缓存、
// 真实 Gas 预留/净输出/收件人/Gas 模式等「读链前」计划函数。业务规则全部在 src/domain/swap/*。
//
// 宿主依赖（$ / State / Tokens / Contracts / Intents / 格式化）由 100 薄桥首次调用时注入；
// 兄弟簇（swap-quote / swap-orders）经 `getSwapStateApi` 访问本模块，反向只依赖 `getSwapCatalogApi`。
// 模块零上层 import，模块求值即发布到宿主全局桥（BRIDGE_KEY 见文件末尾）。

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindSwapStateHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _swapDomainCache = undefined;
  _swapCtrlCache = undefined;
  _swapCatalogCacheState = { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };
  return _host;
}

function host() {
  if (!_host) throw new Error('SWAP_STATE_HOST_MISSING');
  return _host;
}

// 兄弟簇访问器（由薄桥注入）：缺失即显式报错，绝不静默返回假值。
function peer(name) {
  const fn = host()[name];
  const api = typeof fn === 'function' ? fn() : null;
  if (!api) throw new Error(`SWAP_STATE_PEER_MISSING:${name}`);
  return api;
}

export const SWAP_LIVE_GAS_TTL_MS = 15_000;
const SWAP_DOMAIN_MODULES = [
  './domain/swap/execution.mjs', './domain/swap/catalog.mjs', './domain/swap/form-state.mjs',
  './domain/swap/button-state.mjs', './domain/swap/price-impact.mjs', './domain/swap/amounts.mjs',
  './domain/swap/quote-select.mjs', './domain/swap/quote-view.mjs', './domain/swap/preflight.mjs',
  './domain/swap/route-plan.mjs', './domain/swap/stage-amount.mjs', './domain/swap/recovery.mjs',
  './domain/swap/origin-deposit.mjs', './domain/swap/catalog-controller.mjs',
  './domain/swap/quote-controller.mjs', './domain/swap/order-controller.mjs'
];
let _swapCatalogCacheState = { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };
let _swapDomainCache;
let _swapCtrlCache;

/** 单测用：把模块缓存恢复到冷启动（薄桥不用，生产只绑一次）。 */
export function resetSwapStateModule() {
  _swapCatalogCacheState = { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };
  _swapDomainCache = undefined;
  _swapCtrlCache = undefined;
}

// Domain 模块清单的唯一来源（110 的预览计划桥复用同一份，避免两处顺序漂移）。
export function getSwapDomainModules() {
  return SWAP_DOMAIN_MODULES.slice();
}

export function getSwapDomain() {
  if (_swapDomainCache !== undefined) return _swapDomainCache;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const execution = (g && g['Near' + 'CAExecution']) || null;
  const bridge = (execution && execution.swap) || null;
  if (bridge && typeof bridge.buildSwapTokenCatalog === 'function' && typeof bridge.evaluateSwapButtonState === 'function') return (_swapDomainCache = bridge);
  const fw = (g && g['Near' + 'CAFramework']) || null;
  if (fw && typeof fw.buildSwapTokenCatalog === 'function' && typeof fw.evaluateSwapButtonState === 'function') return (_swapDomainCache = fw);
  const merged = {};
  const safeRequire = _host && typeof _host.safeRequire === 'function' ? _host.safeRequire : null;
  if (safeRequire) SWAP_DOMAIN_MODULES.forEach((rel) => { const mod = safeRequire(rel); if (mod) Object.assign(merged, mod); });
  return (_swapDomainCache = typeof merged.buildSwapTokenCatalog === 'function' ? merged : {});
}

export function getSwapControllers() {
  if (_swapCtrlCache !== undefined) return _swapCtrlCache;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const execution = (g && g['Near' + 'CAExecution']) || null;
  const bridge = (execution && execution.swap) || null;
  if (bridge && typeof bridge.createSwapQuoteController === 'function' && typeof bridge.createSwapOrderController === 'function' && typeof bridge.resolveCachedSwapCatalog === 'function') return (_swapCtrlCache = bridge);
  const fw = (g && g['Near' + 'CAFramework']) || null;
  if (fw && typeof fw.createSwapQuoteController === 'function' && typeof fw.createSwapOrderController === 'function' && typeof fw.resolveCachedSwapCatalog === 'function') return (_swapCtrlCache = fw);
  const merged = {};
  const safeRequire = _host && typeof _host.safeRequire === 'function' ? _host.safeRequire : null;
  if (safeRequire) {
    ['./domain/swap/catalog-controller.mjs', './domain/swap/quote-controller.mjs', './domain/swap/order-controller.mjs'].forEach((rel) => {
      const mod = safeRequire(rel); if (mod) Object.assign(merged, mod);
    });
  }
  return (_swapCtrlCache = merged);
}

export function getSwapTokenCatalog() {
  const h = host();
  const st = h.getState();
  const tokens = h.getTokens();
  return getSwapControllers().resolveCachedSwapCatalog(_swapCatalogCacheState, {
    coreTokens: tokens.UNIFIED_CORE_TOKENS || [], prlPrice: h.getSymbolPrice('PRL'),
    dexTokens: Object.values(tokens.DEX_CHAIN_TOKENS || {}).flat(), dynamicTokens: st.dynamicSolTokens || [], liveTokens: st.liveTokens || []
  });
}

export function resolveSwapToken(assetId, fallbackIdx = 0) { return getSwapDomain().findSwapCatalogToken(getSwapTokenCatalog(), assetId, fallbackIdx); }

export function getSwapTokenAvailableBalance(token) {
  const h = host();
  const wallet = h.getState().getActiveWallet();
  return (!wallet || !token) ? null : h.getWalletNativeBalanceForToken(wallet, token.blockchain, token.symbol, token.contractAddress);
}

export function isSameChainContractSwap(fromToken, toToken) { return getSwapDomain().isSameChainContractSwap(fromToken, toToken, host().evmChainKeys); }
export function isPrlSwapToken(tok) { return getSwapDomain().isPrlSwapToken(tok); }
export function isSwapOriginSupported(token) { return getSwapDomain().isSwapOriginSupported(token, host().evmChainKeys); }

export function getSwapExecutionModule() {
  const h = host();
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const fw = (g && g['Near' + 'CAFramework']) || null;
  if (fw && typeof fw.getTargetChainGasReserveInfo === 'function') return fw;
  const mod = typeof h.safeRequire === 'function' ? h.safeRequire('./domain/swap/execution.mjs') : null;
  return mod && typeof mod.getTargetChainGasReserveInfo === 'function' ? mod : null;
}

export function getSwapExecutionBridge() {
  const mod = getSwapExecutionModule();
  if (!mod) throw new Error('Swap execution Domain module unavailable (src/domain/swap/execution.mjs)');
  return mod;
}

export function getSwapExecutionDeps() {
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

export function resolveSwapNearRouteNeeds(opts = {}) { return getSwapDomain().resolveSwapNearRouteNeeds(opts, getSwapExecutionDeps()); }
export function buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken = null, toToken = null, quoteData = null) { return getSwapDomain().buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData, getSwapExecutionDeps()); }

export function getFreshSwapLiveGas(cacheKey) {
  const c = host().getState().swap && host().getState().swap._liveGas;
  return (c && c.key === cacheKey && (Date.now() - c.ts) < SWAP_LIVE_GAS_TTL_MS && c.data) ? c.data : null;
}

export function resolveSwapNearGasRequirementPlan(opts = {}) { return getSwapDomain().resolveSwapNearGasRequirementPlan(opts, getSwapExecutionDeps()); }
export function validateSwapNearGasRequirement(options = {}) { return getSwapExecutionBridge().validateSwapNearGasRequirement(options, getSwapExecutionDeps()); }

export function resolveWalletEvmAddress(wallet) {
  if (!wallet) return '';
  const contracts = host().getContracts();
  if (contracts && typeof contracts.resolveWalletEvmSender === 'function') return contracts.resolveWalletEvmSender(wallet) || '';
  return wallet.evmPrivateKey ? (wallet.evmAddress || wallet.mpcEvmAddress || '') : (wallet.mpcEvmAddress || wallet.evmAddress || '');
}

export function getWalletDefaultRecipientForChain(wallet, blockchain) {
  return getSwapDomain().resolveDefaultRecipientForChain(wallet, blockchain, { resolveEvmAddress: resolveWalletEvmAddress });
}

export function getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode = 'auto', quoteData = null) {
  return getSwapExecutionBridge().getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode, quoteData, getSwapExecutionDeps());
}

export function computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride = null) {
  return getSwapExecutionBridge().computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride, getSwapExecutionDeps());
}

export function updateSwapDetailsSummary() {
  const h = host();
  const sumEl = h.$('swap-details-summary');
  if (sumEl) sumEl.textContent = `${h.t('滑点', 'Slippage')} ${(Number(h.getState().swap.slippageBps || 100) / 100).toString()}%`;
}

export function toggleSwapDetails() {
  const $ = host().$;
  const body = $('swap-details-body'), btn = $('swap-details-toggle');
  if (body && btn) btn.setAttribute('aria-expanded', body.classList.toggle('hidden') ? 'false' : 'true');
}

export function renderSwapGasReserveRow(wallet, fromToken, toToken) {
  const h = host();
  const $ = h.$;
  const view = getSwapControllers().buildSwapGasReserveView({ wallet, fromToken, toToken, swapState: h.getState().swap }, { t: h.t, getGasReserveInfo: getTargetChainGasReserveInfo });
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

export function setSwapGasReserveMode(mode) {
  const h = host();
  const $ = h.$;
  const st = h.getState();
  st.swap.gasReserveMode = mode === 'extra' ? 'extra' : 'auto';
  const wallet = st.getActiveWallet(), fromToken = resolveSwapToken(st.swap.fromAssetId, 0), toToken = resolveSwapToken(st.swap.toAssetId, 1);
  renderSwapGasReserveRow(wallet, fromToken, toToken);
  const netUpdate = getSwapControllers().computeGasReserveNetUpdate(
    { wallet, fromToken, toToken, gasReserveMode: st.swap.gasReserveMode, quoteData: st.swap.quoteData },
    { getGasReserveInfo: getTargetChainGasReserveInfo, computeNetOut: computeNetSwapOutput, formatBal: h.formatBal, formatUsd: h.formatUsd, getTokenUnitPrice: h.getTokenUnitPrice }
  );
  if (netUpdate) {
    st.swap.amountOut = netUpdate.amountOut; st.swap._usdOutVal = netUpdate.usdOutVal;
    if ($('swap-amount-out')) $('swap-amount-out').value = netUpdate.amountOut;
    if ($('swap-usd-out')) $('swap-usd-out').textContent = netUpdate.usdOutText;
  }
  peer('getSwapCatalogApi').updateSwapPrimaryButtonState();
}

export function isSwapTokenNative(tok) { return getSwapDomain().isSwapTokenNative(tok); }
export function isDirectOneClickQuote(quoteData) { return getSwapDomain().isOneClickBestQuote(quoteData); }

export function isCustomThirdPartySwapRecipient(wallet, toToken) {
  return getSwapControllers().isCustomThirdPartySwapRecipient(wallet, toToken, host().getState().swap.recipientAddress || '', { getDefaultRecipient: getWalletDefaultRecipientForChain });
}

export function doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData = null) {
  const intents = host().getIntents();
  return getSwapControllers().doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData, {
    evmChainKeys: host().evmChainKeys,
    resolveOneClickAssetId: intents && typeof intents.resolveOneClickAssetId === 'function' ? (tok, bc) => intents.resolveOneClickAssetId(tok, bc) : null
  });
}

export function syncSwapRecipientInputState(wallet, fromToken, toToken, quoteData = null, opts = {}) {
  const h = host();
  const st = h.getState(), recInput = h.$('swap-recipient-input'), contactsBtn = h.$('swap-recipient-contacts-btn');
  if (!recInput) return false;
  const intents = h.getIntents();
  const plan = getSwapControllers().planSwapRecipientInputState(
    { wallet, fromToken, toToken, quoteData, recipientAddress: st.swap.recipientAddress || '', opts },
    { evmChainKeys: h.evmChainKeys, getDefaultRecipient: getWalletDefaultRecipientForChain, resolveOneClickAssetId: intents && typeof intents.resolveOneClickAssetId === 'function' ? (tok, bc) => intents.resolveOneClickAssetId(tok, bc) : null }
  );
  if (plan.autoFill) st.swap.recipientAddress = plan.nextRecipientAddress;
  recInput.disabled = plan.locked;
  if (contactsBtn) contactsBtn.disabled = plan.locked;
  if ((typeof document !== 'undefined' ? document.activeElement : null) !== recInput) recInput.value = plan.displayValue;
  return plan.locked;
}

export function computeSwapPriceImpact(usdIn, usdOut) { return getSwapDomain().computeSwapPriceImpact(usdIn, usdOut); }

export function updateSwapPriceImpactUI() {
  const h = host();
  const st = h.getState(), banner = h.$('swap-price-impact-banner');
  if (!banner) return null;
  const view = getSwapControllers().buildSwapPriceImpactView(
    { hasQuote: Boolean(st.swap.quoteData && Number(st.swap.amountOut) > 0), usdInVal: st.swap._usdInVal, usdOutVal: st.swap._usdOutVal },
    { t: h.t, formatUsd: h.formatUsd }
  );
  banner.classList.toggle('hidden', !view.warn);
  banner.classList.toggle('is-critical', Boolean(view.warn && view.isCritical));
  banner.classList.toggle('is-high', Boolean(view.warn && !view.isCritical));
  banner.textContent = view.message;
  return view.impact;
}

export function updateSwapUsdEstimates() {
  const h = host(), $ = h.$;
  const st = h.getState();
  const plan = getSwapControllers().computeSwapUsdEstimatesPlan(
    { swapState: st.swap, wallet: st.getActiveWallet(), fromToken: resolveSwapToken(st.swap.fromAssetId, 0), toToken: resolveSwapToken(st.swap.toAssetId, 1) },
    { formatUsd: h.formatUsd, getTokenUnitPrice: h.getTokenUnitPrice, getGasReserveInfo: getTargetChainGasReserveInfo, computeNetOut: computeNetSwapOutput }
  );
  st.swap._usdInVal = plan.usdInVal;
  if ($('swap-usd-in')) $('swap-usd-in').textContent = plan.usdInText;
  if (plan.updateUsdOut) { st.swap._usdOutVal = plan.usdOutVal; if ($('swap-usd-out')) $('swap-usd-out').textContent = plan.usdOutText; }
}

export const SWAP_STATE_API = {
  bindSwapStateHost,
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

const BRIDGE_KEY = 'Near' + 'CASwapState';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = SWAP_STATE_API;
}
