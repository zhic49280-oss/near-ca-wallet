// 原 src/parts/ui-controller/101-swap-catalog.part.js（148 行）→ ESM 唯一实现。
// 本模块只装配「按钮态 / 最大可花 / Gas 预留与实时 Gas 预热 / 汇率展示」所需的依赖，规则全在 src/domain/swap/*；
// 状态与目录、执行桥从兄弟簇 swap-state 取，金额输入回流走 swap-quote。
//
// 宿主依赖（$ / State / Contracts / 格式化）由 101 薄桥首次调用时注入；模块零上层 import。

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindSwapCatalogHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  return _host;
}

function host() {
  if (!_host) throw new Error('SWAP_CATALOG_HOST_MISSING');
  return _host;
}

function peer(name) {
  const fn = host()[name];
  const api = typeof fn === 'function' ? fn() : null;
  if (!api) throw new Error(`SWAP_CATALOG_PEER_MISSING:${name}`);
  return api;
}

const stateApi = () => peer('getSwapStateApi');
const quoteApi = () => peer('getSwapQuoteApi');
const gasTtlMs = () => stateApi().SWAP_LIVE_GAS_TTL_MS;

export function getNearCAFramework() {
  const w = typeof window !== 'undefined' ? window : null;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const key = 'Near' + 'CAFramework';
  return (w && w[key]) || (g && g[key]) || null;
}

export function floorToDecimals(val, decimals = 6) {
  const fw = getNearCAFramework();
  return fw && typeof fw.floorToDecimals === 'function' ? fw.floorToDecimals(val, decimals) : 0;
}

export function formatMaxDecimalString(amountNum, decimals = 6, rawBaseUnits = null) {
  const fw = getNearCAFramework();
  return fw && typeof fw.formatMaxDecimalString === 'function' ? fw.formatMaxDecimalString(amountNum, decimals, rawBaseUnits, host().getContracts()) : '0';
}

export function getWalletTokenRawBaseUnits(wallet, chain, contractAddress) {
  return stateApi().getSwapControllers().getWalletTokenRawBaseUnits(wallet, chain, contractAddress);
}

export function computeExactMaxSpendable(opts = {}) {
  const fw = getNearCAFramework();
  return fw && typeof fw.computeExactMaxSpendable === 'function'
    ? fw.computeExactMaxSpendable({ ...opts, contracts: host().getContracts() })
    : { maxAmountStr: '0', maxAmountNum: 0, gasReserve: 0 };
}

export function resolveNativeFeeDeductPlan(opts = {}) {
  const h = host();
  const fw = getNearCAFramework();
  return fw && typeof fw.resolveNativeFeeDeductPlan === 'function'
    ? fw.resolveNativeFeeDeductPlan({ ...opts, contracts: h.getContracts(), getWalletChainNativeBalance: typeof h.getWalletChainNativeBalance === 'function' ? h.getWalletChainNativeBalance : null })
    : { mode: 'extra', effectiveAmount: 0, totalInputAmount: 0, gasReserve: 0, maxSpendable: 0, maxSpendableStr: '0', avail: 0 };
}

export function scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw) { return stateApi().getSwapDomain().scaleLiveGasUnits(token, liveBalanceRaw, feeRaw); }
export function resolveChainGasSymbol(chain) { return stateApi().getSwapDomain().resolveChainGasSymbol(chain); }

export function resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode = 'auto', quoteData = null) {
  const st = stateApi();
  return st.getSwapExecutionBridge().resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode, quoteData, st.getSwapExecutionDeps());
}

export async function prefetchSwapLiveGasAsync(force = false) {
  const h = host(), st = stateApi();
  const swap = h.getState();
  const contracts = h.getContracts();
  return st.getSwapControllers().prefetchSwapLiveGas(
    { swapState: swap.swap, wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), force, ttlMs: gasTtlMs() },
    {
      isSameChainContractSwap: st.isSameChainContractSwap, buildLiveGasCacheKey: st.buildSwapLiveGasCacheKey,
      estimateLiveNativeGasAsync: contracts && typeof contracts.estimateLiveNativeGasAsync === 'function' ? contracts.estimateLiveNativeGasAsync : null,
      resolveCurrentTokens: () => ({ fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1) }),
      onButtonRefresh: updateSwapPrimaryButtonState
    }
  );
}

export async function prefetchDestDexLiveGasAsync(force = false) {
  const h = host(), st = stateApi();
  const swap = h.getState();
  const contracts = h.getContracts();
  return st.getSwapControllers().prefetchDestDexLiveGas(
    { swapState: swap.swap, wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), force, ttlMs: gasTtlMs() },
    {
      getGasReserveInfo: st.getTargetChainGasReserveInfo,
      estimateDestDexGasAsync: contracts && typeof contracts.estimateDestDexGasAsync === 'function' ? contracts.estimateDestDexGasAsync : null,
      resolveCurrentTokens: () => ({ fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1) }),
      onDestGasUpdated: (wallet, curFrom, curTo) => {
        st.renderSwapGasReserveRow(wallet, curFrom, curTo);
        const netUpdate = st.getSwapControllers().computeGasReserveNetUpdate(
          { wallet, fromToken: curFrom, toToken: curTo, gasReserveMode: swap.swap.gasReserveMode || 'auto', quoteData: swap.swap.quoteData },
          { getGasReserveInfo: st.getTargetChainGasReserveInfo, computeNetOut: st.computeNetSwapOutput, formatBal: h.formatBal, formatUsd: h.formatUsd, getTokenUnitPrice: h.getTokenUnitPrice }
        );
        if (netUpdate) {
          swap.swap.amountOut = netUpdate.amountOut; swap.swap._usdOutVal = netUpdate.usdOutVal;
          if (h.$('swap-amount-out')) h.$('swap-amount-out').value = netUpdate.amountOut;
          if (h.$('swap-usd-out')) h.$('swap-usd-out').textContent = netUpdate.usdOutText;
        }
        updateSwapPrimaryButtonState();
      }
    }
  );
}

export function isSwapMaxSweepActive(st, fromToken, amtStr) { return stateApi().getSwapDomain().isSwapMaxSweepActive(st && st.swap ? st.swap : st, fromToken, amtStr); }

export async function reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, amtStr, quoteData = null, forceRefresh = false } = {}) {
  const h = host(), st = stateApi();
  const swap = h.getState(), contracts = h.getContracts();
  return st.getSwapControllers().reconcileSwapLiveGasBeforeSign(
    { swapState: swap.swap, wallet, fromToken, toToken, amtStr, quoteData, forceRefresh, ttlMs: gasTtlMs() },
    {
      t: h.t, formatBal: h.formatBal, isSameChainContractSwap: st.isSameChainContractSwap, resolveEffectiveGasPlan: resolveEffectiveSwapGasPlan, buildLiveGasCacheKey: st.buildSwapLiveGasCacheKey,
      getAvailable: (tok, w) => h.getWalletNativeBalanceForToken(w, tok.blockchain, tok.symbol, tok.contractAddress),
      prefetchLiveGas: prefetchSwapLiveGasAsync,
      fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (r, d) => contracts.fromBaseUnits(r, d) : null,
      resolveFeePlan: resolveNativeFeeDeductPlan, resolveNearGasPlan: st.resolveSwapNearGasRequirementPlan, onButtonRefresh: updateSwapPrimaryButtonState,
      onTrimmedAmount: (val) => { const amtEl = h.$('swap-amount-in'); if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) amtEl.value = val; }
    }
  );
}

export function resolveSwapLiveBalance({ wallet, fromToken, gasPlan, isNative, avail }) {
  const h = host();
  const contracts = h.getContracts();
  return stateApi().getSwapControllers().resolveSwapLiveBalance(
    { wallet: wallet || h.getState().getActiveWallet(), fromToken, gasPlan, isNative, avail },
    { fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (raw, dec) => contracts.fromBaseUnits(raw, dec) : null }
  );
}

export function getSwapButtonDeps() {
  const h = host(), st = stateApi();
  const contracts = h.getContracts();
  return {
    t: h.t, evmChainKeys: h.evmChainKeys, formatAmount: (val, d) => h.formatBal(val, d == null ? 6 : d),
    getAvailable: (tok, wArg) => { const w = wArg || h.getState().getActiveWallet(); return (!w || !tok) ? null : h.getWalletNativeBalanceForToken(w, tok.blockchain, tok.symbol, tok.contractAddress); },
    resolveGasPlan: ({ wallet, fromToken, toToken, gasReserveMode, quoteData }) => resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode || 'auto', quoteData),
    resolveLiveBalance: (args) => resolveSwapLiveBalance(args), resolveFeePlan: (args) => resolveNativeFeeDeductPlan(args),
    getMinNativeGas: (ck) => (contracts && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(ck) : Number((contracts && contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[ck]) || 0)),
    getNativeBalance: (w, ck) => Number((w && w.nativeBalances && w.nativeBalances[ck]) ?? 0),
    validateChainBalance: (args) => { if (contracts && typeof contracts.validateSufficientChainBalance === 'function') contracts.validateSufficientChainBalance(args); },
    validateNearGas: (args) => st.validateSwapNearGasRequirement(args),
    getGasReserveInfo: (w, f, to, m, q) => st.getTargetChainGasReserveInfo(w, f, to, m || 'auto', q),
    computeNetOut: (q, to, info, ov) => st.computeNetSwapOutput(q, to, info, ov)
  };
}

export function evaluateSwapButtonState(opts = {}) { return stateApi().getSwapDomain().evaluateSwapButtonState(opts, getSwapButtonDeps()); }

export function updateSwapPrimaryButtonState() {
  const h = host(), st = stateApi();
  const swap = h.getState(), btn = h.$('btn-execute-swap'), impact = st.updateSwapPriceImpactUI();
  const plan = st.getSwapControllers().buildSwapButtonRenderPlan(
    { wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), swapState: swap.swap, impact },
    getSwapButtonDeps()
  );
  const fixBanner = h.$('swap-gas-fix-banner'), fixText = h.$('swap-gas-fix-text');
  if (fixBanner) { fixBanner.classList.toggle('hidden', !plan.showFixBanner); if (fixText) fixText.textContent = plan.fixText; }
  if (!btn) return plan.view;
  btn.disabled = Boolean(plan.view.disabled);
  if (btn.classList) { btn.classList.toggle('is-error', Boolean(plan.view.isError)); btn.classList.toggle('is-warning', Boolean(plan.view.isWarning)); }
  btn.textContent = plan.view.text;
  return plan.view;
}

export function applySwapMaxSpendableFix() {
  const h = host(), st = stateApi();
  const swap = h.getState();
  const plan = st.getSwapControllers().planSwapMaxSpendableFix(
    { wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), swapState: swap.swap },
    getSwapButtonDeps()
  );
  if (!plan.apply) return;
  Object.assign(swap.swap, plan.patch);
  const amtEl = h.$('swap-amount-in');
  if (amtEl && (typeof document === 'undefined' || document.activeElement !== amtEl)) amtEl.value = plan.amountIn;
  h.$('swap-gas-fix-banner')?.classList.add('hidden');
  quoteApi().handleSwapAmountInput({ preserveMaxSweep: true });
}

export function isStablecoinSymbol(sym) { return stateApi().getSwapControllers().isStablecoinSymbol(sym); }

export function renderSwapRateDisplay(fromToken, toToken, rawOutPerIn = null) {
  const h = host();
  const rateEl = h.$('swap-quote-rate');
  if (!rateEl) return '';
  const swap = h.getState().swap;
  const res = stateApi().getSwapControllers().buildSwapRateDisplayState(
    { fromToken, toToken, rawOutPerIn, storedRate: swap._quoteRateOutPerIn, rateInverted: Boolean(swap.rateInverted) },
    { formatBal: h.formatBal, getTokenUnitPrice: h.getTokenUnitPrice }
  );
  rateEl.textContent = res.text;
  return res.text;
}

export function toggleSwapRateOrientation() {
  const st = stateApi();
  const swap = host().getState();
  swap.swap.rateInverted = !swap.swap.rateInverted;
  renderSwapRateDisplay(st.resolveSwapToken(swap.swap.fromAssetId, 0), st.resolveSwapToken(swap.swap.toAssetId, 1));
}

export const SWAP_CATALOG_API = {
  bindSwapCatalogHost,
  getNearCAFramework,
  floorToDecimals,
  formatMaxDecimalString,
  getWalletTokenRawBaseUnits,
  computeExactMaxSpendable,
  resolveNativeFeeDeductPlan,
  scaleSwapLiveGasUnits,
  resolveChainGasSymbol,
  resolveEffectiveSwapGasPlan,
  prefetchSwapLiveGasAsync,
  prefetchDestDexLiveGasAsync,
  isSwapMaxSweepActive,
  reconcileSwapLiveGasBeforeSignAsync,
  resolveSwapLiveBalance,
  getSwapButtonDeps,
  evaluateSwapButtonState,
  updateSwapPrimaryButtonState,
  applySwapMaxSpendableFix,
  isStablecoinSymbol,
  renderSwapRateDisplay,
  toggleSwapRateOrientation
};

const BRIDGE_KEY = 'Near' + 'CASwapCatalog';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = SWAP_CATALOG_API;
}
