import { PRL_NEAR_ASSET_ID } from '../../shared/assets.ts';
// Domain 层 · Swap 币种目录与链兼容判定（纯函数）+ 目录/按钮态用例装配（端口注入）。
// 依赖规则：不得依赖 UI / Chains / Infra；EVM 链清单由参数注入（默认取执行层同一份常量，禁止第二份清单）。
// 目录只做去重与顺序保持，不伪造价格：price 缺失时原样保留 null，由 UI 显示 `--`。
// 文件末尾 createSwapCatalogFeature 是原 legacy/modules/swap-catalog.mjs 的最终落点：规则仍在
// ./catalog-controller.ts（经 swap-state 的控制器访问器注入），本文件只转发宿主端口与兄弟簇访问器；
// 零上层 import、零 DOM 直写（DOM 全部经注入的 $ 端口），缺失端口 fail-closed。
//
// 类型口径：TokenMeta / QuoteData / 钱包视图是外部注入边界的真实形状（运行期字段一个不多一个不少，
// 类型只做编译期收窄）；端口对象是「按名调用」的能力面，允许出现本层不消费的成员。

import { SWAP_EVM_CHAIN_KEYS, SOL_NATIVE_MINT } from './execution.ts';

const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ARC_NATIVE_USDC = '0x3600000000000000000000000000000000000000';

/** Swap 币种元数据（目录/报价/执行共用的最小形状；其余字段原样透传）。 */
export interface TokenMeta {
  assetId?: string;
  symbol?: string;
  name?: string;
  blockchain?: string;
  contractAddress?: string | null;
  decimals?: number;
  networkName?: string;
  price?: number | null;
  [field: string]: unknown;
}

/** NEAR NEP-141 余额条目（raw 是最小单位整数字符串）。 */
export interface Nep141BalanceEntry {
  raw?: string;
  formatted?: number | string | null;
  [field: string]: unknown;
}

/** 钱包只读视图（Domain 不持有私钥，只读展示/校验所需字段）。 */
export interface WalletView {
  id?: string;
  nearAddress?: string;
  nearNamedAccount?: string;
  nearPublicKey?: string;
  solAddress?: string;
  evmAddress?: string | null;
  nativeBalances?: Record<string, number | string | null> | null;
  nearNep141Balances?: Record<string, Nep141BalanceEntry> | null;
  [field: string]: unknown;
}

/** 复合路由阶段（stages 的最后一段决定是否需要自收款）。 */
export interface SwapQuoteStage {
  type?: string;
  [field: string]: unknown;
}

/** 报价对象（1Click / 同链 DEX / 复合路由共用；金额字段保持原形状）。 */
export interface SwapQuoteData {
  compositeType?: string;
  stages?: SwapQuoteStage[];
  amountInUsd?: number | string | null;
  amountOutUsd?: number | string | null;
  amountOut?: string;
  serviceFeeBps?: number | null;
  quotedAt?: number;
  [field: string]: unknown;
}

/** 实时 Gas 缓存条目（key/ts/data 三元组，键与时间戳决定是否复用）。 */
export interface SwapLiveGasCache {
  key?: string;
  ts: number;
  data?: unknown;
  [field: string]: unknown;
}

/** Gas 实时估值结果（liveBalanceBaseUnits 是最小单位字符串）。 */
export interface SwapLiveGasEstimate {
  liveBalanceBaseUnits?: string | null;
  exactFeeBaseUnits?: string | null;
  isLive?: boolean;
  gasReserve?: number;
  [field: string]: unknown;
}

/** 目标链 DEX Gas 实时估值。 */
export interface SwapDestDexGasEstimate {
  isLive?: boolean;
  chainKey?: string;
  gasReserve?: number;
  exactFeeBaseUnits?: string | null;
  [field: string]: unknown;
}

/** 生效 Gas 计划（gasBuffer 是人性化 number，exactFeeBaseUnits 是最小单位字符串）。 */
export interface SwapGasPlan {
  mode?: string;
  gasBuffer?: number;
  exactFeeBaseUnits?: string | null;
  liveGas?: SwapLiveGasEstimate | null;
  maxSpendable?: number;
  maxSpendableStr?: string;
  [field: string]: unknown;
}

/** 目标链 Gas 预留信息（showSelector=false 时其余字段缺省）。 */
export interface SwapGasReserveInfo {
  showSelector?: boolean;
  chainKey?: string;
  gasSymbol?: string;
  isNewSolAta?: boolean;
  currentGasBal?: number;
  recommendedReserve?: number;
  extraReserve?: number;
  selectedReserve?: number;
  [field: string]: unknown;
}

/** 原生 Gas 抵扣计划（与 domain/amounts/fee-plan 同名形状）。 */
export interface SwapNativeFeePlan {
  mode?: string;
  effectiveAmount?: number;
  totalInputAmount?: number;
  gasReserve?: number;
  maxSpendable?: number;
  maxSpendableStr?: string;
  avail?: number;
  [field: string]: unknown;
}

/** 最大可花费量（精确路径与浮点回退共用同一返回形状）。 */
export interface SwapMaxSpendableResult {
  maxAmountStr: string;
  maxAmountNum: number;
  gasReserve: number;
}

/** 报价后 Gas 预留净额更新。 */
export interface SwapGasReserveNetUpdate {
  amountOut: string;
  usdOutVal: number | null;
  usdOutText: string;
}

/** 最小单位换算端口（Chains shared contracts 的同名能力）。 */
export interface SwapContractsPort {
  fromBaseUnits?: (raw: string, decimals: number) => string;
  toBaseUnits?: (amountText: string, decimals: number) => string;
  estimateLiveNativeGasAsync?: (args: {
    wallet: WalletView;
    chain: string;
    kind: 'dex_swap' | 'transfer';
    fromToken: TokenMeta;
    toToken: TokenMeta | null;
    quoteData: SwapQuoteData | null;
  }) => Promise<SwapLiveGasEstimate | null>;
  estimateDestDexGasAsync?: (args: { chainKey: string; wallet: WalletView; isNewSolAta?: boolean }) => Promise<SwapDestDexGasEstimate | null>;
  getNativeGasReserve?: (chainKey: string) => number;
  DEFAULT_GAS_BUFFERS?: Record<string, number> | null;
  validateSufficientChainBalance?: (args: Record<string, unknown>) => void;
  [field: string]: unknown;
}

/** 框架端口（格式化/精确最大值/Gas 抵扣计划；缺失即返回零值，不伪造数据）。 */
export interface SwapFrameworkPort {
  floorToDecimals?: (val: unknown, decimals?: number) => number;
  formatMaxDecimalString?: (
    amountNum: unknown,
    decimals?: number,
    rawBaseUnits?: string | null,
    contracts?: SwapContractsPort | null
  ) => string;
  computeExactMaxSpendable?: (args: Record<string, unknown>) => SwapMaxSpendableResult;
  resolveNativeFeeDeductPlan?: (args: Record<string, unknown>) => SwapNativeFeePlan;
  [field: string]: unknown;
}

/** DOM 元素（输入框/按钮/提示条共用；classList 由真实元素提供）。 */
export interface SwapElementLike {
  value?: string;
  textContent?: string | null;
  disabled?: boolean;
  classList: {
    toggle: (cls: string, force?: boolean) => void;
    add: (cls: string) => void;
    remove: (cls: string) => void;
  };
  [field: string]: unknown;
}

/** document 只读视图（判断输入框是否聚焦）。 */
export interface SwapDocumentLike {
  activeElement?: unknown;
  [field: string]: unknown;
}

/** 按钮视图（主按钮文案/禁用/语义态）。 */
export interface SwapButtonView {
  text: string;
  disabled?: boolean;
  isError?: boolean;
  isWarning?: boolean;
  [field: string]: unknown;
}

/** 主按钮渲染计划（含 Gas 修复横幅文案）。 */
export interface SwapButtonRenderPlan {
  view: SwapButtonView;
  showFixBanner: boolean;
  fixText: string;
}

/** Max 一键修复计划。 */
export interface SwapMaxSpendableFixPlan {
  apply: boolean;
  amountIn?: string;
  patch?: Record<string, unknown>;
}

/** 汇率展示状态。 */
export interface SwapRateDisplayState {
  text: string;
  rateOutPerIn: number | null;
}

/** Gas 实时余额/手续费缩放结果（Arc 18→6 位）。 */
export interface SwapScaledGasUnits {
  balanceUnits?: string | null;
  feeUnits?: string | null;
  [field: string]: unknown;
}

/** 签名前 Gas 对账结果。 */
export interface SwapGasReconcileResult {
  ok: boolean;
  trimmed: boolean;
  amtStr?: string;
  amt?: number;
  gasPlan?: SwapGasPlan;
  effectiveAvail?: number;
  reason?: string;
  error?: string;
  toastMsg?: string;
}

/** swap state（本模块读写的字段；其余键原样保留）。 */
export interface SwapStateView {
  fromAssetId?: string;
  toAssetId?: string;
  amountIn?: string | number;
  amountOut?: string | number | null;
  gasReserveMode?: string;
  quoteData?: SwapQuoteData | null;
  quoteSource?: string;
  slippageBps?: number;
  rateInverted?: boolean;
  recipientAddress?: string;
  _quoteRateOutPerIn?: number | null;
  _usdInVal?: number | null;
  _usdOutVal?: number | null;
  _liveGas?: SwapLiveGasCache | null;
  _destDexLiveGas?: SwapLiveGasCache | null;
  _quoting?: boolean;
  _quotePending?: boolean;
  _executing?: boolean;
  _lastError?: string;
  _quoteAbortCtrl?: AbortController | null;
  _quoteReqSeq?: number;
  _recipientPairKey?: string;
  _isMaxSweep?: boolean;
  _maxSweepAssetId?: string;
  _maxSweepAmount?: string;
  orderRefreshing?: boolean;
  orderTxSubmitPending?: boolean;
  orderDismissHint?: string;
  activeOrder?: unknown;
  [field: string]: unknown;
}

/** 全局 state 视图（当前钱包 + swap 片）。 */
export interface SwapAppStateView {
  swap: SwapStateView;
  getActiveWallet: () => WalletView | null;
  [field: string]: unknown;
}

/** Swap 控制器簇（catalog-controller / quote-controller / order-controller 的导出面）。 */
export interface SwapControllersApi {
  getWalletTokenRawBaseUnits: (wallet: WalletView | null, chain: string | null | undefined, contractAddress: string | null | undefined) => string | null;
  prefetchSwapLiveGas: (args: Record<string, unknown>, deps: Record<string, unknown>) => Promise<unknown>;
  prefetchDestDexLiveGas: (args: Record<string, unknown>, deps: Record<string, unknown>) => Promise<unknown>;
  computeGasReserveNetUpdate: (args: Record<string, unknown>, deps: Record<string, unknown>) => SwapGasReserveNetUpdate | null;
  reconcileSwapLiveGasBeforeSign: (args: Record<string, unknown>, deps: Record<string, unknown>) => Promise<SwapGasReconcileResult>;
  resolveSwapLiveBalance: (args: Record<string, unknown>, deps: Record<string, unknown>) => unknown;
  buildSwapButtonRenderPlan: (args: Record<string, unknown>, deps: Record<string, unknown>) => SwapButtonRenderPlan;
  planSwapMaxSpendableFix: (args: Record<string, unknown>, deps: Record<string, unknown>) => SwapMaxSpendableFixPlan;
  isStablecoinSymbol: (sym: unknown) => boolean;
  buildSwapRateDisplayState: (args: Record<string, unknown>, deps: Record<string, unknown>) => SwapRateDisplayState;
  [field: string]: unknown;
}

/** Swap 纯函数域（execution / amounts / form-state / button-state 的同名能力）。 */
export interface SwapDomainApi {
  scaleLiveGasUnits: (token: TokenMeta | null, liveBalanceRaw?: string | null, feeRaw?: string | null) => SwapScaledGasUnits | null;
  resolveChainGasSymbol: (chain: unknown) => string;
  isSwapMaxSweepActive: (swapState: unknown, fromToken: TokenMeta | null, amtStr: unknown) => boolean;
  evaluateSwapButtonState: (args: Record<string, unknown>, deps: Record<string, unknown>) => Record<string, unknown>;
  [field: string]: unknown;
}

/** 执行桥（Gas 计划唯一实现）。 */
export interface SwapExecutionBridge {
  resolveEffectiveSwapGasPlan: (
    wallet: WalletView | null,
    fromToken: TokenMeta | null,
    toToken: TokenMeta | null,
    gasReserveMode?: string,
    quoteData?: SwapQuoteData | null,
    deps?: unknown
  ) => SwapGasPlan;
  [field: string]: unknown;
}

/** swap-state 提供的控制器访问面（兄弟簇端口）。 */
export interface SwapStateApi {
  SWAP_LIVE_GAS_TTL_MS: number;
  getSwapControllers: () => SwapControllersApi;
  getSwapDomain: () => SwapDomainApi;
  getSwapExecutionBridge: () => SwapExecutionBridge;
  getSwapExecutionDeps: () => unknown;
  resolveSwapToken: (assetId: unknown, fallbackIdx?: number) => TokenMeta | null;
  isSameChainContractSwap: (fromToken: TokenMeta | null, toToken: TokenMeta | null, evmChainKeys?: string[]) => boolean;
  buildSwapLiveGasCacheKey: (
    wallet: WalletView | null,
    chain: string,
    kind: string,
    fromToken: TokenMeta | null,
    toToken: TokenMeta | null,
    quoteData: SwapQuoteData | null
  ) => string;
  getTargetChainGasReserveInfo: (
    wallet: WalletView | null,
    fromToken: TokenMeta | null,
    toToken: TokenMeta | null,
    mode?: string,
    quoteData?: SwapQuoteData | null
  ) => SwapGasReserveInfo;
  computeNetSwapOutput: (
    quote: SwapQuoteData | null,
    toToken: TokenMeta | null,
    info: SwapGasReserveInfo | null,
    override?: unknown
  ) => { ratio: number; netOutNum: number };
  updateSwapPriceImpactUI: () => unknown;
  renderSwapGasReserveRow: (wallet: WalletView | null, fromToken: TokenMeta | null, toToken: TokenMeta | null) => unknown;
  validateSwapNearGasRequirement: (args: Record<string, unknown>) => unknown;
  resolveSwapNearGasRequirementPlan: (args: Record<string, unknown>) => { requiredNear: number; availNearForGas: number };
  [field: string]: unknown;
}

/** 报价簇（handleSwapAmountInput 由 quote.mjs 注入）。 */
export interface SwapQuoteApi {
  handleSwapAmountInput: (opts?: { preserveMaxSweep?: boolean }) => unknown;
  [field: string]: unknown;
}

/** 宿主端口：本模块全部外部能力都从这里按名取；缺失即 fail-closed。 */
export interface SwapCatalogPorts {
  getSwapStateApi?: () => SwapStateApi | null;
  getSwapQuoteApi?: () => SwapQuoteApi | null;
  getFramework?: () => SwapFrameworkPort | null;
  getDocument?: () => SwapDocumentLike | null;
  getState?: () => SwapAppStateView;
  getContracts?: () => SwapContractsPort | null;
  getWalletNativeBalanceForToken?: (
    wallet: WalletView | null,
    blockchain: string | undefined,
    symbol: string | undefined,
    contractAddress: string | null | undefined
  ) => number | null;
  getWalletChainNativeBalance?: (wallet: WalletView | null, chain: string | undefined) => number | null;
  $?: (id: string) => SwapElementLike | null;
  t?: (zh: string, en: string) => string;
  formatBal?: (value: unknown, decimals?: number) => string;
  formatUsd?: (value: unknown) => string;
  getTokenUnitPrice?: (token: TokenMeta | null) => number | null;
  evmChainKeys?: string[];
  [field: string]: unknown;
}

/** 已解析的宿主端口：run 期必定存在的成员收窄为必选（缺失时调用点会抛错，与迁移前一致）。 */
export interface SwapCatalogHostResolved extends SwapCatalogPorts {
  getState: () => SwapAppStateView;
  getContracts: () => SwapContractsPort | null;
  $: (id: string) => SwapElementLike | null;
  formatBal: (value: unknown, decimals?: number) => string;
  formatUsd: (value: unknown) => string;
  getTokenUnitPrice: (token: TokenMeta | null) => number | null;
  getWalletNativeBalanceForToken: (
    wallet: WalletView | null,
    blockchain: string | undefined,
    symbol: string | undefined,
    contractAddress: string | null | undefined
  ) => number | null;
}

/** 目录/按钮态用例 API（与迁移前 SWAP_CATALOG_API 同形）。 */
export interface SwapCatalogFeatureApi {
  getFramework: () => SwapFrameworkPort | null;
  floorToDecimals: (val: unknown, decimals?: number) => number;
  formatMaxDecimalString: (amountNum: unknown, decimals?: number, rawBaseUnits?: string | null) => string;
  getWalletTokenRawBaseUnits: (wallet: WalletView | null, chain: string | undefined, contractAddress: string | null | undefined) => string | null;
  computeExactMaxSpendable: (opts?: Record<string, unknown>) => SwapMaxSpendableResult;
  resolveNativeFeeDeductPlan: (opts?: Record<string, unknown>) => SwapNativeFeePlan;
  scaleSwapLiveGasUnits: (token: TokenMeta | null, liveBalanceRaw?: string | null, feeRaw?: string | null) => SwapScaledGasUnits | null;
  resolveChainGasSymbol: (chain: unknown) => string;
  resolveEffectiveSwapGasPlan: (
    wallet: WalletView | null,
    fromToken: TokenMeta | null,
    toToken: TokenMeta | null,
    gasReserveMode?: string,
    quoteData?: SwapQuoteData | null
  ) => SwapGasPlan;
  prefetchSwapLiveGasAsync: (force?: boolean) => Promise<unknown>;
  prefetchDestDexLiveGasAsync: (force?: boolean) => Promise<unknown>;
  isSwapMaxSweepActive: (st: SwapStateView | Record<string, unknown> | null, fromToken: TokenMeta | null, amtStr: unknown) => boolean;
  reconcileSwapLiveGasBeforeSignAsync: (args?: {
    wallet?: WalletView | null;
    fromToken?: TokenMeta | null;
    toToken?: TokenMeta | null;
    amtStr?: string;
    quoteData?: SwapQuoteData | null;
    forceRefresh?: boolean;
  }) => Promise<SwapGasReconcileResult>;
  resolveSwapLiveBalance: (args?: Record<string, unknown>) => unknown;
  getSwapButtonDeps: () => Record<string, unknown>;
  evaluateSwapButtonState: (opts?: Record<string, unknown>) => Record<string, unknown>;
  updateSwapPrimaryButtonState: () => SwapButtonView | undefined;
  applySwapMaxSpendableFix: () => void;
  isStablecoinSymbol: (sym: unknown) => boolean;
  renderSwapRateDisplay: (fromToken: TokenMeta | null, toToken: TokenMeta | null, rawOutPerIn?: number | null) => string;
  toggleSwapRateOrientation: () => void;
}

/** 目录里的 PRL（NEAR NEP-141）记录：价格由调用方注入真实行情，缺失保持 null。 */
export function createPrlCatalogToken(price: number | null = null): TokenMeta {
  return {
    symbol: 'PRL',
    name: 'Pearl Network (NEAR NEP-141)',
    blockchain: 'near',
    assetId: PRL_NEAR_ASSET_ID,
    contractAddress: 'prl.omft.near',
    decimals: 8,
    networkName: 'NEAR Protocol (NEP-141)',
    price
  };
}

function catalogChainKey(token: TokenMeta): string {
  const bc = String(token.blockchain || '').toLowerCase();
  const sym = String(token.symbol || '').toUpperCase();
  const contract = String(token.contractAddress || '').trim().toLowerCase();
  return contract ? `${bc}_${sym}_${contract}` : `${bc}_${sym}_native`;
}

/** buildSwapTokenCatalog 入参（各列表按优先级顺序拼接）。 */
export interface BuildSwapTokenCatalogArgs {
  coreTokens?: TokenMeta[];
  dexTokens?: TokenMeta[];
  dynamicTokens?: TokenMeta[];
  liveTokens?: TokenMeta[];
  prlToken?: TokenMeta | null;
}

/**
 * 可换币种目录：核心跨链币 → PRL → 各链 DEX 币 → 动态 SOL 币 → 1Click 实时目录。
 * 去重键：assetId（小写）+ 链/符号/合约；先到先得，保持调用方给出的优先级。
 */
export function buildSwapTokenCatalog({
  coreTokens = [],
  dexTokens = [],
  dynamicTokens = [],
  liveTokens = [],
  prlToken = null
}: BuildSwapTokenCatalogArgs = {}): TokenMeta[] {
  const list: TokenMeta[] = [];
  const seenIds = new Set<string>();
  const seenChainContract = new Set<string>();
  const addToken = (raw: TokenMeta | null | undefined): void => {
    if (!raw || !raw.assetId) return;
    const idKey = String(raw.assetId).toLowerCase();
    if (seenIds.has(idKey)) return;
    const chainKey = catalogChainKey(raw);
    if (seenChainContract.has(chainKey)) return;
    seenIds.add(idKey);
    seenChainContract.add(chainKey);
    list.push(raw);
  };
  for (const item of coreTokens || []) addToken(item);
  addToken(prlToken);
  for (const item of dexTokens || []) addToken(item);
  for (const item of dynamicTokens || []) addToken(item);
  for (const item of liveTokens || []) addToken(item);
  return list;
}

/** 按 assetId 查找目录币种；找不到时回落到指定下标的默认币种（无则 null）。 */
export function findSwapCatalogToken(catalog: unknown, assetId: unknown, fallbackIdx = 0): TokenMeta | null {
  const list: TokenMeta[] = Array.isArray(catalog) ? (catalog as unknown as TokenMeta[]) : [];
  const target = String(assetId === undefined || assetId === null ? '' : assetId).toLowerCase();
  const found = list.find((x) => String(x.assetId).toLowerCase() === target);
  return found || list[fallbackIdx] || null;
}

/** 同链且有合约地址才走链上 DEX（原生币/跨链不走）。 */
export function isSameChainContractSwap(
  fromToken: TokenMeta | null,
  toToken: TokenMeta | null,
  evmChainKeys: string[] = SWAP_EVM_CHAIN_KEYS
): boolean {
  if (!fromToken || !toToken) return false;
  const fromBc = String(fromToken.blockchain || '').toLowerCase();
  const toBc = String(toToken.blockchain || '').toLowerCase();
  if (fromBc !== toBc) return false;
  if (fromBc === 'near' || fromBc === 'sol' || (evmChainKeys || []).includes(fromBc)) {
    return Boolean(fromToken.contractAddress && toToken.contractAddress);
  }
  return false;
}

/** 原生币判定：无合约地址 / 链原生 / 包装原生 / 各链原生哨兵地址。 */
export function isSwapTokenNative(tok: TokenMeta | null): boolean {
  if (!tok) return false;
  const c = String(tok.contractAddress || '').toLowerCase();
  const sym = String(tok.symbol || '').toUpperCase();
  return !tok.contractAddress ||
    tok.blockchain === 'prl' ||
    tok.blockchain === 'btc' ||
    tok.contractAddress === SOL_NATIVE_MINT ||
    c === EVM_NATIVE_SENTINEL ||
    (c === 'wrap.near' && sym === 'NEAR') ||
    (tok.blockchain === 'arc' && c === ARC_NATIVE_USDC);
}

/** PRL 相关路由需要 NEAR Hub 中转，单独判定。 */
export function isPrlSwapToken(tok: TokenMeta | null): boolean {
  return Boolean(tok && String(tok.symbol || '').toUpperCase() === 'PRL');
}

/** 是否支持从该链发起闪兑（NEAR/PRL/SOL/BTC 原生支持，其余必须是已注册 EVM 链）。 */
export function isSwapOriginSupported(token: TokenMeta | null, evmChainKeys: string[] = SWAP_EVM_CHAIN_KEYS): boolean {
  if (!token) return false;
  const bc = String(token.blockchain || '').toLowerCase();
  if (bc === 'near' || bc === 'prl' || bc === 'sol' || bc === 'btc') return true;
  return (evmChainKeys || []).includes(bc);
}

/**
 * 装配 Swap 目录/按钮态用例（原 src/app/legacy/modules/swap-catalog.mjs 的最终落点）。
 * 规则全在 ./catalog-controller.ts 与 ./button-state.mjs，控制器实例与兄弟簇 API 由端口注入：
 * getSwapStateApi / getSwapQuoteApi / getSwapState / getContracts / $ / t / 格式化 / getFramework 等。
 * @param ports 宿主端口（缺失即 fail-closed，绝不返回假值）
 * @returns 与迁移前 SWAP_CATALOG_API 同形的 API（不再有 bindSwapCatalogHost）。
 */
export function createSwapCatalogFeature(ports: SwapCatalogPorts = {}): SwapCatalogFeatureApi {
  const p = ports && typeof ports === 'object' ? ports : null;

  function host(): SwapCatalogHostResolved {
    if (!p) throw new Error('SWAP_CATALOG_HOST_MISSING');
    return p as SwapCatalogHostResolved;
  }

  function peer(name: string): unknown {
    const fn = host()[name];
    const api = typeof fn === 'function' ? (fn as () => unknown)() : null;
    if (!api) throw new Error(`SWAP_CATALOG_PEER_MISSING:${name}`);
    return api;
  }

  const stateApi = (): SwapStateApi => peer('getSwapStateApi') as SwapStateApi;
  const quoteApi = (): SwapQuoteApi => peer('getSwapQuoteApi') as SwapQuoteApi;
  const gasTtlMs = (): number => stateApi().SWAP_LIVE_GAS_TTL_MS;

  /** 框架实例与 document 均经端口实时解析（测试/热更新会替换实例，缓存会让缺失符号探测失效）。 */
  function getFramework(): SwapFrameworkPort | null {
    return p && typeof p.getFramework === 'function' ? p.getFramework() : null;
  }

  function getDocument(): SwapDocumentLike | null {
    return p && typeof p.getDocument === 'function' ? p.getDocument() : null;
  }

  function isEditingAmountInput(amtEl: SwapElementLike | null): boolean {
    const doc = getDocument();
    return Boolean(amtEl && doc && doc.activeElement === amtEl);
  }

  function floorToDecimals(val: unknown, decimals = 6): number {
    const fw = getFramework();
    return fw && typeof fw.floorToDecimals === 'function' ? fw.floorToDecimals(val, decimals) : 0;
  }

  function formatMaxDecimalString(amountNum: unknown, decimals = 6, rawBaseUnits: string | null = null): string {
    const fw = getFramework();
    return fw && typeof fw.formatMaxDecimalString === 'function' ? fw.formatMaxDecimalString(amountNum, decimals, rawBaseUnits, host().getContracts()) : '0';
  }

  function getWalletTokenRawBaseUnits(wallet: WalletView | null, chain: string | undefined, contractAddress: string | null | undefined): string | null {
    return stateApi().getSwapControllers().getWalletTokenRawBaseUnits(wallet, chain, contractAddress);
  }

  function computeExactMaxSpendable(opts: Record<string, unknown> = {}): SwapMaxSpendableResult {
    const fw = getFramework();
    return fw && typeof fw.computeExactMaxSpendable === 'function'
      ? fw.computeExactMaxSpendable({ ...opts, contracts: host().getContracts() })
      : { maxAmountStr: '0', maxAmountNum: 0, gasReserve: 0 };
  }

  function resolveNativeFeeDeductPlan(opts: Record<string, unknown> = {}): SwapNativeFeePlan {
    const h = host();
    const fw = getFramework();
    return fw && typeof fw.resolveNativeFeeDeductPlan === 'function'
      ? fw.resolveNativeFeeDeductPlan({ ...opts, contracts: h.getContracts(), getWalletChainNativeBalance: typeof h.getWalletChainNativeBalance === 'function' ? h.getWalletChainNativeBalance : null })
      : { mode: 'extra', effectiveAmount: 0, totalInputAmount: 0, gasReserve: 0, maxSpendable: 0, maxSpendableStr: '0', avail: 0 };
  }

  function scaleSwapLiveGasUnits(token: TokenMeta | null, liveBalanceRaw?: string | null, feeRaw?: string | null): SwapScaledGasUnits | null { return stateApi().getSwapDomain().scaleLiveGasUnits(token, liveBalanceRaw, feeRaw); }
  function resolveChainGasSymbol(chain: unknown): string { return stateApi().getSwapDomain().resolveChainGasSymbol(chain); }

  function resolveEffectiveSwapGasPlan(wallet: WalletView | null, fromToken: TokenMeta | null, toToken: TokenMeta | null, gasReserveMode = 'auto', quoteData: SwapQuoteData | null = null): SwapGasPlan {
    const st = stateApi();
    return st.getSwapExecutionBridge().resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode, quoteData, st.getSwapExecutionDeps());
  }

  async function prefetchSwapLiveGasAsync(force = false): Promise<unknown> {
    const h = host(), st = stateApi();
    const swap = h.getState();
    const contracts = h.getContracts();
    return st.getSwapControllers().prefetchSwapLiveGas(
      { swapState: swap.swap, wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), force, ttlMs: gasTtlMs() },
      {
        isSameChainContractSwap: st.isSameChainContractSwap, buildLiveGasCacheKey: st.buildSwapLiveGasCacheKey,
        estimateLiveNativeGasAsync: contracts && typeof contracts.estimateLiveNativeGasAsync === 'function' ? contracts.estimateLiveNativeGasAsync : null,
        resolveCurrentTokens: () => ({ fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1) }),
        onButtonRefresh: updateSwapPrimaryButtonState
      }
    );
  }

  async function prefetchDestDexLiveGasAsync(force = false): Promise<unknown> {
    const h = host(), st = stateApi();
    const swap = h.getState();
    const contracts = h.getContracts();
    return st.getSwapControllers().prefetchDestDexLiveGas(
      { swapState: swap.swap, wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), force, ttlMs: gasTtlMs() },
      {
        getGasReserveInfo: st.getTargetChainGasReserveInfo,
        estimateDestDexGasAsync: contracts && typeof contracts.estimateDestDexGasAsync === 'function' ? contracts.estimateDestDexGasAsync : null,
        resolveCurrentTokens: () => ({ fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1) }),
        onDestGasUpdated: (wallet: WalletView, curFrom: TokenMeta | null, curTo: TokenMeta | null) => {
          st.renderSwapGasReserveRow(wallet, curFrom, curTo);
          const netUpdate = st.getSwapControllers().computeGasReserveNetUpdate(
            { wallet, fromToken: curFrom, toToken: curTo, gasReserveMode: swap.swap.gasReserveMode || 'auto', quoteData: swap.swap.quoteData },
            { getGasReserveInfo: st.getTargetChainGasReserveInfo, computeNetOut: st.computeNetSwapOutput, formatBal: h.formatBal, formatUsd: h.formatUsd, getTokenUnitPrice: h.getTokenUnitPrice }
          );
          if (netUpdate) {
            swap.swap.amountOut = netUpdate.amountOut; swap.swap._usdOutVal = netUpdate.usdOutVal;
            if (h.$('swap-amount-out')) h.$('swap-amount-out')!.value = netUpdate.amountOut;
            if (h.$('swap-usd-out')) h.$('swap-usd-out')!.textContent = netUpdate.usdOutText;
          }
          updateSwapPrimaryButtonState();
        }
      }
    );
  }

  function isSwapMaxSweepActive(st: SwapStateView | Record<string, unknown> | null, fromToken: TokenMeta | null, amtStr: unknown): boolean { return stateApi().getSwapDomain().isSwapMaxSweepActive(st && st.swap ? st.swap : st, fromToken, amtStr); }

  async function reconcileSwapLiveGasBeforeSignAsync({ wallet, fromToken, toToken, amtStr, quoteData = null, forceRefresh = false }: {
    wallet?: WalletView | null;
    fromToken?: TokenMeta | null;
    toToken?: TokenMeta | null;
    amtStr?: string;
    quoteData?: SwapQuoteData | null;
    forceRefresh?: boolean;
  } = {}): Promise<SwapGasReconcileResult> {
    const h = host(), st = stateApi();
    const swap = h.getState(), contracts = h.getContracts();
    return st.getSwapControllers().reconcileSwapLiveGasBeforeSign(
      { swapState: swap.swap, wallet, fromToken, toToken, amtStr, quoteData, forceRefresh, ttlMs: gasTtlMs() },
      {
        t: h.t, formatBal: h.formatBal, isSameChainContractSwap: st.isSameChainContractSwap, resolveEffectiveGasPlan: resolveEffectiveSwapGasPlan, buildLiveGasCacheKey: st.buildSwapLiveGasCacheKey,
        getAvailable: (tok: TokenMeta, w: WalletView | null) => h.getWalletNativeBalanceForToken(w, tok.blockchain, tok.symbol, tok.contractAddress),
        prefetchLiveGas: prefetchSwapLiveGasAsync,
        fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (r: string, d: number) => contracts.fromBaseUnits!(r, d) : null,
        resolveFeePlan: resolveNativeFeeDeductPlan, resolveNearGasPlan: st.resolveSwapNearGasRequirementPlan, onButtonRefresh: updateSwapPrimaryButtonState,
        onTrimmedAmount: (val: string) => { const amtEl = h.$('swap-amount-in'); if (amtEl && !isEditingAmountInput(amtEl)) amtEl.value = val; }
      }
    );
  }

  function resolveSwapLiveBalance({ wallet, fromToken, gasPlan, isNative, avail }: { wallet?: WalletView | null; fromToken?: TokenMeta | null; gasPlan?: SwapGasPlan | null; isNative?: boolean; avail?: number | null } = {}): unknown {
    const h = host();
    const contracts = h.getContracts();
    return stateApi().getSwapControllers().resolveSwapLiveBalance(
      { wallet: wallet || h.getState().getActiveWallet(), fromToken, gasPlan, isNative, avail },
      { fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (raw: string, dec: number) => contracts.fromBaseUnits!(raw, dec) : null }
    );
  }

  function getSwapButtonDeps(): Record<string, unknown> {
    const h = host(), st = stateApi();
    const contracts = h.getContracts();
    return {
      t: h.t, evmChainKeys: h.evmChainKeys, formatAmount: (val: unknown, d?: number) => h.formatBal!(val, d == null ? 6 : d),
      getAvailable: (tok: TokenMeta | null, wArg?: WalletView | null) => { const w = wArg || h.getState().getActiveWallet(); return (!w || !tok) ? null : h.getWalletNativeBalanceForToken(w, tok.blockchain, tok.symbol, tok.contractAddress); },
      resolveGasPlan: ({ wallet, fromToken, toToken, gasReserveMode, quoteData }: { wallet: WalletView | null; fromToken: TokenMeta | null; toToken: TokenMeta | null; gasReserveMode?: string; quoteData?: SwapQuoteData | null }) => resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode || 'auto', quoteData),
      resolveLiveBalance: (args: Record<string, unknown>) => resolveSwapLiveBalance(args), resolveFeePlan: (args: Record<string, unknown>) => resolveNativeFeeDeductPlan(args),
      getMinNativeGas: (ck: string) => (contracts && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(ck) : Number((contracts && contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[ck]) || 0)),
      getNativeBalance: (w: WalletView | null, ck: string) => Number((w && w.nativeBalances && w.nativeBalances[ck]) ?? 0),
      validateChainBalance: (args: Record<string, unknown>) => { if (contracts && typeof contracts.validateSufficientChainBalance === 'function') contracts.validateSufficientChainBalance(args); },
      validateNearGas: (args: Record<string, unknown>) => st.validateSwapNearGasRequirement(args),
      getGasReserveInfo: (w: WalletView | null, f: TokenMeta | null, to: TokenMeta | null, m?: string, q?: SwapQuoteData | null) => st.getTargetChainGasReserveInfo(w, f, to, m || 'auto', q),
      computeNetOut: (q: SwapQuoteData | null, to: TokenMeta | null, info: SwapGasReserveInfo | null, ov?: unknown) => st.computeNetSwapOutput(q, to, info, ov)
    };
  }

  function evaluateSwapButtonState(opts: Record<string, unknown> = {}): Record<string, unknown> { return stateApi().getSwapDomain().evaluateSwapButtonState(opts, getSwapButtonDeps()); }

  function updateSwapPrimaryButtonState(): SwapButtonView | undefined {
    const h = host(), st = stateApi();
    const swap = h.getState(), btn = h.$('btn-execute-swap'), impact = st.updateSwapPriceImpactUI();
    const plan = st.getSwapControllers().buildSwapButtonRenderPlan(
      { wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), swapState: swap.swap, impact },
      getSwapButtonDeps()
    );
    const fixBanner = h.$('swap-gas-fix-banner'), fixText = h.$('swap-gas-fix-text');
    if (fixBanner) { fixBanner.classList.toggle('hidden', !plan.showFixBanner); if (fixText) fixText.textContent = plan.fixText; }
    if (!btn) return plan.view;
    btn.disabled = Boolean(plan.view.disabled);
    if (btn.classList) { btn.classList.toggle('is-error', Boolean(plan.view.isError)); btn.classList.toggle('is-warning', Boolean(plan.view.isWarning)); }
    btn.textContent = plan.view.text;
    return plan.view;
  }

  function applySwapMaxSpendableFix(): void {
    const h = host(), st = stateApi();
    const swap = h.getState();
    const plan = st.getSwapControllers().planSwapMaxSpendableFix(
      { wallet: swap.getActiveWallet(), fromToken: st.resolveSwapToken(swap.swap.fromAssetId, 0), toToken: st.resolveSwapToken(swap.swap.toAssetId, 1), swapState: swap.swap },
      getSwapButtonDeps()
    );
    if (!plan.apply) return;
    Object.assign(swap.swap, plan.patch);
    const amtEl = h.$('swap-amount-in');
    if (amtEl && !isEditingAmountInput(amtEl)) amtEl.value = plan.amountIn;
    h.$('swap-gas-fix-banner')?.classList.add('hidden');
    quoteApi().handleSwapAmountInput({ preserveMaxSweep: true });
  }

  function isStablecoinSymbol(sym: unknown): boolean { return stateApi().getSwapControllers().isStablecoinSymbol(sym); }

  function renderSwapRateDisplay(fromToken: TokenMeta | null, toToken: TokenMeta | null, rawOutPerIn: number | null = null): string {
    const h = host();
    const rateEl = h.$('swap-quote-rate');
    if (!rateEl) return '';
    const swap = h.getState().swap;
    const res = stateApi().getSwapControllers().buildSwapRateDisplayState(
      { fromToken, toToken, rawOutPerIn, storedRate: swap._quoteRateOutPerIn, rateInverted: Boolean(swap.rateInverted) },
      { formatBal: h.formatBal, getTokenUnitPrice: h.getTokenUnitPrice }
    );
    rateEl.textContent = res.text;
    return res.text;
  }

  function toggleSwapRateOrientation(): void {
    const st = stateApi();
    const swap = host().getState();
    swap.swap.rateInverted = !swap.swap.rateInverted;
    renderSwapRateDisplay(st.resolveSwapToken(swap.swap.fromAssetId, 0), st.resolveSwapToken(swap.swap.toAssetId, 1));
  }

  return {
    getFramework,
    floorToDecimals,
    formatMaxDecimalString,
    getWalletTokenRawBaseUnits,
    computeExactMaxSpendable,
    resolveNativeFeeDeductPlan,
    scaleSwapLiveGasUnits,
    resolveChainGasSymbol,
    resolveEffectiveSwapGasPlan,
    prefetchSwapLiveGasAsync,
    prefetchDestDexLiveGasAsync,
    isSwapMaxSweepActive,
    reconcileSwapLiveGasBeforeSignAsync,
    resolveSwapLiveBalance,
    getSwapButtonDeps,
    evaluateSwapButtonState,
    updateSwapPrimaryButtonState,
    applySwapMaxSpendableFix,
    isStablecoinSymbol,
    renderSwapRateDisplay,
    toggleSwapRateOrientation
  };
}
