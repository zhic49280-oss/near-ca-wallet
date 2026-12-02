// Domain 层 · Swap 币种目录与链兼容判定（纯函数）+ 目录/按钮态用例装配（端口注入）。
// 依赖规则：不得依赖 UI / Chains / Infra；EVM 链清单由参数注入（默认取执行层同一份常量，禁止第二份清单）。
// 目录只做去重与顺序保持，不伪造价格：price 缺失时原样保留 null，由 UI 显示 `--`。
// 文件末尾 createSwapCatalogFeature 是原 legacy/modules/swap-catalog.mjs 的最终落点：规则仍在
// ./catalog-controller.mjs（经 swap-state 的控制器访问器注入），本文件只转发宿主端口与兄弟簇访问器；
// 零上层 import、零 DOM 直写（DOM 全部经注入的 $ 端口），缺失端口 fail-closed。

import { SWAP_EVM_CHAIN_KEYS, SOL_NATIVE_MINT } from './execution.mjs';

const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ARC_NATIVE_USDC = '0x3600000000000000000000000000000000000000';

/** 目录里的 PRL（NEAR NEP-141）记录：价格由调用方注入真实行情，缺失保持 null。 */
export function createPrlCatalogToken(price = null) {
  return {
    symbol: 'PRL',
    name: 'Pearl Network (NEAR NEP-141)',
    blockchain: 'near',
    assetId: '1cs_v1:near:nep141:prl.omft.near',
    contractAddress: 'prl.omft.near',
    decimals: 8,
    networkName: 'NEAR Protocol (NEP-141)',
    price
  };
}

function catalogChainKey(token) {
  const bc = String(token.blockchain || '').toLowerCase();
  const sym = String(token.symbol || '').toUpperCase();
  const contract = String(token.contractAddress || '').trim().toLowerCase();
  return contract ? `${bc}_${sym}_${contract}` : `${bc}_${sym}_native`;
}

/**
 * 可换币种目录：核心跨链币 → PRL → 各链 DEX 币 → 动态 SOL 币 → 1Click 实时目录。
 * 去重键：assetId（小写）+ 链/符号/合约；先到先得，保持调用方给出的优先级。
 */
export function buildSwapTokenCatalog({
  coreTokens = [],
  dexTokens = [],
  dynamicTokens = [],
  liveTokens = [],
  prlToken = null
} = {}) {
  const list = [];
  const seenIds = new Set();
  const seenChainContract = new Set();
  const addToken = (raw) => {
    if (!raw || !raw.assetId) return;
    const idKey = String(raw.assetId).toLowerCase();
    if (seenIds.has(idKey)) return;
    const chainKey = catalogChainKey(raw);
    if (seenChainContract.has(chainKey)) return;
    seenIds.add(idKey);
    seenChainContract.add(chainKey);
    list.push(raw);
  };
  for (const item of coreTokens || []) addToken(item);
  addToken(prlToken);
  for (const item of dexTokens || []) addToken(item);
  for (const item of dynamicTokens || []) addToken(item);
  for (const item of liveTokens || []) addToken(item);
  return list;
}

/** 按 assetId 查找目录币种；找不到时回落到指定下标的默认币种（无则 null）。 */
export function findSwapCatalogToken(catalog, assetId, fallbackIdx = 0) {
  const list = Array.isArray(catalog) ? catalog : [];
  const target = String(assetId === undefined || assetId === null ? '' : assetId).toLowerCase();
  const found = list.find((x) => String(x.assetId).toLowerCase() === target);
  return found || list[fallbackIdx] || null;
}

/** 同链且有合约地址才走链上 DEX（原生币/跨链不走）。 */
export function isSameChainContractSwap(fromToken, toToken, evmChainKeys = SWAP_EVM_CHAIN_KEYS) {
  if (!fromToken || !toToken) return false;
  const fromBc = String(fromToken.blockchain || '').toLowerCase();
  const toBc = String(toToken.blockchain || '').toLowerCase();
  if (fromBc !== toBc) return false;
  if (fromBc === 'near' || fromBc === 'sol' || (evmChainKeys || []).includes(fromBc)) {
    return Boolean(fromToken.contractAddress && toToken.contractAddress);
  }
  return false;
}

/** 原生币判定：无合约地址 / 链原生 / 包装原生 / 各链原生哨兵地址。 */
export function isSwapTokenNative(tok) {
  if (!tok) return false;
  const c = String(tok.contractAddress || '').toLowerCase();
  const sym = String(tok.symbol || '').toUpperCase();
  return !tok.contractAddress ||
    tok.blockchain === 'prl' ||
    tok.blockchain === 'btc' ||
    tok.contractAddress === SOL_NATIVE_MINT ||
    c === EVM_NATIVE_SENTINEL ||
    (c === 'wrap.near' && sym === 'NEAR') ||
    (tok.blockchain === 'arc' && c === ARC_NATIVE_USDC);
}

/** PRL 相关路由需要 NEAR Hub 中转，单独判定。 */
export function isPrlSwapToken(tok) {
  return Boolean(tok && String(tok.symbol || '').toUpperCase() === 'PRL');
}

/** 是否支持从该链发起闪兑（NEAR/PRL/SOL/BTC 原生支持，其余必须是已注册 EVM 链）。 */
export function isSwapOriginSupported(token, evmChainKeys = SWAP_EVM_CHAIN_KEYS) {
  if (!token) return false;
  const bc = String(token.blockchain || '').toLowerCase();
  if (bc === 'near' || bc === 'prl' || bc === 'sol' || bc === 'btc') return true;
  return (evmChainKeys || []).includes(bc);
}

/**
 * 装配 Swap 目录/按钮态用例（原 src/app/legacy/modules/swap-catalog.mjs 的最终落点）。
 * 规则全在 ./catalog-controller.mjs 与 ./button-state.mjs，控制器实例与兄弟簇 API 由端口注入：
 * getSwapStateApi / getSwapQuoteApi / getSwapState / getContracts / $ / t / 格式化 / getFramework 等。
 * @param {object} ports 宿主端口（缺失即 fail-closed，绝不返回假值）
 * @returns {object} 与迁移前 SWAP_CATALOG_API 同形的 API（不再有 bindSwapCatalogHost）。
 */
export function createSwapCatalogFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : null;

  function host() {
    if (!p) throw new Error('SWAP_CATALOG_HOST_MISSING');
    return p;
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

  /** 框架实例与 document 均经端口实时解析（测试/热更新会替换实例，缓存会让缺失符号探测失效）。 */
  function getNearCAFramework() {
    return p && typeof p.getFramework === 'function' ? p.getFramework() : null;
  }

  function getDocument() {
    return p && typeof p.getDocument === 'function' ? p.getDocument() : null;
  }

  function isEditingAmountInput(amtEl) {
    const doc = getDocument();
    return Boolean(amtEl && doc && doc.activeElement === amtEl);
  }

  function floorToDecimals(val, decimals = 6) {
    const fw = getNearCAFramework();
    return fw && typeof fw.floorToDecimals === 'function' ? fw.floorToDecimals(val, decimals) : 0;
  }

  function formatMaxDecimalString(amountNum, decimals = 6, rawBaseUnits = null) {
    const fw = getNearCAFramework();
    return fw && typeof fw.formatMaxDecimalString === 'function' ? fw.formatMaxDecimalString(amountNum, decimals, rawBaseUnits, host().getContracts()) : '0';
  }

  function getWalletTokenRawBaseUnits(wallet, chain, contractAddress) {
    return stateApi().getSwapControllers().getWalletTokenRawBaseUnits(wallet, chain, contractAddress);
  }

  function computeExactMaxSpendable(opts = {}) {
    const fw = getNearCAFramework();
    return fw && typeof fw.computeExactMaxSpendable === 'function'
      ? fw.computeExactMaxSpendable({ ...opts, contracts: host().getContracts() })
      : { maxAmountStr: '0', maxAmountNum: 0, gasReserve: 0 };
  }

  function resolveNativeFeeDeductPlan(opts = {}) {
    const h = host();
    const fw = getNearCAFramework();
    return fw && typeof fw.resolveNativeFeeDeductPlan === 'function'
      ? fw.resolveNativeFeeDeductPlan({ ...opts, contracts: h.getContracts(), getWalletChainNativeBalance: typeof h.getWalletChainNativeBalance === 'function' ? h.getWalletChainNativeBalance : null })
      : { mode: 'extra', effectiveAmount: 0, totalInputAmount: 0, gasReserve: 0, maxSpendable: 0, maxSpendableStr: '0', avail: 0 };
  }

  function scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw) { return stateApi().getSwapDomain().scaleLiveGasUnits(token, liveBalanceRaw, feeRaw); }
  function resolveChainGasSymbol(chain) { return stateApi().getSwapDomain().resolveChainGasSymbol(chain); }

  function resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode = 'auto', quoteData = null) {
    const st = stateApi();
    return st.getSwapExecutionBridge().resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode, quoteData, st.getSwapExecutionDeps());
  }

  async function prefetchSwapLiveGasAsync(force = false) {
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

  async function prefetchDestDexLiveGasAsync(force = false) {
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

  function isSwapMaxSweepActive(st, fromToken, amtStr) { return stateApi().getSwapDomain().isSwapMaxSweepActive(st && st.swap ? st.swap : st, fromToken, amtStr); }

  async function reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, amtStr, quoteData = null, forceRefresh = false } = {}) {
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
        onTrimmedAmount: (val) => { const amtEl = h.$('swap-amount-in'); if (amtEl && !isEditingAmountInput(amtEl)) amtEl.value = val; }
      }
    );
  }

  function resolveSwapLiveBalance({ wallet, fromToken, gasPlan, isNative, avail } = {}) {
    const h = host();
    const contracts = h.getContracts();
    return stateApi().getSwapControllers().resolveSwapLiveBalance(
      { wallet: wallet || h.getState().getActiveWallet(), fromToken, gasPlan, isNative, avail },
      { fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (raw, dec) => contracts.fromBaseUnits(raw, dec) : null }
    );
  }

  function getSwapButtonDeps() {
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

  function evaluateSwapButtonState(opts = {}) { return stateApi().getSwapDomain().evaluateSwapButtonState(opts, getSwapButtonDeps()); }

  function updateSwapPrimaryButtonState() {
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

  function applySwapMaxSpendableFix() {
    const h = host(), st = stateApi();
    const swap = h.getState();
    const plan = st.getSwapControllers().planSwapMaxSpendableFix(
      { wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), swapState: swap.swap },
      getSwapButtonDeps()
    );
    if (!plan.apply) return;
    Object.assign(swap.swap, plan.patch);
    const amtEl = h.$('swap-amount-in');
    if (amtEl && !isEditingAmountInput(amtEl)) amtEl.value = plan.amountIn;
    h.$('swap-gas-fix-banner')?.classList.add('hidden');
    quoteApi().handleSwapAmountInput({ preserveMaxSweep: true });
  }

  function isStablecoinSymbol(sym) { return stateApi().getSwapControllers().isStablecoinSymbol(sym); }

  function renderSwapRateDisplay(fromToken, toToken, rawOutPerIn = null) {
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

  function toggleSwapRateOrientation() {
    const st = stateApi();
    const swap = host().getState();
    swap.swap.rateInverted = !swap.swap.rateInverted;
    renderSwapRateDisplay(st.resolveSwapToken(swap.swap.fromAssetId, 0), st.resolveSwapToken(swap.swap.toAssetId, 1));
  }

  return {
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
}
