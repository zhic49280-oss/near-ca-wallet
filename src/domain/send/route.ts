import { PRL_NEAR_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_ORIGIN_ASSET_ID } from '../../shared/assets.ts';
// Domain 层 · Send 跨链路由资产解析（纯函数）。
// 依赖规则：不 import UI / Chains / Infra；1Click / 代币目录只以数据或端口注入。
//
// 类型口径：代币目录条目是外部注入边界（核心代币表 / 1Click 目录 / 闪兑目录），
// 这里只声明路由真正读取的字段；解析顺序与 return null（不猜资产）完全不变。

/** 路由用到的代币最小形状（目录条目 / 核心代币表共用）。 */
export interface SendRouteToken {
  assetId?: string | null;
  blockchain?: string | null;
  symbol?: string | null;
  decimals?: number | null;
  [field: string]: unknown;
}

/** 解析成功的目标资产（assetId 已归一为 1Click id 或目录 id）。 */
export interface ResolvedSendAsset extends SendRouteToken {
  assetId: string;
}

/** 1Click 端口（资产 id 归一）。 */
export interface OneClickIntentsPort {
  resolveOneClickAssetId?: (tok: SendRouteToken, chain: string) => string | null | undefined;
  [field: string]: unknown;
}

const ONECLICK_ID = /^(nep141:|nep245:|1cs_v1:)/i;

export function resolveSendOneClickAssetId(
  tok: SendRouteToken | null | undefined,
  chain: string | null | undefined,
  intents: OneClickIntentsPort | null = null
): string {
  if (!tok) return '';
  const raw = String(tok.assetId || '');
  const id = intents && typeof intents.resolveOneClickAssetId === 'function'
    ? String(intents.resolveOneClickAssetId(tok, chain as string) || raw)
    : raw;
  return ONECLICK_ID.test(id) ? id : '';
}

/** 1Click 资产判定选项（实时目录优先，PRL/QTC omft 例外）。 */
export interface OneClickSendAssetOptions {
  intents?: OneClickIntentsPort | null;
  cachedDefuseTokens?: SendRouteToken[];
}

/** 该代币能否走 1Click 跨链；有实时目录时以目录为准（PRL/QTC omft 例外保留）。 */
export function isOneClickSendAsset(
  tok: SendRouteToken | null | undefined,
  chain: string | null | undefined,
  { intents = null, cachedDefuseTokens = [] }: OneClickSendAssetOptions = {}
): boolean {
  const bc = String(chain || (tok && tok.blockchain) || '').toLowerCase();
  if (!tok || bc === 'arc' || bc === 'hype') return false;
  const id = resolveSendOneClickAssetId(tok, bc, intents);
  if (!id) return false;
  const live = (Array.isArray(cachedDefuseTokens) ? cachedDefuseTokens : [])
    .filter((x) => x && ONECLICK_ID.test(String(x.assetId || '')));
  if (live.length > 0 && !/(prl|qtc)\.omft\.near/i.test(id)) {
    return live.some((x) => String(x.assetId || '').toLowerCase() === id.toLowerCase());
  }
  return true;
}

/** resolveDestinationSendAsset 入参（目录与端口全部由调用方注入）。 */
export interface ResolveDestinationSendAssetArgs {
  symbol?: string | null;
  detectedNet?: string | null;
  fallbackAssetId?: string | null;
  preferredEvmChain?: string;
  evmChainKeys?: string[];
  coreTokens?: SendRouteToken[];
  cachedDefuseTokens?: SendRouteToken[];
  swapCatalog?: SendRouteToken[];
  intents?: OneClickIntentsPort | null;
}

/**
 * 解析目标网络上的同名代币（跨链到账资产）。
 * 顺序：核心代币表 → 实时 1Click 目录 → 闪兑目录；都找不到返回 null（调用方显式拒绝，不猜）。
 */
export function resolveDestinationSendAsset({
  symbol = '',
  detectedNet = '',
  fallbackAssetId = '',
  preferredEvmChain = 'eth',
  evmChainKeys = [],
  coreTokens = [],
  cachedDefuseTokens = [],
  swapCatalog = [],
  intents = null
}: ResolveDestinationSendAssetArgs = {}): ResolvedSendAsset | null {
  const symUpper = String(symbol || '').toUpperCase();
  const net = String(detectedNet || '').toLowerCase();
  const keys = Array.isArray(evmChainKeys) ? evmChainKeys.map((k) => String(k).toLowerCase()) : [];
  const prefEvm = String(preferredEvmChain || '').toLowerCase();
  const targetChain = net === 'evm' ? (keys.includes(prefEvm) ? prefEvm : 'eth') : net;
  if (!targetChain || targetChain === 'arc' || targetChain === 'hype') return null;

  if (targetChain === 'near' && symUpper === 'PRL') {
    return { assetId: PRL_NEAR_ASSET_ID, blockchain: 'near', symbol: 'PRL', decimals: 8 };
  }
  if (targetChain === 'qtc' && symUpper === 'QTC') {
    return { assetId: QTC_ORIGIN_ASSET_ID, blockchain: 'qtc', symbol: 'QTC', decimals: 12 };
  }
  if (targetChain === 'near' && symUpper === 'QTC') {
    return { assetId: QTC_NEAR_ASSET_ID, blockchain: 'near', symbol: 'QTC', decimals: 12 };
  }

  const oneClickOf = (tok: SendRouteToken) => resolveSendOneClickAssetId(tok, targetChain, intents) || String(tok.assetId || '');
  const matches = (tok: SendRouteToken) => String(tok.blockchain || '').toLowerCase() === targetChain &&
    String(tok.symbol || '').toUpperCase() === symUpper;

  const exact = (Array.isArray(coreTokens) ? coreTokens : [])
    .find((c) => c && matches(c) && isOneClickSendAsset(c, targetChain, { intents, cachedDefuseTokens }));
  if (exact) return { ...exact, assetId: oneClickOf(exact) };

  const liveExact = (Array.isArray(cachedDefuseTokens) ? cachedDefuseTokens : [])
    .filter((c) => c && ONECLICK_ID.test(String(c.assetId || '')))
    .find((c) => c && matches(c));
  if (liveExact) return liveExact as ResolvedSendAsset;

  const catalogExact = (Array.isArray(swapCatalog) ? swapCatalog : [])
    .find((c) => c && matches(c) && isOneClickSendAsset(c, targetChain, { intents, cachedDefuseTokens }));
  if (catalogExact) return { ...catalogExact, assetId: oneClickOf(catalogExact) };

  // fallbackAssetId 仅用于说明源资产，不作为目标资产猜值。
  void fallbackAssetId;
  return null;
}

/** 兼容别名：resolveOneClickAssetId（语义名 resolveSendOneClickAssetId）。 */
export { resolveSendOneClickAssetId as resolveOneClickAssetId };
