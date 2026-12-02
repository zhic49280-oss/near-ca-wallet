// legacy surface module: crypto
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
const root = globalThis;

  // 兼容薄桥：唯一实现 src/app/legacy/modules/crypto-engine.mjs（模块求值发布 globalThis.NearCACryptoBridge）。
  // 本分片只做宿主注入 + CommonJS 出口；浏览器里由 framework-ui bundle 求值安装 NearCACrypto。
  
    var rel = './app/legacy/modules/crypto-engine.mjs';
    var infraRel = './infra.js';
    var bridge = (root && root.NearCACryptoBridge) || (typeof require === 'function' ? require(rel) : null);
    if (!bridge) throw new Error('[crypto] bridge unavailable: run through the app bundle (src/app/legacy/index.mjs).');
    var engine = bridge.installCryptoEngineBridge({ root: root, getInfra: function () {
      return (root && root.NearCAInfra) || (typeof require === 'function' ? require(infraRel) : null);
    } });

export { rel, infraRel, bridge, engine };
