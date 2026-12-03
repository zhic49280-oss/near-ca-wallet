// Domain 层 · 旧分片 src/parts/near-intents/045 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 静态 import 与全局桥，不 import UI/旧全局。

import * as confidentialDomainModule from './confidential.ts';
import * as nearConfidentialChainsModule from '../../chains/near/confidential.mjs';
import type { HostBag, HostFn } from './intents-host-types.ts';

/** 机密 Domain / Chains / Client 命名空间（成员按运行期真实形状收窄）。 */
type ConfidentialBag = Record<string, HostFn>;

export function createIntentsConfidentialHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, requireNearIntentsClient, getCryptoEngine, t, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals } = rt;
  const resolveOneClickAssetId = (...args: unknown[]) => peers.resolveOneClickAssetId(...args);
    // ==================== near.com Confidential Intents (1CS) 薄 delegate ====================
    // 编排客户端在 src/domain/swap/intents-confidential-client.ts；纯逻辑在 domain/swap/confidential.ts；
    // 链与意图校验/签名在 src/chains/near/confidential.ts。本片只保留端口注入与薄转发。
    let _nearcomConfidentialDomain: ConfidentialBag | null | undefined;
    let _nearcomConfidentialChains: ConfidentialBag | null | undefined;
    let _nearcomClientInstance: ConfidentialBag | null = null;
    const _nearcomConfidentialWarned: Record<string, unknown> = {};
    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;

    function warnNearcomConfidentialFallback(feature: string): void {
      if (_nearcomConfidentialWarned[feature]) return;
      _nearcomConfidentialWarned[feature] = true;
      console.warn(`[confidential] Domain/Chains ${feature} unavailable; confidential route fails explicitly`);
    }

    function getNearcomConfidentialDomain(): ConfidentialBag | null {
      if (_nearcomConfidentialDomain) return _nearcomConfidentialDomain;
      const mod = confidentialDomainModule as unknown as ConfidentialBag;
      return mod && typeof mod.buildConfidentialSwapQuoteBody === 'function' ? (_nearcomConfidentialDomain = mod) : null;
    }

    function getNearcomConfidentialChains(): ConfidentialBag | null {
      if (_nearcomConfidentialChains) return _nearcomConfidentialChains;
      const mod = nearConfidentialChainsModule as unknown as ConfidentialBag;
      return mod && typeof mod.signConfidentialNep413Intent === 'function' ? (_nearcomConfidentialChains = mod) : null;
    }

    function requireNearcomConfidentialDomain(feature: string): ConfidentialBag {
      const mod = getNearcomConfidentialDomain();
      if (mod) return mod;
      warnNearcomConfidentialFallback(feature);
      throw new Error(t('机密路由模块不可用', 'Confidential route module unavailable') as string);
    }

    function requireNearcomConfidentialChains(feature: string): ConfidentialBag {
      const mod = getNearcomConfidentialChains();
      if (mod) return mod;
      warnNearcomConfidentialFallback(feature);
      throw new Error(t('机密意图签名模块不可用', 'Confidential intent module unavailable') as string);
    }

    function getConfidentialClient(): ConfidentialBag {
      if (_nearcomClientInstance) return _nearcomClientInstance;
      const factory = requireClient('createNearcomConfidentialClient', './domain/swap/intents-confidential-client.ts').createNearcomConfidentialClient as HostFn;
      _nearcomClientInstance = factory({
        getDomain: () => requireNearcomConfidentialDomain('confidential'),
        getChains: () => requireNearcomConfidentialChains('confidential'),
        getCryptoEngine,
        fetchJson: fetchJsonWithTimeout,
        resolveOneClickAssetId,
        resolveTokenDecimals,
        fromBaseUnits,
        defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
        appFeeMinUsd: (typeof APP_FEE_CONFIG !== 'undefined' && (APP_FEE_CONFIG as unknown as { CONFIDENTIAL_MIN_FEE_USD?: unknown }).CONFIDENTIAL_MIN_FEE_USD) || 0.01,
        translate: t
      }) as ConfidentialBag;
      return _nearcomClientInstance;
    }

    function authenticateNearcomConfidentialSession(walletOrParams: unknown = {}, opts: unknown = {}) {
      return getConfidentialClient().authenticateSession(walletOrParams, opts);
    }
    function fetchNearcomConfidentialBalances(wallet: unknown) {
      return getConfidentialClient().fetchBalances(wallet);
    }
    function quoteNearcomConfidentialSwap(params: Record<string, unknown> = {}) {
      return getConfidentialClient().quoteSwap(params);
    }
    function requestNearcomConfidentialDeposit(params: Record<string, unknown> = {}) {
      return getConfidentialClient().requestDeposit(params);
    }
    function fetchNearcomConfidentialDepositStatus(params: Record<string, unknown> = {}) {
      return getConfidentialClient().fetchDepositStatus(params);
    }
    function executeNearcomConfidentialSwapAndWithdraw(params: Record<string, unknown> = {}) {
      return getConfidentialClient().executeSwapAndWithdraw(params);
    }
  return { _nearcomClientInstance, _nearcomConfidentialWarned, warnNearcomConfidentialFallback, getNearcomConfidentialDomain, getNearcomConfidentialChains, requireNearcomConfidentialDomain, requireNearcomConfidentialChains, getConfidentialClient, authenticateNearcomConfidentialSession, fetchNearcomConfidentialBalances, quoteNearcomConfidentialSwap, requestNearcomConfidentialDeposit, fetchNearcomConfidentialDepositStatus, executeNearcomConfidentialSwapAndWithdraw };
}
