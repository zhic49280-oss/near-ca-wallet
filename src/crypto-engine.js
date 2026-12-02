  // 兼容薄桥：唯一实现 src/app/legacy/modules/crypto-engine.mjs（模块求值发布 globalThis.NearCACryptoBridge）。
  // 本分片只做宿主注入 + CommonJS 出口；浏览器里由 framework-ui bundle 求值安装 NearCACrypto。
  (function (root) {
    'use strict';
    var rel = './app/legacy/modules/crypto-engine.mjs';
    var infraRel = './infra.js';
    var bridge = (root && root.NearCACryptoBridge) || (typeof require === 'function' ? require(rel) : null);
    if (!bridge) return;
    var engine = bridge.installCryptoEngineBridge({ root: root, getInfra: function () {
      return (root && root.NearCAInfra) || (typeof require === 'function' ? require(infraRel) : null);
    } });
    if (typeof module !== 'undefined' && module.exports) module.exports = engine;
  })(typeof globalThis !== 'undefined' ? globalThis : this);
