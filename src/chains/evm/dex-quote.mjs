// Chains 层 · EVM DEX 聚合报价（KyberSwap / ParaSwap / LI.FI / OpenOcean 竞速与冷却）。
// 依赖规则：只依赖同层 arc-usdc.mjs，不 import UI / Domain / 旧全局。
import { normalizeArcUsdcParams } from './arc-usdc.mjs';

export function isAggCoolingDown(cooldownStore, prov, fetchRef, now = () => Date.now()) {
  const entry = cooldownStore ? cooldownStore[prov] : null;
  if (!entry) return false;
  if (typeof entry === 'number') return entry > now();
  return entry.fetchRef === fetchRef && entry.until > now();
}

export function markAggCooldown(cooldownStore, prov, fetchRef, ms = 120_000, now = () => Date.now()) {
  if (!cooldownStore) return;
  cooldownStore[prov] = { until: now() + ms, fetchRef };
}

function buildEvmAggUrls({
  key,
  cfg,
  effSrc,
  effDest,
  effSrcDec,
  effDestDec,
  effAmtStr,
  slipNum,
  bps,
  feeReceiver,
  isArcMainnet,
  validFromAddr,
  aggCooldownStore,
  curFetch,
  fromBaseUnits,
  openOceanApiUrl,
  lifiApiUrl,
  now
}) {
  const cooling = (prov) => isAggCoolingDown(aggCooldownStore, prov, curFetch, now);
  const feeQueryKyber = bps > 0 && feeReceiver
    ? `&feeAmount=${bps}&isInBps=true&chargeFeeBy=currency_in&feeReceiver=${encodeURIComponent(feeReceiver)}`
    : '';
  const kyberUrl = cfg.kyber && !cooling(`kyber:${key}`)
    ? `https://aggregator-api.kyberswap.com/${cfg.kyber}/api/v1/routes?tokenIn=${encodeURIComponent(effSrc)}&tokenOut=${encodeURIComponent(effDest)}&amountIn=${encodeURIComponent(effAmtStr)}${feeQueryKyber}`
    : null;

  const feeQueryPara = bps > 0 && feeReceiver
    ? `&partner=pearlwallet&partnerAddress=${encodeURIComponent(feeReceiver)}&partnerFeeBps=${bps}`
    : '';
  const skipPara = cfg.chainId === 999 || cfg.chainId === 4663 || cfg.chainId === 5042 || cooling(`paraswap:${key}`);
  const paraUrl = !skipPara
    ? `https://api.paraswap.io/prices?srcToken=${encodeURIComponent(effSrc)}&destToken=${encodeURIComponent(effDest)}&amount=${encodeURIComponent(effAmtStr)}&srcDecimals=${effSrcDec}&destDecimals=${effDestDec}&network=${cfg.chainId}&side=SELL${feeQueryPara}`
    : null;

  const ooAmountHuman = fromBaseUnits(effAmtStr, effSrcDec);
  const ooSlippagePct = (slipNum / 100).toFixed(2);
  const ooUrl = cfg.openOcean && !cooling('openocean')
    ? `${openOceanApiUrl}/${cfg.openOcean}/quote?inTokenAddress=${encodeURIComponent(effSrc)}&outTokenAddress=${encodeURIComponent(effDest)}&amount=${encodeURIComponent(ooAmountHuman)}&slippage=${ooSlippagePct}`
    : null;

  const lifiSlip = (slipNum / 10000).toFixed(4);
  const lifiUrl = isArcMainnet && validFromAddr && !cooling(`lifi:${key}`)
    ? `${lifiApiUrl}/quote?fromChain=${cfg.chainId}&toChain=${cfg.chainId}&fromToken=${encodeURIComponent(effSrc)}&toToken=${encodeURIComponent(effDest)}&fromAmount=${encodeURIComponent(effAmtStr)}&fromAddress=${encodeURIComponent(validFromAddr)}&slippage=${lifiSlip}`
    : null;

  return { kyberUrl, paraUrl, ooUrl, lifiUrl };
}

function collectEvmQuoteCandidates({ kRes, pRes, lRes, scaleArcOut, effSrc, effDest, effAmtStr }) {
  const candidates = [];
  const kRoute =
    kRes && kRes.status === 'fulfilled' && kRes.value && kRes.value.code === 0 && kRes.value.data && kRes.value.data.routeSummary
      ? kRes.value.data.routeSummary
      : null;
  if (kRoute && kRoute.amountOut) {
    const scaledOut = scaleArcOut(kRoute.amountOut);
    candidates.push({
      routeSource: 'kyber',
      label: 'KyberSwap',
      outBig: scaledOut,
      amountOut: scaledOut.toString(),
      amountInUsd: kRoute.amountInUsd || null,
      amountOutUsd: kRoute.amountOutUsd || null,
      routeData: { ...kRoute, _arcNormSrc: effSrc, _arcNormDest: effDest, _arcNormAmtIn: effAmtStr }
    });
  }

  const pRoute =
    pRes && pRes.status === 'fulfilled' && pRes.value && pRes.value.priceRoute && pRes.value.priceRoute.destAmount
      ? pRes.value.priceRoute
      : null;
  if (pRoute && pRoute.destAmount) {
    candidates.push({
      routeSource: 'paraswap',
      label: 'ParaSwap',
      outBig: BigInt(pRoute.destAmount),
      amountOut: String(pRoute.destAmount),
      amountInUsd: pRoute.srcUSD || null,
      amountOutUsd: pRoute.destUSD || null,
      routeData: pRoute
    });
  }

  const lRoute =
    lRes && lRes.status === 'fulfilled' && lRes.value && lRes.value.estimate && lRes.value.estimate.toAmount
      ? lRes.value
      : null;
  if (lRoute && /^\d+$/.test(String(lRoute.estimate.toAmount)) && BigInt(lRoute.estimate.toAmount) > 0n) {
    const scaledOut = scaleArcOut(lRoute.estimate.toAmount);
    candidates.push({
      routeSource: 'lifi',
      label: 'LI.FI',
      outBig: scaledOut,
      amountOut: scaledOut.toString(),
      amountInUsd: lRoute.estimate.fromAmountUSD || null,
      amountOutUsd: lRoute.estimate.toAmountUSD || null,
      routeData: { ...lRoute, _arcNormSrc: effSrc, _arcNormDest: effDest, _arcNormAmtIn: effAmtStr }
    });
  }
  return candidates;
}

export async function quoteEvmDexSwapFlow({
  chainKey,
  srcToken,
  destToken,
  amountRaw,
  srcDecimals = 18,
  destDecimals = 18,
  slippageBps = 100,
  feeBps = 0,
  feeReceiver = '',
  fromAddress = '',
  signal = null,
  evmChains,
  aggCooldownStore,
  withQuoteCacheAndDedup,
  fetchJson,
  raceWithGraceWindow,
  fromBaseUnits,
  openOceanApiUrl = 'https://open-api.openocean.finance/v4',
  lifiApiUrl = 'https://li.quest/v1',
  translate,
  now = () => Date.now()
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  const key = String(chainKey || '').toLowerCase();
  const cfg = evmChains && evmChains[key];
  if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
  if (!srcToken || !destToken) throw new Error(t('缺少代币地址', 'Missing srcToken or destToken'));

  const amtStr = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
  if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
    throw new Error(t('兑换数量必须大于 0', 'amountRaw must be positive'));
  }

  const {
    isArcMainnet,
    effSrc,
    effDest,
    effSrcDec,
    effDestDec,
    effAmtStr,
    scaleArcOut
  } = normalizeArcUsdcParams({
    chainKey: key,
    chainId: cfg.chainId,
    srcToken,
    destToken,
    amountRaw: amtStr,
    srcDecimals,
    destDecimals
  });
  if (!/^\d+$/.test(effAmtStr) || BigInt(effAmtStr) <= 0n) {
    return {
      ok: false,
      routeSource: null,
      label: null,
      amountOut: null,
      amountOutFormatted: null,
      amountInUsd: null,
      amountOutUsd: null,
      routeData: null,
      comparedPools: 0,
      error: t('兑换数量过小', 'Amount too small')
    };
  }

  const bps = feeBps !== undefined && feeBps !== null && Number.isFinite(Number(feeBps)) ? Math.max(0, Math.round(Number(feeBps))) : 0;
  const validFromAddr = /^0x[0-9a-fA-F]{40}$/.test(String(fromAddress || '')) ? String(fromAddress).trim() : '';
  const slipNum = Number(slippageBps) || 100;
  const evmCacheKey = `evm:${key}:${effSrc.toLowerCase()}:${effDest.toLowerCase()}:${effAmtStr}:${slipNum}:${bps}:${validFromAddr.toLowerCase()}`;

  return withQuoteCacheAndDedup(evmCacheKey, 10_000, async () => {
    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    const { kyberUrl, paraUrl, ooUrl, lifiUrl } = buildEvmAggUrls({
      key,
      cfg,
      effSrc,
      effDest,
      effSrcDec,
      effDestDec,
      effAmtStr,
      slipNum,
      bps,
      feeReceiver,
      isArcMainnet,
      validFromAddr,
      aggCooldownStore,
      curFetch,
      fromBaseUnits,
      openOceanApiUrl,
      lifiApiUrl,
      now
    });

    const localCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const mergedSig = (localCtrl && signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function')
      ? AbortSignal.any([signal, localCtrl.signal])
      : (localCtrl ? localCtrl.signal : signal);
    let onExtAbort = null;
    if (localCtrl && signal && (!mergedSig || mergedSig === localCtrl.signal)) {
      if (signal.aborted) localCtrl.abort();
      else {
        onExtAbort = () => localCtrl.abort();
        signal.addEventListener('abort', onExtAbort, { once: true });
      }
    }

    const fetchAgg = (url, prov, timeout = 4500) => {
      if (!url) return Promise.resolve(null);
      const fetchOpts = { signal: mergedSig };
      if (url.includes('aggregator-api.kyberswap.com')) {
        fetchOpts.headers = { 'x-client-id': 'nexus-wallet' };
      }
      return fetchJson(url, fetchOpts, timeout).catch((err) => {
        if (!(localCtrl && localCtrl.signal.aborted) && err && (err.status === 403 || err.status === 429 || err.name === 'AbortError' || err.status >= 500)) {
          markAggCooldown(aggCooldownStore, prov, curFetch, err.status === 403 ? 10 * 60_000 : 120_000, now);
        }
        return null;
      });
    };

    try {
      const [kRes, pRes, lRes] = await raceWithGraceWindow(
        [
          fetchAgg(kyberUrl, `kyber:${key}`, 4500),
          fetchAgg(paraUrl, `paraswap:${key}`, 4500),
          fetchAgg(lifiUrl, `lifi:${key}`, 4500)
        ],
        (v) => Boolean(
          v && (
            (v.code === 0 && v.data && v.data.routeSummary && v.data.routeSummary.amountOut) ||
            (v.priceRoute && v.priceRoute.destAmount) ||
            (v.estimate && v.estimate.toAmount)
          )
        ),
        1200,
        5000,
        localCtrl
      );

      const candidates = collectEvmQuoteCandidates({ kRes, pRes, lRes, scaleArcOut, effSrc, effDest, effAmtStr });

      if (candidates.length === 0 && ooUrl) {
        const ooVal = await fetchJson(ooUrl, { signal }, 4000).catch((err) => {
          const msg = String((err && err.message) || '');
          const status = (err && Number(err.status)) || (/403|forbidden|cloudflare/i.test(msg) ? 403 : 0);
          if (status === 403 && err && !err.status) err.status = 403;
          if (status === 403 || status === 429 || (err && err.name === 'AbortError') || status >= 500) {
            markAggCooldown(aggCooldownStore, 'openocean', curFetch, status === 403 ? 10 * 60_000 : 120_000, now);
          }
          return null;
        });
        const ooRoute = ooVal && Number(ooVal.code) === 200 && ooVal.data && ooVal.data.outAmount ? ooVal.data : null;
        if (ooRoute && /^\d+$/.test(String(ooRoute.outAmount)) && BigInt(ooRoute.outAmount) > 0n) {
          const scaledOut = scaleArcOut(ooRoute.outAmount);
          candidates.push({
            routeSource: 'openocean',
            label: 'OpenOcean',
            outBig: scaledOut,
            amountOut: scaledOut.toString(),
            amountInUsd: null,
            amountOutUsd: null,
            routeData: { ...ooRoute, _arcNormSrc: effSrc, _arcNormDest: effDest, _arcNormAmtIn: effAmtStr }
          });
        }
      }

      if (candidates.length === 0) {
        return {
          ok: false,
          routeSource: null,
          label: null,
          amountOut: null,
          amountOutFormatted: null,
          amountInUsd: null,
          amountOutUsd: null,
          routeData: null,
          comparedPools: 0,
          error: t('暂无链上聚合报价', 'No DEX quote available')
        };
      }

      candidates.sort((a, b) => (b.outBig > a.outBig ? 1 : b.outBig < a.outBig ? -1 : 0));
      const best = candidates[0];
      const comparedPools = candidates.length;
      const routeLabel = comparedPools > 1
        ? `⚡ ${t('最优', 'Best')}: ${best.label} (${t(`比价 ${comparedPools} 池`, `${comparedPools} pools`)})`
        : best.label;
      return {
        ok: true,
        routeSource: best.routeSource,
        label: best.label,
        bestSource: best.label,
        comparedPools,
        routeLabel,
        amountOut: best.amountOut,
        amountOutFormatted: fromBaseUnits(best.amountOut, destDecimals),
        amountInUsd: best.amountInUsd,
        amountOutUsd: best.amountOutUsd,
        routeData: best.routeData,
        slippageBps,
        serviceFeeBps: bps,
        error: null
      };
    } finally {
      if (signal && onExtAbort) {
        try { signal.removeEventListener('abort', onExtAbort); } catch (_) {}
      }
    }
  });
}
