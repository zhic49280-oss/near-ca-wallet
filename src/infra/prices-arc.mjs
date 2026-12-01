// 基础设施层 · Arc 主网缺失价格的 KyberSwap 路由兜底（唯一实现）。
// 只把真实路由的 amountInUsd / amountOut 折算成单价；取不到就返回 null，绝不写死价格。

export const ARC_KYBER_PRICE_TTL_MS = 600_000;

export function createArcKyberPriceSource({
  requestJson,
  now = () => Date.now(),
  fromBaseUnits,
  arcUsdcContract = '',
  ttlMs = ARC_KYBER_PRICE_TTL_MS,
  cache = new Map()
} = {}) {
  if (typeof requestJson !== 'function') throw new Error('ARC_PRICE_REQUEST_JSON_REQUIRED');
    /**
     * 未命中任何来源的 Arc 代币：用 KyberSwap 路由估算单价（除以真实 amountInUsd，不写死价格）。
     * 估算不到就保持 null，绝不填 0。
     */
    function buildFactory({ tokens: remainingArcTokens, updated, fetchRef: curFetch }) {
      if (!fromBaseUnits || !Array.isArray(remainingArcTokens) || remainingArcTokens.length === 0) return null;
      const arcByAddr = new Map();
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
        arcByAddr.get(addrLower).push(token);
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
              const res = await requestJson(
                `https://aggregator-api.kyberswap.com/arc/api/v1/routes?tokenIn=${arcUsdcContract}&tokenOut=${encodeURIComponent(sample.contractAddress)}&amountIn=10000000`,
                { signal: sig, headers: { 'x-client-id': 'nexus-wallet' } },
                1600
              );
              const summary = res && res.ok && res.data && res.data.code === 0 && res.data.data && res.data.data.routeSummary
                ? res.data.data.routeSummary
                : null;
              if (!summary || !summary.amountOut) continue;
              const decimals = typeof sample.decimals === 'number' ? sample.decimals : 18;
              const outHuman = Number(fromBaseUnits(String(summary.amountOut), decimals));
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
