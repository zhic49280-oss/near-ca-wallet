// Domain 层 · Swap 客户端编排共用类型（端口返回值 / 报价结果 / 翻译函数）。
//
// 类型口径：这些模块只做编排，真实返回形状来自 1Click / Relay / LI.FI / Jupiter / near.com，
// 这里只声明本层实际读取的字段，其余字段原样透传（`[field: string]: unknown`）。
// 金额一律保留原字段与精度：`amountOut` 是 base units 十进制字符串，不在这里做任何换算或补默认值。

/** 中英双语文案函数（由旧 UI 层注入；缺省时回落到英文）。 */
export type TrFn = (zh: string, en: string) => string;

/** 缺省翻译：与各 client 里 `translate || ((_zh, en) => en)` 的语义一致。 */
export const FALLBACK_T: TrFn = (_zh, en) => en;

/** 代币形状（报价/路由只需要链、资产 id、合约地址、精度、符号）。 */
export interface SwapTokenLike {
  blockchain?: string;
  assetId?: string;
  contractAddress?: string | null;
  symbol?: string;
  decimals?: number;
  [field: string]: unknown;
}

/** 一次报价结果（1Click / Relay / LI.FI / DEX 聚合器的共同字段集）。 */
export interface SwapQuotePayload {
  ok?: boolean;
  error?: string | null;
  amountOut?: string | null;
  amountIn?: string | null;
  amountInUsd?: string | number | null;
  amountOutUsd?: string | number | null;
  amountOutFormatted?: string | null;
  serviceFeeBps?: number | null;
  comparedPools?: number;
  comparedBridgeCount?: number;
  compositeType?: string;
  routeLabel?: string;
  bestSource?: string | null;
  label?: string;
  provider?: string | null;
  outAmount?: string | null;
  depositAddress?: string | null;
  memo?: string | null;
  stages?: Array<Record<string, unknown>>;
  [field: string]: unknown;
}

/** 同一个报价函数在编排里既可能拿到 null（被 catch 掉）也可能拿到结果。 */
export type MaybeQuote = SwapQuotePayload | null | undefined;

/** NEAR RPC 的 JSON-RPC 结果信封（只声明本层读取的字段）。 */
export interface NearRpcResult {
  amount?: string | number;
  result?: unknown;
  [field: string]: unknown;
}

/** NEAR RPC / HTTP 端口的统一响应信封。 */
export interface NearRpcResponse {
  ok?: boolean;
  status?: number;
  data?: {
    error?: unknown;
    result?: NearRpcResult | null;
    tokens?: unknown[];
    [field: string]: unknown;
  } | null;
  [field: string]: unknown;
}

/** 通用报价请求函数（1Click / Ref / DCL / Jupiter / EVM 聚合器）。 */
export type QuoteFn = (args: Record<string, unknown>) => Promise<SwapQuotePayload>;

/** 合约/DEX 端口（由 Chains 层注入；方法可选，编排按 typeof 判存在）。 */
export interface DexContractsPort {
  quoteSolanaJupiterSwap?(args: Record<string, unknown>): Promise<SwapQuotePayload>;
  quoteEvmDexSwap?(args: Record<string, unknown>): Promise<SwapQuotePayload>;
  quoteNearRefFinanceSwap?(args: Record<string, unknown>): Promise<SwapQuotePayload>;
}

/** 桥请求构造结果（ok:false 时没有可用 url，调用方据此给出本地化错误）。 */
export type BridgeQuoteRequest =
  | { ok: true; url: string; body?: unknown }
  | { ok: false; url?: string; body?: unknown };

/** 桥 Infra 端口（Relay / LI.FI 请求构造与响应解析）。 */
export interface BridgeInfraPort {
  buildRelayQuoteRequest(args: Record<string, unknown>): BridgeQuoteRequest;
  parseRelayQuoteResponse(resp: unknown): SwapQuotePayload;
  buildLifiQuoteRequest(args: Record<string, unknown>): BridgeQuoteRequest;
  parseLifiQuoteResponse(resp: unknown): SwapQuotePayload;
}

/** HTTP 端口（Infra 注入；返回已归一化的响应信封）。 */
export type FetchJsonPort = (url: string, opts: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;

/** near.com API 响应信封（fetchJson 与 CapacitorHttp 归一后的同形结构）。 */
export interface NearcomApiResponse {
  ok: boolean;
  status: number;
  data: unknown;
}
