import { NEAR_WRAP_ASSET_ID } from '../../shared/assets.ts';
// Domain 层 · Ref DCL 限价单：价格方向换算、档位拆分与撤单幂等判定（纯函数）。
// 不做国际化、不触网；池子描述（tokenX/tokenY/pointDelta）与余额由调用方注入。

import { DCL_CONTRACT_ID, REF_FINANCE_CONTRACT, WRAP_NEAR_CONTRACT } from '../../shared/assets.ts';
export { DCL_CONTRACT_ID, REF_FINANCE_CONTRACT, WRAP_NEAR_CONTRACT };
export const DCL_POINT_STEP = 1.0001;
export const DCL_MAX_POINT_ABS = 800000;
export const DCL_BALANCE_GAS_RESERVE_NEAR = 0.01;

/** DCL 池子状态/描述（只声明本模块读取的字段，其余字段原样忽略）。 */
export interface DclPoolInfo {
  poolId?: string | null;
  token_x?: string | null;
  token_y?: string | null;
  tokenX?: string | null;
  tokenY?: string | null;
  fee?: number | string | null;
  point_delta?: number | string | null;
  pointDelta?: number | string | null;
  currentPoint?: number | string | null;
  [field: string]: unknown;
}

/** 任一带稳定 code 的限价单错误（文案由上层 errors 模块渲染）。 */
export class LimitExecuteError extends Error {
  code: string;
  details: Record<string, unknown>;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'LimitExecuteError';
    this.code = code;
    this.details = details;
  }
}

/** 池子描述：token 顺序、费率与格子宽度。 */
export interface DclPoolDescriptor {
  tokenX: string;
  tokenY: string;
  fee: number;
  pointDelta: number;
}

/** 与旧层 normalizeNearRefTokenContract 一致：'near' / 'nep141:x' 归一为 wrap.near。 */
export function normalizeNearTokenId(tokenId: unknown): string {
  const s = String(tokenId || '').trim();
  if (!s || s.toLowerCase() === 'near' || s === NEAR_WRAP_ASSET_ID) return WRAP_NEAR_CONTRACT;
  if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
  if (s.startsWith('nep141:')) return s.slice('nep141:'.length);
  return s;
}

export function feeToPointDelta(fee: unknown): number {
  const f = Number(fee);
  if (f === 100) return 1;
  if (f === 400) return 8;
  if (f === 2000) return 40;
  if (f === 10000) return 200;
  return 40;
}

/** poolId 形如 `tokenX|tokenY|fee`；poolInfo 可覆盖 token/pointDelta。 */
export function parseDclPoolDescriptor(poolId: unknown, poolInfo: DclPoolInfo | null = null): DclPoolDescriptor {
  const parts = String(poolId || '').split('|');
  const tokenX = (poolInfo && (poolInfo.token_x || poolInfo.tokenX)) || parts[0] || '';
  const tokenY = (poolInfo && (poolInfo.token_y || poolInfo.tokenY)) || parts[1] || '';
  const fee = Number((poolInfo && poolInfo.fee) || parts[2] || 2000);
  const pointDelta = Number((poolInfo && (poolInfo.point_delta || poolInfo.pointDelta)) || feeToPointDelta(fee));
  return { tokenX, tokenY, fee, pointDelta };
}

/** 限制在池子允许的 tick 区间内并对齐 pointDelta。 */
export function clampDclPoint(point: unknown, pointDelta: unknown = 1): number {
  const d = Math.max(1, Number(pointDelta) || 1);
  const minPt = -Math.floor(DCL_MAX_POINT_ABS / d) * d;
  const maxPt = Math.floor(DCL_MAX_POINT_ABS / d) * d;
  const snapped = Math.round(Number(point) / d) * d;
  return Math.max(minPt, Math.min(maxPt, snapped));
}

/** computeDclRawPoint 的入参。 */
export interface ComputeDclRawPointParams {
  rateOutPerIn?: unknown;
  sellIsX?: boolean;
  sellDecimals?: unknown;
  buyDecimals?: unknown;
}

/** raw point 换算结果（rawPoint 未对齐，decX/decY 为 X/Y 侧精度）。 */
export interface DclRawPointInfo {
  rawPoint: number;
  sellIsX: boolean;
  decX: number;
  decY: number;
  humanYPerX: number;
}

/**
 * 目标价（1 个卖出币换多少买入币）-> DCL raw point。
 * point = ln(rawYPerX) / ln(1.0001)，其中 rawYPerX 按 X/Y 精度归一。
 */
export function computeDclRawPoint({
  rateOutPerIn,
  sellIsX = true,
  sellDecimals = 18,
  buyDecimals = 18
}: ComputeDclRawPointParams = {}): DclRawPointInfo {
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

/** computeDclPoint 的入参（在 raw point 基础上加格宽）。 */
export interface ComputeDclPointParams extends ComputeDclRawPointParams {
  pointDelta?: number;
}

/** raw point + 对齐后的下单 point。 */
export interface DclPointInfo extends DclRawPointInfo {
  point: number;
}

/** 目标价 -> 对齐后的下单 point。 */
export function computeDclPoint({
  rateOutPerIn,
  sellIsX = true,
  sellDecimals = 18,
  buyDecimals = 18,
  pointDelta = 1
}: ComputeDclPointParams = {}): DclPointInfo {
  const info = computeDclRawPoint({ rateOutPerIn, sellIsX, sellDecimals, buyDecimals });
  return { ...info, point: clampDclPoint(info.rawPoint, pointDelta) };
}

/** dclPointToRate 的入参（sellIsX 决定 point 属于 X 还是 Y 侧）。 */
export interface DclPointToRateParams {
  point?: unknown;
  sellIsX?: boolean;
  sellDecimals?: unknown;
  buyDecimals?: unknown;
}

/** point -> 目标价（computeDclPoint 的逆运算）。 */
export function dclPointToRate({ point, sellIsX = true, sellDecimals = 18, buyDecimals = 18 }: DclPointToRateParams = {}): number {
  const decX = sellIsX ? Number(sellDecimals) : Number(buyDecimals);
  const decY = sellIsX ? Number(buyDecimals) : Number(sellDecimals);
  const rawYPerX = Math.pow(DCL_POINT_STEP, Number(point));
  const humanYPerX = rawYPerX * Math.pow(10, decX - decY);
  return sellIsX ? humanYPerX : (1 / humanYPerX);
}

/** 双档挂单的两个对齐点（顺序已按下单方向排好）。 */
export interface DclTwoTickPoints {
  sellIsX: boolean;
  points: number[];
}

/** 双档挂单：按下单方向取相邻两个对齐点，价格恒在两侧。 */
export function splitTwoTickPoints({
  rateOutPerIn,
  sellIsX = true,
  sellDecimals = 18,
  buyDecimals = 18,
  pointDelta = 40
}: ComputeDclPointParams = {}): DclTwoTickPoints {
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

/** 单档挂单（point + 最小单位数量）。 */
export interface LimitOrderLeg {
  point: number;
  amount: string;
}

/** planLimitOrderLegs 的入参。 */
export interface PlanLimitOrderLegsParams extends ComputeDclPointParams {
  amountRaw?: unknown;
  point?: unknown;
  splitTwoTicks?: boolean;
  rateOutPerIn?: unknown;
}

/**
 * 挂单档位拆分：总量对半拆成两档时金额守恒（奇数余 1 归第二档）。
 * 单档时原样返回；splitTwoTicks 但总量 < 2 时退化为单档。
 */
export function planLimitOrderLegs({
  amountRaw,
  point,
  splitTwoTicks = false,
  rateOutPerIn = null,
  sellIsX = true,
  sellDecimals = 18,
  buyDecimals = 18,
  pointDelta = 40
}: PlanLimitOrderLegsParams = {}): LimitOrderLeg[] {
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
  const legs: LimitOrderLeg[] = [{ point: points[0], amount: half1.toString() }];
  if (half2 > 0n) legs.push({ point: points[1], amount: half2.toString() });
  return legs;
}

/** planDclCancel 的入参。 */
export interface PlanDclCancelParams {
  orderId?: unknown;
  remainAmount?: unknown;
  nearBalance?: unknown;
  chainLabel?: string;
}

/** 撤单调用参数与幂等键。 */
export interface DclCancelPlan {
  orderId: string;
  amount: string | null;
  idempotencyKey: string;
  args: { order_id: string; amount?: string };
  argsJson: string;
}

/** 限价单撤单参数与幂等键：同一订单同一数量重复提交只允许一次。 */
export function planDclCancel({
  orderId,
  remainAmount,
  nearBalance = 0,
  chainLabel = 'NEAR'
}: PlanDclCancelParams = {}): DclCancelPlan {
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
  if (!Number.isFinite(avail) || avail + 1e-9 < DCL_BALANCE_GAS_RESERVE_NEAR) {
    throw new LimitExecuteError('LIMIT_GAS_INSUFFICIENT', `Insufficient NEAR for gas on ${chainLabel}`, {
      required: DCL_BALANCE_GAS_RESERVE_NEAR,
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

/** isDuplicateDclCancel 的入参（已提交键集合或数组）。 */
export interface IsDuplicateDclCancelParams {
  plan?: Pick<DclCancelPlan, 'idempotencyKey'> | null;
  submittedKeys?: Set<string> | readonly string[] | null;
}

/** 幂等判定：幂等键已在途/已提交则跳过，绝不重复发交易。 */
export function isDuplicateDclCancel({ plan, submittedKeys }: IsDuplicateDclCancelParams = {}): boolean {
  if (!plan || !plan.idempotencyKey) {
    throw new LimitExecuteError('LIMIT_CANCEL_PLAN_REQUIRED', 'Cancel plan is required');
  }
  const keys = submittedKeys instanceof Set ? submittedKeys : new Set(Array.isArray(submittedKeys) ? submittedKeys : []);
  return keys.has(plan.idempotencyKey);
}
