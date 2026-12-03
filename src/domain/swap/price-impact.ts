// Domain 层 · Swap 价格影响（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra。
//
// 类型口径：level 保持运行时字符串（'none' | 'high' | 'critical'），pct 缺失一律 null（绝不伪造 0%）。

export const SWAP_IMPACT_HIGH_PCT = 5;
export const SWAP_IMPACT_CRITICAL_PCT = 15;

/** 价格影响结果（pct/usd 缺失为 null，level 为运行时字符串）。 */
export interface SwapPriceImpact {
  pct: number | null;
  level: string;
  usdIn: number | null;
  usdOut: number | null;
  [field: string]: unknown;
}

/** 价格影响闸门结果。 */
export interface SwapImpactGate {
  level: string;
  pct: number | null;
  warn: boolean;
  requiresConfirm: boolean;
}

/** 进水口径：任何带 level/pct 的对象（含缺失字段）。 */
export interface SwapImpactLike {
  level?: unknown;
  pct?: unknown;
  usdIn?: number | null;
  usdOut?: number | null;
}

/**
 * 输入/输出 USD 估值 → 价格影响百分比与等级。
 * 输入无效或非正时返回 none，避免把缺失报价误报成 0% 或负值。
 */
export function computeSwapPriceImpact(usdIn: unknown, usdOut: unknown): SwapPriceImpact {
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

/**
 * 价格影响闸门（阈值唯一来源：>=5% 警告、>=15% 拦截直接执行并强制二次确认）。
 * 输入为 computeSwapPriceImpact 的返回值或任何带 level/pct 的对象。
 */
export function evaluateSwapImpactGate(impact: SwapImpactLike | null | undefined): SwapImpactGate {
  const level = impact && impact.level ? String(impact.level) : 'none';
  const rawPct = impact ? impact.pct : null;
  const pctNum = rawPct === null || rawPct === undefined || rawPct === '' ? NaN : Number(rawPct);
  const pct = Number.isFinite(pctNum) ? pctNum : null;
  const known = level === 'high' || level === 'critical';
  return {
    level: known ? level : 'none',
    pct,
    warn: known,
    requiresConfirm: level === 'critical'
  };
}

/** 文案依赖（i18n 与 USD 格式化由调用方注入）。 */
export interface SwapImpactMessageDeps {
  t?: (zh: string, en: string) => string;
  formatUsd?: (n: number) => string;
}

/**
 * 价格影响横幅文案（i18n 与金额格式化由调用方注入；level 为 none 返回空串，UI 显示 `--`/隐藏）。
 * deps: { t?: (zh,en)=>string, formatUsd?: (n)=>string }
 */
export function describeSwapImpactMessage(impact: SwapImpactLike, deps: SwapImpactMessageDeps = {}): string {
  const gate = evaluateSwapImpactGate(impact);
  if (!gate.warn || gate.pct === null) return '';
  const tr: (zh: string, en: string) => string = typeof deps.t === 'function' ? deps.t : (zh: string) => zh;
  const fmt: (n: number) => string = typeof deps.formatUsd === 'function' ? deps.formatUsd : (n: number) => String(n);
  const pctText = gate.pct.toFixed(1);
  const usdIn = fmt(impact.usdIn as number);
  const usdOut = fmt(impact.usdOut as number);
  if (gate.level === 'critical') {
    return tr(
      `🚨 价格影响极大 (-${pctText}%)：支付 ${usdIn}，仅得约 ${usdOut}，请谨慎确认`,
      `🚨 Severe price impact (-${pctText}%): Paying ${usdIn} for ~${usdOut}. Proceed with caution`
    );
  }
  return tr(
    `⚠️ 价差偏大 (-${pctText}%)：支付 ${usdIn}，预计约得 ${usdOut}`,
    `⚠️ High price impact (-${pctText}%): Paying ${usdIn} for ~${usdOut}`
  );
}
