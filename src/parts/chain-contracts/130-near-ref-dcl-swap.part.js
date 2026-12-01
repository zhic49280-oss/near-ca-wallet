  // NEAR Ref DCL / Ref 交换的真实执行编排在 Domain：`src/domain/limit/execute.mjs`（唯一实现，无第二份）。
  // 旧分片只在 Chains 边界组装端口（钱包/私钥只在这里出现，Domain 只拿到纯能力端口）与中英文案映射。
  // 解析顺序：浏览器桥接 globalThis.NearCAExecution.limit → Node/旧测试 safeRequire 同一模块；
  // 两者都拿不到时显式失败（LIMIT_EXECUTION_DOMAIN_UNAVAILABLE），绝不回退到第二份 legacy 执行器。
  let _limitExecutionWarned = false;
  function getLimitExecutionDomain() {
    // 不缓存解析结果：桥接可能在框架加载后才发布（且旧测试会动态替换 globalThis.NearCAExecution）。
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) ? globalThis.NearCAExecution.limit : null;
    const mod = bridge && typeof bridge.executeNearDclSwap === 'function'
      ? bridge
      : safeRequire('./domain/limit/execute.mjs');
    if (!mod || typeof mod.executeNearDclSwap !== 'function') {
      if (!_limitExecutionWarned) {
        _limitExecutionWarned = true;
        console.warn('[limit] Domain execute module unavailable (NearCAExecution.limit / src/domain/limit/execute.mjs); NEAR swaps fail explicitly');
      }
      return null;
    }
    return mod;
  }
  function requireLimitExecutionDomain() {
    const mod = getLimitExecutionDomain();
    if (mod) return mod;
    const err = new Error(t('NEAR 兑换执行模块不可用，请更新应用后重试', 'NEAR swap execution module unavailable; please update the app'));
    err.code = 'LIMIT_EXECUTION_DOMAIN_UNAVAILABLE';
    throw err;
  }

  /** Domain 只抛稳定 code + 英文兜底文案；用户可见中文在这里统一（保留 Domain 带出的具体原因）。 */
  function localizeLimitSwapError(err) {
    if (!err || !err.code) return err;
    if (err.code === 'LIMIT_SWAP_AMOUNT_INVALID') return new Error(t('兑换数量必须大于 0', 'Swap amount must be positive'));
    if (err.code === 'LIMIT_SWAP_TOKEN_INVALID') return new Error(t('请选择不同的 NEAR 代币', 'Select distinct NEAR tokens'));
    if (err.code === 'LIMIT_SWAP_NO_TX_HASH') return new Error(t('NEAR 兑换未返回交易哈希', 'NEAR swap returned no transaction hash'));
    return err;
  }

  function createNearSwapExecutionPorts(wallet) {
    let resolved = wallet;
    return {
      t,
      explorerBase: NEAR_EXPLORER_TX,
      validateBalance: ({ tokenSymbol, amount, isNative, gasBuffer, tokenBalance, useChainBalance }) => validateSufficientChainBalance({
        wallet: resolved,
        chain: 'near',
        tokenSymbol,
        amount,
        isNative,
        gasBuffer,
        tokenBalance: useChainBalance ? resolveWalletChainBalance(resolved, 'near') : tokenBalance
      }),
      ensureSigningKeys: async () => { resolved = await ensureWalletSigningKeysAsync(wallet); },
      getSender: () => requireLegacyNearSigner(resolved),
      quoteDcl: (req) => quoteNearDclPoolSwap(req),
      quoteRef: (req) => quoteNearRefFinanceSwap(req),
      readWrapBalance: (sender) => readLegacyWrapBalance(sender),
      prepareFunding: ({ sender, inId, outId, amountRaw }) => prepareNearSwapFundingAndStorage({
        resolvedWallet: resolved, sender, inId, outId, amtStr: amountRaw
      }),
      nearCall: ({ receiverId, methodName, argsJson, gas, depositYocto }) => api.signAndSendNearFunctionCall({
        accountId: resolved.nearNamedAccount || resolved.nearAddress,
        publicKeyStr: resolved.nearPublicKey,
        privateKeyStr: resolved.nearPrivateKey,
        receiverId,
        methodName,
        argsJson,
        gas,
        depositYocto
      }),
      unwrap: ({ sender, amountYocto }) => unwrapNearToNativeAsync({
        resolvedWallet: resolved, accountId: sender, amountYocto
      }).catch(() => {})
    };
  }

  function requireLegacyNearSigner(resolvedWallet) {
    const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    if (!sender || !resolvedWallet.nearPublicKey || !resolvedWallet.nearPrivateKey) {
      throw new Error(t('缺少 NEAR 签名凭据', 'Missing NEAR signing credentials'));
    }
    return sender;
  }

  async function readLegacyWrapBalance(sender) {
    const str = await viewNearContractCall(WRAP_NEAR_CONTRACT, 'ft_balance_of', { account_id: sender }).catch(() => null);
    return str !== null && str !== undefined && /^\d+$/.test(String(str).trim()) ? BigInt(String(str).trim()) : null;
  }

  async function runNearSwapDomain(executor, request) {
    if (!request || !request.wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const domain = requireLimitExecutionDomain();
    try {
      return await executor(domain, { request, ports: createNearSwapExecutionPorts(request.wallet) });
    } catch (err) {
      throw localizeLimitSwapError(err);
    }
  }

  /**
   * Executes a Rhea / Ref CLMM swap on NEAR Mainnet via `ft_transfer_call` to `dclv2.ref-labs.near`.
   */
  async function executeNearDclPoolSwap(request = {}) {
    return runNearSwapDomain((domain, args) => domain.executeNearDclSwap(args), request);
  }

  /**
   * Executes a Ref Finance swap on NEAR Mainnet via `ft_transfer_call` to `v2.ref-finance.near`
   * (or delegates to `dclv2.ref-labs.near` for DCL pools).
   */
  async function executeNearRefFinanceSwap(request = {}) {
    return runNearSwapDomain((domain, args) => domain.executeNearRefSwap(args), request);
  }
