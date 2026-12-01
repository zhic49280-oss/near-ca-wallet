// Domain 层 · 挖矿（Pearl / Mining Pro）收益展示整形（纯函数，唯一实现）。
//
// 归属这里：矿池 telemetry → KPI 文案 / 阈值进度 / 打款记录归一的**口径**，
// 以及「打款记录 = 矿池打款 还是 链上转入」的判定。
// 不在这里：RPC 抓取（src/parts/chain-contracts 或 mining-pro.js 的抓取层）、DOM 写入、私钥。
// 依赖规则：不得依赖 UI / Chains / Infra；双语文案由调用方注入 t(zh, en)，金额格式化由调用方注入 formatAmount。
// 不伪造数据：上游缺值一律 '--' / null，绝不回填 0 或假收益。

export const MINING_PRL_SYMBOL = 'PRL';
export const MINING_PRL_CHAIN = 'prl';
export const MINING_POOL_ONCHAIN = 'onchain';
/** 链上没有矿池数据时，KPI 只显示占位，绝不显示 0。 */
export const MINING_EMPTY_TEXT = '--';

const identityT = (zh) => zh;

function asObjectOrNull(value) {
  return value && typeof value === 'object' ? value : null;
}

/** 只接受有限数字；null / undefined / '' / NaN 一律 null（不回填 0）。 */
function toNullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** 打款记录/链上转入两种口径共用一套判定：显式 onchain 池或 telemetry.poolSource === 'onchain'。 */
export function resolveMiningMode({ poolKey = 'auto', telemetry = null } = {}) {
  if (String(poolKey || '').trim().toLowerCase() === MINING_POOL_ONCHAIN) return true;
  const tel = asObjectOrNull(telemetry);
  return Boolean(tel && tel.poolSource === MINING_POOL_ONCHAIN);
}

/**
 * 单条矿池打款 → 统一交易记录（amount/netAmount 无有效金额时为 null）。
 * @param {{payout?:object,index?:number,isOnChainMode?:boolean,address?:string,t?:Function}} params
 */
export function normalizeMiningPayout({ payout = null, index = 0, isOnChainMode = false, address = '', t = identityT } = {}) {
  const p = asObjectOrNull(payout) || {};
  const tsMs = p.timestamp ? new Date(p.timestamp).getTime() : NaN;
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
    counterparty: address || '',
    title: isOnChainMode ? t('链上转入', 'On-Chain Transfer') : t('矿池打款', 'Pool Payout'),
    timestamp: tsSec
  };
}

/** 打款历史批量归一（顺序与上游一致，id 用 txid，缺失时退回序号）。 */
export function buildMiningPayoutHistory({ payouts = [], isOnChainMode = false, address = '', t = identityT } = {}) {
  return (Array.isArray(payouts) ? payouts : [])
    .map((payout, index) => normalizeMiningPayout({ payout, index, isOnChainMode, address, t }));
}

/**
 * telemetry → 挖矿面板视图模型。所有文案/百分比都在这里算，分片只负责写节点。
 * @returns {{
 *   isOnChainMode:boolean,
 *   hashrateCurrentText:string, hashrate3hText:string, hashrate24hText:string,
 *   unpaidText:string, payoutProgressPct:number, thresholdLabel:string,
 *   shareRateText:string, shareCountsText:string, payoutsTitle:string,
 *   hasTelemetry:boolean, workers:Array, payouts:Array
 * }}
 */
export function buildMiningTelemetryView({ telemetry = null, poolKey = 'auto', t = identityT, formatAmount = null } = {}) {
  const tel = asObjectOrNull(telemetry);
  const isOnChainMode = resolveMiningMode({ poolKey, telemetry: tel });
  const fmt = typeof formatAmount === 'function' ? formatAmount : (value) => String(value);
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
    hashrateCurrentText: (tel && tel.hashrateCurrentFormatted) || MINING_EMPTY_TEXT,
    hashrate3hText: (tel && tel.hashrateAvg3hFormatted) || MINING_EMPTY_TEXT,
    hashrate24hText: (tel && tel.hashrateAvg24hFormatted) || MINING_EMPTY_TEXT,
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
export function buildMiningThresholdLabel({ isOnChainMode = false, thresholdPrl = null, progressPct = null, totalPaidPrl = null, t = identityT } = {}) {
  if (thresholdPrl !== null) {
    const pct = progressPct === null ? MINING_EMPTY_TEXT : progressPct;
    return `${t('阈值', 'Threshold')}: ${thresholdPrl} ${MINING_PRL_SYMBOL} (${pct}%)`;
  }
  const paidText = totalPaidPrl === null ? MINING_EMPTY_TEXT : `${totalPaidPrl} ${MINING_PRL_SYMBOL}`;
  return isOnChainMode
    ? `${t('链上累计转入', 'On-Chain In')}: ${paidText}`
    : `${t('已支付', 'Paid')}: ${paidText}`;
}
