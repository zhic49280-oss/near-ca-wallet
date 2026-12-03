/**
 * Infra 层 · 代币注册表唯一出口（目录 / 图标缓存 / 链别名 / DEX 索引）。
 *
 * 为什么有这一层：代币静态表与图标映射分散在 `src/infra/token-*.ts`（唯一数据源），而运行期需要一个
 * 「一次性拿到全部注册表能力」的单一对象（旧全局 `NearCATokens` 与 Preact 组件共用的那个）。这里用
 * ESM 具名 import + getter 组成该对象：属性值永远是 infra 模块的当前导出（活绑定），不是快照副本，
 * 因此 `setLiveDefuseTokens` 原地回填价格对已经拿到 `UNIFIED_CORE_TOKENS` 引用的消费者立即可见。
 *
 * 约定：
 * - 本模块只依赖 infra 内部，不读 `globalThis.NearCA*`、不 require 构建产物；
 * - `TOKEN_REGISTRY_KEYS` 的顺序即注册表 `Object.keys` 顺序（迁移前逐字一致），不得重排；
 * - getter 而非冻结值：注册表一旦被冻结，旧消费者写入（历史行为是静默失败）会变成抛错。
 *
 * 类型口径：注册表形状用 TokenRegistry 显式声明（18 个键），属性类型取各 infra 模块导出的真实签名，
 * 避免 `any`；运行期仍是 defineProperty getter，行为与迁移前完全一致。
 */
import { TOKEN_ICON_MAP } from '../token-icon-map.ts';
import { LOCAL_TOKEN_ICON_MAP } from '../token-icon-local-map.ts';
import { CHAIN_META, getChainMeta, getSupportedChains } from '../token-chains.ts';
import type { ChainMetaEntry } from '../token-chains.ts';
import { getPearlIconSvg, getFallbackTokenIconSvg, resolveTokenIcon, renderTokenIconWithBadge } from '../token-icons.ts';
import { sanitizeImageUrl, registerDynamicTokenIcons, normalizePerpBaseSymbol } from '../token-icon-utils.ts';
import { UNIFIED_CORE_TOKENS } from '../token-catalog-core.ts';
import type { CoreToken } from '../token-catalog-core.ts';
import { DEX_CHAIN_TOKENS } from '../token-catalog-dex.ts';
import type { DexChainToken } from '../token-catalog-dex.ts';
import { setLiveDefuseTokens, getAllCoreTokens, getDexTokensForChain, findTokenByAssetId } from '../token-catalog-index.ts';

/** 注册表键顺序（= 迁移前 `Object.keys(NearCATokens)` 顺序）。 */
export const TOKEN_REGISTRY_KEYS: readonly string[] = Object.freeze([
  'TOKEN_ICON_MAP',
  'LOCAL_TOKEN_ICON_MAP',
  'CHAIN_META',
  'UNIFIED_CORE_TOKENS',
  'DEX_CHAIN_TOKENS',
  'getChainMeta',
  'getSupportedChains',
  'getPearlIconSvg',
  'getFallbackTokenIconSvg',
  'sanitizeImageUrl',
  'registerDynamicTokenIcons',
  'setLiveDefuseTokens',
  'resolveTokenIcon',
  'normalizePerpBaseSymbol',
  'renderTokenIconWithBadge',
  'getAllCoreTokens',
  'getDexTokensForChain',
  'findTokenByAssetId'
]);

/** 注册表对外形状：键与 infra 模块导出的同名能力一一对应（值永远是活绑定）。 */
export interface TokenRegistry {
  TOKEN_ICON_MAP: Record<string, string>;
  LOCAL_TOKEN_ICON_MAP: Record<string, string>;
  CHAIN_META: Record<string, ChainMetaEntry>;
  UNIFIED_CORE_TOKENS: CoreToken[];
  DEX_CHAIN_TOKENS: Record<string, DexChainToken[]>;
  getChainMeta: typeof getChainMeta;
  getSupportedChains: typeof getSupportedChains;
  getPearlIconSvg: typeof getPearlIconSvg;
  getFallbackTokenIconSvg: typeof getFallbackTokenIconSvg;
  sanitizeImageUrl: typeof sanitizeImageUrl;
  registerDynamicTokenIcons: typeof registerDynamicTokenIcons;
  setLiveDefuseTokens: typeof setLiveDefuseTokens;
  resolveTokenIcon: typeof resolveTokenIcon;
  normalizePerpBaseSymbol: typeof normalizePerpBaseSymbol;
  renderTokenIconWithBadge: typeof renderTokenIconWithBadge;
  getAllCoreTokens: typeof getAllCoreTokens;
  getDexTokensForChain: typeof getDexTokensForChain;
  findTokenByAssetId: typeof findTokenByAssetId;
}

/** 键 → 导出读取器（每次读取都取当前活绑定）。 */
const REGISTRY_SOURCES: Record<string, () => unknown> = Object.freeze({
  TOKEN_ICON_MAP: () => TOKEN_ICON_MAP,
  LOCAL_TOKEN_ICON_MAP: () => LOCAL_TOKEN_ICON_MAP,
  CHAIN_META: () => CHAIN_META,
  UNIFIED_CORE_TOKENS: () => UNIFIED_CORE_TOKENS,
  DEX_CHAIN_TOKENS: () => DEX_CHAIN_TOKENS,
  getChainMeta: () => getChainMeta,
  getSupportedChains: () => getSupportedChains,
  getPearlIconSvg: () => getPearlIconSvg,
  getFallbackTokenIconSvg: () => getFallbackTokenIconSvg,
  sanitizeImageUrl: () => sanitizeImageUrl,
  registerDynamicTokenIcons: () => registerDynamicTokenIcons,
  setLiveDefuseTokens: () => setLiveDefuseTokens,
  resolveTokenIcon: () => resolveTokenIcon,
  normalizePerpBaseSymbol: () => normalizePerpBaseSymbol,
  renderTokenIconWithBadge: () => renderTokenIconWithBadge,
  getAllCoreTokens: () => getAllCoreTokens,
  getDexTokensForChain: () => getDexTokensForChain,
  findTokenByAssetId: () => findTokenByAssetId
});

function buildRegistry(): TokenRegistry {
  const registry: Record<string, unknown> = {};
  for (const key of TOKEN_REGISTRY_KEYS) {
    const read = REGISTRY_SOURCES[key];
    Object.defineProperty(registry, key, { enumerable: true, configurable: false, get: read });
  }
  return registry as unknown as TokenRegistry;
}

/** 唯一注册表实例：所有消费者共享同一个对象（价格回填原地生效）。 */
export const TOKEN_REGISTRY: TokenRegistry = buildRegistry();

/** 注册表访问器（供只拿到模块而不是具名导出的调用方使用）。 */
export function getTokenRegistry(): TokenRegistry {
  return TOKEN_REGISTRY;
}
