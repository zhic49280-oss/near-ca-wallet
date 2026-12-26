import { EVM_ARB_ASSET_ID, EVM_AVAX_ASSET_ID, EVM_BASE_ASSET_ID, EVM_BNB_ASSET_ID, EVM_ETH_ASSET_ID, EVM_HOOD_ASSET_ID, EVM_OP_ASSET_ID, EVM_POL_ASSET_ID, SOL_1CLICK_ASSET_ID } from '../../shared/assets.ts';
// Domain 层 · 旧分片 src/parts/near-intents/050 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts 与全局桥，不 import UI/Domain/旧全局。

import type { HostBag, HostFn } from './intents-host-types.ts';

export function createIntentsPairHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { getInfra, getSharedImplementation, _quoteCache, requireNearIntentsClient, getContractsHelper, t, resolveTokenDecimals } = rt;
  const quoteNearDclPoolSwap = (...args: unknown[]) => peers.quoteNearDclPoolSwap(...args);
  const quoteRefSmartRouterPath = (...args: unknown[]) => peers.quoteRefSmartRouterPath(...args);
  const quoteRawOneClick = (...args: unknown[]) => peers.quoteRawOneClick(...args);
  const quoteCompositePrlSwap = (...args: unknown[]) => peers.quoteCompositePrlSwap(...args);
  const quoteNearcomConfidentialSwap = (...args: unknown[]) => peers.quoteNearcomConfidentialSwap(...args);
    // NEAR 同链币对多池比价薄 delegate（唯一编排在 src/domain/swap/intents-near-pair-client.mjs）。
    const SOL_NATIVE_WSOL = 'So11111111111111111111111111111111111111112';
    const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    const EVM_NATIVE_1CLICK_MAP = {
      eth: EVM_ETH_ASSET_ID,
      base: EVM_BASE_ASSET_ID,
      arb: EVM_ARB_ASSET_ID,
      bsc: EVM_BNB_ASSET_ID,
      pol: EVM_POL_ASSET_ID,
      avax: EVM_AVAX_ASSET_ID,
      op: EVM_OP_ASSET_ID,
      hood: EVM_HOOD_ASSET_ID
    };

    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;
    function safeRaceWithGraceWindow(promises: readonly unknown[], graceMs: unknown = 700, globalTimeoutMs: unknown = 6000, abortCtrl: unknown = null) {
      const infra = getInfra() as Record<string, HostFn> | null;
      const race = infra && typeof infra.raceWithGraceWindow === 'function' ? infra.raceWithGraceWindow : null;
      const isValidQuote = (v: { ok?: unknown; amountOut?: string } | null) => Boolean(v && v.ok && v.amountOut && /^\d+$/.test(String(v.amountOut)) && BigInt(v.amountOut) > 0n);
      if (!race) return Promise.allSettled(promises);
      return race(promises, isValidQuote, graceMs, globalTimeoutMs, abortCtrl);
    }

    function quoteBestNearPairSwap(params: Record<string, unknown> = {}) {
      return requireClient('quoteBestNearPairSwapClient', './domain/swap/intents-near-pair-client.mjs').quoteBestNearPairSwapClient(params, {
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
