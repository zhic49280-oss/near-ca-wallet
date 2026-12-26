import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · NEAR 同链币对多池比价客户端（原 050-near-pair-swap 编排）。
// 纯编排：Ref V2 / Rhea CLMM (DCL) / PRL Composite / 1Click 并发竞速与缓存，网络与合约端口由调用方注入。

import * as nearPairDefault from './near-pair.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
import { extractNearTokenContract, isPrlAssetId } from './intents-constants.ts';

/** 比价 Domain 端口（near-pair 纯函数集合）。 */
interface NearPairDomainPort {
  normalizeNearPairSwapRequest(args: unknown): { tokenInContract?: unknown; tokenOutContract?: unknown; amtStr?: unknown; outDecimals?: unknown };
  normalizeNearPairQuote(args: unknown): { payload?: unknown; [field: string]: unknown } | null;
  rankNearPairQuotes(cands: unknown[]): Array<{ payload: Record<string, unknown>; source?: unknown; [field: string]: unknown }>;
  pickBestNearPairQuote(args: unknown): {
    ok?: unknown;
    best?: { payload: Record<string, unknown>; source?: unknown; [field: string]: unknown };
    comparedRoutesCount?: number;
  };
  [field: string]: unknown;
}

/** 报价缓存端口（Map 语义，60 条上限）。 */
interface NearPairQuoteCachePort {
  get(key: string): { ts: number; fetchRef?: unknown; val?: Record<string, unknown> } | undefined;
  set(key: string, value: { ts: number; fetchRef: unknown; val: Record<string, unknown> }): unknown;
  delete(key: unknown): unknown;
  size: number;
  keys(): { next(): { value?: string } };
}

/** 注入端口集合。 */
interface QuoteBestNearPairPorts {
  pairDomain?: NearPairDomainPort | null;
  contracts?: { quoteNearRefFinanceSwap?: (args: Record<string, unknown>) => Promise<unknown>; [field: string]: unknown } | null;
  quoteCache?: NearPairQuoteCachePort | null;
  getFetchRef?: () => unknown;
  resolveTokenDecimals?: (assetId: unknown, hint?: string) => unknown;
  quoteRawOneClick: (args: Record<string, unknown>) => Promise<unknown>;
  quoteNearcomConfidentialSwap: (args: Record<string, unknown>) => Promise<unknown>;
  quoteRefSmartRouterPath: (args: Record<string, unknown>) => Promise<unknown>;
  quoteNearDclPoolSwap: (args: Record<string, unknown>) => Promise<unknown>;
  quoteCompositePrlSwap: (args: Record<string, unknown>) => Promise<unknown>;
  safeRaceWithGraceWindow: (
    promises: unknown[],
    graceMs: number,
    globalTimeoutMs: number,
    ctrl: AbortController | null
  ) => Promise<Array<PromiseSettledResult<Record<string, unknown> | null>>>;
  translate?: ((zh: string, en: string) => string) | null;
  [field: string]: unknown;
}

export function mergeAbortSignal(signal: AbortSignal | null | undefined): {
  ctrl: AbortController | null;
  mergedSignal: AbortSignal | null | undefined;
  cleanup: () => void;
} {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const mergedSignal = (ctrl && signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function')
    ? AbortSignal.any([signal, ctrl.signal])
    : (ctrl ? ctrl.signal : signal);
  let onExtAbort = null;
  if (ctrl && signal && (!mergedSignal || mergedSignal === ctrl.signal)) {
    if (signal.aborted) ctrl.abort();
    else {
      onExtAbort = () => ctrl.abort();
      signal.addEventListener('abort', onExtAbort, { once: true });
    }
  }
  const cleanup = () => {
    if (signal && onExtAbort) {
      try { signal.removeEventListener('abort', onExtAbort); } catch (_) {}
    }
  };
  return { ctrl, mergedSignal, cleanup };
}

/** 报价入参（币种与金额原样透传，不做本地换算）。 */
interface QuoteBestNearPairParams {
  fromToken: Record<string, unknown>;
  toToken: Record<string, unknown>;
  amountRaw?: unknown;
  slippageBps?: unknown;
  recipient?: unknown;
  nearAccountId?: unknown;
  requireThirdPartyRecipient?: unknown;
  signal?: unknown;
  nearPrivateSeedHex?: unknown;
  nearPublicKey?: unknown;
  nearImplicitAddress?: unknown;
  [field: string]: unknown;
}

export async function quoteBestNearPairSwapClient(params: QuoteBestNearPairParams = {} as QuoteBestNearPairParams, ports: QuoteBestNearPairPorts = {} as QuoteBestNearPairPorts) {
  const {
    fromToken,
    toToken,
    amountRaw,
    slippageBps = DEFAULT_SLIPPAGE_BPS,
    recipient,
    nearAccountId,
    requireThirdPartyRecipient = false,
    signal = null
  } = params;
  const {
    pairDomain = nearPairDefault,
    contracts = null,
    quoteCache = null,
    getFetchRef = () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
    resolveTokenDecimals,
    quoteRawOneClick,
    quoteNearcomConfidentialSwap,
    quoteRefSmartRouterPath,
    quoteNearDclPoolSwap,
    quoteCompositePrlSwap,
    safeRaceWithGraceWindow,
    translate
  } = ports;
  const t: (zh: string, en: string) => string = translate || ((_zh: string, en: string) => en);

  if (!pairDomain) {
    return {
      ok: false,
      error: t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app'),
      comparedRoutesCount: 0
    };
  }

  const nearAcct = nearAccountId || recipient;
  const normalized = pairDomain.normalizeNearPairSwapRequest({
    fromToken,
    toToken,
    amountRaw,
    slippageBps,
    resolveDecimals: resolveTokenDecimals,
    extractContract: extractNearTokenContract
  });
  const { tokenInContract, tokenOutContract, amtStr, outDecimals: outDec } = normalized;

  const curFetch = getFetchRef();
  const cacheKey = `near|${tokenInContract}|${tokenOutContract}|${amtStr}|${slippageBps}|${nearAcct || ''}|${requireThirdPartyRecipient ? `3p:${String(recipient || '')}` : 'any'}`;
  const hit = quoteCache ? quoteCache.get(cacheKey) : null;
  if (hit && hit.fetchRef === curFetch && Date.now() - hit.ts < 10_000) return { ...hit.val };

  const storeCache = (val: Record<string, unknown>) => {
    if (!quoteCache) return;
    quoteCache.set(cacheKey, { ts: Date.now(), fetchRef: curFetch, val });
    if (quoteCache.size > 60) quoteCache.delete(quoteCache.keys().next().value);
  };

  if (requireThirdPartyRecipient) {
    const hasConfCreds = Boolean(params && params.nearPrivateSeedHex && params.nearPublicKey);
    const [ocVal, confVal] = (await Promise.all([
      quoteRawOneClick({
        originAsset: fromToken.assetId,
        destinationAsset: toToken.assetId,
        amountRaw: amtStr,
        slippageBps,
        recipient: recipient || nearAcct,
        refundTo: nearAcct,
        nearAccountId: nearAcct,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: true,
        signal
      }).catch(() => null),
      hasConfCreds
        ? quoteNearcomConfidentialSwap({
            fromToken,
            toToken,
            amountRaw: amtStr,
            slippageBps,
            nearPrivateSeedHex: params.nearPrivateSeedHex,
            nearPublicKey: params.nearPublicKey,
            nearImplicitAddress: params.nearImplicitAddress,
            nearAccountId: nearAcct,
            dry: true,
            signal
          }).catch(() => null)
        : Promise.resolve(null)
    ])) as [Record<string, unknown> | null, Record<string, unknown> | null];
    const cands = [];
    const ocCandidate = pairDomain.normalizeNearPairQuote({
      source: '1Click Solver',
      outDecimals: outDec,
      defaultFeeBps: PLATFORM_FEE_BPS,
      quote: ocVal && {
        ...ocVal,
        routeSource: 'NEAR_INTENTS_1CLICK',
        bestSource: '1Click Solver',
        comparedRoutesCount: 1,
        comparedPools: 1,
        routeLabel: t('1Click 直连 (第三方收款)', '1Click Direct (Custom Recipient)')
      }
    });
    if (ocCandidate) cands.push(ocCandidate);
    const confCandidate = pairDomain.normalizeNearPairQuote({ source: 'nearcom', quote: confVal, outDecimals: outDec });
    if (confCandidate) cands.push(confCandidate);
    if (cands.length > 0) {
      const best = pairDomain.rankNearPairQuotes(cands)[0].payload;
      storeCache(best);
      return best;
    }
    return {
      ok: false,
      error: t('该币对暂不支持自定义第三方收款地址，请改回本人地址', 'Custom recipient is unavailable for this pair; use your own address'),
      comparedRoutesCount: 0
    };
  }

  const { ctrl, mergedSignal, cleanup } = mergeAbortSignal(signal as AbortSignal | null | undefined);
  try {
    const refPromise = (contracts && typeof contracts.quoteNearRefFinanceSwap === 'function')
      ? contracts.quoteNearRefFinanceSwap({ tokenIn: tokenInContract, tokenOut: tokenOutContract, amountRaw: amtStr, slippageBps, signal: mergedSignal }).catch(() => null)
      : quoteRefSmartRouterPath({ tokenIn: tokenInContract, tokenOut: tokenOutContract, amountRaw: amtStr, slippageBps, signal: mergedSignal }).catch(() => null);

    const dclPromise = quoteNearDclPoolSwap({ tokenIn: tokenInContract, tokenOut: tokenOutContract, amountRaw: amtStr, slippageBps, signal: mergedSignal }).catch(() => null);

    const compositePrlPromise = (isPrlAssetId(fromToken.assetId) !== isPrlAssetId(toToken.assetId))
      ? quoteCompositePrlSwap({
          originAsset: fromToken.assetId,
          destinationAsset: toToken.assetId,
          amountRaw: amtStr,
          slippageBps,
          recipient: nearAcct,
          refundTo: nearAcct,
          nearAccountId: nearAcct,
          signal: mergedSignal
        }).catch(() => null)
      : Promise.resolve(null);

    const oneClickPromise = quoteRawOneClick({
      originAsset: fromToken.assetId,
      destinationAsset: toToken.assetId,
      amountRaw: amtStr,
      slippageBps,
      recipient: nearAcct,
      refundTo: nearAcct,
      nearAccountId: nearAcct,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry: true,
      signal: mergedSignal
    }).catch(() => null);

    const [rRes, dRes, cRes, oRes] = await safeRaceWithGraceWindow(
      [refPromise, dclPromise, compositePrlPromise, oneClickPromise],
      2400,
      7500,
      ctrl
    );

    const refVal = rRes && rRes.status === 'fulfilled' ? rRes.value : null;
    const dclVal = dRes && dRes.status === 'fulfilled' ? dRes.value : null;
    const compVal = cRes && cRes.status === 'fulfilled' ? cRes.value : null;
    const ocVal = oRes && oRes.status === 'fulfilled' ? oRes.value : null;

    const selection = pairDomain.pickBestNearPairQuote({
      outDecimals: outDec,
      entries: [
        { source: 'Ref Finance V2', quote: refVal && refVal.ok && !refVal.isDcl ? refVal : null, defaultFeeBps: PLATFORM_FEE_BPS },
        { source: 'Rhea CLMM (dclv2)', quote: dclVal && dclVal.ok ? dclVal : (refVal && refVal.ok && refVal.isDcl ? refVal : null), defaultFeeBps: PLATFORM_FEE_BPS },
        { source: (compVal && compVal.bestSource) || 'Ref + Composite', quote: compVal, defaultFeeBps: (compVal && compVal.serviceFeeBps) || 0 },
        { source: '1Click Solver', quote: ocVal && { ...ocVal, routeSource: 'NEAR_INTENTS_1CLICK' }, defaultFeeBps: PLATFORM_FEE_BPS }
      ]
    });

    if (!selection.ok) {
      const errMsg = (compVal && compVal.error) || (ocVal && ocVal.error) || (refVal && refVal.error) || t('暂无 NEAR 流动性报价', 'No NEAR quote available');
      return { ok: false, error: errMsg, comparedRoutesCount: 0 };
    }

    const best = selection.best as { payload: Record<string, unknown>; source?: unknown };
    const comparedRoutesCount = selection.comparedRoutesCount as number;
    const routeLabel = comparedRoutesCount > 1
      ? `⚡ ${t('最优', 'Best')}: ${best.source} (${t(`比价 ${comparedRoutesCount} 池`, `${comparedRoutesCount} pools`)})`
      : best.source;

    const out = {
      ...best.payload,
      ok: true,
      bestSource: best.source,
      comparedRoutesCount,
      comparedPools: comparedRoutesCount,
      routeLabel
    };
    storeCache(out);
    return out;
  } finally {
    cleanup();
  }
}
