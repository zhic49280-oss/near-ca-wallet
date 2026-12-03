// 基础设施层 · Arc 主网缺失价格的 KyberSwap 路由兜底（唯一实现）。
// 只把真实路由的 amountInUsd / amountOut 折算成单价；取不到就返回 null，绝不写死价格。
//
// 类型口径：TTL 600s、并发 4、amountIn 10000000、超时 1600ms 逐字不变；价格始终 number|null。

export const ARC_KYBER_PRICE_TTL_MS = 600_000;

/** 参与价格回填的代币最小可写面（其余字段原样透传）。 */
export interface ArcPriceToken {
  contractAddress?: string | null;
  decimals?: number | null;
  /** 折算出的单价：取不到时保持原值，绝不写 0。 */
  price?: number | null;
}

/** KyberSwap 路由缓存条目（fetchRef 变了即失效）。 */
export interface ArcKyberCacheEntry {
  price: number;
  ts: number;
  fetchRef: unknown;
}

/** KyberSwap routeSummary 最小可读面。 */
interface ArcKyberRouteSummary {
  amountOut?: string | number;
  amountInUsd?: string | number;
}

/** KyberSwap 路由响应最小可读面。 */
interface ArcKyberRouteResponse {
  ok?: boolean;
  data?: { code?: number; data?: { routeSummary?: ArcKyberRouteSummary } };
}

/** buildFactory 入参。 */
export interface ArcKyberBuildFactoryOptions {
  tokens?: readonly ArcPriceToken[] | null;
  updated: Set<ArcPriceToken>;
  fetchRef: unknown;
}

/** 兜底工厂：单次调用为全部待补代币并发（最多 4 路）询价。 */
export type ArcKyberFactory = (sig?: AbortSignal) => Promise<void>;

/** createArcKyberPriceSource 选项（所有外部能力由调用方注入）。 */
export interface ArcKyberPriceSourceOptions {
  requestJson?: (url: string, options?: RequestInit, timeoutMs?: number) => Promise<unknown>;
  now?: () => number;
  fromBaseUnits?: ((raw: string, decimals: number) => string) | null;
  arcUsdcContract?: string;
  ttlMs?: number;
  cache?: Map<string, ArcKyberCacheEntry>;
}

/** Arc Kyber 价格源对外表面。 */
export interface ArcKyberPriceSource {
  buildFactory(options: ArcKyberBuildFactoryOptions): ArcKyberFactory | null;
  cache: Map<string, ArcKyberCacheEntry>;
}

export function createArcKyberPriceSource({
  requestJson,
  now = () => Date.now(),
  fromBaseUnits,
  arcUsdcContract = '',
  ttlMs = ARC_KYBER_PRICE_TTL_MS,
  cache = new Map()
}: ArcKyberPriceSourceOptions = {}): ArcKyberPriceSource {
  if (typeof requestJson !== 'function') throw new Error('ARC_PRICE_REQUEST_JSON_REQUIRED');
  // 收窄别名：解构参数在闭包里 TS 不保留收窄结果（运行时同一函数引用）。
  const requestJsonFn = requestJson as NonNullable<ArcKyberPriceSourceOptions['requestJson']>;
    /**
     * 未命中任何来源的 Arc 代币：用 KyberSwap 路由估算单价（除以真实 amountInUsd，不写死价格）。
     * 估算不到就保持 null，绝不填 0。
     */
    function buildFactory({ tokens: remainingArcTokens, updated, fetchRef: curFetch }: ArcKyberBuildFactoryOptions): ArcKyberFactory | null {
      if (!fromBaseUnits || !Array.isArray(remainingArcTokens) || remainingArcTokens.length === 0) return null;
      // 收窄别名：闭包里 TS 不保留收窄结果（运行时同一函数引用）。
      const toUnits = fromBaseUnits;
      const arcByAddr = new Map<string, ArcPriceToken[]>();
      for (const token of remainingArcTokens) {
        const addrLower = String(token.contractAddress || '').trim().toLowerCase();
        if (!addrLower) continue;
        const cached = cache.get(addrLower);
        if (cached && cached.fetchRef === curFetch && now() - cached.ts < ttlMs) {
          if (cached.price > 0 && !updated.has(token)) {
            token.price = cached.price;
            updated.add(token);
          }
          continue;
        }
        if (!arcByAddr.has(addrLower)) arcByAddr.set(addrLower, []);
        arcByAddr.get(addrLower)!.push(token);
      }
      const entries = Array.from(arcByAddr.entries());
      if (entries.length === 0) return null;
      return async (sig) => {
        let index = 0;
        const worker = async () => {
          while (index < entries.length && !(sig && sig.aborted)) {
            const [addrLower, group] = entries[index++];
            const sample = group[0];
            try {
              const res = await requestJsonFn(
                `https://aggregator-api.kyberswap.com/arc/api/v1/routes?tokenIn=${arcUsdcContract}&tokenOut=${encodeURIComponent(sample.contractAddress as string)}&amountIn=10000000`,
                { signal: sig, headers: { 'x-client-id': 'nexus-wallet' } },
                1600
              );
              const route = res as ArcKyberRouteResponse | null;
              const summary = route && route.ok && route.data && route.data.code === 0 && route.data.data && route.data.data.routeSummary
                ? route.data.data.routeSummary
                : null;
              if (!summary || !summary.amountOut) continue;
              const decimals = typeof sample.decimals === 'number' ? sample.decimals : 18;
              const outHuman = Number(toUnits(String(summary.amountOut), decimals));
              const inUsd = Number(summary.amountInUsd || 10);
              if (!Number.isFinite(outHuman) || outHuman <= 0 || !Number.isFinite(inUsd) || inUsd <= 0) continue;
              const unitPrice = inUsd / outHuman;
              cache.set(addrLower, { price: unitPrice, ts: now(), fetchRef: curFetch });
              for (const token of group) {
                if (!updated.has(token)) {
                  token.price = unitPrice;
                  updated.add(token);
                }
              }
            } catch (_) { /* 单币失败不影响其他 */ }
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, entries.length) }, worker));
      };
    }
  return { buildFactory, cache };
}
