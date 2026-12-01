  // ==================== Solana RPC & Contract Execution ====================
  // C2-SOL-02：本分片只保留依赖注入（RPC 传输、余额校验、MPC 回调）、缓存/去重与 i18n 错误映射。
  // 已迁到 Chains（src/chains/solana/）：
  //   rpc.mjs      节点池接线 / 读写方法对冲 / 「确定性错误 vs 换节点」判定 / 签名状态解释 / 广播+确认轮询
  //   accounts.mjs 代币账户整形、ATA 检测、租金回收候选与指令、Jupiter escrow、原生质押账户、质押指令、交易签名位解析
  //   rent.mjs     租金回收扫描（SPL / Token-2022）、分批计划与结果汇总
  //   jupiter.mjs  Jupiter V1 / Raydium V1 报价竞速与比价、两条 DEX 的交易构建请求
  //   staking.mjs  Jupiter DAO 锁仓（escrow/locker/Anchor 指令）与原生质押撤资 lamports 解析
  //   sign-raw.mjs 外部构建交易（Jupiter / Raydium）的签名位填充
  //   pda.mjs      PDA 派生 + Ed25519 曲线判定
  //   transfer.mjs 指令构建 / 消息编译 / 签名器 / 广播确认
  // 旧分片是经典脚本、无法 import ESM：浏览器取 Domain 出口发布的 globalThis.NearCAExecution.solana，
  // Node 旧测试用 safeRequire 直接加载真实模块；桥接缺失时 console.warn 一次并明确失败（绝不伪造链上结果）。

  let _solanaChainsBridge = null;
  let _solanaChainsWarned = false;
  function getSolanaChains() {
    if (_solanaChainsBridge) return _solanaChainsBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.solana) || null;
    const mod = bridge || safeRequire('./chains/solana/index.mjs');
    if (!mod) {
      if (!_solanaChainsWarned) {
        _solanaChainsWarned = true;
        console.warn('[legacy] Solana Chains bridge unavailable (NearCAExecution.solana / src/chains/solana/index.mjs); Solana calls will fail explicitly');
      }
      return null;
    }
    _solanaChainsBridge = mod;
    return mod;
  }
  function requireSolanaChains(feature) {
    const chains = getSolanaChains();
    if (chains) return chains;
    const err = new Error(t('Solana 链模块不可用，请更新应用后重试', 'Solana chain module unavailable; please update the app'));
    err.code = 'SOLANA_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  let _solanaRpcCaller = null;
  function getSolanaRpcCaller() {
    if (_solanaRpcCaller) return _solanaRpcCaller;
    const chains = requireSolanaChains('callSolanaRpc');
    _solanaRpcCaller = chains.createSolanaRpcCaller({
      endpoints: SOLANA_RPC_ENDPOINTS,
      send: fetchJsonWithTimeout,
      cooldownStore: _solRpcCooldownUntil
    });
    return _solanaRpcCaller;
  }

  async function callSolanaRpc(method, params, timeoutMs = DEFAULT_TIMEOUT_MS) {
    return getSolanaRpcCaller().call(method, params, timeoutMs);
  }

  /** 轮询签名状态：解释与轮询在 Chains（rpc.mjs），这里只把稳定 code 映射成双语文案。 */
  async function waitForSolanaTxConfirmation(txSig, timeoutMs = 45000) {
    if (!txSig) return null;
    const chains = requireSolanaChains('waitForSolanaTxConfirmation');
    try {
      const verdict = await chains.awaitSolanaSignatureStatus({
        runRpc: callSolanaRpc,
        signature: txSig,
        timeoutMs,
        interpret: chains.interpretSignatureStatuses
      });
      return verdict ? verdict.status : null;
    } catch (err) {
      throw mapSolanaChainsError(err);
    }
  }

  /** 竞速聚合器：唯一实现在 Infra（src/infra/rpc-pool.mjs）。 */
  function raceWithGraceWindow(promises, isValidFn, graceMs, maxWaitMs, abortCtrl) {
    return getInfra().raceWithGraceWindow(promises, isValidFn, graceMs, maxWaitMs, abortCtrl);
  }

  async function fetchSolanaNativeAndSplBalances(solAddress, mintAddresses = []) {
    const addr = String(solAddress || '').trim();
    if (!addr) return null;
    const chains = getSolanaChains();
    if (!chains) return null;
    try {
      const [balRes, splRes, t22Res] = await Promise.all([
        callSolanaRpc('getBalance', [addr], 5000),
        callSolanaRpc('getTokenAccountsByOwner', [addr, { programId: SPL_TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed' }], 5000).catch(() => null),
        callSolanaRpc('getTokenAccountsByOwner', [addr, { programId: SPL_TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed' }], 5000).catch(() => null)
      ]);

      const lamports = balRes && typeof balRes.value === 'number' ? balRes.value : 0;
      const nativeSol = Number(fromBaseUnits(String(lamports), 9));
      const holdings = chains.aggregateTokenHoldings([
        chains.parseOwnedTokenAccounts(splRes),
        chains.parseOwnedTokenAccounts(t22Res)
      ]);

      const tokens = {};
      for (const [mint, entry] of Object.entries(holdings.tokens)) {
        tokens[mint] = {
          raw: entry.raw,
          decimals: entry.decimals,
          formatted: Number(fromBaseUnits(entry.raw, entry.decimals)),
          hasAta: true
        };
      }

      const splFetchOk = splRes !== null || t22Res !== null;
      if (splFetchOk && Array.isArray(mintAddresses)) {
        for (const mint of mintAddresses) {
          if (mint && !tokens[mint]) tokens[mint] = { raw: '0', decimals: 0, formatted: 0, hasAta: false };
        }
      }

      return {
        solAddress: addr,
        nativeLamports: String(lamports),
        nativeSol,
        tokens,
        ataMints: holdings.ataMints,
        splFetchFailed: !splFetchOk
      };
    } catch (_) {
      return null;
    }
  }

  async function resolveSolanaFeeAta(outputMint, owner = DEFAULT_SOL_FEE_RECIPIENT) {
    if (!owner || !outputMint) return null;
    const cacheKey = `${owner}:${outputMint}`;
    if (cacheKey in _solFeeAtaCache) return _solFeeAtaCache[cacheKey];
    try {
      const res = await callSolanaRpc(
        'getTokenAccountsByOwner',
        [owner, { mint: outputMint }, { encoding: 'jsonParsed' }],
        6000
      );
      const ata = requireSolanaChains('resolveSolanaFeeAta').firstTokenAccountPubkey(res);
      _solFeeAtaCache[cacheKey] = ata;
      return ata;
    } catch (_) {
      return null;
    }
  }

  /**
   * Jupiter V1 / Raydium V1 双源比价：竞速、outAmount 裁定与原始响应整形都在 Chains（solana/jupiter.mjs）。
   * 这里只做入参校验、报价缓存/去重（通用设施）与 i18n routeLabel 拼装。
   */
  async function quoteSolanaJupiterSwap({
    inputMint,
    outputMint,
    amountRaw,
    slippageBps = 100,
    platformFeeBps = 0,
    signal = null
  } = {}) {
    if (!inputMint || !outputMint) {
      throw new Error(t('缺少 Solana 代币 Mint 地址', 'Missing Solana inputMint or outputMint'));
    }
    const amtStr = String(amountRaw === undefined || amountRaw === null ? '' : amountRaw).trim();
    if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
      throw new Error(t('兑换数量必须大于 0', 'amountRaw must be a positive integer string'));
    }
    const slip = Number(slippageBps) || 100;
    const solFeeBps = Number.isFinite(Number(platformFeeBps)) ? Math.max(0, Math.round(Number(platformFeeBps))) : 0;
    const cacheKey = `sol:${inputMint}:${outputMint}:${amtStr}:${slip}:${solFeeBps}`;

    return withQuoteCacheAndDedup(cacheKey, 10_000, async () => {
      const chains = requireSolanaChains('quoteSolanaJupiterSwap');
      let quote;
      try {
        quote = await chains.quoteSolanaSwap({
          inputMint,
          outputMint,
          amountRaw: amtStr,
          slippageBps: slip,
          platformFeeBps: solFeeBps,
          jupiterBases: JUPITER_API_FALLBACK_URLS,
          raydiumApi: RAYDIUM_API_URL,
          fetchJson: fetchJsonWithTimeout,
          signal
        });
      } catch (err) {
        if (err && err.code === 'SOLANA_DEX_MINT_REQUIRED') {
          throw new Error(t('缺少 Solana 代币 Mint 地址', 'Missing Solana inputMint or outputMint'));
        }
        if (err && err.code === 'SOLANA_DEX_AMOUNT_INVALID') {
          throw new Error(t('兑换数量必须大于 0', 'amountRaw must be a positive integer string'));
        }
        if (err && err.code === 'SOLANA_DEX_QUOTE_UNAVAILABLE') {
          throw new Error(err.detail || t('Jupiter / Raydium 暂无报价', 'Solana DEX quote unavailable'));
        }
        throw err;
      }
      const routeLabel = quote.comparedPools > 1
        ? `⚡ ${t('最优', 'Best')}: ${quote.bestSource} (${t(`比价 ${quote.comparedPools} 池`, `${quote.comparedPools} pools`)})`
        : quote.bestSource;
      return { ...quote, routeLabel };
    });
  }

  /** 解析 Solana 签名能力（本地 seed 或 NEAR MPC）；私钥只在闭包内交给 Chains，不进上层对象。 */
  async function resolveSolanaSignerCapability(solSeedHex, mpcWallet = null, mpcPath = 'solana-1') {
    const chains = requireSolanaChains('resolveSolanaSignerCapability');
    const cryptoEngine = getCryptoEngine();
    let signerAddr = String((mpcWallet && mpcWallet.solAddress) || '').trim();
    if (!signerAddr && solSeedHex && cryptoEngine && typeof cryptoEngine.ed25519PublicKeyFromSeedAsync === 'function') {
      signerAddr = base58Encode(await cryptoEngine.ed25519PublicKeyFromSeedAsync(solSeedHex));
    }
    if (!signerAddr && mpcWallet && typeof ensureWalletSigningKeysAsync === 'function') {
      const resolved = await ensureWalletSigningKeysAsync(mpcWallet);
      signerAddr = String((resolved && resolved.solAddress) || '').trim();
    }
    if (!signerAddr) {
      throw new Error(t('缺少 Solana 钱包地址', 'Missing Solana wallet address'));
    }
    if (solSeedHex) {
      return chains.createLocalSolanaSigner({ cryptoEngine, seedHex: solSeedHex, address: signerAddr });
    }
    if (mpcWallet) {
      return chains.createMpcSolanaSigner({
        requestMpcSignature: (req) => api.requestNearMpcChainSignature(req),
        wallet: mpcWallet,
        address: signerAddr,
        path: mpcPath || 'solana-1'
      });
    }
    throw new Error(t('缺少 Solana 签名凭据', 'Solana signing credentials unavailable'));
  }

  // Chains 抛稳定 code；这里只做双语文案映射（用户可见）。
  function mapSolanaSignError(err) {
    switch (err && err.code) {
      case 'SOLANA_SIGNER_NOT_IN_TX':
        return new Error(t('钱包地址不在 Solana 交易所需签名列表中', 'Wallet Solana address not found in required signers'));
      case 'SOLANA_TX_FORMAT_INVALID':
        return new Error(t('Solana 交易数据格式无效', 'Invalid Solana transaction format'));
      case 'SOLANA_TX_VERSION_UNSUPPORTED':
        return new Error(t('不支持的 Solana 交易版本', 'Unsupported Solana transaction version'));
      case 'SOLANA_TX_HEADER_INVALID':
        return new Error(t('Solana 交易消息头无效', 'Invalid Solana message header'));
      case 'SOLANA_TX_ACCOUNTS_INVALID':
        return new Error(t('Solana 交易账户列表无效', 'Invalid Solana staticAccountKeys'));
      case 'SOLANA_CRYPTO_UNAVAILABLE':
        return new Error(t('Ed25519 签名引擎不可用', 'NearCACrypto.ed25519SignAsync unavailable'));
      case 'SOLANA_MPC_SIGNATURE_INVALID':
        return new Error(t('NEAR MPC 未返回有效的 64 字节 Ed25519 签名', 'NEAR MPC did not return a valid 64-byte Ed25519 signature'));
      case 'SOLANA_SIGNER_ADDRESS_INVALID':
        return new Error(t('缺少 Solana 钱包地址', 'Missing Solana wallet address'));
      default:
        return err;
    }
  }

  async function signSolanaBase64Tx(base64Tx, solSeedHex, mpcWallet = null, mpcPath = 'solana-1') {
    const chains = requireSolanaChains('signSolanaBase64Tx');
    const signer = await resolveSolanaSignerCapability(solSeedHex, mpcWallet, mpcPath);
    try {
      return await chains.signSolanaTransactionBase64({ base64Tx, signer });
    } catch (err) {
      throw mapSolanaSignError(err);
    }
  }

  /** 广播 + 确认的唯一实现在 Chains（solana/rpc.mjs）；这里把稳定 code 映射为用户文案。 */
  async function broadcastAndConfirmSolanaTx(signedBase64) {
    const chains = requireSolanaChains('broadcastAndConfirmSolanaTx');
    try {
      return await chains.broadcastAndConfirmSolanaTransaction({
        runRpc: callSolanaRpc,
        signedBase64,
        explorerBase: SOLSCAN_TX
      });
    } catch (err) {
      throw mapSolanaChainsError(err);
    }
  }

  async function signAndBroadcastSolanaBase64Tx(base64Tx, solSeedHex, mpcWallet = null, mpcPath = 'solana-1') {
    const { signedBase64 } = await signSolanaBase64Tx(base64Tx, solSeedHex, mpcWallet, mpcPath);
    return broadcastAndConfirmSolanaTx(signedBase64);
  }

  async function findSolanaPdaAsync(seeds, programIdBytes) {
    const chains = requireSolanaChains('findSolanaPdaAsync');
    try {
      return await chains.findProgramDerivedAddress({ seeds, programId: programIdBytes, sha256: (bytes) => sha256BytesAsync(bytes) });
    } catch (err) {
      if (err && err.code === 'SOLANA_PDA_NOT_FOUND') throw new Error(t('无法派生 Solana PDA', 'Unable to find Solana PDA'));
      throw err;
    }
  }


  async function buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions }) {
    const chains = requireSolanaChains('buildAndBroadcastSolanaInstructionsAsync');
    const signer = await resolveSolanaSignerCapability(wallet.solPrivateSeedHex || null, wallet, 'solana-1');
    try {
      return await chains.sendSolanaTransaction({
        instructions,
        feePayer: wallet.solAddress,
        signer,
        runRpc: callSolanaRpc,
        explorerBase: SOLSCAN_TX
      });
    } catch (err) {
      throw mapSolanaChainsError(err);
    }
  }

  function resolveSolanaTokenDecimals(mint, fallback = 6) {
    if (mint === WSOL_MINT) return 9;
    if (mint === 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn') return 9;
    const registry = getTokenRegistry();
    if (registry) {
      const lists = [
        registry.UNIFIED_CORE_TOKENS,
        registry.DEX_CHAIN_TOKENS && registry.DEX_CHAIN_TOKENS.sol,
        registry.DEX_SWAP_TOKENS && registry.DEX_SWAP_TOKENS.sol
      ];
      for (const list of lists) {
        if (Array.isArray(list)) {
          const hit = list.find((item) => item && item.assetId === mint);
          if (hit && typeof hit.decimals === 'number') return hit.decimals;
        }
      }
    }
    return fallback;
  }

  async function executeSolanaJupiterSwap({
    wallet,
    quoteResponse,
    wrapAndUnwrapSol = true,
    feeAccount = null,
    tokenBalance = null,
    inputDecimals = null,
    gasBuffer = null
  } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    if (!quoteResponse || !quoteResponse.inputMint || !quoteResponse.inAmount) {
      throw new Error(t('缺少有效的 Jupiter 报价数据', 'Valid quoteResponse is required'));
    }

    const inputMint = quoteResponse.inputMint;
    if (inputMint === WSOL_MINT) {
      const amtSol = Number(fromBaseUnits(String(quoteResponse.inAmount), 9));
      validateSufficientChainBalance({
        wallet,
        chain: 'sol',
        tokenSymbol: 'SOL',
        amount: amtSol,
        isNative: true,
        gasBuffer
      });
    } else {
      const dec = typeof inputDecimals === 'number' ? inputDecimals : resolveSolanaTokenDecimals(inputMint, 6);
      const amtToken = Number(fromBaseUnits(String(quoteResponse.inAmount), dec));
      const cachedSplBal =
        tokenBalance !== null && tokenBalance !== undefined
          ? tokenBalance
          : (wallet.splBalances && wallet.splBalances[inputMint] !== undefined ? wallet.splBalances[inputMint] : null);
      if (cachedSplBal !== null) {
        validateSufficientChainBalance({
          wallet,
          chain: 'sol',
          tokenSymbol: 'SPL',
          amount: amtToken,
          isNative: false,
          tokenBalance: cachedSplBal
        });
      }
      validateSufficientChainBalance({
        wallet,
        chain: 'sol',
        tokenSymbol: 'SOL',
        amount: 0.002,
        isNative: false,
        tokenBalance: resolveWalletChainBalance(wallet, 'sol')
      });
    }

    await ensureWalletSigningKeysAsync(wallet);
    const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
    if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
      throw new Error(t('NEAR 主账户或 MPC Solana 地址不可用', 'NEAR Master Account or MPC Solana address unavailable'));
    }

    let activeQuote = quoteResponse;
    if (activeQuote.bestSource === 'Raydium V1' && activeQuote._raydiumRawResponse) {
      // Raydium 交易构建（ATA 目标账户派生 + swap-base-in）在 Chains；失败才回退 Jupiter 报价。
      let rayTx = null;
      try {
        rayTx = await requireSolanaChains('executeSolanaJupiterSwap').buildRaydiumSwapTransaction({
          quote: activeQuote,
          owner: wallet.solAddress,
          runRpc: callSolanaRpc,
          apiBase: RAYDIUM_API_URL,
          fetchJson: fetchJsonWithTimeout
        });
      } catch (_) {
        rayTx = null;
      }
      if (rayTx) {
        return signAndBroadcastSolanaBase64Tx(rayTx, wallet.solPrivateSeedHex || null, wallet, 'solana-1');
      }
      if (activeQuote._jupiterQuote) {
        activeQuote = activeQuote._jupiterQuote;
      } else {
        throw new Error(t('兑换交易构建失败，请刷新报价后重试', 'Swap transaction build failed. Please refresh quote and retry.'));
      }
    } else if (activeQuote._jupiterQuote) {
      activeQuote = activeQuote._jupiterQuote;
    }

    let resolvedFeeAccount = feeAccount;
    if (activeQuote.platformFee && !resolvedFeeAccount) {
      resolvedFeeAccount = await resolveSolanaFeeAta(activeQuote.outputMint);
      if (!resolvedFeeAccount) {
        const requoted = await api.quoteSolanaJupiterSwap({
          inputMint: activeQuote.inputMint,
          outputMint: activeQuote.outputMint,
          amountRaw: activeQuote.inAmount,
          slippageBps: activeQuote.slippageBps || 100,
          platformFeeBps: 0
        });
        activeQuote = requoted._jupiterQuote || requoted;
      }
    }

    const swapRes = await requireSolanaChains('executeSolanaJupiterSwap').buildJupiterSwapTransaction({
      quote: activeQuote,
      owner: wallet.solAddress,
      wrapAndUnwrapSol: Boolean(wrapAndUnwrapSol),
      feeAccount: resolvedFeeAccount,
      apiBase: JUPITER_API_URL,
      fetchJson: fetchJsonWithTimeout
    });

    if (!swapRes || !swapRes.swapTransaction) {
      throw new Error(toUserFriendlyError(swapRes && swapRes.error, '兑换交易构建失败，请稍后重试', 'Swap transaction build failed. Please try again.'));
    }

    return signAndBroadcastSolanaBase64Tx(swapRes.swapTransaction, wallet.solPrivateSeedHex || null, wallet, 'solana-1');
  }
  // C2-SOL-FIX-01：Chains/Domain 抛出的英文 code 错误在此映射为双语用户文案，并保留 code/txHash 供 toUserFriendlyError 精确分支。
  function mapSolanaChainsError(err) {
    const code = err && err.code;
    const rawMsg = err && err.message ? String(err.message) : '';
    const txHash = err && err.txHash ? String(err.txHash) : '';
    const txTag = txHash ? ` (tx: ${txHash})` : '';
    let message;
    switch (code) {
      case 'SOLANA_GAS_INSUFFICIENT': {
        const need = Number(err && err.requiredSol);
        const avail = Number(err && err.availableSol);
        const nums = Number.isFinite(need) && Number.isFinite(avail)
          ? t(` (需 ${need.toFixed(5)}, 当前 ${avail.toFixed(5)} SOL)`, ` (Need ${need.toFixed(5)}, Available: ${avail.toFixed(5)} SOL)`)
          : '';
        message = t(`SOL 余额不足以支付交易费与 ATA 租金${nums}`, `Insufficient SOL for gas/ATA rent${nums}`);
        break;
      }
      case 'SOLANA_AMOUNT_TOO_SMALL':
        message = t('转账数量过小', 'Transfer amount too small');
        break;
      case 'SOLANA_TO_INVALID':
        message = t('Solana 收款地址无效', 'Invalid Solana recipient address');
        break;
      case 'SOLANA_FROM_INVALID':
        message = t('Solana 付款地址无效', 'Invalid Solana sender address');
        break;
      case 'SOLANA_ADDRESS_MISSING':
        message = t('缺少 Solana 钱包地址', 'Missing Solana wallet address');
        break;
      case 'SOLANA_SIGNER_REQUIRED':
        message = t('NEAR 主账户或 MPC Solana 地址不可用', 'NEAR Master Account or MPC Solana address unavailable');
        break;
      case 'SOLANA_CRYPTO_UNAVAILABLE':
        message = t('Solana 签名引擎不可用', 'Solana signer unavailable');
        break;
      case 'SOLANA_BLOCKHASH_UNAVAILABLE':
        message = t('无法获取 Solana 最新区块哈希，请稍后重试', 'Unable to get the latest Solana blockhash; please retry');
        break;
      case 'SOLANA_BROADCAST_FAILED':
        message = t('Solana 交易广播失败', 'Solana transaction broadcast failed');
        break;
      case 'SOLANA_TX_FAILED':
        message = t(`Solana 链上交易执行失败${txTag}`, `Solana transaction failed${txTag}`);
        break;
      case 'SOLANA_CONFIRM_TIMEOUT':
        message = t(`Solana 交易确认超时，请到区块浏览器核对结果${txTag}`, `Solana transaction not confirmed yet; check the explorer${txTag}`);
        break;
      case 'SOLANA_MPC_SIGNATURE_INVALID':
        message = t('NEAR MPC 返回的 Solana 签名无效', 'NEAR MPC returned an invalid Solana signature');
        break;
      default:
        message = rawMsg || t('Solana 交易失败', 'Solana transaction failed');
    }
    const mapped = new Error(message);
    if (err && err.code) mapped.code = err.code;
    if (err && err.txHash) mapped.txHash = err.txHash;
    if (err && Number.isFinite(Number(err.requiredSol))) mapped.requiredSol = Number(err.requiredSol);
    if (err && Number.isFinite(Number(err.availableSol))) mapped.availableSol = Number(err.availableSol);
    return mapped;
  }

  // C2-SOL-01：真实构建/签名/广播已搬进 Chains（Domain 包装）；旧层只注入 RPC / 签名引擎 / MPC / 余额校验。
  async function executeSolanaNativeTransfer({ wallet, toAddress, amountSol, gasBuffer = null } = {}) {
    const framework = typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null;
    if (!framework || typeof framework.executeSolanaNativeTransferOnChain !== 'function') {
      throw new Error(t('Solana 转账执行模块不可用', 'Solana transfer module unavailable'));
    }
    try {
      return await framework.executeSolanaNativeTransferOnChain({
        wallet,
        toAddress,
        amountSol,
        gasBuffer,
        runRpc: callSolanaRpc,
        cryptoEngine: getCryptoEngine(),
        requestMpcSignature: (req) => api.requestNearMpcChainSignature(req),
        validateBalance: validateSufficientChainBalance,
        ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
        explorerBase: SOLSCAN_TX
      });
    } catch (err) {
      throw mapSolanaChainsError(err);
    }
  }

  /**
   * Solana SPL / Token-2022 代币同链/存款转账。
   * C2-SOL-01：精度解析 / ATA 派生 / TransferChecked 构建与广播已搬进 Chains，这里只做依赖注入。
   */
  async function executeSolanaSplTransfer({
    wallet,
    mintAddress,
    toAddress,
    amount,
    decimals = null,
    programId = null,
    tokenBalance = null
  } = {}) {
    const framework = typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null;
    if (!framework || typeof framework.executeSolanaSplTransferOnChain !== 'function') {
      throw new Error(t('Solana 转账执行模块不可用', 'Solana transfer module unavailable'));
    }
    try {
      return await framework.executeSolanaSplTransferOnChain({
        wallet,
        mintAddress,
        toAddress,
        amount,
        decimals,
        programId,
        tokenBalance,
        runRpc: callSolanaRpc,
        cryptoEngine: getCryptoEngine(),
        requestMpcSignature: (req) => api.requestNearMpcChainSignature(req),
        validateBalance: validateSufficientChainBalance,
        ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
        resolveSolBalance: (w) => resolveWalletChainBalance(w, 'sol'),
        fallbackDecimals: (mint) => resolveSolanaTokenDecimals(mint, 6),
        explorerBase: SOLSCAN_TX
      });
    } catch (err) {
      throw mapSolanaChainsError(err);
    }
  }

  function buildSolanaCloseOrBurnInstructions(args = {}) {
    try {
      return requireSolanaChains('buildSolanaCloseOrBurnInstructions').buildCloseOrBurnInstructions(args);
    } catch (err) {
      if (err && err.code === 'SOLANA_CHAINS_UNAVAILABLE') throw err;
      if (err && err.code === 'SOLANA_OWNER_REQUIRED') throw new Error(t('缺少 Solana 地址', 'Missing Solana address'));
      throw err;
    }
  }

  /**
   * 扫描 SPL / Token-2022 账户，找出空账户与粉尘账户：分类、排序与汇总在 Chains（solana/rent.mjs），价格由调用方注入。
   */
  async function scanSolanaReclaimableAccounts(solAddress, options = {}) {
    const addr = String(solAddress || '').trim();
    if (!addr) throw new Error(t('当前钱包未绑定 Solana 地址', 'Solana address unavailable'));
    const chains = requireSolanaChains('scanSolanaReclaimableAccounts');
    const priceResolver = typeof options.priceResolver === 'function' ? options.priceResolver : null;
    try {
      const summary = await chains.scanReclaimableTokenAccounts({
        runRpc: callSolanaRpc,
        owner: addr,
        priceResolver,
        toUiAmount: (raw, decimals) => Number(fromBaseUnits(raw, decimals)),
        parseAccounts: chains.parseOwnedTokenAccounts,
        classifyAccount: chains.classifyReclaimableAccount,
        summarizeAccounts: chains.summarizeReclaimableAccounts
      });
      return {
        ok: true,
        accounts: summary.accounts,
        emptyCount: summary.emptyCount,
        dustCount: summary.dustCount,
        totalReclaimableSol: summary.totalReclaimableSol
      };
    } catch (err) {
      if (err && err.code === 'SOLANA_RENT_SCAN_FAILED') {
        throw new Error(t('Solana 网络扫描失败，请稍后重试', 'Solana network scan failed, please retry'));
      }
      throw err;
    }
  }

  /**
   * Reclaim SOL rent by closing empty ATAs and optionally burning dust tokens first.
   * 分批切分与结果汇总在 Chains（solana/rent.mjs）；这里只做地址/余额前置校验与逐批广播。
   */
  async function executeSolanaRentReclaim({ wallet, accounts = [] } = {}) {
    if (!wallet || !wallet.solAddress) {
      throw new Error(t('Solana 地址不可用', 'Solana address unavailable'));
    }
    const chains = requireSolanaChains('executeSolanaRentReclaim');
    const plan = chains.planReclaimBatches(accounts);
    const list = plan.list;
    if (list.length === 0) {
      throw new Error(t('请选择至少一个可回收账户', 'Select at least one account to reclaim'));
    }

    await ensureWalletSigningKeysAsync(wallet);
    validateSufficientChainBalance({
      wallet,
      chain: 'sol',
      tokenSymbol: 'SOL',
      amount: chains.SOLANA_RENT_FEE_PER_BATCH_SOL * plan.batchCount,
      isNative: false,
      tokenBalance: resolveWalletChainBalance(wallet, 'sol')
    });

    const txHashes = [];
    for (const chunk of plan.batches) {
      const instructions = buildSolanaCloseOrBurnInstructions({
        ownerAddress: wallet.solAddress,
        accounts: chunk
      });
      if (instructions.length === 0) continue;
      const res = await buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions });
      if (res && res.txHash) txHashes.push(res.txHash);
    }

    const summary = chains.summarizeReclaimResult({ accounts: list, txHashes });
    return {
      ok: true,
      txHashes: summary.txHashes,
      closedCount: summary.closedCount,
      burnedCount: summary.burnedCount,
      reclaimedSol: summary.reclaimedSol
    };
  }

  function buildSolanaStakeDeactivateInstruction(args = {}) {
    return requireSolanaChains('buildSolanaStakeDeactivateInstruction').buildStakeDeactivateInstruction(args);
  }

  function buildSolanaStakeWithdrawInstruction(args = {}) {
    return requireSolanaChains('buildSolanaStakeWithdrawInstruction').buildStakeWithdrawInstruction(args);
  }

  async function deactivateSolanaStakeAccount({ wallet, stakeAccount } = {}) {
    if (!wallet || !wallet.solAddress || !stakeAccount) {
      throw new Error(t('缺少 Solana 质押账户地址', 'Missing Solana stake account address'));
    }
    await ensureWalletSigningKeysAsync(wallet);
    validateSufficientChainBalance({
      wallet,
      chain: 'sol',
      tokenSymbol: 'SOL',
      amount: 0.00001,
      isNative: false,
      tokenBalance: resolveWalletChainBalance(wallet, 'sol')
    });
    const ix = buildSolanaStakeDeactivateInstruction({ stakeAccount, authority: wallet.solAddress });
    const res = await buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions: [ix] });
    return { ok: true, txHash: res.txHash, explorerUrl: `${SOLSCAN_TX}${res.txHash}` };
  }

  async function withdrawSolanaStakeAccount({ wallet, stakeAccount, lamports } = {}) {
    if (!wallet || !wallet.solAddress || !stakeAccount) {
      throw new Error(t('缺少 Solana 质押账户地址', 'Missing Solana stake account address'));
    }
    await ensureWalletSigningKeysAsync(wallet);
    const chains = requireSolanaChains('withdrawSolanaStakeAccount');
    let withdrawLamports;
    try {
      // 可提取 lamports 的解析（显式值优先 / 读账户余额 / 0 则拒绝）在 Chains。
      withdrawLamports = await chains.resolveStakeWithdrawLamports({ runRpc: callSolanaRpc, stakeAccount, lamports });
    } catch (err) {
      if (err && err.code === 'SOLANA_STAKE_EMPTY') {
        throw new Error(t('该质押账户可提取 SOL 为 0', 'Stake account has 0 withdrawable lamports'));
      }
      throw err;
    }
    validateSufficientChainBalance({
      wallet,
      chain: 'sol',
      tokenSymbol: 'SOL',
      amount: 0.00001,
      isNative: false,
      tokenBalance: resolveWalletChainBalance(wallet, 'sol')
    });
    const ix = buildSolanaStakeWithdrawInstruction({
      stakeAccount,
      recipient: wallet.solAddress,
      authority: wallet.solAddress,
      lamports: withdrawLamports.toString()
    });
    const res = await buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions: [ix] });
    return { ok: true, txHash: res.txHash, explorerUrl: `${SOLSCAN_TX}${res.txHash}` };
  }
