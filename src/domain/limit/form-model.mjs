// Domain 层 · 限价单表单预览 / 价格提示 / 动作闸门（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；点价换算、行情价、授权额度由调用方注入。
// 不伪造数据：缺价格 / 缺点价端口时一律返回 null，界面显示 `--`，绝不回填默认价。
import { computeLimitWorseMarketPct, resolveLimitOrderStatus, toLimitDisplayPrice, LIMIT_ORDER_STATUS } from './price.mjs';

function lower(value) {
  return String(value === null || value === undefined ? '' : value).toLowerCase();
}

function positiveOrNull(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 表单劣于市价提示的触发阈值（%）与升级为红色警告的阈值（%）。 */
export const LIMIT_PRICE_WARN_PCT = 0.5;
export const LIMIT_PRICE_CRITICAL_PCT = 5;

/**
 * 价格方向感知的「劣于市价」判定。
 *
 * canonical `rate` 是「1 个卖出币换多少买入币」。界面反向显示（`inverted`）时展示的是买单价，
 * 因此同一个 canonical 条件在用户眼里是两句话：
 * - 卖单：目标价低于市价 → 「卖单价低于市价」；
 * - 买单（反向显示）：买单价高于市价 → 「买单价高于市价」。
 * 文案由 UI 按 `side` 用 t(zh,en) 生成，本函数只给百分比与等级。
 * `pct` 在 canonical 空间（(市价−目标)/市价，与旧公式一致，阈值也用它）；
 * `displayPct` 在界面显示空间（买单价涨幅 = (1/rate − 1/市价)/(1/市价)），用于「买单价高于市价 +X%」文案。
 *
 * @returns {{ level:'none'|'warn'|'critical', tone:''|'high'|'critical', pct:number, displayPct:number, side:'buy'|'sell' }}
 */
export function evaluateLimitPriceNotice({
  rate,
  marketRate,
  inverted = false,
  warnPct = LIMIT_PRICE_WARN_PCT,
  criticalPct = LIMIT_PRICE_CRITICAL_PCT
} = {}) {
  const side = inverted ? 'buy' : 'sell';
  const pct = computeLimitWorseMarketPct({ rate, marketRate });
  const displayPct = pct > 0 && pct < 100 ? (pct / (1 - pct / 100)) : pct;
  if (!(pct > 0)) return { level: 'none', tone: '', pct: 0, displayPct: 0, side };
  const warn = Number(warnPct);
  const critical = Number(criticalPct);
  const level = pct >= (Number.isFinite(critical) ? critical : LIMIT_PRICE_CRITICAL_PCT)
    ? 'critical'
    : (pct >= (Number.isFinite(warn) ? warn : LIMIT_PRICE_WARN_PCT) ? 'warn' : 'none');
  return { level, tone: level === 'critical' ? 'critical' : (level === 'warn' ? 'high' : ''), pct, displayPct, side };
}

/**
 * NEAR DCL 挂单的「劣于市价」参照价：优先用池子当前点换算的现价，缺池子状态才回落到实时报价。
 * `pointToRate` 是调用方注入的点价换算端口；抛错/非正数都视为缺失。
 */
export function resolveLimitMarketRate({ poolInfo = null, liveMarketRate = null, pointToRate = null } = {}) {
  const rawPoint = poolInfo && poolInfo.currentPoint !== undefined && poolInfo.currentPoint !== null
    ? poolInfo.currentPoint
    : null;
  const point = rawPoint === null ? NaN : Number(rawPoint);
  if (Number.isFinite(point) && typeof pointToRate === 'function') {
    try {
      const fromPoint = Number(pointToRate(point));
      if (Number.isFinite(fromPoint) && fromPoint > 0) return fromPoint;
    } catch (_) { /* 点价端口异常按缺失处理 */ }
  }
  return positiveOrNull(liveMarketRate);
}

/** 实际生效汇率：优先取对齐后的链上点位，缺失/异常才用输入框里的目标价。 */
export function resolveLimitEffectiveRate({ rate, snappedPoint = null, pointToRate = null } = {}) {
  if (snappedPoint !== null && snappedPoint !== undefined && typeof pointToRate === 'function') {
    try {
      const fromPoint = Number(pointToRate(snappedPoint));
      if (Number.isFinite(fromPoint) && fromPoint > 0) return fromPoint;
    } catch (_) { /* 端口异常回落目标价 */ }
  }
  return positiveOrNull(rate);
}

/**
 * DCL 档位预览：目标价 → 链上 point → 对齐后的精确价；可选拆两档。
 * 只在「链上真正会用到的口径」下给出数字，UI 只负责格式化与文案。
 * @returns {{ point:number, exactRate:number, appliedRate:number,
 *            legs: Array<{amount:number|null, rate:number}>|null }|null}
 */
export function planLimitTickPreview({
  rate,
  snappedPoint = null,
  splitTwoTicks = false,
  amount = null,
  ports = null
} = {}) {
  const target = positiveOrNull(rate);
  const priceToPoint = ports && ports.priceToPoint;
  const pointToPrice = ports && ports.pointToPrice;
  if (target === null || typeof priceToPoint !== 'function' || typeof pointToPrice !== 'function') return null;
  try {
    const point = (snappedPoint === null || snappedPoint === undefined) ? priceToPoint(target) : snappedPoint;
    if (point === null || point === undefined) return null;
    const exactRate = Number(pointToPrice(point));
    if (!Number.isFinite(exactRate) || exactRate <= 0) return null;
    const amt = positiveOrNull(amount);
    if (splitTwoTicks && typeof ports.resolveSplitTwoTickPoints === 'function') {
      const points = ports.resolveSplitTwoTickPoints(target);
      if (!Array.isArray(points) || points.length < 2) return { point, exactRate, appliedRate: exactRate, legs: null };
      const rates = [Number(pointToPrice(points[0])), Number(pointToPrice(points[1]))];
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
} = {}) {
  const enteredNum = Number(entered);
  const hasEntered = entered !== null && entered !== undefined && String(entered).trim() !== ''
    && Number.isFinite(enteredNum) && enteredNum > 0;
  const chainKey = lower(chain) || 'near';
  const balance = Number(sellBalance);
  let amount;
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

/**
 * 撤单/领取前置闸门：终态订单（已成交 / 已撤单 / 已过期 / 已结束）与在途请求一律不可再操作。
 * 订单对象缺失（状态未知）时放行，由链上返回真相，避免误伤乐观插入的行。
 * `action='claim'` 时已成交订单仍可领取，其余终态不可。
 * @returns {{ allowed:boolean, code:string }}
 */
export function decideLimitOrderAction({ order = null, isHistory = false, inFlight = false, action = 'cancel' } = {}) {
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
export function isLimitAllowanceConfirmed({ allowanceRaw, neededRaw } = {}) {
  let have;
  try {
    have = BigInt(allowanceRaw);
  } catch (_) {
    return false;
  }
  let need = null;
  try {
    need = BigInt(neededRaw);
  } catch (_) { /* 需要量非法按最小 1 wei 判定 */ }
  const threshold = need !== null && need > 0n ? need : 1n;
  return have >= threshold;
}

/**
 * 在「进行中 / 历史」列表里按订单号找回订单（orderKey / uid / orderId / order_id / id 任一命中）。
 * 找不到时返回 `{ order:null, isHistory:false }`，由动作闸门决定放行（链上返回真相）。
 */
export function findLimitOrderRecord({ active = [], history = [], orderId = '' } = {}) {
  const key = String(orderId);
  const matches = (order) => Boolean(order) && [order.orderKey, order.uid, order.orderId, order.order_id, order.id]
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
export function normalizeLimitTargetRateInput({ raw = '', inverted = false } = {}) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!text) return '';
  if (!inverted) return text;
  const num = Number(text);
  return Number.isFinite(num) && num > 0 ? Number((1 / num).toPrecision(8)).toString() : '';
}

/**
 * 刷新 / 封装按钮的忙态文案（中英成对，唯一一份）。Preact 只负责按 `busy` 落字。
 * kind 取旧层的 `setRefreshBusy` / `setWrapBusy`。
 */
export function describeLimitButtonBusy({ kind = 'setRefreshBusy', busy = false } = {}) {
  const wrap = String(kind).toLowerCase().indexOf('wrap') !== -1;
  return {
    busy: Boolean(busy),
    busyText: wrap ? { zh: '封装中...', en: 'Wrapping...' } : { zh: '刷新中...', en: 'Refreshing...' },
    idleText: wrap ? { zh: '封装', en: 'Wrap' } : { zh: '刷新', en: 'Refresh' }
  };
}

/**
 * 挂单列表请求结果 → State 补丁：缺字段一律清空（不保留旧快照冒充最新），
 * `solUnavailable` 只在 Solana 记录（各链能力不同，别的链不该带这个标志）。
 */
export function buildLimitOrdersLoadPatch({ chain = 'near', res = null } = {}) {
  const payload = res && typeof res === 'object' ? res : {};
  const patch = {
    ordersActive: Array.isArray(payload.active) ? payload.active : [],
    ordersHistory: Array.isArray(payload.history) ? payload.history : [],
    rateLimited: Boolean(payload.rateLimited)
  };
  if (lower(chain) === 'sol') patch.solUnavailable = Boolean(payload.unavailable);
  return patch;
}

/**
 * 手动刷新挂单后的 toast 文案：服务不可用时不提示「已刷新」；限频按链区分。
 * @returns {{ zh:string, en:string }|null} null 表示这条路径不提示。
 */
export function describeLimitOrdersRefreshToast({ chain = 'near', rateLimited = false, unavailable = false } = {}) {
  if (unavailable) return null;
  if (!rateLimited) return { zh: '已刷新挂单列表', en: 'Orders refreshed' };
  return lower(chain) === 'bsc'
    ? { zh: 'BSC 限价单服务当前请求频繁，请稍后刷新', en: 'BSC limit order service rate limited; refresh shortly' }
    : { zh: '限价单服务请求频繁，请稍后刷新', en: 'Limit order service rate limited; refresh shortly' };
}

/** 终态挂单被本地拦截时的提示：claim 与 cancel 是两句话，文案唯一一份。 */
export function describeLimitClosedToast({ action = 'cancel' } = {}) {
  return action === 'claim'
    ? { zh: '该挂单已结束，无可领取资产', en: 'Nothing left to claim for this order' }
    : { zh: '该挂单已结束，无法撤销', en: 'Order already closed; cannot cancel' };
}

/**
 * 撤单/领取的本地闸门（一口价）：按订单号找回记录 → 判定是否可操作 → 拦截时给成对文案。
 * 订单不存在时放行（链上返回真相），与 `decideLimitOrderAction` 一致。
 * @returns {{ allowed:boolean, code:string, toast?:{zh:string,en:string} }}
 */
export function decideLimitOrderActionById({ active = [], history = [], orderId = '', action = 'cancel' } = {}) {
  const { order, isHistory } = findLimitOrderRecord({ active, history, orderId });
  const decision = decideLimitOrderAction({ order, isHistory, action });
  return decision.allowed ? decision : Object.assign({}, decision, { toast: describeLimitClosedToast({ action }) });
}

/**
 * 翻币对前的本地闸门：EVM 的「原生 Gas 币」只是占位地址，不能当卖出币；
 * NEAR / Solana 的原生币可以挂单（各自有 wrap / 冻结租金规则），所以放行。
 * @returns {{ allowed:boolean, code:string }}
 */
export function canFlipLimitTokens({ chain = 'near', buyContract = '', isEvmNativeSentinel = null } = {}) {
  const key = lower(chain) || 'near';
  if (key === 'near' || key === 'sol') return { allowed: true, code: 'LIMIT_FLIP_ALLOWED' };
  const sentinel = typeof isEvmNativeSentinel === 'function' ? Boolean(isEvmNativeSentinel(buyContract)) : false;
  return sentinel ? { allowed: false, code: 'LIMIT_FLIP_NATIVE_SELL' } : { allowed: true, code: 'LIMIT_FLIP_ALLOWED' };
}

/**
 * 限价单链级参数（押金 / Gas 预留 / Solana 最低额）的唯一口径。
 * 链适配器给了就用真实值，缺省值是产品参数（不是行情数据），但仍集中在 Domain 一处。
 */
export function resolveLimitOrderLimits(limitOrders = null) {
  const lo = limitOrders && typeof limitOrders === 'object' ? limitOrders : {};
  return {
    dclStorageDeposit: Number(lo.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
    dclGasReserve: Number(lo.DCL_GAS_RESERVE_NEAR ?? 0.05),
    solMinUsd: Number(lo.SOL_LIMIT_MIN_USD ?? 5),
    solGasReserve: Number(lo.SOL_LIMIT_GAS_RESERVE ?? 0.005)
  };
}

/** 每次换链/翻币对都要作废的派生缓存（价格方向、点位、授权、链可用性、错误）。 */
export function buildLimitDerivedResetPatch() {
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
export function buildLimitFlipPatch() {
  return Object.assign({ amountIn: '', targetRate: '' }, buildLimitDerivedResetPatch());
}

/** 切换链：合约对、行情、池子与挂单列表全部作废 + 清金额/委托价。 */
export function buildLimitChainResetPatch() {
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
export function buildLimitDraftClearPatch() {
  return { amountIn: '', targetRate: '', snappedPoint: null, errorMsg: '' };
}

function submitText(disabled, action, zh, en) {
  return { disabled: Boolean(disabled), action: action || 'submit', text: { zh, en } };
}

/**
 * 下单按钮的 code→文案映射（唯一一份，中文/英文成对）。
 * code 与参数都来自 `evaluateLimitSubmitState`；UI 只做 `t(text.zh, text.en)` 选择。
 * `formatBal` 是表现层金额格式化端口（auto_wrap 文案需要 4 位小数），其余为纯字符串拼接。
 */
export function describeLimitSubmitCode({
  code = '',
  params = {},
  symbol = '',
  chain = 'near',
  formatBal = (value) => String(value)
} = {}) {
  const p = params || {};
  const sym = p.symbol || symbol || '';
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

/**
 * 「劣于市价」提示后缀（方向感知）：卖单提示「卖单价低于市价」，反向显示时提示「买单价高于市价」。
 * 参照价优先取 NEAR 池子当前点，其余链用实时报价；缺价返回 null（不提示，也不猜）。
 * @returns {{ zh:string, en:string }|null}
 */
export function describeLimitWorsePrompt({
  chain = 'near',
  rate = '',
  snappedPoint = null,
  inverted = false,
  tick = null,
  poolInfo = null,
  liveMarketRate = null,
  warnPct = 5
} = {}) {
  const pointToRate = chain === 'near' && tick ? tick.pointToPrice : null;
  const effectiveRate = chain === 'near'
    ? resolveLimitEffectiveRate({ rate, snappedPoint, pointToRate })
    : Number(rate);
  const marketRate = resolveLimitMarketRate({ poolInfo, liveMarketRate, pointToRate });
  const notice = evaluateLimitPriceNotice({ rate: effectiveRate, marketRate, inverted, warnPct });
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

/** 代币按钮元数据（Preact 只拿这四个字段画图标与符号）。 */
function tokenMetaOf(token, chain) {
  return token
    ? { symbol: token.symbol, blockchain: token.blockchain || chain, logoURI: token.logoURI || '', contractAddress: token.contractAddress || '' }
    : null;
}

/**
 * 限价表单视图模型（DOM 无关）：金额/余额/市价/劣于市价提示/预估获得/费用与可用性文案。
 *
 * 输入全部是已取好的事实（代币、余额、报价、档位预览、下单闸门结果），
 * 取数（State、钱包、适配器）留在旧层；格式化函数（`formatBal`/`formatTokenPrice`/`formatUsd`/
 * `unitPriceOf`）与 `t` 由调用方按端口注入，本函数不读写 DOM、不发请求、不猜价格。
 *
 * @returns {{ form:object, snappedPoint:number|null }} snappedPoint 非空表示首个预览档位需要回写 State。
 */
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
} = {}) {
  const t = typeof ports.t === 'function' ? ports.t : (zh) => zh;
  const fmtBal = typeof ports.formatBal === 'function' ? ports.formatBal : (value) => String(value);
  const fmtPrice = typeof ports.formatTokenPrice === 'function' ? ports.formatTokenPrice : () => '--';
  const fmtUsd = typeof ports.formatUsd === 'function' ? ports.formatUsd : () => '--';
  const unitPriceOf = typeof ports.unitPriceOf === 'function' ? ports.unitPriceOf : () => null;

  const amt = Number(amountIn);
  const rate = preview ? preview.appliedRate : Number(targetRate);
  // 展示方向：反转时把 canonical 汇率取倒数再格式化（文案属 UI，本层只算数）。
  const asDisplay = (value) => (inverted && value > 0 ? 1 / value : value);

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
  const netLabelOf = (token) => {
    if (!token) return '--';
    const net = token.networkName || String(chain).toUpperCase();
    const pxStr = fmtPrice(unitPriceOf(token));
    return pxStr !== '--' ? `${net} · ${pxStr}` : net;
  };

  const form = {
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
