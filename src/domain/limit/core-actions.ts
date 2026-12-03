// Domain 层 · 限价单端口组装、档位步进与面板视图模型构建。
import type { LimitTranslate } from './price.ts';
import type { LimitPriceOrientation } from './price.ts';
import type { LimitTokenLike } from './selection.ts';
import type { DclPoolInfo } from './dcl.ts';
import type { LimitTick, LimitRateOffsetPlan, LimitTickStepPlan } from './dcl-tuning.ts';
import type { LimitPanelState, LimitPanelPorts } from './panel-model.ts';

/** 一次 DOM 取元素端口（旧层 `$`）。 */
export type LimitHostQuery = (id: string) => (HTMLElement & { value?: string }) | null;

/** 限价适配器目录（旧层 getLimitOrders 的读面）。 */
export interface LimitOrdersCatalog {
  getNearLimitSellTokens?: () => unknown[];
  NEAR_LIMIT_TOKEN_META?: Record<string, unknown> | null;
  LIMIT_EVM_FALLBACK_TOKENS?: Record<string, unknown[]>;
  getNearLimitCounterTokens?: (sellContract: unknown) => unknown[];
  isSolanaTokenEligibleForLimit?: (token: unknown) => unknown;
  isEvmNativeSentinel?: (address: unknown) => unknown;
  isEvmChainLimitSupported?: (chain: string) => unknown;
  resolveNearLimitPoolId?: (sell: unknown, buy: unknown) => unknown;
  dclPointToPrice?: (args: Record<string, unknown>) => unknown;
  priceToDclPoint?: (args: Record<string, unknown>) => unknown;
  normalizeNearContract?: (address: unknown) => unknown;
  COW_CHAINS?: Record<string, { wrappedNative?: string; minUsd?: unknown; gasReserve?: unknown }>;
  SOL_NATIVE_MINT?: string;
  SOL_LIMIT_MIN_USD?: unknown;
  SOL_LIMIT_GAS_RESERVE?: unknown;
  DCL_GAS_RESERVE_NEAR?: unknown;
  DCL_STORAGE_DEPOSIT_NEAR?: unknown;
  [field: string]: unknown;
}

/** 合约端口目录（旧层 getContracts 的读面）。 */
export interface LimitContractsHost {
  resolveWalletChainBalance?: (wallet: unknown, chain: string) => unknown;
  resolveWalletEvmSender?: (wallet: unknown) => unknown;
  [field: string]: unknown;
}

/** 限价表单状态（核心编排读写的字段，允许额外字段透传）。 */
export interface LimitCoreLimitState extends LimitPanelState {
  chain?: string;
  sellContract?: string | null;
  buyContract?: string | null;
  splitTwoTicks?: boolean;
  expiryDays?: unknown;
  [field: string]: unknown;
}

/** 全局 State（只声明限价编排读取的字段）。 */
export interface LimitCoreState {
  limit: LimitCoreLimitState;
  swap: { panelMode?: string; [field: string]: unknown };
  lang?: string;
  getActiveWallet: () => unknown;
  [field: string]: unknown;
}

/** 宿主端口（UI 组合根注入）。 */
export interface LimitCoreHost {
  t?: LimitTranslate;
  getState?: () => LimitCoreState;
  peer?: (name: string) => unknown;
  $?: LimitHostQuery;
  resetFormFields?: (ids: string[], target: unknown, patch: unknown) => void;
  showToast?: (message: unknown) => void;
  getTokens?: () => { TOKEN_ICON_MAP?: Record<string, string> } | null;
  getContracts?: () => LimitContractsHost | null;
  getLimitOrders?: () => LimitOrdersCatalog | null;
  getSwapTokenCatalog?: () => LimitTokenLike[] | null;
  getSymbolPrice?: (symbol: string) => unknown;
  getWalletNativeBalanceForToken?: (wallet: unknown, bc: string, symbol: unknown, contract: unknown) => unknown;
  getWalletTokenRawBaseUnits?: (wallet: unknown, chain: string, contract: unknown) => unknown;
  formatBal?: (value: unknown, maxDecimals?: number) => string;
  formatTokenPrice?: (value: unknown) => string;
  formatUsd?: (value: unknown) => string;
  formatMaxDecimalString?: (amount: number, decimals: number, rawUnits: unknown) => string;
  getTokenUnitPrice?: (token: unknown) => unknown;
  isStablecoinSymbol?: (symbol: string) => boolean;
  ensureEthersLoaded?: () => unknown;
  renderSwapView?: () => void;
  pushPanel?: (view: unknown) => void;
  adapterPortPairs?: [string, string][];
  contractPortPairs?: [string, string][];
  [field: string]: unknown;
}

/** Domain 纯函数调用端口（保留旧 limitCall(name, args, fallback) 形态）。 */
export type LimitCallFn = <T = unknown>(name: string, args?: unknown, fallback?: unknown) => T;

/** 已解析的卖出/买入币。 */
export interface LimitSelectedTokens {
  sellToken: LimitTokenLike | null;
  buyToken: LimitTokenLike | null;
}

/** 链端口集合（装配给 Domain 读面；额外字段由适配器端口对注入）。 */
export interface LimitChainPorts {
  [field: string]: unknown;
  supportsEvm: boolean;
  ensureEthers: () => unknown;
  tokenBalance: (wallet: unknown, token: unknown) => unknown;
  tokenPrice: (token: unknown) => unknown;
  evmConfig: { wrappedNative?: string; minUsd?: unknown; gasReserve?: unknown } | null;
  isEvmNativeSentinel: (address: unknown) => boolean;
  solNativeMint: string;
  limits: Record<string, unknown>;
  resolveEvmOwner: (wallet: unknown) => unknown;
  evmOwner: (wallet: unknown) => unknown;
}

/** createLimitCoreActions 的依赖面（全部来自 createLimitCore 的闭包）。 */
export interface LimitCoreActionsDeps {
  host: () => LimitCoreHost;
  state: () => LimitCoreState;
  peer: (name: string) => ((...args: unknown[]) => unknown) | null;
  t: LimitTranslate;
  limitCall: LimitCallFn;
  limitText: (pair: { zh: string; en: string } | null | undefined, fallback?: string) => string;
  limitTokenPrice: (token: unknown) => number | null;
  getLimitTokenListForChain: (chainKey: string) => LimitTokenLike[];
  getLimitTokenBalance: (wallet: unknown, token: unknown) => number | null;
  resolveLimitSelectedTokens: () => LimitSelectedTokens;
  resolveLimitPriceOrientation: (sellToken: LimitTokenLike | null, buyToken: LimitTokenLike | null) => LimitPriceOrientation;
  toLimitDisplayPrice: (canonicalRateOutPerIn: unknown, inverted: unknown) => string;
}

/** 下单按钮读面（evaluateLimitOrderState 的结果）。 */
export interface LimitOrderStateView {
  disabled: boolean;
  action: string;
  text: string;
  error: string;
}

/** 限价核心动作集合（createLimitCore 直接挂到对外 API）。 */
export interface LimitCoreActions {
  limitTickContext: (sellToken: LimitTokenLike | null, buyToken: LimitTokenLike | null) => LimitTick | null;
  applyLimitRateOffset: (pct: unknown) => void;
  applyLimitRateOffsetByIndex: (idx: unknown) => void;
  stepLimitDclPoint: (dir: unknown) => void;
  toggleLimitSplitTicks: (checked: unknown) => void;
  setLimitExpiryDays: (days: unknown) => void;
  setLimitOrdersTab: (tab: string) => void;
  limitBindPorts: (target: unknown, pairs: unknown) => Record<string, ((...args: unknown[]) => unknown) | null>;
  limitChainPorts: (chain: string) => LimitChainPorts;
  limitOrderLimits: (lo: unknown) => Record<string, unknown>;
  evaluateLimitOrderState: () => LimitOrderStateView;
  buildLimitFormViewModel: () => Record<string, unknown>;
  buildLimitPanelProps: (formVm?: Record<string, unknown> | null) => Record<string, unknown> | null;
  renderLimitOrderCalculations: () => void;
}

export function createLimitCoreActions({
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
}: LimitCoreActionsDeps): LimitCoreActions {
  function limitTickContext(sellToken: LimitTokenLike | null, buyToken: LimitTokenLike | null): LimitTick | null {
    const h = host();
    const lo = typeof h.getLimitOrders === 'function' ? h.getLimitOrders() : null;
    if (!lo || !sellToken || !buyToken) return null;
    return limitCall<LimitTick | null>('buildLimitTick', {
      sellToken,
      buyToken,
      poolInfo: state().limit.poolInfo as DclPoolInfo | null,
      resolvePoolId: (sell: unknown, buy: unknown) => (lo.resolveNearLimitPoolId as (a: unknown, b: unknown) => unknown)(sell, buy),
      ports: {
        pointToPrice: (args: Record<string, unknown>) => (lo.dclPointToPrice as (a: Record<string, unknown>) => unknown)(args),
        priceToPoint: (args: Record<string, unknown>) => (lo.priceToDclPoint as (a: Record<string, unknown>) => unknown)(args)
      }
    }, null);
  }

  function applyLimitRateOffset(pct: unknown): void {
    const st = state();
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const plan = limitCall<LimitRateOffsetPlan | null>('planLimitRateOffset', {
      baseRate: st.limit.liveMarketRate || st.limit.targetRate,
      inverted,
      pct,
      tick: st.limit.chain === 'near' ? limitTickContext(sellToken, buyToken) : null
    }, null);
    if (!plan) {
      if (typeof host().showToast === 'function') (host().showToast as (m: unknown) => void)(t('暂无实时参考价', 'Live reference price unavailable'));
      return;
    }
    st.limit.snappedPoint = plan.point;
    st.limit.targetRate = plan.targetRate;
    const rateInput = typeof host().$ === 'function' ? (host().$ as LimitHostQuery)('limit-target-rate') : null;
    if (rateInput) rateInput.value = toLimitDisplayPrice(plan.rate, inverted);
    renderLimitOrderCalculations();
  }

  function applyLimitRateOffsetByIndex(idx: unknown): void {
    const mag = limitCall<number>('limitRateOffsetMagnitude', idx, [0, 0.02, 0.05, 0.10][Number(idx)] ?? 0);
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    return applyLimitRateOffset(inverted && mag > 0 ? -mag : mag);
  }

  function stepLimitDclPoint(dir: unknown): void {
    const st = state();
    const h = host();
    const lo = typeof h.getLimitOrders === 'function' ? h.getLimitOrders() : null;
    if (!lo || st.limit.chain !== 'near') return;
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const tick = limitTickContext(sellToken, buyToken);
    if (!tick) return;
    const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
    const plan = limitCall<LimitTickStepPlan | null>('planLimitTickStepFromState', {
      direction: dir,
      inverted,
      sellToken,
      tick,
      poolInfo: st.limit.poolInfo as DclPoolInfo | null,
      point: st.limit.snappedPoint,
      targetRate: st.limit.targetRate,
      liveMarketRate: st.limit.liveMarketRate,
      normalizeContract: (addr: unknown) => (lo.normalizeNearContract as (a: unknown) => unknown)(addr)
    }, null);
    if (!plan) return;
    st.limit.snappedPoint = plan.point;
    st.limit.targetRate = plan.targetRate;
    renderLimitOrderCalculations();
  }

  function toggleLimitSplitTicks(checked: unknown): void {
    state().limit.splitTwoTicks = Boolean(checked);
    renderLimitOrderCalculations();
  }

  function setLimitExpiryDays(days: unknown): void {
    const st = state();
    st.limit.expiryDays = limitCall<number>('normalizeLimitExpiryDays', days, Number(days) || 7);
    renderLimitOrderCalculations();
  }

  function setLimitOrdersTab(tab: string): void {
    const st = state();
    st.limit.ordersTab = tab === 'history' ? 'history' : 'active';
    peer('renderLimitOrdersList')?.();
  }

  function limitBindPorts(target: unknown, pairs: unknown): Record<string, ((...args: unknown[]) => unknown) | null> {
    const list = (pairs || []) as [string, string][];
    return Object.fromEntries(list.map(([port, method]) => [
      port,
      target && typeof (target as Record<string, unknown>)[method] === 'function'
        ? (...args: unknown[]): unknown => ((target as Record<string, (...a: unknown[]) => unknown>)[method])(...args)
        : null
    ]));
  }

  function limitOrderLimits(lo: unknown): Record<string, unknown> {
    return limitCall<Record<string, unknown>>('resolveLimitOrderLimits', lo, {});
  }

  function limitChainPorts(chain: string): LimitChainPorts {
    const h = host();
    const lo = typeof h.getLimitOrders === 'function' ? h.getLimitOrders() : null;
    const contracts = typeof h.getContracts === 'function' ? h.getContracts() : null;
    const ownerOf = (w: unknown): unknown => (w
      ? ((contracts && contracts.resolveWalletEvmSender && contracts.resolveWalletEvmSender(w)) || (w as Record<string, unknown>).mpcEvmAddress || (w as Record<string, unknown>).evmAddress)
      : null);
    return {
      ...limitBindPorts(lo, h.adapterPortPairs),
      ...limitBindPorts(contracts, h.contractPortPairs),
      supportsEvm: Boolean(lo && lo.isEvmChainLimitSupported && lo.isEvmChainLimitSupported(chain)),
      ensureEthers: () => (h.ensureEthersLoaded as () => unknown)(),
      tokenBalance: (w: unknown, token: unknown) => getLimitTokenBalance(w, token),
      tokenPrice: (token: unknown) => limitTokenPrice(token),
      evmConfig: lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null,
      isEvmNativeSentinel: (addr: unknown) => Boolean(lo && lo.isEvmNativeSentinel && lo.isEvmNativeSentinel(addr)),
      solNativeMint: lo ? String(lo.SOL_NATIVE_MINT || '') : '',
      limits: limitOrderLimits(lo),
      resolveEvmOwner: ownerOf,
      evmOwner: ownerOf
    };
  }

  function evaluateLimitOrderState(): LimitOrderStateView {
    const st = state();
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const view = limitCall<{ disabled?: unknown; action?: unknown; text?: { zh: string; en: string } | null } | null>('buildLimitSubmitState', {
      chain,
      limitState: st.limit,
      wallet: st.getActiveWallet(),
      sellToken,
      buyToken,
      ports: limitChainPorts(chain) as unknown as LimitPanelPorts
    }, null);
    if (!view || !view.text) return { disabled: true, action: 'submit', text: t('当前链不支持限价单', 'Unsupported chain'), error: '' };
    return { disabled: Boolean(view.disabled), action: String(view.action), text: limitText(view.text), error: '' };
  }

  function buildLimitFormViewModel(): Record<string, unknown> {
    const h = host();
    const st = h.getState ? h.getState() : null;
    if (!st) return {};
    const lo = typeof h.getLimitOrders === 'function' ? h.getLimitOrders() : null;
    const chain = st.limit.chain || 'near';
    const { sellToken, buyToken } = resolveLimitSelectedTokens();
    const { inverted, baseSymbol, quoteSymbol } = resolveLimitPriceOrientation(sellToken, buyToken);
    const view = limitCall<{ form: Record<string, unknown>; snappedPoint: number | null } | null>('buildLimitFormPanel', {
      ...st.limit,
      chain,
      lang: st.lang,
      limitState: st.limit,
      wallet: st.getActiveWallet(),
      sellToken,
      buyToken,
      inverted,
      baseSymbol,
      quoteSymbol,
      tick: chain === 'near' ? limitTickContext(sellToken, buyToken) : null,
      evmConfig: lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null,
      ports: {
        ...limitChainPorts(chain),
        t: h.t,
        formatBal: h.formatBal,
        formatTokenPrice: h.formatTokenPrice,
        formatUsd: h.formatUsd,
        unitPriceOf: h.getTokenUnitPrice,
        solMinUsd: lo ? lo.SOL_LIMIT_MIN_USD : 5
      }
    }, null);
    if (!view) return {};
    if ((st.limit.snappedPoint === null || st.limit.snappedPoint === undefined) && view.snappedPoint !== null && view.snappedPoint !== undefined) {
      st.limit.snappedPoint = view.snappedPoint;
    }
    return view.form;
  }

  function buildLimitPanelProps(formVm: Record<string, unknown> | null = null): Record<string, unknown> | null {
    const h = host();
    const st = h.getState ? h.getState() : null;
    if (!st) return null;
    if (!(typeof h.getLimitOrders === 'function' ? h.getLimitOrders() : null) || !(typeof h.getContracts === 'function' ? h.getContracts() : null)) return null;
    const chain = st.limit.chain || 'near';
    return limitCall<Record<string, unknown> | null>('buildLimitOrdersPanelProps', {
      chain,
      lang: st.lang,
      limitState: st.limit,
      tokenList: getLimitTokenListForChain(chain),
      form: formVm || buildLimitFormViewModel(),
      ports: { ...limitChainPorts(chain), formatBal: h.formatBal }
    }, null);
  }

  function renderLimitOrderCalculations(): void {
    const push = typeof host().pushPanel === 'function' ? host().pushPanel : null;
    if (push) push(buildLimitFormViewModel());
  }

  return {
    limitTickContext,
    applyLimitRateOffset,
    applyLimitRateOffsetByIndex,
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
