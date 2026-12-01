// Chains 层 · 多链质押执行端口与回退执行器（NEAR / Solana / EVM / Arc / HyperEVM）。
// 持有钱包余额读取与签名调用组装，不依赖 Domain / UI。
import { say } from './errors.mjs';

/** 读取钱包在指定质押池的输入代币可用余额。 */
export function resolveWalletPoolTokenBalance(wallet, pool, resolveChainBalance) {
  if (!wallet || !pool) return 0;
  if (pool.useNativeOrPrecompile || !pool.isTokenStake) {
    return resolveChainBalance(wallet, pool.chain);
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

/** 构造 NEAR 质押调用端口（供 Domain 编排及 Chains 质押会话复用）。 */
export function createNearCallPorts({
  wallet,
  accountId,
  resolveChainBalance,
  viewContractCall,
  signFunctionCall,
  ensureStorage,
  fromBaseUnits
} = {}) {
  return {
    readChainBalance: (chain) => resolveChainBalance(wallet, chain),
    readWrappedBalance: (contract) => Number(wallet?.nearNep141Balances?.[contract]?.formatted || 0),
    readWrappedRaw: async (contract) => {
      const cached = contract ? wallet?.nearNep141Balances?.[contract]?.raw : null;
      if (cached) return BigInt(String(cached));
      const viewed = await viewContractCall(contract, 'ft_balance_of', { account_id: accountId }).catch(() => null);
      return viewed !== null && viewed !== undefined && /^\d+$/.test(String(viewed).trim())
        ? BigInt(String(viewed).trim())
        : null;
    },
    ensureStorage: ({ tokenContract, depositYocto }) => ensureStorage(wallet, accountId, tokenContract, depositYocto),
    nearCall: (call) => signFunctionCall({
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      ...call
    }),
    fromBaseUnits
  };
}

/** 构造 Domain `executeEarnStake` 所需完整端口。 */
export function createEarnExecutionPorts({
  wallet,
  t,
  explorerBase,
  findPool,
  resolveChainBalance,
  validateBalance,
  ensureSigningKeys,
  viewContractCall,
  signFunctionCall,
  ensureStorage,
  fromBaseUnits
} = {}) {
  const accountId = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
  return {
    ...createNearCallPorts({
      wallet,
      accountId,
      resolveChainBalance,
      viewContractCall,
      signFunctionCall,
      ensureStorage,
      fromBaseUnits
    }),
    t,
    explorerBase,
    findPool,
    readTokenBalance: (pool) => resolveWalletPoolTokenBalance(wallet, pool, resolveChainBalance),
    validateBalance: ({ chain, tokenSymbol, amount, isNative, tokenBalance }) => validateBalance({
      wallet, chain, tokenSymbol, amount, isNative, tokenBalance
    }),
    ensureSigningKeys: () => ensureSigningKeys(wallet)
  };
}

function stakeResult(explorerBase, pool, amount, txHash) {
  return {
    txHash,
    explorerUrl: `${explorerBase}${txHash}`,
    poolId: pool.id,
    inSymbol: pool.inSymbol,
    outSymbol: pool.outSymbol,
    amount: Number(amount)
  };
}

function resolveEffectiveSource(wallet, pool, amount, resolvedTokenBal) {
  let effectiveIsNative = !pool.isTokenStake || Boolean(pool.useNativeOrPrecompile);
  let effectiveTokenBal = resolvedTokenBal;
  if ((pool.isBurrowSupply || pool.isAaveV3) && pool.isNativeWrapSupply) {
    const addrLower = String(pool.tokenContract || '').toLowerCase();
    const wrappedBal = pool.isBurrowSupply
      ? Number(wallet.nearNep141Balances?.[pool.tokenContract]?.formatted || 0)
      : Number(wallet.erc20Balances?.[`${pool.chain}_${addrLower}`] ?? wallet.erc20Balances?.[pool.chain]?.[addrLower] ?? 0);
    if (wrappedBal >= Number(amount)) {
      effectiveIsNative = false;
      effectiveTokenBal = wrappedBal;
    } else if (wrappedBal > 0) {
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
  return { effectiveIsNative, effectiveTokenBal };
}

/** 多链质押执行（NEAR 回退 + Solana Jupiter DAO/LST + EVM KyberSwap/ERC-4626/Aave V3/Lido）。 */
export async function executeLegacyMultiChainStaking({
  wallet,
  poolId,
  amount,
  lockDays = 181,
  slippageBps = 50,
  referral,
  tokenBalance = null,
  ports
} = {}) {
  const {
    t,
    explorerBase,
    zeroAddress,
    nativeEvmSentinel,
    wsolMint,
    defaultGasBuffers,
    findPool,
    resolveChainBalance,
    validateBalance,
    ensureSigningKeys,
    toBaseUnits,
    fromBaseUnits,
    viewContractCall,
    signFunctionCall,
    ensureStorage,
    requireNearStakeChains,
    requireSolanaChains,
    callSolanaRpc,
    buildAndBroadcastSolanaInstructions,
    quoteSolanaJupiterSwap,
    executeSolanaJupiterSwap,
    getEthersLib,
    resolveWalletEvmSender,
    quoteEvmDexSwap,
    executeEvmDexSwap,
    sendEvmContractCall,
    waitForEvmTxConfirmation
  } = ports;

  if (!wallet) throw new Error(say(t, '钱包对象不可用', 'Wallet is required'));
  const pool = findPool(poolId);
  if (!pool) throw new Error(say(t, `不支持的质押池: ${poolId}`, `Unsupported staking pool: ${poolId}`));

  const resolvedTokenBal = tokenBalance !== null && tokenBalance !== undefined
    ? tokenBalance
    : resolveWalletPoolTokenBalance(wallet, pool, resolveChainBalance);
  const { effectiveIsNative, effectiveTokenBal } = resolveEffectiveSource(wallet, pool, amount, resolvedTokenBal);

  validateBalance({
    wallet,
    chain: pool.chain,
    tokenSymbol: pool.inSymbol,
    amount,
    isNative: effectiveIsNative,
    tokenBalance: effectiveIsNative ? null : effectiveTokenBal
  });

  await ensureSigningKeys(wallet);

  if (pool.chain === 'near') {
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(say(t, 'NEAR 私钥不可用', 'NEAR private key unavailable'));
    }
    const txHash = await requireNearStakeChains('executeNearStakeSession').executeNearStakeSession({
      pool,
      amount,
      lockDays,
      ports: {
        ...createNearCallPorts({
          wallet, accountId, resolveChainBalance, viewContractCall, signFunctionCall, ensureStorage, fromBaseUnits
        }),
        translate: t
      }
    });
    return stakeResult(explorerBase, pool, amount, txHash);
  }

  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);

  if (pool.chain === 'sol') {
    if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
      throw new Error(say(t, 'Solana 账户地址不可用', 'Solana address unavailable'));
    }
    if (pool.isTokenStake) {
      const solGas = resolveChainBalance(wallet, 'sol');
      if (solGas < defaultGasBuffers.sol) {
        throw new Error(say(t, `SOL 余额不足以支付交易费 (当前: ${solGas.toFixed(4)} SOL)`, `Insufficient SOL for gas (Available: ${solGas.toFixed(4)} SOL)`));
      }
    }
    if (pool.isJupiterDao) {
      const plan = await requireSolanaChains('buildJupiterDaoLockInstructions').buildJupiterDaoLockInstructions({
        owner: wallet.solAddress,
        voterProgramId: pool.contract || undefined,
        lockerAddress: pool.lockerAddress || undefined,
        jupMint: pool.tokenContract || pool.inputMint || undefined,
        amountRaw: toBaseUnits(amount, pool.decimals || 6),
        runRpc: callSolanaRpc
      });
      const res = await buildAndBroadcastSolanaInstructions({ wallet, instructions: plan.instructions });
      if (!res || !res.txHash) {
        const err = new Error(say(t, 'Solana 交易未返回签名，未确认成功', 'Solana transaction returned no signature'));
        err.code = 'SOLANA_TX_HASH_MISSING';
        throw err;
      }
      return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
    }
    const inMint = pool.inputMint || pool.tokenContract || wsolMint;
    const quote = await quoteSolanaJupiterSwap({
      inputMint: inMint,
      outputMint: pool.mintOut,
      amountRaw: toBaseUnits(amount, pool.decimals || 9),
      slippageBps,
      platformFeeBps: 0
    });
    const res = await executeSolanaJupiterSwap({
      wallet,
      quoteResponse: quote,
      wrapAndUnwrapSol: !pool.isTokenStake,
      tokenBalance: pool.isTokenStake ? resolvedTokenBal : null
    });
    return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
  }

  if (!wallet.evmPrivateKey && !hasNearMpc) {
    throw new Error(say(t, 'EVM 账户地址不可用', 'EVM address unavailable'));
  }
  const ethersLib = getEthersLib();
  if (!ethersLib) throw new Error(say(t, '签名组件未就绪，请稍后重试', 'Signing engine not ready. Please try again.'));
  const evmSender = resolveWalletEvmSender(wallet, ethersLib);

  let res;
  if (pool.isKyberSwapStake) {
    const amountRaw = toBaseUnits(amount, pool.decimals || 18);
    const q = await quoteEvmDexSwap({
      chainKey: pool.chain, srcToken: nativeEvmSentinel, destToken: pool.contract,
      amountRaw, srcDecimals: 18, destDecimals: 18, slippageBps, feeBps: 0
    });
    if (!q || !q.ok) throw new Error((q && q.error) || say(t, 'HyperEVM 质押报价失败', 'HyperEVM staking quote failed'));
    res = await executeEvmDexSwap({
      wallet, chainKey: pool.chain, routeSource: q.routeSource, routeData: q.routeData,
      srcToken: nativeEvmSentinel, destToken: pool.contract, amountRaw, srcDecimals: 18, slippageBps, feeBps: 0
    });
  } else if (pool.isErc4626) {
    if (pool.isTokenStake) {
      const gasBal = resolveChainBalance(wallet, pool.chain);
      if (gasBal < (defaultGasBuffers[pool.chain] || 0.002)) {
        throw new Error(say(t, `${pool.chainLabel} 原生 Gas 不足`, `Insufficient native gas on ${pool.chainLabel}`));
      }
    }
    const rawAssets = toBaseUnits(amount, pool.decimals || 6);
    const data = new ethersLib.Interface(['function deposit(uint256 assets, address receiver) returns (uint256)']).encodeFunctionData('deposit', [rawAssets, evmSender]);
    res = await sendEvmContractCall({
      wallet, chainKey: pool.chain, to: pool.contract, data, value: '0',
      approvalToken: pool.tokenContract, spender: pool.contract, approvalAmount: rawAssets
    });
  } else if (pool.isAaveV3) {
    const gasBal = resolveChainBalance(wallet, pool.chain);
    const minGas = pool.chain === 'eth' ? 0.005 : (defaultGasBuffers[pool.chain] || 0.002);
    if (gasBal < minGas) throw new Error(say(t, `${pool.chainLabel} ETH Gas 余额不足`, `Insufficient ETH gas on ${pool.chainLabel}`));
    const rawAssets = toBaseUnits(amount, pool.decimals || 6);
    if (pool.isNativeWrapSupply) {
      const addrLower = String(pool.tokenContract || '').toLowerCase();
      const wethBal = Number(wallet.erc20Balances?.[`${pool.chain}_${addrLower}`] ?? wallet.erc20Balances?.[pool.chain]?.[addrLower] ?? 0);
      const amountWei = BigInt(rawAssets);
      const wethRaw = BigInt(toBaseUnits(Math.max(0, Number.isFinite(wethBal) ? wethBal : 0), 18));
      if (wethRaw < amountWei) {
        const shortfallWeiBig = amountWei - wethRaw;
        const shortfallHuman = Number(fromBaseUnits(shortfallWeiBig.toString(), 18));
        if (gasBal < shortfallHuman + minGas) {
          throw new Error(say(t, `${pool.chainLabel} ETH 余额不足以完成 Wrap 与 Supply Gas`, `Insufficient ${pool.chainLabel} ETH for wrap + supply gas`));
        }
        if (shortfallWeiBig > 0n) {
          const wrapRes = await sendEvmContractCall({ wallet, chainKey: pool.chain, to: pool.tokenContract, data: '0xd0e30db0', value: shortfallWeiBig.toString() });
          if (!wrapRes || !wrapRes.txHash) {
            throw new Error(say(t, '封装 ETH 未完成，已取消存入', 'ETH wrap did not complete; supply cancelled'));
          }
          await waitForEvmTxConfirmation(pool.chain, wrapRes.txHash, 45000);
        }
      }
    }
    const data = new ethersLib.Interface(['function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)']).encodeFunctionData('supply', [pool.tokenContract, rawAssets, evmSender, 0]);
    res = await sendEvmContractCall({
      wallet, chainKey: pool.chain, to: pool.contract, data, value: '0',
      approvalToken: pool.tokenContract, spender: pool.contract, approvalAmount: rawAssets
    });
  } else {
    const data = new ethersLib.Interface(['function submit(address _referral) payable returns (uint256)']).encodeFunctionData('submit', [referral || zeroAddress]);
    res = await sendEvmContractCall({
      wallet, chainKey: pool.chain, to: pool.contract, data, value: toBaseUnits(amount, pool.decimals || 18)
    });
  }

  return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
}
