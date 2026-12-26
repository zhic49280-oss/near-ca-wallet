import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · near.com 机密兑换（1CS confidential）的金额/费用/前置校验/状态机与请求体构造。
// 纯函数 + 显式入参：不发网络请求、不持私钥、不做 i18n（文案由旧分片按 error code 本地化）。
// 红线：金额一律 BigInt 比较，缺失即 null；不伪造价格、汇率或成交额。
//
// 类型口径：校验/拆分结果用可判别联合（ok:true 携带金额，ok:false 携带错误码），
// 这样调用方在 ok 分支拿到的 BigInt 一定有值，不会出现「拿 undefined 当 0」的静默补值。

import { PLATFORM_FEE_BPS, CONFIDENTIAL_MIN_FEE_USD } from '../../shared/fees.ts';

/** 机密兑换订单的复合路由类型（旧分片与执行层共用同一个字符串）。 */
export {
  NEARCOM_SESSION_MIN_VALIDITY_MS,
  NEARCOM_SESSION_DEFAULT_TTL_MS,
  parseConfidentialBalancesResponse,
  parseConfidentialQuoteResponse,
  parseConfidentialDepositQuoteResponse,
  parseConfidentialDepositStatusResponse,
  validateNearcomAuthChallenge,
  decideNearcomSessionAction,
  buildNearcomSession,
  createNearcomSessionManager,
  NEARCOM_REQUEST_TIMEOUT_MS,
  resolveNearcomRequestTimeout,
  CONFIDENTIAL_SWAP_POLL_DEADLINE_MS,
  CONFIDENTIAL_SWAP_POLL_INTERVAL_MS,
  planConfidentialSwapPollStep,
  planNearcomAuthRetry,
  readConfidentialPayload,
  resolveNearcomSignerIdentity
} from './confidential-session.ts';

export const CONFIDENTIAL_SWAP_COMPOSITE = 'NEARCOM_CONFIDENTIAL_SWAP';

/** 机密交换状态（near.com /api/swap/status 的归一化结果）。 */
export const CONFIDENTIAL_SWAP_STATUS = Object.freeze({
  SETTLED: 'SETTLED',
  FAILED: 'FAILED',
  REFUNDED: 'REFUNDED',
  PENDING: 'PENDING'
});

/** 待处理错误码：调用方据此提示“仍在处理中”并保留可续查的会话字段。 */
export const CONFIDENTIAL_SWAP_PENDING = 'CONFIDENTIAL_SWAP_PENDING';

/** 手续费低于阈值时不收取（避免微尘转账）。默认 0（1CS 平台费为 0 时恒不收费）。 */
export { CONFIDENTIAL_MIN_FEE_USD };

/** 报价/提现订单有效期。 */
export const CONFIDENTIAL_QUOTE_TTL_MS = 5 * 60 * 1000;
export const CONFIDENTIAL_DEPOSIT_TTL_MS = 72 * 3600 * 1000;

const NEP141_RE = /^(nep141:|nep245:)/i;
const RAW_AMOUNT_RE = /^\d+$/;
const MIN_CONFIDENTIAL_FEE_BPS = PLATFORM_FEE_BPS;

/** 金额格式化端口（由调用方注入；缺省 null 表示不格式化）。 */
type FormatAmount = ((raw: string, decimals: number) => string) | null;

/** 机密账户余额行（near.com /api/account/balances 归一后的最小字段集）。 */
export interface ConfidentialBalanceRow {
  tokenId?: string;
  available?: string | number;
  [field: string]: unknown;
}

/** 机密报价的原始响应（解析后的 quote 段）。 */
export interface ConfidentialRawQuote {
  quote?: {
    amountOut?: string;
    amountInUsd?: string | number | null;
    amountOutUsd?: string | number | null;
    [field: string]: unknown;
  } | null;
  [field: string]: unknown;
}

/** 校验/计算失败的统一形状。 */
export interface ConfidentialFailure {
  ok: false;
  error: string;
}

/** 报价选择校验成功形状（amountRaw 已 trim，仍是十进制字符串）。 */
export interface ConfidentialSelectionOk {
  ok: true;
  amountRaw: string;
}

/** 报价输出拆分成功形状。 */
export interface ConfidentialQuoteSplitOk {
  ok: true;
  grossOut: bigint;
  feeRaw: bigint;
  netOut: bigint;
  feeBps: number;
}

/** 入金金额校验成功形状（amountRaw 是 BigInt，与旧实现一致）。 */
export interface ConfidentialAmountOk {
  ok: true;
  amountRaw: bigint;
}

/** 机密兑换报价请求体。 */
export interface ConfidentialSwapQuoteBody {
  dry: boolean;
  swapType: string;
  originAsset: string;
  destinationAsset: string;
  amount: string;
  slippageTolerance: number;
  deadline: string;
  userAddress: string;
  authMethod: string;
  idempotencyKey?: string;
}

/** 机密入金报价请求体。 */
export interface ConfidentialDepositQuoteBody {
  originAsset: string;
  destinationAsset: string;
  originChain: string;
  accountId: string;
  amount: string;
  deadline: string;
}

/** 机密提现 / 手续费提现报价请求体。 */
export interface ConfidentialWithdrawQuoteBody {
  dry: boolean;
  slippageTolerance: number;
  originAsset: string;
  destinationAsset: string;
  amount: string;
  deadline: string;
  userAddress: string;
  authMethod: string;
  swapType: string;
  displayRecipient: string;
  recipient: string;
  recipientType: string;
  destinationChainName?: string;
  isConfidential: boolean;
}

/** 机密意图请求体（quote 已剔除 appFee）。 */
export interface ConfidentialIntentBody {
  depositAddress: string;
  signerId: string;
  standard: string;
  quote?: Record<string, unknown>;
}

/** 机密报价结果（对上层暴露的完整报价形状）。 */
export interface ConfidentialQuoteResult {
  ok: boolean;
  error?: string | null;
  compositeType?: string;
  routeSource?: string;
  bestSource?: string;
  routeLabel?: string;
  depositAddress?: string | null;
  memo?: string | null;
  amountOut?: string;
  grossAmountOut?: string;
  feeAmountOut?: string;
  feeRecipient?: string;
  amountOutFormatted?: string | null;
  amountInUsd?: string | number | null;
  amountOutUsd?: string | number | null;
  serviceFeeBps?: number;
  confidentialQuote?: ConfidentialRawQuote | null;
  originAsset?: string;
  destinationAsset?: string;
  originChain?: string;
  destinationChain?: string;
  [field: string]: unknown;
}

function toBig(value: unknown): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    return BigInt(typeof value === 'bigint' ? value : String(value));
  } catch (_) {
    return null;
  }
}

function positiveBig(value: unknown): bigint | null {
  const big = toBig(value);
  return big !== null && big > 0n ? big : null;
}

/** 费率归一：非有限值回退默认值，负数归零，四舍五入取整。 */
export function normalizeConfidentialFeeBps(feeBps: unknown, fallback = PLATFORM_FEE_BPS): number {
  const num = Number(feeBps);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_CONFIDENTIAL_FEE_BPS, Math.round(num));
}

/** 滑点归一：与 near.com 客户端一致——0/缺失/非数字一律回落 100bps。 */
export function normalizeConfidentialSlippageBps(slippageBps: unknown): number {
  const num = Number(slippageBps);
  return num || 100;
}

/** 正整数原始金额校验。 */
export function isValidConfidentialRawAmount(amountRaw: unknown): boolean {
  const str = String(amountRaw === null || amountRaw === undefined ? '' : amountRaw).trim();
  return RAW_AMOUNT_RE.test(str) && BigInt(str) > 0n;
}

/**
 * 机密报价选择校验：金额 → 资产可用性 → 同资产拦截。
 * 顺序与旧实现一致，便于两侧比对；错误码由调用方翻译。
 */
export function validateConfidentialQuoteSelection({
  amountRaw = '0',
  originAsset = '',
  destinationAsset = '',
  fromBlockchain = '',
  toBlockchain = ''
}: {
  amountRaw?: unknown;
  originAsset?: unknown;
  destinationAsset?: unknown;
  fromBlockchain?: unknown;
  toBlockchain?: unknown;
} = {}): ConfidentialFailure | ConfidentialSelectionOk {
  const amount = String(amountRaw === null || amountRaw === undefined ? '' : amountRaw).trim();
  if (!RAW_AMOUNT_RE.test(amount) || BigInt(amount) <= 0n) {
    return { ok: false, error: 'invalid-amount' };
  }
  if (!NEP141_RE.test(String(originAsset || '')) || !NEP141_RE.test(String(destinationAsset || ''))) {
    return { ok: false, error: 'unsupported-token' };
  }
  if (String(originAsset).toLowerCase() === String(destinationAsset).toLowerCase()
    && String(fromBlockchain || '').toLowerCase() === String(toBlockchain || '').toLowerCase()) {
    return { ok: false, error: 'same-asset' };
  }
  return { ok: true, amountRaw: amount };
}

/** 报价输出拆分：gross → 平台手续费 → net（不足扣费时净额等于毛额）。 */
export function computeConfidentialQuoteSplit({
  grossOutRaw = '0',
  feeBps = PLATFORM_FEE_BPS
}: { grossOutRaw?: unknown; feeBps?: unknown } = {}): ConfidentialFailure | ConfidentialQuoteSplitOk {
  const grossStr = String(grossOutRaw === null || grossOutRaw === undefined ? '' : grossOutRaw);
  const grossOut = positiveBig(grossStr);
  if (grossOut === null) return { ok: false, error: 'invalid-gross-out' };
  const bps = normalizeConfidentialFeeBps(feeBps, PLATFORM_FEE_BPS);
  const feeRaw = bps > 0 ? (grossOut * BigInt(bps)) / 10000n : 0n;
  const netOut = grossOut > feeRaw ? grossOut - feeRaw : grossOut;
  return { ok: true, grossOut, feeRaw, netOut, feeBps: bps };
}

/** 净输出 USD 展示值：无有效 USD 报价时原样（或 null），绝不编造。 */
export function computeConfidentialNetUsd({
  grossOutUsd = null,
  feeBps = PLATFORM_FEE_BPS
}: { grossOutUsd?: string | number | null; feeBps?: unknown } = {}): string | number | null {
  const bps = normalizeConfidentialFeeBps(feeBps, PLATFORM_FEE_BPS);
  const usdNum = grossOutUsd ? Number(grossOutUsd) : NaN;
  if (Number.isFinite(usdNum) && usdNum > 0) {
    return (usdNum * (1 - bps / 10000)).toFixed(4);
  }
  return grossOutUsd || null;
}

/**
 * 机密兑换入金金额前置校验：金额与机密账户可用余额取较小值，
 * 避免小额入金偏差触发 RPC 侧余额不足。余额未知时保留原金额。
 */
export function resolveConfidentialSwapInputAmount({
  amountRaw = '0',
  balances = null,
  originAsset = ''
}: {
  amountRaw?: unknown;
  balances?: ConfidentialBalanceRow[] | null;
  originAsset?: unknown;
} = {}): ConfidentialFailure | ConfidentialAmountOk {
  const requested = positiveBig(amountRaw);
  if (requested === null) return { ok: false, error: 'invalid-amount' };
  let swapIn = requested;
  if (Array.isArray(balances)) {
    const target = String(originAsset || '').toLowerCase();
    const hit = balances.find((b) => b && String(b.tokenId || '').toLowerCase() === target);
    const available = hit && RAW_AMOUNT_RE.test(String(hit.available)) ? BigInt(String(hit.available)) : null;
    if (available !== null && available > 0n && available < swapIn) swapIn = available;
  }
  if (swapIn <= 0n) return { ok: false, error: 'insufficient-confidential-balance' };
  return { ok: true, amountRaw: swapIn };
}

/** 续跑状态：已有 depositAddress/intentHash/settledOut 时跳过 Step A 的已成交部分。 */
export function restoreConfidentialSwapProgress({
  swapDepositAddress = '',
  swapIntentHash = '',
  settledOutRaw = ''
}: { swapDepositAddress?: unknown; swapIntentHash?: unknown; settledOutRaw?: unknown } = {}): {
  depositAddress: string;
  intentHash: string;
  settledOut: string;
  settled: boolean;
} {
  const settled = positiveBig(settledOutRaw) !== null;
  return {
    depositAddress: String(swapDepositAddress || '').trim(),
    intentHash: String(swapIntentHash || '').trim(),
    settledOut: settled ? String(settledOutRaw) : '0',
    settled
  };
}

/** near.com 状态字符串归一。 */
export function classifyConfidentialSwapStatus(status: unknown): string {
  const upper = String(status || '').toUpperCase();
  if (upper === 'SUCCESS') return CONFIDENTIAL_SWAP_STATUS.SETTLED;
  if (upper === 'FAILED') return CONFIDENTIAL_SWAP_STATUS.FAILED;
  if (upper === 'REFUNDED') return CONFIDENTIAL_SWAP_STATUS.REFUNDED;
  return CONFIDENTIAL_SWAP_STATUS.PENDING;
}

/** 轮询决策：settled / failed / timeout / continue。 */
export function decideConfidentialSwapPoll({
  status = '',
  now = Date.now(),
  deadline = 0
}: { status?: unknown; now?: number; deadline?: number } = {}): { action: string; kind: string } {
  const kind = classifyConfidentialSwapStatus(status);
  if (kind === CONFIDENTIAL_SWAP_STATUS.SETTLED) return { action: 'settled', kind };
  if (kind === CONFIDENTIAL_SWAP_STATUS.FAILED || kind === CONFIDENTIAL_SWAP_STATUS.REFUNDED) {
    return { action: 'failed', kind };
  }
  if (deadline > 0 && now >= deadline) return { action: 'timeout', kind };
  return { action: 'continue', kind };
}

/**
 * 平台手续费收取决策：费率、USD 下限、收款人是否等于签名人、目标金额是否为 0 全部前置判定。
 * 返回的 targetFeeRaw 只在 shouldCollect 时有意义。
 */
export function decideConfidentialFeeCollection({
  settledOutRaw = '0',
  feeBps = PLATFORM_FEE_BPS,
  quoteOutUsd = null,
  minFeeUsd = CONFIDENTIAL_MIN_FEE_USD,
  feeRecipient = '',
  signerId = ''
}: {
  settledOutRaw?: unknown;
  feeBps?: unknown;
  quoteOutUsd?: string | number | null;
  minFeeUsd?: number;
  feeRecipient?: unknown;
  signerId?: unknown;
} = {}): { shouldCollect: boolean; targetFeeRaw: bigint; estFeeUsd: number | null; feeBps: number } {
  const settled = positiveBig(settledOutRaw);
  const bps = normalizeConfidentialFeeBps(feeBps, PLATFORM_FEE_BPS);
  const usdNum = quoteOutUsd ? Number(quoteOutUsd) : NaN;
  const estFeeUsd = Number.isFinite(usdNum) && bps > 0 ? (usdNum * bps) / 10000 : null;
  const minUsd = Number.isFinite(Number(minFeeUsd)) ? Number(minFeeUsd) : CONFIDENTIAL_MIN_FEE_USD;
  const aboveMin = estFeeUsd === null || estFeeUsd >= minUsd;
  const selfRecipient = Boolean(feeRecipient) && String(feeRecipient).toLowerCase() === String(signerId).toLowerCase();
  const targetFeeRaw = settled !== null && bps > 0 ? (settled * BigInt(bps)) / 10000n : 0n;
  const shouldCollect = Boolean(bps > 0 && aboveMin && feeRecipient && !selfRecipient && targetFeeRaw > 0n);
  return { shouldCollect, targetFeeRaw, estFeeUsd, feeBps: bps };
}

/** 提现金额 = 已结算输出 − 已实收手续费；必须为正。 */
export function computeConfidentialWithdrawAmount({
  settledOutRaw = '0',
  feeSentRaw = '0'
}: { settledOutRaw?: unknown; feeSentRaw?: unknown } = {}): ConfidentialFailure | ConfidentialAmountOk {
  const settled = toBig(settledOutRaw);
  if (settled === null || settled <= 0n) return { ok: false, error: 'invalid-settled-out' };
  const feeSent = toBig(feeSentRaw);
  const sent = feeSent !== null && feeSent > 0n ? feeSent : 0n;
  const amountRaw = settled - sent;
  if (amountRaw <= 0n) return { ok: false, error: 'non-positive-withdraw' };
  return { ok: true, amountRaw };
}

/** 机密交换报价请求体（dry 报价不带幂等键；真实下单必须带）。 */
export function buildConfidentialSwapQuoteBody({
  dry = true,
  originAsset = '',
  destinationAsset = '',
  amountRaw = '0',
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  userAddress = '',
  idempotencyKey = '',
  now = Date.now()
}: {
  dry?: boolean;
  originAsset?: string;
  destinationAsset?: string;
  amountRaw?: unknown;
  slippageBps?: unknown;
  userAddress?: string;
  idempotencyKey?: string;
  now?: number;
} = {}): ConfidentialSwapQuoteBody {
  const body: ConfidentialSwapQuoteBody = {
    dry: Boolean(dry),
    swapType: 'EXACT_INPUT',
    originAsset,
    destinationAsset,
    amount: String(amountRaw),
    slippageTolerance: normalizeConfidentialSlippageBps(slippageBps),
    deadline: new Date(now + CONFIDENTIAL_QUOTE_TTL_MS).toISOString(),
    userAddress,
    authMethod: 'near'
  };
  if (!dry && idempotencyKey) body.idempotencyKey = idempotencyKey;
  return body;
}

/** 机密入金报价请求体（origin 与 destination 走同一个路由资产）。 */
export function buildConfidentialDepositQuoteBody({
  routingAsset = '',
  originChain = '',
  accountId = '',
  amountRaw = '0',
  now = Date.now()
}: {
  routingAsset?: string;
  originChain?: string;
  accountId?: string;
  amountRaw?: unknown;
  now?: number;
} = {}): ConfidentialDepositQuoteBody {
  return {
    originAsset: routingAsset,
    destinationAsset: routingAsset,
    originChain,
    accountId,
    amount: String(amountRaw),
    deadline: new Date(now + CONFIDENTIAL_DEPOSIT_TTL_MS).toISOString()
  };
}

/** 机密提现（到目标链收款人）请求体。 */
export function buildConfidentialWithdrawQuoteBody({
  originAsset = '',
  destinationAsset = '',
  amountRaw = '0',
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  userAddress = '',
  recipient = '',
  destinationChainName = '',
  now = Date.now()
}: {
  originAsset?: string;
  destinationAsset?: string;
  amountRaw?: unknown;
  slippageBps?: unknown;
  userAddress?: string;
  recipient?: string;
  destinationChainName?: string;
  now?: number;
} = {}): ConfidentialWithdrawQuoteBody {
  return {
    dry: false,
    slippageTolerance: normalizeConfidentialSlippageBps(slippageBps),
    originAsset,
    destinationAsset,
    amount: String(amountRaw),
    deadline: new Date(now + CONFIDENTIAL_QUOTE_TTL_MS).toISOString(),
    userAddress,
    authMethod: 'near',
    swapType: 'EXACT_INPUT',
    displayRecipient: recipient,
    recipient,
    recipientType: 'DESTINATION_CHAIN',
    destinationChainName,
    isConfidential: true
  };
}

/** 平台手续费提现（机密内部转账，滑点固定 0，收款方为机密账户）。 */
export function buildConfidentialFeeWithdrawQuoteBody({
  assetId = '',
  amountRaw = '0',
  userAddress = '',
  feeRecipient = '',
  now = Date.now()
}: {
  assetId?: string;
  amountRaw?: unknown;
  userAddress?: string;
  feeRecipient?: string;
  now?: number;
} = {}): ConfidentialWithdrawQuoteBody {
  return {
    dry: false,
    slippageTolerance: 0,
    originAsset: assetId,
    destinationAsset: assetId,
    amount: String(amountRaw),
    deadline: new Date(now + CONFIDENTIAL_QUOTE_TTL_MS).toISOString(),
    userAddress,
    authMethod: 'near',
    swapType: 'EXACT_INPUT',
    displayRecipient: `nearcom:${feeRecipient}`,
    recipient: feeRecipient,
    recipientType: 'CONFIDENTIAL_INTENTS',
    isConfidential: true
  };
}

/** 机密意图请求体；交换报价需附带去掉平台 appFee 的 quote（避免二次计费）。 */
export function buildConfidentialIntentBody({
  depositAddress = '',
  signerId = '',
  quote = null
}: {
  depositAddress?: string;
  signerId?: string;
  quote?: Record<string, unknown> | null;
} = {}): ConfidentialIntentBody {
  const body: ConfidentialIntentBody = { depositAddress, signerId, standard: 'nep413' };
  if (quote && typeof quote === 'object') {
    const { appFee: _ignoredAppFee, ...quoteWithoutAppFee } = quote;
    body.quote = quoteWithoutAppFee;
  }
  return body;
}

/**
 * 机密报价结果拼装（净额/费用/文案唯一实现；十进制格式化由调用方注入 formatAmount）。
 * 毛额缺失或非正数直接 ok:false，绝不给出 0 成交的“成功”报价。
 */
export function buildConfidentialQuoteResult({
  raw = null,
  feeBps = PLATFORM_FEE_BPS,
  destDecimals = 0,
  formatAmount = null,
  originAsset = '',
  destinationAsset = '',
  originChain = '',
  destinationChain = '',
  feeRecipient = ''
}: {
  raw?: ConfidentialRawQuote | null;
  feeBps?: unknown;
  destDecimals?: number;
  formatAmount?: FormatAmount;
  originAsset?: string;
  destinationAsset?: string;
  originChain?: string;
  destinationChain?: string;
  feeRecipient?: string;
} = {}): ConfidentialQuoteResult {
  const quote = raw && raw.quote ? raw.quote : null;
  if (!quote) return { ok: false, error: 'invalid-quote' };
  const split = computeConfidentialQuoteSplit({ grossOutRaw: quote.amountOut, feeBps });
  if (!split.ok) return { ok: false, error: split.error };
  const netOutStr = split.netOut.toString();
  return {
    ok: true,
    compositeType: CONFIDENTIAL_SWAP_COMPOSITE,
    routeSource: 'NEARCOM_CONFIDENTIAL_1CS',
    bestSource: 'near.com 1CS',
    routeLabel: '⚡ Confidential Intents',
    depositAddress: null,
    memo: null,
    amountOut: netOutStr,
    grossAmountOut: split.grossOut.toString(),
    feeAmountOut: split.feeRaw.toString(),
    feeRecipient,
    amountOutFormatted: typeof formatAmount === 'function' ? formatAmount(netOutStr, destDecimals) : null,
    amountInUsd: quote.amountInUsd || null,
    amountOutUsd: computeConfidentialNetUsd({ grossOutUsd: quote.amountOutUsd, feeBps }),
    serviceFeeBps: split.feeBps,
    confidentialQuote: raw,
    originAsset, destinationAsset, originChain, destinationChain,
    error: null
  };
}
