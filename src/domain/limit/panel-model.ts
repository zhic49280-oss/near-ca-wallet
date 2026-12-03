// Domain 层 · 限价单「渲染读面」组装：下单按钮态、表单视图模型、挂单列表 props。
//
// 旧分片 150 原来用 ~100 行做同一件事：从 State/钱包/适配器取数 → 算预览 → 拼文案 → 推给 Preact。
// 现在这三块都在 Domain，旧层只注入端口（适配器方法 + 格式化 + 国际化），不再持有任何判定或文案。
//
// 端口：见 limitChainPorts（150）与各函数注释；缺端口一律回退为 `--` / 空态，不伪造数据。
import { buildLimitFormView, planLimitTickPreview } from './form-model.ts';
import type { LimitTickPreview } from './form-model.ts';
import { computeLimitNearTokenBalance, shouldShowLimitWrapButton } from './selection.ts';
import type { LimitTokenLike, LimitWrapEvmConfig } from './selection.ts';
import { selectLimitOrdersView } from './price.ts';
import type { LimitOrderLike, LimitTranslate } from './price.ts';
import { buildLimitSubmitView } from './submit-view.ts';
import type { LimitSubmitPorts } from './submit-view.ts';
import type { LimitTick } from './dcl-tuning.ts';

/** 钱包缓存（只读取 NEAR NEP-141 余额表）。 */
export interface LimitPanelWallet {
  nearNep141Balances?: Record<string, unknown> | null;
  [field: string]: unknown;
}

/** 渲染读面端口：适配器方法 + 格式化 + 国际化（全部注入）。 */
export interface LimitPanelPorts extends LimitSubmitPorts {
  t?: LimitTranslate;
  solMinUsd?: unknown;
  formatBal?: (value: unknown, maxDecimals?: number) => string;
  formatTokenPrice?: (value: unknown) => string;
  formatUsd?: (value: unknown) => string;
  unitPriceOf?: (token: unknown) => unknown;
  fromBaseUnits?: (raw: unknown, decimals: unknown) => string;
  pointToPrice?: (point: number) => unknown;
  [field: string]: unknown;
}

/** 限价表单状态（只声明读面用到的字段，其余原样忽略）。 */
export interface LimitPanelState {
  amountIn?: unknown;
  targetRate?: unknown;
  submitting?: unknown;
  dclStorageRegistered?: boolean | null;
  solUnavailable?: unknown;
  evmAllowanceRaw?: unknown;
  evmAllowanceFailed?: unknown;
  snappedPoint?: unknown;
  splitTwoTicks?: unknown;
  priceInverted?: boolean | null;
  poolInfo?: Record<string, unknown> | null;
  liveMarketRate?: unknown;
  ordersActive?: readonly LimitOrderLike[] | null;
  ordersHistory?: readonly LimitOrderLike[] | null;
  ordersTab?: string;
  rateLimited?: unknown;
  ordersLoading?: unknown;
  cancellingOrderId?: unknown;
  claimingOrderId?: unknown;
  [field: string]: unknown;
}

/**
 * 解析限价单代币可卖余额：
 * - NEAR wrap.near：wNEAR + (原生 NEAR − Gas 预留 − 未注册存储押金)
 * - NEAR 其它 NEP-141：nearNep141Balances[contract].formatted（缺失为 0）
 * - 非 NEAR 链：委托注入的 `nativeBalanceOf(wallet, bc, symbol, contractAddress)`
 */
export function resolveLimitTokenBalance({
  wallet = null,
  token = null,
  nearChainBalance = 0,
  gasReserve = 0.05,
  storageDeposit = 0.5,
  storageRegistered = false,
  nativeBalanceOf = null
}: {
  wallet?: LimitPanelWallet | null;
  token?: LimitTokenLike | null;
  nearChainBalance?: unknown;
  gasReserve?: unknown;
  storageDeposit?: unknown;
  storageRegistered?: boolean;
  nativeBalanceOf?: ((wallet: LimitPanelWallet, bc: string, symbol: unknown, contract: unknown) => unknown) | null;
} = {}): unknown {
  if (!wallet || !token) return null;
  const bc = String(token.blockchain || '').toLowerCase();
  if (bc === 'near') {
    const cid = String(token.contractAddress || '').trim();
    const entry = wallet.nearNep141Balances && (wallet.nearNep141Balances as Record<string, unknown>)[cid];
    const entryFormatted = entry && typeof entry === 'object' ? (entry as Record<string, unknown>).formatted : undefined;
    const ftBal = typeof entryFormatted === 'number' && Number.isFinite(entryFormatted) ? entryFormatted : 0;
    if (cid !== 'wrap.near') return ftBal;
    return computeLimitNearTokenBalance({
      wrappedFormatted: ftBal,
      nativeNear: nearChainBalance,
      gasReserve,
      storageDeposit,
      storageRegistered
    });
  }
  return typeof nativeBalanceOf === 'function'
    ? nativeBalanceOf(wallet, bc, token.symbol, token.contractAddress)
    : null;
}

/** 下单/授权按钮态（含中英文案对；旧层只做语言选择）。 */
export function buildLimitSubmitState({
  chain = 'near',
  limitState = {},
  wallet = null,
  sellToken = null,
  buyToken = null,
  ports = {}
}: {
  chain?: string;
  limitState?: LimitPanelState;
  wallet?: LimitPanelWallet | null;
  sellToken?: LimitTokenLike | null;
  buyToken?: LimitTokenLike | null;
  ports?: LimitPanelPorts | null;
} = {}): { disabled: boolean; action: string; text: { zh: string; en: string } | null } {
  const view = buildLimitSubmitView({
    chain,
    wallet,
    sellToken,
    buyToken,
    amountIn: limitState.amountIn,
    targetRate: limitState.targetRate,
    submitting: Boolean(limitState.submitting),
    dclStorageRegistered: limitState.dclStorageRegistered,
    solUnavailable: Boolean(limitState.solUnavailable),
    evmAllowanceRaw: limitState.evmAllowanceRaw,
    evmAllowanceFailed: Boolean(limitState.evmAllowanceFailed),
    ports
  });
  return view || { disabled: true, action: 'submit', text: null };
}

/**
 * 表单视图模型：档位预览（含首档 point 回写）、余额/市价/劣于市价提示/预估获得/费用。
 */
export function buildLimitFormPanel({
  chain = 'near',
  lang = 'zh',
  limitState = {},
  wallet = null,
  sellToken = null,
  buyToken = null,
  inverted = false,
  baseSymbol = '--',
  quoteSymbol = '--',
  tick = null,
  evmConfig = null,
  ports = {}
}: {
  chain?: string;
  lang?: string;
  limitState?: LimitPanelState;
  wallet?: LimitPanelWallet | null;
  sellToken?: LimitTokenLike | null;
  buyToken?: LimitTokenLike | null;
  inverted?: boolean;
  baseSymbol?: string;
  quoteSymbol?: string;
  tick?: LimitTick | null;
  evmConfig?: LimitWrapEvmConfig | null;
  ports?: LimitPanelPorts | null;
} = {}): { form: Record<string, unknown>; snappedPoint: number | null; submitState: { disabled: boolean; action: string; text: { zh: string; en: string } | null } } {
  const p: LimitPanelPorts = ports || {};
  const preview: LimitTickPreview | null = planLimitTickPreview({
    rate: limitState.targetRate,
    snappedPoint: limitState.snappedPoint,
    splitTwoTicks: Boolean(limitState.splitTwoTicks),
    amount: limitState.amountIn,
    ports: tick
  });
  const submitState = buildLimitSubmitState({ chain, limitState, wallet, sellToken, buyToken, ports: p });
  const text = submitState.text && typeof p.t === 'function' ? p.t(submitState.text.zh, submitState.text.en) : '';
  const nativeBalance = wallet && typeof p.chainBalance === 'function' ? Number(p.chainBalance(wallet, chain) || 0) : 0;
  const view = buildLimitFormView({
    ...limitState,
    chain,
    lang,
    sellToken,
    buyToken,
    inverted,
    baseSymbol,
    quoteSymbol,
    preview,
    tick,
    evmConfig,
    sellBalance: sellToken && typeof p.tokenBalance === 'function' ? p.tokenBalance(wallet, sellToken) as number | null : null,
    buyBalance: buyToken && typeof p.tokenBalance === 'function' ? p.tokenBalance(wallet, buyToken) as number | null : null,
    sellPrice: typeof p.tokenPrice === 'function' ? p.tokenPrice(sellToken) as number | null : null,
    buyPrice: typeof p.tokenPrice === 'function' ? p.tokenPrice(buyToken) as number | null : null,
    submitState: { disabled: submitState.disabled, text },
    showWrapBtn: Boolean(wallet && sellToken) && shouldShowLimitWrapButton({
      chain,
      sellContract: sellToken ? sellToken.contractAddress : '',
      nativeBalance,
      evmConfig
    }),
    solMinUsd: p.solMinUsd,
    ports: p
  });
  return { form: view.form, snappedPoint: view.snappedPoint, submitState };
}

/** 挂单列表 PanelSlot 的 props：订单视图 + 币种目录 + 刷新态 + 表单读面。 */
export function buildLimitOrdersPanelProps({
  chain = 'near',
  lang = 'zh',
  limitState = {},
  tokenList = [],
  form = null,
  ports = {}
}: {
  chain?: string;
  lang?: string;
  limitState?: LimitPanelState;
  tokenList?: LimitTokenLike[];
  form?: Record<string, unknown> | null;
  ports?: LimitPanelPorts | null;
} = {}): Record<string, unknown> {
  const p: LimitPanelPorts = ports || {};
  const view = selectLimitOrdersView({
    active: limitState.ordersActive,
    history: limitState.ordersHistory,
    tab: limitState.ordersTab
  });
  return {
    chain,
    isHistory: view.isHistory,
    items: view.items,
    tokenList,
    rateLimited: Boolean(limitState.rateLimited),
    ordersLoading: Boolean(limitState.ordersLoading),
    cancellingOrderId: limitState.cancellingOrderId || '',
    claimingOrderId: limitState.claimingOrderId || '',
    isEn: lang === 'en',
    formatBal: p.formatBal,
    fromBaseUnits: p.fromBaseUnits,
    dclPointToPrice: p.pointToPrice,
    form
  };
}
