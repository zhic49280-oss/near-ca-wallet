// Domain 层 · 矿工收益归集（prl1p… → .near 1Click/NEAR Intents 报价）。
// 只做口径与编排：地址校验、余额前置校验、金额门槛、报价缓存/单飞、返回结构。
// 真实请求与签名广播留在 Chains（本模块只调用注入的 ports，不碰私钥）。

import {
  DEFAULT_PRL_FEE_BUFFER,
  GRAINS_PER_PRL,
  NEAR_USDC_ASSET_ID,
  NEAR_USDT_ASSET_ID,
  NEAR_WRAP_ASSET_ID,
  PRL_ON_NEAR_ASSET_ID,
  PRL_ORIGIN_ASSET_ID
} from './constants.ts';
import { toBaseUnits, toPositiveOrZeroNumber } from './format.ts';

/** 归集目标资产归一结果。 */
export interface DestinationTarget {
  assetId: string;
  recipientType: 'INTENTS' | 'DESTINATION_CHAIN';
  symbol: string;
}

/** prlscan 地址响应（只读余额字段）。 */
export interface PrlAddressResultLike {
  ok?: boolean;
  status?: number;
  data?: { balance_grains?: unknown } | null;
}

/** 1Click 报价响应解析结果（字段原样透传）。 */
export interface OneClickQuotePayload {
  quote?: Record<string, unknown> | null;
  depositAddress?: unknown;
  memo?: unknown;
  correlationId?: unknown;
  signature?: unknown;
  message?: unknown;
  error?: unknown;
  [field: string]: unknown;
}

/** 1Click 报价 HTTP 结果。 */
export interface OneClickQuoteResponse {
  ok?: boolean;
  status?: number;
  parsed?: unknown;
}

/** Chains 注入的归集端口。 */
export interface SweepPorts {
  cleanMinerAddress: (address: unknown) => string;
  validatePearlAddress: (address: unknown) => { valid: boolean; error?: string };
  getPearlAddress: (address: string, baseUrl: string) => Promise<unknown>;
  requestOneClickQuote: (payload: unknown) => Promise<unknown>;
  defaultRpcGateway?: string;
}

/** 归集入参（与旧 API 完全一致）。 */
export interface SweepParams {
  wallet?: unknown;
  amountPrl?: unknown;
  recipientNearAccount?: unknown;
  destinationAsset?: unknown;
  feeBufferPrl?: unknown;
  dry?: unknown;
  slippageTolerance?: unknown;
  rpcGatewayUrl?: unknown;
  [field: string]: unknown;
}

/** 归集前置校验产出的计划字段。 */
export interface SweepPlan {
  sourcePrlAddress: string;
  nearTarget: string;
  amountNum: number;
  amountGrainsStr: string;
  dest: DestinationTarget;
  feeBufferPrl: number;
}

/** 归集报价返回结构。 */
export interface SweepQuoteResult {
  originChain: string;
  destinationChain: string;
  originAsset: string;
  destinationAsset: string;
  destinationSymbol: string;
  recipientType: 'INTENTS' | 'DESTINATION_CHAIN';
  sourcePrlAddress: string;
  recipientNearAccount: string;
  onChainBalancePrl: number;
  feeBufferPrl: number;
  amountPrl: number;
  amountGrains: string;
  dry: boolean;
  depositAddress: unknown;
  depositMemo: unknown;
  amountOut: unknown;
  amountOutFormatted: unknown;
  amountInUsd: unknown;
  amountOutUsd: unknown;
  minAmountOut: unknown;
  timeEstimateSec: number | null;
  deadline: unknown;
  correlationId: unknown;
  signature: unknown;
  quote: unknown;
  rawResponse: unknown;
}

/** 带业务码的错误（旧实现直接挂在 Error 上）。 */
type SweepError = Error & {
  code: string;
  status?: number;
  availablePrl?: number;
  requiredPrl?: number;
};

const oneClickDryQuoteCache = new Map<string, { ts: number; val: SweepQuoteResult }>();
const oneClickQuoteInFlight = new Map<string, Promise<OneClickQuotePayload>>();

/** 目标资产归一：PRL / PRL_NEAR / NEAR / USDT / USDC 别名 → 1Click assetId + recipientType。 */
export function resolveDestinationTarget(destinationAsset: unknown): DestinationTarget {
  const raw = String(destinationAsset || '').trim();
  const upper = raw.toUpperCase();
  if (!raw || upper === 'PRL' || raw === PRL_ORIGIN_ASSET_ID) {
    return { assetId: PRL_ORIGIN_ASSET_ID, recipientType: 'INTENTS', symbol: 'PRL' };
  }
  if (upper === 'PRL_NEAR' || raw === PRL_ON_NEAR_ASSET_ID) {
    return { assetId: PRL_ON_NEAR_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'PRL' };
  }
  if (upper === 'NEAR' || upper === 'WNEAR' || raw === 'wrap.near' || raw === NEAR_WRAP_ASSET_ID) {
    return { assetId: NEAR_WRAP_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'wNEAR' };
  }
  if (upper === 'USDT' || raw === 'usdt.tether-token.near' || raw === NEAR_USDT_ASSET_ID) {
    return { assetId: NEAR_USDT_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'USDT' };
  }
  if (upper === 'USDC' || raw === NEAR_USDC_ASSET_ID) {
    return { assetId: NEAR_USDC_ASSET_ID, recipientType: 'DESTINATION_CHAIN', symbol: 'USDC' };
  }
  return { assetId: raw, recipientType: 'DESTINATION_CHAIN', symbol: raw };
}

/** NEAR 账户 ID：2–64 字符，小写字母数字 `_`/`-` 段 + 点分隔；隐式 64-hex 也满足。 */
export function isValidNearAccountId(accountId: unknown): boolean {
  if (typeof accountId !== 'string') return false;
  const trimmed = accountId.trim().toLowerCase();
  if (trimmed.length < 2 || trimmed.length > 64) return false;
  return /^([a-z0-9_-]+\.)*[a-z0-9_-]+$/.test(trimmed);
}

/** 从 prlscan 地址响应里解析余额 grains；无法确认返回 null（绝不当作 0）。 */
export function parsePrlBalanceGrains(addrRes: PrlAddressResultLike | null | undefined): bigint | null {
  if (addrRes && addrRes.ok && addrRes.data) {
    const rawBg = String(addrRes.data.balance_grains ?? '0').trim();
    if (/^\d+$/.test(rawBg)) return BigInt(rawBg);
    const parsedBg = toBaseUnits(Number(rawBg) / GRAINS_PER_PRL, 8);
    return /^\d+$/.test(parsedBg) ? BigInt(parsedBg) : 0n;
  }
  if (addrRes && addrRes.status === 404) return 0n;
  return null;
}

/** 归集前置校验（纯）：钱包 / Pearl 地址 / NEAR 账户 / 金额精度。返回归一后的计划字段。 */
export function planSweepPrecheck(params: SweepParams, ports: SweepPorts): SweepPlan {
  const {
    wallet,
    amountPrl,
    recipientNearAccount
  } = params;

  if (!wallet || typeof wallet !== 'object') {
    const err = new Error('Wallet object is required / 请提供有效钱包对象') as SweepError;
    err.code = 'INVALID_WALLET';
    throw err;
  }
  const walletRecord = wallet as Record<string, unknown>;

  const rawPrlAddr = ports.cleanMinerAddress(walletRecord.address || walletRecord.prlAddress || '');
  const addrCheck = ports.validatePearlAddress(rawPrlAddr);
  if (!addrCheck.valid) {
    const err = new Error(`Invalid Pearl wallet address: ${addrCheck.error}`) as SweepError;
    err.code = 'INVALID_PEARL_ADDRESS';
    throw err;
  }
  const sourcePrlAddress = rawPrlAddr.toLowerCase();

  const nearTarget = String(
    recipientNearAccount || walletRecord.nearNamedAccount || walletRecord.nearAddress || ''
  ).trim().toLowerCase();
  if (!isValidNearAccountId(nearTarget)) {
    const err = new Error('Missing or invalid NEAR master account (.near or 64-hex implicit) / 缺少有效的 NEAR 主账户') as SweepError;
    err.code = 'INVALID_NEAR_ACCOUNT';
    throw err;
  }

  const amountNum = Number(amountPrl);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    const err = new Error('Sweep amount must be a positive number / 跨链归集数量必须大于 0') as SweepError;
    err.code = 'INVALID_AMOUNT';
    throw err;
  }
  const amountGrainsStr = toBaseUnits(amountPrl, 8);
  if (amountGrainsStr === '0') {
    const err = new Error('Sweep amount is below minimum 1 grain precision / 数量低于最小精度') as SweepError;
    err.code = 'INVALID_AMOUNT';
    throw err;
  }

  return {
    sourcePrlAddress,
    nearTarget,
    amountNum,
    amountGrainsStr,
    dest: resolveDestinationTarget(params.destinationAsset),
    feeBufferPrl: Number.isFinite(Number(params.feeBufferPrl)) && Number(params.feeBufferPrl) >= 0
      ? Number(params.feeBufferPrl)
      : DEFAULT_PRL_FEE_BUFFER
  };
}

function buildQuoteOutput({ plan, onChainBalancePrl, quote, parsed, deadline, isDryQuote }: {
  plan: SweepPlan;
  onChainBalancePrl: number;
  quote: Record<string, unknown>;
  parsed: OneClickQuotePayload;
  deadline: string;
  isDryQuote: boolean;
}): SweepQuoteResult {
  const { dest, sourcePrlAddress, nearTarget, amountNum, amountGrainsStr, feeBufferPrl } = plan;
  return {
    originChain: 'prl',
    destinationChain: 'near',
    originAsset: PRL_ORIGIN_ASSET_ID,
    destinationAsset: dest.assetId,
    destinationSymbol: dest.symbol,
    recipientType: dest.recipientType,
    sourcePrlAddress,
    recipientNearAccount: nearTarget,
    onChainBalancePrl,
    feeBufferPrl,
    amountPrl: amountNum,
    amountGrains: amountGrainsStr,
    dry: isDryQuote,
    depositAddress: parsed.depositAddress || quote.depositAddress || null,
    depositMemo: parsed.memo || quote.depositMemo || null,
    amountOut: quote.amountOut || null,
    amountOutFormatted: quote.amountOutFormatted || null,
    amountInUsd: quote.amountInUsd || null,
    amountOutUsd: quote.amountOutUsd || null,
    minAmountOut: quote.minAmountOut || null,
    timeEstimateSec: toPositiveOrZeroNumber(quote.timeEstimate),
    deadline: quote.deadline || deadline,
    correlationId: parsed.correlationId || null,
    signature: parsed.signature || null,
    quote,
    rawResponse: parsed
  };
}

/**
 * 预校验源地址真实 PRL 余额并申请 1Click 报价。
 * params 与旧 API 完全一致的入参；
 * ports Chains 端口：cleanMinerAddress/validatePearlAddress/getPearlAddress/requestOneClickQuote。
 */
export async function prepareSweepMinerToNearIntent(
  params: SweepParams = {},
  ports: SweepPorts,
  runtime: { now?: () => number; dryQuoteTtlMs?: number } = {}
): Promise<SweepQuoteResult> {
  const now = typeof runtime.now === 'function' ? runtime.now : () => Date.now();
  const dryQuoteTtlMs = runtime.dryQuoteTtlMs !== undefined && Number.isFinite(runtime.dryQuoteTtlMs) ? runtime.dryQuoteTtlMs : 10_000;
  const {
    dry = false,
    slippageTolerance = 100,
    rpcGatewayUrl = ports.defaultRpcGateway
  } = params;

  const plan = planSweepPrecheck(params, ports);
  const baseUrl = String(rpcGatewayUrl || ports.defaultRpcGateway).replace(/\/+$/, '');

  // Step 1: 先校验链上余额，再发 1Click 请求（余额不足绝不打网络）
  const addrRes = await ports.getPearlAddress(plan.sourcePrlAddress, baseUrl);
  const balanceGrains = parsePrlBalanceGrains(addrRes as PrlAddressResultLike);
  if (balanceGrains === null) {
    const err = new Error('Unable to verify Pearl mainnet balance before sweep / 无法获取 Pearl 主网可用余额') as SweepError;
    err.code = 'BALANCE_CHECK_FAILED';
    throw err;
  }

  const onChainBalancePrl = Number(balanceGrains) / GRAINS_PER_PRL;
  const amountGrainsBig = BigInt(plan.amountGrainsStr);
  const bufferGrainsStr = toBaseUnits(plan.feeBufferPrl, 8);
  const bufferGrainsBig = /^\d+$/.test(bufferGrainsStr) ? BigInt(bufferGrainsStr) : 0n;
  const requiredGrainsBig = amountGrainsBig + bufferGrainsBig;
  const requiredPrl = Number(requiredGrainsBig) / GRAINS_PER_PRL;

  if (balanceGrains < requiredGrainsBig) {
    const err = new Error(
      `PRL 余额不足 (当前可用: ${onChainBalancePrl.toFixed(6)} PRL, 含手续费需: ${requiredPrl.toFixed(6)} PRL) / Insufficient PRL balance (available: ${onChainBalancePrl.toFixed(6)} PRL)`
    ) as SweepError;
    err.code = 'INSUFFICIENT_PRL_BALANCE';
    err.availablePrl = onChainBalancePrl;
    err.requiredPrl = requiredPrl;
    throw err;
  }

  // Step 2: 真实 1Click 报价（dry=true 10s 短缓存 + 并发 in-flight 去重）
  const dest = plan.dest;
  const isDryQuote = Boolean(dry);
  const cacheKey = `${isDryQuote ? 'dry' : 'live'}:${dest.assetId}:${plan.amountGrainsStr}:${plan.sourcePrlAddress}:${plan.nearTarget}:${Number(slippageTolerance) || 100}`;
  if (isDryQuote) {
    const hit = oneClickDryQuoteCache.get(cacheKey);
    if (hit && now() - hit.ts < dryQuoteTtlMs) {
      return { ...hit.val };
    }
  }
  const deadline = new Date(now() + 30 * 60 * 1000).toISOString();
  const requestPayload = {
    dry: isDryQuote,
    swapType: 'EXACT_INPUT',
    slippageTolerance: Number(slippageTolerance) || 100,
    originAsset: PRL_ORIGIN_ASSET_ID,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: dest.assetId,
    amount: plan.amountGrainsStr,
    refundTo: plan.sourcePrlAddress,
    refundType: 'ORIGIN_CHAIN',
    recipient: plan.nearTarget,
    recipientType: dest.recipientType,
    deadline
  };

  let quotePromise = oneClickQuoteInFlight.get(cacheKey);
  if (!quotePromise) {
    quotePromise = (async () => {
      const res = await ports.requestOneClickQuote(requestPayload) as OneClickQuoteResponse | null | undefined;
      const parsed = (res && res.parsed ? res.parsed : null) as OneClickQuotePayload | null;
      if (!res || !res.ok || !parsed || !parsed.quote) {
        const reason = (parsed && (parsed.message || parsed.error)) || `HTTP ${res ? res.status : 0}`;
        const err = new Error(`1Click quote failed: ${reason}`) as SweepError;
        err.code = 'ONECLICK_QUOTE_FAILED';
        err.status = res ? res.status : 0;
        throw err;
      }
      return parsed;
    })().finally(() => {
      oneClickQuoteInFlight.delete(cacheKey);
    });
    oneClickQuoteInFlight.set(cacheKey, quotePromise);
  }

  const parsed = await quotePromise;
  const quote = parsed.quote as Record<string, unknown>;
  const depositAddress = parsed.depositAddress || quote.depositAddress || null;

  if (!isDryQuote && !depositAddress) {
    const err = new Error('1Click quote did not return a valid depositAddress / 未返回有效跨链充值地址') as SweepError;
    err.code = 'MISSING_DEPOSIT_ADDRESS';
    throw err;
  }

  const quoteOut = buildQuoteOutput({
    plan,
    onChainBalancePrl,
    quote,
    parsed,
    deadline,
    isDryQuote
  });

  if (isDryQuote) {
    oneClickDryQuoteCache.set(cacheKey, { ts: now(), val: quoteOut });
    if (oneClickDryQuoteCache.size > 40) {
      const oldestKey = oneClickDryQuoteCache.keys().next().value;
      if (oldestKey !== undefined) oneClickDryQuoteCache.delete(oldestKey);
    }
  }
  return quoteOut;
}

/** 只供测试：清空报价缓存与在途表。 */
export function __resetSweepCaches(): void {
  oneClickDryQuoteCache.clear();
  oneClickQuoteInFlight.clear();
}
