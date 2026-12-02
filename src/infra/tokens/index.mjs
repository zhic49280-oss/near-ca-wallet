/**
 * Infra 层 · 代币注册表唯一出口（目录 / 图标缓存 / 链别名 / DEX 索引）。
 *
 * 为什么有这一层：代币静态表与图标映射分散在 `src/infra/token-*.mjs`（唯一数据源），而运行期需要一个
 * 「一次性拿到全部注册表能力」的单一对象（旧全局 `NearCATokens` 与 Preact 组件共用的那个）。这里用
 * ESM 具名 import + getter 组成该对象：属性值永远是 infra 模块的当前导出（活绑定），不是快照副本，
 * 因此 `setLiveDefuseTokens` 原地回填价格对已经拿到 `UNIFIED_CORE_TOKENS` 引用的消费者立即可见。
 *
 * 约定：
 * - 本模块只依赖 infra 内部，不读 `globalThis.NearCA*`、不 require 构建产物；
 * - `TOKEN_REGISTRY_KEYS` 的顺序即注册表 `Object.keys` 顺序（迁移前逐字一致），不得重排；
 * - getter 而非冻结值：注册表一旦被冻结，旧消费者写入（历史行为是静默失败）会变成抛错。
 */
import { TOKEN_ICON_MAP } from '../token-icon-map.mjs';
import { LOCAL_TOKEN_ICON_MAP } from '../token-icon-local-map.mjs';
import { CHAIN_META, getChainMeta, getSupportedChains } from '../token-chains.mjs';
import { getPearlIconSvg, getFallbackTokenIconSvg, resolveTokenIcon, renderTokenIconWithBadge } from '../token-icons.mjs';
import { sanitizeImageUrl, registerDynamicTokenIcons, normalizePerpBaseSymbol } from '../token-icon-utils.mjs';
import { UNIFIED_CORE_TOKENS } from '../token-catalog-core.mjs';
import { DEX_CHAIN_TOKENS } from '../token-catalog-dex.mjs';
import { setLiveDefuseTokens, getAllCoreTokens, getDexTokensForChain, findTokenByAssetId } from '../token-catalog-index.mjs';

/** 注册表键顺序（= 迁移前 `Object.keys(NearCATokens)` 顺序）。 */
export const TOKEN_REGISTRY_KEYS = Object.freeze([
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

/** 键 → 导出读取器（每次读取都取当前活绑定）。 */
const REGISTRY_SOURCES = Object.freeze({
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

function buildRegistry() {
  const registry = {};
  for (const key of TOKEN_REGISTRY_KEYS) {
    const read = REGISTRY_SOURCES[key];
    Object.defineProperty(registry, key, { enumerable: true, configurable: false, get: read });
  }
  return registry;
}

/** 唯一注册表实例：所有消费者共享同一个对象（价格回填原地生效）。 */
export const TOKEN_REGISTRY = buildRegistry();

/** 注册表访问器（供只拿到模块而不是具名导出的调用方使用）。 */
export function getTokenRegistry() {
  return TOKEN_REGISTRY;
}
