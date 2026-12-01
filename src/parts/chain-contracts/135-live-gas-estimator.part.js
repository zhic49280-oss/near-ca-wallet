  // ==================== Live Native Gas & Exact MAX Sweep Estimator（薄 delegate） ====================
  // 拆分（卡 C2-RPCGAS）：
  //   src/chains/gas/estimator.mjs              链上只读端口（gasPrice/优先级费/view_account/存储押金/UTXO/费率）
  //   src/domain/amounts/gas-plan.mjs           纯策略（优先级费分位、EVM/NEAR/UTXO 费用计划、路由分析、TTL、暴涨判定）
  //   src/domain/amounts/gas-estimate-service.mjs 编排（缓存 TTL + 暴涨保护 + 默认 buffer 回退）
  // 本分片只做端口注入、钱包→只读视图投影与显式回退：桥接不可用时返回 isLive:false 的默认 buffer，
  // 绝不伪造「实时」Gas；失败链的 exactFeeBaseUnits 保持 null（UI 显示 --，不写 0）。

  let _gasModules = null;
  let _gasModulesWarned = false;
  function getGasModules() {
    if (_gasModules) return _gasModules;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.gas) || null;
    const plan = bridge || safeRequire('./domain/amounts/gas-plan.mjs');
    const service = bridge || safeRequire('./domain/amounts/gas-estimate-service.mjs');
    const estimator = bridge || safeRequire('./chains/gas/index.mjs');
    if (!plan || !service || !estimator) {
      if (!_gasModulesWarned) {
        _gasModulesWarned = true;
        console.warn('[legacy] Gas bridge unavailable (NearCAExecution.gas / src/domain/amounts / src/chains/gas); estimates fall back to static buffers (isLive=false)');
      }
      return null;
    }
    _gasModules = { plan, service, estimator };
    return _gasModules;
  }

  let _gasService = null;
  function getGasService() {
    if (_gasService) return _gasService;
    const modules = getGasModules();
    if (!modules) return null;
    const estimator = modules.estimator.createGasEstimator({
      rpc: {
        solanaCall: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
        evmCall: (chainKey, payload, timeoutMs) => callEvmRpc(chainKey, payload, timeoutMs),
        nearPost: (payload, timeoutMs) => nearRpcPostAsync(payload, timeoutMs),
        viewNear: (contractId, methodName, args) => viewNearContractCall(contractId, methodName, args)
      },
      utxo: {
        btcUtxos: (address) => btcApiRequestJson(`/address/${encodeURIComponent(address)}/utxo`, {}, 5000),
        btcFeeRate: (timeoutMs) => fetchBtcFeeRateSatVb(timeoutMs),
        pearlUtxos: (address) => pearlBlockbookRequest(`/api/v2/utxo/${encodeURIComponent(address)}?confirmed=false`),
        pearlFeeRate: () => pearlBlockbookRequest('/api/v2/estimatefee/2')
      }
    });
    _gasService = modules.service.createGasEstimationService({
      estimator,
      fallbacks: DEFAULT_GAS_BUFFERS,
      evmChains: EVM_CHAINS,
      now: () => Date.now()
    });
    return _gasService;
  }

  /** 钱包 → 只读视图：Domain 只拿到地址/余额快照，绝不接触私钥/助记词。 */
  function buildGasAccountView(wallet, includeEvmSender = false) {
    if (!wallet) return null;
    return {
      evmAddress: includeEvmSender ? resolveWalletEvmSender(wallet) : (wallet.mpcEvmAddress || wallet.evmAddress || null),
      solAddress: wallet.solAddress || null,
      solAtaMints: wallet.solAtaMints || null,
      splBalances: wallet.splBalances || null,
      nearAccountId: wallet.nearNamedAccount || wallet.nearAddress || null,
      nearNep141Balances: wallet.nearNep141Balances || null,
      btcAddress: wallet.btcAddress || null,
      prlAddress: wallet.address || null,
      hasEvmKey: Boolean(wallet.evmPrivateKey),
      hasSolSeed: Boolean(wallet.solPrivateSeedHex)
    };
  }

  function fallbackGasEstimate(chainKey, mode) {
    return {
      chain: chainKey,
      kind: mode,
      gasReserve: Number(DEFAULT_GAS_BUFFERS[chainKey] || 0),
      exactFeeBaseUnits: null,
      liveBalanceBaseUnits: null,
      isLive: false,
      meta: {}
    };
  }

  async function estimateLiveNativeGasAsync({
    wallet = null,
    chain,
    kind = 'transfer',
    fromToken = null,
    toToken = null,
    quoteData = null,
    isNewSolAta = null
  } = {}) {
    const chainKey = String(chain || '').toLowerCase();
    const mode = kind === 'dex_swap' ? 'dex_swap' : 'transfer';
    const service = getGasService();
    if (!service) return fallbackGasEstimate(chainKey, mode);
    try {
      return await service.estimateLiveNativeGas({
        account: buildGasAccountView(wallet, Boolean(EVM_CHAINS[chainKey])),
        chain: chainKey,
        kind: mode,
        fromToken,
        toToken,
        quoteData,
        isNewSolAta
      });
    } catch (_) {
      return fallbackGasEstimate(chainKey, mode);
    }
  }

  async function estimateDestDexGasAsync({ chainKey, wallet = null, isNewSolAta = false } = {}) {
    const ck = String(chainKey || '').trim().toLowerCase();
    const service = getGasService();
    if (!service) {
      return {
        chain: ck,
        chainKey: ck,
        kind: 'dest_dex',
        gasReserve: Number(DEFAULT_GAS_BUFFERS[ck] || 0),
        exactFeeBaseUnits: null,
        isLive: false,
        isNewSolAta: Boolean(isNewSolAta),
        meta: {}
      };
    }
    try {
      return await service.estimateDestDexGas({
        chainKey: ck,
        account: buildGasAccountView(wallet, Boolean(EVM_CHAINS[ck])),
        isNewSolAta
      });
    } catch (_) {
      return {
        chain: ck,
        chainKey: ck,
        kind: 'dest_dex',
        gasReserve: Number(DEFAULT_GAS_BUFFERS[ck] || 0),
        exactFeeBaseUnits: null,
        isLive: false,
        isNewSolAta: Boolean(isNewSolAta),
        meta: {}
      };
    }
  }
