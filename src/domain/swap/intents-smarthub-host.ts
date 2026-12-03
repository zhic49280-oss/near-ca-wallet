// Domain 层 · 旧分片 src/parts/near-intents/070 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as smartHubDomainModule from './smart-hub.mjs';
import type { HostBag, HostFn } from './intents-host-types.ts';

/** Smart Hub Domain 命名空间（成员按运行期真实形状收窄）。 */
type SmartHubDomainBag = Record<string, HostFn>;

export function createIntentsSmartHubHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { _quoteCache, _quoteInFlight, requireNearIntentsClient, getContractsHelper, t, fromBaseUnits, resolveTokenDecimals } = rt;
  const resolveOneClickAssetId = (...args: unknown[]) => peers.resolveOneClickAssetId(...args);
  const quoteRawOneClick = (...args: unknown[]) => peers.quoteRawOneClick(...args);
  const safeRaceWithGraceWindow = (...args: unknown[]) => peers.safeRaceWithGraceWindow(...args);
  const _execQuoteCrossChainWithDexRelay = (...args: unknown[]) => peers._execQuoteCrossChainWithDexRelay(...args);
  const quoteCrossChainWithDexRelayLegacy = (...args: unknown[]) => peers.quoteCrossChainWithDexRelayLegacy(...args);
    // ==================== Smart Hub Router 薄 delegate ====================
    // 路径选择/排序在 src/domain/swap/smart-hub.mjs；网络编排与缓存去重在 src/domain/swap/intents-smarthub-client.ts。
    let _smartHubDomainCache: SmartHubDomainBag | null | undefined;
    const _smartHubDomainWarned: Record<string, unknown> = {};
    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;
    function getSmartHubDomain(): SmartHubDomainBag | null {
      if (_smartHubDomainCache) return _smartHubDomainCache;
      const mod = smartHubDomainModule as unknown as SmartHubDomainBag;
      return mod && typeof mod.rankHubCandidates === 'function' ? (_smartHubDomainCache = mod) : null;
    }
    function requireSmartHubDomain(feature: string) {
      const mod = getSmartHubDomain();
      if (mod) return mod;
      if (!_smartHubDomainWarned[feature]) {
        _smartHubDomainWarned[feature] = true;
        console.warn(`[smart-hub] Domain ${feature} unavailable; smart hub route fails explicitly`);
      }
      throw new Error(t('智能路由模块不可用', 'Smart hub module unavailable') as string);
    }

    function quoteSmartHubRoute(params: Record<string, unknown> = {}) {
      let smartHubDomain = null;
      try { smartHubDomain = requireSmartHubDomain('quoteSmartHubRoute'); } catch (err) {
        return Promise.resolve({ ok: false, error: err && (err as { message?: unknown }).message ? (err as { message?: unknown }).message : t('智能路由模块不可用', 'Smart hub module unavailable') });
      }
      return requireClient('quoteSmartHubRouteClient', './domain/swap/intents-smarthub-client.ts').quoteSmartHubRouteClient(params, {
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

    function quoteCrossChainWithDexRelay(params: Record<string, unknown> = {}) {
      return requireClient('quoteCrossChainWithDexRelayCached', './domain/swap/intents-smarthub-client.ts').quoteCrossChainWithDexRelayCached(params, {
        quoteCache: _quoteCache,
        quoteInFlight: _quoteInFlight,
        execQuote: _execQuoteCrossChainWithDexRelay,
        legacyQuote: quoteCrossChainWithDexRelayLegacy,
        translate: t
      });
    }
  return { _smartHubDomainWarned, getSmartHubDomain, requireSmartHubDomain, quoteSmartHubRoute, quoteCrossChainWithDexRelay };
}
