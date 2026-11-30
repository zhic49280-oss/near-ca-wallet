// Domain 层 · Swap 价格影响（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra。

export const SWAP_IMPACT_HIGH_PCT = 5;
export const SWAP_IMPACT_CRITICAL_PCT = 15;

/**
 * 输入/输出 USD 估值 → 价格影响百分比与等级。
 * 输入无效或非正时返回 none，避免把缺失报价误报成 0% 或负值。
 */
export function computeSwapPriceImpact(usdIn, usdOut) {
  const inVal = Number(usdIn);
  const outVal = Number(usdOut);
  if (!Number.isFinite(inVal) || inVal <= 0 || !Number.isFinite(outVal) || outVal < 0) {
    return { pct: null, level: 'none', usdIn: null, usdOut: null };
  }
  const rawPct = ((inVal - outVal) / inVal) * 100;
  const pct = Number(Math.max(0, rawPct).toFixed(2));
  const level = pct >= SWAP_IMPACT_CRITICAL_PCT
    ? 'critical'
    : (pct >= SWAP_IMPACT_HIGH_PCT ? 'high' : 'none');
  return { pct, level, usdIn: inVal, usdOut: outVal };
}
