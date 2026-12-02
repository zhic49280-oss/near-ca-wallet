  // PRL 多段执行适配器（薄桥）：唯一实现在 src/app/legacy/modules/swap-exec-adapters.mjs，
  // 纯编排在 src/domain/swap/exec-runner-prl.mjs；本片只做宿主注入与同名转发，失败文案留在 UI 层。
  // 第二阶段失败提示（可恢复）：'Stage 1 swapped to PRL; tap Resume for Stage 2'。
  let __swapExecPrlBound = false;
  function __swapExecPrl() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapExecAdapters']) || (safeRequire('./app/legacy/modules/swap-exec-adapters.mjs') || {}).SWAP_EXEC_ADAPTERS_API;
    if (!api) throw new Error('[swap] exec adapters module unavailable (src/app/legacy/modules/swap-exec-adapters.mjs)');
    if (!__swapExecPrlBound) {
      __swapExecPrlBound = true;
      api.bindSwapExecAdaptersHost({ t, getSwapExecDomain: typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null,
        describeStage2PrlBridgeFailure: (err) => toUserFriendlyError(err, '第一阶段已换出 PRL，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to PRL; tap Resume for Stage 2') });
    }
    return api;
  }

  function buildSwapPrlPorts(args) { return __swapExecPrl().buildSwapPrlPorts(args); }
  function runPrlSwapRoutesViaDomain(ctx, ports) { return __swapExecPrl().runPrlSwapRoutesViaDomain(ctx, ports); }
