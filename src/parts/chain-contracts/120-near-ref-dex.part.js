  // ======================== Ref Finance / Rhea DCL 报价与交换参数 ========================
  // 唯一实现：src/chains/near/ref-dex.mjs（池表解析、滑点最小输出、SmartRouter/直连/2-hop/3-hop/DCL 报价）。
  // 旧分片只保留：NearCAIntents 共享配置与 DCL 报价委托、RPC/HTTP/并发竞速注入、i18n 文案、
  // 以及需要 api.signAndSendNearFunctionCall 的资金准备编排（私钥只在旧层这一侧出现）。
  // 桥接缺失时 console.warn 一次并明确失败，绝不在旧层重写第二份报价算法。

  const _sharedNearIntents = (root && root.NearCAIntents) || null;

  let _nearRefDexChains = null;
  let _nearRefDexChainsWarned = false;
  function getNearRefDexChains() {
    if (_nearRefDexChains) return _nearRefDexChains;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearRefDex) || null;
    const mod = bridge || safeRequire('./chains/near/ref-dex.mjs');
    if (!mod) {
      if (!_nearRefDexChainsWarned) {
        _nearRefDexChainsWarned = true;
        console.warn('[legacy] NEAR Ref Dex Chains bridge unavailable (NearCAExecution.nearRefDex / src/chains/near/ref-dex.mjs); NEAR swap quotes will fail explicitly');
      }
      return null;
    }
    _nearRefDexChains = mod;
    return mod;
  }

  function requireNearRefDexChains(feature) {
    const mod = getNearRefDexChains();
    if (mod) return mod;
    const err = new Error(t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app'));
    err.code = 'NEAR_REF_DEX_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  // Node 旧测试可用 safeRequire 同步拿到真实模块；浏览器要等框架装载后走 NearCAExecution 桥接（这里不探测，避免误报缺桥）。
  const _refDexAtLoad = (typeof require === 'function' && safeRequire('./chains/near/ref-dex.mjs')) || null;
  const REF_FINANCE_CONTRACT = (_refDexAtLoad && _refDexAtLoad.REF_FINANCE_CONTRACT) || 'v2.ref-finance.near';
  const REF_SMART_ROUTER_URL = (_sharedNearIntents && _sharedNearIntents.REF_SMART_ROUTER_URL) || (_refDexAtLoad && _refDexAtLoad.REF_SMART_ROUTER_URL) || 'https://smartrouter.ref.finance/findPath';
  const DCL_CONTRACT_ID = (_sharedNearIntents && _sharedNearIntents.DCL_CONTRACT_ID) || (_refDexAtLoad && _refDexAtLoad.DCL_CONTRACT_ID) || 'dclv2.ref-labs.near';
  const WRAP_NEAR_CONTRACT = (_refDexAtLoad && _refDexAtLoad.WRAP_NEAR_CONTRACT) || 'wrap.near';
  const NEAR_USDC_CONTRACT_REF = (_sharedNearIntents && _sharedNearIntents.NEAR_USDC_CONTRACT) || (_refDexAtLoad && _refDexAtLoad.NEAR_USDC_CONTRACT) || '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  // 池表唯一实现在 Chains（src/chains/near/ref-dex.mjs）；这里只保留旧导出给 140 引用，
  // 运行时查询一律直接读 Chains 的表（见 resolveNearDclPoolIds / nearRefDexDeps），不在这里维护第二份数据。
  const KNOWN_REF_V2_POOLS = (_sharedNearIntents && _sharedNearIntents.KNOWN_REF_V2_POOLS) || (_refDexAtLoad && _refDexAtLoad.KNOWN_REF_V2_POOLS) || {};
  const NEAR_DCL_POOLS = (_sharedNearIntents && _sharedNearIntents.NEAR_DCL_POOLS) || (_refDexAtLoad && _refDexAtLoad.NEAR_DCL_POOLS) || {};

  // 注入给 Chains 的端口：RPC、HTTP、竞速、报价缓存与文案映射都在旧层这一侧提供，Chains 不复制实现。
  // 池表不传时由 Chains 用自带唯一实现；只有 intents 包给出覆盖表时才透传。
  function nearRefDexDeps() {
    const deps = {
      rpcPost: nearRpcPostAsync,
      fetchJson: fetchJsonWithTimeout,
      translate: t,
      toUserFriendlyError,
      raceWithGraceWindow,
      withQuoteCacheAndDedup,
      smartRouterUrl: REF_SMART_ROUTER_URL,
      dclContractId: DCL_CONTRACT_ID,
      hubs: ['token.rhealab.near', WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF]
    };
    const intents = (root && root.NearCAIntents) || null;
    if (intents && intents.NEAR_DCL_POOLS) deps.dclPools = intents.NEAR_DCL_POOLS;
    if (intents && intents.KNOWN_REF_V2_POOLS) deps.knownPools = intents.KNOWN_REF_V2_POOLS;
    return deps;
  }

  function resolveNearDclPoolIds(inId, outId) {
    const intents = (root && root.NearCAIntents) || null;
    return requireNearRefDexChains('resolveNearDclPoolIds').resolveNearDclPoolIds(
      inId,
      outId,
      intents && intents.NEAR_DCL_POOLS ? intents.NEAR_DCL_POOLS : undefined
    );
  }

  function computeSlippageMinAmount(amountOutStr, slippageBps = 100) {
    return requireNearRefDexChains('computeSlippageMinAmount').computeSlippageMinAmount(amountOutStr, slippageBps);
  }

  function normalizeNearRefTokenContract(tokenId) {
    return requireNearRefDexChains('normalizeNearRefToken').normalizeNearRefTokenContract(tokenId);
  }

  function viewNearContractCall(contractId, methodName, argsObj, signal = null) {
    return requireNearAccountChains('viewNearContractCall').viewNearContractCall({
      rpcPost: nearRpcPostAsync,
      contractId,
      methodName,
      args: argsObj,
      timeoutMs: 5000,
      signal
    });
  }

  /**
   * Quotes a swap on Rhea / Ref CLMM (`dclv2.ref-labs.near`) via view call `quote`.
   * 浏览器侧优先委托 NearCAIntents 的共享实现（同一份池表与 RPC 回退）；否则走 Chains 适配器。
   */
  async function quoteNearDclPoolSwap({
    tokenIn,
    tokenOut,
    amountRaw,
    slippageBps = 100,
    signal = null
  } = {}) {
    const chains = requireNearRefDexChains('quoteNearDclPoolSwap');
    const inId = chains.normalizeNearRefTokenContract(tokenIn);
    const outId = chains.normalizeNearRefTokenContract(tokenOut);
    const amtStr = String(amountRaw || '0').trim();
    if (!inId || !outId || inId === outId || !/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
      return { ok: false, isDcl: true, dclContract: DCL_CONTRACT_ID, poolIds: [], amountOut: null, minAmountOut: '0', error: t('报价参数无效', 'Invalid quote parameters') };
    }
    const poolIdsList = chains.resolveNearDclPoolIds(inId, outId, NEAR_DCL_POOLS);
    if (poolIdsList.length === 0) {
      return { ok: false, isDcl: true, dclContract: DCL_CONTRACT_ID, poolIds: [], amountOut: null, minAmountOut: '0', error: t('未配置该交易对 DCL 池', 'No DCL pool configured for this pair') };
    }

    const intentsRef = (root && root.NearCAIntents) || null;
    if (intentsRef && typeof intentsRef.quoteNearDclPoolSwap === 'function') {
      const delegated = await intentsRef.quoteNearDclPoolSwap({
        tokenIn: inId,
        tokenOut: outId,
        amountRaw: amtStr,
        slippageBps,
        signal
      });
      if (delegated && delegated.ok) {
        return {
          ...delegated,
          contractId: DCL_CONTRACT_ID,
          label: 'Rhea CLMM (dclv2.ref-labs.near)',
          routeSource: 'Ref DCL',
          tokenIn: inId,
          tokenOut: outId,
          amountIn: amtStr
        };
      }
      return delegated || { ok: false, isDcl: true, dclContract: DCL_CONTRACT_ID, poolIds: [poolIdsList[0]], amountOut: null, minAmountOut: '0', error: t('流动池暂无可用报价', 'Liquidity pool returned zero quote') };
    }

    return chains.quoteNearDclPoolSwap({
      tokenIn: inId,
      tokenOut: outId,
      amountRaw: amtStr,
      slippageBps,
      signal,
      deps: nearRefDexDeps()
    });
  }

  /**
   * Quotes an on-chain NEAR NEP-141 swap via Ref Finance SmartRouter + direct v2.ref-finance.near pools + 2-hop + Rhea DCL.
   */
  async function quoteNearRefFinanceSwap({
    tokenIn,
    tokenOut,
    amountRaw,
    slippageBps = 100,
    signal = null
  } = {}) {
    return requireNearRefDexChains('quoteNearRefFinanceSwap').quoteNearRefFinanceSwap({
      tokenIn,
      tokenOut,
      amountRaw,
      slippageBps,
      signal,
      deps: nearRefDexDeps()
    });
  }

  // NEP-141 存储押金 / wNEAR 充值准备的唯一实现在 Chains：src/chains/near/swap-funding.mjs
  // （纯计划 planNearSwapFunding + resolveStorageDepositYocto 可单测，RPC/签名端口由这里注入）。
  // 浏览器走 globalThis.NearCAExecution.nearSwapFunding，Node 旧测试 safeRequire 同一模块；缺桥显式失败。
  let _nearSwapFundingBridge = null;
  let _nearSwapFundingWarned = false;
  function getNearSwapFunding() {
    if (_nearSwapFundingBridge) return _nearSwapFundingBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearSwapFunding) || null;
    const mod = bridge || safeRequire('./chains/near/swap-funding.mjs');
    if (!mod) {
      if (!_nearSwapFundingWarned) {
        _nearSwapFundingWarned = true;
        console.warn('[legacy] NEAR swap funding Chains bridge unavailable (NearCAExecution.nearSwapFunding / src/chains/near/swap-funding.mjs); funding and storage prep will fail explicitly');
      }
      return null;
    }
    _nearSwapFundingBridge = mod;
    return mod;
  }
  function requireNearSwapFunding(feature) {
    const mod = getNearSwapFunding();
    if (mod) return mod;
    const err = new Error(t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app'));
    err.code = 'NEAR_SWAP_FUNDING_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  /** 端口：RPC 只读（账户模块唯一实现）+ 签名广播（私钥只在本层）。 */
  function nearSwapFundingPorts(resolvedWallet) {
    const accountChains = requireNearAccountChains('nearSwapFunding');
    return {
      queryStorageBalance: (contractId, accountId) => accountChains.queryNearStorageBalance({
        rpcPost: nearRpcPostAsync, contractId, accountId
      }),
      queryStorageMinimum: (contractId) => accountChains.queryNearStorageMinimum({
        rpcPost: nearRpcPostAsync, contractId
      }),
      queryFtBalance: (contractId, accountId) => accountChains.queryNearFtBalance({
        rpcPost: nearRpcPostAsync, contractId, accountId
      }),
      sendFunctionCall: (params) => api.signAndSendNearFunctionCall({
        accountId: params.accountId,
        publicKeyStr: resolvedWallet.nearPublicKey,
        privateKeyStr: resolvedWallet.nearPrivateKey,
        receiverId: params.receiverId,
        methodName: params.methodName,
        argsJson: params.argsJson,
        gas: params.gas,
        depositYocto: params.depositYocto
      })
    };
  }

  async function ensureNearNep141StorageRegistered({ resolvedWallet, accountId, tokenContract } = {}) {
    return requireNearSwapFunding('ensureNearNep141StorageRegistered').ensureNep141StorageRegistered({
      accountId,
      tokenContract,
      ports: nearSwapFundingPorts(resolvedWallet)
    });
  }

  async function unwrapNearToNativeAsync({ resolvedWallet, accountId, amountYocto } = {}) {
    const acct = String(accountId || '').trim();
    const amt = String(amountYocto || '0').trim();
    if (!resolvedWallet || !acct || !/^\d+$/.test(amt) || BigInt(amt) <= 0n) return null;
    return api.signAndSendNearFunctionCall({
      accountId: acct,
      publicKeyStr: resolvedWallet.nearPublicKey,
      privateKeyStr: resolvedWallet.nearPrivateKey,
      receiverId: WRAP_NEAR_CONTRACT,
      methodName: 'near_withdraw',
      argsJson: JSON.stringify({ amount: amt }),
      gas: '30000000000000',
      depositYocto: '1'
    });
  }

  async function prepareNearSwapFundingAndStorage({ resolvedWallet, sender, inId, outId, amtStr }) {
    return requireNearSwapFunding('prepareNearSwapFundingAndStorage').prepareNearSwapFunding({
      accountId: sender,
      inId,
      outId,
      amountRaw: amtStr,
      ports: nearSwapFundingPorts(resolvedWallet)
    });
  }
