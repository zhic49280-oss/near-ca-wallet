// Domain 层 · Perps 票面/列表 UI 状态机（纯 reducer）。
//
// 旧分片 162 里的 18 个交互 handler（选边/保证金模式/委托类型/杠杆/百分比/回填价格/
// 搜索/分类/排序/底部标签…）原本各自写 state + 清 DOM + toast + 重绘，约 270 行重复样板。
// 这里把「状态怎么变」集中成纯函数：输入 (perpState, action, ctx) → 声明式结果
//   { patch, fields, clearFields, clearPctDots, toast, focusId, pctDots, error }
// 由 UI 层只负责执行（写 state / 清 DOM / 弹 toast），不在这里碰 DOM、不持 i18n 文案成品。
//
// 不依赖 UI / State / Chains / Infra（AGENTS §10.1）：所有上下文（market / account /
// formatSize 端口）由调用方注入，便于单测用已知答案断言。

import { computePerpPercentMargin, computePerpPercentCoinSize } from './orders.mjs';
import { clampPerpLeverage } from './positions.mjs';
import { selectPerpBboPrice } from './orderbook.mjs';
import { validatePerpTpSlPrices } from './tpsl.mjs';

export const PERP_OVERVIEW_CATEGORIES = Object.freeze(['favorites', 'crypto', 'stocks', 'all']);
export const PERP_OVERVIEW_SORT_KEYS = Object.freeze(['vol', 'px', 'chg']);
export const PERP_BOTTOM_TABS = Object.freeze(['positions', 'orders', 'fills']);
export const PERP_MARKET_FILTERS = Object.freeze(['hot', 'all', 'stocks', 'gainers', 'vol']);

/** 票面输入框 id（DOM 指令由 UI 执行；这里只是稳定的 id 常量，不含选择器逻辑）。 */
export const PERP_FIELD_IDS = Object.freeze({
  margin: 'perp-margin-input',
  limitPrice: 'perp-limit-price-input',
  tp: 'perp-tp-input',
  sl: 'perp-sl-input',
  reduceOnly: 'perp-reduce-only-chk',
  overviewSearch: 'perp-overview-search'
});

/** 市价/限价/只做 Maker 的默认 TIF（与 Hyperliquid 语义一致）。 */
export function resolvePerpTif(orderType) {
  return orderType === 'post_only' ? 'Alo' : (orderType === 'limit' ? 'Gtc' : 'Ioc');
}

/** 委托类型归一：未知值一律市价（票面永远有确定的三态之一）。 */
export function normalizePerpOrderType(orderType) {
  return orderType === 'limit' ? 'limit' : (orderType === 'post_only' ? 'post_only' : 'market');
}

function patchResult(patch = {}, extra = {}) {
  return { patch, fields: [], clearFields: [], clearPctDots: false, toast: null, focusId: null, error: '', ...extra };
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 单次交互的状态迁移。ctx 可选注入：market / account / formatSize(端口, (v,dec)=>string)。
 * 未知 action 返回 error='unknown_action' 且不产生任何 patch（调用方不重绘）。
 */
export function reducePerpUiState(perp = {}, action = {}, ctx = {}) {
  const state = perp && typeof perp === 'object' ? perp : {};
  const market = ctx.market !== undefined ? ctx.market : null;
  const account = ctx.account !== undefined ? ctx.account : state.account;
  const type = String((action && action.type) || '');

  switch (type) {
    case 'select-side':
      return patchResult(
        { side: action.side === 'short' ? 'short' : 'long', errorMsg: '', tpInput: '', slInput: '' },
        { clearFields: [PERP_FIELD_IDS.tp, PERP_FIELD_IDS.sl] }
      );

    case 'set-margin-mode': {
      const mode = action.mode === 'cross' ? 'cross' : 'isolated';
      if (mode === 'cross' && market && market.onlyIsolated) {
        return patchResult({}, { toast: { zh: '该市场仅支持逐仓模式', en: 'This market supports Isolated margin only' } });
      }
      return patchResult({ marginMode: mode });
    }

    case 'set-order-type': {
      const orderType = normalizePerpOrderType(action.orderType);
      const patch = { orderType, tif: resolvePerpTif(orderType) };
      const fields = [];
      if (orderType === 'market') {
        patch.limitPriceInput = '';
        fields.push([PERP_FIELD_IDS.limitPrice, '']);
      } else if (!state.limitPriceInput && market && market.markPx) {
        // 切到限价时用最新价预填，避免「限价 + 空价格」的僵尸票面。
        patch.limitPriceInput = String(market.markPx);
        fields.push([PERP_FIELD_IDS.limitPrice, patch.limitPriceInput]);
      }
      return patchResult(patch, { fields });
    }

    case 'reset-order-form': {
      const clearPrice = action.clearPrice !== false;
      const clearMargin = action.clearMargin !== false;
      const clearTpSl = action.clearTpSl !== false;
      // 双清红线（AGENTS §4）：重置必须回到默认「市价」票面，不能留下限价 + 空价格。
      const patch = { errorMsg: '', orderType: 'market', tif: 'Ioc' };
      const clearFields = [];
      if (clearPrice) { clearFields.push(PERP_FIELD_IDS.limitPrice); patch.limitPriceInput = ''; }
      if (clearMargin) { clearFields.push(PERP_FIELD_IDS.margin); patch.marginInput = ''; }
      if (clearTpSl) {
        clearFields.push(PERP_FIELD_IDS.tp, PERP_FIELD_IDS.sl, PERP_FIELD_IDS.reduceOnly);
        Object.assign(patch, { tpInput: '', slInput: '', reduceOnly: false });
      }
      return patchResult(patch, { clearFields, clearPctDots: clearMargin });
    }

    case 'overview-search':
      return patchResult({ overviewSearch: String(action.value == null ? '' : action.value) });

    case 'clear-market-search':
      return patchResult(
        { marketSearch: '' },
        { clearFields: ['perp-market-search'], focusId: 'perp-market-search' }
      );

    case 'clear-overview-search':
      return patchResult(
        { overviewSearch: '' },
        { clearFields: [PERP_FIELD_IDS.overviewSearch], focusId: PERP_FIELD_IDS.overviewSearch }
      );

    case 'overview-category': {
      const cat = action.category;
      return patchResult({ overviewCategory: PERP_OVERVIEW_CATEGORIES.includes(cat) ? cat : 'crypto' });
    }

    case 'toggle-overview-sort': {
      const key = PERP_OVERVIEW_SORT_KEYS.includes(action.key) ? action.key : 'vol';
      if (state.overviewSortKey === key) {
        return patchResult({ overviewSortDir: state.overviewSortDir === 'desc' ? 'asc' : 'desc' });
      }
      return patchResult({ overviewSortKey: key, overviewSortDir: 'desc' });
    }

    case 'fill-bbo-price': {
      const px = selectPerpBboPrice({
        orderbook: state.orderbook,
        side: state.side,
        markPx: market && market.markPx
      });
      if (!px) return patchResult({}, { error: 'bbo_unavailable' });
      const orderType = normalizePerpOrderType(state.orderType);
      const patch = { limitPriceInput: String(px) };
      if (orderType !== 'limit' && orderType !== 'post_only') {
        patch.orderType = 'limit';
        patch.tif = resolvePerpTif('limit');
      }
      return patchResult(patch, { fields: [[PERP_FIELD_IDS.limitPrice, patch.limitPriceInput]] });
    }

    case 'toggle-reduce-only':
      return patchResult({ reduceOnly: Boolean(action.checked) });

    case 'set-leverage': {
      // 无市场时上限 50；有市场但缺 maxLeverage 时 20（与旧实现口径一致，不伪造交易所上限）。
      const maxLev = market ? (num(market.maxLeverage, 0) || 20) : 50;
      return patchResult({ leverage: clampPerpLeverage(action.value, maxLev) });
    }

    case 'margin-percent': {
      const percent = Number(action.percent);
      if (!Number.isFinite(percent) || percent <= 0) {
        return patchResult(
          { marginInput: '', errorMsg: '' },
          { fields: [[PERP_FIELD_IDS.margin, '']], pctDots: null }
        );
      }
      const avail = account ? num(account.availableMargin, 0) : 0;
      if (!(avail > 0)) {
        return patchResult({}, { toast: { zh: '可用保证金为 0，请先充值或从 Spot 划转', en: 'Available margin is 0; deposit or transfer first' } });
      }
      const leverage = Math.max(1, num(state.leverage, 5) || 5);
      const takerFeeRate = num(account && account.takerFeeRate, 0) || 0.00045;
      const plan = computePerpPercentMargin({ percent, availableMargin: avail, leverage, takerFeeRate });
      if (!plan) return patchResult({}, { error: 'percent_unavailable' });
      let amount = '';
      if (state.inputUnit === 'coin') {
        const orderType = normalizePerpOrderType(state.orderType);
        const isLimitLike = orderType === 'limit' || orderType === 'post_only';
        // 参考价口径与票面一致：限价类用用户限价（缺省回落最新价），市价用最新价。
        const refPx = isLimitLike
          ? (num(state.limitPriceInput, 0) || num(market && market.markPx, 0))
          : num(market && market.markPx, 0);
        if (!(refPx > 0)) {
          return patchResult({}, { toast: { zh: '正在同步市场价格，请稍候', en: 'Market price loading, please wait' } });
        }
        const coinPlan = computePerpPercentCoinSize({
          coinSize: plan.coinSize,
          refPx,
          szDecimals: market && market.szDecimals,
          formatSize: typeof ctx.formatSize === 'function' ? ctx.formatSize : null
        });
        amount = coinPlan ? coinPlan.text : '';
      } else {
        amount = plan.marginUsd.toFixed(2);
      }
      return patchResult(
        { marginInput: amount, errorMsg: '' },
        { fields: [[PERP_FIELD_IDS.margin, amount]], pctDots: percent }
      );
    }

    case 'fill-limit-price': {
      const pxText = String(action.px == null ? '' : action.px);
      const patch = { limitPriceInput: pxText };
      if (state.orderType !== 'post_only') {
        patch.orderType = 'limit';
        patch.tif = resolvePerpTif('limit');
      }
      return patchResult(patch, { fields: [[PERP_FIELD_IDS.limitPrice, pxText]] });
    }

    case 'bottom-tab':
      return patchResult({ bottomTab: PERP_BOTTOM_TABS.includes(action.tab) ? action.tab : 'positions' });

    case 'market-filter':
      return patchResult({ marketFilter: PERP_MARKET_FILTERS.includes(action.filter) ? action.filter : 'hot' });

    case 'clear-error':
      return patchResult({ errorMsg: '' });

    default:
      return patchResult({}, { error: 'unknown_action' });
  }
}

/**
 * 票面 TP/SL 输入的本地校验错误码（纯输入 / 纯本地）。
 * 语法/范围/方向错误不依赖账户数据，必须先于「缺限价 / 保证金不足 / 最小名义」上报；
 * 参考价口径与 163 提交流程一致：限价类用用户限价（缺失回落最新价），市价用最新价，reduceOnly 跳过方向校验。
 * 返回 '' 表示合法（或校验模块不可用），调用方决定文案。
 */
export function resolvePerpTpslErrorCode({ perp = {}, market = null } = {}) {
  const state = perp && typeof perp === 'object' ? perp : {};
  const orderType = normalizePerpOrderType(state.orderType);
  const isLimitLike = orderType === 'limit' || orderType === 'post_only';
  const markPx = num(market && market.markPx, 0);
  const limitPx = num(state.limitPriceInput, 0);
  const refPx = isLimitLike ? (limitPx || markPx) : markPx;
  const verdict = validatePerpTpSlPrices({
    tp: state.tpInput,
    sl: state.slInput,
    refPx: state.reduceOnly ? 0 : refPx,
    isLong: (state.side || 'long') === 'long'
  });
  return verdict && verdict.ok === false ? String(verdict.code || 'invalid') : '';
}

/** 百分比快捷键高亮：返回应点亮的分档值（null = 全部熄灭）。 */
export function resolvePerpPctDotActive(percent) {
  const pct = Number(percent);
  return Number.isFinite(pct) && pct > 0 ? pct : null;
}
