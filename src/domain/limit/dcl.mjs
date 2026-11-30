// Domain 层 · Ref DCL 限价单：价格方向换算、档位拆分与撤单幂等判定（纯函数）。
// 不做国际化、不触网；池子描述（tokenX/tokenY/pointDelta）与余额由调用方注入。

export const DCL_CONTRACT_ID = 'dclv2.ref-labs.near';
export const REF_FINANCE_CONTRACT = 'v2.ref-finance.near';
export const WRAP_NEAR_CONTRACT = 'wrap.near';
export const DCL_POINT_STEP = 1.0001;
export const DCL_MAX_POINT_ABS = 800000;
export const DCL_GAS_RESERVE_NEAR = 0.01;

export class LimitExecuteError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'LimitExecuteError';
    this.code = code;
    this.details = details;
  }
}

/** 与旧层 normalizeNearRefTokenContract 一致：'near' / 'nep141:x' 归一为 wrap.near。 */
export function normalizeNearTokenId(tokenId) {
  const s = String(tokenId || '').trim();
  if (!s || s.toLowerCase() === 'near' || s === 'nep141:wrap.near') return WRAP_NEAR_CONTRACT;
  if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
  if (s.startsWith('nep141:')) return s.slice('nep141:'.length);
  return s;
}

export function feeToPointDelta(fee) {
  const f = Number(fee);
  if (f === 100) return 1;
  if (f === 400) return 8;
  if (f === 2000) return 40;
  if (f === 10000) return 200;
  return 40;
}

/** poolId 形如 `tokenX|tokenY|fee`；poolInfo 可覆盖 token/pointDelta。 */
export function parseDclPoolDescriptor(poolId, poolInfo = null) {
  const parts = String(poolId || '').split('|');
  const tokenX = (poolInfo && (poolInfo.token_x || poolInfo.tokenX)) || parts[0] || '';
  const tokenY = (poolInfo && (poolInfo.token_y || poolInfo.tokenY)) || parts[1] || '';
  const fee = Number((poolInfo && poolInfo.fee) || parts[2] || 2000);
  const pointDelta = Number((poolInfo && (poolInfo.point_delta || poolInfo.pointDelta)) || feeToPointDelta(fee));
  return { tokenX, tokenY, fee, pointDelta };
}

/** 限制在池子允许的 tick 区间内并对齐 pointDelta。 */
export function clampDclPoint(point, pointDelta = 1) {
  const d = Math.max(1, Number(pointDelta) || 1);
  const minPt = -Math.floor(DCL_MAX_POINT_ABS / d) * d;
  const maxPt = Math.floor(DCL_MAX_POINT_ABS / d) * d;
  const snapped = Math.round(Number(point) / d) * d;
  return Math.max(minPt, Math.min(maxPt, snapped));
}

/**
 * 目标价（1 个卖出币换多少买入币）-> DCL raw point。
 * point = ln(rawYPerX) / ln(1.0001)，其中 rawYPerX 按 X/Y 精度归一。
 */
export function computeDclRawPoint({ rateOutPerIn, sellIsX = true, sellDecimals = 18, buyDecimals = 18 } = {}) {
  const rate = Number(rateOutPerIn);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new LimitExecuteError('LIMIT_PRICE_INVALID', 'Enter a valid target price', { rateOutPerIn });
  }
  const decX = sellIsX ? Number(sellDecimals) : Number(buyDecimals);
  const decY = sellIsX ? Number(buyDecimals) : Number(sellDecimals);
  const humanYPerX = sellIsX ? rate : (1 / rate);
  const rawYPerX = humanYPerX * Math.pow(10, decY - decX);
  return {
    rawPoint: Math.log(rawYPerX) / Math.log(DCL_POINT_STEP),
    sellIsX,
    decX,
    decY,
    humanYPerX
  };
}

/** 目标价 -> 对齐后的下单 point。 */
export function computeDclPoint({ rateOutPerIn, sellIsX = true, sellDecimals = 18, buyDecimals = 18, pointDelta = 1 } = {}) {
  const info = computeDclRawPoint({ rateOutPerIn, sellIsX, sellDecimals, buyDecimals });
  return { ...info, point: clampDclPoint(info.rawPoint, pointDelta) };
}

/** point -> 目标价（computeDclPoint 的逆运算）。 */
export function dclPointToRate({ point, sellIsX = true, sellDecimals = 18, buyDecimals = 18 } = {}) {
  const decX = sellIsX ? Number(sellDecimals) : Number(buyDecimals);
  const decY = sellIsX ? Number(buyDecimals) : Number(sellDecimals);
  const rawYPerX = Math.pow(DCL_POINT_STEP, Number(point));
  const humanYPerX = rawYPerX * Math.pow(10, decX - decY);
  return sellIsX ? humanYPerX : (1 / humanYPerX);
}

/** 双档挂单：按下单方向取相邻两个对齐点，价格恒在两侧。 */
export function splitTwoTickPoints({ rateOutPerIn, sellIsX = true, sellDecimals = 18, buyDecimals = 18, pointDelta = 40 } = {}) {
  const info = computeDclRawPoint({ rateOutPerIn, sellIsX, sellDecimals, buyDecimals });
  const d = Math.max(1, Number(pointDelta) || 1);
  const low = clampDclPoint(Math.floor(info.rawPoint / d) * d, d);
  const high = clampDclPoint(Math.ceil(info.rawPoint / d) * d, d);
  if (low === high) {
    const betterStep = sellIsX ? d : -d;
    return { sellIsX, points: [low, clampDclPoint(low + betterStep, d)] };
  }
  return { sellIsX, points: sellIsX ? [low, high] : [high, low] };
}

/**
 * 挂单档位拆分：总量对半拆成两档时金额守恒（奇数余 1 归第二档）。
 * 单档时原样返回；splitTwoTicks 但总量 < 2 时退化为单档。
 */
export function planLimitOrderLegs({ amountRaw, point, splitTwoTicks = false, rateOutPerIn = null, sellIsX = true, sellDecimals = 18, buyDecimals = 18, pointDelta = 40 } = {}) {
  const amtStr = String(amountRaw === undefined || amountRaw === null ? '0' : amountRaw).trim();
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    throw new LimitExecuteError('LIMIT_AMOUNT_INVALID', 'Limit order amount must be positive', { amountRaw });
  }
  if (!Number.isFinite(Number(point))) {
    throw new LimitExecuteError('LIMIT_POINT_INVALID', 'Limit order point must be a finite number', { point });
  }
  const total = BigInt(amtStr);
  if (!splitTwoTicks || total < 2n) {
    return [{ point: Number(point), amount: amtStr }];
  }
  const points = Number(rateOutPerIn) > 0
    ? splitTwoTickPoints({ rateOutPerIn, sellIsX, sellDecimals, buyDecimals, pointDelta }).points
    : [Number(point), Number(point) + (sellIsX ? pointDelta : -pointDelta)];
  const half1 = total / 2n;
  const half2 = total - half1;
  const legs = [{ point: points[0], amount: half1.toString() }];
  if (half2 > 0n) legs.push({ point: points[1], amount: half2.toString() });
  return legs;
}

/** 限价单撤单参数与幂等键：同一订单同一数量重复提交只允许一次。 */
export function planDclCancel({ orderId, remainAmount, nearBalance = 0, chainLabel = 'NEAR' } = {}) {
  const id = String(orderId === undefined || orderId === null ? '' : orderId).trim();
  if (!id) {
    throw new LimitExecuteError('LIMIT_ORDER_ID_REQUIRED', 'Missing limit order id', { orderId });
  }
  const hasAmount = remainAmount !== undefined && remainAmount !== null && String(remainAmount).trim() !== '';
  const amount = hasAmount ? String(remainAmount).trim() : null;
  if (amount !== null && (!/^\d+$/.test(amount) || BigInt(amount) < 0n)) {
    throw new LimitExecuteError('LIMIT_CANCEL_AMOUNT_INVALID', 'Cancel amount must be a non-negative integer', { remainAmount });
  }
  const avail = Number(nearBalance);
  if (!Number.isFinite(avail) || avail + 1e-9 < DCL_GAS_RESERVE_NEAR) {
    throw new LimitExecuteError('LIMIT_GAS_INSUFFICIENT', `Insufficient NEAR for gas on ${chainLabel}`, {
      required: DCL_GAS_RESERVE_NEAR,
      available: Number.isFinite(avail) ? avail : 0
    });
  }
  const args = amount === null ? { order_id: id } : { order_id: id, amount };
  return {
    orderId: id,
    amount,
    idempotencyKey: `cancel:${id}:${amount === null ? 'full' : amount}`,
    args,
    argsJson: JSON.stringify(args)
  };
}

/** 幂等判定：幂等键已在途/已提交则跳过，绝不重复发交易。 */
export function isDuplicateDclCancel({ plan, submittedKeys } = {}) {
  if (!plan || !plan.idempotencyKey) {
    throw new LimitExecuteError('LIMIT_CANCEL_PLAN_REQUIRED', 'Cancel plan is required');
  }
  const keys = submittedKeys instanceof Set ? submittedKeys : new Set(Array.isArray(submittedKeys) ? submittedKeys : []);
  return keys.has(plan.idempotencyKey);
}
