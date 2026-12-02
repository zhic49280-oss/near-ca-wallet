// Domain 层 · 旧分片 src/parts/near-intents/070 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as smartHubDomainModule from './smart-hub.mjs';

export function createIntentsSmartHubHost(opts, peers) {
  const { rt } = opts || {};
  const { _quoteCache, _quoteInFlight, requireNearIntentsClient, getContractsHelper, t, fromBaseUnits, resolveTokenDecimals } = rt;
  const resolveOneClickAssetId = (...args) => peers.resolveOneClickAssetId(...args);
  const quoteRawOneClick = (...args) => peers.quoteRawOneClick(...args);
  const safeRaceWithGraceWindow = (...args) => peers.safeRaceWithGraceWindow(...args);
  const _execQuoteCrossChainWithDexRelay = (...args) => peers._execQuoteCrossChainWithDexRelay(...args);
  const quoteCrossChainWithDexRelayLegacy = (...args) => peers.quoteCrossChainWithDexRelayLegacy(...args);
    // ==================== Smart Hub Router 薄 delegate ====================
    // 路径选择/排序在 src/domain/swap/smart-hub.mjs；网络编排与缓存去重在 src/domain/swap/intents-smarthub-client.mjs。
    let _smartHubDomainCache;
    const _smartHubDomainWarned = {};
    function getSmartHubDomain() {
      if (_smartHubDomainCache) return _smartHubDomainCache;
      const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
      if (fw && typeof fw.rankHubCandidates === 'function') return (_smartHubDomainCache = fw);
      const mod = smartHubDomainModule;
      return mod && typeof mod.rankHubCandidates === 'function' ? (_smartHubDomainCache = mod) : null;
    }
    function requireSmartHubDomain(feature) {
      const mod = getSmartHubDomain();
      if (mod) return mod;
      if (!_smartHubDomainWarned[feature]) {
        _smartHubDomainWarned[feature] = true;
        console.warn(`[smart-hub] Domain ${feature} unavailable; smart hub route fails explicitly`);
      }
      throw new Error(t('智能路由模块不可用', 'Smart hub module unavailable'));
    }

    function quoteSmartHubRoute(params = {}) {
      let smartHubDomain = null;
      try { smartHubDomain = requireSmartHubDomain('quoteSmartHubRoute'); } catch (err) {
        return Promise.resolve({ ok: false, error: err && err.message ? err.message : t('智能路由模块不可用', 'Smart hub module unavailable') });
      }
      return requireNearIntentsClient('quoteSmartHubRouteClient', './domain/swap/intents-smarthub-client.mjs').quoteSmartHubRouteClient(params, {
        smartHubDomain,
        contracts: getContractsHelper(),
        resolveOneClickAssetId,
        resolveTokenDecimals,
        fromBaseUnits,
        quoteRawOneClick,
        safeRaceWithGraceWindow,
        translate: t
      });
    }

    function quoteCrossChainWithDexRelay(params = {}) {
      return requireNearIntentsClient('quoteCrossChainWithDexRelayCached', './domain/swap/intents-smarthub-client.mjs').quoteCrossChainWithDexRelayCached(params, {
        quoteCache: _quoteCache,
        quoteInFlight: _quoteInFlight,
        execQuote: _execQuoteCrossChainWithDexRelay,
        legacyQuote: quoteCrossChainWithDexRelayLegacy,
        translate: t
      });
    }
  return { _smartHubDomainWarned, getSmartHubDomain, requireSmartHubDomain, quoteSmartHubRoute, quoteCrossChainWithDexRelay };
}
