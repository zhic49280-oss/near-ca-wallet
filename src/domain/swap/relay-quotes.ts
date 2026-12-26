// Domain 层 · Relay 报价工具、候选比选与 1Click 校验纯函数。
import type { SwapQuotePayload } from './client-types.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';

export const ONE_CLICK_DIRECT_PREFIX_RE = /^(nep141:|1cs_v1:)/i;
export const RELAY_DEFAULT_SERVICE_FEE_BPS = PLATFORM_FEE_BPS;
export const RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS = 3_500;
export const RELAY_SMART_GRACE_AFTER_LEGACY_MS = 2_000;
export const RELAY_PREFER_SIMPLE_TOLERANCE_BPS = 30;

export function positiveBig(value: unknown): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  const text = typeof value === 'bigint' ? value.toString() : String(value);
  if (!/^\d+$/.test(text)) return null;
  try {
    const big = BigInt(text);
    return big > 0n ? big : null;
  } catch (_) {
    return null;
  }
}

export function formatOrNull(formatAmount: unknown, raw: unknown, decimals: unknown): string | null {
  return typeof formatAmount === 'function' ? (formatAmount as (value: unknown, decimals: unknown) => string)(String(raw), decimals) : null;
}

export function resolveServiceFeeBps(quote: Record<string, unknown> | null, fallbackBps: number = RELAY_DEFAULT_SERVICE_FEE_BPS, { nullAsMissing = false }: { nullAsMissing?: unknown } = {}): number | null {
  const value = quote ? quote.serviceFeeBps : undefined;
  if (value === undefined) return fallbackBps;
  if (nullAsMissing && value === null) return fallbackBps;
  return value as number | null;
}

export function isPositiveQuoteAmount(value: unknown): boolean {
  return positiveBig(value) !== null;
}

export function isOneClickDirectAsset(assetId: unknown): boolean {
  return ONE_CLICK_DIRECT_PREFIX_RE.test(String(assetId || ''));
}

export function planRelayQuoteFanout({ fastDirectPair = false, hasConfidentialCreds = false }: { fastDirectPair?: unknown; hasConfidentialCreds?: unknown } = {}) {
  if (fastDirectPair) {
    // 直连对也保留 near.com 候选：1Click 对 wrap.near 等资产可能无报价，
    // 有凭据时必须让 1CS 有机会给出一步跨链单（成功路径仍然是 1Click 先返回）。
    return { mode: 'fast_direct', confidentialTimeoutMs: hasConfidentialCreds ? RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS : 0, smartGraceAfterLegacyMs: 0 };
  }
  return {
    mode: 'parallel',
    confidentialTimeoutMs: hasConfidentialCreds ? RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS : 0,
    smartGraceAfterLegacyMs: RELAY_SMART_GRACE_AFTER_LEGACY_MS
  };
}

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function isEvmAddress(value: unknown): boolean {
  return EVM_ADDRESS_RE.test(String(value || ''));
}

export function firstEvmAddress(candidates: unknown = []): string {
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (isEvmAddress(candidate)) return String(candidate).trim();
  }
  return '';
}

export function normalizeArcAssetContract(raw: unknown, { sentinel = '', arcUsdc = '' }: { sentinel?: unknown; arcUsdc?: unknown } = {}): string {
  const rawText = String(raw || '').trim();
  const addr = rawText || String(arcUsdc || '');
  const sentinelText = String(sentinel || '').toLowerCase();
  if (sentinelText && addr.toLowerCase() === sentinelText) return String(arcUsdc || '');
  return addr;
}

export function scaleArcNativeToUsdc6(raw: unknown): string {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!/^\d+$/.test(text)) return text;
  return (BigInt(text) / 1000000000000n).toString();
}

export function labelPrlCompositeRoute(quote: SwapQuotePayload | null): SwapQuotePayload | null {
  if (!quote || !quote.ok || quote.routeLabel || !quote.compositeType) return quote;
  let routeLabel = 'Ref Finance (v2.ref-finance.near)';
  if (quote.bridgeQuote && quote.compositeType === 'PRL_TO_NEAR_REF') {
    routeLabel = quote.refQuote && (quote.refQuote as { isDcl?: unknown }).isDcl
      ? '1Click (Pearl➔NEAR) + Rhea DCL'
      : '1Click (Pearl➔NEAR) + Ref Finance';
  } else if (quote.compositeType === 'PRL_TO_EXTERNAL' || quote.compositeType === 'EXTERNAL_TO_PRL') {
    routeLabel = 'Ref Finance (#9010) + 1Click';
  }
  return { ...quote, routeLabel };
}

export function pickBestPoolQuote(candidates: unknown = [], { getAmountOut = (candidate: Record<string, unknown>) => candidate && candidate.outBig }: { getAmountOut?: (candidate: Record<string, unknown>) => unknown } = {}) {
  const valid = [];
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const out = positiveBig(getAmountOut(candidate));
    if (out === null) continue;
    valid.push({ candidate, out });
  }
  if (valid.length === 0) return { best: null, comparedCount: 0 };
  let best = valid[0];
  for (let i = 1; i < valid.length; i += 1) {
    if (valid[i].out > best.out) best = valid[i];
  }
  return { best: best.candidate, comparedCount: valid.length };
}

export function buildPoolRouteLabel({
  bestSource = '',
  comparedCount = 1,
  bestLabel = 'Best',
  poolsLabel = null
}: { bestSource?: unknown; comparedCount?: unknown; bestLabel?: unknown; poolsLabel?: ((count: number) => string) | null } = {}) {
  const count = Number(comparedCount) || 1;
  const source = String(bestSource || '');
  if (count <= 1) return source;
  const pools = typeof poolsLabel === 'function' ? poolsLabel(count) : `${count} pools`;
  return `⚡ ${bestLabel}: ${source} (${pools})`;
}

export function classifyOneClickQuoteRequest({
  originAsset = '',
  destinationAsset = '',
  amountRaw = '',
  recipient = ''
}: { originAsset?: unknown; destinationAsset?: unknown; amountRaw?: unknown; recipient?: unknown } = {}) {
  if (!originAsset || !destinationAsset) return { ok: false, code: 'missing_assets' };
  const amount = String(amountRaw === null || amountRaw === undefined ? '' : amountRaw).trim();
  if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n) return { ok: false, code: 'invalid_amount' };
  if (!recipient) return { ok: false, code: 'missing_recipient' };
  return { ok: true, amountRaw: amount };
}
