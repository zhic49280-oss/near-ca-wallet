  // PRL 多段执行适配器：纯编排在 src/domain/swap/exec-runner-prl.mjs，这里只注入链端口与双语文案。
  function buildSwapPrlPorts({ wallet, contracts, basePorts }) {
    return {
      ...basePorts,
      hasNearDclPoolSwap: typeof contracts.executeNearDclPoolSwap === 'function',
      quoteNearDclPoolSwap: (args) => contracts.quoteNearDclPoolSwap(args),
      executeNearDclPoolSwap: (args) => contracts.executeNearDclPoolSwap({ wallet, ...args }),
      describeStage2PrlBridgeFailure: (err) => toUserFriendlyError(
        err,
        '第一阶段已换出 PRL，第二步跨链失败，请点击继续重试',
        'Stage 1 swapped to PRL; tap Resume for Stage 2'
      )
    };
  }

  function runPrlSwapRoutesViaDomain(ctx, ports) {
    const execDomain = getSwapExecDomain();
    if (!execDomain || typeof execDomain.runPrlSwapRoutes !== 'function') {
      throw new Error(t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
    }
    return execDomain.runPrlSwapRoutes(ctx, ports);
  }
