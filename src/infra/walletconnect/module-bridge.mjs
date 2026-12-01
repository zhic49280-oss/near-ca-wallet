// Domain · WalletConnect Domain/Chains 模块桥（过渡期唯一实现）。
// 浏览器里旧分片是经典脚本，只能读 globalThis.NearCAExecution.wcDomain / wcChains（由 framework bundle 发布）；
// Node 旧测试/构建期用注入的 requireModule 直接加载 ESM。未就绪时不缓存空值（桥可能比旧分片晚就绪）。
// 只返回模块引用：本模块不含任何签名或密钥能力。
export function createWcModuleBridge({
  host = null,
  requireModule = null,
  errorText = (code) => `${code}`,
  log = typeof console !== 'undefined' && console.warn ? console.warn.bind(console) : null
} = {}) {
  let domain = null;
  let chains = null;
  let warned = false;
  const globalHost = () => host || (typeof globalThis !== 'undefined' ? globalThis : null);

  function loadModules() {
    const g = globalHost();
    const bridge = g && g.NearCAExecution ? g.NearCAExecution : null;
    const bridgedDomain = (bridge && bridge.wcDomain) || null;
    const bridgedChains = (bridge && bridge.wcChains) || null;
    if (bridgedDomain && bridgedChains) return { domain: bridgedDomain, chains: bridgedChains };

    const req = typeof requireModule === 'function' ? requireModule : null;
    const mergedDomain = {};
    if (req) {
      ['wc-pairing', 'wc-session', 'wc-request', 'wc-request-flow'].forEach((name) => {
        const mod = req(`./domain/wallet/${name}.mjs`);
        if (mod) Object.assign(mergedDomain, mod);
      });
    }
    const evm = req ? req('./chains/evm/wc-signer.mjs') : null;
    const solana = req ? req('./chains/solana/wc-signer.mjs') : null;
    const near = req ? req('./chains/near/wc-signer.mjs') : null;
    return {
      domain: bridgedDomain || (Object.keys(mergedDomain).length > 0 ? mergedDomain : null),
      chains: bridgedChains || ((evm || solana || near) ? { evm, solana, near } : null)
    };
  }

  function bridgeError(code) {
    if (!warned) {
      warned = true;
      if (typeof log === 'function') log(`[legacy] WalletConnect Domain/Chains bridge unavailable (${code})`);
    }
    const err = new Error(errorText(code));
    err.code = code;
    return err;
  }

  function requireDomain(feature) {
    if (!domain) domain = loadModules().domain;
    if (domain) return domain;
    const err = bridgeError('WC_DOMAIN_UNAVAILABLE');
    err.feature = feature;
    throw err;
  }

  function requireChains(feature) {
    if (!chains) chains = loadModules().chains;
    if (chains && chains.evm && chains.solana && chains.near) return chains;
    const err = bridgeError('WC_CHAINS_UNAVAILABLE');
    err.feature = feature;
    throw err;
  }

  /** 仅测试用：丢弃缓存，模拟「桥晚就绪」。 */
  function reset() {
    domain = null;
    chains = null;
    warned = false;
  }

  return { requireDomain, requireChains, reset };
}
