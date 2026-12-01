// Domain 层 · 跨链中继（relay）状态机与对账：阶段判定、候选选择、金额/手续费对账、
// 超时与失败恢复、NEP-413 发布决策、幂等去重、订单轮询判定。全部纯函数 + 依赖注入。
// 依赖规则：不得依赖 UI / State / Infra / 具体链；签名与广播由上一层注入的端口执行，本文件不发任何请求。
// 红线：金额一律 BigInt 比较，缺失即 null；不伪造价格/汇率/成交额。

import { isSwapStatusTerminal } from './recovery.mjs';

/** EVM 原生币在 1Click/DEX 里的哨兵地址。 */
const EVM_NATIVE_SENTINEL_LOWER = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

/** 中继阶段（与 070 Smart Hub 报价的 stage.type 同名）。 */
export const RELAY_STAGE = Object.freeze({
  ORIGIN_DEX: 'ORIGIN_DEX',
  BRIDGE_IN: 'BRIDGE_IN',
  NEAR_SWAP: 'NEAR_SWAP',
  BRIDGE_OUT: 'BRIDGE_OUT',
  DEST_DEX: 'DEST_DEX'
});

/** 组合路由类型 → 阶段序列（报价缺少 stage 明细时的已知形状）。 */
const COMPOSITE_STAGE_PLAN = Object.freeze({
  PRL_TO_NEAR_REF: ['BRIDGE_IN', 'NEAR_SWAP'],
  PRL_TO_NEAR_DCL: ['BRIDGE_IN', 'NEAR_SWAP'],
  PRL_TO_EXTERNAL: ['BRIDGE_IN', 'NEAR_SWAP', 'BRIDGE_OUT'],
  EXTERNAL_TO_PRL: ['BRIDGE_IN', 'NEAR_SWAP', 'BRIDGE_OUT'],
  NEAR_TO_PRL_REF: ['NEAR_SWAP', 'BRIDGE_OUT'],
  CROSS_CHAIN_TO_SOL_DEX: ['BRIDGE_IN', 'DEST_DEX'],
  CROSS_CHAIN_TO_EVM_DEX: ['BRIDGE_IN', 'DEST_DEX'],
  CROSS_CHAIN_TO_ARC_MAINNET: ['BRIDGE_IN', 'BRIDGE_OUT'],
  EVM_TO_ARC_MAINNET: ['BRIDGE_IN', 'BRIDGE_OUT'],
  SOL_DEX_TO_CROSS_CHAIN: ['ORIGIN_DEX', 'BRIDGE_OUT']
});

/** 只交付到“自己钱包”的自成交路由（第三方收款时必须排除）。 */
const SELF_ONLY_COMPOSITES = new Set([
  'PRL_TO_NEAR_REF', 'PRL_TO_NEAR_DCL', 'NEAR_TO_PRL_REF', 'CROSS_CHAIN_TO_SOL_DEX', 'CROSS_CHAIN_TO_EVM_DEX'
]);

/** 需要消耗 NEAR Gas 才能完成的路由。 */
const NEAR_GAS_COMPOSITES = new Set([
  'PRL_TO_EXTERNAL', 'EXTERNAL_TO_PRL', 'PRL_TO_NEAR_REF', 'PRL_TO_NEAR_DCL', 'NEAR_TO_PRL_REF'
]);

function toBig(value) {
  if (value === null || value === undefined || value === '') return null;
  try {
    return BigInt(typeof value === 'bigint' ? value : String(value));
  } catch (_) {
    return null;
  }
}

function positiveBig(value) {
  const big = toBig(value);
  return big !== null && big > 0n ? big : null;
}

/** 报价 → 阶段类型序列。优先用报价自带 stages，其次按 compositeType 的已知形状推导。 */
export function classifyRelayStages(quote) {
  if (!quote || typeof quote !== 'object') return [];
  const stages = Array.isArray(quote.stages) ? quote.stages : [];
  const fromStages = stages
    .map((stage) => String(stage && stage.type || '').toUpperCase())
    .filter((type) => Boolean(type) && Object.values(RELAY_STAGE).includes(type));
  if (fromStages.length > 0) return fromStages;
  const plan = COMPOSITE_STAGE_PLAN[String(quote.compositeType || '')];
  return plan ? plan.slice() : [];
}

/** 路由只把资产交付到自己的地址（第三方收款场景不允许）。 */
export function isSelfOnlyRelayRoute(quote) {
  if (!quote || !quote.compositeType) return false;
  if (SELF_ONLY_COMPOSITES.has(quote.compositeType)) return true;
  if (quote.compositeType === 'SMART_HUB_ROUTE' && Array.isArray(quote.stages) && quote.stages.length > 0) {
    const stages = classifyRelayStages(quote);
    const last = stages[stages.length - 1];
    return last === RELAY_STAGE.DEST_DEX || last === RELAY_STAGE.NEAR_SWAP;
  }
  return false;
}

/** 路由需要 NEAR 侧 Gas（NEAR_SWAP 或 BRIDGE_OUT 阶段）。 */
export function isNearGasRelayRoute(quote) {
  if (!quote || !quote.compositeType || quote.compositeType === 'NEARCOM_CONFIDENTIAL_SWAP') return false;
  if (NEAR_GAS_COMPOSITES.has(quote.compositeType)) return true;
  if (quote.compositeType === 'SMART_HUB_ROUTE' && Array.isArray(quote.stages)) {
    return classifyRelayStages(quote).some((type) => type === RELAY_STAGE.NEAR_SWAP || type === RELAY_STAGE.BRIDGE_OUT);
  }
  return false;
}

/**
 * 报价前的上下文分析（纯判定）：PRL/QTC 关联、DEX-only 端点、NEAR Gas 是否偏低、是否尝试 Confidential。
 * deps: { resolveAssetId(token, chainHint), solNativeMint, evmChainKeys, oneClickDirectPrefix }
 */
export function analyzeRelayQuoteContext({
  fromToken = null,
  toToken = null,
  availNearBalance = undefined,
  requireThirdPartyRecipient = false,
  hasConfidentialCreds = false,
  resolveAssetId = null,
  isPrlAssetId = null,
  solNativeMint = '',
  evmChainKeys = ['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood'],
  oneClickDirectPrefix = /^(nep141:|nep245:|1cs_v1:)/i
} = {}) {
  if (!fromToken || !toToken) return null;
  const fromChain = String(fromToken.blockchain || '').toLowerCase();
  const toChain = String(toToken.blockchain || '').toLowerCase();
  const resolveAsset = typeof resolveAssetId === 'function' ? resolveAssetId : (token) => (token && token.assetId) || '';
  const prlCheck = typeof isPrlAssetId === 'function'
    ? isPrlAssetId
    : (assetId) => /prl/i.test(String(assetId || ''));
  const isDirectAsset = (token) => oneClickDirectPrefix.test(String(resolveAsset(token, token.blockchain) || ''));
  const isQtcAsset = (token) => /qtc\.omft\.near/i.test(String(token && token.assetId || ''))
    || String(token && token.blockchain || '').toLowerCase() === 'qtc';

  const prlInvolved = prlCheck(fromToken.assetId) || prlCheck(toToken.assetId);
  const qtcInvolved = isQtcAsset(fromToken) || isQtcAsset(toToken);
  const isDexOnlySol = toChain === 'sol' && Boolean(toToken.contractAddress)
    && toToken.contractAddress !== solNativeMint && !isDirectAsset(toToken);
  const isDexOnlyEvm = evmChainKeys.includes(toChain) && Boolean(toToken.contractAddress)
    && toToken.contractAddress.toLowerCase() !== EVM_NATIVE_SENTINEL_LOWER && !isDirectAsset(toToken);
  const isOriginDexOnly = (fromChain === 'sol' && Boolean(fromToken.contractAddress)
      && fromToken.contractAddress !== solNativeMint && !isDirectAsset(fromToken))
    || (evmChainKeys.includes(fromChain) && Boolean(fromToken.contractAddress)
      && fromToken.contractAddress.toLowerCase() !== EVM_NATIVE_SENTINEL_LOWER && !isDirectAsset(fromToken));
  const lowNearGas = availNearBalance !== undefined && Number(availNearBalance) < 0.02;
  const tryConfidential = Boolean(
    hasConfidentialCreds
    && !isDexOnlySol
    && !isDexOnlyEvm
    && !isOriginDexOnly
    && !(prlCheck(fromToken.assetId) && prlCheck(toToken.assetId))
    && (prlInvolved || qtcInvolved || requireThirdPartyRecipient || lowNearGas)
  );
  const fastDirectPair = !prlInvolved && !qtcInvolved && !isDexOnlySol && !isDexOnlyEvm
    && !isOriginDexOnly && isDirectAsset(fromToken) && isDirectAsset(toToken);

  return {
    fromChain,
    toChain,
    prlInvolved,
    qtcInvolved,
    isDexOnlySol,
    isDexOnlyEvm,
    isOriginDexOnly,
    lowNearGas,
    tryConfidential,
    fastDirectPair
  };
}

function quoteAmountOut(quote) {
  if (!quote || !quote.ok) return null;
  const text = String(quote.amountOut === undefined || quote.amountOut === null ? '' : quote.amountOut);
  if (!/^\d+$/.test(text)) return null;
  const big = positiveBig(text);
  return big;
}

function stageCountOf(quote) {
  if (!quote) return 0;
  if (Array.isArray(quote.stages) && quote.stages.length > 0) return quote.stages.length;
  if (quote.compositeType) return Math.max(1, classifyRelayStages(quote).length);
  return 1;
}

/** 0.3% 容忍：少一跳更简单，但输出不能差超过千分之三。 */
export const RELAY_STAGE_TOLERANCE_NUM = 1003n;
export const RELAY_STAGE_TOLERANCE_DEN = 1000n;

/**
 * 在 smart hub / legacy / confidential 三条候选里选出一条。
 * 返回 { quote, picked: 'confidential'|'smart'|'legacy'|null, reason }，绝不改写入参。
 */
export function selectRelayQuote({
  smart = null,
  legacy = null,
  conf = null,
  prlInvolved = false,
  lowNearGas = false,
  requireThirdPartyRecipient = false
} = {}) {
  const smartOut = quoteAmountOut(smart);
  const legacyOut = quoteAmountOut(legacy);
  const confOut = quoteAmountOut(conf);
  // 只有拿到正数 amountOut 才算成功候选：0/非数字一律不参与比较，绝不当作成交。
  const smartOk = Boolean(smart && smart.ok && smartOut !== null);

  let best = null;
  let bestPick = null;
  if (smartOk && legacyOut !== null) {
    if (prlInvolved && legacy && legacy.compositeType) {
      best = smart;
      bestPick = 'smart';
    } else if (smartOut === null) {
      best = legacy;
      bestPick = 'legacy';
    } else {
      const smartStages = stageCountOf(smart);
      const legacyStages = stageCountOf(legacy);
      if (legacyStages < smartStages && smartOut * RELAY_STAGE_TOLERANCE_DEN <= legacyOut * RELAY_STAGE_TOLERANCE_NUM) {
        best = legacy;
        bestPick = 'legacy';
      } else if (smartStages < legacyStages && legacyOut * RELAY_STAGE_TOLERANCE_DEN <= smartOut * RELAY_STAGE_TOLERANCE_NUM) {
        best = smart;
        bestPick = 'smart';
      } else {
        best = smartOut > legacyOut ? smart : legacy;
        bestPick = smartOut > legacyOut ? 'smart' : 'legacy';
      }
    }
  } else if (smartOk) {
    best = smart;
    bestPick = 'smart';
  } else if (legacyOut !== null) {
    best = legacy;
    bestPick = 'legacy';
  }

  if (requireThirdPartyRecipient && best && isSelfOnlyRelayRoute(best)) {
    best = null;
    bestPick = null;
  }

  if (confOut !== null && best) {
    if (lowNearGas && isNearGasRelayRoute(best)) {
      return { quote: conf, picked: 'confidential', reason: 'low_near_gas' };
    }
    const bestOut = quoteAmountOut(best);
    if (bestOut === null || bestOut * RELAY_STAGE_TOLERANCE_DEN <= confOut * RELAY_STAGE_TOLERANCE_NUM) {
      return { quote: conf, picked: 'confidential', reason: 'confidential_better_or_tie' };
    }
    return { quote: best, picked: bestPick, reason: 'best_beats_confidential' };
  }
  if (confOut !== null) return { quote: conf, picked: 'confidential', reason: 'confidential_only' };
  if (best) return { quote: best, picked: bestPick, reason: 'best' };
  // 全失败：把有意义的错误抛回去（same-chain 说明走错分支，交给 legacy 报错）
  if (smart && smart.error && smart.error !== 'same-chain') {
    return { quote: smart, picked: null, reason: 'smart_error' };
  }
  if (legacy && (legacy.error || legacyOut !== null)) {
    return { quote: legacy, picked: null, reason: 'legacy_error' };
  }
  return { quote: null, picked: null, reason: 'no_positive_quote' };
}

/**
 * 阶段金额对账：相邻阶段 expectedOut → expectedIn 必须连续；声明 amountOut 必须等于末阶段 expectedOut；
 * 手续费率必须在 0–1000 bps。缺失的 stage 金额视为“无法对账”，不当作 0。
 */
export function reconcileRelayAmounts(quote) {
  const stages = Array.isArray(quote && quote.stages) ? quote.stages : [];
  const rows = [];
  const mismatches = [];
  for (let i = 0; i < stages.length; i += 1) {
    const stage = stages[i] || {};
    const expectedIn = stage.expectedIn === undefined ? null : toBig(stage.expectedIn);
    const expectedOut = stage.expectedOut === undefined ? null : toBig(stage.expectedOut);
    rows.push({ index: i, type: String(stage.type || ''), expectedIn, expectedOut });
  }
  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1];
    const current = rows[i];
    if (prev.expectedOut === null || current.expectedIn === null) continue;
    if (prev.expectedOut !== current.expectedIn) {
      mismatches.push({
        index: i,
        code: 'RELAY_STAGE_AMOUNT_MISMATCH',
        expectedIn: current.expectedIn.toString(),
        previousOut: prev.expectedOut.toString()
      });
    }
  }
  const feeBps = Number(quote && quote.serviceFeeBps);
  if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps > 1000) {
    mismatches.push({ index: -1, code: 'RELAY_FEE_OUT_OF_RANGE', feeBps: Number.isFinite(feeBps) ? feeBps : null });
  }
  const declaredRaw = quote && quote.amountOut;
  const declaredText = declaredRaw === undefined || declaredRaw === null ? '' : String(declaredRaw);
  const declaredOut = /^\d+$/.test(declaredText) ? toBig(declaredText) : null;
  const lastStageOut = rows.length > 0 ? rows[rows.length - 1].expectedOut : null;
  if (declaredOut !== null && lastStageOut !== null && declaredOut !== lastStageOut) {
    mismatches.push({
      index: rows.length - 1,
      code: 'RELAY_AMOUNT_OUT_MISMATCH',
      declaredOut: declaredOut.toString(),
      lastStageOut: lastStageOut.toString()
    });
  }
  return {
    ok: mismatches.length === 0,
    stageCount: rows.length,
    stages: rows,
    serviceFeeBps: Number.isFinite(feeBps) ? feeBps : null,
    mismatches
  };
}

/** 中继订单状态（只能沿合法路径迁移）。 */
export const RELAY_STATE = Object.freeze({
  PENDING: 'PENDING',
  QUOTED: 'QUOTED',
  SIGNING: 'SIGNING',
  BROADCAST: 'BROADCAST',
  CONFIRMED: 'CONFIRMED',
  FAILED: 'FAILED',
  REFUNDED: 'REFUNDED'
});

const RELAY_TRANSITIONS = Object.freeze({
  PENDING: ['QUOTED', 'FAILED'],
  QUOTED: ['SIGNING', 'FAILED'],
  SIGNING: ['BROADCAST', 'FAILED'],
  BROADCAST: ['CONFIRMED', 'FAILED'],
  CONFIRMED: [],
  FAILED: ['REFUNDED'],
  REFUNDED: []
});

export function canAdvanceRelayState(from, to) {
  const allowed = RELAY_TRANSITIONS[String(from || '').toUpperCase()];
  return Boolean(allowed && allowed.includes(String(to || '').toUpperCase()));
}

/** 创建中继订单（不改入参）。stages 必须是已知阶段类型。 */
export function createRelayOrder({ id = '', quote = null, stages = null, createdAt = Date.now() } = {}) {
  const stageList = Array.isArray(stages) && stages.length > 0 ? stages.slice() : classifyRelayStages(quote);
  const unknown = stageList.filter((type) => !Object.values(RELAY_STAGE).includes(type));
  if (unknown.length > 0) throw new Error(`RELAY_UNKNOWN_STAGE: ${unknown.join(',')}`);
  return {
    id: String(id || ''),
    state: RELAY_STATE.PENDING,
    stages: stageList,
    stageIndex: 0,
    amountOut: quote && quote.amountOut !== undefined ? String(quote.amountOut) : null,
    txHashes: [],
    createdAt,
    updatedAt: createdAt,
    error: null
  };
}

/**
 * 推进订单状态：同态重入是幂等的（返回 idempotent:true），非法迁移抛 RELAY_ILLEGAL_TRANSITION。
 */
export function advanceRelayState(order, nextState, { at = Date.now(), txHash = null, error = null } = {}) {
  if (!order) throw new Error('RELAY_ORDER_REQUIRED');
  const from = String(order.state || '').toUpperCase();
  const to = String(nextState || '').toUpperCase();
  if (!RELAY_STATE[to]) throw new Error(`RELAY_UNKNOWN_STATE: ${to}`);
  if (from === to) return { order: { ...order }, idempotent: true };
  if (!canAdvanceRelayState(from, to)) {
    const err = new Error(`RELAY_ILLEGAL_TRANSITION: ${from} -> ${to}`);
    err.code = 'RELAY_ILLEGAL_TRANSITION';
    throw err;
  }
  const txHashes = Array.isArray(order.txHashes) ? order.txHashes.slice() : [];
  if (txHash && !txHashes.includes(txHash)) txHashes.push(txHash);
  const nextStageIndex = to === RELAY_STATE.CONFIRMED
    ? Math.min((order.stageIndex || 0) + 1, Math.max(0, (order.stages || []).length))
    : (order.stageIndex || 0);
  return {
    order: {
      ...order,
      state: to,
      stageIndex: nextStageIndex,
      txHashes,
      error: error || (to === RELAY_STATE.FAILED ? (order.error || null) : null),
      updatedAt: at
    },
    idempotent: false
  };
}

/** 各阶段默认超时（毫秒）：桥入更宽松，链内 DEX 更紧。 */
export const RELAY_STAGE_TIMEOUT_MS = Object.freeze({
  ORIGIN_DEX: 60_000,
  BRIDGE_IN: 90_000,
  NEAR_SWAP: 60_000,
  BRIDGE_OUT: 120_000,
  DEST_DEX: 60_000,
  DEFAULT: 60_000
});

/**
 * 单阶段超时判定：未到超时等待；到超时但未到 2×（仍可能上链）重试；超过 2× 判定失败，
 * 避免无限轮询把用户余额锁死。
 */
export function evaluateRelayStageTimeout({
  stage = RELAY_STAGE.DEFAULT,
  startedAt = 0,
  now = Date.now(),
  retries = 0,
  timeouts = RELAY_STAGE_TIMEOUT_MS
} = {}) {
  const key = String(stage || '').toUpperCase();
  const timeoutMs = Number((timeouts && (timeouts[key] || timeouts.DEFAULT)) || RELAY_STAGE_TIMEOUT_MS.DEFAULT);
  const elapsedMs = Math.max(0, Number(now) - Number(startedAt || 0));
  if (elapsedMs < timeoutMs) return { action: 'wait', elapsedMs, timeoutMs, code: null };
  if (elapsedMs < timeoutMs * 2 && retries < 1) return { action: 'retry', elapsedMs, timeoutMs, code: 'RELAY_STAGE_TIMEOUT_RETRY' };
  return { action: 'fail', elapsedMs, timeoutMs, code: 'RELAY_STAGE_TIMEOUT' };
}

/** 失败恢复判定（已知答案表）：余额未变化一律中止，避免把旧余额当成本阶段产出继续跨链。 */
export function planRelayStageRecovery({ code = '', stage = '', retries = 0 } = {}) {
  const normalized = String(code || '').toUpperCase();
  if (normalized === 'SWAP_STAGE_BALANCE_UNCHANGED' || normalized === 'RELAY_STAGE_AMOUNT_MISMATCH') {
    return { action: 'abort', reason: 'balance_or_amount_mismatch' };
  }
  if (normalized === 'RELAY_STAGE_TIMEOUT' || normalized === 'TIMEOUT') {
    return { action: 'fail', reason: 'stage_timeout' };
  }
  if (normalized === 'RELAY_ILLEGAL_TRANSITION') {
    return { action: 'abort', reason: 'illegal_transition' };
  }
  if ((normalized === 'HTTP_403' || normalized === 'HTTP_429') && Number(retries) > 0) {
    return { action: 'fail', reason: 'upstream_blocked_after_retry' };
  }
  if (normalized === 'HTTP_403' || normalized === 'HTTP_429') {
    return { action: 'retry', reason: 'upstream_backoff', delayMs: 2000 };
  }
  if (!normalized) return { action: 'fail', reason: 'unknown_error' };
  return { action: 'fail', reason: `stage_failed:${String(stage || '').toUpperCase()}` };
}

/**
 * 幂等去重表：同一键（充值地址 + 交易哈希 + 阶段）在窗口内只处理一次。
 * 用于重复点击/前后台切换导致的重复提交，不缓存失败结果。
 */
export function createRelayDeduper({ ttlMs = 10 * 60 * 1000, now = Date.now, maxEntries = 200 } = {}) {
  const seen = new Map();
  function prune(at) {
    for (const [key, ts] of seen) {
      if (at - ts >= ttlMs) seen.delete(key);
    }
  }
  return {
    shouldProcess(key, at = now()) {
      prune(at);
      const ts = seen.get(key);
      return !(ts !== undefined && at - ts < ttlMs);
    },
    remember(key, at = now()) {
      prune(at);
      if (seen.size >= maxEntries) seen.delete(seen.keys().next().value);
      seen.set(key, at);
    },
    size: () => seen.size
  };
}

export function buildRelayIdempotencyKey({ depositAddress = '', txHash = '', stage = '' } = {}) {
  const parts = [String(depositAddress).trim().toLowerCase(), String(txHash).trim().toLowerCase(), String(stage).trim().toUpperCase()];
  if (!parts[0] && !parts[1]) return '';
  return parts.join('|');
}

/**
 * 订单轮询判定：终态停止；超过窗口停止并交回用户；否则按 interval 继续。
 * 与 Infra 的 HTTP 轮询解耦：这里只给策略，请求由上层执行。
 */
export function decideRelayOrderPoll({
  status = 'PENDING',
  elapsedMs = 0,
  intervalMs = 3000,
  maxWaitMs = 180_000
} = {}) {
  const normalized = String(status || 'PENDING').trim().toUpperCase();
  if (isSwapStatusTerminal(normalized)) {
    return { status: normalized, terminal: true, shouldPoll: false, nextDelayMs: 0, reason: 'terminal' };
  }
  if (elapsedMs >= maxWaitMs) {
    return { status: normalized, terminal: false, shouldPoll: false, nextDelayMs: 0, reason: 'timeout' };
  }
  return { status: normalized, terminal: false, shouldPoll: true, nextDelayMs: intervalMs, reason: 'pending' };
}

// NEP-413 发布决策/签名归一/发布编排单独成文件（同一层，不依赖 Infra）。
export * from './intent-publish.mjs';
// 跨链组合路由的分支判定、候选比较、费用拆分与报价拼装（旧 080 的唯一实现）。
export * from './relay-exec.mjs';
