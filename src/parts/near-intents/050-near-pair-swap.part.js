  // NEAR 同链币对多池比价薄 delegate（唯一编排在 src/domain/swap/intents-near-pair-client.mjs）。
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

  function safeRaceWithGraceWindow(promises, graceMs = 700, globalTimeoutMs = 6000, abortCtrl = null) {
    const infra = getInfra();
    const race = infra && typeof infra.raceWithGraceWindow === 'function' ? infra.raceWithGraceWindow : null;
    const isValidQuote = (v) => Boolean(v && v.ok && v.amountOut && /^\d+$/.test(String(v.amountOut)) && BigInt(v.amountOut) > 0n);
    if (!race) return Promise.allSettled(promises);
    return race(promises, isValidQuote, graceMs, globalTimeoutMs, abortCtrl);
  }

  function quoteBestNearPairSwap(params = {}) {
    return requireNearIntentsClient('quoteBestNearPairSwapClient', './domain/swap/intents-near-pair-client.mjs').quoteBestNearPairSwapClient(params, {
      pairDomain: getSharedImplementation('nearPair', './domain/swap/near-pair.mjs'),
      contracts: getContractsHelper(),
      quoteCache: _quoteCache,
      resolveTokenDecimals,
      quoteRawOneClick,
      quoteNearcomConfidentialSwap,
      quoteRefSmartRouterPath,
      quoteNearDclPoolSwap,
      quoteCompositePrlSwap,
      safeRaceWithGraceWindow,
      translate: t
    });
  }
