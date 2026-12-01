/**
 * 永续单笔仓位流（Domain 层）：平仓 / 反手 / 撤单 / 现货划转。
 *
 * 每个流程都是「构造预览 → 预览弹窗 + 生物识别 → 一次链上调用 → 步骤条收尾 → 刷新」，
 * 依赖全部由调用方注入（ctx）：预览弹窗、安全验证、步骤条、链上客户端、缓存刷新、toast、格式化。
 * 本模块不发网络请求、不读写 DOM、不做国际化（`tr(zh, en)` 由外层注入），也不持有全局单例。
 *
 * 与 `trade-exec.mjs`（下单 / 持仓 TP-SL / 批量操作）共同组成原 `trade-flow.mjs`；
 * 公共小工具（pick / 步骤条收尾 / state 切片）放在本文件，由 `trade-exec.mjs` 复用。
 */

import { findPerpPosition, planPerpPositionExit } from './positions.mjs';
import {
  buildPerpCancelPreviewRequest,
  buildPerpClosePreviewRequest,
  buildPerpReversePreviewRequest,
  buildPerpTransferPreviewRequest
} from './trade-previews.mjs';

export const NO_CONTEXT = Object.freeze({ ok: false, reason: 'no-context' });

/**
 * Domain 纯函数取用：优先用调用方注入的桥接端口（旧层经 Domain 出口拿到的同一函数，
 * 便于接线测试监视调用），缺省回落本层直接 import 的同一实现。
 */
export function pick(ctx, name, fallback) {
  return ctx && typeof ctx[name] === 'function' ? ctx[name] : fallback;
}

export function finishStepper(stepper, ok, message, txHash = '') {
  if (!stepper) return;
  stepper.setStep(0, ok ? 'done' : 'error', ok ? { txHash, chain: 'hype' } : { error: message });
  stepper.finish(ok, message);
}

/** 供旧层复用的步骤条收尾（成功带 txHash/chain，失败带 error）。 */
export const finishPerpStepper = finishStepper;

export function perpSlice(state) {
  return (state && state.perp) || {};
}

/**
 * 预览公共字段：`baseSymbol` 端口既可能是「币种 → 基础币」函数，也可能是现成字符串，
 * 这里统一解析成字符串再交给预览构造器（避免把函数塞进弹窗明细）。
 */
export function baseCtxFields(ctx, coin) {
  const resolve = typeof ctx.baseSymbol === 'function' ? ctx.baseSymbol(coin) : ctx.baseSymbol;
  return {
    tr: ctx.tr,
    formatPair: ctx.formatPair,
    formatPx: ctx.formatPx,
    baseSymbol: resolve || ''
  };
}

export async function safeRefresh(ctx) {
  if (typeof ctx.refresh !== 'function') return;
  await ctx.refresh();
}

/** 市价平仓：整仓卖出/买回，数量由 Domain 平仓计划给出（szi 取绝对值）。 */
export async function runPerpClosePositionFlow(ctx = {}, coin = '') {
  const { state, hl, wallet } = ctx;
  const st = perpSlice(state);
  if (!hl || !wallet || !coin) return NO_CONTEXT;
  const position = findPerpPosition(st.account && st.account.positions, coin);
  if (!position) return { ok: false, reason: 'no-position' };
  const plan = pick(ctx, 'planExit', planPerpPositionExit)({ position });
  const request = buildPerpClosePreviewRequest({ coin, position, plan, ...baseCtxFields(ctx, coin) });
  let stepper = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
    const market = await ctx.ensureMarket(coin);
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
export async function runPerpReversePositionFlow(ctx = {}, coin = '') {
  const { state, hl, wallet } = ctx;
  const st = perpSlice(state);
  if (!hl || !wallet || !coin) return NO_CONTEXT;
  const position = findPerpPosition(st.account && st.account.positions, coin);
  if (!position) return { ok: false, reason: 'no-position' };
  const plan = pick(ctx, 'planExit', planPerpPositionExit)({ position, reverse: true });
  const request = buildPerpReversePreviewRequest({ coin, position, plan, ...baseCtxFields(ctx, coin) });
  let stepper = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
    const market = await ctx.ensureMarket(coin);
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
export async function runPerpCancelOrderFlow(ctx = {}, coin = '', oid = '') {
  const { hl, wallet } = ctx;
  if (!hl || !wallet || !coin || !oid) return NO_CONTEXT;
  const request = buildPerpCancelPreviewRequest({ coin, oid, ...baseCtxFields(ctx, coin) });
  let stepper = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
    const market = await ctx.ensureMarket(coin);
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
export async function runPerpSpotToPerpTransferFlow(ctx = {}, { amount = 0 } = {}) {
  const { hl, wallet } = ctx;
  if (!hl || !wallet) return NO_CONTEXT;
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) return { ok: false, reason: 'empty' };
  const request = buildPerpTransferPreviewRequest({ amount: amt, tr: ctx.tr, formatBal: ctx.formatBal });
  let stepper = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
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
