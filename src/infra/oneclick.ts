// 基础设施层 · 1Click（ChainDefuser intents）HTTP 客户端：报价参数归一、dry/real 报价、错误码分类、轮询判定。
// 依赖规则：不得依赖 UI / Domain / Chains；不做国际化（文案由上层用 code 翻译）。
// 红线：绝不伪造报价。任何未成功的请求都返回 ok:false + errorCode，绝不返回占位价格或 0 金额。
//
// 类型口径：报价缓存 TTL、dry/real 超时、重试次数/退避（300ms × attempt）与端点冷却逐字保留。

import { RETRYABLE_HTTP_STATUSES, shouldCooldownHttpError } from './rpc-pool.ts';
import { DEFAULT_APP_FEE_BPS } from '../shared/fees.ts';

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
} as const);

/** 错误码联合类型。 */
export type OneClickErrorCode = (typeof ONECLICK_ERROR)[keyof typeof ONECLICK_ERROR];

/** 1Click 目录行情图标的可读面。 */
interface JsonRecord {
  [field: string]: unknown;
}

const MIN_AMOUNT_PATTERN = /Amount is too low for bridge,\s*try at least\s*(\d+)/i;
const NEAR_WRAP_RETRY_PATTERN = /recipient is not valid|refundTo is not valid|No liquidity available/i;

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null;
}

/** 归一后的报价参数。 */
export interface NormalizedQuoteParams {
  originAsset: string;
  destinationAsset: string;
  depositType: string;
  refundType: string;
  refundTo: string;
  recipientType: string;
  recipient: string | undefined;
  referral: string;
  feeBps: number;
  slippageBps: number;
  isDry: boolean;
  deadlineIso: string;
  cacheKey: string;
}

/** 报价入参（外部调用形状，字段可缺省）。 */
export interface QuoteParams {
  originAsset?: unknown;
  destinationAsset?: unknown;
  originBlockchain?: string;
  destinationBlockchain?: string;
  depositType?: string;
  refundType?: string;
  recipientType?: string;
  refundTo?: unknown;
  recipient?: unknown;
  referral?: unknown;
  appFeeBps?: unknown;
  slippageBps?: unknown;
  dry?: unknown;
  deadlineIso?: string;
  amountRaw?: unknown;
  signal?: AbortSignal | null;
  nearAccountId?: string;
  [field: string]: unknown;
}

/** normalizeQuoteParams 依赖。 */
export interface NormalizeQuoteParamsDeps {
  resolveAssetId?: ((asset: unknown, chainHint: string) => string) | null;
  defaultReferral?: string;
  nowMs?: number;
}

/** /quote 请求体（字段与旧实现一致；缺省字段保持 undefined，由 JSON.stringify 省略）。 */
export interface QuoteRequestBody {
  dry: boolean;
  swapType: 'EXACT_INPUT';
  slippageTolerance: number;
  originAsset: string;
  depositType: string;
  destinationAsset: string;
  amount: string;
  refundTo: string;
  refundType: string;
  recipient: string | undefined;
  recipientType: string;
  deadline: string;
  referral: string;
  appFees?: Array<{ recipient: string; fee: number }>;
}

function toBps(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.round(num));
}

/**
 * 归一 1Click 报价参数（纯函数）：资产 ID 解析、deposit/refund 类型推导、费率夹取、缓存键、请求体。
 * deps: { resolveAssetId(tokenOrAssetId, chainHint), defaultReferral, nowMs }
 */
export function normalizeQuoteParams(params: QuoteParams = {}, {
  resolveAssetId = null,
  defaultReferral = '',
  nowMs = Date.now()
}: NormalizeQuoteParamsDeps = {}): NormalizedQuoteParams {
  const resolve = typeof resolveAssetId === 'function' ? resolveAssetId : (asset: unknown) => String(asset || '');
  const originAsset = resolve(params.originAsset, params.originBlockchain || '');
  const destinationAsset = resolve(params.destinationAsset, params.destinationBlockchain || '');
  const depositType = params.depositType === 'INTENTS' ? 'INTENTS' : 'ORIGIN_CHAIN';
  const refundType = (params.refundType || (depositType === 'INTENTS' ? 'INTENTS' : 'ORIGIN_CHAIN')) as string;
  const recipientType = (params.recipientType || 'DESTINATION_CHAIN') as string;
  const refundTo = (params.refundTo || params.recipient || '') as string;
  const referral = (params.referral || defaultReferral || '') as string;
  const feeBps = toBps(params.appFeeBps, DEFAULT_APP_FEE_BPS);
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
    recipient: params.recipient as string | undefined,
    referral,
    feeBps,
    slippageBps,
    isDry,
    deadlineIso,
    cacheKey
  };
}

/** 组装 1Click /quote 请求体（纯函数，不含网络）。 */
export function buildQuoteRequestBody(normalized: NormalizedQuoteParams, amountRaw: unknown): QuoteRequestBody {
  const body: QuoteRequestBody = {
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

function errorMessageOf(payload: unknown, status: number, statusText: string | undefined): string {
  const record = asRecord(payload);
  if (record && (record.message || record.error)) {
    const raw = record.message || record.error;
    return typeof raw === 'string' ? raw : JSON.stringify(raw);
  }
  if (status) return `HTTP ${status}: ${statusText || 'Quote failed'}`;
  return 'Quote unavailable';
}

/** 报价错误分类结果。 */
export interface QuoteErrorClassification {
  code: OneClickErrorCode;
  retryable: boolean;
  minAmountRaw: string | null;
  message?: string;
}

/** classifyQuoteError 入参。 */
export interface ClassifyQuoteErrorInput {
  status?: number;
  statusText?: string;
  payload?: unknown;
  aborted?: boolean;
}

/**
 * 报价错误分类（已知答案表）：
 * - 0/网络 → NETWORK；429 → RATE_LIMITED（可冷却重试）；403 → FORBIDDEN；5xx → UPSTREAM；
 * - "Amount is too low for bridge, try at least N" → AMOUNT_TOO_LOW + minAmountRaw；
 * - 其他 4xx → REJECTED。
 */
export function classifyQuoteError({ status = 0, statusText = '', payload = null, aborted = false }: ClassifyQuoteErrorInput = {}): QuoteErrorClassification {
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

/** NEAR 收款兼容重试计划。 */
export interface NearWrapRetryPlan {
  destinationAsset: string;
  recipient: string;
  recipientType: string;
}

/** planNearWrapRetry 入参。 */
export interface PlanNearWrapRetryInput {
  classification?: { code?: string | null; message?: string | null } | null;
  destinationAsset?: string;
  recipient?: string;
  refundTo?: string;
  nearAccountId?: string;
}

/**
 * dry 报价被 1Click 拒绝时是否需要改用 `1cs_v1:near:` 再试一次（NEAR 收款的已知兼容分支）。
 * 返回 null 表示不重试；否则返回要替换的字段。
 */
export function planNearWrapRetry({
  classification = null,
  destinationAsset = '',
  recipient = '',
  refundTo = '',
  nearAccountId = ''
}: PlanNearWrapRetryInput = {}): NearWrapRetryPlan | null {
  if (!classification || classification.code !== ONECLICK_ERROR.REJECTED) return null;
  if (!NEAR_WRAP_RETRY_PATTERN.test(String(classification.message || ''))) return null;
  const isNearAddress = (value: string | undefined): boolean =>
    /\.near$/i.test(String(value || '').trim()) || /^[0-9a-f]{64}$/i.test(String(value || '').trim());
  const nearAccount = nearAccountId || (isNearAddress(recipient) ? recipient : '') || (isNearAddress(refundTo) ? refundTo : '');
  if (!nearAccount) return null;
  if (!String(destinationAsset).startsWith('nep141:')) return null;
  if (String(destinationAsset).startsWith('1cs_v1:near:')) return null;
  return { destinationAsset: `1cs_v1:near:${destinationAsset}`, recipient: nearAccount, recipientType: 'DESTINATION_CHAIN' };
}

/** 金额过低的用户提示数值：把 raw 最小额换算成人类可读串（不足 1 位时保留原样）。 */
export function formatMinAmountHuman(
  minAmountRaw: unknown,
  decimals: number,
  fromBaseUnits: ((raw: string, decimals: number) => string) | null | undefined
): string | null {
  if (!minAmountRaw || typeof fromBaseUnits !== 'function') return null;
  const human = fromBaseUnits(String(minAmountRaw), decimals);
  const num = Number(human);
  if (!Number.isFinite(num) || num <= 0) return human;
  return (num >= 1e-6 && num < 1e12) ? String(Number(num.toPrecision(6))) : human;
}

/** 轮询终态（1Click 订单）。 */
export const ONECLICK_TERMINAL_STATUSES: readonly string[] = Object.freeze(['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED', 'EXPIRED']);

/** 状态归一：1Click 返回 status/state 两种字段，缺失一律 PENDING（不猜测成功）。 */
export function normalizeOrderStatus(raw: unknown): string {
  const status = String(raw === undefined || raw === null ? '' : raw).trim().toUpperCase();
  return status || 'PENDING';
}

export function isTerminalOrderStatus(status: unknown): boolean {
  return ONECLICK_TERMINAL_STATUSES.includes(normalizeOrderStatus(status));
}

/** 轮询判定结果。 */
export interface OrderPollDecision {
  status: string;
  terminal: boolean;
  shouldPoll: boolean;
  nextDelayMs: number;
  reason: string;
}

/** decideOrderPoll 入参。 */
export interface DecideOrderPollInput {
  status?: string;
  elapsedMs?: number;
  intervalMs?: number;
  maxWaitMs?: number;
}

/**
 * 轮询判定：终态停止；超过 maxWaitMs 停止（交回用户决定）；否则按 intervalMs 继续。
 */
export function decideOrderPoll({ status = 'PENDING', elapsedMs = 0, intervalMs = 3000, maxWaitMs = 180_000 }: DecideOrderPollInput = {}): OrderPollDecision {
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
export function buildStatusUrl(apiBaseUrl: string | undefined, depositAddress: string | undefined): string {
  return `${String(apiBaseUrl || '').replace(/\/$/, '')}/status?depositAddress=${encodeURIComponent(String(depositAddress || '').trim())}`;
}

/** 充值凭证提交体（只带必要字段，nearSenderAccount 可选）。 */
export interface DepositSubmitPayload {
  depositAddress: string;
  txHash: string;
  nearSenderAccount?: string;
}

/** buildDepositSubmitPayload 入参。 */
export interface BuildDepositSubmitPayloadInput {
  depositAddress?: unknown;
  txHash?: unknown;
  nearSenderAccount?: unknown;
}

/** 充值凭证提交体（只带必要字段，nearSenderAccount 可选）。 */
export function buildDepositSubmitPayload({ depositAddress, txHash, nearSenderAccount }: BuildDepositSubmitPayloadInput = {}): DepositSubmitPayload {
  const payload: DepositSubmitPayload = { depositAddress: String(depositAddress || '').trim(), txHash: String(txHash || '').trim() };
  if (nearSenderAccount) payload.nearSenderAccount = String(nearSenderAccount).trim();
  return payload;
}

/** 报价结果（与旧 quoteRawOneClick 返回形状一致，额外带 errorCode/minAmountRaw）。 */
export interface OneClickQuoteResult {
  ok: boolean;
  quote: unknown;
  depositAddress: string | null;
  memo: unknown;
  amountOut: string | null;
  amountOutFormatted: string | null;
  amountInUsd: string | null;
  amountOutUsd: string | null;
  serviceFeeBps: number;
  error: string | null;
  errorCode?: string | null;
  aborted?: boolean;
  status?: number;
  minAmountRaw?: string | null;
  minAmountHuman?: string | null;
  [field: string]: unknown;
}

/** 状态查询结果。 */
export interface OneClickStatusResult {
  ok: boolean;
  status: string | null;
  depositAddress: string;
  data: unknown;
  error: string | null;
  errorCode: string | null;
}

/** 充值凭证提交结果。 */
export interface OneClickSubmitResult {
  ok: boolean;
  data: unknown;
  error: string | null;
  errorCode: string | null;
}

/** 外部 HTTP 响应可读面。 */
export interface OneClickHttpResponse {
  ok?: boolean;
  status?: number;
  statusText?: string;
  aborted?: boolean;
  data?: unknown;
  [field: string]: unknown;
}

/** 注入的 JSON 请求端口。 */
export type OneClickRequestJson = (
  url: string,
  options: RequestInit,
  timeoutMs: number
) => Promise<OneClickHttpResponse | null>;

/** createOneClickService 依赖。 */
export interface OneClickServiceDeps {
  requestJson?: OneClickRequestJson;
  apiBaseUrl?: string;
  now?: () => number;
  fetchRef?: () => unknown;
  sleep?: (ms: number) => Promise<void>;
  resolveAssetId?: ((asset: unknown, chainHint: string) => string) | null;
  defaultReferral?: string;
  fromBaseUnits?: ((raw: string, decimals: number) => string) | null;
  resolveTokenDecimals?: ((asset: unknown) => number) | null;
  maxAttempts?: number;
  quoteTtlMs?: number;
  cacheMax?: number;
  logger?: unknown;
}

/** 1Click 客户端表面。 */
export interface OneClickService {
  quote(params?: QuoteParams): Promise<OneClickQuoteResult>;
  fetchStatus(depositAddress?: string): Promise<OneClickStatusResult>;
  submitDeposit(params?: BuildDepositSubmitPayloadInput): Promise<OneClickSubmitResult>;
  isEndpointCooling(pathKey: string): boolean;
  reset(): void;
}

/** postJson 选项。 */
interface PostJsonOptions {
  signal?: AbortSignal | null;
  timeoutMs?: number;
}

/** 报价缓存条目。 */
interface QuoteCacheEntry {
  ts: number;
  val: OneClickQuoteResult;
  fetchRef: unknown;
}

/** 进行中的报价。 */
interface QuoteInFlightEntry {
  promise: Promise<OneClickQuoteResult>;
  fetchRef: unknown;
}

/** 端点冷却条目。 */
interface EndpointCooldownEntry {
  until: number;
  status: number | undefined;
}

function emptyQuoteResult(feeBps: number, error: string | null, extra: Partial<OneClickQuoteResult> = {}): OneClickQuoteResult {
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
export function createOneClickService(deps: OneClickServiceDeps = {}): OneClickService {
  const requestJsonDep = deps.requestJson;
  if (typeof requestJsonDep !== 'function') throw new Error('ONECLICK_REQUEST_JSON_REQUIRED');
  const requestJsonFn: OneClickRequestJson = requestJsonDep;
  const apiBaseUrl = String(deps.apiBaseUrl || '').replace(/\/$/, '');
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const fetchRef = typeof deps.fetchRef === 'function' ? deps.fetchRef : () => null;
  const sleep = typeof deps.sleep === 'function' ? deps.sleep : (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const maxAttempts = Math.max(1, Number(deps.maxAttempts) || 2);
  const quoteTtlMs = Number(deps.quoteTtlMs) || ONECLICK_QUOTE_CACHE_TTL_MS;
  const cacheMax = Number(deps.cacheMax) || ONECLICK_QUOTE_CACHE_MAX;

  const quoteCache = new Map<string, QuoteCacheEntry>();
  const quoteInFlight = new Map<string, QuoteInFlightEntry>();
  const endpointCooldown: Record<string, EndpointCooldownEntry> = Object.create(null);

  function endpointCooling(pathKey: string): boolean {
    const entry = endpointCooldown[pathKey];
    return Boolean(entry && entry.until > now());
  }

  function coolEndpoint(pathKey: string, status: number | null | undefined): void {
    if (!shouldCooldownHttpError({ status }) || !(typeof status === 'number' && RETRYABLE_HTTP_STATUSES.includes(status))) return;
    endpointCooldown[pathKey] = { until: now() + ONECLICK_ENDPOINT_COOLDOWN_MS, status };
  }

  /** 带超时/重试的 JSON POST：429/5xx 在冷却前重试一次；403 直接失败并冷却该端点。 */
  async function postJson(pathKey: string, url: string, body: unknown, { signal = null, timeoutMs = ONECLICK_DEFAULT_TIMEOUT_MS }: PostJsonOptions = {}): Promise<OneClickHttpResponse | null> {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (signal && signal.aborted) {
        return { ok: false, status: 0, statusText: '', data: null, aborted: true };
      }
      try {
        const resp = await requestJsonFn(url, {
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
    return lastErr as OneClickHttpResponse | null;
  }

  function normalizeQuoteResponse(resp: OneClickHttpResponse | null, feeBps: number, originAsset: string): OneClickQuoteResult {
    const json = resp && resp.data;
    const data = asRecord(json);
    if (resp && resp.ok && data && data.quote) {
      const quote = data.quote as JsonRecord;
      return {
        ok: true,
        quote,
        depositAddress: (data.depositAddress || quote.depositAddress || null) as string | null,
        memo: data.memo || quote.depositMemo || null,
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
    return emptyQuoteResult(feeBps, classification.message ?? null, {
      status: resp ? resp.status : 0,
      aborted: Boolean(resp && resp.aborted),
      errorCode: classification.code,
      minAmountRaw: classification.minAmountRaw || null,
      minAmountHuman: minHuman
    });
  }

  function resolveDecimals(d: OneClickServiceDeps, originAsset: string): number {
    return typeof d.resolveTokenDecimals === 'function' ? d.resolveTokenDecimals(originAsset) : 0;
  }

  async function requestQuote(normalized: NormalizedQuoteParams, amountRaw: unknown, { signal = null }: { signal?: AbortSignal | null } = {}): Promise<{ resp: OneClickHttpResponse | null; body: QuoteRequestBody }> {
    const body = buildQuoteRequestBody(normalized, amountRaw);
    const resp = await postJson('quote', `${apiBaseUrl}/quote`, body, {
      signal: normalized.isDry ? null : signal,
      timeoutMs: normalized.isDry ? ONECLICK_DRY_TIMEOUT_MS : ONECLICK_DEFAULT_TIMEOUT_MS
    });
    return { resp, body };
  }

  async function runQuote(
    normalized: NormalizedQuoteParams,
    params: QuoteParams,
    amountRaw: unknown,
    signal: AbortSignal | null
  ): Promise<OneClickQuoteResult> {
    const first = await requestQuote(normalized, amountRaw, { signal });
    const firstResult = normalizeQuoteResponse(first.resp, normalized.feeBps, normalized.originAsset);
    if (firstResult.ok || firstResult.aborted || (signal && signal.aborted)) return firstResult;

    if (normalized.isDry) {
      const retryPlan = planNearWrapRetry({
        classification: { code: firstResult.errorCode, message: firstResult.error },
        destinationAsset: params.destinationAsset as string | undefined,
        recipient: params.recipient as string | undefined,
        refundTo: normalized.refundTo,
        nearAccountId: params.nearAccountId
      });
      if (retryPlan) {
        const retryNormalized: NormalizedQuoteParams = { ...normalized, ...retryPlan };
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
  async function quote(params: QuoteParams = {}): Promise<OneClickQuoteResult> {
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

    const promise: Promise<OneClickQuoteResult> = runQuote(normalized, params, amountRaw, null)
      .then((result) => {
        if (result && result.ok) {
          quoteCache.set(cacheKey, { ts: now(), val: result, fetchRef: fetchRef() });
          if (quoteCache.size > cacheMax) {
            const oldest = quoteCache.keys().next();
            if (!oldest.done) quoteCache.delete(oldest.value);
          }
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

  function abortResult(signal: AbortSignal, feeBps: number): Promise<OneClickQuoteResult> {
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
  async function fetchStatus(depositAddress?: string): Promise<OneClickStatusResult> {
    const addr = String(depositAddress || '').trim();
    if (!addr) {
      return { ok: false, status: null, depositAddress: '', data: null, error: 'Missing depositAddress', errorCode: ONECLICK_ERROR.MISSING_PARAM };
    }
    try {
      const resp = await requestJsonFn(buildStatusUrl(apiBaseUrl, addr), {}, ONECLICK_DEFAULT_TIMEOUT_MS);
      if (!resp || !resp.ok || !resp.data) {
        const classification = classifyQuoteError({ status: resp ? resp.status : 0, statusText: resp ? resp.statusText : '', payload: resp && resp.data });
        return { ok: false, status: null, depositAddress: addr, data: resp ? resp.data : null, error: classification.message ?? null, errorCode: classification.code };
      }
      const status = normalizeOrderStatus((resp.data as JsonRecord).status || (resp.data as JsonRecord).state);
      return { ok: true, status, depositAddress: addr, data: resp.data, error: null, errorCode: null };
    } catch (err) {
      const record = err as { message?: unknown };
      return {
        ok: false,
        status: null,
        depositAddress: addr,
        data: null,
        error: record && record.message ? String(record.message) : 'Status fetch failed',
        errorCode: ONECLICK_ERROR.NETWORK
      };
    }
  }

  /** 提交外部链充值凭证（重试同一 txHash 是幂等的）。 */
  async function submitDeposit({ depositAddress, txHash, nearSenderAccount }: BuildDepositSubmitPayloadInput = {}): Promise<OneClickSubmitResult> {
    const payload = buildDepositSubmitPayload({ depositAddress, txHash, nearSenderAccount });
    if (!payload.depositAddress || !payload.txHash) {
      return { ok: false, data: null, error: 'Missing depositAddress or txHash', errorCode: ONECLICK_ERROR.MISSING_PARAM };
    }
    try {
      const resp = await postJson('deposit_submit', `${apiBaseUrl}/deposit/submit`, payload, { timeoutMs: ONECLICK_DEFAULT_TIMEOUT_MS });
      if (!resp || !resp.ok) {
        const classification = classifyQuoteError({ status: resp ? resp.status : 0, statusText: resp ? resp.statusText : '', payload: resp && resp.data });
        return { ok: false, data: resp ? resp.data : null, error: classification.message ?? null, errorCode: classification.code };
      }
      return { ok: true, data: resp.data, error: null, errorCode: null };
    } catch (err) {
      const record = err as { message?: unknown };
      return {
        ok: false,
        data: null,
        error: record && record.message ? String(record.message) : 'Deposit submit failed',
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
