// Domain 层 · Send 跨链报价的缓存与请求计划（纯函数；网络调用留在旧层）。
// 依赖规则：不 import UI / Chains / Infra；精度换算与退款地址由调用方注入。
//
// 类型口径：quote 由 1Click 返回（外部边界），缓存只读取 key/ts/quote；
// 请求参数顺序与 dry 语义完全不变。

import type { SendAssetLike } from './preflight.ts';
import { PLATFORM_FEE_BPS } from '../swap/service-fee-policy.ts';

export const SEND_CROSS_QUOTE_TTL_MS = 15_000;
export const SEND_CROSS_QUOTE_DEBOUNCE_MS = 350;
export const SEND_CROSS_QUOTE_SLIPPAGE_BPS = 100;
export const SEND_CROSS_APP_FEE_BPS_FALLBACK = PLATFORM_FEE_BPS;

/** 报价缓存槽（state 里的 { key, ts, quote }）。 */
export interface SendCrossQuoteCache {
  key?: string | null;
  ts?: number | string | null;
  quote?: unknown;
  [field: string]: unknown;
}

/** 报价缓存键入参。 */
export interface SendCrossQuoteKeyArgs {
  walletId?: string | null;
  originAssetId?: string | null;
  destinationAssetId?: string | null;
  amountRaw?: string | number | null;
  recipient?: string | null;
}

/** 精度换算端口（1Click intents.toBaseUnits）。 */
export interface SendCrossQuoteIntentsPort {
  toBaseUnits?: (amountText: string, decimals: number | string) => string;
  [field: string]: unknown;
}

/** 1Click 报价请求体（dry / 真实完全同参，只有 dry 不同）。 */
export interface SendCrossQuoteRequest {
  originAsset: string;
  destinationAsset: string;
  amountRaw: string;
  slippageBps: number;
  recipient: string;
  refundTo: string;
  depositType: string;
  recipientType: string;
  appFeeBps: number;
  dry: boolean;
}

/** 报价计划（缓存键 + 请求体）。 */
export interface SendCrossQuotePlan {
  key: string;
  originAssetId: string;
  amountRaw: string;
  request: SendCrossQuoteRequest;
}

/** planSendCrossQuoteRequest 入参。 */
export interface PlanSendCrossQuoteRequestArgs {
  walletId?: string | null;
  asset?: SendAssetLike | null;
  destAsset?: SendAssetLike | null;
  rawAmountStr?: string | number | null;
  recipient?: string | null;
  refundTo?: string | null;
  decimals?: number | string;
  appFeeBps?: number;
  dry?: boolean;
  intents?: SendCrossQuoteIntentsPort | null;
  resolveOneClickId?: ((asset: SendAssetLike, chain: string) => string | null | undefined) | null;
}

export function buildSendCrossQuoteKey({
  walletId = '',
  originAssetId = '',
  destinationAssetId = '',
  amountRaw = '',
  recipient = ''
}: SendCrossQuoteKeyArgs = {}): string {
  return [walletId, originAssetId, destinationAssetId, amountRaw, recipient]
    .map((p) => String(p === undefined || p === null ? '' : p))
    .join('|');
}

/** 缓存是否新鲜（同一 key 且在 TTL 内）。 */
export function isSendCrossQuoteFresh({
  cached = null,
  key = '',
  now = Date.now(),
  ttlMs = SEND_CROSS_QUOTE_TTL_MS
}: { cached?: SendCrossQuoteCache | null; key?: string; now?: number; ttlMs?: number } = {}): boolean {
  if (!cached || !key || cached.key !== key || !cached.quote) return false;
  return (Number(now) - Number(cached.ts || 0)) < Number(ttlMs);
}

export function resolveSendCrossAppFeeBps(appFeeConfig: Record<string, unknown> | null = null): number {
  const raw = appFeeConfig && Number(appFeeConfig.SEND_CROSS_CHAIN_BPS);
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : SEND_CROSS_APP_FEE_BPS_FALLBACK;
}

/**
 * 组装 1Click 报价请求（dry / 真实各一次，参数完全相同，只有 dry 不同）。
 * 金额为 0 或精度换算失败时返回 null —— 调用方必须跳过请求，绝不发空金额。
 */
export function planSendCrossQuoteRequest({
  walletId = '',
  asset = null,
  destAsset = null,
  rawAmountStr = '',
  recipient = '',
  refundTo = '',
  decimals = 8,
  appFeeBps = SEND_CROSS_APP_FEE_BPS_FALLBACK,
  dry = true,
  intents = null,
  resolveOneClickId = null
}: PlanSendCrossQuoteRequestArgs = {}): SendCrossQuotePlan | null {
  if (!asset || !destAsset || !recipient) return null;
  const originAssetId = typeof resolveOneClickId === 'function'
    ? (resolveOneClickId(asset, asset.blockchain as string) || asset.assetId)
    : asset.assetId;
  if (!originAssetId || !destAsset.assetId) return null;
  const toBaseUnits = intents && typeof intents.toBaseUnits === 'function' ? intents.toBaseUnits : null;
  const amountRaw = toBaseUnits
    ? toBaseUnits(String(rawAmountStr || ''), decimals)
    : String(rawAmountStr || '');
  if (!amountRaw || String(amountRaw) === '0') return null;
  const request: SendCrossQuoteRequest = {
    originAsset: originAssetId,
    destinationAsset: destAsset.assetId,
    amountRaw: String(amountRaw),
    slippageBps: SEND_CROSS_QUOTE_SLIPPAGE_BPS,
    recipient,
    refundTo: refundTo || '',
    depositType: 'ORIGIN_CHAIN',
    recipientType: 'DESTINATION_CHAIN',
    appFeeBps,
    dry: Boolean(dry)
  };
  return {
    key: buildSendCrossQuoteKey({
      walletId: String(walletId || ''),
      originAssetId,
      destinationAssetId: destAsset.assetId,
      amountRaw: String(amountRaw),
      recipient
    }),
    originAssetId,
    amountRaw: String(amountRaw),
    request
  };
}
