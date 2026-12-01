// Domain 层 · 限价单表单预览 / 价格提示 / 动作闸门（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；点价换算、行情价、授权额度由调用方注入。
// 不伪造数据：缺价格 / 缺点价端口时一律返回 null，界面显示 `--`，绝不回填默认价。
import { computeLimitWorseMarketPct, resolveLimitOrderStatus, LIMIT_ORDER_STATUS } from './price.mjs';

function lower(value) {
  return String(value === null || value === undefined ? '' : value).toLowerCase();
}

function positiveOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 表单劣于市价提示的触发阈值（%）与升级为红色警告的阈值（%）。 */
export const LIMIT_PRICE_WARN_PCT = 0.5;
export const LIMIT_PRICE_CRITICAL_PCT = 5;

/**
 * 价格方向感知的「劣于市价」判定。
 *
 * canonical `rate` 是「1 个卖出币换多少买入币」。界面反向显示（`inverted`）时展示的是买单价，
 * 因此同一个 canonical 条件在用户眼里是两句话：
 * - 卖单：目标价低于市价 → 「卖单价低于市价」；
 * - 买单（反向显示）：买单价高于市价 → 「买单价高于市价」。
 * 文案由 UI 按 `side` 用 t(zh,en) 生成，本函数只给百分比与等级。
 * `pct` 在 canonical 空间（(市价−目标)/市价，与旧公式一致，阈值也用它）；
 * `displayPct` 在界面显示空间（买单价涨幅 = (1/rate − 1/市价)/(1/市价)），用于「买单价高于市价 +X%」文案。
 *
 * @returns {{ level:'none'|'warn'|'critical', tone:''|'high'|'critical', pct:number, displayPct:number, side:'buy'|'sell' }}
 */
export function evaluateLimitPriceNotice({
  rate,
  marketRate,
  inverted = false,
  warnPct = LIMIT_PRICE_WARN_PCT,
  criticalPct = LIMIT_PRICE_CRITICAL_PCT
} = {}) {
  const side = inverted ? 'buy' : 'sell';
  const pct = computeLimitWorseMarketPct({ rate, marketRate });
  const displayPct = pct > 0 && pct < 100 ? (pct / (1 - pct / 100)) : pct;
  if (!(pct > 0)) return { level: 'none', tone: '', pct: 0, displayPct: 0, side };
  const warn = Number(warnPct);
  const critical = Number(criticalPct);
  const level = pct >= (Number.isFinite(critical) ? critical : LIMIT_PRICE_CRITICAL_PCT)
    ? 'critical'
    : (pct >= (Number.isFinite(warn) ? warn : LIMIT_PRICE_WARN_PCT) ? 'warn' : 'none');
  return { level, tone: level === 'critical' ? 'critical' : (level === 'warn' ? 'high' : ''), pct, displayPct, side };
}

/**
 * NEAR DCL 挂单的「劣于市价」参照价：优先用池子当前点换算的现价，缺池子状态才回落到实时报价。
 * `pointToRate` 是调用方注入的点价换算端口；抛错/非正数都视为缺失。
 */
export function resolveLimitMarketRate({ poolInfo = null, liveMarketRate = null, pointToRate = null } = {}) {
  const rawPoint = poolInfo && poolInfo.currentPoint !== undefined && poolInfo.currentPoint !== null
    ? poolInfo.currentPoint
    : null;
  const point = rawPoint === null ? NaN : Number(rawPoint);
  if (Number.isFinite(point) && typeof pointToRate === 'function') {
    try {
      const fromPoint = Number(pointToRate(point));
      if (Number.isFinite(fromPoint) && fromPoint > 0) return fromPoint;
    } catch (_) { /* 点价端口异常按缺失处理 */ }
  }
  return positiveOrNull(liveMarketRate);
}

/** 实际生效汇率：优先取对齐后的链上点位，缺失/异常才用输入框里的目标价。 */
export function resolveLimitEffectiveRate({ rate, snappedPoint = null, pointToRate = null } = {}) {
  if (snappedPoint !== null && snappedPoint !== undefined && typeof pointToRate === 'function') {
    try {
      const fromPoint = Number(pointToRate(snappedPoint));
      if (Number.isFinite(fromPoint) && fromPoint > 0) return fromPoint;
    } catch (_) { /* 端口异常回落目标价 */ }
  }
  return positiveOrNull(rate);
}

/**
 * DCL 档位预览：目标价 → 链上 point → 对齐后的精确价；可选拆两档。
 * 只在「链上真正会用到的口径」下给出数字，UI 只负责格式化与文案。
 * @returns {{ point:number, exactRate:number, appliedRate:number,
 *            legs: Array<{amount:number|null, rate:number}>|null }|null}
 */
export function planLimitTickPreview({
  rate,
  snappedPoint = null,
  splitTwoTicks = false,
  amount = null,
  ports = null
} = {}) {
  const target = positiveOrNull(rate);
  const priceToPoint = ports && ports.priceToPoint;
  const pointToPrice = ports && ports.pointToPrice;
  if (target === null || typeof priceToPoint !== 'function' || typeof pointToPrice !== 'function') return null;
  try {
    const point = (snappedPoint === null || snappedPoint === undefined) ? priceToPoint(target) : snappedPoint;
    if (point === null || point === undefined) return null;
    const exactRate = Number(pointToPrice(point));
    if (!Number.isFinite(exactRate) || exactRate <= 0) return null;
    const amt = positiveOrNull(amount);
    if (splitTwoTicks && typeof ports.resolveSplitTwoTickPoints === 'function') {
      const points = ports.resolveSplitTwoTickPoints(target);
      if (!Array.isArray(points) || points.length < 2) return { point, exactRate, appliedRate: exactRate, legs: null };
      const rates = [Number(pointToPrice(points[0])), Number(pointToPrice(points[1]))];
      if (!rates.every((value) => Number.isFinite(value) && value > 0)) {
        return { point, exactRate, appliedRate: exactRate, legs: null };
      }
      return {
        point,
        exactRate,
        appliedRate: (rates[0] + rates[1]) / 2,
        legs: rates.map((legRate) => ({ amount: amt === null ? null : amt / 2, rate: legRate }))
      };
    }
    return { point, exactRate, appliedRate: exactRate, legs: null };
  } catch (_) {
    return null;
  }
}

/**
 * 封装数量计划（NEAR wrap.near / EVM 包装币共用）。
 * 输入了数量时「缺口 = 输入 − 现有可卖余额」，否则给链级默认小额；最后按 6 位精度向下限 0.0001 收口。
 */
export function planLimitWrapAmount({
  chain = 'near',
  sellContract = '',
  entered = null,
  sellBalance = null,
  wrappedOnly = null,
  defaultNear = 1,
  defaultOther = 0.01,
  minAmount = 0.0001,
  precision = 6
} = {}) {
  const enteredNum = Number(entered);
  const hasEntered = entered !== null && entered !== undefined && String(entered).trim() !== ''
    && Number.isFinite(enteredNum) && enteredNum > 0;
  const chainKey = lower(chain) || 'near';
  const balance = Number(sellBalance);
  let amount;
  if (hasEntered) {
    const base = Number.isFinite(balance) ? balance : 0;
    amount = enteredNum > base ? enteredNum - base : enteredNum;
  } else {
    amount = chainKey === 'near' ? defaultNear : defaultOther;
  }
  if (chainKey === 'near' && String(sellContract || '') === 'wrap.near' && hasEntered) {
    const wrapped = Number(wrappedOnly);
    const wnearOnly = Number.isFinite(wrapped) ? wrapped : 0;
    amount = enteredNum > wnearOnly ? enteredNum - wnearOnly : enteredNum;
  }
  const digits = Number.isInteger(precision) && precision >= 0 ? precision : 6;
  const floor = positiveOrNull(minAmount) ?? 0.0001;
  const rounded = Number(Number(amount).toFixed(digits));
  return { amount: Math.max(floor, Number.isFinite(rounded) ? rounded : floor) };
}

/**
 * 撤单/领取前置闸门：终态订单（已成交 / 已撤单 / 已过期 / 已结束）与在途请求一律不可再操作。
 * 订单对象缺失（状态未知）时放行，由链上返回真相，避免误伤乐观插入的行。
 * `action='claim'` 时已成交订单仍可领取，其余终态不可。
 * @returns {{ allowed:boolean, code:string }}
 */
export function decideLimitOrderAction({ order = null, isHistory = false, inFlight = false, action = 'cancel' } = {}) {
  if (inFlight) return { allowed: false, code: 'LIMIT_ACTION_IN_FLIGHT' };
  if (!order) return { allowed: true, code: 'LIMIT_ACTION_ALLOWED' };
  const { code } = resolveLimitOrderStatus(order.status, { isHistory });
  const claiming = action === 'claim';
  if (code === LIMIT_ORDER_STATUS.FILLED) {
    return claiming ? { allowed: true, code: 'LIMIT_ACTION_ALLOWED' } : { allowed: false, code: 'LIMIT_ORDER_FILLED' };
  }
  if (code === LIMIT_ORDER_STATUS.CANCELLED) return { allowed: false, code: 'LIMIT_ORDER_CANCELLED' };
  if (code === LIMIT_ORDER_STATUS.EXPIRED) return { allowed: false, code: 'LIMIT_ORDER_EXPIRED' };
  if (code === LIMIT_ORDER_STATUS.DONE) return { allowed: false, code: 'LIMIT_ORDER_DONE' };
  return { allowed: true, code: 'LIMIT_ACTION_ALLOWED' };
}

/** 授权额度是否已覆盖本次卖出量（额度缺失/非法 → 未确认；需要量为 0 时按 1 wei 兜底）。 */
export function isLimitAllowanceConfirmed({ allowanceRaw, neededRaw } = {}) {
  let have;
  try {
    have = BigInt(allowanceRaw);
  } catch (_) {
    return false;
  }
  let need = null;
  try {
    need = BigInt(neededRaw);
  } catch (_) { /* 需要量非法按最小 1 wei 判定 */ }
  const threshold = need !== null && need > 0n ? need : 1n;
  return have >= threshold;
}

/** 每次换链/翻币对都要作废的派生缓存（价格方向、点位、授权、链可用性、错误）。 */
export function buildLimitDerivedResetPatch() {
  return {
    priceInverted: null,
    snappedPoint: null,
    evmAllowanceRaw: null,
    evmAllowanceFailed: false,
    dclStorageRegistered: null,
    solUnavailable: false,
    rateLimited: false,
    errorMsg: ''
  };
}

/** 翻币对：清金额 + 委托价（AGENTS §4 双清红线），并作废全部派生缓存。 */
export function buildLimitFlipPatch() {
  return Object.assign({ amountIn: '', targetRate: '' }, buildLimitDerivedResetPatch());
}

/** 切换链：合约对、行情、池子与挂单列表全部作废 + 清金额/委托价。 */
export function buildLimitChainResetPatch() {
  return Object.assign({
    sellContract: '',
    buyContract: '',
    liveMarketRate: null,
    poolInfo: null,
    ordersActive: [],
    ordersHistory: []
  }, buildLimitFlipPatch());
}

/** 关闭限价面板：只清用户输入与错误文案，保留币对偏好（AGENTS §4：不持久化交易金额/委托价）。 */
export function buildLimitDraftClearPatch() {
  return { amountIn: '', targetRate: '', snappedPoint: null, errorMsg: '' };
}
