// Domain 层 · 限价单表单预览 / 价格提示 / 动作闸门（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；点价换算、行情价、授权额度由调用方注入。
// 不伪造数据：缺价格 / 缺点价端口时一律返回 null，界面显示 `--`，绝不回填默认价。
import { resolveLimitOrderStatus, LIMIT_ORDER_STATUS } from './price.ts';
import type { LimitOrderLike, LimitTranslate } from './price.ts';
export * from './form-notices.ts';
export * from './form-view.ts';

/** 中英成对文案（唯一一份，旧层只做语言选择）。 */
export interface LimitTextPair {
  zh: string;
  en: string;
}

function lower(value: unknown): string {
  return String(value === null || value === undefined ? '' : value).toLowerCase();
}

function positiveOrNull(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 档位预览所需的点价端口。 */
export interface LimitPreviewPorts {
  priceToPoint?: (rateOutPerIn: number) => unknown;
  pointToPrice?: (point: number) => unknown;
  resolveSplitTwoTickPoints?: (rateOutPerIn: number) => unknown;
}

/** planLimitTickPreview 的入参。 */
export interface PlanLimitTickPreviewParams {
  rate?: unknown;
  snappedPoint?: unknown;
  splitTwoTicks?: boolean;
  amount?: unknown;
  ports?: LimitPreviewPorts | null;
}

/** 单档预览金额与汇率。 */
export interface LimitTickPreviewLeg {
  amount: number | null;
  rate: number;
}

/** 档位预览结果（point/exactRate/appliedRate 均为链上真实口径）。 */
export interface LimitTickPreview {
  point: number;
  exactRate: number;
  appliedRate: number;
  legs: LimitTickPreviewLeg[] | null;
}

/**
 * DCL 档位预览：目标价 → 链上 point → 对齐后的精确价；可选拆两档。
 * 只在「链上真正会用到的口径」下给出数字，UI 只负责格式化与文案。
 */
export function planLimitTickPreview({
  rate,
  snappedPoint = null,
  splitTwoTicks = false,
  amount = null,
  ports = null
}: PlanLimitTickPreviewParams = {}): LimitTickPreview | null {
  const target = positiveOrNull(rate);
  const portsIn: LimitPreviewPorts = ports || {};
  const priceToPoint = portsIn.priceToPoint;
  const pointToPrice = portsIn.pointToPrice;
  if (target === null || typeof priceToPoint !== 'function' || typeof pointToPrice !== 'function') return null;
  try {
    const point = (snappedPoint === null || snappedPoint === undefined) ? priceToPoint(target) as number : snappedPoint as number;
    if (point === null || point === undefined) return null;
    const exactRate = Number(pointToPrice(point));
    if (!Number.isFinite(exactRate) || exactRate <= 0) return null;
    const amt = positiveOrNull(amount);
    if (splitTwoTicks && typeof portsIn.resolveSplitTwoTickPoints === 'function') {
      const points = portsIn.resolveSplitTwoTickPoints(target);
      if (!Array.isArray(points) || points.length < 2) return { point, exactRate, appliedRate: exactRate, legs: null };
      const rates = [Number(pointToPrice(points[0] as number)), Number(pointToPrice(points[1] as number))];
      if (!rates.every((value) => Number.isFinite(value) && value > 0)) {
        return { point, exactRate, appliedRate: exactRate, legs: null };
      }
      return {
        point,
        exactRate,
        appliedRate: (rates[0] + rates[1]) / 2,
        legs: rates.map((legRate) => ({ amount: amt === null ? null : amt / 2, rate: legRate }))
      };
    }
    return { point, exactRate, appliedRate: exactRate, legs: null };
  } catch (_) {
    return null;
  }
}

/** planLimitWrapAmount 的入参。 */
export interface PlanLimitWrapAmountParams {
  chain?: string;
  sellContract?: unknown;
  entered?: unknown;
  sellBalance?: unknown;
  wrappedOnly?: unknown;
  defaultNear?: number;
  defaultOther?: number;
  minAmount?: unknown;
  precision?: number;
}

/**
 * 封装数量计划（NEAR wrap.near / EVM 包装币共用）。
 * 输入了数量时「缺口 = 输入 − 现有可卖余额」，否则给链级默认小额；最后按 6 位精度向下限 0.0001 收口。
 */
export function planLimitWrapAmount({
  chain = 'near',
  sellContract = '',
  entered = null,
  sellBalance = null,
  wrappedOnly = null,
  defaultNear = 1,
  defaultOther = 0.01,
  minAmount = 0.0001,
  precision = 6
}: PlanLimitWrapAmountParams = {}): { amount: number } {
  const enteredNum = Number(entered);
  const hasEntered = entered !== null && entered !== undefined && String(entered).trim() !== ''
    && Number.isFinite(enteredNum) && enteredNum > 0;
  const chainKey = lower(chain) || 'near';
  const balance = Number(sellBalance);
  let amount: number;
  if (hasEntered) {
    const base = Number.isFinite(balance) ? balance : 0;
    amount = enteredNum > base ? enteredNum - base : enteredNum;
  } else {
    amount = chainKey === 'near' ? defaultNear : defaultOther;
  }
  if (chainKey === 'near' && String(sellContract || '') === 'wrap.near' && hasEntered) {
    const wrapped = Number(wrappedOnly);
    const wnearOnly = Number.isFinite(wrapped) ? wrapped : 0;
    amount = enteredNum > wnearOnly ? enteredNum - wnearOnly : enteredNum;
  }
  const digits = Number.isInteger(precision) && precision >= 0 ? precision : 6;
  const floor = positiveOrNull(minAmount) ?? 0.0001;
  const rounded = Number(Number(amount).toFixed(digits));
  return { amount: Math.max(floor, Number.isFinite(rounded) ? rounded : floor) };
}

/** 动作闸门结果：allowed=false 时 code 说明拦截原因。 */
export interface LimitActionDecision {
  allowed: boolean;
  code: string;
}

/** decideLimitOrderAction 的入参。 */
export interface DecideLimitOrderActionParams {
  order?: LimitOrderLike | null;
  isHistory?: boolean;
  inFlight?: boolean;
  action?: string;
}

/**
 * 撤单/领取前置闸门：终态订单（已成交 / 已撤单 / 已过期 / 已结束）与在途请求一律不可再操作。
 * 订单对象缺失（状态未知）时放行，由链上返回真相，避免误伤乐观插入的行。
 * `action='claim'` 时已成交订单仍可领取，其余终态不可。
 */
export function decideLimitOrderAction({
  order = null,
  isHistory = false,
  inFlight = false,
  action = 'cancel'
}: DecideLimitOrderActionParams = {}): LimitActionDecision {
  if (inFlight) return { allowed: false, code: 'LIMIT_ACTION_IN_FLIGHT' };
  if (!order) return { allowed: true, code: 'LIMIT_ACTION_ALLOWED' };
  const { code } = resolveLimitOrderStatus(order.status, { isHistory });
  const claiming = action === 'claim';
  if (code === LIMIT_ORDER_STATUS.FILLED) {
    return claiming ? { allowed: true, code: 'LIMIT_ACTION_ALLOWED' } : { allowed: false, code: 'LIMIT_ORDER_FILLED' };
  }
  if (code === LIMIT_ORDER_STATUS.CANCELLED) return { allowed: false, code: 'LIMIT_ORDER_CANCELLED' };
  if (code === LIMIT_ORDER_STATUS.EXPIRED) return { allowed: false, code: 'LIMIT_ORDER_EXPIRED' };
  if (code === LIMIT_ORDER_STATUS.DONE) return { allowed: false, code: 'LIMIT_ORDER_DONE' };
  return { allowed: true, code: 'LIMIT_ACTION_ALLOWED' };
}

/** 授权额度是否已覆盖本次卖出量（额度缺失/非法 → 未确认；需要量为 0 时按 1 wei 兜底）。 */
export function isLimitAllowanceConfirmed({ allowanceRaw, neededRaw }: { allowanceRaw?: unknown; neededRaw?: unknown } = {}): boolean {
  let have: bigint;
  try {
    have = BigInt(allowanceRaw as string | number | bigint);
  } catch (_) {
    return false;
  }
  let need: bigint | null = null;
  try {
    need = BigInt(neededRaw as string | number | bigint);
  } catch (_) { /* 需要量非法按最小 1 wei 判定 */ }
  const threshold = need !== null && need > 0n ? need : 1n;
  return have >= threshold;
}

/** 订单记录检索结果（找不到时 order=null，由动作闸门决定放行）。 */
export interface LimitOrderRecordHit<T extends LimitOrderLike> {
  order: T | null;
  isHistory: boolean;
}

/** findLimitOrderRecord 的入参。 */
export interface FindLimitOrderRecordParams<T extends LimitOrderLike> {
  active?: readonly T[] | null;
  history?: readonly T[] | null;
  orderId?: unknown;
}

/**
 * 在「进行中 / 历史」列表里按订单号找回订单（orderKey / uid / orderId / order_id / id 任一命中）。
 * 找不到时返回 `{ order:null, isHistory:false }`，由动作闸门决定放行（链上返回真相）。
 */
export function findLimitOrderRecord<T extends LimitOrderLike = LimitOrderLike>({
  active = [],
  history = [],
  orderId = ''
}: FindLimitOrderRecordParams<T> = {}): LimitOrderRecordHit<T> {
  const key = String(orderId);
  const matches = (order: T | null | undefined): boolean => Boolean(order) && [order && order.orderKey, order && order.uid, order && order.orderId, order && order.order_id, order && order.id]
    .some((value) => value !== undefined && value !== null && String(value) === key);
  const activeHit = (Array.isArray(active) ? active : []).find(matches);
  if (activeHit) return { order: activeHit, isHistory: false };
  const historyHit = (Array.isArray(history) ? history : []).find(matches);
  if (historyHit) return { order: historyHit, isHistory: true };
  return { order: null, isHistory: false };
}

/**
 * 委托价输入归一：界面反向显示时用户输入的是「买单价」，canonical 汇率要取倒数。
 * 非反向原样保留用户输入（非法串也保留，由下单闸门给 `need_input` code）；
 * 反向且非正数/非法 → 空串（宁可空态也不写一个假价格）。
 */
export function normalizeLimitTargetRateInput({ raw = '', inverted = false }: { raw?: unknown; inverted?: boolean } = {}): string {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!text) return '';
  if (!inverted) return text;
  const num = Number(text);
  return Number.isFinite(num) && num > 0 ? Number((1 / num).toPrecision(8)).toString() : '';
}

/** 刷新/封装按钮的忙态文案。 */
export interface LimitBusyTexts {
  busy: boolean;
  busyText: LimitTextPair;
  idleText: LimitTextPair;
}

/**
 * 刷新 / 封装按钮的忙态文案（中英成对，唯一一份）。Preact 只负责按 `busy` 落字。
 * kind 取旧层的 `setRefreshBusy` / `setWrapBusy`。
 */
export function describeLimitButtonBusy({ kind = 'setRefreshBusy', busy = false }: { kind?: unknown; busy?: boolean } = {}): LimitBusyTexts {
  const wrap = String(kind).toLowerCase().indexOf('wrap') !== -1;
  return {
    busy: Boolean(busy),
    busyText: wrap ? { zh: '封装中...', en: 'Wrapping...' } : { zh: '刷新中...', en: 'Refreshing...' },
    idleText: wrap ? { zh: '封装', en: 'Wrap' } : { zh: '刷新', en: 'Refresh' }
  };
}

/** 挂单列表请求结果 → State 补丁。 */
export interface LimitOrdersLoadPatch {
  ordersActive: LimitOrderLike[];
  ordersHistory: LimitOrderLike[];
  rateLimited: boolean;
  solUnavailable?: boolean;
}

/**
 * 挂单列表请求结果 → State 补丁：缺字段一律清空（不保留旧快照冒充最新），
 * `solUnavailable` 只在 Solana 记录（各链能力不同，别的链不该带这个标志）。
 */
export function buildLimitOrdersLoadPatch({
  chain = 'near',
  res = null
}: { chain?: string; res?: LimitOrderLike | { active?: unknown; history?: unknown; rateLimited?: unknown; unavailable?: unknown } | null } = {}): LimitOrdersLoadPatch {
  const payload = res && typeof res === 'object' ? res as { active?: unknown; history?: unknown; rateLimited?: unknown; unavailable?: unknown } : {};
  const patch: LimitOrdersLoadPatch = {
    ordersActive: Array.isArray(payload.active) ? payload.active : [],
    ordersHistory: Array.isArray(payload.history) ? payload.history : [],
    rateLimited: Boolean(payload.rateLimited)
  };
  if (lower(chain) === 'sol') patch.solUnavailable = Boolean(payload.unavailable);
  return patch;
}

/**
 * 手动刷新挂单后的 toast 文案：服务不可用时不提示「已刷新」；限频按链区分。
 * null 表示这条路径不提示。
 */
export function describeLimitOrdersRefreshToast({
  chain = 'near',
  rateLimited = false,
  unavailable = false
}: { chain?: string; rateLimited?: boolean; unavailable?: boolean } = {}): LimitTextPair | null {
  if (unavailable) return null;
  if (!rateLimited) return { zh: '已刷新挂单列表', en: 'Orders refreshed' };
  return lower(chain) === 'bsc'
    ? { zh: 'BSC 限价单服务当前请求频繁，请稍后刷新', en: 'BSC limit order service rate limited; refresh shortly' }
    : { zh: '限价单服务请求频繁，请稍后刷新', en: 'Limit order service rate limited; refresh shortly' };
}

/** 终态挂单被本地拦截时的提示：claim 与 cancel 是两句话，文案唯一一份。 */
export function describeLimitClosedToast({ action = 'cancel' }: { action?: string } = {}): LimitTextPair {
  return action === 'claim'
    ? { zh: '该挂单已结束，无可领取资产', en: 'Nothing left to claim for this order' }
    : { zh: '该挂单已结束，无法撤销', en: 'Order already closed; cannot cancel' };
}

/** 按订单号闸门的结果（拦截时带成对文案）。 */
export interface LimitActionDecisionById extends LimitActionDecision {
  toast?: LimitTextPair;
}

/**
 * 撤单/领取的本地闸门（一口价）：按订单号找回记录 → 判定是否可操作 → 拦截时给成对文案。
 * 订单不存在时放行（链上返回真相），与 `decideLimitOrderAction` 一致。
 */
export function decideLimitOrderActionById<T extends LimitOrderLike = LimitOrderLike>({
  active = [],
  history = [],
  orderId = '',
  action = 'cancel'
}: FindLimitOrderRecordParams<T> & { action?: string } = {}): LimitActionDecisionById {
  const { order, isHistory } = findLimitOrderRecord<T>({ active, history, orderId });
  const decision = decideLimitOrderAction({ order, isHistory, action });
  return decision.allowed ? decision : Object.assign({}, decision, { toast: describeLimitClosedToast({ action }) });
}

/**
 * 翻币对前的本地闸门：EVM 的「原生 Gas 币」只是占位地址，不能当卖出币；
 * NEAR / Solana 的原生币可以挂单（各自有 wrap / 冻结租金规则），所以放行。
 */
export function canFlipLimitTokens({
  chain = 'near',
  buyContract = '',
  isEvmNativeSentinel = null
}: { chain?: string; buyContract?: unknown; isEvmNativeSentinel?: ((address: unknown) => unknown) | null } = {}): LimitActionDecision {
  const key = lower(chain) || 'near';
  if (key === 'near' || key === 'sol') return { allowed: true, code: 'LIMIT_FLIP_ALLOWED' };
  const sentinel = typeof isEvmNativeSentinel === 'function' ? Boolean(isEvmNativeSentinel(buyContract)) : false;
  return sentinel ? { allowed: false, code: 'LIMIT_FLIP_NATIVE_SELL' } : { allowed: true, code: 'LIMIT_FLIP_ALLOWED' };
}

/** 限价单链级参数（押金 / Gas 预留 / Solana 最低额）。 */
export interface LimitOrderLimits {
  dclStorageDeposit: number;
  dclGasReserve: number;
  solMinUsd: number;
  solGasReserve: number;
}

/** 链适配器上报的限价参数（缺字段走产品默认值）。 */
export interface LimitOrderLimitsSource {
  DCL_STORAGE_DEPOSIT_NEAR?: unknown;
  DCL_GAS_RESERVE_NEAR?: unknown;
  SOL_LIMIT_MIN_USD?: unknown;
  SOL_LIMIT_GAS_RESERVE?: unknown;
  [field: string]: unknown;
}

/**
 * 限价单链级参数（押金 / Gas 预留 / Solana 最低额）的唯一口径。
 * 链适配器给了就用真实值，缺省值是产品参数（不是行情数据），但仍集中在 Domain 一处。
 */
export function resolveLimitOrderLimits(limitOrders: LimitOrderLimitsSource | null = null): LimitOrderLimits {
  const lo: LimitOrderLimitsSource = limitOrders && typeof limitOrders === 'object' ? limitOrders : {};
  return {
    dclStorageDeposit: Number(lo.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
    dclGasReserve: Number(lo.DCL_GAS_RESERVE_NEAR ?? 0.05),
    solMinUsd: Number(lo.SOL_LIMIT_MIN_USD ?? 5),
    solGasReserve: Number(lo.SOL_LIMIT_GAS_RESERVE ?? 0.005)
  };
}

/** 表单/派生状态补丁（只声明本模块写到的字段）。 */
export interface LimitDraftPatch {
  amountIn?: string;
  targetRate?: string;
  priceInverted?: null;
  snappedPoint?: null;
  liveMarketRate?: null;
  poolInfo?: null;
  evmAllowanceRaw?: null;
  evmAllowanceFailed?: boolean;
  dclStorageRegistered?: null;
  solUnavailable?: boolean;
  rateLimited?: boolean;
  errorMsg?: string;
  sellContract?: string;
  buyContract?: string;
  ordersActive?: LimitOrderLike[];
  ordersHistory?: LimitOrderLike[];
}

/** 每次换链/翻币对都要作废的派生缓存（价格方向、点位、授权、链可用性、错误）。 */
export function buildLimitDerivedResetPatch(): LimitDraftPatch {
  return {
    priceInverted: null,
    snappedPoint: null,
    evmAllowanceRaw: null,
    evmAllowanceFailed: false,
    dclStorageRegistered: null,
    solUnavailable: false,
    rateLimited: false,
    errorMsg: ''
  };
}

/** 翻币对：清金额 + 委托价（AGENTS §4 双清红线），并作废全部派生缓存。 */
export function buildLimitFlipPatch(): LimitDraftPatch {
  return Object.assign({ amountIn: '', targetRate: '' }, buildLimitDerivedResetPatch());
}

/** 切换链：合约对、行情、池子与挂单列表全部作废 + 清金额/委托价。 */
export function buildLimitChainResetPatch(): LimitDraftPatch {
  return Object.assign({
    sellContract: '',
    buyContract: '',
    liveMarketRate: null,
    poolInfo: null,
    ordersActive: [],
    ordersHistory: []
  }, buildLimitFlipPatch());
}

/** 关闭限价面板：只清用户输入与错误文案，保留币对偏好（AGENTS §4：不持久化交易金额/委托价）。 */
export function buildLimitDraftClearPatch(): LimitDraftPatch {
  return { amountIn: '', targetRate: '', snappedPoint: null, errorMsg: '' };
}

// 语言选择函数类型在此 re-export，供 form-view 等调用方措辞复用。
export type { LimitTranslate };
