  function resolveWalletPoolTokenBalance(wallet, pool) {
    if (!wallet || !pool) return 0;
    if (pool.useNativeOrPrecompile) {
      return resolveWalletChainBalance(wallet, pool.chain);
    }
    if (!pool.isTokenStake) {
      return resolveWalletChainBalance(wallet, pool.chain);
    }
    if (pool.chain === 'near' && pool.tokenContract) {
      const nepMap = wallet.nearNep141Balances || wallet.nep141Balances || {};
      const entry = nepMap[pool.tokenContract];
      if (entry && typeof entry.formatted === 'number' && Number.isFinite(entry.formatted)) return entry.formatted;
      if (typeof entry === 'number' && Number.isFinite(entry)) return entry;
      return 0;
    }
    if (pool.chain === 'sol' && (pool.inputMint || pool.tokenContract)) {
      const mintKey = pool.tokenContract || pool.inputMint;
      const v = wallet.splBalances ? wallet.splBalances[mintKey] : null;
      return typeof v === 'number' && Number.isFinite(v) ? v : 0;
    }
    if (pool.tokenContract && wallet.erc20Balances) {
      const cKey = String(pool.chain).toLowerCase();
      const addrLower = String(pool.tokenContract).toLowerCase();
      const flat = wallet.erc20Balances[`${cKey}_${addrLower}`];
      if (typeof flat === 'number' && Number.isFinite(flat)) return flat;
      const nested = wallet.erc20Balances[cKey]?.[addrLower];
      if (typeof nested === 'number' && Number.isFinite(nested)) return nested;
    }
    return 0;
  }

  // C4-EARN-01：NEAR 质押的真实执行编排已迁到 Domain（src/domain/earn/execute.mjs）。
  // 旧分片只做 Chains 边界接线：端口里持有 wallet/私钥并完成签名广播，Domain 拿到的是纯能力。
  // 链上调用构造：NEAR 质押/包装/存储押金在 src/chains/near/{staking,account}.mjs；Solana Jupiter DAO 锁仓在
  // src/chains/solana/staking.mjs。桥接缺失（旧 bundle / Node 旧单测）时显式回退下方旧实现并 console.warn 留痕，绝不静默。
  function getEarnExecutionBridge() {
    const bridge = typeof globalThis !== 'undefined' ? globalThis.NearCAExecution : null;
    return bridge && bridge.earn && typeof bridge.earn.executeEarnStake === 'function' ? bridge.earn : null;
  }

  // 质押会话（步骤顺序 / 存储押金 / 最低 Gas / 验证人动作）的唯一实现在 Chains：
  // src/chains/near/staking.mjs 与 src/chains/near/storage.mjs。旧层只做钱包凭据解析、余额预检注入与结果整形；
  // 桥接缺失时明确失败（绝不静默降级成假执行）。浏览器走 NearCAExecution.nearKeys（keys.mjs 转发同一份实现）。
  function requireNearStakeChains(feature) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearKeys) || null;
    const mod = bridge || safeRequire('./chains/near/keys.mjs');
    if (mod && typeof mod.executeNearStakeSession === 'function') return mod;
    const err = new Error(t('NEAR 质押模块不可用，请更新应用后重试', 'NEAR staking module unavailable; please update the app'));
    err.code = 'NEAR_STAKE_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  /** NEAR 调用端口（Domain 执行用例与 Chains 质押会话共用）：这里持有钱包与私钥，下游只拿到能力。 */
  function createNearCallPorts(wallet, accountId) {
    return {
      readChainBalance: (chain) => resolveWalletChainBalance(wallet, chain),
      readWrappedBalance: (contract) => Number(wallet?.nearNep141Balances?.[contract]?.formatted || 0),
      readWrappedRaw: async (contract) => {
        const cached = contract ? wallet?.nearNep141Balances?.[contract]?.raw : null;
        if (cached) return BigInt(String(cached));
        const viewed = await viewNearContractCall(contract, 'ft_balance_of', { account_id: accountId }).catch(() => null);
        return viewed !== null && viewed !== undefined && /^\d+$/.test(String(viewed).trim()) ? BigInt(String(viewed).trim()) : null;
      },
      ensureStorage: ({ tokenContract, depositYocto }) => ensureNearStorageIfExplicitlyNull(wallet, accountId, tokenContract, depositYocto),
      nearCall: (call) => api.signAndSendNearFunctionCall({
        accountId,
        publicKeyStr: wallet.nearPublicKey,
        privateKeyStr: wallet.nearPrivateKey,
        ...call
      }),
      fromBaseUnits
    };
  }

  function createEarnExecutionPorts(wallet) {
    const accountId = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
    return {
      ...createNearCallPorts(wallet, accountId),
      t,
      explorerBase: NEAR_EXPLORER_TX,
      findPool: findStakingPool,
      readTokenBalance: (pool) => resolveWalletPoolTokenBalance(wallet, pool),
      validateBalance: ({ chain, tokenSymbol, amount, isNative, tokenBalance }) => validateSufficientChainBalance({
        wallet, chain, tokenSymbol, amount, isNative, tokenBalance
      }),
      ensureSigningKeys: () => ensureWalletSigningKeysAsync(wallet)
    };
  }

  async function executeOnChainStaking(request = {}) {
    const bridge = getEarnExecutionBridge();
    const pool = findStakingPool(request && request.poolId);
    if (bridge && pool && pool.chain === 'near') {
      return bridge.executeEarnStake({ request, ports: createEarnExecutionPorts(request.wallet) });
    }
    if (bridge) {
      console.warn('[earn] Domain bridge covers NEAR pools only; using legacy executor', { poolId: request && request.poolId, chain: pool && pool.chain });
    } else {
      console.warn('[earn] Domain execute bridge unavailable; falling back to legacy staking executor', { poolId: request && request.poolId });
    }
    return legacyExecuteOnChainStaking(request);
  }

  // 只在 storage_balance_of 明确返回「未注册」时补押金；查询失败（fetched=false）或已注册一律不动，
  // 绝不因为网络抖动扣押金。查询/上限/押金整形在 Chains（near/storage.mjs）。
  async function ensureNearStorageIfExplicitlyNull(wallet, acctId, contractId, depositYoctoStr) {
    return requireNearStakeChains('ensureNearStorage').ensureStorageDeposit({
      readStorageState: () => requireNearAccountChains('ensureNearStorage').queryNearStorageBalance({
        rpcPost: nearRpcPostAsync, contractId, accountId: acctId, timeoutMs: 4000
      }),
      viewContractCall: (cid, method, args) => viewNearContractCall(cid, method, args),
      signCall: (call) => api.signAndSendNearFunctionCall({
        accountId: acctId,
        publicKeyStr: wallet.nearPublicKey,
        privateKeyStr: wallet.nearPrivateKey,
        ...call
      }),
      contractId,
      accountId: acctId,
      depositYocto: depositYoctoStr,
      translate: t
    });
  }

  function stakeExecutionResult(pool, amount, txHash) {
    return { txHash, explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
  }

  async function legacyExecuteOnChainStaking({
    wallet,
    poolId,
    amount,
    lockDays = 181,
    slippageBps = 50,
    referral = ZERO_ADDRESS,
    tokenBalance = null
  } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const pool = findStakingPool(poolId);
    if (!pool) throw new Error(t(`不支持的质押池: ${poolId}`, `Unsupported staking pool: ${poolId}`));

    const resolvedTokenBal = tokenBalance !== null && tokenBalance !== undefined ? tokenBalance : resolveWalletPoolTokenBalance(wallet, pool);

    let effectiveIsNative = !pool.isTokenStake || Boolean(pool.useNativeOrPrecompile);
    let effectiveTokenBal = resolvedTokenBal;
    if ((pool.isBurrowSupply || pool.isAaveV3) && pool.isNativeWrapSupply) {
      const addrLower = String(pool.tokenContract || '').toLowerCase();
      const wrappedBal = pool.isBurrowSupply
        ? Number(wallet.nearNep141Balances?.[pool.tokenContract]?.formatted || 0)
        : Number(
            wallet.erc20Balances?.[`${pool.chain}_${addrLower}`] ??
            wallet.erc20Balances?.[pool.chain]?.[addrLower] ??
            0
          );
      if (wrappedBal >= Number(amount)) {
        effectiveIsNative = false;
        effectiveTokenBal = wrappedBal;
      } else if ((pool.isAaveV3 || pool.isBurrowSupply) && wrappedBal > 0) {
        const nativeAvail = Number(wallet.nativeBalances?.[pool.chain] ?? (pool.chain === 'near' ? wallet.nearBalance : 0) ?? 0);
        if (wrappedBal + nativeAvail >= Number(amount)) {
          effectiveIsNative = false;
          effectiveTokenBal = wrappedBal + nativeAvail;
        } else {
          effectiveIsNative = true;
        }
      } else {
        effectiveIsNative = true;
      }
    }

    validateSufficientChainBalance({
      wallet,
      chain: pool.chain,
      tokenSymbol: pool.inSymbol,
      amount,
      isNative: effectiveIsNative,
      tokenBalance: effectiveIsNative ? null : effectiveTokenBal
    });

    await ensureWalletSigningKeysAsync(wallet);

    // A. NEAR 原生质押 / Rhea / Burrow 代币质押：步骤顺序（存储押金 → 包装差额 → ft_transfer_call / 原生质押）
    // 与最低 Gas 全部在 Chains（near/staking.mjs#executeNearStakeSession），旧层只提供凭据、端口与结果整形。
    if (pool.chain === 'near') {
      const accountId = wallet.nearNamedAccount || wallet.nearAddress;
      if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
        throw new Error(t('NEAR 私钥不可用', 'NEAR private key unavailable'));
      }
      const txHash = await requireNearStakeChains('executeNearStakeSession').executeNearStakeSession({
        pool,
        amount,
        lockDays,
        ports: { ...createNearCallPorts(wallet, accountId), translate: t }
      });
      return stakeExecutionResult(pool, amount, txHash);
    }

    // B. Solana Staking (Jupiter DAO Governance JUP->Staked JUP + SOL Liquid Staking LSTs)
    if (pool.chain === 'sol') {
      const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
      if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
        throw new Error(t('Solana 账户地址不可用', 'Solana address unavailable'));
      }
      if (pool.isTokenStake) {
        const solGas = resolveWalletChainBalance(wallet, 'sol');
        if (solGas < DEFAULT_GAS_BUFFERS.sol) {
          throw new Error(t(`SOL 余额不足以支付交易费 (当前: ${solGas.toFixed(4)} SOL)`, `Insufficient SOL for gas (Available: ${solGas.toFixed(4)} SOL)`));
        }
      }
      if (pool.isJupiterDao) {
        // Jupiter DAO 锁仓指令（escrow/locker/Anchor discriminator/PDA）唯一实现在 Chains（solana/staking.mjs）。
        const solChains = requireSolanaChains('buildJupiterDaoLockInstructions');
        const plan = await solChains.buildJupiterDaoLockInstructions({
          owner: wallet.solAddress,
          voterProgramId: pool.contract || undefined,
          lockerAddress: pool.lockerAddress || undefined,
          jupMint: pool.tokenContract || pool.inputMint || undefined,
          amountRaw: toBaseUnits(amount, pool.decimals || 6),
          runRpc: callSolanaRpc
        });
        const res = await buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions: plan.instructions });
        if (!res || !res.txHash) {
          const err = new Error(t('Solana 交易未返回签名，未确认成功', 'Solana transaction returned no signature'));
          err.code = 'SOLANA_TX_HASH_MISSING';
          throw err;
        }
        return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
      }

      const inMint = pool.inputMint || pool.tokenContract || WSOL_MINT;
      const rawAmt = toBaseUnits(amount, pool.decimals || 9);
      const quote = await api.quoteSolanaJupiterSwap({
        inputMint: inMint,
        outputMint: pool.mintOut,
        amountRaw: rawAmt,
        slippageBps,
        platformFeeBps: 0
      });
      const res = await api.executeSolanaJupiterSwap({
        wallet,
        quoteResponse: quote,
        wrapAndUnwrapSol: !pool.isTokenStake,
        tokenBalance: pool.isTokenStake ? resolvedTokenBal : null
      });
      return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
    }

    // C. EVM / Arc / HyperEVM Staking
    const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
    if (!wallet.evmPrivateKey && !hasNearMpc) {
      throw new Error(t('EVM 账户地址不可用', 'EVM address unavailable'));
    }
    const ethersLib = getEthersLib();
    if (!ethersLib) throw new Error(t('签名组件未就绪，请稍后重试', 'Signing engine not ready. Please try again.'));
    const evmSender = resolveWalletEvmSender(wallet, ethersLib);

    let res;
    if (pool.isKyberSwapStake) {
      const amountRaw = toBaseUnits(amount, pool.decimals || 18);
      const q = await quoteEvmDexSwap({
        chainKey: pool.chain,
        srcToken: NATIVE_EVM_SENTINEL,
        destToken: pool.contract,
        amountRaw,
        srcDecimals: 18,
        destDecimals: 18,
        slippageBps,
        feeBps: 0
      });
      if (!q || !q.ok) throw new Error((q && q.error) || t('HyperEVM 质押报价失败', 'HyperEVM staking quote failed'));
      res = await executeEvmDexSwap({
        wallet,
        chainKey: pool.chain,
        routeSource: q.routeSource,
        routeData: q.routeData,
        srcToken: NATIVE_EVM_SENTINEL,
        destToken: pool.contract,
        amountRaw,
        srcDecimals: 18,
        slippageBps,
        feeBps: 0
      });
    } else if (pool.isErc4626) {
      if (pool.isTokenStake) {
        const gasBal = resolveWalletChainBalance(wallet, pool.chain);
        const minGas = DEFAULT_GAS_BUFFERS[pool.chain] || 0.002;
        if (gasBal < minGas) {
          throw new Error(t(`${pool.chainLabel} 原生 Gas 不足`, `Insufficient native gas on ${pool.chainLabel}`));
        }
      }
      const rawAssets = toBaseUnits(amount, pool.decimals || 6);
      const iface = new ethersLib.Interface(['function deposit(uint256 assets, address receiver) returns (uint256)']);
      const data = iface.encodeFunctionData('deposit', [rawAssets, evmSender]);
      res = await sendEvmContractCall({
        wallet,
        chainKey: pool.chain,
        to: pool.contract,
        data,
        value: '0',
        approvalToken: pool.tokenContract,
        spender: pool.contract,
        approvalAmount: rawAssets
      });
    } else if (pool.isAaveV3) {
      const gasBal = resolveWalletChainBalance(wallet, pool.chain);
      const minGas = pool.chain === 'eth' ? 0.005 : (DEFAULT_GAS_BUFFERS[pool.chain] || 0.002);
      if (gasBal < minGas) {
        throw new Error(t(`${pool.chainLabel} ETH Gas 余额不足`, `Insufficient ETH gas on ${pool.chainLabel}`));
      }
      const rawAssets = toBaseUnits(amount, pool.decimals || 6);
      if (pool.isNativeWrapSupply) {
        const addrLower = String(pool.tokenContract || '').toLowerCase();
        const wethBal = Number(
          wallet.erc20Balances?.[`${pool.chain}_${addrLower}`] ??
          wallet.erc20Balances?.[pool.chain]?.[addrLower] ??
          0
        );
        const amountWei = BigInt(rawAssets);
        const wethRaw = BigInt(toBaseUnits(Math.max(0, Number.isFinite(wethBal) ? wethBal : 0), 18));
        if (wethRaw < amountWei) {
          const shortfallWeiBig = amountWei - wethRaw;
          const shortfallHuman = Number(fromBaseUnits(shortfallWeiBig.toString(), 18));
          if (gasBal < shortfallHuman + minGas) {
            throw new Error(t(`${pool.chainLabel} ETH 余额不足以完成 Wrap 与 Supply Gas`, `Insufficient ${pool.chainLabel} ETH for wrap + supply gas`));
          }
          const shortfallWei = shortfallWeiBig.toString();
          if (shortfallWeiBig > 0n) {
            const wrapRes = await sendEvmContractCall({
              wallet,
              chainKey: pool.chain,
              to: pool.tokenContract,
              data: '0xd0e30db0', // WETH9.deposit()
              value: shortfallWei
            });
            if (!wrapRes || !wrapRes.txHash) {
              throw new Error(t('封装 ETH 未完成，已取消存入', 'ETH wrap did not complete; supply cancelled'));
            }
            await waitForEvmTxConfirmation(pool.chain, wrapRes.txHash, 45000);
          }
        }
      }
      const iface = new ethersLib.Interface(['function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)']);
      const data = iface.encodeFunctionData('supply', [pool.tokenContract, rawAssets, evmSender, 0]);
      res = await sendEvmContractCall({
        wallet,
        chainKey: pool.chain,
        to: pool.contract,
        data,
        value: '0',
        approvalToken: pool.tokenContract,
        spender: pool.contract,
        approvalAmount: rawAssets
      });
    } else {
      // Lido submit(address) payable ETH staking
      const iface = new ethersLib.Interface(['function submit(address _referral) payable returns (uint256)']);
      const data = iface.encodeFunctionData('submit', [referral || ZERO_ADDRESS]);
      const valueWei = toBaseUnits(amount, pool.decimals || 18);
      res = await sendEvmContractCall({
        wallet,
        chainKey: pool.chain,
        to: pool.contract,
        data,
        value: valueWei
      });
    }

    return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
  }

  const fetchAllStakingRates = fetchLiveStakingMetrics;
  const executePoolStake = executeOnChainStaking;

