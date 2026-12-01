  // Ref Finance / Rhea DCL 的报价唯一实现在 src/chains/near/ref-dex.mjs（池表、滑点最小输出、SmartRouter/直连/2-hop/3-hop/DCL）；
  // SmartRouter→DCL 的回退顺序在 src/domain/swap/near-smart-router.mjs。本分片不再保留任何一份报价算法或池表副本，
  // 只保留：常量透出、两条薄 delegate、1Click 跨链收款地址请求、资产 ID 解析。桥不可用时显式失败（绝不静默重写实现）。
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
  // 资产 ID → 精度表只有一份（Infra）；缺失时退到 resolveTokenDecimals，语义与旧表一致。
  const NEAR_ASSET_DECIMALS = (getInfra() && getInfra().NEAR_ASSET_DECIMALS) || Object.freeze({});

  // 浏览器：Domain 出口把唯一实现发布到 globalThis.NearCAExecution；Node 旧测试：safeRequire 直接加载 ESM。
  const _nearSharedCache = Object.create(null);
  const _nearSharedWarned = Object.create(null);
  function getSharedImplementation(name, relPath) {
    if (_nearSharedCache[name]) return _nearSharedCache[name];
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[name]) || null;
    const mod = bridge || safeRequire(relPath);
    if (mod) {
      _nearSharedCache[name] = mod;
      return mod;
    }
    if (!_nearSharedWarned[name]) {
      _nearSharedWarned[name] = true;
      console.warn(`[legacy] ${name} unavailable (${relPath}); NEAR swap quotes fail explicitly`);
    }
    return null;
  }

  /** 只读委托表：NEAR_DCL_POOLS 的唯一实现在 Chains，这里按访问时点转发，不保留第二份池表。 */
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
  const NEAR_DCL_POOLS = lazilyDelegatedTable(
    () => (getSharedImplementation('nearRefDex', './chains/near/ref-dex.mjs') || {}).NEAR_DCL_POOLS
  );

  /** 注入给 Chains 的端口：RPC、文案、池表都在旧层这一侧提供，Chains 不复制实现。 */
  function nearRefDexDeps() {
    return {
      rpcPost: (body, timeoutMs, signal) => nearRpcQueryWithFallback(body, timeoutMs || 5000, signal)
        .then((resp) => (resp && resp.ok ? resp.data : null)),
      translate: t,
      dclContractId: DCL_CONTRACT_ID,
      dclPools: NEAR_DCL_POOLS,
      smartRouterUrl: REF_SMART_ROUTER_URL
    };
  }

  function nearRefDexUnavailable() {
    return {
      ok: false,
      isDcl: true,
      dclContract: DCL_CONTRACT_ID,
      poolIds: [],
      amountOut: null,
      minAmountOut: '0',
      error: t('NEAR 兑换模块不可用，请更新应用后重试', 'NEAR swap module unavailable; please update the app')
    };
  }

  /** Rhea / Ref CLMM（dclv2.ref-labs.near）报价：委托 Chains 的唯一实现。 */
  async function quoteNearDclPoolSwap({ tokenIn, tokenOut, amountRaw, slippageBps = 100, signal = null } = {}) {
    const refDex = getSharedImplementation('nearRefDex', './chains/near/ref-dex.mjs');
    if (!refDex) return nearRefDexUnavailable();
    return refDex.quoteNearDclPoolSwap({ tokenIn, tokenOut, amountRaw, slippageBps, signal, deps: nearRefDexDeps() });
  }

  /** 只查 SmartRouter 的报价（无路由退 DCL）：委托 Domain 的兑换用例。 */
  async function quoteRefSmartRouterPath({ tokenIn, tokenOut, amountRaw, slippageBps = 100, signal = null } = {}) {
    const smartRouter = getSharedImplementation('nearSmartRouter', './domain/swap/near-smart-router.mjs');
    if (!smartRouter) {
      return {
        ok: false,
        amountOut: null,
        actions: [],
        routeData: null,
        error: t('Ref 流动性路由不可用', 'Ref Finance route unavailable')
      };
    }
    return smartRouter.quoteNearSmartRouterPath({
      tokenIn,
      tokenOut,
      amountRaw,
      slippageBps,
      signal,
      smartRouterUrl: REF_SMART_ROUTER_URL,
      fetchJson: fetchJsonWithTimeout,
      quoteDcl: (req) => quoteNearDclPoolSwap(req),
      translate: t
    });
  }

  /**
   * Generates a 1Click cross-chain deposit address for bridging external assets (e.g. Quantus QTC) into NEAR.
   */
  async function requestCrossChainDepositAddress({
    originAsset = QTC_ORIGIN_ASSET_ID,
    destinationAsset = QTC_NEAR_ASSET_ID,
    amountRaw = '1000000000000',
    nearAccountId
  } = {}) {
    const nearAcct = String(nearAccountId || '').trim();
    if (!nearAcct) {
      return { ok: false, depositAddress: null, deadline: null, minAmountInFormatted: null, error: t('缺少 NEAR 收款账户', 'Missing nearAccountId') };
    }
    try {
      const body = {
        dry: false,
        swapType: 'EXACT_INPUT',
        slippageTolerance: 100,
        originAsset,
        depositType: 'ORIGIN_CHAIN',
        destinationAsset,
        amount: String(amountRaw),
        refundTo: nearAcct,
        refundType: 'INTENTS',
        recipient: nearAcct,
        recipientType: 'DESTINATION_CHAIN',
        deadline: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
        referral: DEFAULT_REFERRAL_ACCOUNT
      };
      const resp = await fetchJsonWithTimeout(
        `${ONECLICK_API_URL}/quote`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        },
        DEFAULT_TIMEOUT_MS
      );
      const data = resp.data || {};
      const q = data.quote || {};
      const depositAddress = q.depositAddress || data.depositAddress || null;
      if (resp.ok && depositAddress) {
        return {
          ok: true,
          depositAddress,
          deadline: q.deadline || body.deadline,
          minAmountInFormatted: q.minAmountInFormatted || q.amountInFormatted || fromBaseUnits(q.minAmountIn || amountRaw, resolveTokenDecimals(originAsset)),
          amountInFormatted: q.amountInFormatted || null,
          amountOutFormatted: q.amountOutFormatted || null,
          error: null
        };
      }
      const errMsg = data.message || data.error || `HTTP ${resp.status || 'ERR'}`;
      return { ok: false, depositAddress: null, deadline: null, minAmountInFormatted: null, error: String(errMsg) };
    } catch (err) {
      return {
        ok: false,
        depositAddress: null,
        deadline: null,
        minAmountInFormatted: null,
        error: err && err.message ? err.message : t('获取跨链收款地址失败', 'Failed to obtain cross-chain deposit address')
      };
    }
  }

  function isPrlAssetId(assetId) {
    const low = String(assetId || '').trim().toLowerCase();
    return low === PRL_PEARL_ASSET_ID || low === PRL_NEAR_ASSET_ID || low === PRL_NEAR_CONTRACT;
  }

  function extractNearTokenContract(assetId) {
    const s = String(assetId || '').trim();
    const low = s.toLowerCase();
    if (low === PRL_PEARL_ASSET_ID || low === PRL_NEAR_ASSET_ID || low === PRL_NEAR_CONTRACT) {
      return PRL_NEAR_CONTRACT;
    }
    if (low === 'nep141:wrap.near' || low === 'wrap.near' || low === 'near') return 'wrap.near';
    if (low === 'nep141:usdt.tether-token.near' || low === 'usdt.tether-token.near') return 'usdt.tether-token.near';
    if (low === NEAR_USDC_ASSET_ID || low === NEAR_USDC_CONTRACT) return NEAR_USDC_CONTRACT;
    if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
    if (low.startsWith('nep141:')) {
      const inner = s.slice('nep141:'.length);
      if (inner && !inner.toLowerCase().endsWith('.omft.near') && !inner.toLowerCase().endsWith('.omdep.near')) {
        return inner;
      }
    }
    return null;
  }

  function resolveOneClickAssetId(tokenOrAssetId, blockchainHint = '') {
    const isObj = tokenOrAssetId && typeof tokenOrAssetId === 'object';
    const rawId = String(isObj ? (tokenOrAssetId.assetId || '') : (tokenOrAssetId || '')).trim();
    if (/^(nep141:|nep245:|1cs_v1:)/i.test(rawId)) return rawId;

    const bc = String(blockchainHint || (isObj ? tokenOrAssetId.blockchain : '') || '').trim().toLowerCase();
    const contractRaw = String(isObj ? (tokenOrAssetId.contractAddress || rawId) : rawId).trim().toLowerCase();
    const symUpper = String(isObj ? (tokenOrAssetId.symbol || '') : '').trim().replace(/^\$/, '').toUpperCase();
    const isNativeSentinel = contractRaw === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
      || contractRaw === 'sol1111111111111111111111111111111111111111'
      || contractRaw === 'so11111111111111111111111111111111111111112'
      || contractRaw.includes(':native:')
      || ((contractRaw === '' || contractRaw === 'native') && ['ETH', 'BNB', 'POL', 'MATIC', 'AVAX', 'OP', 'SOL', 'NEAR', 'HYPE'].includes(symUpper));

    const registry = getTokenRegistry();
    const pools = [];
    if (Array.isArray(_cachedDefuseTokens) && _cachedDefuseTokens.length > 0) pools.push(_cachedDefuseTokens);
    if (registry) {
      if (Array.isArray(registry.LIVE_DEFUSE_TOKENS)) pools.push(registry.LIVE_DEFUSE_TOKENS);
      if (Array.isArray(registry.UNIFIED_CORE_TOKENS)) pools.push(registry.UNIFIED_CORE_TOKENS);
    }

    for (const list of pools) {
      for (const item of list) {
        if (!item || !/^(nep141:|nep245:|1cs_v1:)/i.test(String(item.assetId || ''))) continue;
        const itemBc = String(item.blockchain || '').toLowerCase();
        if (bc && itemBc !== bc) continue;
        const itemContract = String(item.contractAddress || '').trim().toLowerCase();
        if (contractRaw && !isNativeSentinel && itemContract && itemContract === contractRaw) {
          return item.assetId;
        }
      }
    }

    if (bc && symUpper) {
      for (const list of pools) {
        for (const item of list) {
          if (!item || !/^(nep141:|nep245:|1cs_v1:)/i.test(String(item.assetId || ''))) continue;
          if (String(item.blockchain || '').toLowerCase() !== bc) continue;
          if (String(item.symbol || '').trim().toUpperCase() === symUpper) {
            return item.assetId;
          }
        }
      }
    }

    if (isNativeSentinel && bc && typeof EVM_NATIVE_1CLICK_MAP !== 'undefined' && EVM_NATIVE_1CLICK_MAP[bc]) {
      return EVM_NATIVE_1CLICK_MAP[bc];
    }

    return rawId;
  }
