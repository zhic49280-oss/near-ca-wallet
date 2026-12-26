import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Chains 层 · Ref Finance / Rhea DCL 综合报价（SmartRouter + 直连已知池 + 2-hop/3-hop + DCL 回退）。
// 常量与单池/DCL 报价已拆至 ref-dex-quotes.mjs；本文件保持全部原导出。

import {
  REF_FINANCE_CONTRACT,
  REF_HUB_TOKENS,
  REF_SMART_ROUTER_URL,
  normalizeNearRefTokenContract,
  quoteDirectRefV2SingleHop,
  quoteNearDclPoolSwap,
  resolveKnownOrApiRefV2PoolId,
  resolveNearDclPoolIds,
  sayRefDex
} from './ref-dex-quotes.ts';
import type { NearDexQuote, NearRefDexDeps } from './ref-dex-quotes.ts';

export * from './ref-dex-quotes.ts';

/** SmartRouter 响应（result_data.routes 为动态数组）。 */
interface SmartRouterPayload {
  result_code?: unknown;
  result_data?: Record<string, unknown> | null;
  result_message?: unknown;
}

/** 本模块额外注入的报价端口（缓存去重 / 竞速 / 路由表 / 翻译）。 */
interface NearRefDexQuoteDeps extends NearRefDexDeps {
  withQuoteCacheAndDedup?: <T>(key: string, ttl: number, fn: () => Promise<T>) => Promise<T>;
  raceWithGraceWindow?: (
    promises: Promise<unknown>[],
    isValid: (value: unknown) => boolean,
    graceMs: number,
    timeoutMs: number,
    ctrl: AbortController | null
  ) => Promise<PromiseSettledResult<unknown>[]>;
  smartRouterUrl?: string;
  hubs?: string[] | null;
  dclPools?: Record<string, unknown> | null;
  [field: string]: unknown;
}

function parseSmartRouterQuote(data: SmartRouterPayload | null | undefined, { inId, outId, amtStr }: { inId: string; outId: string; amtStr: string }): NearDexQuote | null {
  if (!data || Number(data.result_code) !== 0 || !data.result_data) return null;
  const rData = data.result_data;
  const routes = Array.isArray(rData.routes) ? rData.routes : [];
  const amountOut = rData.amount_out ? String(rData.amount_out) : '0';
  const actions = [];
  for (const route of routes) {
    const pools = Array.isArray(route.pools) ? route.pools : [];
    for (const p of pools) {
      if (p.pool_id === undefined || !p.token_in || !p.token_out) continue;
      const act = {
        pool_id: Number(p.pool_id),
        token_in: String(p.token_in),
        token_out: String(p.token_out),
        min_amount_out: String(p.min_amount_out || '0')
      };
      if (p.amount_in && String(p.amount_in) !== '0') (act as Record<string, unknown>).amount_in = String(p.amount_in);
      actions.push(act);
    }
  }
  if (actions.length > 0 && /^\d+$/.test(amountOut) && BigInt(amountOut) > 0n) {
    return {
      ok: true,
      label: 'Ref Finance (v2.ref-finance.near)',
      routeSource: 'Ref Finance',
      contractId: REF_FINANCE_CONTRACT,
      tokenIn: inId,
      tokenOut: outId,
      amountIn: amtStr,
      amountOut,
      minAmountOut: String((routes[0] && routes[0].min_amount_out) || '0'),
      serviceFeeBps: 0,
      actions,
      routeData: rData,
      error: null
    };
  }
  return null;
}

/**
 * 综合报价：SmartRouter + 直连已知池 + Rhea DCL 三路并发竞速，
 * 全部失败后再走 动态池 / 2-hop（经 hub）/ 3-hop（经两个 hub）逐级回退，最后回到 DCL。
 */
/** `quoteNearRefFinanceSwap` 入参。 */
interface QuoteNearRefParams {
  tokenIn?: unknown;
  tokenOut?: unknown;
  amountRaw?: unknown;
  slippageBps?: unknown;
  signal?: AbortSignal | null;
  deps?: NearRefDexQuoteDeps;
}

export async function quoteNearRefFinanceSwap({
  tokenIn,
  tokenOut,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  signal = null,
  deps = {}
}: QuoteNearRefParams = {}): Promise<NearDexQuote> {
  const translate = deps.translate;
  const inId = normalizeNearRefTokenContract(tokenIn);
  const outId = normalizeNearRefTokenContract(tokenOut);
  const amtStr = String(amountRaw || '0').trim();
  if (!inId || !outId || inId === outId) {
    return {
      ok: false,
      label: 'Ref Finance',
      amountOut: null,
      actions: [],
      routeData: null,
      error: sayRefDex(translate, '请选择不同的 NEAR 代币', 'Select distinct NEAR tokens')
    };
  }
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    return {
      ok: false,
      label: 'Ref Finance',
      amountOut: null,
      actions: [],
      routeData: null,
      error: sayRefDex(translate, '兑换数量必须大于 0', 'Amount must be positive')
    };
  }

  const slipVal = Number(slippageBps) || 100;
  const refCacheKey = `nearRef:${inId}:${outId}:${amtStr}:${slipVal}`;
  const dedupe: <T>(key: string, ttl: number, fn: () => Promise<T>) => Promise<T> = typeof deps.withQuoteCacheAndDedup === 'function'
    ? deps.withQuoteCacheAndDedup
    : (key, ttl, fn) => Promise.resolve().then(fn);
  return dedupe(refCacheKey, 10_000, async () => {
    const slippageDec = (Math.max(1, slipVal) / 10000).toFixed(4);
    const smartRouterUrl = deps.smartRouterUrl || REF_SMART_ROUTER_URL;
    const url = `${smartRouterUrl}?amountIn=${encodeURIComponent(amtStr)}&tokenIn=${encodeURIComponent(inId)}&tokenOut=${encodeURIComponent(outId)}&pathDeep=3&slippage=${slippageDec}`;
    const fetchJson = deps.fetchJson;

    const knownPoolId = await resolveKnownOrApiRefV2PoolId(inId, outId, false, signal, deps);
    const hasDclPool = resolveNearDclPoolIds(inId, outId, deps.dclPools).length > 0;
    const stage1Ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const mergedSig = (stage1Ctrl && signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function')
      ? AbortSignal.any([signal, stage1Ctrl.signal])
      : (stage1Ctrl ? stage1Ctrl.signal : signal);
    let onExtAbort: (() => void) | null = null;
    if (stage1Ctrl && signal && (!mergedSig || mergedSig === stage1Ctrl.signal)) {
      if (signal.aborted) stage1Ctrl.abort();
      else {
        onExtAbort = () => stage1Ctrl.abort();
        signal.addEventListener('abort', onExtAbort, { once: true });
      }
    }

    try {
      const smartRouterPromise = typeof fetchJson === 'function'
        ? fetchJson(url, { signal: mergedSig }, 5000).catch(() => null)
        : Promise.resolve(null);
      const directKnownPromise = knownPoolId !== null
        ? quoteDirectRefV2SingleHop({
          poolId: knownPoolId, tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal: mergedSig, deps
        }).catch(() => null)
        : Promise.resolve(null);
      const dclStage1Promise = hasDclPool
        ? quoteNearDclPoolSwap({
          tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal: mergedSig, deps
        }).catch(() => null)
        : Promise.resolve(null);

      const parseRouter = (data: unknown) => parseSmartRouterQuote(data as SmartRouterPayload | null, { inId, outId, amtStr });
      const race: NonNullable<NearRefDexQuoteDeps['raceWithGraceWindow']> = typeof deps.raceWithGraceWindow === 'function'
        ? deps.raceWithGraceWindow
        : (promises) => Promise.allSettled(promises);
      const [srRace, dirRace, dclRace] = await race(
        [smartRouterPromise, directKnownPromise, dclStage1Promise],
        (v) => Boolean(v && (((v as NearDexQuote).ok && (v as NearDexQuote).amountOut) || parseRouter(v))),
        1500,
        5500,
        stage1Ctrl
      );

      const srData = srRace && srRace.status === 'fulfilled' ? srRace.value as SmartRouterPayload : null;
      const smartRouterBest = parseRouter(srData);
      const directKnownRes = dirRace && dirRace.status === 'fulfilled' ? dirRace.value : null;
      const dclStage1Res = dclRace && dclRace.status === 'fulfilled' ? dclRace.value : null;

      // Stage 1 fast-path：任一来源给出有效路由就取最高，跳过逐级回退。
      const stage1Candidates = [smartRouterBest as NearDexQuote, directKnownRes as NearDexQuote, dclStage1Res as NearDexQuote].filter((c) => c && c.ok && c.amountOut);
      if (stage1Candidates.length > 0) {
        stage1Candidates.sort((a, b) => {
          const x = BigInt(a.amountOut as string);
          const y = BigInt(b.amountOut as string);
          return y > x ? 1 : (y < x ? -1 : 0);
        });
        return { serviceFeeBps: 0, ...stage1Candidates[0] };
      }

      // SmartRouter 失败后的回退：动态池 + 2-hop + 3-hop + DCL。
      const refCandidates = [...stage1Candidates];

      if (knownPoolId === null && !(signal && signal.aborted)) {
        const apiPoolId = await resolveKnownOrApiRefV2PoolId(inId, outId, true, signal, deps);
        if (apiPoolId !== null) {
          const dynRes = await quoteDirectRefV2SingleHop({
            poolId: apiPoolId, tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal, deps
          }).catch(() => null);
          if (dynRes) refCandidates.push(dynRes);
        }
      }

      const hubs: readonly string[] = Array.isArray(deps.hubs) && deps.hubs.length > 0 ? deps.hubs : REF_HUB_TOKENS;
      const twoHopResults = (signal && signal.aborted)
        ? []
        : await Promise.all(hubs.map(async (mid) => {
          if (mid === inId || mid === outId) return null;
          try {
            const [pid1, pid2] = await Promise.all([
              resolveKnownOrApiRefV2PoolId(inId, mid, true, signal, deps),
              resolveKnownOrApiRefV2PoolId(mid, outId, true, signal, deps)
            ]);
            if (pid1 === null || pid2 === null) return null;
            const hop1 = await quoteDirectRefV2SingleHop({
              poolId: pid1, tokenIn: inId, tokenOut: mid, amountRaw: amtStr, slippageBps: slipVal, signal, deps
            });
            if (!hop1) return null;
            const hop2 = await quoteDirectRefV2SingleHop({
              poolId: pid2, tokenIn: mid, tokenOut: outId, amountRaw: hop1.amountOut, slippageBps: slipVal, signal, deps
            });
            if (!hop2) return null;
            const actions = [
              { pool_id: Number(pid1), token_in: inId, token_out: mid, amount_in: amtStr, min_amount_out: '0' },
              { pool_id: Number(pid2), token_in: mid, token_out: outId, min_amount_out: hop2.minAmountOut }
            ];
            return {
              ok: true,
              label: `Ref Finance V2 (#${pid1}➔#${pid2})`,
              routeSource: 'Ref Finance',
              contractId: REF_FINANCE_CONTRACT,
              tokenIn: inId,
              tokenOut: outId,
              amountIn: amtStr,
              amountOut: hop2.amountOut,
              minAmountOut: hop2.minAmountOut,
              actions,
              routeData: { direct2Hop: [pid1, pid2], actions, amount_out: hop2.amountOut },
              error: null
            };
          } catch (_) {
            return null;
          }
        }));
      twoHopResults.forEach((r) => { if (r) refCandidates.push(r); });

      // 3-hop 只走已知池（如 PRL -> USDC -> RHEA -> oRHEA），由 Ref 原子执行多条 action。
      const threeHopJobs = [];
      if (!(signal && signal.aborted)) {
        for (const h1 of hubs) {
          for (const h2 of hubs) {
            if (h1 === h2 || h1 === inId || h1 === outId || h2 === inId || h2 === outId) continue;
            threeHopJobs.push((async () => {
              try {
                const [p1, p2, p3] = await Promise.all([
                  resolveKnownOrApiRefV2PoolId(inId, h1, false, signal, deps),
                  resolveKnownOrApiRefV2PoolId(h1, h2, false, signal, deps),
                  resolveKnownOrApiRefV2PoolId(h2, outId, false, signal, deps)
                ]);
                if (p1 === null || p2 === null || p3 === null) return null;
                const q1 = await quoteDirectRefV2SingleHop({
                  poolId: p1, tokenIn: inId, tokenOut: h1, amountRaw: amtStr, slippageBps: slipVal, signal, deps
                });
                if (!q1) return null;
                const q2 = await quoteDirectRefV2SingleHop({
                  poolId: p2, tokenIn: h1, tokenOut: h2, amountRaw: q1.amountOut, slippageBps: slipVal, signal, deps
                });
                if (!q2) return null;
                const q3 = await quoteDirectRefV2SingleHop({
                  poolId: p3, tokenIn: h2, tokenOut: outId, amountRaw: q2.amountOut, slippageBps: slipVal, signal, deps
                });
                if (!q3) return null;
                const actions = [
                  { pool_id: Number(p1), token_in: inId, token_out: h1, amount_in: amtStr, min_amount_out: '0' },
                  { pool_id: Number(p2), token_in: h1, token_out: h2, min_amount_out: '0' },
                  { pool_id: Number(p3), token_in: h2, token_out: outId, min_amount_out: q3.minAmountOut }
                ];
                return {
                  ok: true,
                  label: `Ref Finance V2 (#${p1}➔#${p2}➔#${p3})`,
                  routeSource: 'Ref Finance',
                  contractId: REF_FINANCE_CONTRACT,
                  tokenIn: inId,
                  tokenOut: outId,
                  amountIn: amtStr,
                  amountOut: q3.amountOut,
                  minAmountOut: q3.minAmountOut,
                  actions,
                  routeData: { direct3Hop: [p1, p2, p3], actions, amount_out: q3.amountOut },
                  error: null
                };
              } catch (_) {
                return null;
              }
            })());
          }
        }
      }
      (await Promise.all(threeHopJobs)).forEach((r) => { if (r) refCandidates.push(r); });

      if (refCandidates.length > 0) {
        refCandidates.sort((a, b) => {
          const x = BigInt(a.amountOut as string);
          const y = BigInt(b.amountOut as string);
          return y > x ? 1 : (y < x ? -1 : 0);
        });
        return { serviceFeeBps: 0, ...refCandidates[0] };
      }
      if (hasDclPool) {
        const dclFallback = await quoteNearDclPoolSwap({
          tokenIn: inId, tokenOut: outId, amountRaw: amtStr, slippageBps: slipVal, signal, deps
        }).catch(() => null);
        if (dclFallback && dclFallback.ok) return dclFallback;
      }

      const fallbackZh = '暂无可用流动性路径，请稍后重试';
      const fallbackEn = 'No liquidity route found. Please try again.';
      return {
        ok: false,
        label: 'Ref Finance',
        amountOut: null,
        actions: [],
        routeData: null,
        error: typeof deps.toUserFriendlyError === 'function'
          ? deps.toUserFriendlyError(srData && srData.result_message, fallbackZh, fallbackEn)
          : (srData && srData.result_message ? String(srData.result_message) : sayRefDex(translate, fallbackZh, fallbackEn))
      };
    } finally {
      if (signal && onExtAbort) {
        try { signal.removeEventListener('abort', onExtAbort); } catch (_) {}
      }
    }
  });
}
