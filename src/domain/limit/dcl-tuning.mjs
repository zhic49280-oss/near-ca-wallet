// Domain 层 · 限价单 DCL 档位/点价换算的编排（纯函数 + 端口注入）。
//
// 旧分片（150）原来把「池子 id 解析 → point↔rate 端口组装 → 档位步进 → 偏移价对齐」
// 混在 4 个函数里，共约 100 行。这里只保留策略与数学，池子/合约方法由调用方注入：
// - `buildLimitTick`：解析 poolId 并把 point↔rate 两个换算端口绑成一个 tick 上下文；
// - `planLimitRateOffset`：快捷偏移（现价 ±2/5/10%）→ 对齐后的 canonical 汇率与 point；
// - `planLimitTickStep`：点「高一档/低一档」→ 下一个对齐 point 与目标价。
// 缺端口 / 缺池子 / 价格非法一律返回 null，界面显示 `--`，绝不回填默认价。

import { clampDclPoint, feeToPointDelta, parseDclPoolDescriptor } from './dcl.mjs';
import { computeLimitRateOffset } from './price.mjs';

function positiveOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * 解析 NEAR DCL 池子并把 point↔rate 换算端口绑定成 tick 上下文。
 * `ports.pointToPrice(args)` / `ports.priceToPoint(args)` 由调用方注入（链适配器）。
 */
export function buildLimitTick({
  sellToken = null,
  buyToken = null,
  poolInfo = null,
  resolvePoolId = null,
  ports = {}
} = {}) {
  if (!sellToken || !buyToken || typeof resolvePoolId !== 'function') return null;
  const poolId = (poolInfo && poolInfo.poolId) || resolvePoolId(sellToken.contractAddress, buyToken.contractAddress);
  if (!poolId) return null;
  const pointToPrice = ports && ports.pointToPrice;
  const priceToPoint = ports && ports.priceToPoint;
  if (typeof pointToPrice !== 'function' || typeof priceToPoint !== 'function') return null;
  const tickCtx = {
    sellToken: sellToken.contractAddress,
    buyToken: buyToken.contractAddress,
    poolId,
    poolInfo,
    sellDecimals: sellToken.decimals,
    buyDecimals: buyToken.decimals
  };
  return {
    poolId,
    tickCtx,
    pointToPrice: (point) => pointToPrice({ point, ...tickCtx }),
    priceToPoint: (rateOutPerIn) => priceToPoint({ rateOutPerIn, ...tickCtx })
  };
}

/**
 * 快捷偏移价：按显示方向偏移 pct 后，若给了 tick 就对齐到链上真实档位。
 * @returns {{ rate:number, point:number|null, targetRate:string }|null} 基准价缺失/越界 → null。
 */
export function planLimitRateOffset({ baseRate = null, inverted = false, pct = 0, tick = null } = {}) {
  const nextRate = computeLimitRateOffset({ baseRate, inverted, pct });
  if (nextRate === null) return null;
  let rate = nextRate;
  let point = null;
  if (tick && typeof tick.priceToPoint === 'function' && typeof tick.pointToPrice === 'function') {
    try {
      const snappedPoint = tick.priceToPoint(nextRate);
      if (snappedPoint !== null && snappedPoint !== undefined) {
        const snappedRate = Number(tick.pointToPrice(snappedPoint));
        point = snappedPoint;
        if (Number.isFinite(snappedRate) && snappedRate > 0) rate = snappedRate;
      }
    } catch (_) { /* 点价异常时保留未对齐价 */ }
  }
  const targetRate = Number(rate.toPrecision(6)).toString();
  return { rate, point, targetRate };
}

/**
 * 「高一档 / 低一档」步进：以当前 snappedPoint（缺失时用目标价/市价换成 point）为基础，
 * 按池子 pointDelta 走一格，方向受显示方向与 X/Y 侧影响。
 * @returns {{ point:number, targetRate:string }|null}
 */
export function planLimitTickStep({
  direction = 1,
  inverted = false,
  sellIsX = true,
  pointDelta = 40,
  point = null,
  targetRate = '',
  liveMarketRate = null,
  tick = null
} = {}) {
  if (!tick || typeof tick.priceToPoint !== 'function' || typeof tick.pointToPrice !== 'function') return null;
  const delta = positiveOrNull(pointDelta) ?? 40;
  let current = point;
  if (current === null || current === undefined) {
    const ref = positiveOrNull(Number(targetRate || liveMarketRate));
    if (ref === null) return null;
    current = tick.priceToPoint(ref);
  }
  if (!Number.isFinite(Number(current))) return null;
  const visualDir = inverted ? -Number(direction) : Number(direction);
  const rawNextPoint = Number(current) + (visualDir >= 0 ? 1 : -1) * (sellIsX ? delta : -delta);
  const nextPoint = clampDclPoint(rawNextPoint, delta);
  const nextRate = Number(tick.pointToPrice(nextPoint));
  if (!Number.isFinite(nextRate) || nextRate <= 0) return null;
  return { point: nextPoint, targetRate: Number(nextRate.toPrecision(6)).toString() };
}

/**
 * 「高一档 / 低一档」的完整编排：解析几何（tokenX / pointDelta）→ 判断卖出币是不是池子 tokenX
 * → 步进到下一个对齐 point。`normalizeContract` 由调用方注入（NEAR 合约地址归一）。
 * 缺 tick / 缺币 / 几何解析失败一律返回 null，界面保持原价，不猜档位。
 * @returns {{ point:number, targetRate:string }|null}
 */
export function planLimitTickStepFromState({
  direction = 1,
  inverted = false,
  sellToken = null,
  tick = null,
  poolInfo = null,
  point = null,
  targetRate = '',
  liveMarketRate = null,
  normalizeContract = null
} = {}) {
  if (!tick || !sellToken) return null;
  const geometry = resolveLimitTickGeometry({ poolId: tick.poolId, poolInfo });
  const sellAddr = String(sellToken.contractAddress || '');
  const normalized = typeof normalizeContract === 'function' ? String(normalizeContract(sellAddr)) : sellAddr;
  return planLimitTickStep({
    direction,
    inverted,
    sellIsX: normalized === geometry.tokenX,
    pointDelta: geometry.pointDelta,
    point,
    targetRate,
    liveMarketRate,
    tick
  });
}

/**
 * 档位步进需要知道「卖出币是不是池子的 tokenX」与格子宽度：优先池子状态，其次 poolId 描述，
 * 最后按费率表反推（与旧层一致：poolInfo.pointDelta → descriptor.pointDelta → feeToPointDelta(fee) → 40）。
 */
export function resolveLimitTickGeometry({ poolId = '', poolInfo = null } = {}) {
  const descriptor = poolId ? parseDclPoolDescriptor(poolId, poolInfo) : null;
  const pointDelta = Number((poolInfo && poolInfo.pointDelta) || (descriptor && descriptor.pointDelta))
    || (poolId ? feeToPointDelta(String(poolId).split('|')[2]) : 40);
  const tokenX = (poolInfo && poolInfo.tokenX) || (descriptor && descriptor.tokenX) || (poolId ? String(poolId).split('|')[0] : '');
  return { pointDelta, tokenX };
}
