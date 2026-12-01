  const _solFeeAtaCache = {};

  let _rpcPoolRegistry = null;
  function getRpcPoolRegistry() {
    if (!_rpcPoolRegistry) {
      const shared = getChainsShared();
      if (shared && typeof shared.appendLocalSolanaProxyEndpoint === 'function') {
        shared.appendLocalSolanaProxyEndpoint(SOLANA_RPC_ENDPOINTS);
      }
      _rpcPoolRegistry = shared.createChainRpcPoolRegistry({
        getInfra,
        shouldCooldown: shouldCooldownRpcError,
        solanaEndpoints: SOLANA_RPC_ENDPOINTS,
        solanaCooldownStore: _solRpcCooldownUntil,
        nearEndpoints: NEAR_RPC_ENDPOINTS,
        nearCooldownStore: _nearRpc429Until,
        getEvmChain: (key) => EVM_CHAINS[key],
        evmCooldownStore: _evmRpcCooldownUntil
      });
    }
    return _rpcPoolRegistry;
  }
  const getSolanaRpcPool = () => getRpcPoolRegistry().getSolanaRpcPool();
  const getNearRpcPool = () => getRpcPoolRegistry().getNearRpcPool();
  const getEvmRpcPool = (chainKey) => getRpcPoolRegistry().getEvmRpcPool(chainKey);

  function translateInfraRequestError(err, infra) {
    return getChainsShared().translateInfraRequestError(err, infra, t);
  }

  function getCryptoEngine() {
    return (
      (typeof globalThis !== 'undefined' && globalThis.NearCACrypto) ||
      (typeof window !== 'undefined' && window.NearCACrypto) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.crypto) ||
      safeRequire('./crypto-engine.js')
    );
  }

  function getTokenRegistry() {
    return (
      (typeof globalThis !== 'undefined' && globalThis.NearCATokens) ||
      (typeof window !== 'undefined' && window.NearCATokens) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.tokens) ||
      safeRequire('./token-registry.js')
    );
  }

  function getEthersLib() {
    return (
      (typeof window !== 'undefined' && window.ethers) ||
      (typeof globalThis !== 'undefined' && globalThis.ethers) ||
      safeRequire('../ethers.umd.min.js')
    );
  }

  function getConfiguredLang() {
    const lang =
      (typeof globalThis !== 'undefined' && globalThis.NearCAState && globalThis.NearCAState.lang) ||
      (typeof globalThis !== 'undefined' && globalThis.state && globalThis.state.currentLang) ||
      null;
    if (!lang) return null;
    return String(lang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }

  function t(zh, en) {
    return getConfiguredLang() === 'en' ? en : zh;
  }

  function toUserFriendlyError(err, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.') {
    return getChainsShared().toUserFriendlyError(err, fallbackZh, fallbackEn, { lang: getConfiguredLang() || 'zh' });
  }

  function createBridgeDispatcher(readBridge, relPath, warnMsg, errCode, errPrefix) {
    let cached = null;
    let warned = false;
    return (name, args) => {
      if (!cached) {
        cached = readBridge() || safeRequire(relPath);
        if (!cached && !warned) {
          warned = true;
          console.warn(warnMsg);
        }
      }
      const fn = cached && cached[name];
      if (typeof fn !== 'function') {
        const err = new Error(`${errPrefix}: ${name}`);
        err.code = errCode;
        throw err;
      }
      return fn(...args);
    };
  }

  const amountsMathCall = createBridgeDispatcher(
    () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.amounts) || null,
    './domain/amounts/base-units.mjs',
    '[legacy] Domain amounts bridge unavailable; amount conversion will throw',
    'DOMAIN_AMOUNTS_UNAVAILABLE',
    'Domain amounts bridge missing'
  );
  const toBaseUnits = (amountInput, decimals) => amountsMathCall('toBaseUnits', [amountInput, decimals]);
  const fromBaseUnits = (baseStr, decimals) => amountsMathCall('fromBaseUnits', [baseStr, decimals]);

  const chainsBytesCall = createBridgeDispatcher(
    () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.bytes) || null,
    './chains/utils/bytes.mjs',
    '[legacy] Chains bytes bridge unavailable; encoding helpers will throw',
    'CHAINS_BYTES_UNAVAILABLE',
    'Chains bytes bridge missing'
  );
  const base58Encode = (bytes) => chainsBytesCall('base58Encode', [bytes]);
  const base58Decode = (str) => chainsBytesCall('base58Decode', [str]);
  const bytesToBase64 = (bytes) => chainsBytesCall('bytesToBase64', [bytes]);
  const base64ToBytes = (b64) => chainsBytesCall('base64ToBytes', [b64]);
  const bytesToHex = (bytes) => chainsBytesCall('bytesToHex', [bytes]);
  const hexToBytes = (hexStr) => chainsBytesCall('hexToBytes', [hexStr]);
  const concatUint8Arrays = (arrs) => chainsBytesCall('concatBytes', [arrs]);
  const decodeCompactU16 = (bytes, offset) => chainsBytesCall('decodeCompactU16', [bytes, offset]);
  const encodeCompactU16 = (n) => chainsBytesCall('encodeCompactU16', [n]);
  const encodeU32LE = (n) => chainsBytesCall('encodeU32LE', [n]);
  const encodeU64LE = (n) => chainsBytesCall('encodeU64LE', [n]);
  const encodeU128LE = (n) => chainsBytesCall('encodeU128LE', [n]);
  const encodeBorshString = (str) => chainsBytesCall('encodeBorshString', [str]);
  const sha256BytesAsync = (data) => chainsBytesCall('sha256BytesAsync', [data]);

  async function deriveMpcEvmAddressAsync(nearAccountId, path = 'ethereum-1') {
    return getChainsShared().deriveMpcEvmAddress({
      nearAccountId,
      path,
      cryptoEngine: getCryptoEngine(),
      translate: t
    });
  }
