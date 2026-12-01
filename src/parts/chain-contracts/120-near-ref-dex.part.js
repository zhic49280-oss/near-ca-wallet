  // ======================== Ref Finance / Rhea DCL 报价与交换参数 ========================
  // 唯一实现：src/chains/near/{ref-dex,swap-funding,ref-dex-exec}.mjs。
  const _sharedNearIntents = (root && root.NearCAIntents) || null;
  let _nearRefDexWarned = false;
  function _resolveRefBridge(bridgeKey, relPath, warnMsg, errCode, feature) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[bridgeKey]) || null;
    const mod = bridge || safeRequire(relPath);
    if (mod) return mod;
    if (!_nearRefDexWarned) {
      _nearRefDexWarned = true;
      console.warn(warnMsg);
    }
    const err = new Error(t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app'));
    err.code = errCode;
    err.feature = feature;
    throw err;
  }

  function requireNearRefDexChains(feature) {
    return _resolveRefBridge('nearRefDex', './chains/near/ref-dex.mjs', '[legacy] NEAR Ref Dex Chains bridge unavailable; NEAR swap quotes will fail explicitly', 'NEAR_REF_DEX_CHAINS_UNAVAILABLE', feature);
  }
  function requireNearRefDexExec(feature) {
    return _resolveRefBridge('nearRefDexExec', './chains/near/ref-dex-exec.mjs', '[legacy] NEAR Ref Dex Exec Chains bridge unavailable; NEAR swap ops will fail explicitly', 'NEAR_REF_DEX_EXEC_UNAVAILABLE', feature);
  }
  function requireNearSwapFunding(feature) {
    return _resolveRefBridge('nearSwapFunding', './chains/near/swap-funding.mjs', '[legacy] NEAR swap funding Chains bridge unavailable; funding prep will fail explicitly', 'NEAR_SWAP_FUNDING_UNAVAILABLE', feature);
  }

  const _refDexAtLoad = (typeof require === 'function' && safeRequire('./chains/near/ref-dex.mjs')) || null;
  const REF_FINANCE_CONTRACT = (_refDexAtLoad && _refDexAtLoad.REF_FINANCE_CONTRACT) || 'v2.ref-finance.near';
  const REF_SMART_ROUTER_URL = (_sharedNearIntents && _sharedNearIntents.REF_SMART_ROUTER_URL) || (_refDexAtLoad && _refDexAtLoad.REF_SMART_ROUTER_URL) || 'https://smartrouter.ref.finance/findPath';
  const DCL_CONTRACT_ID = (_sharedNearIntents && _sharedNearIntents.DCL_CONTRACT_ID) || (_refDexAtLoad && _refDexAtLoad.DCL_CONTRACT_ID) || 'dclv2.ref-labs.near';
  const WRAP_NEAR_CONTRACT = (_refDexAtLoad && _refDexAtLoad.WRAP_NEAR_CONTRACT) || 'wrap.near';
  const NEAR_USDC_CONTRACT_REF = (_sharedNearIntents && _sharedNearIntents.NEAR_USDC_CONTRACT) || (_refDexAtLoad && _refDexAtLoad.NEAR_USDC_CONTRACT) || '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  const KNOWN_REF_V2_POOLS = (_sharedNearIntents && _sharedNearIntents.KNOWN_REF_V2_POOLS) || (_refDexAtLoad && _refDexAtLoad.KNOWN_REF_V2_POOLS) || {};
  const NEAR_DCL_POOLS = (_sharedNearIntents && _sharedNearIntents.NEAR_DCL_POOLS) || (_refDexAtLoad && _refDexAtLoad.NEAR_DCL_POOLS) || {};

  function nearRefDexDeps() {
    const intents = (root && root.NearCAIntents) || null;
    return {
      rpcPost: nearRpcPostAsync,
      fetchJson: fetchJsonWithTimeout,
      translate: t,
      toUserFriendlyError,
      raceWithGraceWindow,
      withQuoteCacheAndDedup,
      smartRouterUrl: REF_SMART_ROUTER_URL,
      dclContractId: DCL_CONTRACT_ID,
      hubs: ['token.rhealab.near', WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF],
      ...(intents && intents.NEAR_DCL_POOLS ? { dclPools: intents.NEAR_DCL_POOLS } : {}),
      ...(intents && intents.KNOWN_REF_V2_POOLS ? { knownPools: intents.KNOWN_REF_V2_POOLS } : {})
    };
  }

  function resolveNearDclPoolIds(inId, outId) {
    const intents = (root && root.NearCAIntents) || null;
    return requireNearRefDexChains('resolveNearDclPoolIds').resolveNearDclPoolIds(inId, outId, intents && intents.NEAR_DCL_POOLS ? intents.NEAR_DCL_POOLS : undefined);
  }
  function computeSlippageMinAmount(amountOutStr, slippageBps = 100) {
    return requireNearRefDexChains('computeSlippageMinAmount').computeSlippageMinAmount(amountOutStr, slippageBps);
  }
  function normalizeNearRefTokenContract(tokenId) {
    return requireNearRefDexChains('normalizeNearRefToken').normalizeNearRefTokenContract(tokenId);
  }
  function viewNearContractCall(contractId, methodName, argsObj, signal = null) {
    return requireNearAccountChains('viewNearContractCall').viewNearContractCall({ rpcPost: nearRpcPostAsync, contractId, methodName, args: argsObj, timeoutMs: 5000, signal });
  }

  async function quoteNearDclPoolSwap(params = {}) {
    return requireNearRefDexExec('quoteNearDclPoolSwap').quoteNearDclWithFallback({
      refDexChains: requireNearRefDexChains('quoteNearDclPoolSwap'),
      dclContractId: DCL_CONTRACT_ID,
      dclPools: NEAR_DCL_POOLS,
      intentsRef: (root && root.NearCAIntents) || null,
      deps: nearRefDexDeps(),
      translate: t,
      ...params
    });
  }

  async function quoteNearRefFinanceSwap(params = {}) {
    return requireNearRefDexChains('quoteNearRefFinanceSwap').quoteNearRefFinanceSwap({ ...params, deps: nearRefDexDeps() });
  }

  function nearSwapFundingPorts(resolvedWallet) {
    return requireNearRefDexExec('nearSwapFundingPorts').createNearSwapFundingPorts({
      accountChains: requireNearAccountChains('nearSwapFunding'),
      resolvedWallet,
      rpcPost: nearRpcPostAsync,
      signFunctionCall: (call) => api.signAndSendNearFunctionCall(call)
    });
  }

  async function ensureNearNep141StorageRegistered({ resolvedWallet, accountId, tokenContract } = {}) {
    return requireNearSwapFunding('ensureNearNep141StorageRegistered').ensureNep141StorageRegistered({
      accountId, tokenContract, ports: nearSwapFundingPorts(resolvedWallet)
    });
  }

  async function unwrapNearToNativeAsync({ resolvedWallet, accountId, amountYocto } = {}) {
    return requireNearRefDexExec('unwrapNearToNative').unwrapNearToNative({
      resolvedWallet, accountId, amountYocto, wrapContract: WRAP_NEAR_CONTRACT,
      signFunctionCall: (call) => api.signAndSendNearFunctionCall(call)
    });
  }

  async function prepareNearSwapFundingAndStorage({ resolvedWallet, sender, inId, outId, amtStr }) {
    return requireNearSwapFunding('prepareNearSwapFundingAndStorage').prepareNearSwapFunding({
      accountId: sender, inId, outId, amountRaw: amtStr, ports: nearSwapFundingPorts(resolvedWallet)
    });
  }
