  // ==================== EVM RPC & Smart Contract Execution ====================
  // C2-EVM-03：链配置/RPC、gas、回执与 revert 解码、余额/allowance 整形、Multicall3、Arc 归一、
  // EIP-712、ERC-20 calldata 的唯一实现都在 src/chains/evm/。旧分片是经典脚本、无法 import ESM：
  // 浏览器取 Domain 出口发布的 globalThis.NearCAExecution.evm，Node 旧测试/构建走 safeRequire；
  // 本分片只保留依赖注入（ethers / RPC 传输 / 节点池 / api / 助记词自愈）与 i18n 文案映射。
  // 桥接缺失时显式告警：读路径按旧语义返回 null（UI 显示 --），绝不伪造余额或回执。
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
    if (!evm) return null;
    return evm.createEvmReceiptFetcher({ pool: getEvmRpcPool(chainKey), send: fetchJsonWithTimeout });
  }

  function sliceEvmUint256WordHex(hexResult, wordIndex = 0) {
    return evmChainsCall('sliceUint256Word', [hexResult, wordIndex]);
  }

  function encodeMulticall3Aggregate3(calls = []) {
    return evmChainsCall('encodeMulticall3Aggregate3', [calls]);
  }

  function decodeMulticall3Aggregate3Result(hexResult) {
    return evmChainsCall('decodeMulticall3Aggregate3Result', [hexResult]);
  }

  async function callEvmRpc(chainKey, payload, timeoutMs = 6000) {
    const key = String(chainKey || '').toLowerCase();
    return createEvmRpcTransport(key)(payload, timeoutMs);
  }

  // 回执/授权错误的 code → 中英文案（i18n 只留在旧层；Chains 只抛 code + txHash + revert 原因）。
  function mapEvmReceiptError(err, txHash, zhOverride, enOverride) {
    const code = err && err.code;
    const tag = txHash ? ` (tx: ${txHash})` : '';
    const reasonText = err && err.revertReason && err.revertReason.message ? `: ${err.revertReason.message}` : '';
    if (code === 'EVM_TX_REVERTED') {
      return new Error(zhOverride || t(`链上交易执行失败${reasonText}${tag}`, `On-chain transaction reverted${reasonText}${tag}`));
    }
    if (code === 'EVM_RECEIPT_TIMEOUT') return new Error(t(`链上交易确认超时，请到区块浏览器核对结果${tag}`, `On-chain transaction confirmation timed out; please check explorer${tag}`));
    if (code === 'EVM_TX_HASH_MISSING') {
      return new Error(t('EVM 交易广播未返回交易哈希', 'EVM transaction broadcast returned no txHash'));
    }
    if (code === 'EVM_CHAINS_UNAVAILABLE') {
      return new Error(t('EVM 链能力不可用', 'EVM chain capability unavailable'));
    }
    return err;
  }

  async function waitForEvmTxConfirmation(chainKey, txHash, timeoutMs = 45000) {
    if (!txHash) return null;
    const getReceipt = createEvmChainReceiptGetter(chainKey);
    if (!getReceipt) return null;
    const evm = getEvmChains();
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
      throw mapEvmReceiptError(
        err,
        hash,
        code === 'EVM_TX_REVERTED' ? t(`授权交易执行失败 (tx: ${hash})`, `Approval transaction reverted (tx: ${hash})`) : null
      );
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

  /**
   * 批量查询单条 EVM 链的原生余额与多个 ERC20 balanceOf。
   * 分层顺序（Multicall3 → JSON-RPC Batch → 并发单调用）与降级条件都在 src/chains/evm/balances.mjs。
   */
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

  // 节点级故障转移（provider 构建 + 确定性错误 fatal 判定）在 src/chains/evm/provider.mjs。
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

  // ==================== C2-EVM-ADAPTER-01：Chains + Domain EVM 发送桥接 ====================
  // Swap / Staking / WalletConnect / DApp / Earn 统一走 Domain 用例 executeEvmContractCallOnChain；
  // 这里只做依赖注入与错误文案映射。旧实现在 src/chains/legacy/evm-send.mjs，
  // 仅当 Domain 桥接缺失（旧 bundle / 测试桩）时显式回退并 console.warn 留痕，绝不静默。
  function getEvmSendBridge() {
    const framework = (typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null);
    const ethersLib = getEthersLib();
    if (!framework || !ethersLib) return null;
    return { framework, ethersLib };
  }

  // 旧层只在 Chains 边界解析不透明签名能力：wallet 与私钥留在 Chains 签名流程内，
  // 交给 Domain 的只有 { signer, fromAddress, mode, bufferBps }（signer 仅暴露 address + signTransaction）。
  function createEvmSignerCapability(bridge, wallet, mode = 'auto', mpcPath = 'ethereum-1') {
    const factory = bridge.framework.createEvmSignerCapability;
    if (typeof factory !== 'function') {
      throw new Error(t('EVM 签名能力桥接不可用', 'EVM signer capability bridge unavailable'));
    }
    return factory({
      wallet,
      ethers: bridge.ethersLib,
      mode,
      mpcPath,
      // 钱包只在旧层绑定进 MPC 回调：Domain / Chains 的 MPC 请求只含摘要、path、domainId，不含私钥。
      requestMpcSignature: (req) => api.requestNearMpcChainSignature({ ...req, wallet })
    });
  }

  function createEvmSendDeps(bridge, chainKey) {
    const key = String(chainKey || '').toLowerCase();
    const getReceipt = createEvmChainReceiptGetter(key);
    return {
      ethers: bridge.ethersLib,
      runWithProvider: (taskFn) => withEvmProviderFailover(key, bridge.ethersLib, (provider) => taskFn(provider)),
      getReceipt: getReceipt || ((txHash) => callEvmRpc(key, { jsonrpc: '2.0', id: 'receipt', method: 'eth_getTransactionReceipt', params: [txHash] }, 5000).then((res) => (res && res.result) || null))
    };
  }

  // Chains 边界：解析 opaque 签名能力并组装可注入适配器（含本链 RPC/回执）；Domain 只依赖适配器端口。
  function createEvmSendAdapter(bridge, wallet, mode, mpcPath, chainKey, chainId, explorerBase) {
    const key = String(chainKey || '').toLowerCase(), cfg = EVM_CHAINS[key] || {};
    return bridge.framework.createEvmCallAdapter({
      ethers: bridge.ethersLib,
      capability: createEvmSignerCapability(bridge, wallet, mode, mpcPath),
      chainKey: key,
      chainId: chainId !== undefined && chainId !== null ? chainId : cfg.chainId,
      explorerBase: explorerBase || cfg.explorer || '',
      ...createEvmSendDeps(bridge, key)
    });
  }

  function mapEvmSendError(err) {
    const framework = (typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null);
    if (err && framework && typeof framework.mapEvmSendError === 'function') return framework.mapEvmSendError(err, t);
    return err;
  }

  function sendEvmViaLegacySender({ mode, wallet, chainKey, to, data, value, approvalToken, spender, amountRaw, mpcPath, gasPriceWei, gasLimit }) {
    const framework = (typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null);
    const ethersLib = getEthersLib();
    if (!framework || typeof framework.createLegacyEvmSender !== 'function' || !ethersLib) {
      throw new Error(t('EVM 发送桥接不可用', 'EVM send bridge unavailable'));
    }
    const key = String(chainKey || '').toLowerCase();
    console.warn('[evm] Chains bridge unavailable; falling back to legacy EVM sender', { chainKey: key, mode });
    const legacy = framework.createLegacyEvmSender({
      ethers: ethersLib,
      t,
      chains: EVM_CHAINS,
      requestMpcChainSignature: (req) => api.requestNearMpcChainSignature(req),
      withProvider: (targetKey, taskFn) => withEvmProviderFailover(targetKey, ethersLib, taskFn),
      confirmTx: confirmEvmTxOrThrow,
      waitApprovalReceipt: waitForApprovalReceipt
    });
    const useMpc = mode === 'mpc' || (mode !== 'local' && !(wallet && wallet.evmPrivateKey));
    return useMpc
      ? legacy.sendMpc({ wallet, chainKey: key, to, data, value, approvalToken, spender, amountRaw, path: mpcPath || 'ethereum-1', gasPriceWei, gasLimit })
      : legacy.sendLocal({ privateKey: wallet && wallet.evmPrivateKey, chainKey: key, to, data, value, approvalToken, spender, amountRaw, gasPriceWei, gasLimit });
  }

  async function executeEvmSend({ mode = 'auto', wallet, chainKey, to, data = '0x', value = '0', approvalToken = null, spender = null, amountRaw = null, mpcPath, gasPriceWei = null, gasLimit = null }) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));
    const bridge = getEvmSendBridge();
    if (bridge && typeof bridge.framework.executeEvmContractCallOnChain === 'function' && typeof bridge.framework.createEvmSignerCapability === 'function' && typeof bridge.framework.createEvmCallAdapter === 'function') {
      try {
        // 先在 Chains 边界解析 opaque 签名能力并组装适配器；Domain 入参不含 wallet / 私钥 / MPC 回调。
        const adapter = createEvmSendAdapter(bridge, wallet, mode, mpcPath || 'ethereum-1', key, cfg.chainId, cfg.explorer);
        return await bridge.framework.executeEvmContractCallOnChain({
          adapter, to, data, value, approvalToken, spender, approvalAmount: amountRaw,
          gasPriceWei, gasLimit
        });
      } catch (err) {
        throw mapEvmSendError(err);
      }
    }
    return sendEvmViaLegacySender({ mode, wallet, chainKey: key, to, data, value, approvalToken, spender, amountRaw, mpcPath, gasPriceWei, gasLimit });
  }

  /** Swap / Staking / DApp / Earn 的通用合约调用入口（mode=auto：本地私钥优先）。 */
  async function sendEvmContractCall({ wallet, chainKey, to, data = '0x', value = '0', approvalToken = null, spender = null, approvalAmount = null, mode = 'auto', gasPriceWei = null, gasLimit = null }) {
    return executeEvmSend({ mode, wallet, chainKey, to, data, value, approvalToken, spender, amountRaw: approvalAmount, gasPriceWei, gasLimit });
  }

  /** 批量步骤（Swap 聚合器等）：整批交给 Domain 顺序执行，任一步失败即中断。 */
  async function sendEvmStepsOnChains({ wallet, chainKey, chainId, steps, mode = 'auto' }) {
    const bridge = getEvmSendBridge();
    if (bridge && typeof bridge.framework.executeEvmStepsOnChain === 'function' && typeof bridge.framework.createEvmSignerCapability === 'function' && typeof bridge.framework.createEvmCallAdapter === 'function') {
      try {
        const adapter = createEvmSendAdapter(bridge, wallet, mode, 'ethereum-1', chainKey, chainId);
        return await bridge.framework.executeEvmStepsOnChain({
          adapter, steps,
          resolveChain: (cid) => {
            const found = evmChainsCall('findEvmChainKeyById', [cid]);
            return found ? { chainKey: found, chainId: EVM_CHAINS[found].chainId, explorerBase: EVM_CHAINS[found].explorer } : null;
          },
          // 每一步的 RPC 执行器 / 回执查询都绑定其解析后的链，跨链 batch 不得复用初始链连接。
          createChainDeps: (chain) => createEvmSendDeps(bridge, chain.chainKey)
        });
      } catch (err) {
        throw mapEvmSendError(err);
      }
    }
    console.warn('[evm] Chains batch bridge unavailable; executing steps sequentially via legacy EVM sender', { chainKey });
    let lastRes = null;
    for (const step of steps) {
      const stepChainId = Number(step.chainId || chainId);
      const targetKey = evmChainsCall('findEvmChainKeyById', [stepChainId]) || chainKey;
      lastRes = await executeEvmSend({ mode: 'auto', wallet, chainKey: targetKey, to: step.to, data: step.data, value: step.value !== undefined ? String(step.value) : '0', gasLimit: step.gasLimit || step.gas || null });
    }
    return lastRes;
  }

  // 保留原函数名与返回形状：{ txHash, explorerUrl, receipt }。
  async function sendEvmSignedTransaction({ chainKey, privateKey, to, data = '0x', value = '0', approvalToken = null, spender = null, amountRaw = null, gasPriceWei = null, gasLimit = null }) {
    return executeEvmSend({ mode: 'local', wallet: { evmPrivateKey: privateKey }, chainKey, to, data, value, approvalToken, spender, amountRaw, gasPriceWei, gasLimit });
  }

  async function sendEvmMpcSignedTransaction({ wallet, chainKey, to, data = '0x', value = '0', approvalToken = null, spender = null, amountRaw = null, path = 'ethereum-1', gasPriceWei = null, gasLimit = null }) {
    return executeEvmSend({ mode: 'mpc', wallet, chainKey, to, data, value, approvalToken, spender, amountRaw, mpcPath: path, gasPriceWei, gasLimit });
  }

  // EIP-712 签名实现（本地私钥 vs NEAR MPC + 复原地址校验）在 src/chains/evm/typed-data.mjs；
  // 这里只注入 ethers、MPC 回调与助记词自愈，并把 code 映射成中英文案。
  function mapEvmTypedDataError(err) {
    const code = err && err.code;
    if (code === 'EVM_WALLET_REQUIRED') return new Error(t('钱包对象不可用', 'Wallet is required'));
    if (code === 'EVM_ETHERS_REQUIRED') return new Error(t('EVM 签名库 ethers 不可用', 'EVM signer library ethers unavailable'));
    if (code === 'EVM_FROM_INVALID') return new Error(t('MPC EVM 地址不可用', 'MPC EVM address unavailable'));
    if (code === 'EVM_MPC_SIGNATURE_INVALID') return new Error(t('NEAR MPC 未返回有效的 Secp256k1 签名', 'NEAR MPC did not return a valid Secp256k1 signature'));
    if (code === 'EVM_SIGNER_MISMATCH') return new Error(t('MPC 签名恢复地址与发送地址不匹配', 'MPC signature recovered address mismatch'));
    if (code === 'EVM_CHAINS_UNAVAILABLE') return new Error(t('EVM 链能力不可用', 'EVM chain capability unavailable'));
    return err;
  }

  async function signEvmTypedDataUnified({ wallet, domain, types, value, path = 'ethereum-1' } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const ethersLib = getEthersLib();
    if (!ethersLib) throw new Error(t('EVM 签名库 ethers 不可用', 'EVM signer library ethers unavailable'));
    const evm = getEvmChains();
    if (!evm) throw mapEvmTypedDataError({ code: 'EVM_CHAINS_UNAVAILABLE' });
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
      throw mapEvmTypedDataError(err);
    }
  }

  // 转账输入校验与 ERC-20 calldata 的唯一实现在 Chains（src/chains/evm/erc20.mjs），这里只把 code 映射成中英文案。
  const EVM_TRANSFER_INPUT_ERRORS = {
    EVM_TO_INVALID: ['EVM 收款地址无效', 'Invalid EVM recipient address'],
    EVM_AMOUNT_INVALID: ['转账金额无效', 'Invalid transfer amount'],
    EVM_AMOUNT_TOO_SMALL: ['转账金额过小，无法构建链上交易', 'Transfer amount is too small'],
    EVM_AMOUNT_OUT_OF_RANGE: ['转账金额过小，无法构建链上交易', 'Transfer amount is too small']
  };
  function evmTransferChainsCall(name, args) {
    try {
      return evmChainsCall(name, args);
    } catch (err) {
      const copy = EVM_TRANSFER_INPUT_ERRORS[err && err.code];
      if (copy) throw new Error(t(copy[0], copy[1]));
      throw mapEvmReceiptError(err);
    }
  }

  async function executeEvmTransfer({
    wallet,
    chainKey,
    toAddress,
    amount,
    tokenContract = null,
    decimals = 18,
    tokenBalance = null,
    gasBuffer = null,
    gasPriceWei = null,
    gasLimit = null
  } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const key = String(chainKey || '').toLowerCase();
    const cfg = EVM_CHAINS[key];
    if (!cfg) throw new Error(t(`不支持的 EVM 链: ${chainKey}`, `Unsupported EVM chain: ${chainKey}`));

    const dest = String(toAddress || '').trim();
    if (!evmTransferChainsCall('isValidEvmAddress', [dest])) throw new Error(t('EVM 收款地址无效', 'Invalid EVM recipient address'));

    await ensureWalletSigningKeysAsync(wallet);
    const isNative = evmChainsCall('isNativeEvmToken', [tokenContract]);
    const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);

    // C2-EVM-02：真实构建/签名/广播已搬进 Chains（Domain 包装），旧层只注入 ethers/RPC/回执依赖。
    const chainsBridge = (() => {
      const framework = (typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null);
      const ethersLib = getEthersLib();
      if (!framework || typeof framework.executeEvmTransferOnChain !== 'function' ||
          typeof framework.createEvmSignerCapability !== 'function' ||
          typeof framework.createEvmCallAdapter !== 'function' || !ethersLib) return null;
      return (tokenContractArg, amountRawTx) => {
        // 签名能力与发送适配器都在 Chains 边界解析：Domain 只收 adapter，钱包与私钥不下传。
        const adapter = createEvmSendAdapter({ framework, ethersLib }, wallet, 'auto', 'ethereum-1', key, cfg.chainId, cfg.explorer);
        return framework.executeEvmTransferOnChain({
          adapter, toAddress: dest, tokenContract: tokenContractArg, amountRaw: amountRawTx, gasPriceWei, gasLimit
        });
      };
    })();

    if (isNative) {
      validateSufficientChainBalance({
        wallet,
        chain: key,
        tokenSymbol: cfg.symbol,
        amount,
        isNative: true,
        gasBuffer
      });
      if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
        throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
      }
      const weiStr = toBaseUnits(amount, 18);
      evmTransferChainsCall('assertPositiveBaseUnits', [weiStr]);
      if (chainsBridge) return chainsBridge(null, weiStr);
      if (wallet.evmPrivateKey) {
        return sendEvmSignedTransaction({ chainKey: key, privateKey: wallet.evmPrivateKey, to: dest, data: '0x', value: weiStr, gasPriceWei, gasLimit });
      }
      return sendEvmMpcSignedTransaction({ wallet, chainKey: key, to: dest, data: '0x', value: weiStr, path: 'ethereum-1', gasPriceWei, gasLimit });
    }

    let effectiveErc20 =
      tokenBalance !== null && tokenBalance !== undefined
        ? tokenBalance
        : (wallet.erc20Balances && wallet.erc20Balances[key] && wallet.erc20Balances[key][String(tokenContract).toLowerCase()] !== undefined
            ? wallet.erc20Balances[key][String(tokenContract).toLowerCase()]
            : null);
    if (effectiveErc20 === null && wallet.evmAddress) {
      const fetched = await fetchEvmNativeAndErc20Balance(key, wallet.evmAddress, tokenContract, decimals).catch(() => null);
      if (fetched && fetched.tokenFormatted !== null && fetched.tokenFormatted !== undefined) {
        effectiveErc20 = fetched.tokenFormatted;
      }
    }
    if (effectiveErc20 !== null) {
      validateSufficientChainBalance({
        wallet,
        chain: key,
        tokenSymbol: 'TOKEN',
        amount,
        isNative: false,
        tokenBalance: effectiveErc20
      });
    }
    validateSufficientChainBalance({
      wallet,
      chain: key,
      tokenSymbol: cfg.symbol,
      amount: cfg.gasReserve,
      isNative: false,
      tokenBalance: resolveWalletChainBalance(wallet, key)
    });

    if (!wallet.evmAddress || (!wallet.evmPrivateKey && !hasNearMpc)) {
      throw new Error(t('NEAR 主账户或 MPC EVM 地址不可用', 'NEAR Master Account or MPC EVM address unavailable'));
    }

    const rawUnits = toBaseUnits(amount, decimals); // calldata 由 Chains 纯 ABI 编码器生成（与 ethers 逐字节一致）
    const data = evmTransferChainsCall('encodeErc20TransferCalldata', [{ to: dest, amountRaw: rawUnits }]);

    if (chainsBridge) return chainsBridge(tokenContract, rawUnits);
    if (wallet.evmPrivateKey) {
      return sendEvmSignedTransaction({ chainKey: key, privateKey: wallet.evmPrivateKey, to: tokenContract, data, value: '0' });
    }
    return sendEvmMpcSignedTransaction({ wallet, chainKey: key, to: tokenContract, data, value: '0', path: 'ethereum-1' });
  }
