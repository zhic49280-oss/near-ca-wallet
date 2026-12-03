/**
 * 永续单笔仓位流（Domain 层）：平仓 / 反手 / 撤单 / 现货划转。
 *
 * 每个流程都是「构造预览 → 预览弹窗 + 生物识别 → 一次链上调用 → 步骤条收尾 → 刷新」，
 * 依赖全部由调用方注入（ctx）：预览弹窗、安全验证、步骤条、链上客户端、缓存刷新、toast、格式化。
 * 本模块不发网络请求、不读写 DOM、不做国际化（`tr(zh, en)` 由外层注入），也不持有全局单例。
 *
 * 与 `trade-exec.ts`（下单 / 持仓 TP-SL / 批量操作）共同组成原 `trade-flow.mjs`；
 * 公共小工具（pick / 步骤条收尾 / state 切片）放在本文件，由 `trade-exec.ts` 复用。
 */

import { findPerpPosition, planPerpPositionExit } from './positions.ts';
import type { PerpPositionExitPlan, PerpRawPosition } from './positions.ts';
import {
  buildPerpCancelPreviewRequest,
  buildPerpClosePreviewRequest,
  buildPerpReversePreviewRequest,
  buildPerpTransferPreviewRequest
} from './trade-previews.ts';
import type { PerpPreviewStep, PerpPreviewTranslate, PerpPreview } from './trade-previews.ts';

/** 步骤条端口（域内最小面）。 */
export interface PerpFlowStepper {
  setStep: (index: number, state: string, extra?: Record<string, unknown>) => void;
  finish: (ok: boolean, message: string) => void;
}

/** 市场行（只读字段）。 */
export interface PerpFlowMarket {
  name?: string;
  markPx?: unknown;
  index?: unknown;
  [field: string]: unknown;
}

/** 账户切片（持仓/挂单/可用保证金）。 */
export interface PerpFlowAccount {
  positions?: PerpRawPosition[];
  openOrders?: unknown[];
  availableMargin?: unknown;
  spotUsdc?: unknown;
  [field: string]: unknown;
}

/** 交易页 perp 状态切片。 */
export interface PerpFlowStateSlice {
  account?: PerpFlowAccount | null;
  markets?: PerpFlowMarket[];
  side?: unknown;
  orderType?: unknown;
  limitPriceInput?: unknown;
  tpInput?: unknown;
  slInput?: unknown;
  reduceOnly?: unknown;
  leverage?: unknown;
  marginMode?: unknown;
  tif?: unknown;
  tpDraft?: unknown;
  slDraft?: unknown;
  editingTpslCoin?: string;
  bottomTab?: string;
  errorMsg?: unknown;
  [field: string]: unknown;
}

/** Hyperliquid 客户端端口（方法签名由适配器提供）。 */
export interface PerpFlowHlClient {
  closeHlPositionMarket: (payload: {
    wallet: unknown;
    market: PerpFlowMarket;
    position: PerpRawPosition;
  }) => Promise<{ txHash?: unknown } | null | undefined>;
  reverseHlPositionMarket: (payload: {
    wallet: unknown;
    market: PerpFlowMarket;
    position: PerpRawPosition;
    availableMargin: number | null;
  }) => Promise<{ txHash?: unknown } | null | undefined>;
  cancelHlOrder: (payload: { wallet: unknown; assetIndex: unknown; oid: number }) => Promise<{ txHash?: unknown } | null | undefined>;
  transferHlUsdClass: (payload: { wallet: unknown; amount: number; toPerp: boolean }) => Promise<{ txHash?: unknown } | null | undefined>;
  placeHlPerpOrder: (payload: Record<string, unknown>) => Promise<{ txHash?: unknown; partialTpslError?: unknown } | null | undefined>;
  updateHlPositionTpSl: (payload: Record<string, unknown>) => Promise<unknown>;
  cancelAllHlOrders: (payload: Record<string, unknown>) => Promise<unknown>;
  fetchHlMarkets: () => Promise<PerpFlowMarket[]>;
  [field: string]: unknown;
}

/** 流程 context（由 trade-actions 装配，测试可直接构造）。 */
export interface PerpFlowCtx {
  state?: unknown;
  hl?: PerpFlowHlClient | null;
  wallet?: unknown;
  market?: PerpFlowMarket | null;
  coin?: unknown;
  evalRes?: { disabled?: unknown; sizeNum?: unknown; marginNeeded?: unknown; error?: unknown } | null;
  tr: PerpPreviewTranslate;
  formatPair: (value: unknown) => string;
  formatPx: (value: number) => string;
  formatBal: (value: number, dp?: number) => string;
  baseSymbol?: unknown;
  formatError: (err: unknown, zh: string, en: string) => string;
  toast: (message: string) => void;
  refresh?: () => Promise<unknown>;
  resetForm?: () => void;
  beginFlow: (preview: PerpPreview, authLabel: string, stepperTitle: string, steps: PerpPreviewStep[]) => Promise<{ ok: boolean; stepper?: PerpFlowStepper | null } | null>;
  auth: (wallet: unknown, label: string) => Promise<boolean>;
  confirm?: (message: string, options?: Record<string, unknown>) => Promise<boolean>;
  ensureEthersLoaded?: () => Promise<unknown>;
  ensureMarket: (coin: string) => Promise<PerpFlowMarket | null | undefined>;
  ensureMarkets?: () => Promise<PerpFlowMarket[] | null | undefined>;
  planExit?: (payload: { position: PerpRawPosition; reverse?: boolean }) => PerpPositionExitPlan | null;
  summarizeBatch?: (payload: { tab: string; positions: unknown; openOrders: unknown }) => { kind: string; count: number; empty: boolean };
  validatePositionTpSl?: (payload: Record<string, unknown>) => { ok: boolean; code: string; tpPrice: number | null; slPrice: number | null };
  validateTpSlPrices?: (payload: Record<string, unknown>) => { ok: boolean; code: string; tpPrice: number | null; slPrice: number | null };
  resolveTpSlRefPx?: (payload: Record<string, unknown>) => number;
  resolveLeverageUpdate?: (payload: {
    positions: unknown;
    coin: string;
    leverage: unknown;
    marginMode: unknown;
  }) => { openPosition: PerpRawPosition | null; currentLeverage: number | null; leverage: number | null; isCross: boolean };
  setSubmitting?: (busy: boolean) => void;
  [field: string]: unknown;
}

export const NO_CONTEXT = Object.freeze({ ok: false, reason: 'no-context' });

/**
 * Domain 纯函数取用：优先用调用方注入的桥接端口（旧层经 Domain 出口拿到的同一函数，
 * 便于接线测试监视调用），缺省回落本层直接 import 的同一实现。
 */
export function pick<T>(ctx: PerpFlowCtx, name: string, fallback: T): T {
  const fn = ctx && ctx[name];
  return typeof fn === 'function' ? fn as T : fallback;
}

export function finishStepper(stepper: PerpFlowStepper | null | undefined, ok: boolean, message: string, txHash: unknown = ''): void {
  if (!stepper) return;
  stepper.setStep(0, ok ? 'done' : 'error', ok ? { txHash, chain: 'hype' } : { error: message });
  stepper.finish(ok, message);
}

/** 供旧层复用的步骤条收尾（成功带 txHash/chain，失败带 error）。 */
export const finishPerpStepper = finishStepper;

export function perpSlice(state: unknown): PerpFlowStateSlice {
  const st = state as { perp?: PerpFlowStateSlice } | null | undefined;
  return ((state && st && st.perp) || {}) as PerpFlowStateSlice;
}

/**
 * 预览公共字段：`baseSymbol` 端口既可能是「币种 → 基础币」函数，也可能是现成字符串，
 * 这里统一解析成字符串再交给预览构造器（避免把函数塞进弹窗明细）。
 */
export function baseCtxFields(ctx: PerpFlowCtx, coin: unknown): {
  tr: PerpPreviewTranslate;
  formatPair: (value: unknown) => string;
  formatPx: (value: number) => string;
  baseSymbol: string;
} {
  const resolve = typeof ctx.baseSymbol === 'function' ? (ctx.baseSymbol as (coin: unknown) => unknown)(coin) : ctx.baseSymbol;
  return {
    tr: ctx.tr,
    formatPair: ctx.formatPair,
    formatPx: ctx.formatPx,
    baseSymbol: (resolve || '') as string
  };
}

export async function safeRefresh(ctx: PerpFlowCtx): Promise<void> {
  if (typeof ctx.refresh !== 'function') return;
  await ctx.refresh();
}

/** 流程返回（成功/取消/错误三态）。 */
export interface PerpFlowResult {
  ok: boolean;
  reason?: string;
  code?: string;
  error?: string;
  txHash?: unknown;
  warning?: string;
  count?: number;
  closedCount?: number;
  total?: number;
  cleared?: boolean;
}

/** 市价平仓：整仓卖出/买回，数量由 Domain 平仓计划给出（szi 取绝对值）。 */
export async function runPerpClosePositionFlow(ctx: PerpFlowCtx = {} as PerpFlowCtx, coin = ''): Promise<PerpFlowResult> {
  const { state, hl, wallet } = ctx;
  const st = perpSlice(state);
  if (!hl || !wallet || !coin) return NO_CONTEXT;
  const position = findPerpPosition(st.account && st.account.positions, coin);
  if (!position) return { ok: false, reason: 'no-position' };
  const plan = pick(ctx, 'planExit', planPerpPositionExit)({ position });
  const request = buildPerpClosePreviewRequest({ coin, position, plan, ...baseCtxFields(ctx, coin) });
  let stepper: PerpFlowStepper | null = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper || null;
    const market = await ctx.ensureMarket(coin as string);
    if (!market) throw new Error(ctx.tr('未找到对应合约市场', 'Market metadata unavailable'));
    const closeRes = await hl.closeHlPositionMarket({ wallet, market, position });
    finishStepper(stepper, true, request.successText, (closeRes && closeRes.txHash) || '');
    ctx.toast(`✅ ${request.successText}`);
    await safeRefresh(ctx);
    return { ok: true, txHash: (closeRes && closeRes.txHash) || '' };
  } catch (err) {
    const message = ctx.formatError(err, '平仓失败，请稍后重试', 'Close failed. Please try again.');
    finishStepper(stepper, false, message);
    ctx.toast(message);
    return { ok: false, reason: 'error', error: message };
  }
}

/** 反手开仓：市价平掉当前仓位并反向开同样大小；保证金由账户可用余额判定。 */
export async function runPerpReversePositionFlow(ctx: PerpFlowCtx = {} as PerpFlowCtx, coin = ''): Promise<PerpFlowResult> {
  const { state, hl, wallet } = ctx;
  const st = perpSlice(state);
  if (!hl || !wallet || !coin) return NO_CONTEXT;
  const position = findPerpPosition(st.account && st.account.positions, coin);
  if (!position) return { ok: false, reason: 'no-position' };
  const plan = pick(ctx, 'planExit', planPerpPositionExit)({ position, reverse: true });
  const request = buildPerpReversePreviewRequest({ coin, position, plan, ...baseCtxFields(ctx, coin) });
  let stepper: PerpFlowStepper | null = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper || null;
    const market = await ctx.ensureMarket(coin as string);
    if (!market) throw new Error(ctx.tr('未找到对应合约市场', 'Market metadata unavailable'));
    const availableMargin = st.account ? Number(st.account.availableMargin || 0) : null;
    const reverseRes = await hl.reverseHlPositionMarket({ wallet, market, position, availableMargin });
    finishStepper(stepper, true, request.successText, (reverseRes && reverseRes.txHash) || '');
    ctx.toast(`✅ ${request.successText}`);
    await safeRefresh(ctx);
    return { ok: true, txHash: (reverseRes && reverseRes.txHash) || '' };
  } catch (err) {
    const message = ctx.formatError(err, '反手开仓失败，请稍后重试', 'Reverse failed. Please try again.');
    finishStepper(stepper, false, message);
    ctx.toast(message);
    return { ok: false, reason: 'error', error: message };
  }
}

/** 撤销单笔合约挂单：按市场 assetIndex + oid 下发。 */
export async function runPerpCancelOrderFlow(ctx: PerpFlowCtx = {} as PerpFlowCtx, coin = '', oid: unknown = ''): Promise<PerpFlowResult> {
  const { hl, wallet } = ctx;
  if (!hl || !wallet || !coin || !oid) return NO_CONTEXT;
  const request = buildPerpCancelPreviewRequest({ coin, oid, ...baseCtxFields(ctx, coin) });
  let stepper: PerpFlowStepper | null = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper || null;
    const market = await ctx.ensureMarket(coin as string);
    if (!market) throw new Error(ctx.tr('未找到对应合约市场', 'Market metadata unavailable'));
    const cancelRes = await hl.cancelHlOrder({ wallet, assetIndex: market.index, oid: Number(oid) });
    finishStepper(stepper, true, request.successText, (cancelRes && cancelRes.txHash) || '');
    ctx.toast(request.successText);
    await safeRefresh(ctx);
    return { ok: true, txHash: (cancelRes && cancelRes.txHash) || '' };
  } catch (err) {
    const message = ctx.formatError(err, '撤单失败，请稍后重试', 'Cancel failed. Please try again.');
    finishStepper(stepper, false, message);
    ctx.toast(message);
    return { ok: false, reason: 'error', error: message };
  }
}

/** 现货 USDC → 合约账户划转（Hyperliquid usdClassTransfer）。 */
export async function runPerpSpotToPerpTransferFlow(ctx: PerpFlowCtx = {} as PerpFlowCtx, { amount = 0 }: { amount?: unknown } = {}): Promise<PerpFlowResult> {
  const { hl, wallet } = ctx;
  if (!hl || !wallet) return NO_CONTEXT;
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) return { ok: false, reason: 'empty' };
  const request = buildPerpTransferPreviewRequest({ amount: amt, tr: ctx.tr, formatBal: ctx.formatBal });
  let stepper: PerpFlowStepper | null = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper || null;
    const txRes = await hl.transferHlUsdClass({ wallet, amount: amt, toPerp: true });
    finishStepper(stepper, true, request.successText, (txRes && txRes.txHash) || '');
    ctx.toast(`✅ ${request.successText}`);
    await safeRefresh(ctx);
    return { ok: true, txHash: (txRes && txRes.txHash) || '' };
  } catch (err) {
    const message = ctx.formatError(err, '划转失败，请稍后重试', 'Transfer failed. Please try again.');
    finishStepper(stepper, false, message);
    ctx.toast(message);
    return { ok: false, reason: 'error', error: message };
  }
}
