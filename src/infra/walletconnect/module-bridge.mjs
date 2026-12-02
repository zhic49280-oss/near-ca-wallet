// Infra · WalletConnect Domain/Chains 模块桥（端口 + Node requireModule 注入）。
// 只返回模块引用：本模块不含任何签名或密钥能力。
export function createWcModuleBridge({
  domain: injectedDomain = null,
  chains: injectedChains = null,
  getDomain = null,
  getChains = null,
  requireModule = null,
  errorText = (code) => `${code}`,
  log = typeof console !== 'undefined' && console.warn ? console.warn.bind(console) : null
} = {}) {
  let domain = null;
  let chains = null;
  let warned = false;

  function loadModules() {
    const portDomain = (typeof getDomain === 'function' ? getDomain() : null) || injectedDomain || null;
    const portChains = (typeof getChains === 'function' ? getChains() : null) || injectedChains || null;
    if (portDomain && portChains) return { domain: portDomain, chains: portChains };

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
      domain: portDomain || (Object.keys(mergedDomain).length > 0 ? mergedDomain : null),
      chains: portChains || ((evm || solana || near) ? { evm, solana, near } : null)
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
