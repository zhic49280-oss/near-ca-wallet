// Domain 层 · Swap 报价调度、防抖/取消、缓存、路由分发、Max 计算与渲染视图控制器。
// 依赖规则：只依赖同层纯模块；网络报价、Chains 单位换算、定时器与 DOM 更新均由调用方注入。
//
// 类型口径：QuoteRequest / QuoteResult / 缓存条目是真实返回形状（金额一律保持原字段与精度）；
// 网络报价端口（Jupiter / EVM DEX / 1Click 复合）只声明本层读取的字段，其余原样透传。

import {
  buildSwapFlipPatch,
  buildSwapFormResetPatch,
  buildSwapQuoteCancelPatch
} from './form-state.mjs';
import {
  createSwapQuoteRequestSnapshot as createSwapQuoteRequestSnapshotRaw,
  describeSwapQuoteFailure as describeSwapQuoteFailureRaw,
  describeUnsupportedSwapOrigin as describeUnsupportedSwapOriginRaw,
  isSwapQuoteRequestStale as isSwapQuoteRequestStaleRaw,
  planSwapQuoteCacheUse as planSwapQuoteCacheUseRaw,
  planSwapQuoteRequest as planSwapQuoteRequestRaw,
  planSwapQuoteSchedule as planSwapQuoteScheduleRaw,
  resolveCompositeRouteLabel as resolveCompositeRouteLabelRaw,
  resolveSwapRouteBadgeText as resolveSwapRouteBadgeTextRaw
} from './quote-select.mjs';
import { buildSwapQuoteView as buildSwapQuoteViewRaw } from './quote-view.mjs';
import { planSwapLiveGasPrefetch as planSwapLiveGasPrefetchRaw, resolveCrossChainRecipients as resolveCrossChainRecipientsRaw } from './route-plan.mjs';
import type {
  TokenMeta,
  WalletView,
  SwapQuoteData,
  SwapStateView,
  SwapGasPlan,
  SwapGasReserveInfo,
  SwapMaxSpendableResult,
  SwapScaledGasUnits,
  SwapLiveGasEstimate
} from './catalog.ts';

// 同层纯函数的真实调用契约（.mjs 导出在本层按实际参数形状收窄；运行期实现与签名不变）。
const planSwapQuoteRequest = planSwapQuoteRequestRaw as unknown as (args: {
  swapState: SwapStateView;
  fromToken: TokenMeta | null;
  toToken: TokenMeta | null;
  sameChainDex: boolean;
  walletId: string;
  originSupported: boolean;
  toBaseUnits?: ((amount: string | number, decimals?: number) => string) | undefined;
}) => SwapQuoteRequest;
const planSwapQuoteCacheUse = planSwapQuoteCacheUseRaw as unknown as (args: { cached: SwapQuoteCacheEntry | undefined; nowMs: number }) => SwapQuoteCacheUse;
const planSwapQuoteSchedule = planSwapQuoteScheduleRaw as unknown as (swapState: SwapStateView) => { pending: boolean; delayMs: number; amount: number };
const isSwapQuoteRequestStale = isSwapQuoteRequestStaleRaw as unknown as (snapshot: unknown, swapState: SwapStateView | null) => boolean;
const createSwapQuoteRequestSnapshot = createSwapQuoteRequestSnapshotRaw as unknown as (swapState: SwapStateView) => unknown;
const describeUnsupportedSwapOrigin = describeUnsupportedSwapOriginRaw as unknown as (args: { chain?: string }, t: (zh: string, en: string) => string) => string;
const describeSwapQuoteFailure = describeSwapQuoteFailureRaw as unknown as (error: unknown, deps: { t?: (zh: string, en: string) => string; toUserFriendlyError?: (error: unknown, zh: string, en: string) => string }) => string;
const resolveSwapRouteBadgeText = resolveSwapRouteBadgeTextRaw as unknown as (args: { fromToken: TokenMeta | null; toToken: TokenMeta | null; sameChainDex: boolean; t: (zh: string, en: string) => string }, deps: { shortNameOf: (chain: string) => string }) => string;
const resolveCompositeRouteLabel = resolveCompositeRouteLabelRaw as unknown as (quote: SwapQuoteData, t: (zh: string, en: string) => string) => string;
const planSwapLiveGasPrefetch = planSwapLiveGasPrefetchRaw as unknown as (args: { fromToken: TokenMeta | null; isNative: boolean; hasFreshFromGas: boolean; destShowSelector: boolean }) => { fromGas: boolean; destGas: boolean };
const resolveCrossChainRecipients = resolveCrossChainRecipientsRaw as unknown as (args: { nearId: string | undefined; defaultTo: string; defaultFrom: string; custom: string; isThirdParty: boolean; selfRequired: boolean }) => { recipient: string; refundTo: string };
const buildSwapQuoteView = buildSwapQuoteViewRaw as unknown as (args: Record<string, unknown>, deps: Record<string, unknown>) => SwapQuoteView;

/** 一次报价请求的前置判定结果（planSwapQuoteRequest 的真实输出）。 */
export interface SwapQuoteRequest {
  ok: boolean;
  code: string | null;
  amt: number;
  amountRaw: string | null;
  routeKind: string | null;
  cacheKey: string;
  snapshot: unknown;
}

/** 报价缓存条目（键是 buildSwapQuoteCacheKey 的输出）。 */
export interface SwapQuoteCacheEntry {
  ts: number;
  quoteData: SwapQuoteData | null;
  quoteSource?: string;
  feeBps?: number | null;
  grossOutNum?: number | null;
  rateOutPerIn?: number | null;
  amountOut?: string;
  rateText?: string;
  usdInRaw?: number | null;
  usdOutRaw?: number | null;
  usdOut?: string;
}

/** 缓存复用计划（planSwapQuoteCacheUse 的真实输出）。 */
export interface SwapQuoteCacheUse {
  use: boolean;
  quoteData: SwapQuoteData | null;
  expired: boolean;
}

/** 报价视图（buildSwapQuoteView 的真实输出）。 */
export interface SwapQuoteView {
  netOutNum: number;
  ratio: number;
  amountOutText: string;
  rateOutPerIn: number | null;
  rateText: string;
  usdIn: number | null;
  usdOut: number | null;
  usdInText: string;
  usdOutText: string;
  feeBps: number;
  feeText: string;
}

/** 计划域（UI 组合根注入的纯函数集合；缺失时回落到本层实现并告警一次）。 */
export interface SwapPlanDomain {
  resolveSwapRouteBadgeText?: (args: { fromToken: TokenMeta | null; toToken: TokenMeta | null; sameChainDex: boolean }, deps: { t: (zh: string, en: string) => string; shortNameOf: (bc: string) => string }) => string;
  planSwapLiveGasPrefetch?: (args: { fromToken: TokenMeta | null; isNative: boolean; hasFreshFromGas: boolean; destShowSelector: boolean }) => { fromGas: boolean; destGas: boolean };
  buildSwapQuoteView?: (args: Record<string, unknown>, deps: Record<string, unknown>) => SwapQuoteView | null;
  resolveCrossChainRecipients?: (args: { nearId: string | undefined; defaultTo: string; defaultFrom: string; custom: string; isThirdParty: boolean; selfRequired: boolean }) => { recipient: string; refundTo: string };
  resolveCompositeRouteLabel?: (quote: SwapQuoteData, t: (zh: string, en: string) => string) => string;
  [field: string]: unknown;
}

/** 报价渲染模型（余额文案 / 网络+单价标签 / 路由徽标 / 币对变更）。 */
export interface SwapRenderModel {
  isExec: boolean;
  fromBalText: string;
  toBalText: string;
  fromNetLabel: string;
  toNetLabel: string;
  routeBadgeText: string;
  pairChanged: boolean;
}

export interface BuildSwapRenderModelArgs {
  swapState?: SwapStateView;
  fromToken?: TokenMeta | null;
  toToken?: TokenMeta | null;
  sameChainDex?: boolean;
  planDomain?: SwapPlanDomain | null;
  warnFallback?: ((feature: string) => void) | null;
}

export interface SwapRenderModelDeps {
  t?: (zh: string, en: string) => string;
  formatBal?: (value: unknown, decimals?: number) => string;
  formatTokenPrice?: (price: number | null) => string;
  getTokenUnitPrice?: (token: TokenMeta | null) => number | null;
  getAvailableBalance?: (token: TokenMeta | null | undefined) => number | null;
  shortNameOf?: (chain: string) => string;
  [field: string]: unknown;
}

/**
 * 构建 Swap 主界面的纯视图模型（余额文案、网络+单价标签、自动路由徽标、币对变更标记）。
 * 保留 planDomain.resolveSwapRouteBadgeText + warnFallback 探测，兼容测试桩注入。
 */
export function buildSwapRenderModel({
  swapState = {},
  fromToken = null,
  toToken = null,
  sameChainDex = false,
  planDomain = null,
  warnFallback = null
}: BuildSwapRenderModelArgs = {}, deps: SwapRenderModelDeps = {}): SwapRenderModel {
  const tr: (zh: string, en: string) => string = typeof deps.t === 'function' ? deps.t : (zh) => zh;
  const formatBal: (value: unknown, decimals?: number) => string = typeof deps.formatBal === 'function' ? deps.formatBal : (n) => String(n);
  const formatTokenPrice: (price: number | null) => string = typeof deps.formatTokenPrice === 'function' ? deps.formatTokenPrice : () => '--';
  const getTokenUnitPrice: (token: TokenMeta | null) => number | null = typeof deps.getTokenUnitPrice === 'function' ? deps.getTokenUnitPrice : () => null;
  const getAvailableBalance: (token: TokenMeta | null) => number | null = typeof deps.getAvailableBalance === 'function' ? deps.getAvailableBalance : () => null;
  const shortNameOf: (bc: string) => string = typeof deps.shortNameOf === 'function' ? deps.shortNameOf : (bc) => String(bc || '').toUpperCase();

  const fromBal = getAvailableBalance(fromToken);
  const toBal = getAvailableBalance(toToken);
  const formatNetAndPrice = (tok: TokenMeta | null): string => {
    if (!tok) return '--';
    const net = tok.networkName || tok.blockchain || '--';
    const px = getTokenUnitPrice(tok);
    const pxStr = formatTokenPrice(px);
    return pxStr !== '--' ? `${net} · ${pxStr}` : net;
  };

  let routeBadgeText = '';
  if (fromToken && toToken) {
    if (planDomain && typeof planDomain.resolveSwapRouteBadgeText === 'function') {
      routeBadgeText = planDomain.resolveSwapRouteBadgeText({ fromToken, toToken, sameChainDex }, { t: tr, shortNameOf });
    } else {
      if (typeof warnFallback === 'function') warnFallback('resolveSwapRouteBadgeText');
      routeBadgeText = resolveSwapRouteBadgeText({ fromToken, toToken, sameChainDex, t: tr }, { shortNameOf });
    }
  }

  const pairKey = `${fromToken?.assetId || ''}|${toToken?.assetId || ''}`;
  const pairChanged = swapState._recipientPairKey !== pairKey;
  swapState._recipientPairKey = pairKey;

  return {
    isExec: Boolean(swapState._executing),
    fromBalText: `${formatBal(fromBal, 6)} ${fromToken ? fromToken.symbol : ''}`,
    toBalText: `${formatBal(toBal, 6)} ${toToken ? toToken.symbol : ''}`,
    fromNetLabel: formatNetAndPrice(fromToken),
    toNetLabel: formatNetAndPrice(toToken),
    routeBadgeText,
    pairChanged
  };
}

/** Max 计算入参/依赖：余额与实时 Gas 能力全部注入。 */
export interface SetSwapMaxAmountArgs {
  swapState?: SwapStateView;
  wallet?: WalletView | null;
  fromToken?: TokenMeta | null;
  toToken?: TokenMeta | null;
  nextMaxSeq?: () => number;
}

export interface SetSwapMaxAmountResult {
  ok: boolean;
  reason?: string;
  amountIn?: string;
  isMaxSweep?: boolean;
}

export interface SetSwapMaxAmountDeps {
  getAvailableBalance?: (token: TokenMeta | null | undefined) => number | null;
  isTokenNative: (token: TokenMeta) => boolean;
  getRawBaseUnits?: (wallet: WalletView | null | undefined, blockchain: string | undefined, contractAddress: string | null | undefined) => string | null;
  formatMaxDecimalString: (amount: number, decimals: number, rawBaseUnits: string | null) => string;
  onApplyMax?: (amountIn: string, isMaxSweep: boolean) => void;
  prefetchLiveGas?: (force?: boolean) => Promise<SwapLiveGasEstimate | null>;
  resolveCurrentTokens?: () => { fromToken: TokenMeta | null; toToken: TokenMeta | null };
  getCurrentMaxSeq?: () => number;
  resolveEffectiveGasPlan: (wallet: WalletView | null | undefined, fromToken: TokenMeta | null | undefined, toToken: TokenMeta | null | undefined, gasReserveMode?: string, quoteData?: SwapQuoteData | null) => SwapGasPlan;
  scaleLiveGasUnits: (token: TokenMeta | null, liveBalanceRaw?: string | null | undefined, feeRaw?: string | null) => SwapScaledGasUnits;
  fromBaseUnits?: ((raw: string | number | null | undefined, decimals: number) => string) | null;
  computeExactMaxSpendable: (args: Record<string, unknown>) => SwapMaxSpendableResult;
  [field: string]: unknown;
}

/**
 * 全部(Max) 金额计算流程：非原生币即时截断，原生币异步拉实时 Gas 并做序号并发守卫。
 */
export async function executeSetSwapMaxAmount({
  swapState,
  wallet,
  fromToken,
  toToken,
  nextMaxSeq
}: SetSwapMaxAmountArgs = {}, deps: SetSwapMaxAmountDeps = {} as SetSwapMaxAmountDeps): Promise<SetSwapMaxAmountResult> {
  const bal = typeof deps.getAvailableBalance === 'function' ? deps.getAvailableBalance(fromToken) : null;
  if (!swapState || !fromToken || bal === null || bal <= 0) return { ok: false, reason: 'unavailable' };
  const mySeq = typeof nextMaxSeq === 'function' ? nextMaxSeq() : 1;

  if (!deps.isTokenNative(fromToken)) {
    const rawUnits = typeof deps.getRawBaseUnits === 'function'
      ? deps.getRawBaseUnits(wallet, fromToken.blockchain, fromToken.contractAddress)
      : null;
    const amountIn = deps.formatMaxDecimalString(bal, fromToken.decimals || 6, rawUnits);
    swapState.amountIn = amountIn;
    swapState._isMaxSweep = true;
    swapState._maxSweepAssetId = fromToken.assetId;
    swapState._maxSweepAmount = amountIn;
    if (typeof deps.onApplyMax === 'function') deps.onApplyMax(amountIn, true);
    return { ok: true, amountIn, isMaxSweep: true };
  }

  const tokenIdAtStart = fromToken.assetId;
  const liveGas = typeof deps.prefetchLiveGas === 'function'
    ? await deps.prefetchLiveGas(false).catch(() => null)
    : null;
  const current = typeof deps.resolveCurrentTokens === 'function' ? deps.resolveCurrentTokens() : { fromToken, toToken };
  const activeSeq = typeof deps.getCurrentMaxSeq === 'function' ? deps.getCurrentMaxSeq() : mySeq;
  if (mySeq !== activeSeq || !current.fromToken || current.fromToken.assetId !== tokenIdAtStart) {
    return { ok: false, reason: 'stale' };
  }
  const curFrom = current.fromToken;
  const curTo = current.toToken;
  const plan = deps.resolveEffectiveGasPlan(wallet, curFrom, curTo, swapState.gasReserveMode || 'auto', swapState.quoteData || null);
  let effectiveBal = bal;
  let rawUnits = null;
  const activeLiveGas = plan.liveGas || liveGas;
  const scaledGas = deps.scaleLiveGasUnits(curFrom, activeLiveGas && activeLiveGas.liveBalanceBaseUnits, plan.exactFeeBaseUnits);
  if (activeLiveGas && activeLiveGas.liveBalanceBaseUnits && typeof deps.fromBaseUnits === 'function') {
    const liveNum = Number(deps.fromBaseUnits(scaledGas.balanceUnits, curFrom.decimals || 18));
    if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= bal + 1e-12) {
      effectiveBal = liveNum;
      rawUnits = scaledGas.balanceUnits;
    }
  }
  const maxInfo = deps.computeExactMaxSpendable({
    balance: effectiveBal,
    rawBaseUnits: rawUnits,
    decimals: curFrom.decimals || 6,
    isNative: true,
    gasReserve: plan.gasBuffer || 0,
    exactFeeBaseUnits: scaledGas.feeUnits
  });
  const amountIn = maxInfo.maxAmountStr || '0';
  const isMaxSweep = Boolean(maxInfo.maxAmountStr && maxInfo.maxAmountStr !== '0');
  swapState.amountIn = amountIn;
  swapState._isMaxSweep = isMaxSweep;
  swapState._maxSweepAssetId = isMaxSweep ? curFrom.assetId : '';
  swapState._maxSweepAmount = isMaxSweep ? amountIn : '';
  if (typeof deps.onApplyMax === 'function') deps.onApplyMax(amountIn, isMaxSweep);
  return { ok: true, amountIn, isMaxSweep };
}

/** Jupiter 同链报价（Chains 侧实现，字段按真实返回声明）。 */
export interface SolanaJupiterQuote {
  outAmount: string;
  routeLabel?: string;
  bestSource?: string;
  [field: string]: unknown;
}

/** EVM DEX 聚合报价。 */
export interface EvmDexQuote {
  ok: boolean;
  error?: string;
  routeLabel?: string;
  label?: string;
  amountOutFormatted?: string;
  amountInUsd?: number;
  amountOutUsd?: number;
  [field: string]: unknown;
}

/** 跨链复合（1Click / SmartHub / Relay）报价。 */
export interface CrossChainQuote {
  ok: boolean;
  error?: string;
  amountOut?: string;
  amountOutFormatted?: string;
  amountInUsd?: number;
  amountOutUsd?: number;
  [field: string]: unknown;
}

/** 报价控制器依赖（缺失的副作用回调一律可选；核心读端口必选）。 */
export interface SwapQuoteControllerDeps {
  getSwapState?: () => SwapStateView | null;
  getWallet?: () => WalletView | null;
  resolveTokens?: () => { fromToken: TokenMeta | null; toToken: TokenMeta | null };
  isSameChainContractSwap?: (fromToken: TokenMeta | null, toToken: TokenMeta | null, evmChainKeys?: string[]) => boolean;
  isOriginSupported?: (token: TokenMeta | null) => boolean;
  isTokenNative?: (token: TokenMeta | null) => boolean;
  toBaseUnits?: (amount: string | number, decimals?: number) => string;
  fromBaseUnits: (raw: string | number, decimals?: number) => string;
  getPlanDomain?: () => SwapPlanDomain | null;
  warnFallback?: (feature: string) => void;
  buildLiveGasCacheKey: (wallet: WalletView | null, chain: string, kind: string, fromToken: TokenMeta | null, toToken: TokenMeta | null, quoteData: SwapQuoteData | null) => string;
  getGasReserveInfo: (wallet: WalletView | null, fromToken: TokenMeta | null, toToken: TokenMeta | null, mode?: string, quoteData?: SwapQuoteData | null) => SwapGasReserveInfo;
  getFreshLiveGas?: (key: string) => unknown;
  prefetchFromGas?: (force?: boolean) => Promise<unknown>;
  prefetchDestGas?: (force?: boolean) => Promise<unknown>;
  getTokenUnitPrice: (token: TokenMeta | null) => number | null;
  formatBal: (value: unknown, decimals?: number) => string;
  formatUsd: (value: number) => string;
  t?: (zh: string, en: string) => string;
  toUserFriendlyError?: (error: unknown, zh: string, en: string) => string;
  resolveWalletEvmAddress: (wallet: WalletView | null) => string;
  isCustomThirdPartySwapRecipient: (wallet: WalletView | null, toToken: TokenMeta | null, recipientAddress?: string) => boolean;
  getDefaultRecipient: (wallet: WalletView | null, blockchain?: string) => string;
  doesSwapRouteRequireSelfRecipient: (fromToken: TokenMeta | null, toToken: TokenMeta | null, quoteData?: SwapQuoteData | null) => boolean;
  quoteSolanaJupiterSwap: (args: Record<string, unknown>) => Promise<SolanaJupiterQuote>;
  quoteEvmDexSwap: (args: Record<string, unknown>) => Promise<EvmDexQuote>;
  quoteCrossChainWithDexRelay: (args: Record<string, unknown>) => Promise<CrossChainQuote | null>;
  onUpdateUsdEstimates?: () => void;
  onResetDisplay?: () => void;
  onUpdateButton?: () => void;
  onSetError?: (message: string) => void;
  onClearForm?: () => void;
  onAfterFlip?: () => void;
  onRenderQuoteView?: (args: { view: SwapQuoteView; quoteSource?: string; quoteData: SwapQuoteData | null; wallet: WalletView | null; fromToken: TokenMeta | null; toToken: TokenMeta | null }) => void;
  onQuotingStart?: () => void;
  onFallbackUsdOut?: (text: string) => void;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (id: ReturnType<typeof setTimeout>) => void;
  AbortController?: typeof AbortController;
  [field: string]: unknown;
}

/** 报价控制器对外 API（与迁移前 createSwapQuoteController 同形）。 */
export interface SwapQuoteControllerApi {
  cancelPendingQuote: () => void;
  clearAmountAndQuote: () => void;
  flipTokens: () => void;
  scheduleQuote: () => { pending: boolean; delayMs: number; amount: number } | null;
  fetchLiveQuote: () => Promise<unknown>;
  clearCache: () => void;
}

/**
 * 创建有状态的 Swap 报价控制器：管理防抖定时器、AbortController、报价缓存、
 * 序列过期守卫与多路路由报价请求（Solana Jupiter / EVM DEX / 跨链复合聚合）。
 */
export function createSwapQuoteController(deps: SwapQuoteControllerDeps = {} as SwapQuoteControllerDeps): SwapQuoteControllerApi {
  let quoteTimer: ReturnType<typeof setTimeout> | null = null;
  const quoteCache = new Map<string, SwapQuoteCacheEntry>();

  const setTimer = (fn: () => void, ms: number) => (typeof deps.setTimeout === 'function' ? deps.setTimeout(fn, ms) : globalThis.setTimeout(fn, ms));
  const clearTimer = (id: ReturnType<typeof setTimeout>) => (typeof deps.clearTimeout === 'function' ? deps.clearTimeout(id) : globalThis.clearTimeout(id));
  const nowFn = () => (typeof deps.now === 'function' ? deps.now() : Date.now());
  const getSwapState = () => (typeof deps.getSwapState === 'function' ? deps.getSwapState() : null);

  function cancelPendingQuote(): void {
    if (quoteTimer) {
      clearTimer(quoteTimer);
      quoteTimer = null;
    }
    const swap = getSwapState();
    if (swap) {
      if (swap._quoteAbortCtrl) {
        try { swap._quoteAbortCtrl.abort(); } catch (_) {}
        swap._quoteAbortCtrl = null;
      }
      Object.assign(swap, buildSwapQuoteCancelPatch());
    }
  }

  function clearAmountAndQuote(): void {
    cancelPendingQuote();
    const swap = getSwapState();
    if (swap) Object.assign(swap, buildSwapFormResetPatch());
    if (typeof deps.onClearForm === 'function') deps.onClearForm();
  }

  function flipTokens(): void {
    cancelPendingQuote();
    const swap = getSwapState();
    if (swap) Object.assign(swap, buildSwapFlipPatch(swap));
    if (typeof deps.onAfterFlip === 'function') deps.onAfterFlip();
  }

  function scheduleQuote(): { pending: boolean; delayMs: number; amount: number } | null {
    cancelPendingQuote();
    const swap = getSwapState();
    if (!swap) return null;
    const plan = planSwapQuoteSchedule(swap);
    swap._quotePending = plan.pending;
    swap._lastError = '';
    if (typeof deps.onResetDisplay === 'function') deps.onResetDisplay();
    if (typeof deps.onUpdateButton === 'function') deps.onUpdateButton();
    quoteTimer = setTimer(() => { fetchLiveQuote(); }, plan.delayMs);
    return plan;
  }

  async function fetchLiveQuote(): Promise<unknown> {
    const swap = getSwapState();
    const wallet = typeof deps.getWallet === 'function' ? deps.getWallet() : null;
    if (!swap || !wallet) return null;
    swap._quotePending = false;

    const tr: (zh: string, en: string) => string = typeof deps.t === 'function' ? deps.t : (zh) => zh;
    const { fromToken, toToken } = typeof deps.resolveTokens === 'function' ? deps.resolveTokens() : { fromToken: null, toToken: null };
    const sameChainDex = Boolean(typeof deps.isSameChainContractSwap === 'function' && deps.isSameChainContractSwap(fromToken, toToken));
    if (typeof deps.onUpdateUsdEstimates === 'function') deps.onUpdateUsdEstimates();

    const request = planSwapQuoteRequest({
      swapState: swap,
      fromToken,
      toToken,
      sameChainDex,
      walletId: wallet.id || '',
      originSupported: Boolean(fromToken && typeof deps.isOriginSupported === 'function' && deps.isOriginSupported(fromToken)),
      toBaseUnits: deps.toBaseUnits
    }) as SwapQuoteRequest;
    if (!request.ok) {
      swap._quoting = false;
      if (request.code === 'SWAP_ORIGIN_UNSUPPORTED') {
        if (typeof deps.onResetDisplay === 'function') deps.onResetDisplay();
        if (typeof deps.onSetError === 'function') deps.onSetError(describeUnsupportedSwapOrigin({ chain: fromToken!.blockchain }, tr));
      } else if (request.code === 'SWAP_AMOUNT_TOO_SMALL') {
        if (typeof deps.onSetError === 'function') deps.onSetError(tr('输入金额过小', 'Amount too small'));
      } else if (request.code === 'SWAP_AMOUNT_REQUIRED') {
        if (typeof deps.onSetError === 'function') deps.onSetError('');
      }
      return request;
    }

    const { amt, amountRaw, routeKind, cacheKey } = request;
    const planDomain = typeof deps.getPlanDomain === 'function' ? deps.getPlanDomain() : null;
    const warnFallback = typeof deps.warnFallback === 'function' ? deps.warnFallback : () => {};

    const triggerPostQuoteGasSync = (activeQuoteData: SwapQuoteData | null): void => {
      const fromBc = String((fromToken && fromToken.blockchain) || '').toLowerCase();
      const kind = sameChainDex ? 'dex_swap' : 'transfer';
      const qKey = deps.buildLiveGasCacheKey(wallet, fromBc, kind, fromToken, toToken, activeQuoteData);
      const destInfo = deps.getGasReserveInfo(wallet, fromToken, toToken, swap.gasReserveMode || 'auto', activeQuoteData);
      const gasArgs = {
        fromToken,
        isNative: Boolean(typeof deps.isTokenNative === 'function' && deps.isTokenNative(fromToken)),
        hasFreshFromGas: Boolean(typeof deps.getFreshLiveGas === 'function' && deps.getFreshLiveGas(qKey)),
        destShowSelector: Boolean(destInfo && destInfo.showSelector)
      };
      const hasPlanner = Boolean(planDomain && typeof planDomain.planSwapLiveGasPrefetch === 'function');
      if (!hasPlanner) warnFallback('planSwapLiveGasPrefetch');
      const gasPlan = hasPlanner
        ? planDomain!.planSwapLiveGasPrefetch!(gasArgs)
        : planSwapLiveGasPrefetch(gasArgs);
      if (gasPlan.fromGas && typeof deps.prefetchFromGas === 'function') deps.prefetchFromGas(false).catch(() => {});
      if (gasPlan.destGas && typeof deps.prefetchDestGas === 'function') deps.prefetchDestGas(false).catch(() => {});
    };

    swap._quoteReqSeq = (swap._quoteReqSeq || 0) + 1;
    const reqSnapshot = createSwapQuoteRequestSnapshot(swap);
    const isStaleReq = () => isSwapQuoteRequestStale(reqSnapshot, getSwapState());

    const renderQuoteView = (quoteData: SwapQuoteData | null, quoteSource: string | undefined, outHumanNum: number | null, usdInRaw: number | null, usdOutRaw: number | null, preferredRate: number | null = null, feeBpsFallback: number | null = null): SwapQuoteView => {
      const gInfo = deps.getGasReserveInfo(wallet, fromToken, toToken, swap.gasReserveMode || 'auto', quoteData);
      const unitIn = deps.getTokenUnitPrice(fromToken);
      const outPrice = deps.getTokenUnitPrice(toToken);
      const args = {
        quote: quoteData, toToken, gasReserveInfo: gInfo, amountIn: amt, grossOutNum: outHumanNum,
        usdInRaw, usdOutRaw, fromPrice: unitIn, toPrice: outPrice, preferredRate, feeBpsFallback, fromSymbol: fromToken!.symbol
      };
      const viewDeps = { fromBaseUnits: deps.fromBaseUnits, formatBal: deps.formatBal, formatUsd: deps.formatUsd };
      let view = planDomain && typeof planDomain.buildSwapQuoteView === 'function'
        ? planDomain.buildSwapQuoteView(args, viewDeps)
        : null;
      if (!view) {
        warnFallback('buildSwapQuoteView');
        view = buildSwapQuoteView(args, viewDeps) as SwapQuoteView;
      }
      swap._usdInVal = view.usdIn;
      swap._usdOutVal = view.usdOut;
      swap.amountOut = view.amountOutText;
      swap._quoteRateOutPerIn = view.rateOutPerIn;
      if (typeof deps.onRenderQuoteView === 'function') {
        deps.onRenderQuoteView({ view, quoteSource, quoteData, wallet, fromToken, toToken });
      }
      return view;
    };

    const cached = quoteCache.get(cacheKey);
    const cacheUse = planSwapQuoteCacheUse({ cached, nowMs: nowFn() }) as SwapQuoteCacheUse;
    if (cacheUse.use) {
      swap._quoting = false;
      swap._lastError = '';
      if (typeof deps.onSetError === 'function') deps.onSetError('');
      swap.quoteData = cacheUse.quoteData;
      swap.quoteSource = cached!.quoteSource;
      const view = renderQuoteView(cached!.quoteData, cached!.quoteSource, cached!.grossOutNum as number, cached!.usdInRaw as number, cached!.usdOutRaw as number, cached!.rateOutPerIn as number, cached!.feeBps as number);
      if (view.usdOut === null && cached!.usdOut && cached!.usdOut !== '--' && typeof deps.onFallbackUsdOut === 'function') {
        deps.onFallbackUsdOut(cached!.usdOut);
      }
      triggerPostQuoteGasSync(cached!.quoteData);
      return { ok: true, cached: true, quoteData: cached!.quoteData };
    }

    if (swap._quoteAbortCtrl) {
      try { swap._quoteAbortCtrl.abort(); } catch (_) {}
    }
    const AbortCtor = typeof deps.AbortController === 'function'
      ? deps.AbortController
      : (typeof AbortController !== 'undefined' ? AbortController : null);
    const abortCtrl = AbortCtor ? new AbortCtor() : null;
    swap._quoteAbortCtrl = abortCtrl;
    const reqSignal = abortCtrl ? abortCtrl.signal : null;
    const isCancelledOrStale = () => Boolean((reqSignal && reqSignal.aborted) || isStaleReq());

    const applyAndCacheQuote = (quoteData: SwapQuoteData, quoteSource: string | undefined, outHumanNum: number | null, usdInRaw: number | null, usdOutRaw: number | null): void => {
      swap._quoting = false;
      swap._lastError = '';
      if (typeof deps.onSetError === 'function') deps.onSetError('');
      const ts = nowFn();
      swap.quoteData = quoteData ? { ...quoteData, quotedAt: ts } : quoteData;
      swap.quoteSource = quoteSource;
      const view = renderQuoteView(quoteData, quoteSource, outHumanNum, usdInRaw, usdOutRaw);
      triggerPostQuoteGasSync(quoteData);
      if (quoteCache.size > 40) quoteCache.clear();
      quoteCache.set(cacheKey, {
        ts, quoteData, quoteSource, feeBps: view.feeBps, grossOutNum: outHumanNum,
        rateOutPerIn: view.rateOutPerIn, amountOut: view.amountOutText, rateText: view.rateText,
        usdInRaw: usdInRaw || null, usdOutRaw, usdOut: view.usdOutText
      });
    };

    swap._quoting = true;
    swap._lastError = '';
    if (typeof deps.onQuotingStart === 'function') deps.onQuotingStart();

    try {
      if (routeKind === 'sol_dex') {
        const jQuote = await deps.quoteSolanaJupiterSwap({
          inputMint: fromToken!.contractAddress,
          outputMint: toToken!.contractAddress,
          amountRaw,
          slippageBps: swap.slippageBps,
          platformFeeBps: 0,
          signal: reqSignal
        });
        if (isCancelledOrStale()) return { ok: false, stale: true };
        const outHuman = deps.fromBaseUnits(jQuote.outAmount, toToken!.decimals);
        const routeText = jQuote.routeLabel || jQuote.bestSource || 'Solana Jupiter V1';
        applyAndCacheQuote({ serviceFeeBps: 0, ...jQuote }, routeText, Number(outHuman), null, null);
        return { ok: true, quoteData: swap.quoteData };
      }

      if (routeKind === 'evm_dex') {
        const evmQuote = await deps.quoteEvmDexSwap({
          chainKey: fromToken!.blockchain,
          srcToken: fromToken!.contractAddress,
          destToken: toToken!.contractAddress,
          amountRaw,
          srcDecimals: fromToken!.decimals,
          destDecimals: toToken!.decimals,
          slippageBps: swap.slippageBps,
          feeBps: 0,
          fromAddress: deps.resolveWalletEvmAddress(wallet),
          signal: reqSignal
        });
        if (isCancelledOrStale()) return { ok: false, stale: true };
        if (!evmQuote.ok) {
          swap._quoting = false;
          if (typeof deps.onResetDisplay === 'function') deps.onResetDisplay();
          const errFn: (error: unknown, zh: string, en: string) => string = typeof deps.toUserFriendlyError === 'function' ? deps.toUserFriendlyError : (m) => m as unknown as string;
          if (typeof deps.onSetError === 'function') deps.onSetError(errFn(evmQuote.error, '暂无可用报价，请稍后重试', 'No quote available. Please try again.'));
          return { ok: false, error: evmQuote.error };
        }
        const routeText = evmQuote.routeLabel || evmQuote.label;
        applyAndCacheQuote({ serviceFeeBps: 0, ...evmQuote }, routeText, Number(evmQuote.amountOutFormatted), evmQuote.amountInUsd as number, evmQuote.amountOutUsd as number);
        return { ok: true, quoteData: swap.quoteData };
      }

      const nearId = wallet.nearNamedAccount || wallet.nearAddress;
      const isThirdParty = deps.isCustomThirdPartySwapRecipient(wallet, toToken);
      const defaultSelf = deps.getDefaultRecipient(wallet, toToken!.blockchain);
      const selfRequired = deps.doesSwapRouteRequireSelfRecipient(fromToken, toToken, null);
      const defaultFrom = deps.getDefaultRecipient(wallet, fromToken!.blockchain);
      const custom = swap.recipientAddress || '';
      const { recipient, refundTo } = planDomain && typeof planDomain.resolveCrossChainRecipients === 'function'
        ? planDomain.resolveCrossChainRecipients({ nearId, defaultTo: defaultSelf, defaultFrom, custom, isThirdParty, selfRequired })
        : resolveCrossChainRecipients({ nearId, defaultTo: defaultSelf, defaultFrom, custom, isThirdParty, selfRequired });

      const q = await deps.quoteCrossChainWithDexRelay({
        fromToken, toToken, amountRaw, slippageBps: swap.slippageBps, recipient, refundTo,
        nearAccountId: nearId, nearImplicitAddress: wallet.nearAddress,
        nearPublicKey: wallet.nearPublicKey,
        availNearBalance: Number(wallet.nativeBalances?.near ?? wallet.nearBalance ?? 0),
        solAddress: wallet.solAddress, evmAddress: deps.resolveWalletEvmAddress(wallet),
        requireThirdPartyRecipient: isThirdParty, signal: reqSignal
      });
      if (isCancelledOrStale()) return { ok: false, stale: true };
      if (!q || !q.ok) {
        swap._quoting = false;
        if (typeof deps.onResetDisplay === 'function') deps.onResetDisplay();
        const errFn: (error: unknown, zh: string, en: string) => string = typeof deps.toUserFriendlyError === 'function' ? deps.toUserFriendlyError : (m) => m as unknown as string;
        if (typeof deps.onSetError === 'function') deps.onSetError(errFn(q && q.error, '暂无可用报价，请稍后重试', 'No quote available. Please try again.'));
        return { ok: false, error: q && q.error };
      }
      const outHuman = q.amountOutFormatted || deps.fromBaseUnits(q.amountOut || '0', toToken!.decimals);
      const routeText = planDomain && typeof planDomain.resolveCompositeRouteLabel === 'function'
        ? planDomain.resolveCompositeRouteLabel(q, tr)
        : resolveCompositeRouteLabel(q, tr);
      applyAndCacheQuote(q, routeText, Number(outHuman), q.amountInUsd as number, q.amountOutUsd as number);
      return { ok: true, quoteData: swap.quoteData };
    } catch (e) {
      if (isCancelledOrStale()) return { ok: false, stale: true };
      swap._quoting = false;
      if (typeof deps.onResetDisplay === 'function') deps.onResetDisplay();
      if (typeof deps.onSetError === 'function') {
        deps.onSetError(describeSwapQuoteFailure(e, { t: tr, toUserFriendlyError: deps.toUserFriendlyError }));
      }
      return { ok: false, error: e };
    } finally {
      if (swap._quoteAbortCtrl === abortCtrl) swap._quoteAbortCtrl = null;
    }
  }

  return {
    cancelPendingQuote,
    clearAmountAndQuote,
    flipTokens,
    scheduleQuote,
    fetchLiveQuote,
    clearCache: () => quoteCache.clear()
  };
}
