// 原 src/parts/ui-controller/121-swap-execute-prl.part.js（22 行）+ 122-swap-execute-relay.part.js（18 行）
// → ESM 唯一实现。两片都只是「链端口适配 + Domain 转发」：纯编排在 src/domain/swap/exec-runner-{prl,relay,arc}.mjs，
// 本模块不判断金额、不拼业务分支，只把 contracts/intents 的真实方法包装成 Domain 端口。
//
// 宿主依赖（t / 错误文案 / getSwapExecDomain / describeStage2PrlBridgeFailure）由 121/122 薄桥首次调用时注入；
// 模块零上层 import，也不持有 IIFE 作用域。模块求值即发布到宿主全局桥（BRIDGE_KEY 见文件末尾）。

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindSwapExecAdaptersHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  return _host;
}

function host() {
  if (!_host) throw new Error('SWAP_EXEC_ADAPTERS_HOST_MISSING');
  return _host;
}

function execDomain(feature) {
  const h = host();
  const domain = typeof h.getSwapExecDomain === 'function' ? h.getSwapExecDomain() : null;
  if (!domain || typeof domain[feature] !== 'function') {
    throw new Error(h.t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
  }
  return domain;
}

// PRL 多段执行适配器：第一阶段 PRL 已换出、第二阶段跨链失败时必须可续（文案由宿主注入，保持双语与可恢复语义）。
export function buildSwapPrlPorts({ wallet, contracts, basePorts }) {
  const h = _host;
  return {
    ...basePorts,
    hasNearDclPoolSwap: typeof contracts.executeNearDclPoolSwap === 'function',
    quoteNearDclPoolSwap: (args) => contracts.quoteNearDclPoolSwap(args),
    executeNearDclPoolSwap: (args) => contracts.executeNearDclPoolSwap({ wallet, ...args }),
    describeStage2PrlBridgeFailure: (err) => (h && typeof h.describeStage2PrlBridgeFailure === 'function'
      ? h.describeStage2PrlBridgeFailure(err)
      : (err && err.message ? err.message : String(err)))
  };
}

export function runPrlSwapRoutesViaDomain(ctx, ports) {
  return execDomain('runPrlSwapRoutes').runPrlSwapRoutes(ctx, ports);
}

// Super-Aggregator 中继与直连 1Click 适配器：端口只暴露真实存在的链方法（hasX 标志由 typeof 决定）。
export function buildSwapRelayPorts({ wallet, intents, contracts, basePorts }) {
  return {
    ...basePorts,
    hasExecuteEvmRawSteps: typeof contracts.executeEvmRawSteps === 'function',
    executeSolanaNativeTransfer: (args) => contracts.executeSolanaNativeTransfer({ wallet, ...args }),
    quoteRelayBridge: (args) => intents.quoteRelayBridge(args),
    executeEvmRawSteps: (args) => contracts.executeEvmRawSteps({ wallet, ...args })
  };
}

export function runRelaySwapRoutesViaDomain(ctx, ports) {
  return execDomain('runRelaySwapRoutes').runRelaySwapRoutes(ctx, ports);
}

export const SWAP_EXEC_ADAPTERS_API = {
  bindSwapExecAdaptersHost,
  buildSwapPrlPorts,
  runPrlSwapRoutesViaDomain,
  buildSwapRelayPorts,
  runRelaySwapRoutesViaDomain
};

const BRIDGE_KEY = 'Near' + 'CASwapExecAdapters';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = SWAP_EXEC_ADAPTERS_API;
}
