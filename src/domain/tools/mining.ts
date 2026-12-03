// Domain 层 · 挖矿（Pearl / Mining Pro）收益展示整形（纯函数，唯一实现）。
//
// 归属这里：矿池 telemetry → KPI 文案 / 阈值进度 / 打款记录归一的**口径**，
// 以及「打款记录 = 矿池打款 还是 链上转入」的判定。
// 不在这里：RPC 抓取（src/chains/pearl 的挖矿网络端口 / 矿池遥测抓取层）、DOM 写入、私钥。
// 依赖规则：不得依赖 UI / Chains / Infra；双语文案由调用方注入 t(zh, en)，金额格式化由调用方注入 formatAmount。
// 不伪造数据：上游缺值一律 '--' / null，绝不回填 0 或假收益。

export const MINING_PRL_SYMBOL = 'PRL';
export const MINING_PRL_CHAIN = 'prl';
export const MINING_POOL_ONCHAIN = 'onchain';
/** 链上没有矿池数据时，KPI 只显示占位，绝不显示 0。 */
export const MINING_EMPTY_TEXT = '--';

/** 双语文案端口。 */
export type MiningTranslate = (zh: string, en?: string) => string;

/** 金额格式化端口。 */
export type MiningFormatAmount = (value: number, digits?: number) => string;

/** 统一交易记录（挖矿打款 / 链上转入）。 */
export interface MiningPayoutRecord {
  id: string;
  type: 'receive' | 'mine';
  symbol: string;
  chain: string;
  amount: number | null;
  netAmount: number | null;
  txHash: unknown;
  status: unknown;
  counterparty: string;
  title: string;
  timestamp: number | null;
}

/** 挖矿面板视图模型。 */
export interface MiningTelemetryView {
  isOnChainMode: boolean;
  hasTelemetry: boolean;
  hashrateCurrentText: string;
  hashrate3hText: string;
  hashrate24hText: string;
  unpaidText: string;
  payoutProgressPct: number;
  thresholdLabel: string;
  shareRateText: string;
  shareCountsText: string;
  payoutsTitle: string;
  workers: unknown[];
  payouts: MiningPayoutRecord[];
}

const identityT: MiningTranslate = (zh) => zh;

function asObjectOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

/** 只接受有限数字；null / undefined / '' / NaN 一律 null（不回填 0）。 */
function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** 打款记录/链上转入两种口径共用一套判定：显式 onchain 池或 telemetry.poolSource === 'onchain'。 */
export function resolveMiningMode({ poolKey = 'auto', telemetry = null }: {
  poolKey?: unknown;
  telemetry?: unknown;
} = {}): boolean {
  if (String(poolKey || '').trim().toLowerCase() === MINING_POOL_ONCHAIN) return true;
  const tel = asObjectOrNull(telemetry);
  return Boolean(tel && tel.poolSource === MINING_POOL_ONCHAIN);
}

/**
 * 单条矿池打款 → 统一交易记录（amount/netAmount 无有效金额时为 null）。
 */
export function normalizeMiningPayout({ payout = null, index = 0, isOnChainMode = false, address = '', t = identityT }: {
  payout?: unknown;
  index?: number;
  isOnChainMode?: boolean;
  address?: unknown;
  t?: MiningTranslate;
} = {}): MiningPayoutRecord {
  const p = asObjectOrNull(payout) || {};
  const tsMs = p.timestamp ? new Date(p.timestamp as string | number).getTime() : NaN;
  const tsSec = Number.isFinite(tsMs) ? Math.floor(tsMs / 1000) : null;
  const amount = toNullableNumber(p.amountPrl);
  return {
    id: `mine_${p.txid || index}`,
    type: isOnChainMode ? 'receive' : 'mine',
    symbol: MINING_PRL_SYMBOL,
    chain: MINING_PRL_CHAIN,
    amount,
    netAmount: amount,
    txHash: p.txid || '',
    status: p.status || 'confirmed',
    counterparty: (address || '') as string,
    title: isOnChainMode ? t('链上转入', 'On-Chain Transfer') : t('矿池打款', 'Pool Payout'),
    timestamp: tsSec
  };
}

/** 打款历史批量归一（顺序与上游一致，id 用 txid，缺失时退回序号）。 */
export function buildMiningPayoutHistory({ payouts = [], isOnChainMode = false, address = '', t = identityT }: {
  payouts?: unknown;
  isOnChainMode?: boolean;
  address?: unknown;
  t?: MiningTranslate;
} = {}): MiningPayoutRecord[] {
  return (Array.isArray(payouts) ? payouts : [])
    .map((payout, index) => normalizeMiningPayout({ payout, index, isOnChainMode, address, t }));
}

/**
 * telemetry → 挖矿面板视图模型。所有文案/百分比都在这里算，分片只负责写节点。
 */
export function buildMiningTelemetryView({ telemetry = null, poolKey = 'auto', t = identityT, formatAmount = null }: {
  telemetry?: unknown;
  poolKey?: unknown;
  t?: MiningTranslate;
  formatAmount?: MiningFormatAmount | null;
} = {}): MiningTelemetryView {
  const tel = asObjectOrNull(telemetry);
  const isOnChainMode = resolveMiningMode({ poolKey, telemetry: tel });
  const fmt: MiningFormatAmount = typeof formatAmount === 'function' ? formatAmount : (value) => String(value);
  const hasTelemetry = Boolean(tel);

  const unpaidPrl = tel ? toNullableNumber(tel.unpaidBalancePrl) : null;
  const thresholdPrl = tel ? toNullableNumber(tel.payoutThresholdPrl) : null;
  const progressPct = tel ? toNullableNumber(tel.payoutProgressPct) : null;
  const totalPaidPrl = tel ? toNullableNumber(tel.totalPaidPrl) : null;
  const shareRatePct = tel ? toNullableNumber(tel.shareAcceptRatePct) : null;
  const sharesValid = tel ? toNullableNumber(tel.sharesValid) : null;
  const sharesInvalid = tel ? toNullableNumber(tel.sharesInvalid) : null;

  return {
    isOnChainMode,
    hasTelemetry,
    hashrateCurrentText: (tel && (tel.hashrateCurrentFormatted as string)) || MINING_EMPTY_TEXT,
    hashrate3hText: (tel && (tel.hashrateAvg3hFormatted as string)) || MINING_EMPTY_TEXT,
    hashrate24hText: (tel && (tel.hashrateAvg24hFormatted as string)) || MINING_EMPTY_TEXT,
    unpaidText: unpaidPrl === null ? MINING_EMPTY_TEXT : `${fmt(unpaidPrl, 4)} ${MINING_PRL_SYMBOL}`,
    payoutProgressPct: progressPct === null ? 0 : progressPct,
    thresholdLabel: buildMiningThresholdLabel({ isOnChainMode, thresholdPrl, progressPct, totalPaidPrl, t }),
    shareRateText: shareRatePct === null ? MINING_EMPTY_TEXT : `${shareRatePct}%`,
    shareCountsText: sharesValid === null
      ? MINING_EMPTY_TEXT
      : `${t('有效', 'Valid')}: ${sharesValid} / ${t('无效', 'Invalid')}: ${sharesInvalid === null ? 0 : sharesInvalid}`,
    payoutsTitle: isOnChainMode ? t('链上转入记录', 'On-Chain Transfers') : t('近期打款记录', 'Recent Payouts'),
    workers: tel && Array.isArray(tel.workers) ? tel.workers : [],
    payouts: buildMiningPayoutHistory({
      payouts: tel && Array.isArray(tel.payoutHistory) ? tel.payoutHistory : [],
      isOnChainMode,
      address: (tel && tel.address) || '',
      t
    })
  };
}

/** 阈值行文案：有阈值走「阈值 + 进度」，链上模式走「链上累计转入」，否则「已支付」。 */
export function buildMiningThresholdLabel({ isOnChainMode = false, thresholdPrl = null, progressPct = null, totalPaidPrl = null, t = identityT }: {
  isOnChainMode?: boolean;
  thresholdPrl?: number | null;
  progressPct?: number | null;
  totalPaidPrl?: number | null;
  t?: MiningTranslate;
} = {}): string {
  if (thresholdPrl !== null) {
    const pct = progressPct === null ? MINING_EMPTY_TEXT : progressPct;
    return `${t('阈值', 'Threshold')}: ${thresholdPrl} ${MINING_PRL_SYMBOL} (${pct}%)`;
  }
  const paidText = totalPaidPrl === null ? MINING_EMPTY_TEXT : `${totalPaidPrl} ${MINING_PRL_SYMBOL}`;
  return isOnChainMode
    ? `${t('链上累计转入', 'On-Chain In')}: ${paidText}`
    : `${t('已支付', 'Paid')}: ${paidText}`;
}
