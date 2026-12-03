/**
 * Domain 层 · 兑换执行器链端口适配（PRL 多段 / Super-Aggregator 中继 / 直连 1Click）。
 *
 * 纯编排在 `src/domain/swap/exec-runner-{prl,relay,arc}.mjs`；本模块不判断金额、不拼业务分支，
 * 只把调用方传进来的 contracts / intents 真实方法包装成领域端口，`hasX` 一律由 `typeof` 决定，
 * 方法不存在时端口显式声明不可用（绝不假装可用）。
 *
 * 依赖方向：Domain 不 import Chains / Infra / UI。UI 侧注入：
 * - `t(zh, en)`：双语错误文案（缺失时按中文原文，文案保持不变）；
 * - `getSwapExecDomain()`：返回纯编排模块（exec-runner-*）；
 * - `describeStage2PrlBridgeFailure(err)`：第二阶段失败的可恢复提示（缺省回退到 err.message）。
 *
 * 工厂而非模块级单例：宿主端口是调用方作用域里的函数，全局可变单例会让两次绑定互相覆盖，
 * 也让测试之间互相污染。
 */

type TrFn = (zh: string, en: string) => string;
type ErrorLike = { message?: string } | null | undefined;

/** 链/接口客户端命名空间（能力按 `typeof` 探测，未注册即不可用）。 */
export interface SwapAdapterContracts {
  executeNearDclPoolSwap?: (args: Record<string, unknown>) => Promise<unknown>;
  quoteNearDclPoolSwap?: (args: Record<string, unknown>) => Promise<unknown>;
  executeSolanaNativeTransfer?: (args: Record<string, unknown>) => Promise<unknown>;
  executeEvmRawSteps?: (args: Record<string, unknown>) => Promise<unknown>;
  [field: string]: unknown;
}

/** intents 命名空间（只声明中继桥报价）。 */
export interface SwapAdapterIntents {
  quoteRelayBridge?: (args: Record<string, unknown>) => Promise<unknown>;
  [field: string]: unknown;
}

/** 纯编排模块（exec-runner-prl / exec-runner-relay 的对外方法）。 */
export interface SwapExecDomainApi {
  runPrlSwapRoutes?: (ctx: Record<string, unknown>, ports: Record<string, unknown>) => Promise<unknown>;
  runRelaySwapRoutes?: (ctx: Record<string, unknown>, ports: Record<string, unknown>) => Promise<unknown>;
  [field: string]: unknown;
}

/** 适配器工厂端口。 */
export interface SwapExecAdapterPorts {
  t?: TrFn;
  getSwapExecDomain?: () => SwapExecDomainApi | null;
  describeStage2PrlBridgeFailure?: (err: unknown) => string;
}

/**
 * 构建一组执行器适配器。
 */
export function createSwapExecAdapters({ t, getSwapExecDomain, describeStage2PrlBridgeFailure }: SwapExecAdapterPorts = {}) {
  const translate = typeof t === 'function' ? t : (zh: string) => zh;
  const resolveDomain = typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null;
  const describeStage2 = typeof describeStage2PrlBridgeFailure === 'function'
    ? describeStage2PrlBridgeFailure
    : (err: unknown) => ((err as ErrorLike)?.message ? (err as ErrorLike)!.message! : String(err));

  /** 取纯编排模块；缺成员时显式抛双语错误，绝不静默跳过执行。 */
  function execDomain(feature: string): SwapExecDomainApi {
    const domain = resolveDomain ? resolveDomain() : null;
    if (!domain || typeof domain[feature] !== 'function') {
      throw new Error(translate('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
    }
    return domain;
  }

  /* PRL 多段执行适配器：第一阶段 PRL 已换出、第二阶段跨链失败时必须可续。 */
  function buildSwapPrlPorts({ wallet, contracts, basePorts }: { wallet: Record<string, unknown>; contracts: SwapAdapterContracts; basePorts: Record<string, unknown> }) {
    return {
      ...basePorts,
      hasNearDclPoolSwap: typeof contracts.executeNearDclPoolSwap === 'function',
      quoteNearDclPoolSwap: (args: Record<string, unknown>) => contracts.quoteNearDclPoolSwap!(args),
      executeNearDclPoolSwap: (args: Record<string, unknown>) => contracts.executeNearDclPoolSwap!({ wallet, ...args }),
      describeStage2PrlBridgeFailure: (err: unknown) => describeStage2(err)
    };
  }

  function runPrlSwapRoutesViaDomain(ctx: Record<string, unknown>, ports: Record<string, unknown>): Promise<unknown> {
    return execDomain('runPrlSwapRoutes').runPrlSwapRoutes!(ctx, ports);
  }

  /* Super-Aggregator 中继与直连 1Click 适配器：端口只暴露真实存在的链方法。 */
  function buildSwapRelayPorts({ wallet, intents, contracts, basePorts }: { wallet: Record<string, unknown>; intents: SwapAdapterIntents; contracts: SwapAdapterContracts; basePorts: Record<string, unknown> }) {
    return {
      ...basePorts,
      hasExecuteEvmRawSteps: typeof contracts.executeEvmRawSteps === 'function',
      executeSolanaNativeTransfer: (args: Record<string, unknown>) => contracts.executeSolanaNativeTransfer!({ wallet, ...args }),
      quoteRelayBridge: (args: Record<string, unknown>) => intents.quoteRelayBridge!(args),
      executeEvmRawSteps: (args: Record<string, unknown>) => contracts.executeEvmRawSteps!({ wallet, ...args })
    };
  }

  function runRelaySwapRoutesViaDomain(ctx: Record<string, unknown>, ports: Record<string, unknown>): Promise<unknown> {
    return execDomain('runRelaySwapRoutes').runRelaySwapRoutes!(ctx, ports);
  }

  return Object.freeze({
    buildSwapPrlPorts,
    runPrlSwapRoutesViaDomain,
    buildSwapRelayPorts,
    runRelaySwapRoutesViaDomain
  });
}
