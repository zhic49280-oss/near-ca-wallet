// Domain 层 · 限价单「渲染读面」组装：下单按钮态、表单视图模型、挂单列表 props。
//
// 旧分片 150 原来用 ~100 行做同一件事：从 State/钱包/适配器取数 → 算预览 → 拼文案 → 推给 Preact。
// 现在这三块都在 Domain，旧层只注入端口（适配器方法 + 格式化 + 国际化），不再持有任何判定或文案。
//
// 端口：见 limitChainPorts（150）与各函数注释；缺端口一律回退为 `--` / 空态，不伪造数据。
import { buildLimitFormView, planLimitTickPreview } from './form-model.mjs';
import { computeLimitNearTokenBalance, shouldShowLimitWrapButton } from './selection.mjs';
import { selectLimitOrdersView } from './price.mjs';
import { buildLimitSubmitView } from './submit-view.mjs';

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
} = {}) {
  if (!wallet || !token) return null;
  const bc = String(token.blockchain || '').toLowerCase();
  if (bc === 'near') {
    const cid = String(token.contractAddress || '').trim();
    const entry = wallet.nearNep141Balances && wallet.nearNep141Balances[cid];
    const ftBal = entry && typeof entry.formatted === 'number' && Number.isFinite(entry.formatted) ? entry.formatted : 0;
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

/**
 * 下单/授权按钮态（含中英文案对；旧层只做语言选择）。
 * @returns {{ disabled:boolean, action:string, text:{zh:string,en:string}|null }}
 */
export function buildLimitSubmitState({ chain = 'near', limitState = {}, wallet = null, sellToken = null, buyToken = null, ports = {} } = {}) {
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
 * @returns {{ form:object, snappedPoint:number|null, submitState:object }}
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
} = {}) {
  const p = ports || {};
  const preview = planLimitTickPreview({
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
    sellBalance: sellToken && typeof p.tokenBalance === 'function' ? p.tokenBalance(wallet, sellToken) : null,
    buyBalance: buyToken && typeof p.tokenBalance === 'function' ? p.tokenBalance(wallet, buyToken) : null,
    sellPrice: typeof p.tokenPrice === 'function' ? p.tokenPrice(sellToken) : null,
    buyPrice: typeof p.tokenPrice === 'function' ? p.tokenPrice(buyToken) : null,
    submitState: { disabled: submitState.disabled, text },
    showWrapBtn: Boolean(wallet && sellToken) && shouldShowLimitWrapButton({
      chain,
      sellContract: sellToken.contractAddress,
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
} = {}) {
  const p = ports || {};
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
