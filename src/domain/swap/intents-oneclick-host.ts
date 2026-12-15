// Domain 层 · 旧分片 src/parts/near-intents/040 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as relayExecDomainModule from './relay-exec.ts';
import type { HostBag, HostFn } from './intents-host-types.ts';

/** relay-exec Domain 命名空间（成员按运行期真实形状收窄）。 */
type RelayExecBag = Record<string, HostFn>;

export function createIntentsOneClickHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { getInfra, ONECLICK_API_URL, DEFAULT_REFERRAL_ACCOUNT, requireNearIntentsClient, getContractsHelper, t, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals } = rt;
  const { consts } = opts || {};
  const { NEAR_ASSET_DECIMALS } = consts || {};
  const quoteNearDclPoolSwap = (...args: unknown[]) => peers.quoteNearDclPoolSwap(...args);
  const quoteRefSmartRouterPath = (...args: unknown[]) => peers.quoteRefSmartRouterPath(...args);
  const resolveOneClickAssetId = (...args: unknown[]) => peers.resolveOneClickAssetId(...args);
    // 1Click 报价与 PRL 组合路由薄 delegate（唯一实现在 src/infra/oneclick.mjs 与 src/domain/swap/intents-oneclick-client.mjs）。
    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;
    const _oneClickDeduperState = { deduper: null };
    let _oneClickServiceCache: Record<string, HostFn> | null = null;
    let _oneClickInfraWarned = false;
    function warnOneClickInfraFallback() {
      if (_oneClickInfraWarned) return;
      _oneClickInfraWarned = true;
      console.warn('[oneclick] Infra 1Click service unavailable; quotes disabled');
    }
    function getOneClickService(): Record<string, HostFn> | null {
      if (_oneClickServiceCache) return _oneClickServiceCache;
      const infra = getInfra() as Record<string, HostFn> | null;
      if (!infra || typeof infra.createOneClickService !== 'function') return null;
      _oneClickServiceCache = (infra.createOneClickService as HostFn)({
        requestJson: (url: unknown, options: unknown, timeoutMs: unknown) => fetchJsonWithTimeout(url, options, timeoutMs),
        apiBaseUrl: ONECLICK_API_URL,
        resolveAssetId: (tokenOrAssetId: unknown, blockchainHint: unknown) => resolveOneClickAssetId(tokenOrAssetId, blockchainHint),
        defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
        fromBaseUnits: (raw: unknown, decimals: unknown) => fromBaseUnits(raw, decimals),
        resolveTokenDecimals: (assetId: unknown) => resolveTokenDecimals(assetId),
        fetchRef: () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
        now: () => Date.now()
      }) as Record<string, HostFn>;
      return _oneClickServiceCache;
    }

    let _oneClickRelayExecCache: RelayExecBag | null | undefined;
    let _relayExecWarned = false;
    function getOneClickRelayExecDomain(): RelayExecBag | null {
      if (_oneClickRelayExecCache !== undefined) return _oneClickRelayExecCache;
      const mod = relayExecDomainModule as unknown as RelayExecBag;
      if (mod && typeof mod.pickPreferredCompositeQuote === 'function') return (_oneClickRelayExecCache = mod);
      if (!_relayExecWarned) {
        _relayExecWarned = true;
        console.warn('[oneclick] Domain relay-exec unavailable; quote path fails explicitly');
      }
      return null;
    }

    function quoteRawOneClick(params: Record<string, unknown> = {}) {
      return requireClient('quoteRawOneClickClient', './domain/swap/intents-oneclick-client.mjs').quoteRawOneClickClient(params, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        translate: t
      });
    }

    function quoteCompositePrlSwap(params: Record<string, unknown> = {}) {
      return requireClient('quoteCompositePrlSwapClient', './domain/swap/intents-prl-client.ts').quoteCompositePrlSwapClient(params, {
        execDomain: getOneClickRelayExecDomain(),
        quoteRawOneClick,
        quoteRefSmartRouterPath,
        quoteNearDclPoolSwap,
        getContractsHelper,
        nearAssetDecimals: NEAR_ASSET_DECIMALS,
        resolveTokenDecimals,
        fromBaseUnits,
        translate: t
      });
    }

    function quoteIntentSwapOrWithdraw(params: Record<string, unknown> = {}) {
      return requireClient('quoteIntentSwapOrWithdrawClient', './domain/swap/intents-oneclick-client.mjs').quoteIntentSwapOrWithdrawClient(params, {
        execDomain: getOneClickRelayExecDomain(),
        quoteRawOneClick,
        quoteCompositePrl: quoteCompositePrlSwap,
        translate: t
      });
    }

    function fetchSwapOrderStatus(depositAddress: unknown) {
      return requireClient('fetchSwapOrderStatusClient', './domain/swap/intents-relay-publish.mjs').fetchSwapOrderStatusClient(depositAddress, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        translate: t
      });
    }

    function submitExternalDepositTxHash(params: Record<string, unknown> = {}) {
      return requireClient('submitExternalDepositTxHashClient', './domain/swap/intents-relay-publish.mjs').submitExternalDepositTxHashClient(params, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        deduperState: _oneClickDeduperState,
        translate: t
      });
    }
  return { NEAR_ASSET_DECIMALS, _oneClickServiceCache, _oneClickInfraWarned, warnOneClickInfraFallback, getOneClickService, _relayExecWarned, getOneClickRelayExecDomain, quoteRawOneClick, quoteCompositePrlSwap, quoteIntentSwapOrWithdraw, fetchSwapOrderStatus, submitExternalDepositTxHash };
}
