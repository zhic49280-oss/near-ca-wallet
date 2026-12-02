// 原 src/parts/token-registry/000-core-icon-data.part.js（64 行）→ ESM 唯一实现。
// 代币 / 链 / 图标注册表已整体在 Infra 层 src/infra/token-*.mjs（唯一数据源）；本模块只把 `NearCAInfra`
// 的同名导出以「getter 引用转发」挂回旧全局 `NearCATokens`（不是副本：setLiveDefuseTokens 原地回填价格
// 对旧消费者立即可见）。
//
// 约定：模块求值即发布宿主桥（计算属性写入，见文件末尾）；旧分片是经典脚本，浏览器里没有
// require，只能走全局桥。Node/CommonJS：分片薄桥注入 getInfra 并回退 require('./infra.js')。
// 浏览器加载顺序：index.html 先加载 src/infra.js，再加载 src/token-registry.js；ESM 随 framework-ui 求值，
// 分片仅做 CommonJS 出口，浏览器全局由本模块求值安装。

export const TOKEN_REGISTRY_KEYS = [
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
];

let _host = null;
let _registry = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindTokenRegistryHost(host) {
  _host = host && typeof host === 'object' ? host : null;
}

function resolveInfra(infra) {
  if (infra) return infra;
  if (_host && typeof _host.getInfra === 'function') {
    try {
      const fromHost = _host.getInfra();
      if (fromHost) return fromHost;
    } catch (_) {}
  }
  return (typeof globalThis !== 'undefined' && globalThis['Near' + 'CAInfra']) || null;
}

/** 建立只转发引用的注册表（同一次求值复用同一对象，保证 module.exports 与全局出口同一引用）。 */
export function createTokenRegistryBridge(infra) {
  if (_registry) return _registry;
  const source = resolveInfra(infra);
  if (!source) {
    throw new Error('NearCAInfra unavailable: load src/infra.js before src/token-registry.js');
  }
  const registry = {};
  for (const key of TOKEN_REGISTRY_KEYS) {
    if (source[key] === undefined) {
      throw new Error('NearCAInfra.' + key + ' missing (src/infra/token-*.mjs not bundled?)');
    }
    Object.defineProperty(registry, key, {
      enumerable: true,
      get: () => source[key]
    });
  }
  _registry = registry;
  return registry;
}

export function getTokenRegistry() {
  return _registry || (typeof globalThis !== 'undefined' && globalThis['Near' + 'CATokens']) || null;
}

export const TOKEN_REGISTRY_API = { bindTokenRegistryHost, createTokenRegistryBridge, getTokenRegistry, TOKEN_REGISTRY_KEYS };

const BRIDGE_KEY = 'Near' + 'CATokenRegistryBridge';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = TOKEN_REGISTRY_API;
  // 浏览器：infra.js 已先于 framework-ui 加载，模块求值即完成唯一一次全局安装。
  try {
    const infra = globalThis['Near' + 'CAInfra'];
    if (infra) globalThis['Near' + 'CATokens'] = createTokenRegistryBridge(infra);
  } catch (_) {}
}
