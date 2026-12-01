// Domain 层 · Perps 资金费率与结算时间（纯计算）
// 依赖规则：不依赖 UI / State / Chains / Infra；结算周期与显示精度由调用方传入。

export const HL_FUNDING_INTERVAL_MS = 3_600_000;

/**
 * 下次结算时间（按 epoch 对齐的固定周期）。
 * intervalMs 缺省 1 小时（Hyperliquid 逐时结算）；8 小时周期同样按 epoch 0 点对齐。
 */
export function resolveNextFundingSettlement({ now = Date.now(), intervalMs = HL_FUNDING_INTERVAL_MS } = {}) {
  const t = Number(now);
  const iv = Number(intervalMs);
  if (!Number.isFinite(t) || !Number.isFinite(iv) || iv <= 0) {
    return { nextAt: null, remainingMs: null, remainingSec: null, label: '--' };
  }
  const nextAt = (Math.floor(t / iv) + 1) * iv;
  const remainingMs = Math.max(0, nextAt - t);
  const remainingSec = Math.floor(remainingMs / 1000);
  return { nextAt, remainingMs, remainingSec, label: formatFundingCountdown(remainingMs) };
}

/** 倒计时文案：不足 1 小时 mm:ss，超过 1 小时 H:mm:ss。 */
export function formatFundingCountdown(remainingMs) {
  const ms = Number(remainingMs);
  if (!Number.isFinite(ms) || ms < 0) return '--';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** 资金费率展示（小数 → 百分比字符串），无效值显示 --。 */
export function formatFundingRate(rate, digits = 4) {
  const n = Number(rate);
  const dec = Number.isFinite(Number(digits)) ? Math.max(0, Math.min(8, Math.floor(Number(digits)))) : 4;
  if (rate === null || rate === undefined || !Number.isFinite(n)) return '--';
  return `${(n * 100).toFixed(dec)}%`;
}

/** 资金费率符号语义：正费率多头付空头，负费率空头付多头。 */
export function describeFundingPayer(rate) {
  const n = Number(rate);
  if (rate === null || rate === undefined || !Number.isFinite(n)) return null;
  if (n > 0) return 'long_pays_short';
  if (n < 0) return 'short_pays_long';
  return 'flat';
}
