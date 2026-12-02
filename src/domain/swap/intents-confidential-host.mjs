// Domain 层 · 旧分片 src/parts/near-intents/045 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as confidentialDomainModule from './confidential.mjs';
import * as nearConfidentialChainsModule from '../../chains/near/confidential.mjs';

export function createIntentsConfidentialHost(opts, peers) {
  const { rt } = opts || {};
  const { DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, requireNearIntentsClient, getCryptoEngine, t, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals } = rt;
  const resolveOneClickAssetId = (...args) => peers.resolveOneClickAssetId(...args);
    // ==================== near.com Confidential Intents (1CS) 薄 delegate ====================
    // 编排客户端在 src/domain/swap/intents-confidential-client.mjs；纯逻辑在 domain/swap/confidential.mjs；
    // 链与意图校验/签名在 src/chains/near/confidential.mjs。本片只保留端口注入与薄转发。
    let _nearcomConfidentialDomain;
    let _nearcomConfidentialChains;
    let _nearcomClientInstance = null;
    const _nearcomConfidentialWarned = {};

    function warnNearcomConfidentialFallback(feature) {
      if (_nearcomConfidentialWarned[feature]) return;
      _nearcomConfidentialWarned[feature] = true;
      console.warn(`[confidential] Domain/Chains ${feature} unavailable; confidential route fails explicitly`);
    }

    function getNearcomConfidentialDomain() {
      if (_nearcomConfidentialDomain) return _nearcomConfidentialDomain;
      const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
      if (fw && typeof fw.buildConfidentialSwapQuoteBody === 'function') return (_nearcomConfidentialDomain = fw);
      const mod = confidentialDomainModule;
      return mod && typeof mod.buildConfidentialSwapQuoteBody === 'function' ? (_nearcomConfidentialDomain = mod) : null;
    }

    function getNearcomConfidentialChains() {
      if (_nearcomConfidentialChains) return _nearcomConfidentialChains;
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearConfidential) || null;
      const mod = bridge || nearConfidentialChainsModule;
      return mod && typeof mod.signConfidentialNep413Intent === 'function' ? (_nearcomConfidentialChains = mod) : null;
    }

    function requireNearcomConfidentialDomain(feature) {
      const mod = getNearcomConfidentialDomain();
      if (mod) return mod;
      warnNearcomConfidentialFallback(feature);
      throw new Error(t('机密路由模块不可用', 'Confidential route module unavailable'));
    }

    function requireNearcomConfidentialChains(feature) {
      const mod = getNearcomConfidentialChains();
      if (mod) return mod;
      warnNearcomConfidentialFallback(feature);
      throw new Error(t('机密意图签名模块不可用', 'Confidential intent module unavailable'));
    }

    function getConfidentialClient() {
      if (_nearcomClientInstance) return _nearcomClientInstance;
      const factory = requireNearIntentsClient('createNearcomConfidentialClient', './domain/swap/intents-confidential-client.mjs').createNearcomConfidentialClient;
      _nearcomClientInstance = factory({
        getDomain: () => requireNearcomConfidentialDomain('confidential'),
        getChains: () => requireNearcomConfidentialChains('confidential'),
        getCryptoEngine,
        fetchJson: fetchJsonWithTimeout,
        resolveOneClickAssetId,
        resolveTokenDecimals,
        fromBaseUnits,
        defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
        appFeeMinUsd: (typeof APP_FEE_CONFIG !== 'undefined' && APP_FEE_CONFIG.CONFIDENTIAL_MIN_FEE_USD) || 0.01,
        translate: t
      });
      return _nearcomClientInstance;
    }

    function authenticateNearcomConfidentialSession(walletOrParams = {}, opts = {}) {
      return getConfidentialClient().authenticateSession(walletOrParams, opts);
    }
    function fetchNearcomConfidentialBalances(wallet) {
      return getConfidentialClient().fetchBalances(wallet);
    }
    function quoteNearcomConfidentialSwap(params = {}) {
      return getConfidentialClient().quoteSwap(params);
    }
    function requestNearcomConfidentialDeposit(params = {}) {
      return getConfidentialClient().requestDeposit(params);
    }
    function fetchNearcomConfidentialDepositStatus(params = {}) {
      return getConfidentialClient().fetchDepositStatus(params);
    }
    function executeNearcomConfidentialSwapAndWithdraw(params = {}) {
      return getConfidentialClient().executeSwapAndWithdraw(params);
    }
  return { _nearcomClientInstance, _nearcomConfidentialWarned, warnNearcomConfidentialFallback, getNearcomConfidentialDomain, getNearcomConfidentialChains, requireNearcomConfidentialDomain, requireNearcomConfidentialChains, getConfidentialClient, authenticateNearcomConfidentialSession, fetchNearcomConfidentialBalances, quoteNearcomConfidentialSwap, requestNearcomConfidentialDeposit, fetchNearcomConfidentialDepositStatus, executeNearcomConfidentialSwapAndWithdraw };
}
