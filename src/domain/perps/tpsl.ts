// Domain 层 · Perps 止盈止损（TP/SL）价格解析与方向校验
// 依赖规则：不依赖 UI / State / Chains / Infra；只返回错误码，文案由旧分片用 t() 决定。

/** 触发价解析结果。 */
export interface PerpTpSlParsed {
  value: number | null;
  invalid: boolean;
}

/** TP/SL 校验结果（params 只带错误上下文）。 */
export interface PerpTpSlValidation {
  ok: boolean;
  code: string;
  params: { refPx?: number | null; tpPrice?: number; slPrice?: number };
  tpPrice: number | null;
  slPrice: number | null;
}

/** 解析用户输入的触发价：空输入 → { value: null, invalid: false }；非正数/非数字 → invalid。 */
export function parsePerpTpSlPrice(raw: unknown): PerpTpSlParsed {
  if (raw === null || raw === undefined) return { value: null, invalid: false };
  const text = String(raw).trim();
  if (!text) return { value: null, invalid: false };
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return { value: null, invalid: true };
  return { value: n, invalid: false };
}

/**
 * 校验 TP/SL：
 * - tp_invalid / sl_invalid：输入了非正数或非数字；
 * - tp_direction / sl_direction：多单止盈必须高于参考价、止损低于参考价（空单相反）；
 * - 参考价缺失（refPx <= 0）时跳过方向校验。
 */
export function validatePerpTpSlPrices({ tp = null, sl = null, refPx = null, isLong = true }: {
  tp?: unknown;
  sl?: unknown;
  refPx?: unknown;
  isLong?: unknown;
} = {}): PerpTpSlValidation {
  const tpParsed = parsePerpTpSlPrice(tp);
  const slParsed = parsePerpTpSlPrice(sl);
  if (tpParsed.invalid) return { ok: false, code: 'tp_invalid', params: {}, tpPrice: null, slPrice: null };
  if (slParsed.invalid) return { ok: false, code: 'sl_invalid', params: {}, tpPrice: null, slPrice: null };
  const ref = Number(refPx);
  const tpPrice = tpParsed.value;
  const slPrice = slParsed.value;
  if (Number.isFinite(ref) && ref > 0) {
    const long = Boolean(isLong);
    if (tpPrice !== null && ((long && tpPrice <= ref) || (!long && tpPrice >= ref))) {
      return { ok: false, code: 'tp_direction', params: { refPx: ref, tpPrice }, tpPrice, slPrice };
    }
    if (slPrice !== null && ((long && slPrice >= ref) || (!long && slPrice <= ref))) {
      return { ok: false, code: 'sl_direction', params: { refPx: ref, slPrice }, tpPrice, slPrice };
    }
  }
  return { ok: true, code: 'ready', params: { refPx: Number.isFinite(ref) ? ref : null }, tpPrice, slPrice };
}

/**
 * 参考价口径（下单票面与持仓卡片共用）：限价/只做 Maker 用用户限价（缺失回落最新价），
 * 市价用最新价；两者都缺失时返回 0，交给上层按“无参考价不做方向校验”处理。
 */
export function resolvePerpTpSlRefPx({ isLimitLike = false, limitPrice = null, markPx = null }: {
  isLimitLike?: boolean;
  limitPrice?: unknown;
  markPx?: unknown;
} = {}): number {
  const limit = Number(limitPrice);
  const mark = Number(markPx);
  const limitOk = Number.isFinite(limit) && limit > 0;
  const markOk = Number.isFinite(mark) && mark > 0;
  if (isLimitLike) return limitOk ? limit : (markOk ? mark : 0);
  return markOk ? mark : 0;
}

/**
 * 持仓卡片 TP/SL 提交校验：清除动作直接放行并返回 null 价格；
 * 参考价口径为「最新价优先、缺失回落开仓价」（与旧实现一致），也可显式传 refPx。
 */
export function validatePerpPositionTpSl({ clearOnly = false, tp = null, sl = null, refPx = null, markPx = null, entryPx = null, isLong = true }: {
  clearOnly?: boolean;
  tp?: unknown;
  sl?: unknown;
  refPx?: unknown;
  markPx?: unknown;
  entryPx?: unknown;
  isLong?: unknown;
} = {}): PerpTpSlValidation {
  if (clearOnly) return { ok: true, code: 'cleared', params: {}, tpPrice: null, slPrice: null };
  const explicit = Number(refPx);
  const ref = Number.isFinite(explicit) && explicit > 0
    ? explicit
    : resolvePerpTpSlRefPx({ isLimitLike: false, markPx: Number(markPx) || Number(entryPx) });
  return validatePerpTpSlPrices({ tp, sl, refPx: ref, isLong });
}
