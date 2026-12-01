  function getContractsHelper() {
    if (root && root.NearCAContracts) return root.NearCAContracts;
    if (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) return globalThis.NearCAContracts;
    if (typeof window !== 'undefined' && window.NearCAContracts) return window.NearCAContracts;
    if (typeof require === 'function') {
      try {
        return require('./chain-contracts.js');
      } catch (_) {}
    }
    return null;
  }

  const SOL_NATIVE_WSOL = 'So11111111111111111111111111111111111111112';
  const SOL_1CLICK_ASSET_ID = 'nep141:sol.omft.near';
  const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  const EVM_NATIVE_1CLICK_MAP = {
    eth: 'nep141:eth.omft.near',
    base: 'nep141:base.omft.near',
    arb: 'nep141:arb.omft.near',
    bsc: 'nep141:bnb.omdep.near',
    pol: 'nep141:pol.omdep.near',
    avax: 'nep141:avax.omdep.near',
    op: 'nep245:v2_1.omni.hot.tg:10_11111111111111111111',
    hood: 'nep141:hood.omft.near'
  };

  // 币对请求归一与比价排序的唯一实现：src/domain/swap/near-pair.mjs；
  // 并发竞速的唯一实现：Infra 的 raceWithGraceWindow（本分片不再自带第二份竞速器）。
  function getNearPairDomain() {
    return getSharedImplementation('nearPair', './domain/swap/near-pair.mjs');
  }

  function getNearPairDomainUnavailable() {
    return {
      ok: false,
      error: t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app'),
      comparedRoutesCount: 0
    };
  }

  function getGraceWindowRace() {
    const infra = getInfra();
    return infra && typeof infra.raceWithGraceWindow === 'function' ? infra.raceWithGraceWindow : null;
  }

  /** 竞速器薄 delegate：唯一实现在 Infra（raceWithGraceWindow），旧层不再自带第二份竞速器。 */
  function safeRaceWithGraceWindow(promises, graceMs = 700, globalTimeoutMs = 6000, abortCtrl = null) {
    const race = getGraceWindowRace();
    const isValidQuote = (v) => Boolean(v && v.ok && v.amountOut && /^\d+$/.test(String(v.amountOut)) && BigInt(v.amountOut) > 0n);
    if (!race) return Promise.allSettled(promises);
    return race(promises, isValidQuote, graceMs, globalTimeoutMs, abortCtrl);
  }

  /**
   * Multi-pool best-price comparator for NEAR same-chain token pairs:
   * concurrently queries Ref V2 AMM, Rhea/Ref CLMM (dclv2 + PRL composite), and 1Click Solver.
   */
  async function quoteBestNearPairSwap({
    fromToken,
    toToken,
    amountRaw,
    slippageBps = 100,
    recipient,
    nearAccountId,
    requireThirdPartyRecipient = false,
    signal = null
  } = {}) {
    const pairDomain = getNearPairDomain();
    if (!pairDomain) return getNearPairDomainUnavailable();
    const contracts = getContractsHelper();
    const nearAcct = nearAccountId || recipient;
    const params = pairDomain.normalizeNearPairSwapRequest({
      fromToken,
      toToken,
      amountRaw,
      slippageBps,
      resolveDecimals: resolveTokenDecimals,
      extractContract: extractNearTokenContract
    });
    const { tokenInContract, tokenOutContract, amtStr, outDecimals: outDec } = params;

    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    const cacheKey = `near|${tokenInContract}|${tokenOutContract}|${amtStr}|${slippageBps}|${nearAcct || ''}|${requireThirdPartyRecipient ? `3p:${String(recipient || '')}` : 'any'}`;
    const hit = _quoteCache.get(cacheKey);
    if (hit && hit.fetchRef === curFetch && Date.now() - hit.ts < 10_000) return { ...hit.val };

    if (requireThirdPartyRecipient) {
      const hasConfCreds = Boolean(arguments[0] && arguments[0].nearPrivateSeedHex && arguments[0].nearPublicKey);
      const [ocVal, confVal] = await Promise.all([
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
              nearPrivateSeedHex: arguments[0].nearPrivateSeedHex,
              nearPublicKey: arguments[0].nearPublicKey,
              nearImplicitAddress: arguments[0].nearImplicitAddress,
              nearAccountId: nearAcct,
              dry: true,
              signal
            }).catch(() => null)
          : Promise.resolve(null)
      ]);
      const cands = [];
      const ocCandidate = pairDomain.normalizeNearPairQuote({
        source: '1Click Solver',
        outDecimals: outDec,
        defaultFeeBps: 25,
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
        _quoteCache.set(cacheKey, { ts: Date.now(), fetchRef: curFetch, val: best });
        if (_quoteCache.size > 60) _quoteCache.delete(_quoteCache.keys().next().value);
        return best;
      }
      return {
        ok: false,
        error: t('该币对暂不支持自定义第三方收款地址，请改回本人地址', 'Custom recipient is unavailable for this pair; use your own address'),
        comparedRoutesCount: 0
      };
    }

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
          { source: 'Ref Finance V2', quote: refVal && refVal.ok && !refVal.isDcl ? refVal : null, defaultFeeBps: 0 },
          { source: 'Rhea CLMM (dclv2)', quote: dclVal && dclVal.ok ? dclVal : (refVal && refVal.ok && refVal.isDcl ? refVal : null), defaultFeeBps: 0 },
          { source: (compVal && compVal.bestSource) || 'Ref + Composite', quote: compVal, defaultFeeBps: (compVal && compVal.serviceFeeBps) || 0 },
          { source: '1Click Solver', quote: ocVal && { ...ocVal, routeSource: 'NEAR_INTENTS_1CLICK' }, defaultFeeBps: 25 }
        ]
      });

      if (!selection.ok) {
        const errMsg = (compVal && compVal.error) || (ocVal && ocVal.error) || (refVal && refVal.error) || t('暂无 NEAR 流动性报价', 'No NEAR quote available');
        return { ok: false, error: errMsg, comparedRoutesCount: 0 };
      }

      const best = selection.best;
      const comparedRoutesCount = selection.comparedRoutesCount;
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
      _quoteCache.set(cacheKey, { ts: Date.now(), fetchRef: curFetch, val: out });
      if (_quoteCache.size > 60) _quoteCache.delete(_quoteCache.keys().next().value);
      return out;
    } finally {
      if (signal && onExtAbort) {
        try { signal.removeEventListener('abort', onExtAbort); } catch (_) {}
      }
    }
  }
