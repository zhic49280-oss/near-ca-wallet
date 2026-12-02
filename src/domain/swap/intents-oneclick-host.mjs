// Domain 层 · 旧分片 src/parts/near-intents/040 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as relayExecDomainModule from './relay-exec.mjs';

export function createIntentsOneClickHost(opts, peers) {
  const { rt } = opts || {};
  const { getInfra, ONECLICK_API_URL, DEFAULT_REFERRAL_ACCOUNT, requireNearIntentsClient, getContractsHelper, t, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals } = rt;
  const { consts } = opts || {};
  const { NEAR_ASSET_DECIMALS } = consts || {};
  const quoteNearDclPoolSwap = (...args) => peers.quoteNearDclPoolSwap(...args);
  const quoteRefSmartRouterPath = (...args) => peers.quoteRefSmartRouterPath(...args);
  const resolveOneClickAssetId = (...args) => peers.resolveOneClickAssetId(...args);
    // 1Click 报价与 PRL 组合路由薄 delegate（唯一实现在 src/infra/oneclick.mjs 与 src/domain/swap/intents-oneclick-client.mjs）。
    let _oneClickServiceCache = null;
    let _oneClickInfraWarned = false;
    function warnOneClickInfraFallback() {
      if (_oneClickInfraWarned) return;
      _oneClickInfraWarned = true;
      console.warn('[oneclick] Infra 1Click service unavailable; quotes disabled');
    }
    function getOneClickService() {
      if (_oneClickServiceCache) return _oneClickServiceCache;
      const infra = getInfra();
      if (!infra || typeof infra.createOneClickService !== 'function') return null;
      _oneClickServiceCache = infra.createOneClickService({
        requestJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options, timeoutMs),
        apiBaseUrl: ONECLICK_API_URL,
        resolveAssetId: (tokenOrAssetId, blockchainHint) => resolveOneClickAssetId(tokenOrAssetId, blockchainHint),
        defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
        fromBaseUnits: (raw, decimals) => fromBaseUnits(raw, decimals),
        resolveTokenDecimals: (assetId) => resolveTokenDecimals(assetId),
        fetchRef: () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
        now: () => Date.now()
      });
      return _oneClickServiceCache;
    }

    let _oneClickRelayExecCache;
    let _relayExecWarned = false;
    function getOneClickRelayExecDomain() {
      if (_oneClickRelayExecCache !== undefined) return _oneClickRelayExecCache;
      const mod = relayExecDomainModule;
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
      const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
      const host = [bridge, fw].find((m) => m && typeof m.pickPreferredCompositeQuote === 'function') || null;
      if (host) return (_oneClickRelayExecCache = mod ? Object.assign({}, mod, host) : host);
      if (mod && typeof mod.pickPreferredCompositeQuote === 'function') return (_oneClickRelayExecCache = mod);
      if (!_relayExecWarned) {
        _relayExecWarned = true;
        console.warn('[oneclick] Domain relay-exec unavailable; quote path fails explicitly');
      }
      return null;
    }

    function quoteRawOneClick(params = {}) {
      return requireNearIntentsClient('quoteRawOneClickClient', './domain/swap/intents-oneclick-client.mjs').quoteRawOneClickClient(params, {
        getOneClickService,
        warnUnavailable: warnOneClickInfraFallback,
        translate: t
      });
    }

    function quoteCompositePrlSwap(params = {}) {
      return requireNearIntentsClient('quoteCompositePrlSwapClient', './domain/swap/intents-prl-client.mjs').quoteCompositePrlSwapClient(params, {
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

    function quoteIntentSwapOrWithdraw(params = {}) {
      return requireNearIntentsClient('quoteIntentSwapOrWithdrawClient', './domain/swap/intents-oneclick-client.mjs').quoteIntentSwapOrWithdrawClient(params, {
        execDomain: getOneClickRelayExecDomain(),
        quoteRawOneClick,
        quoteCompositePrl: quoteCompositePrlSwap,
        translate: t
      });
    }
  return { NEAR_ASSET_DECIMALS, _oneClickServiceCache, _oneClickInfraWarned, warnOneClickInfraFallback, getOneClickService, _relayExecWarned, getOneClickRelayExecDomain, quoteRawOneClick, quoteCompositePrlSwap, quoteIntentSwapOrWithdraw };
}
