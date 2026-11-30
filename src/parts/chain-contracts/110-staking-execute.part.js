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
  // 桥接缺失（旧 bundle / Node 旧单测）时显式回退下方旧实现并 console.warn 留痕，绝不静默。
  function getEarnExecutionBridge() {
    const bridge = typeof globalThis !== 'undefined' ? globalThis.NearCAExecution : null;
    return bridge && bridge.earn && typeof bridge.earn.executeEarnStake === 'function' ? bridge.earn : null;
  }

  function createEarnExecutionPorts(wallet) {
    const accountId = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
    return {
      t,
      explorerBase: NEAR_EXPLORER_TX,
      findPool: findStakingPool,
      readChainBalance: (chain) => resolveWalletChainBalance(wallet, chain),
      readTokenBalance: (pool) => resolveWalletPoolTokenBalance(wallet, pool),
      readWrappedBalance: (contract) => Number(wallet?.nearNep141Balances?.[contract]?.formatted || 0),
      readWrappedRaw: async (contract) => {
        const cached = contract ? wallet?.nearNep141Balances?.[contract]?.raw : null;
        if (cached) return BigInt(String(cached));
        const viewed = await viewNearContractCall(contract, 'ft_balance_of', { account_id: accountId }).catch(() => null);
        return viewed !== null && viewed !== undefined && /^\d+$/.test(String(viewed).trim()) ? BigInt(String(viewed).trim()) : null;
      },
      validateBalance: ({ chain, tokenSymbol, amount, isNative, tokenBalance }) => validateSufficientChainBalance({
        wallet, chain, tokenSymbol, amount, isNative, tokenBalance
      }),
      ensureSigningKeys: () => ensureWalletSigningKeysAsync(wallet),
      ensureStorage: ({ tokenContract, depositYocto }) => ensureNearStorageIfExplicitlyNull(wallet, accountId, tokenContract, depositYocto),
      nearCall: ({ receiverId, methodName, argsJson, gas, depositYocto }) => api.signAndSendNearFunctionCall({
        accountId,
        publicKeyStr: wallet.nearPublicKey,
        privateKeyStr: wallet.nearPrivateKey,
        receiverId,
        methodName,
        argsJson,
        gas,
        depositYocto
      }),
      fromBaseUnits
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

  // 只在 storage_balance_of 明确为 null（RPC 成功返回）时补注册，离线失败绝不瞎扣押金。
  async function ensureNearStorageIfExplicitlyNull(wallet, acctId, contractId, depositYoctoStr) {
    const res = await nearRpcPostAsync(
      {
        jsonrpc: '2.0',
        id: `${contractId}-storage_balance_of`,
        method: 'query',
        params: {
          request_type: 'call_function',
          finality: 'final',
          account_id: contractId,
          method_name: 'storage_balance_of',
          args_base64: bytesToBase64(new TextEncoder().encode(JSON.stringify({ account_id: acctId })))
        }
      },
      4000
    ).catch(() => null);
    const bytes = res && res.result && res.result.result;
    if (!Array.isArray(bytes)) return;
    const parsed = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
    if (parsed !== null) return;
    let finalDeposit = depositYoctoStr;
    try {
      const bounds = await viewNearContractCall(contractId, 'storage_balance_bounds', {}).catch(() => null);
      const minStr = bounds && typeof bounds === 'object' ? (bounds.min ?? bounds.minimum ?? null) : null;
      if (minStr !== null && minStr !== undefined && /^\d+$/.test(String(minStr))) {
        const minBig = BigInt(String(minStr));
        const maxCap = 200_000_000_000_000_000_000_000n; // 0.2 NEAR safety cap
        if (minBig > 0n && minBig <= maxCap) {
          const fallbackBig = /^\d+$/.test(String(depositYoctoStr || '')) ? BigInt(String(depositYoctoStr)) : 0n;
          finalDeposit = (minBig > fallbackBig ? minBig : fallbackBig).toString();
        }
      }
    } catch (_) {}
    await api.signAndSendNearFunctionCall({
      accountId: acctId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      receiverId: contractId,
      methodName: 'storage_deposit',
      argsJson: JSON.stringify({ account_id: acctId, registration_only: true }),
      gas: '30000000000000',
      depositYocto: finalDeposit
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

    // A. NEAR Native Staking & Rhea / Burrow Token Staking/Lending
    if (pool.chain === 'near') {
      const accountId = wallet.nearNamedAccount || wallet.nearAddress;
      if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
        throw new Error(t('NEAR 私钥不可用', 'NEAR private key unavailable'));
      }
      if (pool.isBurrowSupply && pool.isNativeWrapSupply) {
        const nearGasAvail = resolveWalletChainBalance(wallet, 'near');
        if (nearGasAvail < 0.12) {
          throw new Error(t(`NEAR 余额不足以支付合约 Gas 与存储押金 (需 >= 0.12 NEAR，当前: ${nearGasAvail.toFixed(4)} NEAR)`, `Insufficient NEAR for contract gas + storage (need >= 0.12, available: ${nearGasAvail.toFixed(4)} NEAR)`));
        }
        const rawAmt = toBaseUnits(amount, pool.decimals || 24);
        let wnearRaw = 0n;
        try {
          const cachedRaw = wallet.nearNep141Balances?.[pool.tokenContract]?.raw;
          if (cachedRaw) wnearRaw = BigInt(String(cachedRaw));
          else {
            const wStr = await viewNearContractCall(pool.tokenContract, 'ft_balance_of', { account_id: accountId });
            if (wStr) wnearRaw = BigInt(String(wStr));
          }
        } catch (_) {}
        const neededBig = BigInt(rawAmt);
        if (wnearRaw < neededBig) {
          const shortfall = (neededBig - wnearRaw).toString();
          const shortfallNear = Number(fromBaseUnits(shortfall, 24));
          if (nearGasAvail < shortfallNear + 0.12) {
            throw new Error(t(`NEAR 余额不足以完成 Wrap 与合约存储押金 (需 >= ${(shortfallNear + 0.12).toFixed(4)} NEAR，当前: ${nearGasAvail.toFixed(4)})`, `Insufficient NEAR for wrap + storage deposit (need >= ${(shortfallNear + 0.12).toFixed(4)}, available: ${nearGasAvail.toFixed(4)})`));
          }
          await ensureNearStorageIfExplicitlyNull(wallet, accountId, pool.tokenContract, '1250000000000000000000');
          await api.signAndSendNearFunctionCall({
            accountId,
            publicKeyStr: wallet.nearPublicKey,
            privateKeyStr: wallet.nearPrivateKey,
            receiverId: pool.tokenContract,
            methodName: 'near_deposit',
            argsJson: '{}',
            gas: '30000000000000',
            depositYocto: shortfall
          });
        }
        await ensureNearStorageIfExplicitlyNull(wallet, accountId, pool.contract, '100000000000000000000000');
        const txHash = await api.signAndSendNearFunctionCall({
          accountId,
          publicKeyStr: wallet.nearPublicKey,
          privateKeyStr: wallet.nearPrivateKey,
          receiverId: pool.tokenContract,
          methodName: 'ft_transfer_call',
          argsJson: JSON.stringify({ receiver_id: pool.contract, amount: rawAmt, msg: '' }),
          gas: '100000000000000',
          depositYocto: '1'
        });
        return stakeExecutionResult(pool, amount, txHash);
      }
      if (pool.isTokenStake && pool.tokenContract) {
        const nearGasAvail = resolveWalletChainBalance(wallet, 'near');
        const minNearGas = (pool.isBurrowSupply || pool.id === 'rhea_xrhea') ? 0.12 : 0.05;
        if (nearGasAvail < minNearGas) {
          throw new Error(t(`NEAR 余额不足以支付合约 Gas (当前: ${nearGasAvail.toFixed(4)} NEAR)`, `Insufficient NEAR for contract gas (Available: ${nearGasAvail.toFixed(4)} NEAR)`));
        }
        if (pool.id === 'rhea_xrhea') {
          await ensureNearStorageIfExplicitlyNull(wallet, accountId, pool.contract, '1250000000000000000000');
        } else if (pool.isBurrowSupply) {
          await ensureNearStorageIfExplicitlyNull(wallet, accountId, pool.contract, '100000000000000000000000');
        } else if (pool.isLockConvert) {
          await ensureNearStorageIfExplicitlyNull(wallet, accountId, pool.contract, '3000000000000000000000');
        }
        let validatedLockDays = null;
        if (pool.isLockConvert) {
          const allowedDays = Array.isArray(pool.lockTiers) && pool.lockTiers.length > 0
            ? pool.lockTiers.map((tier) => Number(tier && tier.days)).filter((d) => Number.isInteger(d) && d > 0)
            : [15, 45, 91, 181];
          const validTiers = allowedDays.length > 0 ? allowedDays : [15, 45, 91, 181];
          const parsedLockDays = Number(lockDays);
          if (!Number.isInteger(parsedLockDays) || !validTiers.includes(parsedLockDays)) {
            throw new Error(t(`不支持的锁仓周期: ${lockDays} 天 (可选: ${validTiers.join(' / ')} 天)`, `Unsupported lock period: ${lockDays} days (allowed: ${validTiers.join(', ')})`));
          }
          validatedLockDays = parsedLockDays;
        }
        const rawAmt = toBaseUnits(amount, pool.decimals || 18);
        const msg = pool.isLockConvert ? JSON.stringify({ Oneshot: { lock_period_days: validatedLockDays, source_token_id: pool.tokenContract, target_token_id: 'token.rhealab.near' } }) : '';
        const txHash = await api.signAndSendNearFunctionCall({
          accountId,
          publicKeyStr: wallet.nearPublicKey,
          privateKeyStr: wallet.nearPrivateKey,
          receiverId: pool.tokenContract,
          methodName: 'ft_transfer_call',
          argsJson: JSON.stringify({ receiver_id: pool.contract, amount: rawAmt, msg }),
          gas: (pool.isLockConvert || pool.isBurrowSupply) ? '100000000000000' : '80000000000000',
          depositYocto: '1'
        });
        return stakeExecutionResult(pool, amount, txHash);
      }

      const yocto = toBaseUnits(amount, pool.decimals || 24);
      const txHash = await api.signAndSendNearFunctionCall({
        accountId,
        publicKeyStr: wallet.nearPublicKey,
        privateKeyStr: wallet.nearPrivateKey,
        receiverId: pool.contract,
        methodName: pool.method || 'deposit_and_stake',
        argsJson: '{}',
        gas: '80000000000000',
        depositYocto: yocto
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
        const ownerStr = wallet.solAddress;
        const voterProgId = pool.contract || 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj';
        const lockerStr = pool.lockerAddress || 'CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN';
        const jupMintStr = pool.tokenContract || pool.inputMint || 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
        const tokProg = SPL_TOKEN_PROGRAM_ID;
        const ataProg = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
        const sysProg = '11111111111111111111111111111111';
        const rawAmt = toBaseUnits(amount, pool.decimals || 6);

        const escrowPda = await findSolanaPdaAsync([[new TextEncoder().encode('Escrow'), base58Decode(lockerStr), base58Decode(ownerStr)]], base58Decode(voterProgId));
        const escrowTokensPda = await findSolanaPdaAsync([[escrowPda.bytes, base58Decode(tokProg), base58Decode(jupMintStr)]], base58Decode(ataProg));
        const sourceTokensPda = await findSolanaPdaAsync([[base58Decode(ownerStr), base58Decode(tokProg), base58Decode(jupMintStr)]], base58Decode(ataProg));

        const escrowInfo = await callSolanaRpc('getAccountInfo', [escrowPda.address, { encoding: 'base64' }]).catch(() => null);
        const instructions = [];
        if (!escrowInfo || !escrowInfo.value) {
          instructions.push({
            programId: voterProgId,
            keys: [
              { pubkey: lockerStr, isSigner: false, isWritable: true },
              { pubkey: escrowPda.address, isSigner: false, isWritable: true },
              { pubkey: ownerStr, isSigner: true, isWritable: true },
              { pubkey: ownerStr, isSigner: true, isWritable: true },
              { pubkey: sysProg, isSigner: false, isWritable: false }
            ],
            data: hexToBytes('d8b68f0bdc2656b9') // Anchor global:new_escrow
          });
          instructions.push({
            programId: voterProgId,
            keys: [
              { pubkey: lockerStr, isSigner: false, isWritable: true },
              { pubkey: escrowPda.address, isSigner: false, isWritable: true },
              { pubkey: ownerStr, isSigner: true, isWritable: false }
            ],
            data: hexToBytes('a39da184b36b7f8f01') // Anchor global:toggle_max_lock(true)
          });
        }
        instructions.push({
          programId: ataProg,
          keys: [
            { pubkey: ownerStr, isSigner: true, isWritable: true },
            { pubkey: escrowTokensPda.address, isSigner: false, isWritable: true },
            { pubkey: escrowPda.address, isSigner: false, isWritable: false },
            { pubkey: jupMintStr, isSigner: false, isWritable: false },
            { pubkey: sysProg, isSigner: false, isWritable: false },
            { pubkey: tokProg, isSigner: false, isWritable: false }
          ],
          data: new Uint8Array([1]) // AssociatedTokenAccount::CreateIdempotent
        });
        instructions.push({
          programId: voterProgId,
          keys: [
            { pubkey: lockerStr, isSigner: false, isWritable: true },
            { pubkey: escrowPda.address, isSigner: false, isWritable: true },
            { pubkey: escrowTokensPda.address, isSigner: false, isWritable: true },
            { pubkey: ownerStr, isSigner: true, isWritable: false },
            { pubkey: sourceTokensPda.address, isSigner: false, isWritable: true },
            { pubkey: tokProg, isSigner: false, isWritable: false }
          ],
          data: concatUint8Arrays([hexToBytes('05a87635482ecb92'), encodeU64LE(rawAmt)]) // Anchor global:increase_locked_amount
        });

        const res = await buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions });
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

