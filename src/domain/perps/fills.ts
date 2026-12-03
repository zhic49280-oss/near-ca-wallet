// Domain 层 · Perps 成交历史聚合（旧 162 底部 fills 列表与后续 Preact 共用）
// 依赖规则：不依赖 UI / State / Chains / Infra；币对展示文案由调用方用 coin 再格式化。
// 失败/缺失的字段保持 null（UI 显示 --），脏数据绝不补 0。

/** 归一后的成交（原始字段原样保留）。 */
export interface PerpFill {
  coin: string;
  side: string;
  sz: number;
  px: number;
  notionalUsd: number;
  fee: number | null;
  closedPnl: number | null;
  time: number | null;
  [field: string]: unknown;
}

/** 按币种聚合的成交小计。 */
export interface PerpFillGroup {
  coin: string;
  count: number;
  notionalUsd: number | null;
  feeUsd: number | null;
  realizedPnl: number | null;
}

/** 成交历史聚合结果。 */
export interface PerpFillsAggregate {
  items: PerpFill[];
  count: number;
  totals: {
    size: number | null;
    notionalUsd: number | null;
    feeUsd: number | null;
    realizedPnl: number | null;
  };
  byCoin: PerpFillGroup[];
}

type PerpFillSumKey = 'sz' | 'notionalUsd' | 'fee' | 'closedPnl';

function toFiniteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * 单条成交归一：交易所原始字段原样保留，额外补数值化字段。
 * sz / px 非正或非数字视为无效成交（返回 null，不计入聚合）。
 */
export function normalizePerpFill(fill: unknown = null): PerpFill | null {
  const f = fill && typeof fill === 'object' ? (fill as Record<string, unknown>) : null;
  if (!f) return null;
  const sz = toFiniteOrNull(f.sz);
  const px = toFiniteOrNull(f.px);
  if (!(sz !== null && sz > 0) || !(px !== null && px > 0)) return null;
  return {
    ...f,
    coin: String(f.coin || ''),
    side: String(f.side || '').toUpperCase(),
    sz,
    px,
    notionalUsd: sz * px,
    fee: toFiniteOrNull(f.fee),
    closedPnl: toFiniteOrNull(f.closedPnl),
    time: toFiniteOrNull(f.time)
  };
}

/**
 * 成交历史聚合：保留原始顺序（交易所已按时间倒序返回），只截取前 limit 条。
 * 合计口径：全部有效成交（不只当前页）；任一条缺该字段则合计为 null，避免把未知当 0。
 */
export function aggregatePerpFills({ fills = [], limit = 20 }: {
  fills?: unknown;
  limit?: number;
} = {}): PerpFillsAggregate {
  const list: PerpFill[] = (Array.isArray(fills) ? fills : [])
    .map((row) => normalizePerpFill(row))
    .filter((row): row is PerpFill => Boolean(row));
  const items = limit > 0 ? list.slice(0, limit) : list;
  const sumField = (rows: PerpFill[], key: PerpFillSumKey): number | null => (
    rows.length > 0 && rows.every((row) => row[key] !== null)
      ? rows.reduce((sum, row) => sum + (row[key] as number), 0)
      : null
  );

  const byCoinMap = new Map<string, { coin: string; fills: PerpFill[] }>();
  for (const fill of list) {
    const group = byCoinMap.get(fill.coin) || { coin: fill.coin, fills: [] };
    group.fills.push(fill);
    byCoinMap.set(fill.coin, group);
  }

  return {
    items,
    count: list.length,
    totals: {
      size: sumField(list, 'sz'),
      notionalUsd: sumField(list, 'notionalUsd'),
      feeUsd: sumField(list, 'fee'),
      realizedPnl: sumField(list, 'closedPnl')
    },
    byCoin: Array.from(byCoinMap.values()).map((group) => ({
      coin: group.coin,
      count: group.fills.length,
      notionalUsd: sumField(group.fills, 'notionalUsd'),
      feeUsd: sumField(group.fills, 'fee'),
      realizedPnl: sumField(group.fills, 'closedPnl')
    }))
  };
}
