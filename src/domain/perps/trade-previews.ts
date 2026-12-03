/**
 * 永续交易确认弹窗的描述对象（Domain 层，纯函数）。
 *
 * 只把「市场/持仓/预估结果」翻译成交易预览的结构化描述（标题、副标题、明细行、确认文案、步骤条文案），
 * 不弹窗、不签名、不发请求、不读 DOM。中英文案由调用方注入 `tr(zh, en)`（翻译留在最靠近 UI 的一层）。
 */

/** 双语文案端口。 */
export type PerpPreviewTranslate = (zh: string, en: string) => string;

/** 步骤条步骤。 */
export interface PerpPreviewStep {
  title: string;
  chain: string;
}

/** 预览明细行。 */
export interface PerpPreviewRow {
  label: string;
  value: string;
  mono?: boolean;
  tone?: string;
}

/** 预览弹窗结构。 */
export interface PerpPreview {
  title: string;
  subtitle: string;
  networkPath: string;
  detailRows: PerpPreviewRow[];
  confirmLabel: string;
  steps: PerpPreviewStep[];
}

/** 流程请求（预览 + 鉴权/步骤条文案）。 */
export interface PerpFlowRequest {
  pair: string;
  steps: PerpPreviewStep[];
  authLabel: string;
  stepperTitle: string;
  successText: string;
  preview: PerpPreview;
}

/** 下单流程请求（额外带方向/类型文案）。 */
export interface PerpOrderFlowRequest {
  sideLabel: string;
  orderTypeLabel: string;
  steps: PerpPreviewStep[];
  authLabel: string;
  stepperTitle: string;
  preview: PerpPreview;
}

/** 划转流程请求（额外带金额文案）。 */
export interface PerpTransferFlowRequest {
  amountText: string;
  steps: PerpPreviewStep[];
  authLabel: string;
  stepperTitle: string;
  successText: string;
  preview: PerpPreview;
}

/** 市场（只读字段）。 */
export interface PerpPreviewMarket {
  name?: unknown;
  markPx?: unknown;
  index?: unknown;
  [field: string]: unknown;
}

/** 持仓（只读字段）。 */
export interface PerpPreviewPosition {
  isLong?: unknown;
  entryPx?: unknown;
  leverageValue?: unknown;
  [field: string]: unknown;
}

/** 平仓/反手计划（Domain 纯函数输出）。 */
export interface PerpExitPlanLike {
  size?: number | null;
  pnl?: number | null;
}

const DEFAULT_TR: PerpPreviewTranslate = (zh) => zh;
const identity = (value: unknown): string => value as string;
const dash = '--';

function pxText(px: unknown, formatPx: (value: number) => string): string {
  const num = Number(px);
  if (!Number.isFinite(num) || num <= 0) return dash;
  return `$${formatPx(num)}`;
}

/** 下单确认弹窗：方向/类型/数量/参考价/杠杆模式/保证金/TP/SL。 */
export function buildPerpOrderPreviewRequest({
  market = null,
  isBuy = true,
  leverage = 1,
  marginMode = 'isolated',
  orderType = 'market',
  sizeNum = 0,
  marginNeeded = 0,
  refPx = 0,
  tpPrice = null,
  slPrice = null,
  reduceOnly = false,
  tr = DEFAULT_TR,
  formatPair = identity,
  formatPx = String,
  baseSymbol = ''
}: {
  market?: PerpPreviewMarket | null;
  isBuy?: boolean;
  leverage?: unknown;
  marginMode?: unknown;
  orderType?: unknown;
  sizeNum?: unknown;
  marginNeeded?: unknown;
  refPx?: unknown;
  tpPrice?: unknown;
  slPrice?: unknown;
  reduceOnly?: boolean;
  tr?: PerpPreviewTranslate;
  formatPair?: (value: unknown) => string;
  formatPx?: (value: number) => string;
  baseSymbol?: string;
} = {}): PerpOrderFlowRequest {
  const pair = formatPair(market && market.name);
  const sideLabel = isBuy ? tr('做多', 'Long') : tr('做空', 'Short');
  const isLimitLike = orderType === 'limit' || orderType === 'post_only';
  const orderTypeLabel = isLimitLike
    ? (orderType === 'post_only' ? tr('只做 Maker', 'Post Only') : tr('限价', 'Limit'))
    : tr('市价', 'Market');
  const lev = Number(leverage) || 1;
  const steps: PerpPreviewStep[] = [{ title: tr('签名并提交合约委托', 'Sign & submit perp order'), chain: 'hype' }];
  const detailRows: PerpPreviewRow[] = [
    { label: tr('方向', 'Side'), value: sideLabel, tone: isBuy ? 'emerald' : 'rose' },
    { label: tr('委托类型', 'Order Type'), value: orderTypeLabel },
    { label: tr('委托数量', 'Size'), value: `${sizeNum} ${baseSymbol || ''}`.trim(), mono: true },
    { label: tr('参考价格', 'Price'), value: Number(refPx) > 0 ? pxText(refPx, formatPx) : tr('市价', 'Market'), mono: true },
    { label: tr('杠杆与模式', 'Leverage'), value: `${lev}x (${marginMode === 'isolated' ? tr('逐仓', 'Isolated') : tr('全仓', 'Cross')})` }
  ];
  const margin = Number(marginNeeded);
  if (Number.isFinite(margin) && margin > 0) {
    detailRows.push({ label: tr('预计保证金', 'Est. Margin'), value: `$${margin.toFixed(2)} USDC`, mono: true });
  }
  const tp = Number(tpPrice);
  if (!reduceOnly && Number.isFinite(tp) && tp > 0) {
    detailRows.push({ label: tr('止盈价', 'Take Profit'), value: pxText(tp, formatPx), mono: true, tone: 'emerald' });
  }
  const sl = Number(slPrice);
  if (!reduceOnly && Number.isFinite(sl) && sl > 0) {
    detailRows.push({ label: tr('止损价', 'Stop Loss'), value: pxText(sl, formatPx), mono: true, tone: 'rose' });
  }
  return {
    sideLabel,
    orderTypeLabel,
    steps,
    authLabel: `${tr('确认合约下单', 'Confirm Perp Order')}: ${sideLabel} ${pair} ${lev}x · ${sizeNum}`,
    stepperTitle: tr('正在提交合约委托', 'Submitting Perp Order'),
    preview: {
      title: tr('确认合约下单', 'Confirm Perp Order'),
      subtitle: `${pair} · ${sideLabel} ${lev}x`,
      networkPath: 'Hyperliquid',
      detailRows,
      confirmLabel: tr('确认下单', 'Confirm Order'),
      steps
    }
  };
}

/** 市价平仓确认弹窗：仓位数量 / 开仓均价 / 未实现盈亏。 */
export function buildPerpClosePreviewRequest({
  coin = '',
  position = null,
  plan = null,
  tr = DEFAULT_TR,
  formatPair = identity,
  formatPx = String,
  baseSymbol = ''
}: {
  coin?: unknown;
  position?: PerpPreviewPosition | null;
  plan?: PerpExitPlanLike | null;
  tr?: PerpPreviewTranslate;
  formatPair?: (value: unknown) => string;
  formatPx?: (value: number) => string;
  baseSymbol?: string;
} = {}): PerpFlowRequest {
  const pair = formatPair(coin);
  const isLong = Boolean(position && position.isLong);
  const pnl = plan ? plan.pnl : null;
  const pnlOk = Number.isFinite(pnl);
  const entryPx = Number(position && position.entryPx);
  const steps: PerpPreviewStep[] = [{ title: tr('市价平仓委托', 'Submit market close order'), chain: 'hype' }];
  return {
    pair,
    steps,
    authLabel: `${tr('确认市价平仓', 'Confirm Market Close')}: ${pair}`,
    stepperTitle: tr('正在市价平仓', 'Closing Position'),
    successText: `${pair} ${tr('已市价平仓', 'position closed')}`,
    preview: {
      title: tr('确认市价平仓', 'Confirm Market Close'),
      subtitle: `${pair} · ${isLong ? tr('平多', 'Close Long') : tr('平空', 'Close Short')}`,
      networkPath: 'Hyperliquid',
      detailRows: [
        {
          label: tr('仓位数量', 'Position Size'),
          value: plan && plan.size !== null ? `${plan.size} ${baseSymbol || ''}`.trim() : dash,
          mono: true
        },
        { label: tr('开仓均价', 'Entry Price'), value: entryPx > 0 ? pxText(entryPx, formatPx) : dash, mono: true },
        {
          label: tr('未实现盈亏', 'Unrealized PnL'),
          value: pnlOk ? `${Number(pnl) >= 0 ? '+' : ''}$${Number(pnl).toFixed(2)}` : dash,
          mono: true,
          tone: pnlOk && Number(pnl) >= 0 ? 'emerald' : 'rose'
        }
      ],
      confirmLabel: tr('确认平仓', 'Close Position'),
      steps
    }
  };
}

/** 反手开仓确认弹窗：反手数量 / 杠杆。 */
export function buildPerpReversePreviewRequest({
  coin = '',
  position = null,
  plan = null,
  tr = DEFAULT_TR,
  formatPair = identity,
  baseSymbol = ''
}: {
  coin?: unknown;
  position?: PerpPreviewPosition | null;
  plan?: PerpExitPlanLike | null;
  tr?: PerpPreviewTranslate;
  formatPair?: (value: unknown) => string;
  baseSymbol?: string;
} = {}): PerpFlowRequest {
  const pair = formatPair(coin);
  const isLong = Boolean(position && position.isLong);
  const levText = `${(position && position.leverageValue) || dash}x`;
  const steps: PerpPreviewStep[] = [{ title: tr('市价平仓并反向开仓', 'Close current & open reverse position'), chain: 'hype' }];
  return {
    pair,
    steps,
    authLabel: `${tr('确认反手开仓', 'Confirm Reverse Position')}: ${pair}`,
    stepperTitle: tr('正在反手开仓', 'Reversing Position'),
    successText: `${pair} ${tr('已反手开仓', 'position reversed')}`,
    preview: {
      title: tr('确认反手开仓', 'Confirm Reverse Position'),
      subtitle: `${pair} · ${isLong ? tr('多转空', 'Long → Short') : tr('空转多', 'Short → Long')}`,
      networkPath: 'Hyperliquid',
      detailRows: [
        {
          label: tr('反手数量', 'Reverse Size'),
          value: plan && plan.size !== null ? `${plan.size} ${baseSymbol || ''}`.trim() : dash,
          mono: true
        },
        { label: tr('杠杆倍数', 'Leverage'), value: levText }
      ],
      confirmLabel: tr('确认反手', 'Reverse Position'),
      steps
    }
  };
}

/** 撤单确认弹窗：合约币种 / 委托编号。 */
export function buildPerpCancelPreviewRequest({ coin = '', oid = '', tr = DEFAULT_TR, formatPair = identity }: {
  coin?: unknown;
  oid?: unknown;
  tr?: PerpPreviewTranslate;
  formatPair?: (value: unknown) => string;
} = {}): PerpFlowRequest {
  const pair = formatPair(coin);
  const steps: PerpPreviewStep[] = [{ title: tr('提交撤销合约挂单', 'Submit perp order cancellation'), chain: 'hype' }];
  return {
    pair,
    steps,
    authLabel: `${tr('撤销合约挂单', 'Cancel perp order')} ${coin} #${oid}`,
    stepperTitle: tr('正在撤单', 'Cancelling Order'),
    successText: tr('已撤单', 'Order cancelled'),
    preview: {
      title: tr('确认撤销合约挂单', 'Confirm Cancel Perp Order'),
      subtitle: `${pair} · #${oid}`,
      networkPath: 'Hyperliquid',
      detailRows: [
        { label: tr('合约币种', 'Contract'), value: pair, mono: true },
        { label: tr('委托编号', 'Order ID'), value: `#${oid}`, mono: true }
      ],
      confirmLabel: tr('确认撤单', 'Cancel Order'),
      steps
    }
  };
}

/** 现货 → 合约划转确认弹窗：划转数量 / 目标账户。 */
export function buildPerpTransferPreviewRequest({
  amount = 0,
  tr = DEFAULT_TR,
  formatBal = (value: number, dp?: number) => String(Number(value).toFixed(dp))
}: {
  amount?: unknown;
  tr?: PerpPreviewTranslate;
  formatBal?: (value: number, dp?: number) => string;
} = {}): PerpTransferFlowRequest {
  const amtText = `${formatBal(amount as number, 4)} USDC`;
  const steps: PerpPreviewStep[] = [{ title: tr('划转 Spot USDC 至合约账户', 'Transfer Spot USDC to Perp'), chain: 'hype' }];
  return {
    amountText: amtText,
    steps,
    authLabel: `${tr('现货划转至合约账户', 'Transfer Spot to Perp')} ${amtText}`,
    stepperTitle: tr('正在划转至合约账户', 'Transferring to Perp'),
    successText: tr('已划转至合约账户', 'Moved to Perp account'),
    preview: {
      title: tr('确认现货划转至合约', 'Confirm Spot to Perp Transfer'),
      subtitle: amtText,
      networkPath: 'Hyperliquid Spot → Perp',
      detailRows: [
        { label: tr('划转数量', 'Amount'), value: amtText, mono: true, tone: 'emerald' },
        { label: tr('目标账户', 'Destination'), value: 'Hyperliquid Perps', mono: true }
      ],
      confirmLabel: tr('确认划转', 'Transfer to Perp'),
      steps
    }
  };
}

/**
 * 下单按钮被本地校验拦截时的可见原因（AGENTS §4：禁止静默吞错）。
 * 顺序与旧实现一致：Domain 校验错误 > 提交中 > 行情未就绪 > 限价缺失 > 数量缺失 > 精度不足。
 */
export function resolvePerpOrderBlockedReason({
  error = '',
  submitting = false,
  hasMarketPrice = false,
  orderType = 'market',
  limitPriceInput = '',
  marginInput = '',
  tr = DEFAULT_TR
}: {
  error?: string;
  submitting?: boolean;
  hasMarketPrice?: boolean;
  orderType?: unknown;
  limitPriceInput?: unknown;
  marginInput?: unknown;
  tr?: PerpPreviewTranslate;
} = {}): string {
  if (error) return error;
  if (submitting) return tr('委托提交中，请稍候', 'Order is submitting, please wait');
  if (!hasMarketPrice) return tr('行情同步中，请稍候重试', 'Syncing market data, please retry shortly');
  const limitLike = orderType === 'limit' || orderType === 'post_only';
  if (limitLike && !(Number(limitPriceInput) > 0)) {
    return tr('限价委托请先填写限价价格', 'Enter a limit price to submit this limit order');
  }
  if (!String(marginInput === null || marginInput === undefined ? '' : marginInput).trim()) {
    return tr('请输入开仓金额或数量', 'Enter an order amount or size');
  }
  return tr('下单数量低于最小精度，请加大保证金', 'Order size is below the minimum step; increase margin');
}

/** TP/SL 校验错误码 → 可见文案（文案只在这一层，Domain 只返回错误码）。 */
export function resolvePerpTpSlErrorText(code: unknown, tr: PerpPreviewTranslate = DEFAULT_TR): string {
  if (code === 'tp_invalid') return tr('止盈价必须为大于 0 的有效数字', 'Take profit price must be a valid number greater than 0');
  if (code === 'sl_invalid') return tr('止损价必须为大于 0 的有效数字', 'Stop loss price must be a valid number greater than 0');
  if (code === 'tp_direction') return tr('止盈价方向有误（多单需高于参考价，空单需低于参考价）', 'Invalid TP price direction');
  if (code === 'sl_direction') return tr('止损价方向有误（多单需低于参考价，空单需高于参考价）', 'Invalid SL price direction');
  return tr('止盈止损校验暂不可用，请刷新页面重试', 'TP/SL validation unavailable; please reload');
}
