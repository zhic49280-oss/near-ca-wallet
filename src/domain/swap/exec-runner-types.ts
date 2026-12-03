// Domain 层 · Swap 执行编排器（exec-runner-*）的共享类型：ctx / ports / 结果形状。
//
// 口径：
// - 只声明执行链真实读写的字段；报价/阶段对象带索引签名（上游会挂额外字段，未知键原样透传）。
// - 金额两套口径不变：`amt`/`avail` 为人性化 number，`amountRaw`/`*Raw` 为最小单位整数字符串。
// - 端口全部由 UI 组合根注入（exec-ports.mjs 装配）；本文件不含任何运行期代码。

/** 兑换代币（目录/报价/执行共用形状）。 */
export interface SwapToken {
  blockchain: string;
  symbol: string;
  decimals: number;
  contractAddress: string;
  assetId?: string;
  [field: string]: unknown;
}

/** 同链/跨链 DEX 报价（Solana Jupiter 与 EVM 聚合器共用，按分支取字段）。 */
export interface SwapSourcedQuote {
  ok?: boolean;
  error?: string;
  routeData?: unknown;
  routeSource?: string;
  outAmount?: string;
  amountOut?: string;
  [field: string]: unknown;
}

/** NEAR Ref/DCL 报价。 */
export interface SwapRefQuote {
  ok?: boolean;
  error?: string;
  isDcl?: boolean;
  routeData?: unknown;
  actions?: unknown[];
  poolIds?: string[];
  minAmountOut?: string;
  amountOut?: string;
  [field: string]: unknown;
}

/** 智能路由的一段（字段按阶段类型可选；均由 smart-hub buildHubStages 产出）。 */
export interface SwapQuoteStage {
  type: string;
  chain?: string;
  quote?: SwapSourcedQuote;
  originAsset?: string;
  destinationAsset?: string;
  tokenIn?: string;
  tokenOut?: string;
  inDecimals?: number;
  outDecimals?: number;
  inSymbol?: string;
  outSymbol?: string;
  isDcl?: boolean;
  poolIds?: string[];
  hubContract?: string;
  hubDecimals?: number;
  hubSymbol?: string;
  expectedIn?: string;
  expectedOut?: string;
  recipient?: string;
  [field: string]: unknown;
}

/** 一次兑换的报价（1Click / 智能路由 / PRL 复合路由共用；未知字段透传）。 */
export interface SwapQuote {
  compositeType?: string;
  stages?: SwapQuoteStage[];
  refQuote?: SwapRefQuote | null;
  originAsset?: string;
  destinationAsset?: string;
  originChain?: string;
  destinationChain?: string;
  serviceFeeBps?: number;
  intermediaryAssetId?: string;
  intermediaryRaw?: string;
  ok?: boolean;
  error?: string;
  routeData?: unknown;
  routeSource?: string;
  [field: string]: unknown;
}

/** 执行上下文中的钱包地址面（私钥/助记词永不进入 Domain 执行层）。 */
export interface SwapExecWallet {
  evmAddress?: string;
  solAddress?: string;
  nearNamedAccount?: string;
  nearAddress?: string;
  nativeBalances?: Record<string, number>;
  [field: string]: unknown;
}

/** 执行上下文携带的协议常量（exec-core 从 intents-constants 取白名单键）。 */
export interface SwapExecConstants {
  DEFAULT_REFERRAL_ACCOUNT: string;
  PRL_NEAR_ASSET_ID: string;
  PRL_NEAR_CONTRACT: string;
  PRL_PEARL_ASSET_ID: string;
  NEAR_USDC_ASSET_ID: string;
  NEAR_USDC_CONTRACT: string;
  QTC_NEAR_ASSET_ID: string;
  QTC_NEAR_CONTRACT: string;
  [field: string]: unknown;
}

/** 链上/桥接交易结果（`txHash` 必有；`amountOut` 仅 DEX 分支给）。 */
export interface SwapTxResult {
  txHash: string;
  amountOut?: string;
  minAmountOut?: string;
  [field: string]: unknown;
}

/** 1Click intent swap/withdraw 报价（含存款地址与桥出金额）。 */
export interface SwapIntentQuote {
  ok?: boolean;
  error?: string;
  depositAddress?: string;
  memo?: string | null;
  amountOut?: string;
  [field: string]: unknown;
}

/** near.com 机密入金订单。 */
export interface SwapConfidentialDeposit {
  ok?: boolean;
  error?: string;
  depositAddress?: string;
  memo?: string | null;
  proof?: string;
  [field: string]: unknown;
}

/** Solana 余额快照（原生 lamports + 人性化 SOL）。 */
export interface SwapSolBalances {
  nativeLamports?: string | number;
  nativeSol?: number;
  [field: string]: unknown;
}

/** EVM 余额快照（原生 wei + 人性化值 + 可选 token 余额）。 */
export interface SwapEvmBalances {
  nativeRaw?: string | number;
  nativeFormatted?: number;
  tokenRaw?: string;
  [field: string]: unknown;
}

/** NEP-141 余额条目。 */
export interface SwapNep141Read {
  formatted?: number | string | null;
  raw?: string;
  [field: string]: unknown;
}

/** NEP-141 余额表（key 是合约地址）。 */
export type SwapNep141Map = Record<string, SwapNep141Read | null>;

/** NEAR DCL 池询价结果。 */
export interface SwapDclQuote {
  ok?: boolean;
  poolIds?: string[];
  minAmountOut?: string;
  [field: string]: unknown;
}

/** 目标链 Gas 预留档位。 */
export interface SwapGasReserveInfo {
  selectedReserve: string;
  [field: string]: unknown;
}

/** 执行器返回值（handled 决定是否继续走下一个路由分支）。 */
export interface SwapRouteResult {
  handled: boolean;
  aborted?: boolean;
  route?: string;
}

/** 执行上下文（exec-core 组装，字段在发起网络前已确定）。 */
export interface SwapExecContext {
  wallet: SwapExecWallet;
  nearId: string;
  fromToken: SwapToken;
  toToken: SwapToken;
  amt: number;
  amtStr: string;
  amountRaw: string;
  avail: number;
  effectiveAvail: number;
  isNative: boolean;
  gasBuf: number | null;
  originGasOverride: { gasBuffer: number; meta: Record<string, unknown> } | null;
  slippageBps: number;
  gasReserveMode?: string;
  isThirdParty?: boolean;
  quoteData: SwapQuote;
  activeQuote: SwapQuote;
  constants: SwapExecConstants;
  stepsCount: number;
  advanceStep: (index: number, status: string, meta?: { txHash?: string; chain?: string }) => void;
  recipient: string;
  refundTo: string;
  originIsPrl: boolean;
  destIsPrl: boolean;
}

/** 执行端口（exec-ports.mjs 装配的唯一实现；链上/网络副作用都在这一层之外）。 */
export interface SwapExecPorts {
  t?: (zh: string, en: string) => string;
  toUserFriendlyError?: (error: unknown, zh: string, en: string) => string;
  describeStage2PrlBridgeFailure?: (error: unknown) => string;
  toBaseUnits: (amount: string | number, decimals?: number) => string;
  fromBaseUnits: (raw: string | number, decimals?: number) => string;
  getNativeGasReserve: (chain: string, fallback?: number) => number;
  getTargetChainGasReserveInfo: (mode: string, quote: SwapQuote) => SwapGasReserveInfo;
  ensureEthersLoaded: () => Promise<unknown>;
  recordActivity: (record: unknown) => void;
  syncWalletNativeBalance: (chain: string, value: number) => void;
  readNearNep141Balance: (tokenContract: string, decimals: number) => Promise<number | null>;
  fetchNearNep141Balances: (accountId: string, contracts: Record<string, string | number>) => Promise<SwapNep141Map | null>;
  fetchSolanaBalances: (address: string, mints: string[]) => Promise<SwapSolBalances | null>;
  fetchEvmBalances: (chain: string, address: string, token?: string, decimals?: number) => Promise<SwapEvmBalances | null>;
  quoteNearRefFinanceSwap: (args: Record<string, unknown>) => Promise<SwapRefQuote>;
  executeNearRefFinanceSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteSolanaJupiterSwap: (args: Record<string, unknown>) => Promise<SwapSourcedQuote>;
  executeSolanaJupiterSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteEvmDexSwap: (args: Record<string, unknown>) => Promise<SwapSourcedQuote>;
  executeEvmDexSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  executeNearNep141Transfer: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteIntentSwapOrWithdraw: (args: Record<string, unknown>) => Promise<SwapIntentQuote>;
  requestNearcomConfidentialDeposit: (args: Record<string, unknown>) => Promise<SwapConfidentialDeposit>;
  broadcastOriginDepositTx: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  quoteNearDclPoolSwap: (args: Record<string, unknown>) => Promise<SwapDclQuote | null>;
  executeNearDclPoolSwap: (args: Record<string, unknown>) => Promise<SwapTxResult>;
  waitForSolanaTxConfirmation: (hash: string, timeoutMs: number) => Promise<boolean>;
  waitForEvmTxConfirmation: (chain: string, hash: string, timeoutMs: number) => Promise<boolean>;
  hasWaitForSolanaTxConfirmation?: boolean;
  hasWaitForEvmTxConfirmation?: boolean;
  hasNearDclPoolSwap?: boolean;
}
