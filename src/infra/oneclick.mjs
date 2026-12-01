// 基础设施层 · 1Click（ChainDefuser intents）HTTP 客户端：报价参数归一、dry/real 报价、错误码分类、轮询判定。
// 依赖规则：不得依赖 UI / Domain / Chains；不做国际化（文案由上层用 code 翻译）。
// 红线：绝不伪造报价。任何未成功的请求都返回 ok:false + errorCode，绝不返回占位价格或 0 金额。

import { RETRYABLE_HTTP_STATUSES, shouldCooldownHttpError } from './rpc-pool.mjs';

export const ONECLICK_QUOTE_CACHE_TTL_MS = 10_000;
export const ONECLICK_DRY_TIMEOUT_MS = 7000;
export const ONECLICK_DEFAULT_TIMEOUT_MS = 8000;
export const ONECLICK_QUOTE_CACHE_MAX = 100;
export const ONECLICK_RETRY_DELAY_MS = 300;
export const ONECLICK_ENDPOINT_COOLDOWN_MS = 60_000;

/** 报价/状态错误码（上层负责翻译成中英文案）。 */
export const ONECLICK_ERROR = Object.freeze({
  ABORTED: 'ONECLICK_ABORTED',
  NETWORK: 'ONECLICK_NETWORK_ERROR',
  RATE_LIMITED: 'ONECLICK_RATE_LIMITED',
  FORBIDDEN: 'ONECLICK_FORBIDDEN',
  UPSTREAM: 'ONECLICK_UPSTREAM_ERROR',
  REJECTED: 'ONECLICK_QUOTE_REJECTED',
  AMOUNT_TOO_LOW: 'ONECLICK_AMOUNT_TOO_LOW',
  NEAR_WRAP_RETRY: 'ONECLICK_NEAR_WRAP_RETRY',
  MISSING_PARAM: 'ONECLICK_MISSING_PARAM'
});

const MIN_AMOUNT_PATTERN = /Amount is too low for bridge,\s*try at least\s*(\d+)/i;
const NEAR_WRAP_RETRY_PATTERN = /recipient is not valid|refundTo is not valid|No liquidity available/i;

function toBps(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.round(num));
}

/**
 * 归一 1Click 报价参数（纯函数）：资产 ID 解析、deposit/refund 类型推导、费率夹取、缓存键、请求体。
 * deps: { resolveAssetId(tokenOrAssetId, chainHint), defaultReferral, nowMs }
 */
export function normalizeQuoteParams(params = {}, { resolveAssetId = null, defaultReferral = '', nowMs = Date.now() } = {}) {
  const resolve = typeof resolveAssetId === 'function' ? resolveAssetId : (asset) => String(asset || '');
  const originAsset = resolve(params.originAsset, params.originBlockchain || '');
  const destinationAsset = resolve(params.destinationAsset, params.destinationBlockchain || '');
  const depositType = params.depositType === 'INTENTS' ? 'INTENTS' : 'ORIGIN_CHAIN';
  const refundType = params.refundType || (depositType === 'INTENTS' ? 'INTENTS' : 'ORIGIN_CHAIN');
  const recipientType = params.recipientType || 'DESTINATION_CHAIN';
  const refundTo = params.refundTo || params.recipient || '';
  const referral = params.referral || defaultReferral || '';
  const feeBps = toBps(params.appFeeBps, 25);
  const slippageBps = Number(params.slippageBps) || 100;
  const isDry = Boolean(params.dry);
  const deadlineIso = params.deadlineIso || new Date(nowMs + 15 * 60 * 1000).toISOString();
  const cacheKey = isDry
    ? `oc:${originAsset}|${destinationAsset}|${params.amountRaw}|${slippageBps}|${depositType}|${recipientType}|${params.recipient}|${refundTo}|${feeBps}`
    : '';
  return {
    originAsset,
    destinationAsset,
    depositType,
    refundType,
    refundTo,
    recipientType,
    recipient: params.recipient,
    referral,
    feeBps,
    slippageBps,
    isDry,
    deadlineIso,
    cacheKey
  };
}

/** 组装 1Click /quote 请求体（纯函数，不含网络）。 */
export function buildQuoteRequestBody(normalized, amountRaw) {
  const body = {
    dry: Boolean(normalized.isDry),
    swapType: 'EXACT_INPUT',
    slippageTolerance: normalized.slippageBps || 100,
    originAsset: normalized.originAsset,
    depositType: normalized.depositType,
    destinationAsset: normalized.destinationAsset,
    amount: String(amountRaw),
    refundTo: normalized.refundTo,
    refundType: normalized.refundType,
    recipient: normalized.recipient,
    recipientType: normalized.recipientType || 'DESTINATION_CHAIN',
    deadline: normalized.deadlineIso,
    referral: normalized.referral
  };
  if (normalized.feeBps > 0 && normalized.referral) {
    body.appFees = [{ recipient: normalized.referral, fee: normalized.feeBps }];
  }
  return body;
}

function errorMessageOf(payload, status, statusText) {
  if (payload && (payload.message || payload.error)) {
    const raw = payload.message || payload.error;
    return typeof raw === 'string' ? raw : JSON.stringify(raw);
  }
  if (status) return `HTTP ${status}: ${statusText || 'Quote failed'}`;
  return 'Quote unavailable';
}

/**
 * 报价错误分类（已知答案表）：
 * - 0/网络 → NETWORK；429 → RATE_LIMITED（可冷却重试）；403 → FORBIDDEN；5xx → UPSTREAM；
 * - "Amount is too low for bridge, try at least N" → AMOUNT_TOO_LOW + minAmountRaw；
 * - 其他 4xx → REJECTED。
 */
export function classifyQuoteError({ status = 0, statusText = '', payload = null, aborted = false } = {}) {
  if (aborted) return { code: ONECLICK_ERROR.ABORTED, retryable: false, minAmountRaw: null };
  const message = errorMessageOf(payload, status, statusText);
  const minMatch = String(message).match(MIN_AMOUNT_PATTERN);
  if (minMatch) return { code: ONECLICK_ERROR.AMOUNT_TOO_LOW, retryable: false, minAmountRaw: minMatch[1], message };
  if (!status) return { code: ONECLICK_ERROR.NETWORK, retryable: true, minAmountRaw: null, message };
  if (status === 429) return { code: ONECLICK_ERROR.RATE_LIMITED, retryable: true, minAmountRaw: null, message };
  if (status === 403) return { code: ONECLICK_ERROR.FORBIDDEN, retryable: false, minAmountRaw: null, message };
  if (status >= 500) return { code: ONECLICK_ERROR.UPSTREAM, retryable: true, minAmountRaw: null, message };
  return { code: ONECLICK_ERROR.REJECTED, retryable: false, minAmountRaw: null, message };
}

/**
 * dry 报价被 1Click 拒绝时是否需要改用 `1cs_v1:near:` 再试一次（NEAR 收款的已知兼容分支）。
 * 返回 null 表示不重试；否则返回要替换的字段。
 */
export function planNearWrapRetry({ classification = null, destinationAsset = '', recipient = '', refundTo = '', nearAccountId = '' } = {}) {
  if (!classification || classification.code !== ONECLICK_ERROR.REJECTED) return null;
  if (!NEAR_WRAP_RETRY_PATTERN.test(String(classification.message || ''))) return null;
  const isNearAddress = (value) => /\.near$/i.test(String(value || '').trim()) || /^[0-9a-f]{64}$/i.test(String(value || '').trim());
  const nearAccount = nearAccountId || (isNearAddress(recipient) ? recipient : '') || (isNearAddress(refundTo) ? refundTo : '');
  if (!nearAccount) return null;
  if (!String(destinationAsset).startsWith('nep141:')) return null;
  if (String(destinationAsset).startsWith('1cs_v1:near:')) return null;
  return { destinationAsset: `1cs_v1:near:${destinationAsset}`, recipient: nearAccount, recipientType: 'DESTINATION_CHAIN' };
}

/** 金额过低的用户提示数值：把 raw 最小额换算成人类可读串（不足 1 位时保留原样）。 */
export function formatMinAmountHuman(minAmountRaw, decimals, fromBaseUnits) {
  if (!minAmountRaw || typeof fromBaseUnits !== 'function') return null;
  const human = fromBaseUnits(String(minAmountRaw), decimals);
  const num = Number(human);
  if (!Number.isFinite(num) || num <= 0) return human;
  return (num >= 1e-6 && num < 1e12) ? String(Number(num.toPrecision(6))) : human;
}

/** 轮询终态（1Click 订单）。 */
export const ONECLICK_TERMINAL_STATUSES = Object.freeze(['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED', 'EXPIRED']);

/** 状态归一：1Click 返回 status/state 两种字段，缺失一律 PENDING（不猜测成功）。 */
export function normalizeOrderStatus(raw) {
  const status = String(raw === undefined || raw === null ? '' : raw).trim().toUpperCase();
  return status || 'PENDING';
}

export function isTerminalOrderStatus(status) {
  return ONECLICK_TERMINAL_STATUSES.includes(normalizeOrderStatus(status));
}

/**
 * 轮询判定：终态停止；超过 maxWaitMs 停止（交回用户决定）；否则按 intervalMs 继续。
 */
export function decideOrderPoll({ status = 'PENDING', elapsedMs = 0, intervalMs = 3000, maxWaitMs = 180_000 } = {}) {
  const normalized = normalizeOrderStatus(status);
  if (isTerminalOrderStatus(normalized)) {
    return { status: normalized, terminal: true, shouldPoll: false, nextDelayMs: 0, reason: 'terminal' };
  }
  if (elapsedMs >= maxWaitMs) {
    return { status: normalized, terminal: false, shouldPoll: false, nextDelayMs: 0, reason: 'timeout' };
  }
  return { status: normalized, terminal: false, shouldPoll: true, nextDelayMs: intervalMs, reason: 'pending' };
}

/** 1Click 状态查询 URL（唯一实现，避免各分片自行拼接）。 */
export function buildStatusUrl(apiBaseUrl, depositAddress) {
  return `${String(apiBaseUrl || '').replace(/\/$/, '')}/status?depositAddress=${encodeURIComponent(String(depositAddress || '').trim())}`;
}

/** 充值凭证提交体（只带必要字段，nearSenderAccount 可选）。 */
export function buildDepositSubmitPayload({ depositAddress, txHash, nearSenderAccount } = {}) {
  const payload = { depositAddress: String(depositAddress || '').trim(), txHash: String(txHash || '').trim() };
  if (nearSenderAccount) payload.nearSenderAccount = String(nearSenderAccount).trim();
  return payload;
}

function emptyQuoteResult(feeBps, error, extra = {}) {
  return {
    ok: false,
    quote: null,
    depositAddress: null,
    memo: null,
    amountOut: null,
    amountOutFormatted: null,
    amountInUsd: null,
    amountOutUsd: null,
    serviceFeeBps: feeBps,
    error,
    ...extra
  };
}

/**
 * 创建 1Click 客户端。所有能力注入，便于单测与后续替换。
 *
 * deps: { requestJson, apiBaseUrl, now, sleep, resolveAssetId, defaultReferral,
 *         fromBaseUnits, resolveTokenDecimals, maxAttempts, quoteTtlMs, cacheMax, logger }
 */
export function createOneClickService(deps = {}) {
  if (typeof deps.requestJson !== 'function') throw new Error('ONECLICK_REQUEST_JSON_REQUIRED');
  const apiBaseUrl = String(deps.apiBaseUrl || '').replace(/\/$/, '');
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const fetchRef = typeof deps.fetchRef === 'function' ? deps.fetchRef : () => null;
  const sleep = typeof deps.sleep === 'function' ? deps.sleep : (ms) => new Promise((r) => setTimeout(r, ms));
  const maxAttempts = Math.max(1, Number(deps.maxAttempts) || 2);
  const quoteTtlMs = Number(deps.quoteTtlMs) || ONECLICK_QUOTE_CACHE_TTL_MS;
  const cacheMax = Number(deps.cacheMax) || ONECLICK_QUOTE_CACHE_MAX;

  const quoteCache = new Map();
  const quoteInFlight = new Map();
  const endpointCooldown = Object.create(null);

  function endpointCooling(pathKey) {
    const entry = endpointCooldown[pathKey];
    return Boolean(entry && entry.until > now());
  }

  function coolEndpoint(pathKey, status) {
    if (!shouldCooldownHttpError({ status }) || !RETRYABLE_HTTP_STATUSES.includes(status)) return;
    endpointCooldown[pathKey] = { until: now() + ONECLICK_ENDPOINT_COOLDOWN_MS, status };
  }

  /** 带超时/重试的 JSON POST：429/5xx 在冷却前重试一次；403 直接失败并冷却该端点。 */
  async function postJson(pathKey, url, body, { signal = null, timeoutMs = ONECLICK_DEFAULT_TIMEOUT_MS } = {}) {
    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal && signal.aborted) {
        return { ok: false, status: 0, statusText: '', data: null, aborted: true };
      }
      try {
        const resp = await deps.requestJson(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: signal || undefined
        }, timeoutMs);
        if (resp && resp.ok) return resp;
        coolEndpoint(pathKey, resp && resp.status);
        // 重试判定与错误分类同源：只有分类表里 retryable 的状态才重试（429/5xx）。
        const retryable = classifyQuoteError({ status: resp ? resp.status : 0 }).retryable;
        lastErr = resp;
        if (!retryable || attempt === maxAttempts) return resp;
        await sleep(ONECLICK_RETRY_DELAY_MS * attempt);
      } catch (err) {
        lastErr = err;
        if (signal && signal.aborted) return { ok: false, status: 0, statusText: '', data: null, aborted: true };
        if (attempt === maxAttempts) throw err;
        await sleep(ONECLICK_RETRY_DELAY_MS * attempt);
      }
    }
    return lastErr;
  }

  function normalizeQuoteResponse(resp, feeBps, originAsset) {
    const json = resp && resp.data;
    if (resp && resp.ok && json && json.quote) {
      const quote = json.quote;
      return {
        ok: true,
        quote,
        depositAddress: json.depositAddress || quote.depositAddress || null,
        memo: json.memo || quote.depositMemo || null,
        amountOut: quote.amountOut !== undefined ? String(quote.amountOut) : null,
        amountOutFormatted: quote.amountOutFormatted !== undefined ? String(quote.amountOutFormatted) : null,
        amountInUsd: quote.amountInUsd !== undefined ? String(quote.amountInUsd) : null,
        amountOutUsd: quote.amountOutUsd !== undefined ? String(quote.amountOutUsd) : null,
        serviceFeeBps: feeBps,
        error: null
      };
    }
    const classification = classifyQuoteError({
      status: resp ? resp.status : 0,
      statusText: resp ? resp.statusText : '',
      payload: json,
      aborted: Boolean(resp && resp.aborted)
    });
    const minHuman = classification.minAmountRaw
      ? formatMinAmountHuman(classification.minAmountRaw, resolveDecimals(deps, originAsset), deps.fromBaseUnits)
      : null;
    return emptyQuoteResult(feeBps, classification.message, {
      status: resp ? resp.status : 0,
      aborted: Boolean(resp && resp.aborted),
      errorCode: classification.code,
      minAmountRaw: classification.minAmountRaw || null,
      minAmountHuman: minHuman
    });
  }

  function resolveDecimals(d, originAsset) {
    return typeof d.resolveTokenDecimals === 'function' ? d.resolveTokenDecimals(originAsset) : 0;
  }

  async function requestQuote(normalized, amountRaw, { signal = null } = {}) {
    const body = buildQuoteRequestBody(normalized, amountRaw);
    const resp = await postJson('quote', `${apiBaseUrl}/quote`, body, {
      signal: normalized.isDry ? null : signal,
      timeoutMs: normalized.isDry ? ONECLICK_DRY_TIMEOUT_MS : ONECLICK_DEFAULT_TIMEOUT_MS
    });
    return { resp, body };
  }

  async function runQuote(normalized, params, amountRaw, signal) {
    const first = await requestQuote(normalized, amountRaw, { signal });
    const firstResult = normalizeQuoteResponse(first.resp, normalized.feeBps, normalized.originAsset);
    if (firstResult.ok || firstResult.aborted || (signal && signal.aborted)) return firstResult;

    if (normalized.isDry) {
      const retryPlan = planNearWrapRetry({
        classification: { code: firstResult.errorCode, message: firstResult.error },
        destinationAsset: params.destinationAsset,
        recipient: params.recipient,
        refundTo: normalized.refundTo,
        nearAccountId: params.nearAccountId
      });
      if (retryPlan) {
        const retryNormalized = { ...normalized, ...retryPlan };
        const retry = await requestQuote(retryNormalized, amountRaw, { signal });
        const retryResult = normalizeQuoteResponse(retry.resp, normalized.feeBps, normalized.originAsset);
        if (retryResult.ok || (signal && signal.aborted)) return retryResult;
      }
    }
    return firstResult;
  }

  /**
   * dry/real 报价（与旧 quoteRawOneClick 返回形状一致，额外带 errorCode/minAmountRaw）。
   * dry 报价走 10s 缓存 + 同键单飞；real 报价不缓存。
   */
  async function quote(params = {}) {
    const normalized = normalizeQuoteParams(params, {
      resolveAssetId: deps.resolveAssetId,
      defaultReferral: deps.defaultReferral,
      nowMs: now()
    });
    const signal = params.signal || null;
    const amountRaw = params.amountRaw;
    if (signal && signal.aborted) {
      return emptyQuoteResult(normalized.feeBps, 'Request aborted', { errorCode: ONECLICK_ERROR.ABORTED, aborted: true });
    }
    if (!normalized.isDry) return runQuote(normalized, params, amountRaw, signal);

    const cacheKey = normalized.cacheKey;
    const cached = quoteCache.get(cacheKey);
    if (cached && cached.fetchRef === fetchRef() && now() - cached.ts < quoteTtlMs) return { ...cached.val };
    const inFlight = quoteInFlight.get(cacheKey);
    if (inFlight && inFlight.fetchRef === fetchRef()) {
      if (!signal) return { ...(await inFlight.promise) };
      return Promise.race([inFlight.promise, abortResult(signal, normalized.feeBps)]);
    }

    const promise = runQuote(normalized, params, amountRaw, null)
      .then((result) => {
        if (result && result.ok) {
          quoteCache.set(cacheKey, { ts: now(), val: result, fetchRef: fetchRef() });
          if (quoteCache.size > cacheMax) quoteCache.delete(quoteCache.keys().next().value);
        }
        return result;
      })
      .finally(() => {
        const current = quoteInFlight.get(cacheKey);
        if (current && current.promise === promise) quoteInFlight.delete(cacheKey);
      });
    quoteInFlight.set(cacheKey, { promise, fetchRef: fetchRef() });
    if (!signal) return promise;
    return Promise.race([promise, abortResult(signal, normalized.feeBps)]);
  }

  function abortResult(signal, feeBps) {
    return new Promise((resolve) => {
      const onAbort = () => resolve(emptyQuoteResult(feeBps, 'Request aborted', {
        errorCode: ONECLICK_ERROR.ABORTED,
        aborted: true
      }));
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** 查询订单状态：错误只返回 code，不猜测终态。 */
  async function fetchStatus(depositAddress) {
    const addr = String(depositAddress || '').trim();
    if (!addr) {
      return { ok: false, status: null, depositAddress: '', data: null, error: 'Missing depositAddress', errorCode: ONECLICK_ERROR.MISSING_PARAM };
    }
    try {
      const resp = await deps.requestJson(buildStatusUrl(apiBaseUrl, addr), {}, ONECLICK_DEFAULT_TIMEOUT_MS);
      if (!resp || !resp.ok || !resp.data) {
        const classification = classifyQuoteError({ status: resp ? resp.status : 0, statusText: resp ? resp.statusText : '', payload: resp && resp.data });
        return { ok: false, status: null, depositAddress: addr, data: resp ? resp.data : null, error: classification.message, errorCode: classification.code };
      }
      const status = normalizeOrderStatus(resp.data.status || resp.data.state);
      return { ok: true, status, depositAddress: addr, data: resp.data, error: null, errorCode: null };
    } catch (err) {
      return {
        ok: false,
        status: null,
        depositAddress: addr,
        data: null,
        error: err && err.message ? err.message : 'Status fetch failed',
        errorCode: ONECLICK_ERROR.NETWORK
      };
    }
  }

  /** 提交外部链充值凭证（重试同一 txHash 是幂等的）。 */
  async function submitDeposit({ depositAddress, txHash, nearSenderAccount } = {}) {
    const payload = buildDepositSubmitPayload({ depositAddress, txHash, nearSenderAccount });
    if (!payload.depositAddress || !payload.txHash) {
      return { ok: false, data: null, error: 'Missing depositAddress or txHash', errorCode: ONECLICK_ERROR.MISSING_PARAM };
    }
    try {
      const resp = await postJson('deposit_submit', `${apiBaseUrl}/deposit/submit`, payload, { timeoutMs: ONECLICK_DEFAULT_TIMEOUT_MS });
      if (!resp || !resp.ok) {
        const classification = classifyQuoteError({ status: resp ? resp.status : 0, statusText: resp ? resp.statusText : '', payload: resp && resp.data });
        return { ok: false, data: resp ? resp.data : null, error: classification.message, errorCode: classification.code };
      }
      return { ok: true, data: resp.data, error: null, errorCode: null };
    } catch (err) {
      return {
        ok: false,
        data: null,
        error: err && err.message ? err.message : 'Deposit submit failed',
        errorCode: ONECLICK_ERROR.NETWORK
      };
    }
  }

  return {
    quote,
    fetchStatus,
    submitDeposit,
    isEndpointCooling: endpointCooling,
    reset: () => {
      quoteCache.clear();
      quoteInFlight.clear();
      for (const key of Object.keys(endpointCooldown)) delete endpointCooldown[key];
    }
  };
}
