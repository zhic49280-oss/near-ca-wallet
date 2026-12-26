import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · NEAR 同链币对交换：请求参数归一（合约解析/输出精度）与比价候选排序。
// 纯计算：不做网络请求、不 import Chains 或 Infra；链上报价由旧分片通过已迁的 Chains 适配器拿到后注入这里。
// 为什么放在 Domain：同一份比价/归一规则被 near-intents 050（比价）与限价/后续单复用，
// 放在旧分片里会再长出第二份。

/** 币对请求里只读的代币字段。 */
interface NearPairTokenLike {
  assetId?: unknown;
  contractAddress?: unknown;
  decimals?: unknown;
}

/** 输出金额格式化：最小单位整数字符串 → 十进制字符串（与旧层 fromBaseUnits 完全等价，不丢精度、不去科学计数法）。 */
export function formatBaseUnitsExact(raw: unknown, decimals: unknown = 0): string {
  const decNum = Number(decimals);
  const dec = Number.isInteger(decNum) && decNum >= 0 ? decNum : (decNum || 0);
  const text = String(raw === undefined || raw === null ? '0' : raw).trim();
  if (!/^\d+$/.test(text) || /^0+$/.test(text)) return '0';
  if (dec === 0) return text.replace(/^0+/, '') || '0';
  const padded = text.padStart(dec + 1, '0');
  const splitIdx = padded.length - dec;
  const whole = padded.slice(0, splitIdx).replace(/^0+/, '') || '0';
  const frac = padded.slice(splitIdx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

/**
 * 币对请求归一：把 UI 传入的代币对象解析成 NEAR 合约 ID，并确定输出币精度。
 * 与旧分片表达式一一对应：
 * - 合约优先取 `contractAddress`，其次按 assetId 解析（注入 extractContract），最后回落 wrap.near；
 * - 输出精度优先取代币记录上的 decimals，否则交给注入的 resolveDecimals。
 */
export function normalizeNearPairSwapRequest({
  fromToken,
  toToken,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  resolveDecimals,
  extractContract,
  fallbackContract = 'wrap.near'
}: {
  fromToken?: unknown;
  toToken?: unknown;
  amountRaw?: unknown;
  slippageBps?: unknown;
  resolveDecimals?: ((assetId: unknown) => unknown) | null;
  extractContract?: ((assetId: unknown) => unknown) | null;
  fallbackContract?: unknown;
} = {}) {
  const from = (fromToken && typeof fromToken === 'object' ? fromToken : {}) as NearPairTokenLike;
  const to = (toToken && typeof toToken === 'object' ? toToken : {}) as NearPairTokenLike;
  const extract = typeof extractContract === 'function' ? extractContract : () => null;
  const resolve = typeof resolveDecimals === 'function' ? resolveDecimals : () => 18;
  const tokenInContract = from.contractAddress || extract(from.assetId) || fallbackContract;
  const tokenOutContract = to.contractAddress || extract(to.assetId) || fallbackContract;
  const outDecimals = typeof to.decimals === 'number' ? to.decimals : resolve(to.assetId);
  return {
    tokenInContract,
    tokenOutContract,
    amtStr: String(amountRaw === undefined || amountRaw === null ? '0' : amountRaw).trim(),
    slippageBps,
    outDecimals
  };
}

/**
 * 单条报价 → 比价候选；输出金额不是正整数最小单位时返回 null（旧分片 pushCand 的同一套过滤）。
 * `amountOutFormatted` 保留源报价给的文案，缺失时用 formatBaseUnitsExact 兜底。
 */
export function normalizeNearPairQuote({ source, quote, defaultFeeBps = 0, outDecimals = 18 }: { source?: unknown; quote?: Record<string, unknown> | null; defaultFeeBps?: unknown; outDecimals?: unknown } = {}) {
  if (!quote || !quote.ok || !quote.amountOut) return null;
  const amountOut = String(quote.amountOut);
  if (!/^\d+$/.test(amountOut)) return null;
  const outBig = BigInt(amountOut);
  if (outBig <= 0n) return null;
  return {
    source,
    outBig,
    payload: {
      ...quote,
      serviceFeeBps: quote.serviceFeeBps !== undefined ? quote.serviceFeeBps : defaultFeeBps,
      amountOut,
      amountOutFormatted: quote.amountOutFormatted || formatBaseUnitsExact(amountOut, outDecimals)
    }
  };
}

/** 按输出金额降序排序（同额保持传入顺序，稳定排序）。 */
export function rankNearPairQuotes(candidates: unknown) {
  return (Array.isArray(candidates) ? candidates.slice() : [])
    .sort((a, b) => (b.outBig > a.outBig ? 1 : b.outBig < a.outBig ? -1 : 0));
}

/**
 * 多路报价里挑最优：过滤无效项 → 排序 → 返回 `{ ok, best, comparedRoutesCount }`。
 * `best.payload` 已是可直接下发的报价对象；`comparedRoutesCount` 是参与比价的池数。
 */
export function pickBestNearPairQuote({ entries, outDecimals = 18 }: { entries?: unknown; outDecimals?: unknown } = {}) {
  const candidates = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || !entry.quote) continue;
    const candidate = normalizeNearPairQuote({
      source: entry.source,
      quote: entry.quote,
      defaultFeeBps: entry.defaultFeeBps || 0,
      outDecimals: typeof entry.outDecimals === 'number' ? entry.outDecimals : outDecimals
    });
    if (candidate) candidates.push(candidate);
  }
  if (candidates.length === 0) return { ok: false, best: null, comparedRoutesCount: 0 };
  const ranked = rankNearPairQuotes(candidates);
  return { ok: true, best: ranked[0], comparedRoutesCount: ranked.length };
}
