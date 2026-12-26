// Domain 层 · 挖矿数值/时间/文案口径（纯函数，唯一实现）。
// 口径与旧 src/mining-pro.js 逐字一致：上游缺值一律 null / '--'，绝不回填 0 或假收益。
// 依赖规则：只依赖同层 constants 与 Domain 的金额换算，不依赖 UI / Chains / Infra。

import { toBaseUnits as decimalToBaseUnits } from '../amounts/base-units.ts';
import {
  GRAINS_PER_PRL,
  HERO_HASHRATE_SCALE,
  HERO_DIFFICULTY_SCALE,
  HERO_ONLINE_GRACE_SEC,
  PRLSCAN_TX_EXPLORER_BASE
} from './constants.ts';

/** HeroMiners 算力历史点。 */
export interface HeroNetworkHistoryPoint {
  timestamp: number;
  time: string;
  hashrateHps: number;
  hashrateEh: number;
}

/** 有限数字或 null（null / undefined / '' / NaN / Infinity → null）。 */
export function toFiniteNumberOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

/** 非负有限数字或 null（负数视为缺失，不回填 0）。 */
export function toPositiveOrZeroNumber(val: unknown): number | null {
  const num = toFiniteNumberOrNull(val);
  return num !== null && num >= 0 ? num : null;
}

/** grains（1e8 最小单位）→ PRL，保留 8 位小数；无法解析返回 null。 */
export function grainsToPrl(grains: unknown): number | null {
  const num = toFiniteNumberOrNull(grains);
  if (num === null) return null;
  return Number((num / GRAINS_PER_PRL).toFixed(8));
}

/**
 * 把秒 / 毫秒 / ISO 字符串统一成 ISO 时间；0、空串、非法值返回 null。
 * 数值 >= 1e12 视为毫秒，否则视为秒。
 */
export function normalizeTimestampIso(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '' || raw === 0 || raw === '0') return null;
  if (typeof raw === 'string' && !/^\d+(\.\d+)?$/.test(raw.trim())) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const ms = num >= 1e12 ? num : num * 1000;
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/**
 * HeroMiners 上报算力 → 真实 H/s。
 * 小于 1e11 的值按 2^-32 缩放还原；>= 1e11 视为已经是 H/s（旧口径，防止把 mock 大数再乘）。
 * 0 保持 0（表示确实没算力），非法/负数返回 null。
 */
export function normalizeHeroHashrateHps(rawVal: unknown): number | null {
  const num = toPositiveOrZeroNumber(rawVal);
  if (num === null) return null;
  if (num === 0) return 0;
  return num < 1e11 ? num * HERO_HASHRATE_SCALE : num;
}

/** 原始 H/s → H/s / KH/s / MH/s / GH/s / TH/s / PH/s / EH/s；缺值返回 '--'。 */
export function formatHashrate(hps: unknown): string {
  if (hps === null || hps === undefined || hps === '') return '--';
  const num = Number(hps);
  if (!Number.isFinite(num) || num < 0) return '--';

  const units = [
    { threshold: 1e18, label: 'EH/s' },
    { threshold: 1e15, label: 'PH/s' },
    { threshold: 1e12, label: 'TH/s' },
    { threshold: 1e9, label: 'GH/s' },
    { threshold: 1e6, label: 'MH/s' },
    { threshold: 1e3, label: 'KH/s' }
  ];
  for (let i = 0; i < units.length; i++) {
    if (num >= units[i].threshold) {
      return `${(num / units[i].threshold).toFixed(2)} ${units[i].label}`;
    }
  }
  return `${num.toFixed(2)} H/s`;
}

/**
 * PRL 十进制金额 → grains 整数字符串。
 * 先按旧实现的严格格式把关（只接受十进制或科学计数法，非法/<=0 返回 '0'），
 * 再交给 Domain 唯一的十进制→最小单位实现，保证与全仓金额口径一致。
 */
export function miningToBaseUnits(amountInput: unknown, decimals: number): string {
  let raw = String(amountInput === null || amountInput === undefined ? '' : amountInput).trim();
  if (/^\d+(\.\d+)?[eE][+-]?\d+$/.test(raw)) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return '0';
    raw = num.toFixed(decimals);
  }
  if (!/^\d+(\.\d+)?$/.test(raw)) return '0';
  return decimalToBaseUnits(raw, decimals);
}

/** 打款进度百分比（0~100，2 位小数）；缺阈值/非正阈值返回 null。 */
export function computePayoutProgressPct(unpaidPrl: number | null, thresholdPrl: number | null): number | null {
  if (unpaidPrl === null || thresholdPrl === null || thresholdPrl <= 0) return null;
  const pct = (unpaidPrl / thresholdPrl) * 100;
  if (!Number.isFinite(pct)) return null;
  return Number(Math.min(100, Math.max(0, pct)).toFixed(2));
}

/** 份额接受率（%）；任一缺失或总数 <= 0 返回 null。 */
export function computeShareAcceptRate(valid: number | null, invalid: number | null): number | null {
  if (valid === null || invalid === null) return null;
  const total = valid + invalid;
  if (!Number.isFinite(total) || total <= 0) return null;
  return Number(((valid / total) * 100).toFixed(2));
}

/** 打款状态归一：finished/completed/confirmed/paid → confirmed；pending 系 → pending；其余原样小写。 */
export function normalizePayoutStatus(status: unknown): string {
  if (!status) return 'confirmed';
  const s = String(status).trim().toLowerCase();
  if (s === 'finished' || s === 'completed' || s === 'confirmed' || s === 'paid') return 'confirmed';
  if (s === 'pending' || s === 'processing' || s === 'unconfirmed') return 'pending';
  return s;
}

/** prlscan 交易浏览器链接；缺 txid 返回 null。 */
export function buildExplorerTxUrl(txid: unknown): string | null {
  return txid ? `${PRLSCAN_TX_EXPLORER_BASE}${encodeURIComponent(txid as string)}` : null;
}

/** 区块条目（只读 time）。 */
export interface BlockItemLike {
  time?: unknown;
  [field: string]: unknown;
}

/** 区块平均出块时间（秒，四舍五入）；少于 2 块或时间倒挂返回 null。 */
export function computeAvgBlockTimeSec(blockItems: unknown): number | null {
  if (!Array.isArray(blockItems) || blockItems.length < 2) return null;
  const items: BlockItemLike[] = blockItems;
  const newestMs = Date.parse(String(items[0] && items[0].time));
  const oldestMs = Date.parse(String(items[items.length - 1] && items[items.length - 1].time));
  if (!Number.isFinite(newestMs) || !Number.isFinite(oldestMs) || newestMs <= oldestMs) {
    return null;
  }
  const avgSec = (newestMs - oldestMs) / 1000 / (items.length - 1);
  if (!Number.isFinite(avgSec) || avgSec <= 0 || avgSec >= 86400) return null;
  return Math.round(avgSec);
}

/** HeroMiners 网络算力历史 → 最多 24 个点（UTC HH:mm）；非法点跳过。 */
export function parseHeroNetworkHistory(charts: { network_hashrate?: unknown } | null | undefined): HeroNetworkHistoryPoint[] {
  const raw: unknown[] = charts && Array.isArray(charts.network_hashrate) ? charts.network_hashrate : [];
  if (raw.length === 0) return [];
  const step = Math.max(1, Math.floor(raw.length / 24));
  const points: HeroNetworkHistoryPoint[] = [];
  for (let i = 0; i < raw.length; i += step) {
    const pt = raw[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const tsNum = Number(pt[0]);
    const scaledVal = Number(pt[1]);
    if (!Number.isFinite(tsNum) || !Number.isFinite(scaledVal) || scaledVal <= 0) continue;
    const hps = scaledVal * HERO_HASHRATE_SCALE;
    const ms = tsNum >= 1e12 ? tsNum : tsNum * 1000;
    const d = new Date(ms);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    points.push({
      timestamp: ms,
      time: `${hh}:${mm}`,
      hashrateHps: hps,
      hashrateEh: Number((hps / 1e18).toFixed(2))
    });
  }
  return points;
}

/** HeroMiners 难度（2^16 缩放）→ 网络难度；0/缺失返回 null。 */
export function normalizeHeroDifficulty(rawDifficulty: unknown): number | null {
  const raw = toPositiveOrZeroNumber(rawDifficulty);
  if (raw === null || raw <= 0) return null;
  return raw / HERO_DIFFICULTY_SCALE;
}

export { GRAINS_PER_PRL, HERO_HASHRATE_SCALE, HERO_DIFFICULTY_SCALE, HERO_ONLINE_GRACE_SEC };

/** 兼容别名：toBaseUnits（语义名 miningToBaseUnits）。 */
export { miningToBaseUnits as toBaseUnits };
