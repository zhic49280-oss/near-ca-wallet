// Domain 层 · 矿工 / 单机深度遥测整形（纯函数 + 一次可注入的池配置回退）。
// 输入是 Chains 抓到的原始 payload，输出形状与旧 src/mining-pro.js 逐字段一致。
// 依赖规则：不 import Chains / Infra；阈值回退所需的矿池统计通过 loadPoolStats 注入。

import {
  buildExplorerTxUrl,
  computePayoutProgressPct,
  computeShareAcceptRate,
  formatHashrate,
  grainsToPrl,
  normalizeHeroHashrateHps,
  normalizePayoutStatus,
  normalizeTimestampIso,
  toPositiveOrZeroNumber
} from './format.mjs';
import { GRAINS_PER_PRL, HERO_ONLINE_GRACE_SEC } from './constants.mjs';
import { poolConfigCache, primeHeroPoolConfig } from './pool-config.mjs';
import { extractKryptexDataFromHtml } from './telemetry.mjs';

// ======================== Kryptex ========================

export function mapKryptexWorker(w) {
  const h30m = toPositiveOrZeroNumber(w.avg_hashrate_30m ?? w.hashrate);
  const h3h = toPositiveOrZeroNumber(w.avg_hashrate_3h);
  const h24h = toPositiveOrZeroNumber(w.avg_hashrate_24h);
  const validShares = toPositiveOrZeroNumber(w.valid);
  const staleShares = toPositiveOrZeroNumber(w.stale) || 0;
  const invalidShares = toPositiveOrZeroNumber(w.invalid) || 0;
  const hasRejectInfo = w.stale !== undefined || w.invalid !== undefined;
  const status = String(w.status || '').toLowerCase() === 'online' ? 'online' : 'offline';

  return {
    name: String(w.worker || w.name || 'worker'),
    status,
    hashrate30m: h30m,
    hashrate30mFormatted: formatHashrate(h30m),
    hashrate3h: h3h,
    hashrate3hFormatted: formatHashrate(h3h),
    hashrate24h: h24h,
    hashrate24hFormatted: formatHashrate(h24h),
    lastShareTime: normalizeTimestampIso(w.last_share ?? w.last_active),
    validShares,
    rejectedShares: hasRejectInfo ? staleShares + invalidShares : null,
    softwareAgent: w.agent ? String(w.agent) : null
  };
}

export function mapKryptexPayout(p) {
  const txid = p.txid ? String(p.txid) : '';
  const amountPrl = toPositiveOrZeroNumber(p.amount ?? p.received);
  return {
    txid,
    amountPrl,
    timestamp: normalizeTimestampIso(p.date ?? p.timestamp),
    status: normalizePayoutStatus(p.status),
    explorerUrl: buildExplorerTxUrl(txid)
  };
}

function firstArray(...candidates) {
  for (let i = 0; i < candidates.length; i++) {
    if (Array.isArray(candidates[i])) return candidates[i];
  }
  return [];
}

/**
 * Kryptex 原始资源 → 统一矿工遥测；完全无数据（REST 与 SSR 都空）返回 null。
 * @param {{balData?:object,workersData?:object,payoutsData?:object,extraPayouts?:Array,ssrHtml?:string}} raw
 * @param {{ config?: object }} [options]
 */
export function buildKryptexMinerTelemetry(raw = {}, options = {}) {
  const config = options.config || poolConfigCache;
  const { balData, workersData, payoutsData, extraPayouts, ssrHtml } = raw;
  const ssrData = ssrHtml ? extractKryptexDataFromHtml(ssrHtml) : null;

  if (!balData && !workersData && !payoutsData && !ssrData) {
    return null;
  }

  const effectiveBalance =
    balData ||
    (ssrData && ssrData.balance) ||
    null;

  const rawWorkers = firstArray(
    workersData && workersData.results,
    workersData,
    ssrData && ssrData.workers
  );

  let rawPayouts = firstArray(
    payoutsData && payoutsData.results,
    payoutsData,
    ssrData && ssrData.payouts
  );
  if (Array.isArray(extraPayouts) && extraPayouts.length > 0) {
    rawPayouts = rawPayouts.concat(extraPayouts);
  }

  const workers = rawWorkers.map(mapKryptexWorker);
  const payoutHistory = rawPayouts.map(mapKryptexPayout);

  const unpaidBalancePrl = toPositiveOrZeroNumber(effectiveBalance && effectiveBalance.total);
  let payoutThresholdPrl = toPositiveOrZeroNumber(effectiveBalance && effectiveBalance.threshold);
  if ((payoutThresholdPrl === null || payoutThresholdPrl === 0) && config.kryptexThresholdPrl !== null) {
    payoutThresholdPrl = config.kryptexThresholdPrl;
  } else if (payoutThresholdPrl === 0) {
    payoutThresholdPrl = null;
  }

  let totalPaidPrl = null;
  if (payoutsData || (ssrData && Array.isArray(ssrData.payouts) && ssrData.payouts.length > 0)) {
    let paidSum = 0;
    for (let i = 0; i < payoutHistory.length; i++) {
      if (payoutHistory[i].amountPrl !== null) paidSum += payoutHistory[i].amountPrl;
    }
    totalPaidPrl = Number(paidSum.toFixed(8));
  }

  let hashrateCurrent = null;
  let hashrateAvg3h = null;
  let hashrateAvg24h = null;

  if (workers.length > 0) {
    let sum30m = 0;
    let has30m = false;
    let sum3h = 0;
    let has3h = false;
    let sum24h = 0;
    let has24h = false;
    for (let i = 0; i < workers.length; i++) {
      if (workers[i].hashrate30m !== null) { sum30m += workers[i].hashrate30m; has30m = true; }
      if (workers[i].hashrate3h !== null) { sum3h += workers[i].hashrate3h; has3h = true; }
      if (workers[i].hashrate24h !== null) { sum24h += workers[i].hashrate24h; has24h = true; }
    }
    if (hashrateCurrent === null && has30m) hashrateCurrent = sum30m;
    if (hashrateAvg3h === null && has3h) hashrateAvg3h = sum3h;
    if (hashrateAvg24h === null && has24h) hashrateAvg24h = sum24h;
  }

  let sharesValid = null;
  let sharesInvalid = null;
  if (workers.length > 0) {
    let vSum = 0;
    let hasV = false;
    let iSum = 0;
    let hasI = false;
    for (let i = 0; i < workers.length; i++) {
      if (workers[i].validShares !== null) { vSum += workers[i].validShares; hasV = true; }
      if (workers[i].rejectedShares !== null) { iSum += workers[i].rejectedShares; hasI = true; }
    }
    if (sharesValid === null && hasV) sharesValid = vSum;
    if (sharesInvalid === null && hasI) sharesInvalid = iSum;
  }

  const lastActiveNum = toPositiveOrZeroNumber(effectiveBalance && effectiveBalance.last_active) || 0;
  const hasActivity =
    workers.length > 0 ||
    (unpaidBalancePrl !== null && unpaidBalancePrl > 0) ||
    payoutHistory.length > 0 ||
    lastActiveNum > 0;

  return {
    poolSource: 'kryptex',
    hasActivity,
    hashrateCurrent,
    hashrateAvg3h,
    hashrateAvg24h,
    unpaidBalancePrl,
    totalPaidPrl,
    payoutThresholdPrl,
    sharesValid,
    sharesInvalid,
    workers,
    payoutHistory
  };
}

// ======================== HeroMiners ========================

export function parseHeroPayments(rawPayments) {
  if (!Array.isArray(rawPayments) || rawPayments.length === 0) return [];
  const list = [];
  for (let i = 0; i < rawPayments.length; i++) {
    const item = rawPayments[i];
    if (typeof item === 'string' && item.includes(':')) {
      const parts = item.split(':');
      const txid = parts[0] || '';
      const amountPrl = grainsToPrl(parts[1]);
      const tsRaw = rawPayments[i + 1];
      const timestamp = normalizeTimestampIso(tsRaw);
      list.push({
        txid,
        amountPrl,
        timestamp,
        status: 'confirmed',
        explorerUrl: buildExplorerTxUrl(txid)
      });
      i += 1; // skip paired timestamp element
    } else if (item && typeof item === 'object') {
      const txid = item.txid || item.hash || '';
      const amountPrl = item.amountPrl !== undefined
        ? toPositiveOrZeroNumber(item.amountPrl)
        : (item.amount !== undefined ? grainsToPrl(item.amount) : null);
      list.push({
        txid: String(txid),
        amountPrl,
        timestamp: normalizeTimestampIso(item.timestamp ?? item.time),
        status: normalizePayoutStatus(item.status || 'confirmed'),
        explorerUrl: buildExplorerTxUrl(txid)
      });
    }
  }
  return list;
}

export function mapHeroWorker(w, nowSec) {
  const h30m = (w.realHashrate !== undefined && w.realHashrate !== null)
    ? toPositiveOrZeroNumber(w.realHashrate)
    : normalizeHeroHashrateHps(w.hashrate);
  const h3h = normalizeHeroHashrateHps(w.hashrate_3h ?? w.hashrate_6h ?? w.hashrate_1h);
  const h24h = normalizeHeroHashrateHps(w.hashrate_24h);
  const lastShareSec = toPositiveOrZeroNumber(w.lastShare);
  const isRecent = lastShareSec !== null &&
    (nowSec - (lastShareSec >= 1e12 ? lastShareSec / 1000 : lastShareSec)) <= HERO_ONLINE_GRACE_SEC;
  const isOnline = (h30m !== null && h30m > 0) || isRecent;

  const validShares = toPositiveOrZeroNumber(w.shares_good);
  const invalidCount = toPositiveOrZeroNumber(w.shares_invalid) || 0;
  const staleCount = toPositiveOrZeroNumber(w.shares_stale) || 0;
  const hasRejectInfo = w.shares_invalid !== undefined || w.shares_stale !== undefined;

  return {
    name: String(w.name || w.worker || 'worker'),
    status: isOnline ? 'online' : 'offline',
    hashrate30m: h30m,
    hashrate30mFormatted: formatHashrate(h30m),
    hashrate3h: h3h,
    hashrate3hFormatted: formatHashrate(h3h),
    hashrate24h: h24h,
    hashrate24hFormatted: formatHashrate(h24h),
    lastShareTime: normalizeTimestampIso(w.lastShare),
    validShares,
    rejectedShares: hasRejectInfo ? invalidCount + staleCount : null,
    softwareAgent: w.agent ? String(w.agent) : null
  };
}

/**
 * HeroMiners `/stats_address` payload → 统一矿工遥测。
 * 阈值缺失时按旧逻辑回退到矿池 config（loadPoolStats 注入，避免 Domain 发请求）。
 * @param {{ok:boolean,data:any}} res
 * @param {{ config?: object, nowSec?: number, loadPoolStats?: Function }} [options]
 */
export async function buildHeroMinersMinerTelemetry(res, options = {}) {
  const config = options.config || poolConfigCache;
  const nowSec = Number.isFinite(options.nowSec) ? options.nowSec : Math.floor(Date.now() / 1000);
  if (!res || !res.ok || !res.data || res.data.error) return null;

  const data = res.data;
  const stats = data.stats || {};
  const workers = Array.isArray(data.workers)
    ? data.workers.filter(Boolean).map((w) => mapHeroWorker(w, nowSec))
    : [];
  const payoutHistory = parseHeroPayments(data.payments);

  const hashrateCurrent = (stats.realHashrate !== undefined && stats.realHashrate !== null)
    ? toPositiveOrZeroNumber(stats.realHashrate)
    : normalizeHeroHashrateHps(stats.hashrate);
  const hashrateAvg3h = normalizeHeroHashrateHps(stats.hashrate_3h ?? stats.hashrate_6h ?? stats.hashrate_1h);
  const hashrateAvg24h = normalizeHeroHashrateHps(stats.hashrate_24h);

  const unpaidBalancePrl = grainsToPrl(stats.balance);
  const totalPaidPrl = grainsToPrl(stats.paid);

  let payoutThresholdPrl = toPositiveOrZeroNumber(stats.minPaymentThreshold);
  if (payoutThresholdPrl === 0) {
    payoutThresholdPrl = null;
  } else if (payoutThresholdPrl !== null && payoutThresholdPrl >= 1e5) {
    payoutThresholdPrl = grainsToPrl(payoutThresholdPrl);
  }
  if (payoutThresholdPrl === null) {
    if (config.heroMinPaymentPrl === null && typeof options.loadPoolStats === 'function') {
      const poolStatsRes = await options.loadPoolStats();
      if (poolStatsRes && poolStatsRes.ok && poolStatsRes.data && poolStatsRes.data.config) {
        primeHeroPoolConfig(config, poolStatsRes.data.config, GRAINS_PER_PRL);
      }
    }
    payoutThresholdPrl = config.heroMinPaymentPrl;
  }

  const sharesValid = toPositiveOrZeroNumber(stats.shares_good);
  const invalidCount = toPositiveOrZeroNumber(stats.shares_invalid);
  const staleCount = toPositiveOrZeroNumber(stats.shares_stale);
  const sharesInvalid = (invalidCount !== null || staleCount !== null)
    ? (invalidCount || 0) + (staleCount || 0)
    : null;

  const hasActivity =
    workers.length > 0 ||
    (unpaidBalancePrl !== null && unpaidBalancePrl > 0) ||
    (totalPaidPrl !== null && totalPaidPrl > 0) ||
    (hashrateCurrent !== null && hashrateCurrent > 0) ||
    (sharesValid !== null && sharesValid > 0) ||
    payoutHistory.length > 0;

  return {
    poolSource: 'herominers',
    hasActivity,
    hashrateCurrent,
    hashrateAvg3h,
    hashrateAvg24h,
    unpaidBalancePrl,
    totalPaidPrl,
    payoutThresholdPrl,
    sharesValid,
    sharesInvalid,
    workers,
    payoutHistory
  };
}

// ======================== prlscan 链上 ========================

/** prlscan 地址 + 交易 payload → 链上余额 / 累计转入 / 转入记录。 */
export function buildOnChainMinerData({ addrRes, txsRes } = {}) {
  let onChainBalancePrl = null;
  let totalReceivedPrl = null;
  if (addrRes && addrRes.ok && addrRes.data) {
    onChainBalancePrl = grainsToPrl(addrRes.data.balance_grains);
    totalReceivedPrl = grainsToPrl(addrRes.data.received_grains);
  } else if (addrRes && addrRes.status === 404) {
    onChainBalancePrl = 0;
    totalReceivedPrl = 0;
  }

  const rawTxs = txsRes && txsRes.ok && txsRes.data
    ? (Array.isArray(txsRes.data) ? txsRes.data : (Array.isArray(txsRes.data.items) ? txsRes.data.items : []))
    : [];

  const incomingTxs = rawTxs
    .filter((tx) => tx && typeof tx === 'object' && Number(tx.delta_grains) > 0)
    .map((tx) => {
      const txid = tx.txid ? String(tx.txid) : '';
      return {
        txid,
        amountPrl: grainsToPrl(tx.delta_grains),
        timestamp: normalizeTimestampIso(tx.time),
        status: normalizePayoutStatus(tx.status || 'confirmed'),
        explorerUrl: buildExplorerTxUrl(txid)
      };
    });

  return {
    onChainBalancePrl,
    totalReceivedPrl,
    incomingTxs
  };
}

// ======================== 自动矿池选择 / 统一视图 ========================

/** 矿池候选打分：有活动才参与比较，在线矿机 > 算力 > 待结算 > 有打款记录。 */
export function scorePoolCandidate(candidate) {
  if (!candidate || !candidate.hasActivity) return -1;
  let score = 0;
  const onlineCount = candidate.workers.filter((w) => w.status === 'online').length;
  if (onlineCount > 0) score += 10000 + onlineCount * 100;
  if (candidate.hashrateCurrent && candidate.hashrateCurrent > 0) score += 1000;
  if (candidate.unpaidBalancePrl && candidate.unpaidBalancePrl > 0) score += 100;
  if (candidate.payoutHistory.length > 0) score += 10;
  return score;
}

/**
 * 合并矿池遥测与链上数据成 UI 视图模型（auto 模式绝不把普通链上转入当矿池打款）。
 */
export function buildUnifiedMinerTelemetry(cleanAddr, poolData, onChainData, requestedPoolKey = 'auto') {
  const workers = poolData && Array.isArray(poolData.workers) ? poolData.workers : [];
  const workersOnlineCount = workers.filter((w) => w.status === 'online').length;
  const workersOfflineCount = workers.filter((w) => w.status !== 'online').length;

  const hashrateCurrent = poolData ? poolData.hashrateCurrent : null;
  const hashrateAvg3h = poolData ? poolData.hashrateAvg3h : null;
  const hashrateAvg24h = poolData ? poolData.hashrateAvg24h : null;

  const unpaidBalancePrl = poolData ? poolData.unpaidBalancePrl : null;
  const payoutThresholdPrl = poolData ? poolData.payoutThresholdPrl : null;
  const payoutProgressPct = computePayoutProgressPct(unpaidBalancePrl, payoutThresholdPrl);

  const sharesValid = poolData ? poolData.sharesValid : null;
  const sharesInvalid = poolData ? poolData.sharesInvalid : null;
  const shareAcceptRatePct = computeShareAcceptRate(sharesValid, sharesInvalid);

  const isOnChainMode = String(requestedPoolKey || '').trim().toLowerCase() === 'onchain';
  const poolSource = poolData
    ? poolData.poolSource
    : (isOnChainMode ? 'onchain' : 'none');
  const totalPaidPrl = poolData
    ? poolData.totalPaidPrl
    : (isOnChainMode && onChainData ? onChainData.totalReceivedPrl : null);

  let payoutHistory = [];
  if (poolData && Array.isArray(poolData.payoutHistory) && poolData.payoutHistory.length > 0) {
    payoutHistory = poolData.payoutHistory;
  } else if (isOnChainMode && onChainData && Array.isArray(onChainData.incomingTxs)) {
    payoutHistory = onChainData.incomingTxs;
  }

  return {
    address: cleanAddr,
    poolSource,
    onChainBalancePrl: onChainData ? onChainData.onChainBalancePrl : null,
    hashrateCurrent,
    hashrateCurrentFormatted: formatHashrate(hashrateCurrent),
    hashrateAvg3h,
    hashrateAvg3hFormatted: formatHashrate(hashrateAvg3h),
    hashrateAvg24h,
    hashrateAvg24hFormatted: formatHashrate(hashrateAvg24h),
    unpaidBalancePrl,
    totalPaidPrl,
    payoutThresholdPrl,
    payoutProgressPct,
    sharesValid,
    sharesInvalid,
    shareAcceptRatePct,
    workersOnlineCount,
    workersOfflineCount,
    workers,
    payoutHistory
  };
}
