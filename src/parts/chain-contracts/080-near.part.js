  // ==================== NEAR Native & MPC v1.signer Execution ====================
  // 唯一实现：src/chains/near/account.mjs（RPC 响应分类 / 访问密钥与账户查询整形 / Borsh action 编码 /
  // 签名与广播；广播复用 src/chains/near/transfer.mjs 的 broadcastSignedNearTx）。
  // 旧分片只保留：RPC 池注入与 i18n 文案映射、钱包凭据解析、余额预检、MPC 编排。
  // 桥接缺失（浏览器未装载框架 bundle / Node 旧测试）时 console.warn 一次并明确失败，绝不在旧层重写一份。

  let _nearAccountChains = null;
  let _nearAccountChainsWarned = false;
  function getNearAccountChains() {
    if (_nearAccountChains) return _nearAccountChains;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearAccount) || null;
    const mod = bridge || safeRequire('./chains/near/account.mjs');
    if (!mod) {
      if (!_nearAccountChainsWarned) {
        _nearAccountChainsWarned = true;
        console.warn('[legacy] NEAR account Chains bridge unavailable (NearCAExecution.nearAccount / src/chains/near/account.mjs); NEAR account ops will fail explicitly');
      }
      return null;
    }
    _nearAccountChains = mod;
    return mod;
  }

  function requireNearAccountChains(feature) {
    const mod = getNearAccountChains();
    if (mod) return mod;
    const err = new Error(t('NEAR 账户模块不可用，请更新应用后重试', 'NEAR account module unavailable; please update the app'));
    err.code = 'NEAR_ACCOUNT_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  function getWalletNearSignerCredentials(wallet) {
    return requireNearAccountChains('signerCredentials').shapeNearSignerCredentials(wallet);
  }

  function encodeNearPublicKeyBorsh(publicKeyStr) {
    return requireNearAccountChains('encodeNearPublicKey').encodeNearPublicKeyBorsh(publicKeyStr);
  }

  async function nearRpcPostAsync(payload, timeoutMs = 8000, signal = null) {
    const infra = getInfra();
    const pool = getNearRpcPool();
    const body = JSON.stringify(payload);
    // 失败分类（确定性错误不重试 / 限流超时才换节点）由 Chains 适配器统一裁定。
    const classify = requireNearAccountChains('rpcClassification').classifyNearRpcResponse;
    try {
      return await pool.run(
        async (url, legSig) => {
          const res = await fetchJsonWithTimeout(
            url,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body,
              signal: legSig
            },
            timeoutMs
          );
          const verdict = classify(res);
          if (verdict.accept) return infra.success(res);
          const errText = res && res.error
            ? String(res.error.message || JSON.stringify(res.error))
            : `NEAR RPC ${verdict.kind}`;
          return infra.retry(verdict.retryAfterMs, new Error(errText));
        },
        { signal }
      );
    } catch (err) {
      if (err && err.code === infra.ERR_ABORTED) {
        throw translateInfraRequestError(err, infra);
      }
      throw err || new Error(t('NEAR 网络节点请求失败，请稍后重试', 'NEAR network request failed. Please try again.'));
    }
  }

  async function buildSignAndBroadcastNearActionsWithOutcome({ accountId, publicKeyStr, privateKeyStr, receiverId, actionsBytes, actionCount = 1 }) {
    const chains = requireNearAccountChains('signAndBroadcast');
    const cryptoEngine = getCryptoEngine();
    if (!cryptoEngine || typeof cryptoEngine.ed25519SignAsync !== 'function') {
      throw new Error(t('钱包签名引擎不可用', 'Wallet signing engine unavailable'));
    }
    const outcome = await chains.sendNearActions({
      rpcPost: nearRpcPostAsync,
      accountId,
      publicKeyStr,
      privateKeyStr,
      receiverId,
      actionsBytes,
      actionCount,
      translate: t,
      // 签名端口交给钱包引擎：Chains 只拿摘要与种子，不持私钥副本。
      signDigest: (digestBytes, seedHex) => cryptoEngine.ed25519SignAsync(digestBytes, seedHex)
    });
    const shaped = {
      txHash: outcome.txHash,
      successValueB64: outcome.successValueB64,
      result: outcome.result
    };
    api._lastNearOutcome = shaped;
    return shaped;
  }

  async function buildSignAndBroadcastNearActions(params = {}) {
    const out = await buildSignAndBroadcastNearActionsWithOutcome(params);
    return out.txHash;
  }

  async function _signAndSendNearFunctionCallWithOutcome({
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId,
    methodName,
    argsJson = '{}',
    gas = '50000000000000',
    depositYocto = '0'
  } = {}) {
    const chains = requireNearAccountChains('signAndSendNearFunctionCall');
    const actionBytes = chains.encodeFunctionCallAction({
      methodName,
      argsJson,
      gas,
      depositYocto,
      translate: t
    });

    return buildSignAndBroadcastNearActionsWithOutcome({
      accountId,
      publicKeyStr,
      privateKeyStr,
      receiverId,
      actionsBytes: actionBytes
    });
  }

  async function signAndSendNearFunctionCall(params = {}) {
    const out = await _signAndSendNearFunctionCallWithOutcome(params);
    return out.txHash;
  }

  async function signAndSendNearActionsBatch({
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId,
    actions = [],
    wallet = null
  } = {}) {
    const resolvedWallet = wallet ? await ensureWalletSigningKeysAsync(wallet) : null;
    const creds = getWalletNearSignerCredentials(resolvedWallet);
    const sender = accountId || creds.accountId;
    const pub = publicKeyStr || creds.publicKeyStr;
    const priv = privateKeyStr || creds.privateKeyStr;
    if (!sender || !pub || !priv || !receiverId) {
      throw new Error(t('缺少 NEAR 交易签名参数', 'Missing NEAR transaction signing parameters'));
    }
    const chains = requireNearAccountChains('signAndSendNearActionsBatch');
    const encoded = chains.encodeActionList(actions, {
      receiverId,
      defaultPublicKeyStr: pub,
      translate: t
    });

    const out = await buildSignAndBroadcastNearActionsWithOutcome({
      accountId: sender,
      publicKeyStr: pub,
      privateKeyStr: priv,
      receiverId,
      actionsBytes: encoded.bytes,
      actionCount: encoded.count
    });
    const rawRes = out && out.result && typeof out.result === 'object' ? out.result : {};
    const txObj = rawRes.transaction && typeof rawRes.transaction === 'object' ? rawRes.transaction : {};
    const finalOutcome = {
      ...rawRes,
      status: rawRes.status || { SuccessValue: out.successValueB64 || '' },
      transaction: {
        signer_id: sender,
        receiver_id: receiverId,
        ...txObj,
        hash: txObj.hash || out.txHash || ''
      },
      receipts_outcome: Array.isArray(rawRes.receipts_outcome) ? rawRes.receipts_outcome : []
    };
    return {
      txHash: out.txHash,
      explorerUrl: out.txHash ? `${NEAR_EXPLORER_TX}${out.txHash}` : '',
      successValueB64: out.successValueB64,
      outcome: finalOutcome,
      result: finalOutcome
    };
  }

  async function signAndSendNearTransfer({
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId,
    amountNear,
    wallet = null,
    availableBalanceNear = null,
    gasBuffer = null
  } = {}) {
    if (!receiverId) {
      throw new Error(t('缺少 NEAR 收款账户参数', 'Missing NEAR recipient account'));
    }

    if (wallet || (availableBalanceNear !== null && availableBalanceNear !== undefined)) {
      validateSufficientChainBalance({
        wallet: wallet || { nearBalance: availableBalanceNear },
        chain: 'near',
        tokenSymbol: 'NEAR',
        amount: amountNear,
        isNative: true,
        gasBuffer
      });
    } else {
      const amt = Number(amountNear);
      if (!Number.isFinite(amt) || amt <= 0) {
        throw new Error(t('请输入有效的 NEAR 转账金额', 'Enter a valid positive NEAR amount'));
      }
    }

    const resolvedWallet = wallet ? await ensureWalletSigningKeysAsync(wallet) : null;
    const creds = getWalletNearSignerCredentials(resolvedWallet);
    const sender = accountId || creds.accountId;
    const pub = publicKeyStr || creds.publicKeyStr;
    const priv = privateKeyStr || creds.privateKeyStr;

    if (!sender || !pub || !priv) {
      throw new Error(t('缺少 NEAR 账户签名凭据', 'Missing NEAR account signing credentials'));
    }

    const yoctoAmount = toBaseUnits(amountNear, 24);
    if (BigInt(yoctoAmount) <= 0n) {
      throw new Error(t('转账数量过小', 'Transfer amount too small'));
    }

    const framework = (typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null);
    if (framework && typeof framework.sendNearNativeTransfer === 'function') {
      const out = await framework.sendNearNativeTransfer({ rpcPost: nearRpcPostAsync, accountId: sender, publicKeyStr: pub, privateKeyStr: priv, receiverId, amountNear, explorerBase: NEAR_EXPLORER_TX });
      return { txHash: out.txHash, explorerUrl: out.explorerUrl || `${NEAR_EXPLORER_TX}${out.txHash}` };
    }
    const chains = requireNearAccountChains('signAndSendNearTransfer');
    const actionBytes = chains.encodeActionList([{ type: 'Transfer', amountYocto: yoctoAmount }], {
      receiverId,
      defaultPublicKeyStr: pub
    });
    const outcome = await buildSignAndBroadcastNearActionsWithOutcome({
      accountId: sender,
      publicKeyStr: pub,
      privateKeyStr: priv,
      receiverId,
      actionsBytes: actionBytes.bytes,
      actionCount: actionBytes.count
    });
    return { txHash: outcome.txHash, explorerUrl: `${NEAR_EXPLORER_TX}${outcome.txHash}` };
  }

  async function executeNearNep141Transfer({
    wallet,
    tokenContract,
    receiverId,
    amount,
    decimals = 8,
    tokenSymbol = 'TOKEN',
    tokenBalance = null,
    skipStorageCheck = false
  } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const contract = String(tokenContract || '').trim();
    const dest = String(receiverId || '').trim().toLowerCase();
    if (!contract) throw new Error(t('缺少 NEAR 代币合约地址', 'Missing NEAR token contract'));
    if (!dest) throw new Error(t('缺少 NEAR 收款账户', 'Missing NEAR recipient account'));

    const chains = requireNearAccountChains('executeNearNep141Transfer');
    const cachedBal =
      tokenBalance !== null && tokenBalance !== undefined
        ? tokenBalance
        : (wallet.nearNep141Balances && wallet.nearNep141Balances[contract]
            ? wallet.nearNep141Balances[contract].formatted
            : null);

    if (cachedBal !== null) {
      validateSufficientChainBalance({
        wallet,
        chain: 'near',
        tokenSymbol,
        amount,
        isNative: false,
        tokenBalance: cachedBal
      });
    }

    validateSufficientChainBalance({
      wallet,
      chain: 'near',
      tokenSymbol: 'NEAR',
      amount: 0.005,
      isNative: false,
      tokenBalance: resolveWalletChainBalance(wallet, 'near')
    });

    const resolvedWallet = await ensureWalletSigningKeysAsync(wallet);
    const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    if (!sender || !resolvedWallet.nearPublicKey || !resolvedWallet.nearPrivateKey) {
      throw new Error(t('缺少 NEAR 转账账户签名凭据', 'Missing NEAR signing credentials'));
    }

    if (cachedBal === null) {
      const rawFt = await chains.queryNearFtBalance({
        rpcPost: nearRpcPostAsync,
        contractId: contract,
        accountId: sender
      }).catch(() => null);
      if (rawFt === null || rawFt === undefined) {
        throw new Error(t('暂时无法确认代币余额，请刷新后重试', 'Unable to verify token balance; please refresh and retry'));
      }
      const liveBal = Number(fromBaseUnits(String(rawFt), decimals));
      validateSufficientChainBalance({
        wallet: resolvedWallet,
        chain: 'near',
        tokenSymbol,
        amount,
        isNative: false,
        tokenBalance: liveBal
      });
    }

    const rawAmount = toBaseUnits(amount, decimals);
    if (BigInt(rawAmount) <= 0n) {
      throw new Error(t('转账数量过小', 'Transfer amount too small'));
    }

    if (!skipStorageCheck) {
      let storageDepositAttempted = false;
      try {
        const storage = await chains.queryNearStorageBalance({
          rpcPost: nearRpcPostAsync,
          contractId: contract,
          accountId: dest,
          timeoutMs: 6000
        });
        // 只有确认“未注册”（storage_balance_of 返回 null）才补押金；查询失败保持原样跳过（绝不凭失败猜测后广播）。
        if (storage.fetched && storage.total === null) {
          let minStorageYocto = '1250000000000000000000';
          const minBound = await chains.queryNearStorageMinimum({
            rpcPost: nearRpcPostAsync,
            contractId: contract,
            methodName: 'storage_balance_bounds'
          }).catch(() => null);
          if (minBound && /^\d+$/.test(String(minBound)) && BigInt(String(minBound)) > 0n) {
            minStorageYocto = String(minBound);
          }
          const minNearNeeded = Number(fromBaseUnits(minStorageYocto, 24)) + 0.003;
          const curNearBal = resolveWalletChainBalance(wallet, 'near');
          if (curNearBal !== null && curNearBal < minNearNeeded) {
            throw new Error(t(`NEAR 余额不足以支付收款方代币存储押金 (需约 ${minNearNeeded.toFixed(4)} NEAR)`, `Insufficient NEAR for recipient token storage deposit (~${minNearNeeded.toFixed(4)} NEAR)`));
          }
          const creds = getWalletNearSignerCredentials(resolvedWallet);
          storageDepositAttempted = true;
          await api.signAndSendNearFunctionCall({
            accountId: sender,
            publicKeyStr: creds.publicKeyStr,
            privateKeyStr: creds.privateKeyStr,
            receiverId: contract,
            methodName: 'storage_deposit',
            argsJson: JSON.stringify({ account_id: dest, registration_only: true }),
            gas: '30000000000000',
            depositYocto: minStorageYocto
          });
        }
      } catch (storageErr) {
        if (storageDepositAttempted || (storageErr && /Insufficient NEAR|storage/i.test(String(storageErr.message || '')))) {
          throw storageErr;
        }
      }
    }

    const creds = getWalletNearSignerCredentials(resolvedWallet);
    const txHash = await api.signAndSendNearFunctionCall({
      accountId: sender,
      publicKeyStr: creds.publicKeyStr,
      privateKeyStr: creds.privateKeyStr,
      receiverId: contract,
      methodName: 'ft_transfer',
      argsJson: JSON.stringify({ receiver_id: dest, amount: rawAmount }),
      gas: '30000000000000',
      depositYocto: '1'
    });

    return {
      txHash,
      explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`
    };
  }
