// Domain 层 · 限价单提交按钮文案与表单视图模型构建。
import { toLimitDisplayPrice } from './price.ts';
import type { LimitTranslate } from './price.ts';
import {
  evaluateLimitPriceNotice,
  resolveLimitMarketRate,
  resolveLimitEffectiveRate
} from './form-notices.ts';
import type { LimitPriceNotice } from './form-notices.ts';
import type { LimitTick } from './dcl-tuning.ts';
import type { LimitTokenLike } from './selection.ts';
import type { LimitTickPreview } from './form-model.ts';

/** 中英成对文案。 */
export interface SubmitTextPair {
  zh: string;
  en: string;
}

/** 下单按钮读面：disabled / action / 成对文案。 */
export interface LimitSubmitView {
  disabled: boolean;
  action: string;
  text: SubmitTextPair;
}

function submitText(disabled: unknown, action: string, zh: string, en: string): LimitSubmitView {
  return { disabled: Boolean(disabled), action: action || 'submit', text: { zh, en } };
}

/** describeLimitSubmitCode 的入参。 */
export interface DescribeLimitSubmitCodeParams {
  code?: string;
  params?: Record<string, unknown> | null;
  symbol?: string;
  chain?: string;
  formatBal?: (value: unknown, maxDecimals?: number) => string;
}

/** 下单按钮的 code→文案映射。 */
export function describeLimitSubmitCode({
  code = '',
  params = {},
  symbol = '',
  chain = 'near',
  formatBal = (value) => String(value)
}: DescribeLimitSubmitCodeParams = {}): LimitSubmitView {
  const p = params || {};
  const sym = (p.symbol as string) || symbol || '';
  const chainLabel = String(chain || '').toUpperCase();
  switch (code) {
    case 'submitting': return submitText(true, 'submit', '提交中...', 'Submitting...');
    case 'no_pair': return submitText(true, 'submit', '请选择挂单币对', 'Select limit pair');
    case 'no_pool': return submitText(true, 'submit', '该币对暂无流动性池', 'No pool for pair');
    case 'need_input': return submitText(true, 'submit', '请输入数量与目标价', 'Enter amount & target price');
    case 'insufficient_sell': return submitText(true, 'submit', `${sym} 余额不足`, `Insufficient ${sym}`);
    case 'need_near_for_wrap':
      return submitText(true, 'submit', `NEAR 余额不足 (需 ${Number(p.required).toFixed(2)} NEAR)`, `Need ${Number(p.required).toFixed(2)} NEAR`);
    case 'auto_wrap':
      return submitText(false, 'submit',
        `自动封装 ${formatBal(p.wrapShortfall, 4)} NEAR 并提交限价单`,
        `Auto-Wrap ${formatBal(p.wrapShortfall, 4)} NEAR & Place Limit Order`);
    case 'sol_unavailable': return submitText(true, 'submit', 'Solana 限价单服务暂不可用', 'Solana limit service unavailable');
    case 'below_min_usd': return submitText(true, 'submit', `低于最低限额 ($${p.minUsd})`, `Below $${p.minUsd} min`);
    case 'insufficient_sol': return submitText(true, 'submit', 'SOL 余额不足 (含可退租金)', 'Insufficient SOL (+ rent)');
    case 'insufficient_sol_rent': return submitText(true, 'submit', `SOL 租金不足 (需 ${p.needed} SOL)`, `Need ${p.needed} SOL`);
    case 'wrap_native': return submitText(true, 'submit', `请先封装为 ${p.wrappedSymbol}`, `Wrap to ${p.wrappedSymbol} first`);
    case 'checking_allowance': return submitText(true, 'submit', '正在检查授权...', 'Checking allowance...');
    case 'retry_allowance': return submitText(false, 'retry_allowance', '授权检查失败 · 点击重试', 'Allowance check failed · Retry');
    case 'insufficient_gas':
      return submitText(true, 'approve', `${chainLabel} Gas 不足 (需 >= ${p.gasReserve})`, `Insufficient ${chainLabel} gas (>= ${p.gasReserve})`);
    case 'approve': return submitText(false, 'approve', `授权 ${sym}`, `Approve ${sym}`);
    case 'ready': return submitText(false, 'submit', '提交限价单', 'Place Limit Order');
    default: return submitText(true, 'submit', '当前链不支持限价单', 'Unsupported chain');
  }
}

/** describeLimitWorsePrompt 的入参。 */
export interface DescribeLimitWorsePromptParams {
  chain?: string;
  rate?: unknown;
  snappedPoint?: unknown;
  inverted?: boolean;
  tick?: LimitTick | null;
  poolInfo?: { currentPoint?: unknown; [field: string]: unknown } | null;
  liveMarketRate?: unknown;
  warnPct?: unknown;
}

/** 「劣于市价」提示后缀（方向感知）。 */
export function describeLimitWorsePrompt({
  chain = 'near',
  rate = '',
  snappedPoint = null,
  inverted = false,
  tick = null,
  poolInfo = null,
  liveMarketRate = null,
  warnPct = 5
}: DescribeLimitWorsePromptParams = {}): SubmitTextPair | null {
  const pointToRate = chain === 'near' && tick ? tick.pointToPrice : null;
  const effectiveRate = chain === 'near'
    ? resolveLimitEffectiveRate({ rate, snappedPoint, pointToRate })
    : Number(rate);
  const marketRate = resolveLimitMarketRate({ poolInfo, liveMarketRate, pointToRate });
  const notice: LimitPriceNotice = evaluateLimitPriceNotice({ rate: effectiveRate, marketRate, inverted, warnPct });
  if (notice.level === 'none') return null;
  return notice.side === 'buy'
    ? {
      zh: ` (⚠️ 买单价高于市价 +${notice.displayPct.toFixed(1)}%)`,
      en: ` (⚠️ Buy price +${notice.displayPct.toFixed(1)}% above market)`
    }
    : {
      zh: ` (⚠️ 卖单价低于市价 -${notice.pct.toFixed(1)}%)`,
      en: ` (⚠️ Sell price -${notice.pct.toFixed(1)}% below market)`
    };
}

/** 表单里代币元信息（缺失币为 null）。 */
export interface LimitTokenMetaView {
  symbol: string | undefined;
  blockchain: unknown;
  logoURI: unknown;
  contractAddress: string;
}

function tokenMetaOf(token: LimitTokenLike | null, chain: string): LimitTokenMetaView | null {
  return token
    ? { symbol: token.symbol, blockchain: token.blockchain || chain, logoURI: token.logoURI || '', contractAddress: token.contractAddress || '' }
    : null;
}

/** 表单视图端口（格式化与语言选择由 UI 注入）。 */
export interface LimitFormViewPorts {
  t?: LimitTranslate;
  formatBal?: (value: unknown, maxDecimals?: number) => string;
  formatTokenPrice?: (value: unknown) => string;
  formatUsd?: (value: unknown) => string;
  unitPriceOf?: (token: unknown) => unknown;
  [field: string]: unknown;
}

/** buildLimitFormView 的入参。 */
export interface BuildLimitFormViewParams {
  chain?: string;
  lang?: string;
  amountIn?: unknown;
  targetRate?: unknown;
  snappedPoint?: unknown;
  splitTwoTicks?: unknown;
  expiryDays?: number;
  ordersTab?: string;
  liveMarketRate?: unknown;
  poolInfo?: { currentPoint?: unknown; fee?: unknown; [field: string]: unknown } | null;
  dclStorageRegistered?: boolean | null;
  errorMsg?: string;
  sellToken?: LimitTokenLike | null;
  buyToken?: LimitTokenLike | null;
  inverted?: boolean;
  baseSymbol?: string;
  quoteSymbol?: string;
  preview?: LimitTickPreview | null;
  tick?: LimitTick | null;
  sellBalance?: number | null;
  buyBalance?: number | null;
  sellPrice?: number | null;
  buyPrice?: number | null;
  submitState?: { disabled?: boolean; text?: SubmitTextPair | string } | null;
  showWrapBtn?: boolean;
  evmConfig?: { minUsd?: unknown; [field: string]: unknown } | null;
  solMinUsd?: unknown;
  ports?: LimitFormViewPorts | null;
}

/** 限价表单视图模型（DOM 无关）。 */
export interface LimitFormView {
  form: Record<string, unknown>;
  snappedPoint: number | null;
}

/** 限价表单视图模型（DOM 无关）。 */
export function buildLimitFormView({
  chain = 'near',
  lang = 'zh',
  amountIn = '',
  targetRate = '',
  snappedPoint = null,
  splitTwoTicks = false,
  expiryDays = 7,
  ordersTab = 'active',
  liveMarketRate = null,
  poolInfo = null,
  dclStorageRegistered = null,
  errorMsg = '',
  sellToken = null,
  buyToken = null,
  inverted = false,
  baseSymbol = '--',
  quoteSymbol = '--',
  preview = null,
  tick = null,
  sellBalance = null,
  buyBalance = null,
  sellPrice = null,
  buyPrice = null,
  submitState = null,
  showWrapBtn = false,
  evmConfig = null,
  solMinUsd = 5,
  ports = {}
}: BuildLimitFormViewParams = {}): LimitFormView {
  const p = ports || {};
  const t: LimitTranslate = typeof p.t === 'function' ? p.t : (zh) => zh;
  const fmtBal = typeof p.formatBal === 'function' ? p.formatBal : (value: unknown) => String(value);
  const fmtPrice = typeof p.formatTokenPrice === 'function' ? p.formatTokenPrice : () => '--';
  const fmtUsd = typeof p.formatUsd === 'function' ? p.formatUsd : () => '--';
  const unitPriceOf = typeof p.unitPriceOf === 'function' ? p.unitPriceOf : () => null;

  const amt = Number(amountIn);
  // 目标价为空时用实时参考价兜底（参考价晚于输入返回也能立即显示预计获得）；
  // 用户显式输入的目标价仍优先，绝不改写 State。
  const liveRateNum = Number(liveMarketRate);
  const rate = preview ? preview.appliedRate
    : (Number(targetRate) > 0 ? Number(targetRate) : (Number.isFinite(liveRateNum) && liveRateNum > 0 ? liveRateNum : NaN));
  const asDisplay = (value: number): number => (inverted && value > 0 ? 1 / value : value);

  let snappedTick = '--';
  let splitPreview = '';
  if (preview && sellToken && buyToken) {
    snappedTick = `1 ${baseSymbol} = ${fmtBal(asDisplay(preview.exactRate), 4)} ${quoteSymbol}`;
    if (preview.legs) {
      const unit = inverted ? sellToken.symbol : buyToken.symbol;
      const legs = preview.legs.map((leg) => (leg.amount === null
        ? `50% @ ${fmtBal(asDisplay(leg.rate), 4)} ${unit}`
        : `${fmtBal(leg.amount, 4)} ${sellToken.symbol} @ ${fmtBal(asDisplay(leg.rate), 4)} ${unit}`));
      splitPreview = `${t('将拆分为', 'Splits into')}: ${legs.join('  +  ')}`;
    }
  }

  const estOut = (Number.isFinite(amt) && amt > 0 && Number.isFinite(rate) && rate > 0) ? (amt * rate) : null;
  const feeRaw = tick ? Number((poolInfo && poolInfo.fee) || String(tick.poolId).split('|')[2] || 0) : 0;
  const showPoolFee = chain === 'near' && Number.isFinite(feeRaw) && feeRaw > 0;

  const marketRate = resolveLimitMarketRate({
    poolInfo,
    liveMarketRate,
    pointToRate: tick ? tick.pointToPrice : null
  });
  const notice = evaluateLimitPriceNotice({ rate, marketRate, inverted });
  const mkt = Number(liveMarketRate);

  const dispRate = (inverted && Number(targetRate) > 0) ? (1 / Number(targetRate)) : Number(targetRate);
  const quoteUnitUsd = inverted ? sellPrice : buyPrice;
  const equivUsd = (sellToken && buyToken && Number.isFinite(dispRate) && dispRate > 0 && quoteUnitUsd && quoteUnitUsd > 0)
    ? fmtPrice(dispRate * quoteUnitUsd) : '--';
  const netLabelOf = (token: LimitTokenLike | null): string => {
    if (!token) return '--';
    const net = token.networkName || String(chain).toUpperCase();
    const pxStr = fmtPrice(unitPriceOf(token));
    return pxStr !== '--' ? `${net} · ${pxStr}` : net;
  };

  const form: Record<string, unknown> = {
    chain,
    isEn: lang === 'en',
    sellTokenMeta: tokenMetaOf(sellToken, chain),
    buyTokenMeta: tokenMetaOf(buyToken, chain),
    amountInText: String(amountIn || ''),
    targetRateText: targetRate ? toLimitDisplayPrice(targetRate, inverted) : '',
    splitTwoTicks: Boolean(splitTwoTicks),
    expiryDays: expiryDays || 7,
    ordersTab: ordersTab === 'history' ? 'history' : 'active',
    offsetLabels: inverted ? ['-2%', '-5%', '-10%'] : ['+2%', '+5%', '+10%'],
    sellBalance: sellToken ? `${fmtBal(sellBalance, 6)} ${sellToken.symbol}` : '--',
    buyBalance: buyToken ? `${fmtBal(buyBalance, 6)} ${buyToken.symbol}` : '--',
    sellNet: netLabelOf(sellToken),
    buyNet: netLabelOf(buyToken),
    ratePrefix: sellToken && buyToken ? `1 ${baseSymbol} =` : '1 -- =',
    rateSuffix: sellToken && buyToken ? quoteSymbol : '--',
    marketRate: (Number.isFinite(mkt) && mkt > 0 && sellToken && buyToken)
      ? `1 ${baseSymbol} = ${fmtBal(inverted ? (1 / mkt) : mkt, 5)} ${quoteSymbol}` : '--',
    targetUsdHint: equivUsd !== '--' ? `1 ${baseSymbol} ≈ ${equivUsd}` : '',
    snappedTick,
    splitPreview,
    estOut: estOut !== null && buyToken ? `${fmtBal(estOut, 6)} ${buyToken.symbol}` : '--',
    estOutValue: estOut !== null ? fmtBal(estOut, 6) : '',
    poolFee: showPoolFee ? `${Number((feeRaw / 10000).toFixed(4))}%` : '--',
    gas: chain === 'near' ? '~0.005 NEAR' : (chain === 'sol' ? '~0.0001 SOL' : t('0 Gas (离线签名)', '0 Gas (Off-chain)')),
    deposit: chain === 'near'
      ? (dclStorageRegistered === true ? '0 NEAR'
        : (dclStorageRegistered === false ? t('0.5 NEAR (首次可退)', '0.5 NEAR (Refundable)') : t('首次 0.5 NEAR / 已注册 0', '0.5 NEAR once / 0')))
      : (chain === 'sol' ? t('~0.0025 SOL (退回)', '~0.0025 SOL (Refundable)') : '0'),
    minOrder: chain === 'near' ? t('无限制', 'None')
      : (chain === 'sol' ? `$${solMinUsd}` : (evmConfig ? `$${evmConfig.minUsd}` : '--')),
    usdIn: (Number.isFinite(amt) && amt > 0 && sellPrice) ? fmtUsd(amt * sellPrice) : '--',
    usdOut: (estOut !== null && buyPrice) ? fmtUsd(estOut * buyPrice) : '--',
    warning: notice.level === 'none'
      ? ''
      : (notice.side === 'buy'
        ? t(
          `⚠️ 买单价高于市价 +${notice.displayPct.toFixed(1)}%，可能按更差价格立即成交，请核对目标价`,
          `⚠️ Buy price is +${notice.displayPct.toFixed(1)}% above market and may fill immediately at a worse rate`
        )
        : t(
          `⚠️ 卖单价低于市价 -${notice.pct.toFixed(1)}%，可能按更差价格立即成交，请核对目标价`,
          `⚠️ Sell price is -${notice.pct.toFixed(1)}% below market and may fill immediately at a worse rate`
        )),
    warningTone: notice.tone,
    error: errorMsg || '',
    submitText: submitState ? submitState.text : '',
    submitDisabled: Boolean(submitState && submitState.disabled),
    showNearTickControls: chain === 'near',
    showSplitRow: chain === 'near',
    showExpiryRow: chain !== 'near',
    showWrapBtn,
    showPoolFee
  };
  return { form, snappedPoint: preview ? preview.point : null };
}
