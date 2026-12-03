// Domain 层 · Swap 表单状态机（纯函数）：切币/翻币对/金额输入/重置。
// 依赖规则：不得依赖 UI / Chains / Infra；DOM 写入与持久化偏好由调用方完成。
// 红线（AGENTS §4）：任何币种/币对变化都必须同时清空金额与旧报价，禁止跨币种残留。
//
// 类型口径：swapState 一律按 unknown 入参再一次性窄化（调用方既有 Record<string, unknown>、SwapStateView 与裸对象）；
// 补丁对象保持原字段与空串/null 语义，不做默认值填充。

/** swap 表单状态的只读形状（字段缺失一律按 undefined 处理）。 */
interface SwapFormState {
  fromAssetId?: string;
  toAssetId?: string;
  amountIn?: string;
  _isMaxSweep?: boolean;
  _maxSweepAssetId?: string;
  _maxSweepAmount?: string;
  [field: string]: unknown;
}

/** 切币计划（domIds 交给调用方清 DOM，patch 直接 Object.assign 回 state）。 */
export interface SwapTokenSelectPlan {
  ok: boolean;
  code: string;
  nextFromAssetId: string;
  nextToAssetId: string;
  amountCleared: boolean;
  domIds: string[];
  patch: Record<string, unknown>;
  [field: string]: unknown;
}

/** 金额输入文本归一：只 trim，不做数值兜底（非法值留给校验层报错，不用默认值伪装）。 */
export function normalizeSwapAmountText(raw: unknown): string {
  return String(raw === undefined || raw === null ? '' : raw).trim();
}

/** 清空 Max 全部(Sweep) 标记。 */
export function buildSwapMaxSweepClearedPatch(): Record<string, unknown> {
  return { _isMaxSweep: false, _maxSweepAssetId: '', _maxSweepAmount: '' };
}

/** 清空报价展示（数量/报价对象/汇率）。 */
export function buildSwapQuoteClearedPatch(): Record<string, unknown> {
  return { amountOut: '', quoteData: null, _quoteRateOutPerIn: null };
}

/** 取消进行中的报价请求（定时器与 AbortController 由调用方释放）。 */
export function buildSwapQuoteCancelPatch(): Record<string, unknown> {
  return { _quotePending: false, _quoting: false, _quoteAbortCtrl: null };
}

/** 完整的表单重置补丁：金额、报价、Max 标记、错误与请求态一次清干净。 */
export function buildSwapFormResetPatch(): Record<string, unknown> {
  return Object.assign(
    { amountIn: '', _lastError: '', _quoting: false, _quotePending: false },
    buildSwapMaxSweepClearedPatch(),
    buildSwapQuoteClearedPatch()
  );
}

/**
 * 翻币对补丁：互换源/目标、清空收款地址与实时 Gas 缓存，并且必须清空金额与旧报价。
 * 返回的是「下一份 swap state 的补丁」，调用方直接 Object.assign(st.swap, patch)。
 */
export function buildSwapFlipPatch(swapState: unknown = {}): Record<string, unknown> {
  const st = (swapState || {}) as SwapFormState;
  return Object.assign(
    {
      fromAssetId: st.toAssetId,
      toAssetId: st.fromAssetId,
      recipientAddress: '',
      rateInverted: false,
      _quoting: false,
      _lastError: '',
      _liveGas: null,
      _destDexLiveGas: null
    },
    buildSwapMaxSweepClearedPatch(),
    buildSwapQuoteClearedPatch(),
    { amountIn: '' }
  );
}

/** 切币入参。 */
export interface PlanSwapTokenSelectArgs {
  side?: string;
  assetId?: unknown;
  swapState?: unknown;
}

/**
 * 换币（选择器）补丁：把「切源币/切目标币」的全部状态影响收敛到 Domain。
 *
 * 规则（与旧 `selectSwapToken` 行为逐字一致）：
 * - 切源币：若选的正是当前目标币 → 目标币回退为旧源币；随后源币=所选；**必清金额与旧报价**；
 * - 切目标币：若选的正是当前源币 → 源币回退为旧目标币，且**清金额与旧报价**；否则只清收款地址；
 * - 两端都清汇率翻转、Max 快照、请求态与错误，旧报价一律作废（禁止跨币种残留）。
 *
 * DOM 输入框清空由调用方用返回的 `domIds` 走既有 `resetFormFields`（Domain 不碰 DOM）。
 */
export function planSwapTokenSelect({ side = 'from', assetId = '', swapState = {} }: PlanSwapTokenSelectArgs = {}): SwapTokenSelectPlan {
  const st = (swapState || {}) as SwapFormState;
  const nextId = String(assetId === undefined || assetId === null ? '' : assetId);
  const base: SwapTokenSelectPlan = {
    ok: false,
    code: 'SWAP_TOKEN_SELECT_EMPTY',
    nextFromAssetId: st.fromAssetId || '',
    nextToAssetId: st.toAssetId || '',
    amountCleared: false,
    domIds: [],
    patch: {}
  };
  if (!nextId) return base;

  const quoteCleared = Object.assign(
    { rateInverted: false, _lastError: '', _quoting: false },
    buildSwapMaxSweepClearedPatch(),
    buildSwapQuoteClearedPatch()
  );

  if (side === 'to') {
    const flip = nextId === st.fromAssetId;
    return {
      ok: true,
      code: 'SWAP_TOKEN_SELECT_TO',
      nextFromAssetId: flip ? (st.toAssetId || '') : (st.fromAssetId || ''),
      nextToAssetId: nextId,
      amountCleared: flip,
      domIds: flip ? ['swap-amount-in'] : [],
      patch: Object.assign({ recipientAddress: '' }, quoteCleared, flip ? { amountIn: '' } : {})
    };
  }

  const flip = nextId === st.toAssetId;
  return {
    ok: true,
    code: 'SWAP_TOKEN_SELECT_FROM',
    nextFromAssetId: nextId,
    nextToAssetId: flip ? (st.fromAssetId || '') : (st.toAssetId || ''),
    amountCleared: true,
    domIds: ['swap-amount-in'],
    patch: Object.assign({ amountIn: '' }, quoteCleared)
  };
}

/**
 * 金额输入补丁：写入用户输入并清掉旧报价；非 Max 路径还要清掉 Max 标记，
 * 避免“输入 3 但标记仍是 Max”导致签名前被误判为全部兑换。
 */
export function planSwapAmountInput({ rawInput = '', preserveMaxSweep = false }: { rawInput?: unknown; preserveMaxSweep?: unknown } = {}): Record<string, unknown> {
  const patch: Record<string, unknown> = { amountIn: normalizeSwapAmountText(rawInput), _lastError: '', _quoting: false };
  return preserveMaxSweep ? patch : Object.assign(patch, buildSwapMaxSweepClearedPatch());
}

/** 当前金额是否仍是「全部(Max)」快照：币种与金额都必须匹配。 */
export function isSwapMaxSweepActive(swapState: unknown, fromToken: unknown, amtStr: unknown): boolean {
  const st = (swapState || {}) as SwapFormState;
  if (!st._isMaxSweep || !fromToken) return false;
  const tok = fromToken as { assetId?: string | null };
  const idMatch = String(st._maxSweepAssetId || '').toLowerCase() === String(tok.assetId || '').toLowerCase();
  const current = amtStr === undefined || amtStr === null
    ? (st.amountIn === undefined || st.amountIn === null ? '' : st.amountIn)
    : amtStr;
  const valMatch = String(st._maxSweepAmount || '').trim() === String(current).trim();
  return idMatch && valMatch;
}

/** 余额不足文案入参。 */
export interface DescribeInsufficientTokenBalanceArgs {
  symbol?: unknown;
  available?: unknown;
  t?: ((zh: string, en: string) => string) | null;
  formatAmount?: ((value: number, decimals?: number) => string) | null;
}

/** 余额不足文案（中英双语由 t 注入，金额格式化由 formatAmount 注入）：必须带「当前可用」。 */
export function describeInsufficientTokenBalance({ symbol = '', available = null, t = null, formatAmount = null }: DescribeInsufficientTokenBalanceArgs = {}): string {
  const tr: (zh: string, en: string) => string = typeof t === 'function' ? t : (zh: string) => zh;
  const sym = String(symbol || '');
  const num = Number(available);
  const known = available !== null && available !== undefined && available !== '' && Number.isFinite(num);
  const raw = known && typeof formatAmount === 'function' ? formatAmount(num, 6) : (known ? String(num) : null);
  const shown = raw === null || raw === undefined || raw === '' ? '--' : String(raw);
  return `${sym} ${tr('余额不足', 'insufficient balance')} (${tr('当前可用', 'available')}: ${shown} ${sym})`;
}
