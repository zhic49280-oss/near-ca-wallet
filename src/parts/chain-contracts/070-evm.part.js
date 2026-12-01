  // ==================== EVM RPC & Smart Contract Execution（薄 delegate） ====================
  let _evmChainsBridge = null;
  let _evmChainsWarned = false;
  function getEvmChains() {
    if (_evmChainsBridge) return _evmChainsBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.evm) || null;
    _evmChainsBridge = bridge || safeRequire('./chains/evm/index.mjs');
    if (!_evmChainsBridge && !_evmChainsWarned) {
      _evmChainsWarned = true;
      console.warn('[legacy] EVM Chains bridge unavailable (NearCAExecution.evm / src/chains/evm/index.mjs); EVM reads degrade to null');
    }
    return _evmChainsBridge;
  }

  function evmChainsCall(name, args) {
    const evm = getEvmChains();
    const fn = evm && evm[name];
    if (typeof fn !== 'function') {
      const err = new Error(`EVM Chains bridge missing: ${name}`);
      err.code = 'EVM_CHAINS_UNAVAILABLE';
      throw err;
    }
    return fn(...args);
  }

  function createEvmRpcTransport(chainKey) {
    return (payload, timeoutMs) => {
      const evm = getEvmChains();
      if (!evm) return Promise.resolve(null);
      return evm
        .callEvmJsonRpc({ pool: getEvmRpcPool(chainKey), payload, send: fetchJsonWithTimeout, timeoutMs })
        .catch(() => null);
    };
  }

  function createEvmChainReceiptGetter(chainKey) {
    const evm = getEvmChains();
    return evm ? evm.createEvmReceiptFetcher({ pool: getEvmRpcPool(chainKey), send: fetchJsonWithTimeout }) : null;
  }

  const sliceEvmUint256WordHex = (hexResult, wordIndex = 0) => evmChainsCall('sliceUint256Word', [hexResult, wordIndex]);
  const encodeMulticall3Aggregate3 = (calls = []) => evmChainsCall('encodeMulticall3Aggregate3', [calls]);
  const decodeMulticall3Aggregate3Result = (hexResult) => evmChainsCall('decodeMulticall3Aggregate3Result', [hexResult]);
  const callEvmRpc = async (chainKey, payload, timeoutMs = 6000) => createEvmRpcTransport(String(chainKey || '').toLowerCase())(payload, timeoutMs);

  function mapEvmReceiptError(err, txHash, zhOverride, enOverride) {
    const evm = getEvmChains();
    return evm && typeof evm.mapEvmReceiptError === 'function' ? evm.mapEvmReceiptError(err, txHash, t, zhOverride, enOverride) : err;
  }

  async function waitForEvmTxConfirmation(chainKey, txHash, timeoutMs = 45000) {
    if (!txHash) return null;
    const getReceipt = createEvmChainReceiptGetter(chainKey);
    const evm = getEvmChains();
    if (!getReceipt || !evm) return null;
    try {
      return await evm.waitForEvmTxConfirmation({ getReceipt, txHash, timeoutMs });
    } catch (err) {
      throw mapEvmReceiptError(err, txHash);
    }
  }

  async function confirmEvmTxOrThrow(chainKey, txHash, timeoutMs = 45000) {
    const getReceipt = createEvmChainReceiptGetter(chainKey);
    const evm = getEvmChains();
    if (!evm || !getReceipt) throw mapEvmReceiptError({ code: 'EVM_CHAINS_UNAVAILABLE' }, txHash);
    try {
      return await evm.confirmEvmTxOrThrow({ getReceipt, txHash, timeoutMs });
    } catch (err) {
      throw mapEvmReceiptError(err, txHash);
    }
  }

  async function waitForApprovalReceipt(chainKey, txResp) {
    const getReceipt = createEvmChainReceiptGetter(chainKey);
    const evm = getEvmChains();
    if (!evm || !getReceipt) throw mapEvmReceiptError({ code: 'EVM_CHAINS_UNAVAILABLE' }, txResp && txResp.hash);
    try {
      return await evm.settleEvmTxResponse({ txResponse: txResp, getReceipt, timeoutMs: 45000 });
    } catch (err) {
      const code = err && err.code;
      const hash = txResp && txResp.hash;
      if (code === 'EVM_RECEIPT_TIMEOUT') throw new Error(t('授权交易确认超时，请稍后重试', 'Approval confirmation timed out; please retry'));
      throw mapEvmReceiptError(err, hash, code === 'EVM_TX_REVERTED' ? t(`授权交易执行失败 (tx: ${hash})`, `Approval transaction reverted (tx: ${hash})`) : null);
    }
  }

  async function fetchEvmNativeAndErc20Balance(chainKey, evmAddress, tokenContract = null, decimals = 18) {
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    const evm = getEvmChains();
    if (!cfg || !evm) return null;
    try {
      return await evm.fetchEvmNativeAndErc20Balance({
        rpc: createEvmRpcTransport(key),
        toUnits: fromBaseUnits,
        chainKey: key,
        chainId: cfg.chainId,
        address: evmAddress,
        tokenContract,
        decimals
      });
    } catch (_) {
      return null;
    }
  }

  async function fetchEvmChainBalancesBatch(chainKey, evmAddress, tokenQueries = []) {
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    const evm = getEvmChains();
    if (!cfg || !evm) return null;
    try {
      const pool = getEvmRpcPool(key);
      return await evm.fetchEvmChainBalancesBatch({
        rpc: createEvmRpcTransport(key),
        toUnits: fromBaseUnits,
        chainKey: key,
        chainId: cfg.chainId,
        address: evmAddress,
        tokenQueries,
        supportsMulticall3: cfg.supportsMulticall3 !== false,
        allCooling: () => Boolean(pool && pool.allCooling())
      });
    } catch (_) {
      return null;
    }
  }

  const LIFI_API_URL = 'https://li.quest/v1';

  function withEvmProviderFailover(chainKey, ethersLib, taskFn) {
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    const evm = getEvmChains();
    if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
    if (!evm) throw mapEvmReceiptError({ code: 'EVM_CHAINS_UNAVAILABLE' });
    return evm.runEvmWithProviderFailover({
      pool: getEvmRpcPool(key),
      ethers: ethersLib,
      chainId: cfg.chainId,
      name: cfg.name || key,
      task: (provider) => taskFn(provider)
    });
  }

  function evmSendBaseDeps() {
    return {
      framework: typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null,
      ethersLib: getEthersLib(),
      evmChains: EVM_CHAINS,
      createReceiptGetter: createEvmChainReceiptGetter,
      withProviderFailover: withEvmProviderFailover,
      callEvmRpc,
      requestMpcSignature: (req) => api.requestNearMpcChainSignature(req),
      confirmTx: confirmEvmTxOrThrow,
      waitApprovalReceipt: waitForApprovalReceipt,
      translate: t
    };
  }

  async function executeEvmSend(opts = {}) {
    return evmChainsCall('executeEvmSendFlow', [{ ...opts, ...evmSendBaseDeps() }]);
  }

  async function sendEvmContractCall({ wallet, chainKey, to, data = '0x', value = '0', approvalToken = null, spender = null, approvalAmount = null, mode = 'auto', gasPriceWei = null, gasLimit = null }) {
    return executeEvmSend({ mode, wallet, chainKey, to, data, value, approvalToken, spender, amountRaw: approvalAmount, gasPriceWei, gasLimit });
  }

  async function sendEvmStepsOnChains(opts = {}) {
    return evmChainsCall('sendEvmStepsFlow', [{ ...opts, ...evmSendBaseDeps(), executeSingleSend: executeEvmSend }]);
  }

  async function sendEvmSignedTransaction({ chainKey, privateKey, to, data = '0x', value = '0', approvalToken = null, spender = null, amountRaw = null, gasPriceWei = null, gasLimit = null }) {
    return executeEvmSend({ mode: 'local', wallet: { evmPrivateKey: privateKey }, chainKey, to, data, value, approvalToken, spender, amountRaw, gasPriceWei, gasLimit });
  }

  async function sendEvmMpcSignedTransaction({ wallet, chainKey, to, data = '0x', value = '0', approvalToken = null, spender = null, amountRaw = null, path = 'ethereum-1', gasPriceWei = null, gasLimit = null }) {
    return executeEvmSend({ mode: 'mpc', wallet, chainKey, to, data, value, approvalToken, spender, amountRaw, mpcPath: path, gasPriceWei, gasLimit });
  }

  async function signEvmTypedDataUnified({ wallet, domain, types, value, path = 'ethereum-1' } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const ethersLib = getEthersLib();
    if (!ethersLib) throw new Error(t('EVM 签名库 ethers 不可用', 'EVM signer library ethers unavailable'));
    const evm = getEvmChains();
    if (!evm) throw evmChainsCall('mapEvmTypedDataError', [{ code: 'EVM_CHAINS_UNAVAILABLE' }, t]);
    const resolvedWallet = await ensureWalletSigningKeysAsync(wallet);
    try {
      return await evm.signEvmTypedData({
        ethers: ethersLib,
        wallet: resolvedWallet,
        domain,
        types,
        value,
        path,
        requestMpcSignature: (req) => api.requestNearMpcChainSignature({ ...req, wallet: resolvedWallet })
      });
    } catch (err) {
      throw evm.mapEvmTypedDataError(err, t);
    }
  }

  async function executeEvmTransfer(opts = {}) {
    return evmChainsCall('executeEvmTransferFlow', [{
      ...opts,
      ...evmSendBaseDeps(),
      ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
      validateBalance: validateSufficientChainBalance,
      resolveChainBalance: resolveWalletChainBalance,
      fetchNativeAndErc20Balance: fetchEvmNativeAndErc20Balance,
      toBaseUnits,
      sendLocalTx: sendEvmSignedTransaction,
      sendMpcTx: sendEvmMpcSignedTransaction
    }]);
  }
