/**
 * 兼容薄 shim：代币 / 链 / 图标注册表已整体迁入 Infra 层 `src/infra/token-*.mjs`（唯一数据源）。
 * 本文件不再包含任何数据表：只把 `NearCAInfra` 的同名导出以「getter 引用转发」挂回旧全局 `NearCATokens`，
 * 供 17 处仍在读该全局的旧分片（state / ui-controller / near-intents / chain-contracts / src/app）与 Node 测试使用。
 * 加载顺序：index.html 先加载 src/infra.js，再加载 src/token-registry.js。
 * Node/CommonJS：直接 require 拼接产物时自动加载 src/infra.js，无需调用方先加载 Infra。
 * 数据表只有一份：getter 返回 Infra 的原对象（不是副本），setLiveDefuseTokens 原地回填价格对旧消费者立即可见。
 * 删除 src/parts 后本文件一并删除。
 * 文件名说明：沿用历史分片名（scripts/check-legacy-freeze.js 禁止新增 .part.js 分片名），内容与旧名无关。
 */
(function (root) {
  'use strict';

  // 变量化说明符：分片单独巡航时无法解析，拼接后指向 src/infra.js 构建产物。
  var infraSpecifier = './infra.js';
  var infra = (root && root.NearCAInfra) || null;
  if (!infra && typeof require === 'function') {
    try {
      infra = require(infraSpecifier);
    } catch (_) {
      infra = null;
    }
  }
  if (!infra) {
    throw new Error('NearCAInfra unavailable: load src/infra.js before src/token-registry.js');
  }

  var registry = {};
  [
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
  ].forEach(function (key) {
    if (infra[key] === undefined) {
      throw new Error('NearCAInfra.' + key + ' missing (src/infra/token-*.mjs not bundled?)');
    }
    Object.defineProperty(registry, key, {
      enumerable: true,
      get: function () {
        return infra[key];
      }
    });
  });

  root.NearCATokens = registry;
  if (typeof globalThis !== 'undefined') globalThis.NearCATokens = registry;
  if (typeof window !== 'undefined') window.NearCATokens = registry;
  if (typeof module !== 'undefined' && module.exports) module.exports = registry;
})(typeof globalThis !== 'undefined' ? globalThis : this);
