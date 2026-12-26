import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · 旧分片 src/parts/near-intents/030 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts 与全局桥，不 import UI/Domain/旧全局。

import type { HostBag, HostFn } from './intents-host-types.ts';

export function createIntentsRefDexHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { ONECLICK_API_URL, DEFAULT_REFERRAL_ACCOUNT, DEFAULT_TIMEOUT_MS, getSharedImplementation, lazilyDelegatedTable, requireNearIntentsClient, getTokenRegistry, t, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals, nearRpcQueryWithFallback } = rt;
  const { consts } = opts || {};
  const { NEAR_ASSET_DECIMALS, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, PRL_PEARL_ASSET_ID, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT, QTC_ORIGIN_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT, NEAR_USDC_ASSET_ID, NEAR_USDC_CONTRACT } = consts || {};
    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;
    const getShared = getSharedImplementation as unknown as (name: string, relPath: string) => Record<string, HostFn> | null;
    const rpcQuery = nearRpcQueryWithFallback as unknown as (body: unknown, timeoutMs: unknown, signal: unknown) => Promise<{ ok?: unknown; data?: unknown } | null>;

    // Ref/DCL/SmartRouter 薄 delegate（Chains/Domain）；存款地址与资产解析转至 Domain 客户端。
    const NEAR_DCL_POOLS = lazilyDelegatedTable(() => (getShared('nearRefDex', './chains/near/ref-dex.mjs') || {}).NEAR_DCL_POOLS);

    function nearRefDexDeps() {
      return {
        rpcPost: (body: unknown, timeoutMs: unknown, signal: unknown) => rpcQuery(body, timeoutMs || 5000, signal).then((resp) => (resp && resp.ok ? resp.data : null)),
        translate: t,
        dclContractId: DCL_CONTRACT_ID,
        dclPools: NEAR_DCL_POOLS,
        smartRouterUrl: REF_SMART_ROUTER_URL
      };
    }

    async function quoteNearDclPoolSwap({ tokenIn, tokenOut, amountRaw, slippageBps = DEFAULT_SLIPPAGE_BPS, signal = null }: { tokenIn?: unknown; tokenOut?: unknown; amountRaw?: unknown; slippageBps?: unknown; signal?: unknown } = {}) {
      const refDex = getShared('nearRefDex', './chains/near/ref-dex.mjs');
      if (!refDex) {
        return {
          ok: false, isDcl: true, dclContract: DCL_CONTRACT_ID, poolIds: [], amountOut: null, minAmountOut: '0',
          error: t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app')
        };
      }
      return refDex.quoteNearDclPoolSwap({ tokenIn, tokenOut, amountRaw, slippageBps, signal, deps: nearRefDexDeps() });
    }

    async function quoteRefSmartRouterPath({ tokenIn, tokenOut, amountRaw, slippageBps = DEFAULT_SLIPPAGE_BPS, signal = null }: { tokenIn?: unknown; tokenOut?: unknown; amountRaw?: unknown; slippageBps?: unknown; signal?: unknown } = {}) {
      const smartRouter = getShared('nearSmartRouter', './domain/swap/near-smart-router.mjs');
      if (!smartRouter) {
        return { ok: false, amountOut: null, actions: [], routeData: null, error: t('Ref 流动性路由不可用', 'Ref Finance route unavailable') };
      }
      return smartRouter.quoteNearSmartRouterPath({
        tokenIn, tokenOut, amountRaw, slippageBps, signal,
        smartRouterUrl: REF_SMART_ROUTER_URL,
        fetchJson: fetchJsonWithTimeout,
        quoteDcl: (req: Parameters<typeof quoteNearDclPoolSwap>[0]) => quoteNearDclPoolSwap(req),
        translate: t
      });
    }

    function requestCrossChainDepositAddress(params: Record<string, unknown> = {}) {
      return requireClient('requestCrossChainDepositAddressClient', './domain/swap/intents-oneclick-client.mjs').requestCrossChainDepositAddressClient(params, {
        oneClickApiUrl: ONECLICK_API_URL,
        defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        fetchJson: fetchJsonWithTimeout,
        fromBaseUnits,
        resolveTokenDecimals,
        translate: t
      });
    }

    function isPrlAssetId(assetId: unknown) {
      return requireClient('isPrlAssetId', './domain/swap/intents-constants.mjs').isPrlAssetId(assetId);
    }
    function extractNearTokenContract(assetId: unknown) {
      return requireClient('extractNearTokenContract', './domain/swap/intents-constants.mjs').extractNearTokenContract(assetId);
    }
    function resolveOneClickAssetId(tokenOrAssetId: unknown, blockchainHint: unknown = '') {
      return requireClient('resolveOneClickAssetId', './domain/swap/intents-constants.mjs').resolveOneClickAssetId(tokenOrAssetId, blockchainHint, {
        cachedTokens: rt.getCachedDefuseTokens(),
        registry: getTokenRegistry()
      });
    }
  return { NEAR_ASSET_DECIMALS, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, PRL_PEARL_ASSET_ID, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT, QTC_ORIGIN_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT, NEAR_USDC_ASSET_ID, NEAR_USDC_CONTRACT, NEAR_DCL_POOLS, nearRefDexDeps, quoteNearDclPoolSwap, quoteRefSmartRouterPath, requestCrossChainDepositAddress, isPrlAssetId, extractNearTokenContract, resolveOneClickAssetId };
}
