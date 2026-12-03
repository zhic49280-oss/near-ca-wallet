// Domain 层 · Earn 模块共享类型口径（仅编译期；无运行期副作用）。
// 类型只做收窄，不改变任何运行时数据形状：池对象、settled 结果、JSON 回包仍按迁移前的
// 宽松对象透传（上游字段可能缺失/为字符串），这里用可选字段 + 索引签名描述。
// 禁止 any：外部不可信数据统一用 unknown，进入计算前由各模块用 Number()/String() 归一。

/** 调用方注入的中英文文案函数（Domain 不做语言探测）。 */
export type EarnTranslator = (zh: string, en: string) => string;

/** 金额格式化函数（UI 层注入；Domain 缺省用 defaultFormatAmount）。 */
export type EarnAmountFormatter = (value: unknown, maxDec?: number) => string;

/** 地址缩短函数（UI 层注入）。 */
export type EarnAddressShortener = (addr: unknown) => string;

/** 只读 JSON 对象（view 返回、blockscout 回包、钱包快照等）。 */
export type JsonDict = Record<string, unknown>;

/** 单个锁仓档位（oRHEA 兑换 / 池配置）。 */
export interface EarnLockTier {
  days?: unknown;
  rate?: unknown;
  [key: string]: unknown;
}

/** 池对象的最小公共形状（Domain 只读展示/判定字段，其余字段原样透传）。 */
export interface EarnPoolLike {
  id?: string;
  name?: string;
  protocol?: string;
  symbol?: string;
  inSymbol?: string;
  outSymbol?: string;
  chain?: string;
  chainLabel?: string;
  category?: string;
  contract?: string;
  tokenContract?: string;
  inputMint?: string;
  mintOut?: string;
  method?: string;
  icon?: string;
  featured?: boolean;
  isAaveV3?: boolean;
  isBurrowSupply?: boolean;
  isErc4626?: boolean;
  isLockConvert?: boolean;
  isNativeWrapSupply?: boolean;
  isTokenStake?: boolean;
  isJupiterDao?: boolean;
  isAsrEstimated?: boolean;
  useNativeOrPrecompile?: boolean;
  apy?: number | null;
  rate?: number | null;
  minStake?: number | null;
  minGas?: number | null;
  tvlText?: string | null;
  tvlUsd?: number | null;
  tvlTokenAmount?: number | null;
  stakersCount?: number | null;
  decimals?: number;
  outDecimals?: number;
  lockDays?: number;
  lockTiers?: EarnLockTier[];
  rateRangeText?: string | null;
  [key: string]: unknown;
}

/** DeFiLlama /pools 条目（只读取筛选与兜底取值用到的字段）。 */
export interface LlamaPoolLike {
  project?: string;
  chain?: string;
  symbol?: string;
  apy?: number | null;
  tvlUsd?: number | null;
  [key: string]: unknown;
}

/** 并发任务 settled 结果（Promise.allSettled 形状的超集）。 */
export interface SettledResult {
  status?: string;
  value?: unknown;
  reason?: unknown;
}

/** 按任务名索引的 settled 结果表。 */
export type MetricResults = Record<string, SettledResult | null | undefined>;

/** DeFiLlama 兜底取值器（APY / TVL USD / TVL 文本）。 */
export interface LlamaResolvers {
  apy: (predicate: (pool: LlamaPoolLike) => boolean) => number | null;
  tvlUsd: (predicate: (pool: LlamaPoolLike) => boolean) => number | null;
  tvlText: (predicate: (pool: LlamaPoolLike) => boolean) => string | null;
}

/** placed settled 结果取值：非 fulfilled 一律 null（与旧实现 `status === 'fulfilled'` 等价）。 */
export function settledValue(res: unknown): unknown {
  return res && (res as SettledResult).status === 'fulfilled' ? (res as SettledResult).value : null;
}
