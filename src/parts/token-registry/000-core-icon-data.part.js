  // 兼容薄桥：唯一实现 src/app/legacy/modules/token-registry.mjs（模块求值发布 globalThis.NearCATokenRegistryBridge）。
  // 本分片只做宿主注入 + CommonJS 出口；浏览器里由 framework-ui bundle 求值安装 NearCATokens。
  (function (root) {
    'use strict';
    var rel = './app/legacy/modules/token-registry.mjs', infraRel = './infra.js';
    var bridge = (root && root.NearCATokenRegistryBridge) || (typeof require === 'function' ? require(rel) : null);
    if (!bridge) return;
    bridge.bindTokenRegistryHost({ getInfra: function () {
      return (root && root.NearCAInfra) || (typeof require === 'function' ? require(infraRel) : null);
    } });
    var registry = bridge.createTokenRegistryBridge();
    root.NearCATokens = registry;
    if (typeof module !== 'undefined' && module.exports) module.exports = registry;
  })(typeof globalThis !== 'undefined' ? globalThis : this);
