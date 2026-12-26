import { DEFAULT_SLIPPAGE_BPS } from '../shared/defaults.ts';
// Infra 层 · EVM/NEAR 桥接目录（原 src/parts/near-intents/060-bridges.part.js 的端点、资产映射与参数归一唯一实现）。
// 只放纯数据 + 纯函数：不发请求、不做国际化、不碰 UI。
// 端点与资产映射由 Relay / LI.FI / 1Click 的公开接口约定决定，链上 id 与合约地址写死在这里，旧分片只引用不复制。
//
// 类型口径：端点、链 id、资产映射、参数归一顺序与文案（INVALID_ADDRESS / `Relay HTTP 502`）逐字不变。

/** Relay 报价端点（POST）/ LI.FI 报价端点（GET，路径拼接 /quote）。 */
import { LIFI_API_URL, RELAY_API_URL } from '../shared/endpoints.ts';
export { LIFI_API_URL, RELAY_API_URL };
import { BASE_USDC_1CLICK_ID, ARC_USDC_PRECOMPILE } from '../shared/assets.ts';
export { BASE_USDC_1CLICK_ID };
/** Arc 上的 USDC（桥接目标币）。 */
export const ARC_USDC_CONTRACT = ARC_USDC_PRECOMPILE;
/** Base USDC 的 EVM 合约地址。 */
export const BASE_USDC_EVM = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

/** 桥 provider 配置（id → 端点与请求方式）。 */
export interface BridgeProvider {
  id: string;
  label: string;
  quoteUrl: string;
  method: string;
}

/** 桥接资产映射行（EVM 域 ↔ 1Click/Intents 域成对出现）。 */
export interface BridgeAsset {
  chain: string;
  symbol: string;
  evm: string;
  intents: string | null;
  decimals: number;
}

/** 地址归一失败（两端都无效）。 */
export interface BridgeAddressFailure {
  ok: false;
  reason: string;
  from: null;
  to: null;
}

/** 地址归一成功（缺失的一端回落到另一端）。 */
export interface BridgeAddresses {
  ok: true;
  from: string;
  to: string;
}

/** 归一失败结果（文案由调用方决定）。 */
export interface BridgeQuoteFailure {
  ok: false;
  reason: string;
  provider: BridgeProvider;
}

/** 响应归一的失败结果（error 为接口 message 或 `Relay HTTP 502`）。 */
export interface BridgeQuoteError {
  ok: false;
  error: unknown;
}

/** 外部 HTTP JSON 响应最小可读面。 */
export interface BridgeHttpResponse {
  ok?: boolean;
  status?: number;
  data?: unknown;
}

/** Arc 桥（Relay/LI.FI）支持的 EVM 链 → chainId。旧分片 080 直接按链查表取 id。 */
export const ARC_BRIDGE_EVM_CHAINS = Object.freeze({
  eth: 1,
  base: 8453,
  arb: 42161,
  bsc: 56,
  arc: 5042
});

/** 可用桥列表：provider id → 端点与请求方式。旧分片的报价函数按 id 取端点，不再各自写字面量。 */
export const BRIDGE_PROVIDERS: Readonly<Record<'relay' | 'lifi', BridgeProvider>> = Object.freeze({
  relay: Object.freeze({ id: 'relay', label: 'Relay', quoteUrl: RELAY_API_URL, method: 'POST' }),
  lifi: Object.freeze({ id: 'lifi', label: 'LI.FI', quoteUrl: LIFI_API_URL, method: 'GET' })
});

/** 同一资产在“EVM 域 ↔ 1Click/Intents 域”的映射表（桥接两端币种必须成对出现）。 */
export const BRIDGE_ASSETS = Object.freeze({
  'base:usdc': Object.freeze({ chain: 'base', symbol: 'USDC', evm: BASE_USDC_EVM, intents: BASE_USDC_1CLICK_ID, decimals: 6 }) as BridgeAsset,
  'arc:usdc': Object.freeze({ chain: 'arc', symbol: 'USDC', evm: ARC_USDC_CONTRACT, intents: null, decimals: 6 }) as BridgeAsset
});

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** EVM 地址是否有效（桥接两端只接受 0x 20 字节地址）。 */
export function isValidBridgeEvmAddress(value: unknown): boolean {
  return EVM_ADDRESS_RE.test(String(value || ''));
}

/** 可用桥 provider id 列表（供旧分片按顺序尝试）。 */
export function listBridgeProviders(): string[] {
  return Object.keys(BRIDGE_PROVIDERS);
}

/**
 * 桥接两端地址归一：优先用自己的地址，缺失的一端回落到另一端。
 * 两端都无效时返回 `{ ok: false, reason: 'INVALID_ADDRESS' }`，文案由调用方决定。
 */
export function normalizeBridgeAddresses({ user, recipient }: { user?: unknown; recipient?: unknown } = {}): BridgeAddresses | BridgeAddressFailure {
  const validUser = isValidBridgeEvmAddress(user) ? String(user) : '';
  const validRecipient = isValidBridgeEvmAddress(recipient) ? String(recipient) : validUser;
  const from = validUser || validRecipient;
  const to = validRecipient || validUser;
  if (!from) return { ok: false, reason: 'INVALID_ADDRESS', from: null, to: null };
  return { ok: true, from, to };
}

/** Relay 请求体（EXACT_INPUT；slippageTolerance 只在合法正数时带）。 */
export interface RelayQuoteRequestBody {
  user: string;
  recipient: string;
  originChainId: number;
  destinationChainId: number;
  originCurrency?: unknown;
  destinationCurrency?: unknown;
  amount: string;
  tradeType: string;
  slippageTolerance?: string;
}

/** Relay 请求归一成功结果。 */
export interface RelayQuoteRequest {
  ok: true;
  provider: BridgeProvider;
  url: string;
  body: RelayQuoteRequestBody;
}

/** buildRelayQuoteRequest 入参。 */
export interface RelayQuoteRequestInput {
  user?: unknown;
  recipient?: unknown;
  originChainId?: unknown;
  destinationChainId?: unknown;
  originCurrency?: unknown;
  destinationCurrency?: unknown;
  amount?: string | number;
  slippageBps?: number;
}

/**
 * Relay 报价请求体归一（EXACT_INPUT；slippageTolerance 只在合法正数时带上）。
 * 地址无效时返回 `{ ok: false, reason: 'INVALID_ADDRESS' }`。
 */
export function buildRelayQuoteRequest({
  user,
  recipient,
  originChainId,
  destinationChainId,
  originCurrency,
  destinationCurrency,
  amount,
  slippageBps = DEFAULT_SLIPPAGE_BPS
}: RelayQuoteRequestInput = {}): RelayQuoteRequest | BridgeQuoteFailure {
  const addresses = normalizeBridgeAddresses({ user, recipient });
  if (!addresses.ok) return { ok: false, reason: addresses.reason, provider: BRIDGE_PROVIDERS.relay };
  const body: RelayQuoteRequestBody = {
    user: addresses.from,
    recipient: addresses.to,
    originChainId: Number(originChainId),
    destinationChainId: Number(destinationChainId),
    originCurrency,
    destinationCurrency,
    amount: String(amount),
    tradeType: 'EXACT_INPUT'
  };
  if (Number.isFinite(Number(slippageBps)) && Number(slippageBps) > 0) {
    body.slippageTolerance = String(Math.round(Number(slippageBps)));
  }
  return { ok: true, provider: BRIDGE_PROVIDERS.relay, url: BRIDGE_PROVIDERS.relay.quoteUrl, body };
}

/** LI.FI 请求归一成功结果。 */
export interface LifiQuoteRequest {
  ok: true;
  provider: BridgeProvider;
  url: string;
}

/** buildLifiQuoteRequest 入参。 */
export interface LifiQuoteRequestInput {
  fromChain?: string | number | boolean;
  toChain?: string | number | boolean;
  fromToken?: string | number | boolean;
  toToken?: string | number | boolean;
  fromAmount?: string | number | boolean;
  fromAddress?: unknown;
  toAddress?: unknown;
  slippageBps?: number;
}

/** LI.FI 报价 URL 归一（slippage 用 4 位小数比例）。地址无效时返回 `{ ok: false, reason: 'INVALID_ADDRESS' }`。 */
export function buildLifiQuoteRequest({
  fromChain,
  toChain,
  fromToken,
  toToken,
  fromAmount,
  fromAddress,
  toAddress,
  slippageBps = DEFAULT_SLIPPAGE_BPS
}: LifiQuoteRequestInput = {}): LifiQuoteRequest | BridgeQuoteFailure {
  const addresses = normalizeBridgeAddresses({ user: fromAddress, recipient: toAddress });
  if (!addresses.ok) return { ok: false, reason: addresses.reason, provider: BRIDGE_PROVIDERS.lifi };
  const slip = ((Number(slippageBps) || 100) / 10000).toFixed(4);
  const url = `${BRIDGE_PROVIDERS.lifi.quoteUrl}/quote?fromChain=${encodeURIComponent(fromChain as string)}`
    + `&toChain=${encodeURIComponent(toChain as string)}`
    + `&fromToken=${encodeURIComponent(fromToken as string)}`
    + `&toToken=${encodeURIComponent(toToken as string)}`
    + `&fromAmount=${encodeURIComponent(fromAmount as string)}`
    + `&fromAddress=${encodeURIComponent(addresses.from)}`
    + `&toAddress=${encodeURIComponent(addresses.to)}`
    + `&slippage=${slip}`;
  return { ok: true, provider: BRIDGE_PROVIDERS.lifi, url };
}

/** 报价响应里的金额对象（amount 可能是数字或字符串）。 */
interface QuoteCurrencyAmount {
  amount?: unknown;
  amountFormatted?: unknown;
  amountUsd?: unknown;
}

/** Relay 响应可读面（只取 currencyIn/currencyOut/steps）。 */
interface RelayQuoteData {
  details?: { currencyIn?: QuoteCurrencyAmount | null; currencyOut?: QuoteCurrencyAmount | null } | null;
  steps?: unknown;
}

/** LI.FI 响应可读面（只取 estimate / transactionRequest）。 */
interface LifiQuoteData {
  estimate?: { toAmount?: unknown; fromAmountUSD?: unknown; toAmountUSD?: unknown } | null;
  transactionRequest?: unknown;
}

/** Relay 响应归一成功结果。 */
export interface RelayQuoteParsed {
  ok: true;
  provider: string;
  amountOut: string;
  amountOutFormatted: string | null;
  amountInUsd: string | null;
  amountOutUsd: string | null;
  steps: unknown;
  details: RelayQuoteData['details'];
}

/** LI.FI 响应归一成功结果。 */
export interface LifiQuoteParsed {
  ok: true;
  provider: string;
  amountOut: string;
  amountInUsd: string | null;
  amountOutUsd: string | null;
  transactionRequest: unknown;
  estimate: LifiQuoteData['estimate'];
}

function httpFailure(provider: BridgeProvider, resp: BridgeHttpResponse | null | undefined, label: string): BridgeQuoteError {
  const data = (resp && resp.data) || {};
  return { ok: false, error: (data as { message?: unknown }).message || `${label} HTTP ${(resp && resp.status) || 'ERR'}` };
}

/** Relay 报价响应归一：输出金额必须是正整数最小单位，否则按 HTTP 失败处理。 */
export function parseRelayQuoteResponse(resp: BridgeHttpResponse | null | undefined): RelayQuoteParsed | BridgeQuoteError {
  const data = (resp && resp.data) || {};
  const quoteData = data as RelayQuoteData;
  const details = quoteData.details || {};
  const outObj = details.currencyOut;
  const inObj = details.currencyIn;
  const outAmount = outObj && outObj.amount !== undefined && outObj.amount !== null ? String(outObj.amount) : '';
  if (!resp || !resp.ok || !outObj || !/^\d+$/.test(outAmount) || BigInt(outAmount) <= 0n) {
    return httpFailure(BRIDGE_PROVIDERS.relay, resp, 'Relay');
  }
  return {
    ok: true,
    provider: 'Relay',
    amountOut: outAmount,
    amountOutFormatted: outObj.amountFormatted ? String(outObj.amountFormatted) : null,
    amountInUsd: inObj && inObj.amountUsd ? String(inObj.amountUsd) : null,
    amountOutUsd: outObj.amountUsd ? String(outObj.amountUsd) : null,
    steps: Array.isArray(quoteData.steps) ? quoteData.steps : [],
    details: quoteData.details
  };
}

/** LI.FI 报价响应归一：estimate.toAmount 必须是正整数最小单位，否则按 HTTP 失败处理。 */
export function parseLifiQuoteResponse(resp: BridgeHttpResponse | null | undefined): LifiQuoteParsed | BridgeQuoteError {
  const data = (resp && resp.data) || {};
  const quoteData = data as LifiQuoteData;
  const est = quoteData.estimate;
  const toAmount = est && est.toAmount !== undefined && est.toAmount !== null ? String(est.toAmount) : '';
  if (!resp || !resp.ok || !est || !/^\d+$/.test(toAmount) || BigInt(toAmount) <= 0n) {
    return httpFailure(BRIDGE_PROVIDERS.lifi, resp, 'LI.FI');
  }
  return {
    ok: true,
    provider: 'LI.FI',
    amountOut: toAmount,
    amountInUsd: est.fromAmountUSD ? String(est.fromAmountUSD) : null,
    amountOutUsd: est.toAmountUSD ? String(est.toAmountUSD) : null,
    transactionRequest: quoteData.transactionRequest || null,
    estimate: est
  };
}
