// Domain 层 · Relay 报价工具、候选比选与 1Click 校验纯函数。
export const ONE_CLICK_DIRECT_PREFIX_RE = /^(nep141:|1cs_v1:)/i;
export const RELAY_DEFAULT_SERVICE_FEE_BPS = 25;
export const RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS = 3_500;
export const RELAY_SMART_GRACE_AFTER_LEGACY_MS = 2_000;
export const RELAY_PREFER_SIMPLE_TOLERANCE_BPS = 30;

export function positiveBig(value) {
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

export function formatOrNull(formatAmount, raw, decimals) {
  return typeof formatAmount === 'function' ? formatAmount(String(raw), decimals) : null;
}

export function resolveServiceFeeBps(quote, fallbackBps = RELAY_DEFAULT_SERVICE_FEE_BPS, { nullAsMissing = false } = {}) {
  const value = quote ? quote.serviceFeeBps : undefined;
  if (value === undefined) return fallbackBps;
  if (nullAsMissing && value === null) return fallbackBps;
  return value;
}

export function isPositiveQuoteAmount(value) {
  return positiveBig(value) !== null;
}

export function isOneClickDirectAsset(assetId) {
  return ONE_CLICK_DIRECT_PREFIX_RE.test(String(assetId || ''));
}

export function planRelayQuoteFanout({ fastDirectPair = false, hasConfidentialCreds = false } = {}) {
  if (fastDirectPair) {
    return { mode: 'fast_direct', confidentialTimeoutMs: 0, smartGraceAfterLegacyMs: 0 };
  }
  return {
    mode: 'parallel',
    confidentialTimeoutMs: hasConfidentialCreds ? RELAY_CONFIDENTIAL_QUOTE_TIMEOUT_MS : 0,
    smartGraceAfterLegacyMs: RELAY_SMART_GRACE_AFTER_LEGACY_MS
  };
}

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function isEvmAddress(value) {
  return EVM_ADDRESS_RE.test(String(value || ''));
}

export function firstEvmAddress(candidates = []) {
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (isEvmAddress(candidate)) return String(candidate).trim();
  }
  return '';
}

export function normalizeArcAssetContract(raw, { sentinel = '', arcUsdc = '' } = {}) {
  const rawText = String(raw || '').trim();
  const addr = rawText || String(arcUsdc || '');
  const sentinelText = String(sentinel || '').toLowerCase();
  if (sentinelText && addr.toLowerCase() === sentinelText) return String(arcUsdc || '');
  return addr;
}

export function scaleArcNativeToUsdc6(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!/^\d+$/.test(text)) return text;
  return (BigInt(text) / 1000000000000n).toString();
}

export function labelPrlCompositeRoute(quote) {
  if (!quote || !quote.ok || quote.routeLabel || !quote.compositeType) return quote;
  let routeLabel = 'Ref Finance (v2.ref-finance.near)';
  if (quote.bridgeQuote && quote.compositeType === 'PRL_TO_NEAR_REF') {
    routeLabel = quote.refQuote && quote.refQuote.isDcl
      ? '1Click (Pearl➔NEAR) + Rhea DCL'
      : '1Click (Pearl➔NEAR) + Ref Finance';
  } else if (quote.compositeType === 'PRL_TO_EXTERNAL' || quote.compositeType === 'EXTERNAL_TO_PRL') {
    routeLabel = 'Ref Finance (#9010) + 1Click';
  }
  return { ...quote, routeLabel };
}

export function pickBestPoolQuote(candidates = [], { getAmountOut = (candidate) => candidate && candidate.outBig } = {}) {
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
} = {}) {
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
} = {}) {
  if (!originAsset || !destinationAsset) return { ok: false, code: 'missing_assets' };
  const amount = String(amountRaw === null || amountRaw === undefined ? '' : amountRaw).trim();
  if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n) return { ok: false, code: 'invalid_amount' };
  if (!recipient) return { ok: false, code: 'missing_recipient' };
  return { ok: true, amountRaw: amount };
}
