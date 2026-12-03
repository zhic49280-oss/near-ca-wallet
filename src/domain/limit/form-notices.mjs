// Domain 层 · 限价单价格偏离阈值、参考市价与有效汇率计算。
import { computeLimitWorseMarketPct } from './price.mjs';

function positiveOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 表单劣于市价提示的触发阈值（%）与升级为红色警告的阈值（%）。 */
export const LIMIT_PRICE_WARN_PCT = 0.5;
export const LIMIT_PRICE_CRITICAL_PCT = 5;

/** 价格方向感知的「劣于市价」判定。 */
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

/** NEAR DCL 挂单的「劣于市价」参照价：优先池子当前点，缺失回落实时报价。 */
export function resolveLimitMarketRate({ poolInfo = null, liveMarketRate = null, pointToRate = null } = {}) {
  const rawPoint = poolInfo && poolInfo.currentPoint !== undefined && poolInfo.currentPoint !== null
    ? poolInfo.currentPoint
    : null;
  const point = rawPoint === null ? NaN : Number(rawPoint);
  if (Number.isFinite(point) && typeof pointToRate === 'function') {
    try {
      const fromPoint = Number(pointToRate(point));
      if (Number.isFinite(fromPoint) && fromPoint > 0) return fromPoint;
    } catch (_) {}
  }
  return positiveOrNull(liveMarketRate);
}

/** 实际生效汇率：优先取对齐后的链上点位，缺失/异常才用输入框目标价。 */
export function resolveLimitEffectiveRate({ rate, snappedPoint = null, pointToRate = null } = {}) {
  if (snappedPoint !== null && snappedPoint !== undefined && typeof pointToRate === 'function') {
    try {
      const fromPoint = Number(pointToRate(snappedPoint));
      if (Number.isFinite(fromPoint) && fromPoint > 0) return fromPoint;
    } catch (_) {}
  }
  return positiveOrNull(rate);
}
