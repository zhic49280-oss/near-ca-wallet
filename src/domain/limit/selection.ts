// Domain 层 · 限价单币种目录 / 选择器过滤 / 默认币对 / 可卖余额 / Max 计划（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；实时价、图标、链能力（Solana 可卖 / EVM 原生哨兵）
// 全部由调用方注入，缺失时返回空值或 null（绝不猜一个价格/币对出来）。
// 红线（AGENTS §1）：价格缺失就是 null，界面显示 `--`，禁止回填默认价。

/** 限价单币种目录条目（只声明读取面，其余字段原样透传）。 */
export interface LimitTokenLike {
  symbol?: string;
  name?: unknown;
  blockchain?: unknown;
  assetId?: unknown;
  contractAddress?: string | null;
  decimals?: unknown;
  networkName?: string;
  logoURI?: unknown;
  price?: unknown;
  [field: string]: unknown;
}

/** 代币元数据（NEAR 白名单 metaMap 的值）。 */
export interface LimitTokenMeta {
  symbol?: string;
  name?: string;
  decimals?: number;
  assetId?: string;
  [field: string]: unknown;
}

/** 价格查询端口（缺价返回 null，不补 0）。 */
export type LimitPriceLookup = (symbol: string) => unknown;
/** 图标查询端口（缺失返回空串）。 */
export type LimitIconLookup = (symbol: string) => string;
/** EVM 原生 Gas 币哨兵判定（占位地址不可直接卖出）。 */
export type EvmNativeSentinelCheck = (address: unknown) => unknown;

function lower(value: unknown): string {
  return String(value === null || value === undefined ? '' : value).toLowerCase();
}

const DEFAULT_BALANCE_LIMITS = Object.freeze({
  gasReserve: 0.05,
  storageDeposit: 0.5,
  solGasReserve: 0.005
});

/** buildNearLimitTokenList 的入参。 */
export interface BuildNearLimitTokenListParams {
  allowed?: readonly unknown[] | null;
  metaMap?: Record<string, LimitTokenMeta> | null;
  catalog?: readonly LimitTokenLike[] | null;
  priceOf?: LimitPriceLookup;
  iconOf?: LimitIconLookup;
  defaultDecimals?: number;
  networkName?: string;
}

/**
 * NEAR DCL 卖出币目录：白名单 × 元数据 × 兑换目录（补齐图标/精度/实时价）。
 * - 精度只用元数据或目录里的真实值，两者都没有时回落到调用方给定默认值（结构字段，不是行情）；
 * - 价格只来自目录命中值或注入的 `priceOf`，取不到保留注入结果本身（UI 显示 `--`）。
 */
export function buildNearLimitTokenList({
  allowed = [],
  metaMap = null,
  catalog = [],
  priceOf = () => null,
  iconOf = () => '',
  defaultDecimals = 18,
  networkName = 'NEAR DCL'
}: BuildNearLimitTokenListParams = {}): LimitTokenLike[] {
  const metas: Record<string, LimitTokenMeta> = metaMap && typeof metaMap === 'object' ? metaMap : {};
  const cats = Array.isArray(catalog) ? catalog : [];
  return (Array.isArray(allowed) ? allowed : []).map((rawId) => {
    const cid = String(rawId === null || rawId === undefined ? '' : rawId);
    const meta = metas[cid] || null;
    const hit = cats.find((item) => item && lower(item.blockchain) === 'near' && lower(item.contractAddress) === lower(cid)) || null;
    const symbol = (meta && meta.symbol) || (hit && hit.symbol) || cid.split('.')[0].toUpperCase();
    const decimals = meta && typeof meta.decimals === 'number'
      ? meta.decimals
      : (hit && typeof hit.decimals === 'number' ? hit.decimals : defaultDecimals);
    const price = hit && typeof hit.price === 'number' ? hit.price : priceOf(symbol);
    return {
      symbol,
      name: (meta && meta.name) || (hit && hit.name) || symbol,
      blockchain: 'near',
      assetId: (meta && meta.assetId) || (hit && hit.assetId) || `nep141:${cid}`,
      contractAddress: cid,
      decimals,
      networkName,
      logoURI: (hit && hit.logoURI) || iconOf(symbol) || '',
      price
    };
  });
}

/** buildEvmLimitTokenList 的入参。 */
export interface BuildEvmLimitTokenListParams {
  chain?: string;
  catalog?: readonly LimitTokenLike[] | null;
  fallbacks?: readonly LimitTokenLike[] | null;
  priceOf?: LimitPriceLookup;
}

/**
 * EVM 目录：先按合约地址小写去重（保留兑换目录顺序），再追加链级兜底币（附实时价）。
 * 兜底币的价格只来自注入的 `priceOf`，取不到就透传其返回值。
 */
export function buildEvmLimitTokenList({
  chain = 'eth',
  catalog = [],
  fallbacks = [],
  priceOf = () => null
}: BuildEvmLimitTokenListParams = {}): LimitTokenLike[] {
  const chainKey = lower(chain);
  const byAddr = new Map<string, LimitTokenLike>();
  for (const item of Array.isArray(catalog) ? catalog : []) {
    if (item && lower(item.blockchain) === chainKey && item.contractAddress) {
      byAddr.set(lower(item.contractAddress), item);
    }
  }
  for (const fb of Array.isArray(fallbacks) ? fallbacks : []) {
    const key = lower(fb && fb.contractAddress);
    if (key && !byAddr.has(key)) byAddr.set(key, { ...fb, price: priceOf(fb.symbol as string) });
  }
  return Array.from(byAddr.values());
}

/** buildLimitTokenListForChain 的入参。 */
export interface BuildLimitTokenListForChainParams extends BuildNearLimitTokenListParams {
  chain?: string;
  nearAllowed?: readonly unknown[] | null;
  nearMeta?: Record<string, LimitTokenMeta> | null;
  evmFallbacks?: readonly LimitTokenLike[] | null;
  isSolanaEligible?: (token: LimitTokenLike) => unknown;
}

/** 三条链路径（near / sol / evm*）的挂单币目录分发；Solana 可卖资格由调用方注入判定。 */
export function buildLimitTokenListForChain({
  chain = 'near',
  catalog = [],
  nearAllowed = [],
  nearMeta = null,
  evmFallbacks = [],
  priceOf = () => null,
  iconOf = () => '',
  isSolanaEligible = () => false
}: BuildLimitTokenListForChainParams = {}): LimitTokenLike[] {
  const chainKey = lower(chain) || 'near';
  const cats = Array.isArray(catalog) ? catalog : [];
  if (chainKey === 'near') {
    return buildNearLimitTokenList({ allowed: nearAllowed, metaMap: nearMeta, catalog: cats, priceOf, iconOf });
  }
  if (chainKey === 'sol') {
    return cats.filter((item) => Boolean(item) && Boolean(isSolanaEligible(item)));
  }
  return buildEvmLimitTokenList({ chain: chainKey, catalog: cats, fallbacks: evmFallbacks, priceOf });
}

/** 限价表单状态里选择器需要读取的两个合约字段。 */
export interface LimitPickerLimitState {
  sellContract?: string | null;
  buyContract?: string | null;
  [field: string]: unknown;
}

/** selectLimitPickerTokens 的入参。 */
export interface SelectLimitPickerTokensParams<T extends LimitTokenLike> {
  side?: string;
  chain?: string;
  list?: readonly T[] | null;
  limitState?: LimitPickerLimitState | null;
  counterTokens?: readonly unknown[] | null;
  isEvmNativeSentinel?: EvmNativeSentinelCheck;
}

/**
 * 选择器可选币种：两端互斥，禁止把同一个币选成卖出与买入。
 * - NEAR：买入侧只允许该卖出币的对应币（counter tokens）；
 * - Solana / EVM：排除对面已选合约；EVM 卖出侧再排除原生 Gas 哨兵（原生币不可直接挂单卖出）。
 */
export function selectLimitPickerTokens<T extends LimitTokenLike = LimitTokenLike>({
  side = 'from',
  chain = 'near',
  list = [],
  limitState = null,
  counterTokens = [],
  isEvmNativeSentinel = () => false
}: SelectLimitPickerTokensParams<T> = {}): T[] {
  const tokens = Array.isArray(list) ? list : [];
  const st = limitState || {};
  const chainKey = lower(chain) || 'near';
  if (chainKey === 'near') {
    if (side !== 'to') return tokens as T[];
    const allowed = new Set((Array.isArray(counterTokens) ? counterTokens : []).map(lower));
    return (tokens as T[]).filter((tok) => allowed.has(lower(tok && tok.contractAddress)));
  }
  if (chainKey === 'sol') {
    const exclude = side === 'from' ? st.buyContract : st.sellContract;
    return (tokens as T[]).filter((tok) => lower(tok && tok.contractAddress) !== lower(exclude));
  }
  if (side === 'from') {
    return (tokens as T[]).filter((tok) => !isEvmNativeSentinel(tok && tok.contractAddress)
      && lower(tok && tok.contractAddress) !== lower(st.buyContract));
  }
  return (tokens as T[]).filter((tok) => lower(tok && tok.contractAddress) !== lower(st.sellContract));
}

/** resolveLimitDefaultPair 的入参。 */
export interface ResolveLimitDefaultPairParams<T extends LimitTokenLike> {
  chain?: string;
  list?: readonly T[] | null;
  limitState?: LimitPickerLimitState | null;
  counterTokens?: readonly unknown[] | null;
  wrappedNative?: string;
  solNativeMint?: string;
  isEvmNativeSentinel?: EvmNativeSentinelCheck;
  nearPreferredSell?: string;
  nearPreferredCounter?: string;
  solPreferredSell?: string;
}

/** 当前选择的卖出/买入币（缺失为 null，不伪造默认条目）。 */
export interface LimitDefaultPair<T extends LimitTokenLike> {
  sellToken: T | null;
  buyToken: T | null;
}

/**
 * 解析当前选择的卖出/买入币（含默认币对补位）。
 * 不做任何网络请求：counter tokens、包装币地址、原生哨兵判定全部注入。
 */
export function resolveLimitDefaultPair<T extends LimitTokenLike = LimitTokenLike>({
  chain = 'near',
  list = [],
  limitState = null,
  counterTokens = [],
  wrappedNative = '',
  solNativeMint = '',
  isEvmNativeSentinel = () => false,
  nearPreferredSell = 'token.rhealab.near',
  nearPreferredCounter = 'otoken.rhealab.near',
  solPreferredSell = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
}: ResolveLimitDefaultPairParams<T> = {}): LimitDefaultPair<T> {
  const tokens = Array.isArray(list) ? (list as T[]) : [];
  const st = limitState || {};
  if (tokens.length === 0) return { sellToken: null, buyToken: null };
  const byAddr = (addr: unknown): T | null => tokens.find((item) => lower(item && item.contractAddress) === lower(addr)) || null;
  const chainKey = lower(chain) || 'near';
  const isNative = (token: T | null): boolean => Boolean(token) && Boolean(isEvmNativeSentinel(token && token.contractAddress));

  let sellToken = byAddr(st.sellContract);
  let buyToken = byAddr(st.buyContract);

  if (chainKey !== 'near' && chainKey !== 'sol' && isNative(sellToken)) sellToken = null;
  if (!sellToken) {
    if (chainKey === 'near') sellToken = byAddr(nearPreferredSell) || tokens[0];
    else if (chainKey === 'sol') sellToken = byAddr(solPreferredSell) || tokens[0];
    else {
      sellToken = tokens.find((x) => !isNative(x) && x.symbol === 'USDC')
        || tokens.find((x) => !isNative(x))
        || tokens[0];
    }
  }
  if (!sellToken) return { sellToken: null, buyToken: null };

  if (chainKey === 'near') {
    const counters = Array.isArray(counterTokens) ? counterTokens : [];
    const validCounters = new Set(counters.map(lower));
    if (!buyToken || !validCounters.has(lower(buyToken.contractAddress))) {
      const preferred = sellToken.contractAddress === nearPreferredSell ? nearPreferredCounter : counters[0];
      buyToken = byAddr(preferred)
        || tokens.find((x) => validCounters.has(lower(x.contractAddress)))
        || null;
    }
  } else if (!buyToken || lower(buyToken.contractAddress) === lower(sellToken.contractAddress)) {
    if (chainKey === 'sol') {
      buyToken = byAddr(solNativeMint) || tokens.find((x) => x.contractAddress !== sellToken.contractAddress) || null;
    } else {
      buyToken = (wrappedNative && byAddr(wrappedNative))
        || tokens.find((x) => x.contractAddress !== sellToken.contractAddress)
        || null;
    }
  }
  return { sellToken, buyToken };
}

/** computeLimitNearTokenBalance 的入参。 */
export interface ComputeLimitNearTokenBalanceParams {
  wrappedFormatted?: unknown;
  nativeNear?: unknown;
  gasReserve?: unknown;
  storageDeposit?: unknown;
  storageRegistered?: boolean;
}

/**
 * NEAR wrap.near 的可卖余额 = wNEAR 余额 + (原生 NEAR − Gas 预留 − 未注册时的存储押金)。
 * 押金只在确认未注册时扣（`storageRegistered === true` 才免除），未知状态按未注册处理（保守）。
 */
export function computeLimitNearTokenBalance({
  wrappedFormatted = 0,
  nativeNear = 0,
  gasReserve = DEFAULT_BALANCE_LIMITS.gasReserve,
  storageDeposit = DEFAULT_BALANCE_LIMITS.storageDeposit,
  storageRegistered = false
}: ComputeLimitNearTokenBalanceParams = {}): number {
  const ft = Number(wrappedFormatted);
  const native = Number(nativeNear);
  const gas = Number(gasReserve);
  const deposit = storageRegistered === true ? 0 : Number(storageDeposit);
  const usableNative = Number.isFinite(native)
    ? Math.max(0, native - (Number.isFinite(gas) ? gas : 0) - (Number.isFinite(deposit) ? deposit : 0))
    : 0;
  return (Number.isFinite(ft) ? ft : 0) + usableNative;
}

/** 封装按钮所需的 EVM 配置（只读取包装币地址与 Gas 预留）。 */
export interface LimitWrapEvmConfig {
  wrappedNative?: string;
  gasReserve?: unknown;
  [field: string]: unknown;
}

/** shouldShowLimitWrapButton 的入参。 */
export interface ShouldShowLimitWrapButtonParams {
  chain?: string;
  sellContract?: unknown;
  nativeBalance?: unknown;
  evmConfig?: LimitWrapEvmConfig | null;
  nearWrapContract?: string;
  nearWrapMinNative?: number;
}

/** 封装按钮可见性：只有「卖出侧就是包装币且原生余额足够封装」时才出现。 */
export function shouldShowLimitWrapButton({
  chain = 'near',
  sellContract = '',
  nativeBalance = 0,
  evmConfig = null,
  nearWrapContract = 'wrap.near',
  nearWrapMinNative = 0.1
}: ShouldShowLimitWrapButtonParams = {}): boolean {
  const native = Number(nativeBalance);
  if (!Number.isFinite(native)) return false;
  const chainKey = lower(chain) || 'near';
  if (chainKey === 'near') {
    return String(sellContract || '') === nearWrapContract && native > nearWrapMinNative;
  }
  if (!evmConfig || !evmConfig.wrappedNative) return false;
  return lower(sellContract) === lower(evmConfig.wrappedNative) && native > Number(evmConfig.gasReserve || 0);
}

/** 代币美元单价：优先代币自带的实时价，否则用注入的行情回退（缺失返回 null，不补 0）。 */
export function resolveLimitTokenPrice({
  token = null,
  fallbackOf = null
}: { token?: LimitTokenLike | null; fallbackOf?: ((symbol: string) => unknown) | null } = {}): number | null {
  if (token && typeof token.price === 'number' && Number.isFinite(token.price) && token.price > 0) return token.price;
  const symbol = token && token.symbol ? String(token.symbol) : '';
  if (!symbol || typeof fallbackOf !== 'function') return null;
  const parsed = Number(fallbackOf(symbol === 'wNEAR' ? 'NEAR' : symbol));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Max 金额计划：金额（人类可读）+ 是否优先用 raw 基础单位 + 是否 Solana 原生币。 */
export interface LimitMaxAmountPlan {
  amount: number;
  preferRawUnits: boolean;
  isSolNative: boolean;
}

/** planLimitMaxAmount 的入参。 */
export interface PlanLimitMaxAmountParams {
  chain?: string;
  sellContract?: unknown;
  sellBalance?: unknown;
  solNativeMint?: string;
  solGasReserve?: unknown;
  nearWrapContract?: string;
}

/**
 * Max 金额计划：Solana 原生 SOL 卖出要扣 Gas 预留；原生/包装币走字符串格式化（无 raw 单位），
 * 其余代币优先用钱包缓存的 raw 基础单位（避免浮点截断）。金额与是否用 raw 全部由本函数给出。
 */
export function planLimitMaxAmount({
  chain = 'near',
  sellContract = '',
  sellBalance = 0,
  solNativeMint = '',
  solGasReserve = DEFAULT_BALANCE_LIMITS.solGasReserve,
  nearWrapContract = 'wrap.near'
}: PlanLimitMaxAmountParams = {}): LimitMaxAmountPlan {
  const chainKey = lower(chain) || 'near';
  const balance = Number(sellBalance);
  const safeBalance = Number.isFinite(balance) ? balance : 0;
  const isSolNative = chainKey === 'sol' && String(sellContract || '') === String(solNativeMint || '');
  const gasReserve = Number(solGasReserve);
  const amount = isSolNative
    ? Math.max(0, safeBalance - (Number.isFinite(gasReserve) ? gasReserve : 0))
    : safeBalance;
  const preferRawUnits = !(isSolNative || (chainKey === 'near' && String(sellContract || '') === nearWrapContract));
  return { amount, preferRawUnits, isSolNative };
}

/** Max 文本格式化端口（Domain 不引入 UI 格式化）。 */
export type LimitMaxFormatter = (amount: number, decimals: number, rawUnits: unknown) => string;

/** resolveLimitMaxAmountText 的入参。 */
export interface ResolveLimitMaxAmountTextParams extends PlanLimitMaxAmountParams {
  decimals?: unknown;
  rawUnits?: unknown;
  formatMax?: LimitMaxFormatter | null;
}

/**
 * Max 按钮的最终文案：计划金额 → 十进制截断串（优先用钱包缓存的 raw 基础单位）。
 * 金额为 0 / 非法时不返回空串而是 '0'（输入框需要可编辑的确定值，界面不会把它当余额展示）。
 * `rawUnits` 只在 `plan.preferRawUnits` 时参与换算；`formatMax` 由调用方注入（Domain 不引 UI 格式化）。
 */
export function resolveLimitMaxAmountText({
  chain = 'near',
  sellContract = '',
  sellBalance = 0,
  solNativeMint = '',
  solGasReserve = undefined,
  decimals = 6,
  rawUnits = null,
  formatMax = null
}: ResolveLimitMaxAmountTextParams = {}): { text: string; plan: LimitMaxAmountPlan } {
  const plan = planLimitMaxAmount({ chain, sellContract, sellBalance, solNativeMint, solGasReserve });
  const fmt: LimitMaxFormatter = typeof formatMax === 'function' ? formatMax : (value) => String(value);
  const dec = Number.isFinite(Number(decimals)) && Number(decimals) >= 0 ? Number(decimals) : 6;
  if (!(plan.amount > 0)) return { text: '0', plan };
  return { text: fmt(plan.amount, dec, plan.preferRawUnits ? rawUnits : null), plan };
}
