/**
 * 永续交易动作编排（Domain 层）。
 *
 * 把「下单 / 平仓 / 反手 / 撤单 / 持仓 TP-SL / 批量操作 / 现货划转」的交易生命周期收在一处：
 * 待签名 → 预览+生物识别 → 签名广播（注入的 hl 端口）→ 成功/失败文案 → 数据刷新。
 *
 * 依赖全部由调用方注入（ctx）：预览弹窗、安全验证、步骤条、链上客户端、缓存刷新、toast、格式化。
 * 本模块不发网络请求、不读写 DOM、不做国际化（`tr(zh, en)` 由外层注入），也不持有全局单例。
 */

import { findPerpPosition, planPerpPositionExit, resolvePerpLeverageUpdate, summarizePerpBatchAction } from './positions.mjs';
import { resolvePerpTpSlRefPx, validatePerpPositionTpSl, validatePerpTpSlPrices } from './tpsl.mjs';
import {
  buildPerpCancelPreviewRequest,
  buildPerpClosePreviewRequest,
  buildPerpOrderPreviewRequest,
  buildPerpReversePreviewRequest,
  buildPerpTransferPreviewRequest,
  resolvePerpTpSlErrorText
} from './trade-previews.mjs';

const NO_CONTEXT = Object.freeze({ ok: false, reason: 'no-context' });

/**
 * Domain 纯函数取用：优先用调用方注入的桥接端口（旧层经 Domain 出口拿到的同一函数，
 * 便于接线测试监视调用），缺省回落本层直接 import 的同一实现。
 */
function pick(ctx, name, fallback) {
  return ctx && typeof ctx[name] === 'function' ? ctx[name] : fallback;
}

function finishStepper(stepper, ok, message, txHash = '') {
  if (!stepper) return;
  stepper.setStep(0, ok ? 'done' : 'error', ok ? { txHash, chain: 'hype' } : { error: message });
  stepper.finish(ok, message);
}

/** 供旧层复用的步骤条收尾（成功带 txHash/chain，失败带 error）。 */
export const finishPerpStepper = finishStepper;

function perpSlice(state) {
  return (state && state.perp) || {};
}

/**
 * 预览公共字段：`baseSymbol` 端口既可能是「币种 → 基础币」函数，也可能是现成字符串，
 * 这里统一解析成字符串再交给预览构造器（避免把函数塞进弹窗明细）。
 */
function baseCtxFields(ctx, coin) {
  const resolve = typeof ctx.baseSymbol === 'function' ? ctx.baseSymbol(coin) : ctx.baseSymbol;
  return {
    tr: ctx.tr,
    formatPair: ctx.formatPair,
    formatPx: ctx.formatPx,
    baseSymbol: resolve || ''
  };
}

async function safeRefresh(ctx) {
  if (typeof ctx.refresh !== 'function') return;
  await ctx.refresh();
}

/**
 * 市价/限价下单。调用方先做 `evaluatePerpOrderUI()` 并把结果放 `ctx.evalRes`；
 * 被本地校验拦截时不发任何请求（AGENTS §2）。
 */
export async function runPerpOrderFlow(ctx = {}) {
  const { state, hl, wallet } = ctx;
  const st = perpSlice(state);
  const market = ctx.market;
  const evalRes = ctx.evalRes || {};
  if (!hl || !wallet || !market) return NO_CONTEXT;
  if (evalRes.disabled || !evalRes.sizeNum) return { ok: false, reason: 'blocked' };

  const isBuy = st.side === 'long';
  const orderType = st.orderType || 'market';
  const isLimitOrder = orderType === 'limit' || orderType === 'post_only';
  const resolveRefPx = pick(ctx, 'resolveTpSlRefPx', resolvePerpTpSlRefPx);
  const validatePrices = pick(ctx, 'validateTpSlPrices', validatePerpTpSlPrices);
  const refPx = resolveRefPx({ isLimitLike: isLimitOrder, limitPrice: st.limitPriceInput, markPx: market.markPx });
  const tpsl = validatePrices({ tp: st.tpInput, sl: st.slInput, refPx: st.reduceOnly ? 0 : refPx, isLong: isBuy });
  if (!tpsl.ok) {
    ctx.toast(resolvePerpTpSlErrorText(tpsl.code, ctx.tr));
    return { ok: false, reason: 'tpsl-invalid', code: tpsl.code };
  }

  const request = buildPerpOrderPreviewRequest({
    market,
    isBuy,
    leverage: st.leverage,
    marginMode: st.marginMode,
    orderType,
    sizeNum: evalRes.sizeNum,
    marginNeeded: evalRes.marginNeeded,
    refPx,
    tpPrice: tpsl.tpPrice,
    slPrice: tpsl.slPrice,
    reduceOnly: Boolean(st.reduceOnly),
    ...baseCtxFields(ctx, market && market.name)
  });

  if (typeof ctx.setSubmitting === 'function') ctx.setSubmitting(true);
  let stepper = null;
  try {
    const flow = await ctx.beginFlow(request.preview, request.authLabel, request.stepperTitle, request.steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
    const tif = st.tif || (orderType === 'post_only' ? 'Alo' : (orderType === 'limit' ? 'Gtc' : 'Ioc'));
    const availableMargin = st.account ? Number(st.account.availableMargin || 0) : null;
    const resolveLeverage = pick(ctx, 'resolveLeverageUpdate', resolvePerpLeverageUpdate);
    const levPlan = resolveLeverage({
      positions: (st.account && st.account.positions) || [],
      coin: market.name,
      leverage: st.leverage,
      marginMode: st.marginMode
    });
    const orderRes = await hl.placeHlPerpOrder({
      wallet,
      market,
      isBuy,
      size: evalRes.sizeNum,
      orderType,
      tif,
      limitPrice: isLimitOrder ? Number(st.limitPriceInput) : null,
      reduceOnly: Boolean(st.reduceOnly),
      leverage: levPlan.leverage,
      currentLeverage: levPlan.currentLeverage,
      isCross: levPlan.isCross,
      tpPrice: tpsl.tpPrice,
      slPrice: tpsl.slPrice,
      availableMargin
    });

    if (orderRes && orderRes.partialTpslError) {
      const safeTpslErr = ctx.formatError(orderRes.partialTpslError, '止盈止损设置失败', 'TP/SL setup failed');
      const warnMsg = ctx.tr(
        `主单已成交/挂单，但止盈止损设置失败 (${safeTpslErr})，请在下方持仓卡片重设 TP/SL`,
        `Main order submitted, but TP/SL failed (${safeTpslErr}). Please reset TP/SL on the position card below.`
      );
      finishStepper(stepper, true, warnMsg, (orderRes && orderRes.txHash) || '');
      if (typeof ctx.resetForm === 'function') ctx.resetForm();
      ctx.toast(`⚠️ ${warnMsg}`);
      await safeRefresh(ctx);
      return { ok: true, warning: warnMsg };
    }

    const okMsg = ctx.tr('合约委托已提交', 'Perp order submitted');
    finishStepper(stepper, true, okMsg, (orderRes && orderRes.txHash) || '');
    if (typeof ctx.resetForm === 'function') ctx.resetForm();
    ctx.toast(`✅ ${okMsg}`);
    await safeRefresh(ctx);
    return { ok: true, txHash: (orderRes && orderRes.txHash) || '' };
  } catch (err) {
    const rawMsg = (err && err.message) || '';
    const errorMsg = /does not exist/i.test(rawMsg)
      ? ctx.tr('合约账户尚未激活，请先充值 USDC', 'Perp account not activated; please deposit USDC first')
      : ctx.formatError(err, '下单失败，请稍后重试', 'Order failed. Please try again.');
    if (state && state.perp) state.perp.errorMsg = errorMsg;
    finishStepper(stepper, false, errorMsg);
    ctx.toast(errorMsg);
    return { ok: false, reason: 'error', error: errorMsg };
  } finally {
    if (typeof ctx.setSubmitting === 'function') ctx.setSubmitting(false);
  }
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

/**
 * 持仓卡片 TP/SL 的更新/清除。
 * 草稿值从 state（`tpDraft`/`slDraft`）读，不再从 DOM 反读；`clearOnly` 直接下发 null 价格。
 */
export async function runPerpPositionTpSlFlow(ctx = {}, { clearOnly = false } = {}) {
  const { state, hl, wallet } = ctx;
  const st = perpSlice(state);
  const coin = st.editingTpslCoin || (ctx.coin || '');
  if (!hl || !wallet || !coin) return NO_CONTEXT;
  const account = st.account;
  const position = findPerpPosition(account && account.positions, coin);
  if (!position) return { ok: false, reason: 'no-position' };
  const market = (st.markets || []).find((m) => m.name === coin) || null;
  const validatePositionTpSl = pick(ctx, 'validatePositionTpSl', validatePerpPositionTpSl);
  const tpsl = validatePositionTpSl({
    clearOnly,
    tp: st.tpDraft,
    sl: st.slDraft,
    markPx: market && market.markPx,
    entryPx: position.entryPx,
    isLong: Boolean(position.isLong)
  });
  if (!clearOnly && !tpsl.ok) {
    ctx.toast(resolvePerpTpSlErrorText(tpsl.code, ctx.tr));
    return { ok: false, reason: 'tpsl-invalid', code: tpsl.code };
  }
  try {
    const authLabel = `${clearOnly ? ctx.tr('清除止盈止损', 'Clear TP/SL') : ctx.tr('更新止盈止损', 'Update TP/SL')}: ${ctx.formatPair(coin)}`;
    if (!(await ctx.auth(wallet, authLabel))) return { ok: false, reason: 'cancelled' };
    if (typeof ctx.ensureEthersLoaded === 'function') await ctx.ensureEthersLoaded();
    let targetMarket = market;
    if (!targetMarket) {
      const markets = typeof ctx.ensureMarkets === 'function' ? await ctx.ensureMarkets() : null;
      targetMarket = (markets || []).find((m) => m.name === coin) || null;
    }
    if (!targetMarket) throw new Error(ctx.tr('未找到对应合约市场', 'Market metadata unavailable'));
    await hl.updateHlPositionTpSl({
      wallet,
      market: targetMarket,
      position,
      tpPrice: tpsl.tpPrice,
      slPrice: tpsl.slPrice,
      openOrders: (account && account.openOrders) || []
    });
    const okMsg = clearOnly ? ctx.tr('已清除止盈止损', 'TP/SL cleared') : ctx.tr('止盈止损已更新', 'TP/SL updated');
    ctx.toast(`✅ ${okMsg}`);
    await safeRefresh(ctx);
    return { ok: true, cleared: clearOnly };
  } catch (err) {
    const message = ctx.formatError(err, '更新止盈止损失败，请稍后重试', 'TP/SL update failed. Please try again.');
    ctx.toast(message);
    return { ok: false, reason: 'error', error: message };
  }
}

/** 批量操作：挂单页撤销全部委托；持仓页按市价全平（逐仓逐个下发，失败逐个计数）。 */
export async function runPerpBatchActionFlow(ctx = {}) {
  const { state, hl, wallet } = ctx;
  const st = perpSlice(state);
  const account = st.account;
  if (!hl || !wallet || !account) return NO_CONTEXT;
  const tab = st.bottomTab || 'positions';
  const batch = pick(ctx, 'summarizeBatch', summarizePerpBatchAction)({ tab, positions: account.positions, openOrders: account.openOrders });
  if (!batch || batch.empty) return { ok: false, reason: 'empty' };

  const isCancel = tab === 'orders';
  const actionLabel = isCancel ? ctx.tr('确认撤销全部委托', 'Confirm Cancel All Orders') : ctx.tr('确认一键全平所有仓位', 'Confirm Close All Positions');
  const confirmMsg = isCancel
    ? ctx.tr(`确定要撤销当前全部 ${batch.count} 笔挂单委托吗？此操作不可撤销。`, `Cancel all ${batch.count} open orders? This cannot be undone.`)
    : ctx.tr(`确定要按市价立即平掉全部 ${batch.count} 个持仓吗？此操作不可撤销。`, `Market close all ${batch.count} open positions? This cannot be undone.`);

  try {
    if (typeof ctx.confirm === 'function') {
      const confirmed = await ctx.confirm(confirmMsg, {
        title: actionLabel,
        danger: true,
        confirmText: isCancel ? ctx.tr('全部撤单', 'Cancel All') : ctx.tr('一键全平', 'Close All')
      });
      if (!confirmed) return { ok: false, reason: 'cancelled' };
    }
    if (!(await ctx.auth(wallet, actionLabel))) return { ok: false, reason: 'denied' };
    if (typeof ctx.ensureEthersLoaded === 'function') await ctx.ensureEthersLoaded();

    const positions = account.positions || [];
    const markets = st.markets || [];
    const missingCoin = !isCancel && positions.some((pos) => !markets.some((m) => m.name === pos.coin));
    if ((markets.length === 0 || missingCoin) && typeof ctx.ensureMarkets === 'function') {
      await ctx.ensureMarkets();
    }
    const liveMarkets = (perpSlice(state).markets || []);

    if (isCancel) {
      if (!account.openOrders || account.openOrders.length === 0) return { ok: false, reason: 'empty' };
      await hl.cancelAllHlOrders({ wallet, openOrders: account.openOrders, markets: liveMarkets });
      ctx.toast(`✅ ${ctx.tr('已撤销全部委托', 'All orders cancelled')}`);
      await safeRefresh(ctx);
      return { ok: true, count: batch.count };
    }

    if (positions.length === 0) return { ok: false, reason: 'empty' };
    let closedCount = 0;
    let lastErr = null;
    for (const pos of positions) {
      const market = liveMarkets.find((m) => m.name === pos.coin);
      if (!market) {
        lastErr = new Error(ctx.tr(`未找到 ${pos.coin} 合约市场`, `Market metadata unavailable for ${pos.coin}`));
        continue;
      }
      try {
        await hl.closeHlPositionMarket({ wallet, market, position: pos });
        closedCount += 1;
      } catch (e) {
        lastErr = e;
      }
    }
    if (closedCount === positions.length) {
      ctx.toast(`✅ ${ctx.tr('已全部市价平仓', 'All positions closed')}`);
    } else {
      const errHint = lastErr
        ? `: ${ctx.formatError(lastErr, '部分仓位平仓失败', 'Some positions failed to close')}`
        : '';
      ctx.toast(ctx.tr(`已平仓 ${closedCount}/${positions.length} 个仓位`, `Closed ${closedCount}/${positions.length} positions`) + errHint);
    }
    await safeRefresh(ctx);
    return { ok: true, closedCount, total: positions.length };
  } catch (err) {
    const message = ctx.formatError(err, '批量操作失败，请稍后重试', 'Batch action failed. Please try again.');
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
