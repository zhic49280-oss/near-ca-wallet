// Domain 层 · Perps 资金费率与结算时间（纯计算）
// 依赖规则：不依赖 UI / State / Chains / Infra；结算周期与显示精度由调用方传入。

export const HL_FUNDING_INTERVAL_MS = 3_600_000;

/** 下次结算时间与倒计时。 */
export interface PerpFundingSettlementView {
  nextAt: number | null;
  remainingMs: number | null;
  remainingSec: number | null;
  label: string;
}

/** 资金页 open 目标（withdraw → tab null）。 */
export interface PerpFundingOpenTarget {
  mode: 'deposit' | 'withdraw';
  tab: 'oneclick' | 'arbitrum' | null;
}

/** 资金 sheet 显隐模型。 */
export interface PerpFundingSheetVisibility {
  mode: 'deposit' | 'withdraw';
  tab: 'oneclick' | 'arbitrum';
  hidden: {
    modeDeposit: boolean;
    modeWithdraw: boolean;
    oneclickPanel: boolean;
    arbitrumPanel: boolean;
    oneclickEmpty: boolean;
    oneclickForm: boolean;
    spotBanner: boolean;
  };
}

/** 1Click 充值状态分类。 */
export interface PerpDepositStatusClass {
  kind: 'unknown' | 'success' | 'failure' | 'processing' | 'pending';
  terminal: boolean;
  refreshBalances: boolean;
  notify: boolean;
}

/** 金额输入解析。 */
export interface PerpAmountInput {
  text: string;
  amount: number;
  exact: string | number;
}

/** Max 按钮取值。 */
export interface PerpMaxAmount {
  value: number;
  text: string;
}

/**
 * 下次结算时间（按 epoch 对齐的固定周期）。
 * intervalMs 缺省 1 小时（Hyperliquid 逐时结算）；8 小时周期同样按 epoch 0 点对齐。
 */
export function resolveNextFundingSettlement({ now = Date.now(), intervalMs = HL_FUNDING_INTERVAL_MS }: {
  now?: number;
  intervalMs?: number;
} = {}): PerpFundingSettlementView {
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
export function formatFundingCountdown(remainingMs: unknown): string {
  const ms = Number(remainingMs);
  if (!Number.isFinite(ms) || ms < 0) return '--';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** 资金费率展示（小数 → 百分比字符串），无效值显示 --。 */
export function formatFundingRate(rate: unknown, digits = 4): string {
  const n = Number(rate);
  const dec = Number.isFinite(Number(digits)) ? Math.max(0, Math.min(8, Math.floor(Number(digits)))) : 4;
  if (rate === null || rate === undefined || !Number.isFinite(n)) return '--';
  return `${(n * 100).toFixed(dec)}%`;
}

/** 资金费率符号语义：正费率多头付空头，负费率空头付多头。 */
export function describeFundingPayer(rate: unknown): 'long_pays_short' | 'short_pays_long' | 'flat' | null {
  const n = Number(rate);
  if (rate === null || rate === undefined || !Number.isFinite(n)) return null;
  if (n > 0) return 'long_pays_short';
  if (n < 0) return 'short_pays_long';
  return 'flat';
}

/** 资金 sheet 打开参数归一化：withdraw/transfer → 提现，arbitrum → Arbitrum 直充，其余一键充值。 */
export function resolvePerpFundingOpenTarget(modeOrTab: unknown = 'deposit'): PerpFundingOpenTarget {
  const raw = String(modeOrTab === null || modeOrTab === undefined ? 'deposit' : modeOrTab);
  if (raw === 'withdraw' || raw === 'transfer') return { mode: 'withdraw', tab: null };
  return { mode: 'deposit', tab: raw === 'arbitrum' ? 'arbitrum' : 'oneclick' };
}

/**
 * 资金 sheet 显隐模型：所有 hidden 判定集中在这里，旧分片只负责写 classList.textContent。
 * spotUsd < 0.01 显示「现货划转」横幅，与旧实现一致。
 */
export function resolvePerpFundingSheetView({ mode = 'deposit', tab = 'oneclick', entriesCount = 0, spotUsd = 0 }: {
  mode?: unknown;
  tab?: unknown;
  entriesCount?: unknown;
  spotUsd?: unknown;
} = {}): PerpFundingSheetVisibility {
  const m = mode === 'withdraw' ? 'withdraw' : 'deposit';
  const t = tab === 'arbitrum' ? 'arbitrum' : 'oneclick';
  const entries = Number(entriesCount) || 0;
  const spot = Number(spotUsd) || 0;
  return {
    mode: m,
    tab: t,
    hidden: {
      modeDeposit: m !== 'deposit',
      modeWithdraw: m !== 'withdraw',
      oneclickPanel: t !== 'oneclick',
      arbitrumPanel: t !== 'arbitrum',
      oneclickEmpty: entries > 0,
      oneclickForm: entries === 0,
      spotBanner: spot < 0.01
    }
  };
}

/**
 * 1Click 跨链充值状态分类：success / failure / processing / pending / unknown。
 * terminal 表示该状态不再继续轮询；refreshBalances 只在真正到账时为 true。
 */
export function classifyPerpDepositStatus(status: unknown): PerpDepositStatusClass {
  const s = String(status === null || status === undefined ? '' : status).toUpperCase();
  if (!s) return { kind: 'unknown', terminal: false, refreshBalances: false, notify: false };
  if (s === 'SUCCESS') return { kind: 'success', terminal: true, refreshBalances: true, notify: true };
  if (s === 'FAILED' || s === 'REFUNDED' || s === 'INCOMPLETE_DEPOSIT') {
    return { kind: 'failure', terminal: true, refreshBalances: false, notify: true };
  }
  if (s === 'KNOWN_DEPOSIT_TX' || s === 'PROCESSING') {
    return { kind: 'processing', terminal: false, refreshBalances: false, notify: true };
  }
  return { kind: 'pending', terminal: false, refreshBalances: false, notify: false };
}

/**
 * 金额输入解析：text 为去空格原文，exact 在命中十进制字面量时保留原始字符串（避免浮点误差），
 * 否则回落数值。amount 保持 Number(text || 0) 语义（非法输入为 NaN，由上层校验拦截）。
 */
export function parsePerpAmountInput(raw: unknown): PerpAmountInput {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  const amount = Number(text || 0);
  const exact: string | number = /^\d+(\.\d+)?$/.test(text) ? text : amount;
  return { text, amount, exact };
}

/** 资金页 Max 按钮取值：向下取整到 digits 位；<=0 返回空串，绝不填入 0 冒充可用余额。 */
export function floorPerpMaxAmount(value: unknown, digits = 2): PerpMaxAmount {
  const n = Number(value);
  const decRaw = Number(digits);
  const dec = Number.isFinite(decRaw) ? Math.max(0, Math.min(8, Math.floor(decRaw))) : 2;
  if (!Number.isFinite(n) || n <= 0) return { value: 0, text: '' };
  const factor = Math.pow(10, dec);
  const floored = Math.floor(n * factor) / factor;
  return { value: floored, text: floored > 0 ? floored.toFixed(dec) : '' };
}
