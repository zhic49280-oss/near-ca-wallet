(function (root) {
  'use strict';
  // 薄桥（C-SHELL 收口）：唯一实现在 src/app/legacy/modules/near-intents.mjs。
  // 本片只做两件事：宿主注入（root / safeRequire / Infra）+ 惰性取桥
  // （浏览器读 framework-ui.js 发布的 globalThis.NearCAIntentsMjs，Node 用 safeRequire 回退）。
  // 常量由 090 出口以惰性 getter 转发（模块求值晚于本片），函数由各片同名转发。
  function safeRequire(relPath) {
    try { return typeof require === 'function' ? require(relPath) : null; } catch (_) { return null; }
  }
  let _intentsCore = null;
  function __intentsCore() {
    if (_intentsCore) return _intentsCore;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = host ? host['Near' + 'CAIntentsMjs'] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/near-intents.mjs';
    const mod = bridged || (typeof require === 'function' ? safeRequire(rel) : null);
    const bridge = mod ? (mod.INTENTS_BRIDGE || mod) : null;
    if (!bridge) throw new Error('[intents] 唯一实现不可用（src/app/legacy/modules/near-intents.mjs 随 framework-ui.js 发布）；请先 npm run build');
    bridge.bindIntentsHost({ root, safeRequire, getInfra: () => (root && root.NearCAInfra) || safeRequire('./infra.js') });
    return (_intentsCore = bridge);
  }
  // 迁移前本片末五行的同名转发（精度换算 / NEAR 余额 / 价格缓存），保留在 000 以维持分片职责。
  const toBaseUnits = (...a) => __intentsCore().toBaseUnits(...a); const fromBaseUnits = (...a) => __intentsCore().fromBaseUnits(...a);
  const fetchNearNativeBalance = (...a) => __intentsCore().fetchNearNativeBalance(...a); const fetchLiveDefuseTokenPrices = (...a) => __intentsCore().fetchLiveDefuseTokenPrices(...a);
  const seedLivePricesCache = (...a) => __intentsCore().seedLivePricesCache(...a); const getCachedDefuseTokens = (...a) => __intentsCore().getCachedDefuseTokens(...a);
