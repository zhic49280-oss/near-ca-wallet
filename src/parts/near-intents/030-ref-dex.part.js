  // Ref/DCL/SmartRouter 薄 delegate（Chains/Domain）；存款地址与资产解析转至 Domain 客户端。
  const REF_SMART_ROUTER_URL = 'https://smartrouter.ref.finance/findPath';
  const DCL_CONTRACT_ID = 'dclv2.ref-labs.near';
  const PRL_PEARL_ASSET_ID = 'nep141:prl.omft.near';
  const PRL_NEAR_ASSET_ID = '1cs_v1:near:nep141:prl.omft.near';
  const PRL_NEAR_CONTRACT = 'prl.omft.near';
  const QTC_ORIGIN_ASSET_ID = 'nep141:qtc.omft.near';
  const QTC_NEAR_ASSET_ID = '1cs_v1:near:nep141:qtc.omft.near';
  const QTC_NEAR_CONTRACT = 'qtc.omft.near';
  const NEAR_USDC_ASSET_ID = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  const NEAR_USDC_CONTRACT = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  const NEAR_ASSET_DECIMALS = (getInfra() && getInfra().NEAR_ASSET_DECIMALS) || Object.freeze({});

  const _nearSharedCache = Object.create(null);
  const _nearSharedWarned = Object.create(null);
  function getSharedImplementation(name, relPath) {
    if (_nearSharedCache[name]) return _nearSharedCache[name];
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[name]) || null;
    const mod = bridge || safeRequire(relPath);
    if (mod) { _nearSharedCache[name] = mod; return mod; }
    if (!_nearSharedWarned[name]) {
      _nearSharedWarned[name] = true;
      console.warn(`[legacy] ${name} unavailable (${relPath}); NEAR swap quotes fail explicitly`);
    }
    return null;
  }

  function lazilyDelegatedTable(read) {
    const empty = Object.freeze({});
    return new Proxy({}, {
      get: (_t, key) => (read() || empty)[key],
      has: (_t, key) => key in (read() || empty),
      ownKeys: () => Reflect.ownKeys(read() || empty),
      getOwnPropertyDescriptor: (_t, key) => {
        const table = read() || empty;
        if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
        return { value: table[key], enumerable: true, configurable: true, writable: false };
      }
    });
  }
  const NEAR_DCL_POOLS = lazilyDelegatedTable(() => (getSharedImplementation('nearRefDex', './chains/near/ref-dex.mjs') || {}).NEAR_DCL_POOLS);

  function nearRefDexDeps() {
    return {
      rpcPost: (body, timeoutMs, signal) => nearRpcQueryWithFallback(body, timeoutMs || 5000, signal).then((resp) => (resp && resp.ok ? resp.data : null)),
      translate: t,
      dclContractId: DCL_CONTRACT_ID,
      dclPools: NEAR_DCL_POOLS,
      smartRouterUrl: REF_SMART_ROUTER_URL
    };
  }

  async function quoteNearDclPoolSwap({ tokenIn, tokenOut, amountRaw, slippageBps = 100, signal = null } = {}) {
    const refDex = getSharedImplementation('nearRefDex', './chains/near/ref-dex.mjs');
    if (!refDex) {
      return {
        ok: false, isDcl: true, dclContract: DCL_CONTRACT_ID, poolIds: [], amountOut: null, minAmountOut: '0',
        error: t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app')
      };
    }
    return refDex.quoteNearDclPoolSwap({ tokenIn, tokenOut, amountRaw, slippageBps, signal, deps: nearRefDexDeps() });
  }

  async function quoteRefSmartRouterPath({ tokenIn, tokenOut, amountRaw, slippageBps = 100, signal = null } = {}) {
    const smartRouter = getSharedImplementation('nearSmartRouter', './domain/swap/near-smart-router.mjs');
    if (!smartRouter) {
      return { ok: false, amountOut: null, actions: [], routeData: null, error: t('Ref 流动性路由不可用', 'Ref Finance route unavailable') };
    }
    return smartRouter.quoteNearSmartRouterPath({
      tokenIn, tokenOut, amountRaw, slippageBps, signal,
      smartRouterUrl: REF_SMART_ROUTER_URL,
      fetchJson: fetchJsonWithTimeout,
      quoteDcl: (req) => quoteNearDclPoolSwap(req),
      translate: t
    });
  }

  function requestCrossChainDepositAddress(params = {}) {
    return requireNearIntentsClient('requestCrossChainDepositAddressClient', './domain/swap/intents-oneclick-client.mjs').requestCrossChainDepositAddressClient(params, {
      oneClickApiUrl: ONECLICK_API_URL,
      defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      fetchJson: fetchJsonWithTimeout,
      fromBaseUnits,
      resolveTokenDecimals,
      translate: t
    });
  }

  function isPrlAssetId(assetId) {
    return requireNearIntentsClient('isPrlAssetId', './domain/swap/intents-constants.mjs').isPrlAssetId(assetId);
  }
  function extractNearTokenContract(assetId) {
    return requireNearIntentsClient('extractNearTokenContract', './domain/swap/intents-constants.mjs').extractNearTokenContract(assetId);
  }
  function resolveOneClickAssetId(tokenOrAssetId, blockchainHint = '') {
    return requireNearIntentsClient('resolveOneClickAssetId', './domain/swap/intents-constants.mjs').resolveOneClickAssetId(tokenOrAssetId, blockchainHint, {
      cachedTokens: _cachedDefuseTokens,
      registry: getTokenRegistry()
    });
  }
