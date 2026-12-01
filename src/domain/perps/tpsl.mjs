// Domain 层 · Perps 止盈止损（TP/SL）价格解析与方向校验
// 依赖规则：不依赖 UI / State / Chains / Infra；只返回错误码，文案由旧分片用 t() 决定。

/** 解析用户输入的触发价：空输入 → { value: null, invalid: false }；非正数/非数字 → invalid。 */
export function parsePerpTpSlPrice(raw) {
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
export function validatePerpTpSlPrices({ tp = null, sl = null, refPx = null, isLong = true } = {}) {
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
