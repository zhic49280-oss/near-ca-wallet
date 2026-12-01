// GENERATED FILE: assembled by scripts/build-parts.js from src/parts/near-intents/*.part.js. Edit the parts, then run npm run build.
(function (root) {
  'use strict';

  const NEXUS_ENDPOINTS = (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
  const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
  const FASTNEAR_RPC_URL = 'https://free.rpc.fastnear.com';
  const NEAR_RPC_ENDPOINTS = NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS || (NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS = [FASTNEAR_RPC_URL, 'https://near.drpc.org', NEAR_RPC_URL]);
  const FASTNEAR_API_URL = 'https://api.fastnear.com';
  const ONECLICK_API_URL = 'https://1click.chaindefuser.com/v0';
  const SOLVER_RELAY_URL = 'https://solver-relay-v2.chaindefuser.com/rpc';
  const INTENTS_CONTRACT_ID = 'intents.near';
  const DEFAULT_REFERRAL_ACCOUNT = 'zhic49280.near';
  const APP_FEE_CONFIG = {
    SWAP_CROSS_CHAIN_BPS: 25,
    SWAP_SAME_CHAIN_BPS: 0,
    SEND_CROSS_CHAIN_BPS: 25,
    CONFIDENTIAL_MIN_FEE_USD: 0.01
  };
  const DEFAULT_TIMEOUT_MS = 8000;
  const JUPITER_BASE_URL = (root && root.NEXUS_JUPITER_BASE_URL) || NEXUS_ENDPOINTS.JUPITER_BASE_URL || (NEXUS_ENDPOINTS.JUPITER_BASE_URL = 'https://lite-api.jup.ag');
  const _rpc429Until = root.__nearRpc429Until || (root.__nearRpc429Until = Object.create(null));
  const _quoteCache = new Map();
  const _quoteInFlight = new Map();

  const NETWORK_LABELS = {
    near: 'NEAR Protocol',
    eth: 'Ethereum',
    bsc: 'BNB Smart Chain (BSC)',
    base: 'Base',
    arb: 'Arbitrum One',
    sol: 'Solana',
    tron: 'TRON',
    btc: 'Bitcoin',
    hood: 'Robinhood Chain',
    arc: 'Arc Network',
    qtc: 'Quantus Network',
    hypercore: 'Hyperliquid',
    op: 'Optimism',
    pol: 'Polygon',
    avax: 'Avalanche',
    sui: 'Sui',
    ton: 'TON',
    aptos: 'Aptos',
    bera: 'Berachain',
    gnosis: 'Gnosis',
    scroll: 'Scroll',
    doge: 'Dogecoin',
    xrp: 'XRP Ledger',
    ltc: 'Litecoin',
    bch: 'Bitcoin Cash',
    zec: 'Zcash',
    xlm: 'Stellar',
    ada: 'Cardano'
  };

  let _cachedDefuseTokens = [];

  function safeRequire(relPath) {
    if (typeof require !== 'function') return null;
    try {
      return require(relPath);
    } catch (_) {
      return null;
    }
  }

  function getInfra() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js');
  }

  // 把 infra 层的请求错误码翻译成用户可读文案（infra 本身不做国际化）
  function translateInfraRequestError(err, infra) {
    if (err && infra) {
      if (err.code === infra.ERR_TIMEOUT) {
        const e = new Error(t('网络请求超时', 'Request timeout'));
        e.name = 'AbortError';
        return e;
      }
      if (err.code === infra.ERR_ABORTED) {
        const e = new Error(t('请求已取消', 'Request aborted'));
        e.name = 'AbortError';
        return e;
      }
    }
    return err;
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

  function getContractsEngine() {
    return (
      (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) ||
      (typeof window !== 'undefined' && window.NearCAContracts) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.contracts) ||
      safeRequire('./chain-contracts.js')
    );
  }

  function getLang() {
    const lang =
      (typeof globalThis !== 'undefined' && globalThis.NearCAState && globalThis.NearCAState.lang) ||
      (typeof globalThis !== 'undefined' && globalThis.state && globalThis.state.currentLang) ||
      'en';
    return String(lang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }

  function t(zh, en) {
    return getLang() === 'zh' ? zh : en;
  }

  function bytesToBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(arr).toString('base64');
    }
    let bin = '';
    for (let i = 0; i < arr.length; i++) {
      bin += String.fromCharCode(arr[i]);
    }
    return btoa(bin);
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(String(str));
    return bytesToBase64(bytes);
  }

  // 金额换算唯一实现：src/domain/swap/amounts.mjs（浏览器走 NearCAFramework，Node 走 safeRequire）。
  let _amountsDomainCache;
  function getAmountsDomain() {
    if (_amountsDomainCache !== undefined) return _amountsDomainCache;
    const hasAll = (m) => m && typeof m.toBaseUnits === 'function' && typeof m.fromBaseUnits === 'function' && typeof m.normalizeDecimalInput === 'function';
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    if (hasAll(bridge)) return (_amountsDomainCache = bridge);
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (hasAll(fw) && fw.toBaseUnits !== toBaseUnits) return (_amountsDomainCache = fw);
    const mod = safeRequire('./domain/swap/amounts.mjs');
    if (hasAll(mod)) return (_amountsDomainCache = mod);
    return null;
  }

  function requireAmountsDomain() {
    const domain = getAmountsDomain();
    if (!domain) throw new Error('Amount converter unavailable (src/domain/swap/amounts.mjs missing); run npm run build');
    return domain;
  }

  function normalizeDecimalInput(value) {
    return requireAmountsDomain().normalizeDecimalInput(value);
  }

  function toBaseUnits(amountInput, decimals) {
    return requireAmountsDomain().toBaseUnits(amountInput, decimals);
  }

  function fromBaseUnits(baseStr, decimals) {
    return requireAmountsDomain().fromBaseUnits(baseStr, decimals);
  }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const infra = getInfra();
    if (!infra) throw new Error('fetch API unavailable');
    try {
      return await infra.requestJson(url, options, timeoutMs);
    } catch (err) {
      throw translateInfraRequestError(err, infra);
    }
  }

  function resolveTokenDecimals(assetId, blockchainHint = '') {
    const idStr = String(assetId || '');
    const idLower = idStr.toLowerCase();
    const registry = getTokenRegistry();
    if (registry) {
      const lookupFn = registry.findTokenByAssetId || registry.getTokenByAssetId;
      if (typeof lookupFn === 'function') {
        const found = blockchainHint ? lookupFn(idStr, blockchainHint) : lookupFn(idStr);
        if (found && typeof found.decimals === 'number') return found.decimals;
      }
      const collections = [
        registry.UNIFIED_CORE_TOKENS,
        registry.ALL_DEFUSE_TOKENS,
        registry.CORE_TOKENS,
        registry.PEARL_DEFUSE_TOKEN ? [registry.PEARL_DEFUSE_TOKEN] : null,
        ...(registry.DEX_CHAIN_TOKENS ? Object.values(registry.DEX_CHAIN_TOKENS) : [])
      ];
      for (const col of collections) {
        if (Array.isArray(col)) {
          const hit = col.find((item) => {
            if (!item || String(item.assetId || '').toLowerCase() !== idLower) return false;
            if (blockchainHint && item.blockchain) {
              return String(item.blockchain).toLowerCase() === String(blockchainHint).toLowerCase();
            }
            return true;
          });
          if (hit && typeof hit.decimals === 'number') return hit.decimals;
        }
      }
    }
    const cachedHit = _cachedDefuseTokens.find((item) => item && String(item.assetId || '').toLowerCase() === idLower);
    if (cachedHit && typeof cachedHit.decimals === 'number') return cachedHit.decimals;

    if (idLower === 'nep141:wrap.near' || idLower === 'near') return 24;
    if (idLower.includes('prl.omft.near')) return 8;
    if (idLower.includes('qtc.omft.near')) return 12;
    if (idLower.includes('btc.omft.near')) return 8;
    if (idLower.includes('sol.omft.near')) return 9;
    if (idLower.includes('eth.omft.near') || idLower.includes('eth.bridge.near')) return 18;
    if (idLower.includes('tron-') || idLower === 'nep141:usdt.tether-token.near' || idLower === NEAR_USDC_ASSET_ID || (idLower.startsWith('nep141:') && (idLower.includes('usdt') || idLower.includes('usdc')))) {
      return 6;
    }
    return 18;
  }

  // NEAR RPC 确定性错误归类唯一实现：src/infra/near-rpc-errors.mjs（经 infra/index 的 rpc-pool 转出）。
  function isUnknownNearAccountError(rpcError) {
    const infra = getInfra();
    return Boolean(infra && typeof infra.isUnknownNearAccountError === 'function' && infra.isUnknownNearAccountError(rpcError));
  }

  let _nearRpcPool = null;
  function getNearRpcPool() {
    if (!_nearRpcPool) {
      _nearRpcPool = getInfra().createRpcPool({
        endpoints: NEAR_RPC_ENDPOINTS,
        defaultCooldownMs: 90_000,
        cooldownStore: _rpc429Until
      });
    }
    return _nearRpcPool;
  }

  async function _execNearRpcQueryWithFallback(body, timeoutMs, signal = null) {
    const infra = getInfra();
    const pool = getNearRpcPool();
    let lastResp = null;
    try {
      return await pool.run(
        async (rpcUrl, legSig) => {
          const resp = await fetchJsonWithTimeout(
            rpcUrl,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body,
              signal: legSig
            },
            timeoutMs
          );
          const decision = typeof infra.classifyNearRpcResponse === 'function'
            ? infra.classifyNearRpcResponse(resp)
            : { action: resp && resp.ok && resp.data && (!resp.data.error || (resp.data.error && isUnknownNearAccountError(resp.data.error))) ? 'success' : 'retry', cooldownMs: 30_000 };
          if (decision.action === 'success') return infra.success(resp);
          lastResp = resp;
          return infra.retry(decision.cooldownMs);
        },
        { signal }
      );
    } catch (err) {
      if (err && err.code === infra.ERR_ABORTED) {
        throw translateInfraRequestError(err, infra);
      }
      if (signal && signal.aborted) {
        const abortErr = new Error(t('请求已取消', 'Request aborted'));
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return lastResp;
    }
  }

  // 单飞去重唯一实现：src/infra/cache.mjs（经 infra/index 的 http 转出）。缺 Infra 时退化为不合并的直连。
  let _rpcInFlightDeduper = null;
  function getRpcInFlightDeduper() {
    if (_rpcInFlightDeduper) return _rpcInFlightDeduper;
    const infra = getInfra();
    if (!infra || typeof infra.createInFlightDeduper !== 'function') return null;
    _rpcInFlightDeduper = infra.createInFlightDeduper({
      makeAbortError: () => {
        const e = new Error(t('请求已取消', 'Request aborted'));
        e.name = 'AbortError';
        return e;
      }
    });
    return _rpcInFlightDeduper;
  }

  async function nearRpcQueryWithFallback(payloadObj, timeoutMs = 4500, signal = null) {
    if (signal && signal.aborted) {
      const abortErr = new Error(t('请求已取消', 'Request aborted'));
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const body = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
    const deduper = getRpcInFlightDeduper();
    if (!deduper) return _execNearRpcQueryWithFallback(body, timeoutMs, signal);
    return deduper.run(
      body,
      (legSig) => _execNearRpcQueryWithFallback(body, timeoutMs, legSig),
      { signal }
    );
  }

  /**
   * Queries NEAR Mainnet view_account for a named (.near) or 64-hex implicit account.
   * Returns NEAR balance as a number, 0 if UNKNOWN_ACCOUNT, or null if RPC fails.
   */
  async function fetchNearNativeBalance(nearAccountId) {
    const accountId = String(nearAccountId || '').trim();
    if (!accountId) return 0;

    const resp = await nearRpcQueryWithFallback(
      {
        jsonrpc: '2.0',
        id: 'near-view-account',
        method: 'query',
        params: {
          request_type: 'view_account',
          finality: 'final',
          account_id: accountId
        }
      },
      5000
    ).catch(() => null);

    if (!resp || !resp.ok || !resp.data) return null;
    if (resp.data.error) {
      return isUnknownNearAccountError(resp.data.error) ? 0 : null;
    }
    if (resp.data.result && resp.data.result.amount !== undefined) {
      return Number(fromBaseUnits(String(resp.data.result.amount), 24));
    }
    return null;
  }

  // ===== 价格服务绑定（原 020-prices 分片并入；唯一实现在 src/infra/prices*.mjs）=====
  // 本段只做依赖注入与缓存引用转发，不内置任何默认价格；缺 Infra 时返回 null（UI 显示 --）。
  let _priceServiceCache = null;
  let _priceInfraWarned = false;

  function warnPriceInfraFallback() {
    if (_priceInfraWarned) return;
    _priceInfraWarned = true;
    console.warn('[prices] Infra price service unavailable; returning no prices (UI shows --)');
  }

  function getPriceService() {
    if (_priceServiceCache) return _priceServiceCache;
    const infra = getInfra();
    if (!infra || typeof infra.createPriceService !== 'function') return null;
    _priceServiceCache = infra.createPriceService({
      requestJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options, timeoutMs),
      getRegistry: () => getTokenRegistry(),
      normalizeDefuseToken: (item) => normalizeDefuseToken(item),
      fetchNearFtMetadataIcons: (tokens, sanitize) => fetchNearFtMetadataIcons(tokens, sanitize),
      fromBaseUnits: (raw, decimals) => fromBaseUnits(raw, decimals),
      constants: {
        oneClickApiUrl: ONECLICK_API_URL,
        jupiterBaseUrl: JUPITER_BASE_URL,
        solDexscreenMints: SOL_DEXSCREENER_MINTS,
        arcUsdcContract: ARC_USDC_CONTRACT,
        evmNativeSentinelLower: EVM_NATIVE_SENTINEL_LOWER,
        deadSymbolRegex: DEAD_ONECLICK_SYMBOL_REGEX,
        networkLabels: NETWORK_LABELS
      },
      storage: typeof localStorage !== 'undefined' ? localStorage : null,
      fetchRef: () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
      now: () => Date.now()
    });
    return _priceServiceCache;
  }

  function seedLivePricesCache(cachedData, maybeTs = null) {
    const service = getPriceService();
    if (!service) {
      warnPriceInfraFallback();
      return;
    }
    service.seedCache(cachedData, maybeTs);
    const catalog = service.getCatalog();
    if (Array.isArray(catalog)) _cachedDefuseTokens = catalog;
  }

  /**
   * 拉取 1Click 目录 + 各辅助行情源的实时价格。
   * 返回 token 列表（价格缺失为 null）；所有来源失败且无历史目录时返回 null。
   */
  async function fetchLiveDefuseTokenPrices(opts = {}) {
    const service = getPriceService();
    if (!service) {
      warnPriceInfraFallback();
      return null;
    }
    const list = await service.fetchLiveTokenPrices(opts);
    if (Array.isArray(list) && list.length > 0) _cachedDefuseTokens = list;
    return list;
  }

