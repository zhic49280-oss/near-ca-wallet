  // Super-Aggregator 中继与直连 1Click 适配器：纯编排在 src/domain/swap/exec-runner-{relay,arc}.mjs，这里只注入链端口。
  function buildSwapRelayPorts({ wallet, intents, contracts, basePorts }) {
    return {
      ...basePorts,
      hasExecuteEvmRawSteps: typeof contracts.executeEvmRawSteps === 'function',
      executeSolanaNativeTransfer: (args) => contracts.executeSolanaNativeTransfer({ wallet, ...args }),
      quoteRelayBridge: (args) => intents.quoteRelayBridge(args),
      executeEvmRawSteps: (args) => contracts.executeEvmRawSteps({ wallet, ...args })
    };
  }

  function runRelaySwapRoutesViaDomain(ctx, ports) {
    const execDomain = getSwapExecDomain();
    if (!execDomain || typeof execDomain.runRelaySwapRoutes !== 'function') {
      throw new Error(t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
    }
    return execDomain.runRelaySwapRoutes(ctx, ports);
  }
