// 原 src/parts/ui-controller/150-limit-orders-core.part.js → ESM 唯一实现（限价簇共享核心）。
// 限价单的纯逻辑全部在 Domain（src/domain/limit/*）：价格方向、币种目录、表单视图模型、DCL 档位、
// 行情取数策略、下单/授权的交易生命周期。本模块只保留：Domain 桥解析、State 落笔、表单状态机推进、
// 链适配器端口注入与 Preact 视图模型推送；DOM 落笔仍由 Preact（LimitOrder*.jsx）独占。
//
// 约定与 modules/send-sheet.mjs 一致：宿主能力由旧分片薄桥在首次调用时注入；模块不 import 上层，
// 也不持有 IIFE 作用域。跨模块（core ↔ ui）调用统一走 host().peer(name)，避免静态循环 import。

let _host = null;
let _limitDomainModules = null;
const _limitUiWarned = new Set();

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindLimitOrdersCoreHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _limitDomainModules = null;
  _limitUiWarned.clear();
  return _host;
}

function host() {
  if (!_host) throw new Error('LIMIT_ORDERS_CORE_HOST_MISSING');
  return _host;
}

const peer = (name) => {
  const fn = typeof host().peer === 'function' ? host().peer(name) : null;
  return typeof fn === 'function' ? fn : null;
};

// ==================== Domain 桥（src/domain/limit/*） ====================
function limitDomainModules() {
  if (!_limitDomainModules) {
    const safeRequire = host().safeRequire;
    _limitDomainModules = (typeof safeRequire === 'function' ? [
      safeRequire('./domain/limit/price.mjs'),
      safeRequire('./domain/limit/selection.mjs'),
      safeRequire('./domain/limit/form-model.mjs'),
      safeRequire('./domain/limit/dcl-tuning.mjs'),
      safeRequire('./domain/limit/market-context.mjs'),
      safeRequire('./domain/limit/action-runner.mjs'),
      safeRequire('./domain/limit/submit-view.mjs'),
      safeRequire('./domain/limit/panel-model.mjs')
    ] : []).filter((mod) => mod && typeof mod === 'object');
  }
  return _limitDomainModules;
}

function limitUiFn(name) {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const injected = typeof host().requireLimitOrdersDomain === 'function' ? host().requireLimitOrdersDomain() : null;
  const sources = [injected, g ? g.NearCAExecution && g.NearCAExecution.limitUi : null,
    ...limitDomainModules(), g ? g.NearCAFramework : null];
  for (const source of sources) {
    if (source && typeof source[name] === 'function') return source[name];
  }
  if (!_limitUiWarned.has(name)) { _limitUiWarned.add(name); console.warn(`[limit] Domain ${name} unavailable; using legacy fallback`); }
  return null;
}

export function limitCall(name, args, fallback) {
  const fn = limitUiFn(name);
  return fn ? fn(args) : fallback;
}

export function limitText(pair, fallback = '') {
  return pair ? host().t(pair.zh, pair.en) : fallback;
}

export const limitExpiry = (days) => limitCall('resolveLimitExpiry', { days }, { days: Number(days) || 7, expiresAt: Math.floor(Date.now() / 1000) + (Number(days) || 7) * 86400 });
export const limitExactBuyRaw = (input) => limitCall('computeExactBuyRaw', input, { ok: false, raw: null });

export function limitSymbolPrice(symbol) {
  return host().getSymbolPrice(symbol === 'wNEAR' ? 'NEAR' : symbol);
}

export function limitTokenIcon(symbol) {
  const tokens = host().getTokens();
  return (tokens && tokens.TOKEN_ICON_MAP && tokens.TOKEN_ICON_MAP[String(symbol).toUpperCase()]) || '';
}

export function limitTokenPrice(token) {
  return limitCall('resolveLimitTokenPrice', { token, fallbackOf: limitSymbolPrice }, null);
}

export function getLimitTokenListForChain(chainKey) {
  const lo = host().getLimitOrders();
  const chain = String(chainKey || 'near').toLowerCase();
  return limitCall('buildLimitTokenListForChain', {
    chain, catalog: host().getSwapTokenCatalog(),
    nearAllowed: lo ? lo.getNearLimitSellTokens() : [], nearMeta: (lo && lo.NEAR_LIMIT_TOKEN_META) || null,
    evmFallbacks: (lo && lo.LIMIT_EVM_FALLBACK_TOKENS && lo.LIMIT_EVM_FALLBACK_TOKENS[chain]) || [],
    priceOf: limitSymbolPrice, iconOf: limitTokenIcon,
    isSolanaEligible: (item) => Boolean(lo && lo.isSolanaTokenEligibleForLimit(item))
  }, []);
}

// 代币可卖余额：NEAR 走 wrap.near 的「wNEAR + 原生 NEAR − Gas/押金」口径，其余链用钱包余额。
export function getLimitTokenBalance(wallet, token) {
  const lo = host().getLimitOrders();
  const st = host().getState();
  return limitCall('resolveLimitTokenBalance', {
    wallet, token,
    nearChainBalance: Number(host().getContracts()?.resolveWalletChainBalance(wallet, 'near') || 0),
    gasReserve: Number(lo?.DCL_GAS_RESERVE_NEAR ?? 0.05), storageDeposit: Number(lo?.DCL_STORAGE_DEPOSIT_NEAR ?? 0.5),
    storageRegistered: st.limit?.dclStorageRegistered === true, nativeBalanceOf: host().getWalletNativeBalanceForToken
  }, null);
}

export function getLimitPickerCatalog(side) {
  const st = host().getState();
  const lo = host().getLimitOrders();
  const chain = st.limit.chain || 'near';
  const list = getLimitTokenListForChain(chain);
  return limitCall('selectLimitPickerTokens', {
    side,
    chain,
    list,
    limitState: st.limit,
    counterTokens: lo && chain === 'near' ? lo.getNearLimitCounterTokens(st.limit.sellContract) : [],
    isEvmNativeSentinel: (addr) => Boolean(lo && lo.isEvmNativeSentinel(addr))
  }, list);
}

export function resolveLimitSelectedTokens() {
  const st = host().getState();
  const lo = host().getLimitOrders();
  const chain = st.limit.chain || 'near';
  const list = getLimitTokenListForChain(chain);
  if (list.length === 0) return { sellToken: null, buyToken: null };
  const resolved = limitCall('resolveLimitDefaultPair', {
    chain,
    list,
    limitState: st.limit,
    counterTokens: lo && chain === 'near' ? lo.getNearLimitCounterTokens(st.limit.sellContract) : [],
    wrappedNative: (lo && lo.COW_CHAINS && lo.COW_CHAINS[chain] && lo.COW_CHAINS[chain].wrappedNative) || '',
    solNativeMint: lo ? lo.SOL_NATIVE_MINT : '',
    isEvmNativeSentinel: (addr) => Boolean(lo && lo.isEvmNativeSentinel(addr))
  }, null);
  // 缺桥不做默认币对推断：宁可空态也不猜币对。
  if (!resolved) return { sellToken: null, buyToken: null };
  if (resolved.sellToken) st.limit.sellContract = resolved.sellToken.contractAddress;
  if (resolved.buyToken) st.limit.buyContract = resolved.buyToken.contractAddress;
  return resolved;
}

// 关闭限价面板（切回市价）时清空草稿：State + DOM 双清（AGENTS §4），只保留币对偏好。
export function clearLimitDraft() {
  const st = host().getState();
  host().resetFormFields(['limit-amount-in', 'limit-target-rate'], st.limit,
    limitCall('buildLimitDraftClearPatch', undefined, { amountIn: '', targetRate: '', snappedPoint: null, errorMsg: '' }));
}

export function setSwapPanelMode(mode) {
  const st = host().getState();
  const next = mode === 'limit' ? 'limit' : 'market';
  const leavingLimit = st.swap.panelMode === 'limit' && next !== 'limit';
  st.swap.panelMode = next;
  [['swap-market-panel', next !== 'market'], ['swap-limit-panel', next !== 'limit']].forEach(([id, hidden]) => host().$(id)?.classList.toggle('hidden', hidden));
  [['swap-mode-market-btn', next === 'market'], ['swap-mode-limit-btn', next === 'limit']].forEach(([id, active]) => host().$(id)?.classList.toggle('active', active));
  if (next === 'limit') {
    peer('renderLimitOrderView')?.();
    peer('refreshLimitMarketContextAsync')?.()?.catch?.(() => {});
    peer('refreshLimitOrdersAsync')?.(false)?.catch?.(() => {});
  } else {
    if (leavingLimit) clearLimitDraft();
    host().renderSwapView();
  }
}

export function setLimitChain(chainKey) {
  const st = host().getState();
  st.limit.chain = String(chainKey || 'near').toLowerCase();
  host().resetFormFields(['limit-amount-in', 'limit-target-rate'], st.limit,
    limitCall('buildLimitChainResetPatch', undefined, { sellContract: '', buyContract: '', amountIn: '', targetRate: '' }));
  peer('renderLimitOrderView')?.();
  peer('refreshLimitMarketContextAsync')?.()?.catch?.(() => {});
  peer('refreshLimitOrdersAsync')?.(false)?.catch?.(() => {});
}

export function getLimitFrameworkBridge() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const w = typeof window !== 'undefined' ? window : null;
  return (w && w.NearCAFramework) || (g && g.NearCAFramework) || null;
}

export function resolveLimitPriceOrientation(sellToken, buyToken) {
  const st = host().getState();
  const args = {
    sellSymbol: sellToken && sellToken.symbol,
    buySymbol: buyToken && buyToken.symbol,
    priceInverted: st.limit.priceInverted,
    isStablecoin: host().isStablecoinSymbol
  };
  const fw = getLimitFrameworkBridge();
  if (fw && typeof fw.resolveLimitPriceOrientation === 'function') return fw.resolveLimitPriceOrientation(args);
  const fn = limitUiFn('resolveLimitPriceOrientation');
  if (fn) return fn(args);
  return { inverted: false, baseSymbol: sellToken?.symbol || '--', quoteSymbol: buyToken?.symbol || '--' };
}

export function toLimitDisplayPrice(canonicalRateOutPerIn, inverted) {
  const fw = getLimitFrameworkBridge();
  if (fw && typeof fw.toLimitDisplayPrice === 'function') return fw.toLimitDisplayPrice(canonicalRateOutPerIn, inverted);
  const fn = limitUiFn('toLimitDisplayPrice');
  return fn ? fn(canonicalRateOutPerIn, inverted) : '';
}

export function toggleLimitPriceOrientation() {
  const st = host().getState();
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
  // 委托价的显示方向由 Preact（LimitOrderFormPanel）按视图模型重写 value，旧层不再直写输入框。
  st.limit.priceInverted = !inverted;
  peer('renderLimitOrderView')?.();
}

export function handleLimitInput() {
  const st = host().getState();
  st.limit.amountIn = (host().$('limit-amount-in')?.value || '').trim();
  st.limit.errorMsg = '';
  renderLimitOrderCalculations();
}

export function handleLimitRateInput() {
  const st = host().getState();
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
  // 反向显示时输入的是买单价，Domain 负责换成 canonical 汇率（非法/非正 → 空）。
  st.limit.targetRate = limitCall('normalizeLimitTargetRateInput', { raw: (host().$('limit-target-rate')?.value || '').trim(), inverted }, '');
  st.limit.snappedPoint = null;
  st.limit.errorMsg = '';
  renderLimitOrderCalculations();
}

export function setLimitMaxAmount() {
  const st = host().getState();
  const wallet = st.getActiveWallet();
  const { sellToken } = resolveLimitSelectedTokens();
  if (!wallet || !sellToken) return;
  const lo = host().getLimitOrders();
  const out = limitCall('resolveLimitMaxAmountText', {
    chain: st.limit.chain, sellContract: sellToken.contractAddress, sellBalance: getLimitTokenBalance(wallet, sellToken) || 0,
    solNativeMint: lo?.SOL_NATIVE_MINT, solGasReserve: lo?.SOL_LIMIT_GAS_RESERVE, decimals: sellToken.decimals || 6,
    rawUnits: host().getWalletTokenRawBaseUnits(wallet, st.limit.chain, sellToken.contractAddress), formatMax: host().formatMaxDecimalString
  }, { text: '0' });
  st.limit.amountIn = out.text;
  st.limit.errorMsg = '';
  renderLimitOrderCalculations();
}

export function flipLimitTokens() {
  const st = host().getState();
  const lo = host().getLimitOrders();
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  if (!sellToken || !buyToken) return;
  const flip = limitCall('canFlipLimitTokens', {
    chain: st.limit.chain,
    buyContract: buyToken.contractAddress,
    isEvmNativeSentinel: (addr) => Boolean(lo && lo.isEvmNativeSentinel(addr))
  }, { allowed: true });
  if (!flip.allowed) { host().showToast(host().t('原生 Gas 币不可直接挂单卖出', 'Native gas coin cannot be sold directly')); return; }
  st.limit.sellContract = buyToken.contractAddress;
  st.limit.buyContract = sellToken.contractAddress;
  host().resetFormFields(['limit-amount-in', 'limit-target-rate'], st.limit,
    limitCall('buildLimitFlipPatch', undefined, { amountIn: '', targetRate: '' }));
  st.limit.liveMarketRate = st.limit.liveMarketRate && st.limit.liveMarketRate > 0 ? (1 / st.limit.liveMarketRate) : null;
  peer('renderLimitOrderView')?.();
  peer('refreshLimitMarketContextAsync')?.()?.catch?.(() => {});
}

export function applyLimitRateOffset(pct) {
  const st = host().getState();
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
  const plan = limitCall('planLimitRateOffset', {
    baseRate: st.limit.liveMarketRate || st.limit.targetRate,
    inverted,
    pct,
    tick: st.limit.chain === 'near' ? limitTickContext(sellToken, buyToken) : null
  }, null);
  if (!plan) {
    host().showToast(host().t('暂无实时参考价', 'Live reference price unavailable'));
    return;
  }
  st.limit.snappedPoint = plan.point;
  st.limit.targetRate = plan.targetRate;
  if (host().$('limit-target-rate')) host().$('limit-target-rate').value = toLimitDisplayPrice(plan.rate, inverted);
  renderLimitOrderCalculations();
}

export function applyLimitRateOffsetByIndex(idx) {
  const mag = limitCall('limitRateOffsetMagnitude', idx, [0, 0.02, 0.05, 0.10][Number(idx)] ?? 0);
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
  return applyLimitRateOffset(inverted && mag > 0 ? -mag : mag);
}

// NEAR DCL 点价上下文：池子 id 解析一次，point↔rate 两个换算端口一起交给 Domain。
export function limitTickContext(sellToken, buyToken) {
  const lo = host().getLimitOrders();
  if (!lo || !sellToken || !buyToken) return null;
  return limitCall('buildLimitTick', {
    sellToken,
    buyToken,
    poolInfo: host().getState().limit.poolInfo,
    resolvePoolId: (sell, buy) => lo.resolveNearLimitPoolId(sell, buy),
    ports: {
      pointToPrice: (args) => lo.dclPointToPrice(args),
      priceToPoint: (args) => lo.priceToDclPoint(args)
    }
  }, null);
}

export function stepLimitDclPoint(dir) {
  const st = host().getState();
  const lo = host().getLimitOrders();
  if (!lo || st.limit.chain !== 'near') return;
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  const tick = limitTickContext(sellToken, buyToken);
  if (!tick) return;
  const { inverted } = resolveLimitPriceOrientation(sellToken, buyToken);
  // 几何（tokenX / pointDelta）+ 卖出币侧判定 + 步进都在 Domain，旧层只注入合约地址归一。
  const plan = limitCall('planLimitTickStepFromState', {
    direction: dir,
    inverted,
    sellToken,
    tick,
    poolInfo: st.limit.poolInfo,
    point: st.limit.snappedPoint,
    targetRate: st.limit.targetRate,
    liveMarketRate: st.limit.liveMarketRate,
    normalizeContract: (addr) => lo.normalizeNearContract(addr)
  }, null);
  if (!plan) return;
  st.limit.snappedPoint = plan.point;
  st.limit.targetRate = plan.targetRate;
  renderLimitOrderCalculations();
}

export function toggleLimitSplitTicks(checked) {
  host().getState().limit.splitTwoTicks = Boolean(checked);
  renderLimitOrderCalculations();
}

export function setLimitExpiryDays(days) {
  const st = host().getState();
  st.limit.expiryDays = limitCall('normalizeLimitExpiryDays', days, Number(days) || 7);
  // 有效期胶囊的 active 态由 Preact（LimitOrderFormPanel）按视图模型渲染。
  renderLimitOrderCalculations();
}

export function setLimitOrdersTab(tab) {
  const st = host().getState();
  st.limit.ordersTab = tab === 'history' ? 'history' : 'active';
  peer('renderLimitOrdersList')?.();
}

// 限价单 Domain 端口的公共底座：把链适配器的方法批量绑成端口。
// `bind` 只在适配器真的提供该函数时才产出端口（缺失保持 null），Domain 侧的缺端口判断仍然有效。
export function limitBindPorts(target, pairs) {
  return Object.fromEntries((pairs || []).map(([port, method]) => [
    port,
    target && typeof target[method] === 'function' ? (...args) => target[method](...args) : null
  ]));
}

export function limitChainPorts(chain) {
  const h = host();
  const lo = h.getLimitOrders();
  const contracts = h.getContracts();
  const ownerOf = (w) => (w ? ((contracts && contracts.resolveWalletEvmSender && contracts.resolveWalletEvmSender(w)) || w.mpcEvmAddress || w.evmAddress) : null);
  return {
    ...limitBindPorts(lo, h.adapterPortPairs),
    ...limitBindPorts(contracts, h.contractPortPairs),
    supportsEvm: Boolean(lo && lo.isEvmChainLimitSupported(chain)),
    ensureEthers: () => h.ensureEthersLoaded(),
    tokenBalance: (w, token) => getLimitTokenBalance(w, token),
    tokenPrice: (token) => limitTokenPrice(token),
    evmConfig: lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null,
    isEvmNativeSentinel: (addr) => Boolean(lo && lo.isEvmNativeSentinel(addr)),
    solNativeMint: lo ? lo.SOL_NATIVE_MINT : '',
    limits: limitOrderLimits(lo),
    resolveEvmOwner: ownerOf,
    evmOwner: ownerOf
  };
}

// 链级参数（押金 / Gas 预留 / Solana 最低额）的缺省值只有 Domain 一份。
export function limitOrderLimits(lo) {
  return limitCall('resolveLimitOrderLimits', lo, {});
}

// 下单按钮读面：取数与文案都在 Domain（submit-view.mjs + panel-model.mjs），旧层只做语言选择。
export function evaluateLimitOrderState() {
  const st = host().getState();
  const chain = st.limit.chain || 'near';
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  const view = limitCall('buildLimitSubmitState', {
    chain,
    limitState: st.limit,
    wallet: st.getActiveWallet(),
    sellToken,
    buyToken,
    ports: limitChainPorts(chain)
  }, null);
  if (!view || !view.text) return { disabled: true, action: 'submit', text: host().t('当前链不支持限价单', 'Unsupported chain'), error: '' };
  return { disabled: Boolean(view.disabled), action: view.action, text: limitText(view.text), error: '' };
}

export function buildLimitFormViewModel() {
  const h = host();
  const st = h.getState();
  const lo = h.getLimitOrders();
  const chain = st.limit.chain || 'near';
  const { sellToken, buyToken } = resolveLimitSelectedTokens();
  const { inverted, baseSymbol, quoteSymbol } = resolveLimitPriceOrientation(sellToken, buyToken);
  const view = limitCall('buildLimitFormPanel', {
    ...st.limit,
    chain,
    lang: st.lang,
    limitState: st.limit,
    wallet: st.getActiveWallet(),
    sellToken,
    buyToken,
    inverted,
    baseSymbol,
    quoteSymbol,
    tick: chain === 'near' ? limitTickContext(sellToken, buyToken) : null,
    evmConfig: lo && lo.COW_CHAINS ? lo.COW_CHAINS[chain] : null,
    ports: { ...limitChainPorts(chain), t: h.t, formatBal: h.formatBal, formatTokenPrice: h.formatTokenPrice, formatUsd: h.formatUsd, unitPriceOf: h.getTokenUnitPrice, solMinUsd: lo ? lo.SOL_LIMIT_MIN_USD : 5 }
  }, null);
  if (!view) return {};
  // 首个预览档位回写 State：后续刷新沿用链上对齐后的 point（缺失才写，不覆盖用户手动步进）。
  if ((st.limit.snappedPoint === null || st.limit.snappedPoint === undefined) && view.snappedPoint !== null && view.snappedPoint !== undefined) {
    st.limit.snappedPoint = view.snappedPoint;
  }
  return view.form;
}

/** 挂单列表 + 表单读面的视图模型（DOM 落笔由旧分片薄桥推给 Preact，模块不摸框架）。 */
export function buildLimitPanelProps(formVm = null) {
  const h = host();
  const st = h.getState();
  if (!h.getLimitOrders() || !h.getContracts()) return null;
  const chain = st.limit.chain || 'near';
  return limitCall('buildLimitOrdersPanelProps', {
    chain,
    lang: st.lang,
    limitState: st.limit,
    tokenList: getLimitTokenListForChain(chain),
    form: formVm || buildLimitFormViewModel(),
    ports: { ...limitChainPorts(chain), formatBal: h.formatBal }
  }, null);
}

export function renderLimitOrderCalculations() {
  const push = typeof host().pushPanel === 'function' ? host().pushPanel : null;
  if (push) push(buildLimitFormViewModel());
}

export const LIMIT_ORDERS_CORE_API = {
  bindLimitOrdersCoreHost,
  limitCall,
  limitText,
  limitExpiry,
  limitExactBuyRaw,
  limitSymbolPrice,
  limitTokenIcon,
  limitTokenPrice,
  getLimitTokenListForChain,
  getLimitTokenBalance,
  getLimitPickerCatalog,
  resolveLimitSelectedTokens,
  clearLimitDraft,
  setSwapPanelMode,
  setLimitChain,
  getLimitFrameworkBridge,
  resolveLimitPriceOrientation,
  toLimitDisplayPrice,
  toggleLimitPriceOrientation,
  handleLimitInput,
  handleLimitRateInput,
  setLimitMaxAmount,
  flipLimitTokens,
  applyLimitRateOffset,
  applyLimitRateOffsetByIndex,
  limitTickContext,
  stepLimitDclPoint,
  toggleLimitSplitTicks,
  setLimitExpiryDays,
  setLimitOrdersTab,
  limitBindPorts,
  limitChainPorts,
  limitOrderLimits,
  evaluateLimitOrderState,
  buildLimitFormViewModel,
  buildLimitPanelProps,
  renderLimitOrderCalculations
};

const BRIDGE_KEY = 'Near' + 'CALimitOrders' + 'Core';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = LIMIT_ORDERS_CORE_API;
}
