// Domain 层 · 限价单核心编排（唯一实现，迁移自 src/app/legacy/modules/limit-orders-core.mjs）。
//
// 职责：Domain 纯函数装配、State 落笔、表单状态机推进、链适配器端口注入与 Preact 视图模型推送。
// 数值/判定全部来自同目录 price/selection/form-model/dcl-tuning/market-context/action-runner；
// 依赖规则：不 import UI / Infra，不读 window/globalThis 的 UI 全局；DOM/State/格式化/t 能力由
// UI 组合根（src/app/store/limit-ui.mjs）以端口注入。DOM 落笔仍由 Preact（LimitOrder*.jsx）独占。
import {
  resolveLimitExpiry,
  normalizeLimitExpiryDays,
  limitRateOffsetMagnitude,
  resolveLimitPriceOrientation as domainResolvePriceOrientation,
  toLimitDisplayPrice as domainToLimitDisplayPrice
} from './price.ts';
import type { LimitPriceOrientation, LimitTranslate } from './price.ts';
import { computeExactBuyRaw } from './amounts.ts';
import {
  resolveLimitTokenPrice,
  buildLimitTokenListForChain,
  selectLimitPickerTokens,
  resolveLimitDefaultPair,
  resolveLimitMaxAmountText
} from './selection.ts';
import type { LimitTokenLike } from './selection.ts';
import { resolveLimitTokenBalance, buildLimitSubmitState, buildLimitFormPanel, buildLimitOrdersPanelProps } from './panel-model.ts';
import {
  buildLimitDraftClearPatch,
  buildLimitChainResetPatch,
  buildLimitFlipPatch,
  normalizeLimitTargetRateInput,
  canFlipLimitTokens,
  resolveLimitOrderLimits,
  planLimitWrapAmount,
  decideLimitOrderActionById,
  describeLimitWorsePrompt,
  buildLimitOrdersLoadPatch,
  describeLimitOrdersRefreshToast
} from './form-model.ts';
import type { LimitActionDecision, LimitTextPair } from './form-model.ts';
import { planLimitRateOffset, buildLimitTick, planLimitTickStepFromState } from './dcl-tuning.ts';
import type { LimitRateOffsetPlan, LimitTick, LimitTickStepPlan } from './dcl-tuning.ts';
import { loadLimitMarketContext, loadLimitOrders } from './market-context.ts';
import type { LimitMarketContextResult } from './market-context.ts';
import { runLimitWrapAction, runLimitClaimAction, runLimitCancelAction, runLimitOrderAction } from './action-runner.ts';
import type { LimitActionResult } from './action-runner.ts';
import { createLimitCoreActions } from './core-actions.ts';
import type {
  LimitChainPorts,
  LimitCoreHost,
  LimitCoreState,
  LimitSelectedTokens,
  LimitHostQuery,
  LimitOrdersCatalog,
  LimitContractsHost
} from './core-actions.ts';

/** 一次 Domain 纯函数调用（保留旧 limitCall(name, args, fallback) 的调用形态）。 */
type DomainFn = (args: unknown) => unknown;

// 名称 → 纯函数：保留旧 limitCall(name, args, fallback) 的调用形态，行为与旧层逐行等价。
const DOMAIN_FNS: Readonly<Record<string, DomainFn>> = Object.freeze({
  resolveLimitExpiry: resolveLimitExpiry as unknown as DomainFn,
  computeExactBuyRaw: computeExactBuyRaw as unknown as DomainFn,
  resolveLimitTokenPrice: resolveLimitTokenPrice as unknown as DomainFn,
  buildLimitTokenListForChain: buildLimitTokenListForChain as unknown as DomainFn,
  resolveLimitTokenBalance: resolveLimitTokenBalance as unknown as DomainFn,
  selectLimitPickerTokens: selectLimitPickerTokens as unknown as DomainFn,
  resolveLimitDefaultPair: resolveLimitDefaultPair as unknown as DomainFn,
  buildLimitDraftClearPatch: buildLimitDraftClearPatch as unknown as DomainFn,
  buildLimitChainResetPatch: buildLimitChainResetPatch as unknown as DomainFn,
  buildLimitFlipPatch: buildLimitFlipPatch as unknown as DomainFn,
  normalizeLimitTargetRateInput: normalizeLimitTargetRateInput as unknown as DomainFn,
  resolveLimitMaxAmountText: resolveLimitMaxAmountText as unknown as DomainFn,
  canFlipLimitTokens: canFlipLimitTokens as unknown as DomainFn,
  planLimitRateOffset: planLimitRateOffset as unknown as DomainFn,
  limitRateOffsetMagnitude: limitRateOffsetMagnitude as unknown as DomainFn,
  buildLimitTick: buildLimitTick as unknown as DomainFn,
  planLimitTickStepFromState: planLimitTickStepFromState as unknown as DomainFn,
  normalizeLimitExpiryDays: normalizeLimitExpiryDays as unknown as DomainFn,
  resolveLimitOrderLimits: resolveLimitOrderLimits as unknown as DomainFn,
  buildLimitSubmitState: buildLimitSubmitState as unknown as DomainFn,
  buildLimitFormPanel: buildLimitFormPanel as unknown as DomainFn,
  buildLimitOrdersPanelProps: buildLimitOrdersPanelProps as unknown as DomainFn,
  loadLimitMarketContext: loadLimitMarketContext as unknown as DomainFn,
  planLimitWrapAmount: planLimitWrapAmount as unknown as DomainFn,
  runLimitWrapAction: runLimitWrapAction as unknown as DomainFn,
  decideLimitOrderActionById: decideLimitOrderActionById as unknown as DomainFn,
  describeLimitWorsePrompt: describeLimitWorsePrompt as unknown as DomainFn,
  buildLimitOrdersLoadPatch: buildLimitOrdersLoadPatch as unknown as DomainFn,
  describeLimitOrdersRefreshToast: describeLimitOrdersRefreshToast as unknown as DomainFn,
  loadLimitOrders: loadLimitOrders as unknown as DomainFn,
  runLimitOrderAction: runLimitOrderAction as unknown as DomainFn,
  runLimitClaimAction: runLimitClaimAction as unknown as DomainFn,
  runLimitCancelAction: runLimitCancelAction as unknown as DomainFn
});

/** 旧层 `?.catch?.(() => {})` 的等价语义：结果有 catch 就吞掉拒绝，否则跳过。 */
function catchQuiet(result: unknown): void {
  const maybe = result as { catch?: (handler: () => void) => unknown } | null | undefined;
  if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {});
}

/** 对外暴露的限价核心 API（旧层按名调用，签名与旧版一致）。 */
export interface LimitCoreApi {
  limitCall: <T = unknown>(name: string, args?: unknown, fallback?: unknown) => T;
  limitText: (pair: LimitTextPair | null | undefined, fallback?: string) => string;
  limitExpiry: (days: unknown) => { days: unknown; expiresAt: unknown };
  limitExactBuyRaw: (input: unknown) => { ok: boolean; raw: unknown };
  limitSymbolPrice: (symbol: string) => unknown;
  limitTokenIcon: (symbol: unknown) => string;
  limitTokenPrice: (token: unknown) => number | null;
  getLimitTokenListForChain: (chainKey: unknown) => LimitTokenLike[];
  getLimitTokenBalance: (wallet: unknown, token: unknown) => number | null;
  getLimitPickerCatalog: (side: string) => LimitTokenLike[];
  resolveLimitSelectedTokens: () => LimitSelectedTokens;
  clearLimitDraft: () => void;
  setSwapPanelMode: (mode: string) => void;
  setLimitChain: (chainKey: unknown) => void;
  resolveLimitPriceOrientation: (sellToken: LimitTokenLike | null, buyToken: LimitTokenLike | null) => LimitPriceOrientation;
  toLimitDisplayPrice: (canonicalRateOutPerIn: unknown, inverted: unknown) => string;
  toggleLimitPriceOrientation: () => void;
  handleLimitInput: () => void;
  handleLimitRateInput: () => void;
  setLimitMaxAmount: () => void;
  flipLimitTokens: () => void;
  applyLimitRateOffset: (pct: unknown) => void;
  applyLimitRateOffsetByIndex: (idx: unknown) => void;
  limitTickContext: (sellToken: LimitTokenLike | null, buyToken: LimitTokenLike | null) => LimitTick | null;
  stepLimitDclPoint: (dir: unknown) => void;
  toggleLimitSplitTicks: (checked: unknown) => void;
  setLimitExpiryDays: (days: unknown) => void;
  setLimitOrdersTab: (tab: string) => void;
  limitBindPorts: (target: unknown, pairs: unknown) => Record<string, ((...args: unknown[]) => unknown) | null>;
  limitChainPorts: (chain: string) => LimitChainPorts;
  limitOrderLimits: (lo: unknown) => Record<string, unknown>;
  evaluateLimitOrderState: () => { disabled: boolean; action: string; text: string; error: string };
  buildLimitFormViewModel: () => Record<string, unknown>;
  buildLimitPanelProps: (formVm?: Record<string, unknown> | null) => Record<string, unknown> | null;
  renderLimitOrderCalculations: () => void;
}

/**
 * 创建限价单核心 API。
 * @param ports 宿主端口：$ / getState / t / showToast / resetFormFields / getTokens / getContracts /
 *   getLimitOrders / getSwapTokenCatalog / getSymbolPrice / getTokenUnitPrice / getWalletNativeBalanceForToken /
 *   getWalletTokenRawBaseUnits / formatBal / formatTokenPrice / formatUsd / formatMaxDecimalString /
 *   isStablecoinSymbol / ensureEthersLoaded / renderSwapView / showConfirmDialogAsync /
 *   adapterPortPairs / contractPortPairs / pushPanel / peer(name)
 */
export function createLimitCore(ports: LimitCoreHost = {}): LimitCoreApi {
  const _ports: LimitCoreHost | null = ports && typeof ports === 'object' ? ports : null;
  const _warned = new Set<string>();

  function host(): LimitCoreHost {
    if (!_ports) throw new Error('LIMIT_ORDERS_CORE_HOST_MISSING');
    return _ports;
  }

  function limitCall<T = unknown>(name: string, args?: unknown, fallback?: unknown): T {
    const fn = DOMAIN_FNS[name];
    if (typeof fn === 'function') return fn(args) as T;
    if (!_warned.has(name)) {
      _warned.add(name);
      console.warn(`[limit] Domain ${name} unavailable; using legacy fallback`);
    }
    return fallback as T;
  }

  const t: LimitTranslate = (zh: string, en: string) => (host().t as LimitTranslate)(zh, en);
  const state = (): LimitCoreState => (host().getState as () => LimitCoreState)();
  const peer = (name: string): ((...args: unknown[]) => unknown) | null => {
    const h = host();
    const fn = typeof h.peer === 'function' ? h.peer(name) : null;
    return typeof fn === 'function' ? fn as (...args: unknown[]) => unknown : null;
  };

  function limitText(pair: LimitTextPair | null | undefined, fallback = ''): string {
    return pair ? t(pair.zh, pair.en) : fallback;
  }

  const limitExpiry = (days: unknown): { days: unknown; expiresAt: unknown } => limitCall<{ days: unknown; expiresAt: unknown }>('resolveLimitExpiry', { days }, { days: Number(days) || 7, expiresAt: Math.floor(Date.now() / 1000) + (Number(days) || 7) * 86400 });
  const limitExactBuyRaw = (input: unknown): { ok: boolean; raw: unknown } => limitCall<{ ok: boolean; raw: unknown }>('computeExactBuyRaw', input, { ok: false, raw: null });

  function limitSymbolPrice(symbol: string): unknown {
    return (host().getSymbolPrice as (symbol: string) => unknown)(symbol === 'wNEAR' ? 'NEAR' : symbol);
  }

  function limitTokenIcon(symbol: unknown): string {
    const tokens = (host().getTokens as () => { TOKEN_ICON_MAP?: Record<string, string> } | null)();
    return (tokens && tokens.TOKEN_ICON_MAP && tokens.TOKEN_ICON_MAP[String(symbol).toUpperCase()]) || '';
  }

  function limitTokenPrice(token: unknown): number | null {
    return limitCall<number | null>('resolveLimitTokenPrice', { token, fallbackOf: limitSymbolPrice }, null);
  }

  function getLimitTokenListForChain(chainKey: unknown): LimitTokenLike[] {
    const lo = (host().getLimitOrders as () => LimitOrdersCatalog | null)();
    const chain = String(chainKey || 'near').toLowerCase();
    return limitCall<LimitTokenLike[]>('buildLimitTokenListForChain', {
      chain, catalog: (host().getSwapTokenCatalog as () => LimitTokenLike[] | null)(),
      nearAllowed: lo && lo.getNearLimitSellTokens ? lo.getNearLimitSellTokens() : [], nearMeta: (lo && lo.NEAR_LIMIT_TOKEN_META) || null,
      evmFallbacks: (lo && lo.LIMIT_EVM_FALLBACK_TOKENS && lo.LIMIT_EVM_FALLBACK_TOKENS[chain]) || [],
      priceOf: limitSymbolPrice, iconOf: limitTokenIcon,
      isSolanaEligible: (item: unknown) => Boolean(lo && lo.isSolanaTokenEligibleForLimit && lo.isSolanaTokenEligibleForLimit(item))
    }, []);
  }

  // 代币可卖余额：NEAR 走 wrap.near 的「wNEAR + 原生 NEAR − Gas/押金」口径，其余链用钱包余额。
  function getLimitTokenBalance(wallet: unknown, token: unknown): number | null {
    const lo = (host().getLimitOrders as () => LimitOrdersCatalog | null)();
    const st = state();
    const contracts = (host().getContracts as () => LimitContractsHost | null)();
    return limitCall<number | null>('resolveLimitTokenBalance', {
      wallet, token,
      nearChainBalance: Number((contracts && contracts.resolveWalletChainBalance ? contracts.resolveWalletChainBalance(wallet, 'near') : null) || 0),
      gasReserve: Number(lo?.DCL_GAS_RESERVE_NEAR ?? 0.05), storageDeposit: Number(lo?.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
      storageRegistered: st.limit?.dclStorageRegistered === true, nativeBalanceOf: host().getWalletNativeBalanceForToken
    }, null);
  }

  function getLimitPickerCatalog(side: string): LimitTokenLike[] {
    const st = state();
    const lo = (host().getLimitOrders as () => LimitOrdersCatalog | null)();
    const chain = st.limit.chain || 'near';
    const list = getLimitTokenListForChain(chain);
    return limitCall<LimitTokenLike[]>('selectLimitPickerTokens', {
      side,
      chain,
      list,
      limitState: st.limit,
      counterTokens: lo && chain === 'near' && lo.getNearLimitCounterTokens ? lo.getNearLimitCounterTokens(st.limit.sellContract) : [],
      isEvmNativeSentinel: (addr: unknown) => Boolean(lo && lo.isEvmNativeSentinel && lo.isEvmNativeSentinel(addr))
    }, list);
  }

  function resolveLimitSelectedTokens(): LimitSelectedTokens {
    const st = state();
    const lo = (host().getLimitOrders as () => LimitOrdersCatalog | null)();
    const chain = st.limit.chain || 'near';
    const list = getLimitTokenListForChain(chain);
    if (list.length === 0) return { sellToken: null, buyToken: null };
    const resolved = limitCall<LimitSelectedTokens | null>('resolveLimitDefaultPair', {
      chain,
      list,
      limitState: st.limit,
      counterTokens: lo && chain === 'near' && lo.getNearLimitCounterTokens ? lo.getNearLimitCounterTokens(st.limit.sellContract) : [],
      wrappedNative: (lo && lo.COW_CHAINS && lo.COW_CHAINS[chain] && lo.COW_CHAINS[chain].wrappedNative) || '',
      solNativeMint: lo ? lo.SOL_NATIVE_MINT : '',
      isEvmNativeSentinel: (addr: unknown) => Boolean(lo && lo.isEvmNativeSentinel && lo.isEvmNativeSentinel(addr))
    }, null);
    // 缺桥不做默认币对推断：宁可空态也不猜币对。
    if (!resolved) return { sellToken: null, buyToken: null };
    if (resolved.sellToken) st.limit.sellContract = resolved.sellToken.contractAddress;
    if (resolved.buyToken) st.limit.buyContract = resolved.buyToken.contractAddress;
    return resolved;
  }

  // 关闭限价面板（切回市价）时清空草稿：State + DOM 双清（AGENTS §4），只保留币对偏好。
  function clearLimitDraft(): void {
    const st = state();
    (host().resetFormFields as (ids: string[], target: unknown, patch: unknown) => void)(['limit-amount-in', 'limit-target-rate'], st.limit,
      limitCall('buildLimitDraftClearPatch', undefined, { amountIn: '', targetRate: '', snappedPoint: null, errorMsg: '' }));
  }

  function setSwapPanelMode(mode: string): void {
    const st = state();
    const next = mode === 'limit' ? 'limit' : 'market';
    const leavingLimit = st.swap.panelMode === 'limit' && next !== 'limit';
    st.swap.panelMode = next;
    const $q = host().$ as LimitHostQuery;
    ([['swap-market-panel', next !== 'market'], ['swap-limit-panel', next !== 'limit']] as [string, boolean][])
      .forEach(([id, hidden]) => $q(id)?.classList.toggle('hidden', hidden));
    ([['swap-mode-market-btn', next === 'market'], ['swap-mode-limit-btn', next === 'limit']] as [string, boolean][])
      .forEach(([id, active]) => $q(id)?.classList.toggle('active', active));
    if (next === 'limit') {
      peer('renderLimitOrderView')?.();
      catchQuiet(peer('refreshLimitMarketContextAsync')?.());
      catchQuiet(peer('refreshLimitOrdersAsync')?.(false));
    } else {
      if (leavingLimit) clearLimitDraft();
      (host().renderSwapView as () => void)();
    }
  }

  function setLimitChain(chainKey: unknown): void {
    const st = state();
    st.limit.chain = String(chainKey || 'near').toLowerCase();
    (host().resetFormFields as (ids: string[], target: unknown, patch: unknown) => void)(['limit-amount-in', 'limit-target-rate'], st.limit,
      limitCall('buildLimitChainResetPatch', undefined, { sellContract: '', buyContract: '', amountIn: '', targetRate: '' }));
    peer('renderLimitOrderView')?.();
    catchQuiet(peer('refreshLimitMarketContextAsync')?.());
    catchQuiet(peer('refreshLimitOrdersAsync')?.(false));
  }

  function resolveLimitPriceOrientation(sellToken: LimitTokenLike | null, buyToken: LimitTokenLike | null): LimitPriceOrientation {
    const st = state();
    return domainResolvePriceOrientation({
      sellSymbol: sellToken && sellToken.symbol,
      buySymbol: buyToken && buyToken.symbol,
      priceInverted: st.limit.priceInverted,
      isStablecoin: host().isStablecoinSymbol as (symbol: string) => boolean
    });
  }

  function toLimitDisplayPrice(canonicalRateOutPerIn: unknown, inverted: unknown): string {
    return domainToLimitDisplayPrice(canonicalRateOutPerIn, inverted);
  }

  function toggleLimitPriceOrientation(): void {
    const st = state();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    // 委托价的显示方向由 Preact（LimitOrderFormPanel）按视图模型重写 value，旧层不再直写输入框。
    st.limit.priceInverted = !inverted;
    peer('renderLimitOrderView')?.();
  }

  function handleLimitInput(): void {
    const st = state();
    st.limit.amountIn = ((host().$ as LimitHostQuery)('limit-amount-in')?.value || '').trim();
    st.limit.errorMsg = '';
    // 只输金额、目标价仍为空时，用实时参考价作为默认兑换价格，保证「预计获得」立即有值；
    // 用户已显式填写目标价时绝不覆盖（切币/关面板仍按双清红线清空，不会跨币种复活）。
    const amt = Number(st.limit.amountIn);
    const liveRate = Number(st.limit.liveMarketRate);
    if (!(Number(st.limit.targetRate) > 0) && Number.isFinite(amt) && amt > 0
      && Number.isFinite(liveRate) && liveRate > 0) {
      st.limit.targetRate = String(liveRate);
      st.limit.snappedPoint = null;
    }
    renderLimitOrderCalculations();
  }

  function handleLimitRateInput(): void {
    const st = state();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    // 反向显示时输入的是买单价，Domain 负责换成 canonical 汇率（非法/非正 → 空）。
    st.limit.targetRate = limitCall<string>('normalizeLimitTargetRateInput', { raw: ((host().$ as LimitHostQuery)('limit-target-rate')?.value || '').trim(), inverted }, '');
    st.limit.snappedPoint = null;
    st.limit.errorMsg = '';
    renderLimitOrderCalculations();
  }

  function setLimitMaxAmount(): void {
    const st = state();
    const wallet = st.getActiveWallet();
    const { sellToken } = resolveLimitSelectedTokens();
    if (!wallet || !sellToken) return;
    const lo = (host().getLimitOrders as () => LimitOrdersCatalog | null)();
    const out = limitCall<{ text: string }>('resolveLimitMaxAmountText', {
      chain: st.limit.chain, sellContract: sellToken.contractAddress, sellBalance: getLimitTokenBalance(wallet, sellToken) || 0,
      solNativeMint: lo?.SOL_NATIVE_MINT, solGasReserve: lo?.SOL_LIMIT_GAS_RESERVE, decimals: sellToken.decimals || 6,
      rawUnits: (host().getWalletTokenRawBaseUnits as (wallet: unknown, chain: unknown, contract: unknown) => unknown)(wallet, st.limit.chain, sellToken.contractAddress),
      formatMax: host().formatMaxDecimalString
    }, { text: '0' });
    st.limit.amountIn = out.text;
    st.limit.errorMsg = '';
    renderLimitOrderCalculations();
  }

  function flipLimitTokens(): void {
    const st = state();
    const lo = (host().getLimitOrders as () => LimitOrdersCatalog | null)();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    if (!sellToken || !buyToken) return;
    const flip = limitCall<LimitActionDecision>('canFlipLimitTokens', {
      chain: st.limit.chain,
      buyContract: buyToken.contractAddress,
      isEvmNativeSentinel: (addr: unknown) => Boolean(lo && lo.isEvmNativeSentinel && lo.isEvmNativeSentinel(addr))
    }, { allowed: true, code: 'LIMIT_FLIP_ALLOWED' });
    if (!flip.allowed) {
      (host().showToast as (m: unknown) => void)(t('原生 Gas 币不可直接挂单卖出', 'Native gas coin cannot be sold directly'));
      return;
    }
    st.limit.sellContract = buyToken.contractAddress;
    st.limit.buyContract = sellToken.contractAddress;
    (host().resetFormFields as (ids: string[], target: unknown, patch: unknown) => void)(['limit-amount-in', 'limit-target-rate'], st.limit,
      limitCall('buildLimitFlipPatch', undefined, { amountIn: '', targetRate: '' }));
    st.limit.liveMarketRate = st.limit.liveMarketRate && Number(st.limit.liveMarketRate) > 0 ? (1 / Number(st.limit.liveMarketRate)) : null;
    peer('renderLimitOrderView')?.();
    catchQuiet(peer('refreshLimitMarketContextAsync')?.());
  }

  const actions = createLimitCoreActions({
    host,
    state,
    peer,
    t,
    limitCall,
    limitText,
    limitTokenPrice,
    getLimitTokenListForChain,
    getLimitTokenBalance,
    resolveLimitSelectedTokens,
    resolveLimitPriceOrientation,
    toLimitDisplayPrice
  });

  function applyLimitRateOffset(pct: unknown): void { return actions.applyLimitRateOffset(pct); }
  function applyLimitRateOffsetByIndex(idx: unknown): void { return actions.applyLimitRateOffsetByIndex(idx); }
  function limitTickContext(sellToken: LimitTokenLike | null, buyToken: LimitTokenLike | null): LimitTick | null { return actions.limitTickContext(sellToken, buyToken); }
  function stepLimitDclPoint(dir: unknown): void { return actions.stepLimitDclPoint(dir); }
  function toggleLimitSplitTicks(checked: unknown): void { return actions.toggleLimitSplitTicks(checked); }
  function setLimitExpiryDays(days: unknown): void { return actions.setLimitExpiryDays(days); }
  function setLimitOrdersTab(tab: string): void { return actions.setLimitOrdersTab(tab); }
  function limitBindPorts(target: unknown, pairs: unknown): Record<string, ((...args: unknown[]) => unknown) | null> { return actions.limitBindPorts(target, pairs); }
  function limitChainPorts(chain: string): LimitChainPorts { return actions.limitChainPorts(chain); }
  function limitOrderLimits(lo: unknown): Record<string, unknown> { return actions.limitOrderLimits(lo); }
  function evaluateLimitOrderState(): { disabled: boolean; action: string; text: string; error: string } { return actions.evaluateLimitOrderState(); }
  function buildLimitFormViewModel(): Record<string, unknown> { return actions.buildLimitFormViewModel(); }
  function buildLimitPanelProps(formVm: Record<string, unknown> | null = null): Record<string, unknown> | null { return actions.buildLimitPanelProps(formVm); }
  function renderLimitOrderCalculations(): void { return actions.renderLimitOrderCalculations(); }

  return {
    limitCall,
    limitText,
    limitExpiry,
    limitExactBuyRaw,
    limitSymbolPrice,
    limitTokenIcon,
    limitTokenPrice,
    getLimitTokenListForChain,
    getLimitTokenBalance,
    getLimitPickerCatalog,
    resolveLimitSelectedTokens,
    clearLimitDraft,
    setSwapPanelMode,
    setLimitChain,
    resolveLimitPriceOrientation,
    toLimitDisplayPrice,
    toggleLimitPriceOrientation,
    handleLimitInput,
    handleLimitRateInput,
    setLimitMaxAmount,
    flipLimitTokens,
    applyLimitRateOffset,
    applyLimitRateOffsetByIndex,
    limitTickContext,
    stepLimitDclPoint,
    toggleLimitSplitTicks,
    setLimitExpiryDays,
    setLimitOrdersTab,
    limitBindPorts,
    limitChainPorts,
    limitOrderLimits,
    evaluateLimitOrderState,
    buildLimitFormViewModel,
    buildLimitPanelProps,
    renderLimitOrderCalculations
  };
}
