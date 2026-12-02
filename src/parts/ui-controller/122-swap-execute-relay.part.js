  // Super-Aggregator 中继 / 直连 1Click 适配器（薄桥）：唯一实现在 src/app/legacy/modules/swap-exec-adapters.mjs，
  // 纯编排在 src/domain/swap/exec-runner-{relay,arc}.mjs；本片只做宿主注入与同名转发。
  let __swapExecRelayBound = false;
  function __swapExecRelay() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapExecAdapters']) || (safeRequire('./app/legacy/modules/swap-exec-adapters.mjs') || {}).SWAP_EXEC_ADAPTERS_API;
    if (!api) throw new Error('[swap] exec adapters module unavailable (src/app/legacy/modules/swap-exec-adapters.mjs)');
    if (!__swapExecRelayBound) {
      __swapExecRelayBound = true;
      api.bindSwapExecAdaptersHost({ t, getSwapExecDomain: typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null });
    }
    return api;
  }

  function buildSwapRelayPorts(args) { return __swapExecRelay().buildSwapRelayPorts(args); }
  function runRelaySwapRoutesViaDomain(ctx, ports) { return __swapExecRelay().runRelaySwapRoutesViaDomain(ctx, ports); }
