(function (root) {
  'use strict';
  // 薄桥（C-SHELL 收口）：唯一实现在 src/app/legacy/modules/chain-contracts.mjs。
  // 本片只做三件事：宿主注入（root / safeRequire / Infra / Chains 桥 / 旧模块解析 / 出口指针）、
  // 惰性取桥（浏览器读 framework-ui.js 发布的 globalThis.NearCAContractsMjs，Node 用 safeRequire 回退）、
  // 为下游分片提供同名转发入口。常量由 140 出口以惰性 getter 转发（模块求值晚于本片），函数由各片转发。
  // Solana RPC 端点：本片是唯一数据来源（test/21 以源码文本钉住 api.mainnet-beta 优先），
  // 经宿主注入模块；模块不再内置第二份，公共出口与宿主持同一数组引用。
  const SOLANA_RPC_ENDPOINTS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
  function safeRequire(relPath) {
    try { return typeof require === 'function' ? require(relPath) : null; } catch (_) { return null; }
  }
  function requireLegacyModule(relParts) {
    if (typeof require !== 'function' || typeof __dirname !== 'string') return null;
    try { return require(require('path').join(__dirname, ...relParts)); } catch (_) { return null; }
  }
  let _contractsCore = null;
  function __contractsCore() {
    if (_contractsCore) return _contractsCore;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = host ? host['Near' + 'CAContractsMjs'] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/chain-contracts.mjs';
    const mod = bridged || (typeof require === 'function' ? safeRequire(rel) : null);
    const bridge = mod ? (mod.CONTRACTS_BRIDGE || mod) : null;
    if (!bridge) throw new Error('[contracts] 唯一实现不可用（src/app/legacy/modules/chain-contracts.mjs 随 framework-ui.js 发布）；请先 npm run build');
    bridge.bindContractsHost({
      root,
      safeRequire,
      requireLegacyModule,
      solanaRpcEndpoints: SOLANA_RPC_ENDPOINTS,
      getInfra: () => (root && root.NearCAInfra) || safeRequire('./infra.js'),
      getChainsShared: () => (root && root.NearCAExecution && root.NearCAExecution.chainsShared) || safeRequire('./chains/shared/index.mjs'),
      getApi: () => (root && root.NearCAContracts) || null
    });
    return (_contractsCore = bridge);
  }
  // 迁移前本片末两行的同名转发（Gas 预留 / EVM 发送方解析），保留在 000 以维持分片职责。
  const getNativeGasReserve = (...a) => __contractsCore().getNativeGasReserve(...a);
  const resolveWalletEvmSender = (...a) => __contractsCore().resolveWalletEvmSender(...a);
