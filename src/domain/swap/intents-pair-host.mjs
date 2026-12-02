// Domain 层 · 旧分片 src/parts/near-intents/050 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts 与全局桥，不 import UI/Domain/旧全局。

export function createIntentsPairHost(opts, peers) {
  const { rt } = opts || {};
  const { getInfra, getSharedImplementation, _quoteCache, requireNearIntentsClient, getContractsHelper, t, resolveTokenDecimals } = rt;
  const quoteNearDclPoolSwap = (...args) => peers.quoteNearDclPoolSwap(...args);
  const quoteRefSmartRouterPath = (...args) => peers.quoteRefSmartRouterPath(...args);
  const quoteRawOneClick = (...args) => peers.quoteRawOneClick(...args);
  const quoteCompositePrlSwap = (...args) => peers.quoteCompositePrlSwap(...args);
  const quoteNearcomConfidentialSwap = (...args) => peers.quoteNearcomConfidentialSwap(...args);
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
  return { SOL_NATIVE_WSOL, SOL_1CLICK_ASSET_ID, EVM_NATIVE_SENTINEL, EVM_NATIVE_1CLICK_MAP, safeRaceWithGraceWindow, quoteBestNearPairSwap };
}
