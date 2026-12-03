// Domain 层 · Earn 指标展示格式化纯函数（亿/万 · K/M/B · TVL 文本 · 费率区间）。
// 依赖规则：不依赖 UI / Chains / Infra；不做 I/O、不读全局、不做语言探测——语言由调用方传入。
// 不伪造数据：非有限或非正数一律返回 null，调用方显示 `--`，绝不回填 0 或占位数字。
// 百分比精度（APY 保留 2 位 / 脏数据夹取）不在这里，属于 APY 归一：见 metrics.ts 的 roundApy / boundedApy。

/** 紧凑数量：中文 亿/万，英文 B/M/K；其余四舍五入并带千分位（与旧分片口径一致）。 */
export function formatCompactNumber(value: unknown, lang = 'zh'): string | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (lang === 'en') {
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return Math.round(n).toLocaleString('en-US');
  }
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString('en-US')}万`;
  return Math.round(n).toLocaleString('en-US');
}

/** `$` + 紧凑数量（DeFiLlama TVL 之类的 USD 文本）；无有效数值返回 null。 */
export function formatUsdCompact(usdAmount: unknown, lang = 'zh'): string | null {
  const compact = formatCompactNumber(usdAmount, lang);
  return compact ? `$${compact}` : null;
}

/** `1.23M NEAR ($4.56M)` 形态的 TVL 文本；数量无效返回 null（USD 无效时退化为不带括号）。 */
export function formatTvlToken(tokenAmount: unknown, symbol: unknown, usdAmount: unknown = null, lang = 'zh'): string | null {
  const compactToken = formatCompactNumber(tokenAmount, lang);
  if (!compactToken) return null;
  const compactUsd = Number(usdAmount) > 0 ? formatCompactNumber(usdAmount, lang) : null;
  const suffix = symbol ? ` ${String(symbol)}` : '';
  return compactUsd ? `${compactToken}${suffix} ($${compactUsd})` : `${compactToken}${suffix}`;
}

/** 费率（1 份额 = ? 本位币）：只接受有限正数；null/0/非数字视为缺值。 */
function toRate(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 费率区间文本 `1.03 ~ 1.20 RHEA`（两位小数）；任一端缺失返回 null。 */
export function formatRateRange(minRate: unknown, maxRate: unknown, symbol: unknown): string | null {
  const lo = toRate(minRate);
  const hi = toRate(maxRate);
  if (lo === null || hi === null) return null;
  const suffix = symbol ? ` ${String(symbol)}` : '';
  return `${lo.toFixed(2)} ~ ${hi.toFixed(2)}${suffix}`;
}
