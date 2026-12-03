// Domain 层 · Swap 报价展示数值（净值、净到账比例、USD 估值、汇率、服务费）。
// 净值扣减复用 execution.mjs 的 computeNetSwapOutput（同层），格式化能力由调用方注入。
//
// 类型口径：报价/币种按只读形状入参（缺失字段 undefined），格式化端口沿用调用方既有签名；
// 缺失一律显示 '--'（绝不伪造 0）。
import { computeNetSwapOutput } from './execution.mjs';
import type { TokenMeta } from './catalog.ts';

/** 报价结果里展示层只读的字段。 */
interface SwapQuoteViewQuoteLike {
  serviceFeeBps?: number | null;
  [field: string]: unknown;
}

/** 展示依赖（与调用方注入的格式化端口签名一致）。 */
export interface SwapQuoteViewDeps {
  fromBaseUnits?: (raw: string | number | null | undefined, decimals: number) => string;
  formatBal?: (value: unknown, decimals?: number) => string;
  formatUsd?: (value: number) => string;
}

// 同层 .mjs 的 1:1 调用契约（execution.mjs 未迁移）：运行期是同一个函数，签名按调用形状收窄。
const computeNet = computeNetSwapOutput as unknown as (
  quote: unknown,
  toToken: TokenMeta | null,
  gasReserveInfo: unknown,
  grossOutNumOverride: number | null,
  deps: { fromBaseUnits?: ((raw: string | number | null | undefined, decimals: number) => string) | null }
) => { netOutNum: number; ratio: number };

/** 展示视图入参。 */
export interface BuildSwapQuoteViewArgs {
  quote?: SwapQuoteViewQuoteLike | null;
  toToken?: TokenMeta | null;
  gasReserveInfo?: unknown;
  amountIn?: unknown;
  grossOutNum?: unknown;
  usdInRaw?: unknown;
  usdOutRaw?: unknown;
  fromPrice?: unknown;
  toPrice?: unknown;
  preferredRate?: unknown;
  feeBpsFallback?: unknown;
  fromSymbol?: string | null;
}

/**
 * 服务费 bps → 展示文案（0.25% / 0%）。
 */
export function formatSwapFeePercent(feeBps: unknown): string {
  const bps = Number(feeBps);
  if (!Number.isFinite(bps) || bps <= 0) return '0%';
  return `${(bps / 100).toString()}%`;
}

/**
 * 构建一次报价的展示视图。cached 与 fresh 两条旧路径共用同一套边界规则：
 * - USD 入参缺失时用单价回退，单价也缺失则显示 '--'（绝不伪造 0）；
 * - 净到账比例来自 computeNetSwapOutput，USD 出值按该比例折算；
 * - 汇率优先使用缓存里已算好的值，避免多次除法的精度漂移。
 *
 * deps: { fromBaseUnits, formatBal, formatUsd }
 */
export function buildSwapQuoteView({
  quote = null,
  toToken = null,
  gasReserveInfo = null,
  amountIn = 0,
  grossOutNum = null,
  usdInRaw = null,
  usdOutRaw = null,
  fromPrice = null,
  toPrice = null,
  preferredRate = null,
  feeBpsFallback = null,
  fromSymbol = null
}: BuildSwapQuoteViewArgs = {}, deps: SwapQuoteViewDeps = {}) {
  const formatBal: (value: unknown, decimals?: number) => string = typeof deps.formatBal === 'function' ? deps.formatBal : (n: unknown) => String(n);
  const formatUsd: (value: number) => string = typeof deps.formatUsd === 'function' ? deps.formatUsd : (n: unknown) => String(n);
  const fromBaseUnits = typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null;
  const amt = Number(amountIn);
  const grossNum = grossOutNum !== null && Number.isFinite(Number(grossOutNum)) ? Number(grossOutNum) : null;

  const { netOutNum, ratio } = computeNet(quote, toToken, gasReserveInfo, grossNum, { fromBaseUnits });

  const rateFromPreferred = Number(preferredRate);
  let rateOutPerIn;
  if (Number.isFinite(rateFromPreferred) && rateFromPreferred > 0) {
    rateOutPerIn = rateFromPreferred;
  } else if (Number.isFinite(amt) && amt > 0 && grossNum !== null && grossNum > 0) {
    rateOutPerIn = grossNum / amt;
  } else {
    rateOutPerIn = null;
  }

  const rawUsdIn = Number(usdInRaw);
  const rawUsdOut = Number(usdOutRaw);
  const priceIn = Number(fromPrice);
  const priceOut = Number(toPrice);

  let usdIn = null;
  if (Number.isFinite(rawUsdIn) && rawUsdIn > 0) {
    usdIn = rawUsdIn;
  } else if (fromPrice !== null && fromPrice !== undefined && Number.isFinite(priceIn) && Number.isFinite(amt)) {
    usdIn = amt * priceIn;
  }

  let usdOut = null;
  if (Number.isFinite(rawUsdOut) && rawUsdOut > 0) {
    usdOut = rawUsdOut * ratio;
  } else if (toPrice !== null && toPrice !== undefined && Number.isFinite(priceOut) && Number.isFinite(netOutNum)) {
    usdOut = netOutNum * priceOut;
  }

  const feeBps = Number(
    quote && quote.serviceFeeBps !== undefined && quote.serviceFeeBps !== null
      ? quote.serviceFeeBps
      : (feeBpsFallback !== undefined && feeBpsFallback !== null ? feeBpsFallback : 0)
  );

  const rateText = rateOutPerIn
    ? `1 ${fromSymbol || (toToken && toToken.symbol) || ''} ≈ ${formatBal(rateOutPerIn, 5)} ${(toToken && toToken.symbol) || ''}`
    : '';

  return {
    netOutNum,
    ratio,
    amountOutText: formatBal(netOutNum, 6),
    rateOutPerIn,
    rateText,
    usdIn,
    usdOut,
    usdInText: usdIn !== null ? formatUsd(usdIn) : '--',
    usdOutText: usdOut !== null ? formatUsd(usdOut) : '--',
    feeBps: Number.isFinite(feeBps) ? feeBps : 0,
    feeText: formatSwapFeePercent(feeBps)
  };
}
