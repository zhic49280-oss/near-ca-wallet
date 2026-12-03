// Infra · WalletConnect Domain/Chains 模块桥（端口 + Node requireModule 注入）。
// 只返回模块引用：本模块不含任何签名或密钥能力。
//
// 类型口径：桥接对象一律按「对象表」处理（Domain/Chains 模块由组合根注入或 Node require 得到），
// 错误码（WC_DOMAIN_UNAVAILABLE / WC_CHAINS_UNAVAILABLE）与 warn 文案逐字保留。

/** 注入的 Domain 模块表（键由 Domain 决定，Infra 只合并转发）。 */
export interface WcDomainBag {
  [key: string]: unknown;
}

/** 注入/装载的 Chains 端口（evm/solana/near 三个签名面齐全才算可用）。 */
export interface WcChainsPort {
  evm?: unknown;
  solana?: unknown;
  near?: unknown;
}

/** 桥接错误（带稳定 code 与可选 feature，供上层区分是哪个能力缺失）。 */
interface WcBridgeError extends Error {
  code?: string;
  feature?: string;
}

export function createWcModuleBridge({
  domain: injectedDomain = null,
  chains: injectedChains = null,
  getDomain = null,
  getChains = null,
  requireModule = null,
  errorText = (code: string) => `${code}`,
  log = typeof console !== 'undefined' && console.warn ? console.warn.bind(console) : null
}: {
  domain?: WcDomainBag | null;
  chains?: WcChainsPort | null;
  getDomain?: (() => WcDomainBag | null) | null;
  getChains?: (() => WcChainsPort | null) | null;
  requireModule?: ((id: string) => unknown) | null;
  errorText?: (code: string) => string;
  log?: ((...args: unknown[]) => void) | null;
} = {}) {
  let domain: WcDomainBag | null = null;
  let chains: WcChainsPort | null = null;
  let warned = false;

  function loadModules(): { domain: WcDomainBag | null; chains: WcChainsPort | null } {
    const portDomain = (typeof getDomain === 'function' ? getDomain() : null) || injectedDomain || null;
    const portChains = (typeof getChains === 'function' ? getChains() : null) || injectedChains || null;
    if (portDomain && portChains) return { domain: portDomain, chains: portChains };

    const req: ((id: string) => unknown) | null = typeof requireModule === 'function' ? requireModule : null;
    const mergedDomain: WcDomainBag = {};
    if (req) {
      ['wc-pairing', 'wc-session', 'wc-request', 'wc-request-flow'].forEach((name) => {
        const mod = req(`./domain/wallet/${name}.mjs`);
        if (mod) Object.assign(mergedDomain, mod);
      });
    }
    const evm = req ? req('./chains/evm/wc-signer.mjs') : null;
    const solana = req ? req('./chains/solana/wc-signer.ts') : null;
    const near = req ? req('./chains/near/wc-signer.ts') : null;
    return {
      domain: portDomain || (Object.keys(mergedDomain).length > 0 ? mergedDomain : null),
      chains: portChains || ((evm || solana || near) ? { evm, solana, near } : null)
    };
  }

  function bridgeError(code: string): WcBridgeError {
    if (!warned) {
      warned = true;
      if (typeof log === 'function') log(`[legacy] WalletConnect Domain/Chains bridge unavailable (${code})`);
    }
    const err = new Error(errorText(code)) as WcBridgeError;
    err.code = code;
    return err;
  }

  function requireDomain(feature: string): WcDomainBag {
    if (!domain) domain = loadModules().domain;
    if (domain) return domain;
    const err = bridgeError('WC_DOMAIN_UNAVAILABLE');
    err.feature = feature;
    throw err;
  }

  function requireChains(feature: string): WcChainsPort & { evm: unknown; solana: unknown; near: unknown } {
    if (!chains) chains = loadModules().chains;
    if (chains && chains.evm && chains.solana && chains.near) {
      return chains as WcChainsPort & { evm: unknown; solana: unknown; near: unknown };
    }
    const err = bridgeError('WC_CHAINS_UNAVAILABLE');
    err.feature = feature;
    throw err;
  }

  /** 仅测试用：丢弃缓存，模拟「桥晚就绪」。 */
  function reset(): void {
    domain = null;
    chains = null;
    warned = false;
  }

  return { requireDomain, requireChains, reset };
}
