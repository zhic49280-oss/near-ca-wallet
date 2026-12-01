  // ======================== NEAR Access Keys Management & Key Rotation ========================
  // 唯一实现：src/chains/near/keys.mjs（查询 / 权限与所有权判定 / Borsh 构建 / 签名广播 / 换钥顺序），
  // src/chains/near/account.mjs（命名账户注册与隐式账户 sweep），src/chains/near/mpc.mjs（v1.signer 载荷归一）。
  // 旧分片只保留钱包凭据解析、余额预检注入与 i18n 文案；桥接缺失时 console.warn 一次并明确失败，
  // 绝不在旧层重新实现一份（Node 旧测试走 safeRequire 直接加载同一模块）。

  let _nearKeysChains = null;
  let _nearKeysChainsWarned = false;
  function getNearKeysChains() {
    if (_nearKeysChains) return _nearKeysChains;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearKeys) || null;
    const mod = bridge || safeRequire('./chains/near/keys.mjs');
    if (!mod) {
      if (!_nearKeysChainsWarned) {
        _nearKeysChainsWarned = true;
        console.warn('[legacy] NEAR keys Chains bridge unavailable (NearCAExecution.nearKeys / src/chains/near/keys.mjs); NEAR key operations will fail explicitly');
      }
      return null;
    }
    _nearKeysChains = mod;
    return mod;
  }

  function requireNearKeysChains(feature) {
    const mod = getNearKeysChains();
    if (mod) return mod;
    const err = new Error(t('NEAR 密钥模块不可用，请更新应用后重试', 'NEAR key module unavailable; please update the app'));
    err.code = 'NEAR_KEYS_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  /** 命名账户注册 / MPC 载荷归一的 Chains 出口（浏览器走 NearCAExecution，Node 旧测试 safeRequire）。 */
  function requireNearChainsModule(bridgeName, relPath, feature, unavailableMessage) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[bridgeName]) || null;
    const mod = bridge || safeRequire(relPath);
    if (mod) return mod;
    const [zh, en] = unavailableMessage;
    const err = new Error(t(zh, en));
    err.code = 'NEAR_KEYS_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  function getNearNamedAccountChains(feature = 'registerNearNamedAccount') {
    return requireNearChainsModule(
      'nearAccount',
      './chains/near/account.mjs',
      feature,
      ['NEAR 账户模块不可用，请更新应用后重试', 'NEAR account module unavailable; please update the app']
    );
  }

  function getNearMpcChains(feature = 'mpc') {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null;
    const mod = (bridge && (bridge.nearMpc || bridge.nearKeys)) || safeRequire('./chains/near/mpc.mjs');
    if (mod && typeof mod.buildMpcSignRequest === 'function') return mod;
    const err = new Error(t('NEAR MPC 模块不可用，请更新应用后重试', 'NEAR MPC module unavailable; please update the app'));
    err.code = 'NEAR_KEYS_CHAINS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  async function fetchNearAccessKeysAsync(accountId) {
    return requireNearKeysChains('fetchNearAccessKeys').fetchNearAccessKeys({
      rpcPost: nearRpcPostAsync,
      accountId,
      translate: t
    });
  }

  function buildAddKeyActionBytes({ newPublicKeyStr, permission = 'FullAccess' } = {}) {
    return requireNearKeysChains('buildAddKeyAction').buildAddKeyAction({ newPublicKeyStr, permission, translate: t });
  }

  function buildDeleteKeyActionBytes({ targetPublicKeyStr } = {}) {
    return requireNearKeysChains('buildDeleteKeyAction').buildDeleteKeyAction({ targetPublicKeyStr });
  }

  function buildDeleteAccountActionBytes({ beneficiaryId } = {}) {
    return requireNearKeysChains('buildDeleteAccountAction').buildDeleteAccountAction({ beneficiaryId, translate: t });
  }

  async function checkNearAccountAvailability(accountId) {
    return requireNearKeysChains('checkNearAccountAvailability').checkNearAccountAvailability({
      rpcPost: nearRpcPostAsync,
      accountId,
      translate: t
    });
  }

  async function resolveNearKeySigner(wallet) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const resolved = await ensureWalletSigningKeysAsync(wallet);
    const creds = getWalletNearSignerCredentials(resolved);
    if (!creds.accountId || !creds.publicKeyStr || !creds.privateKeyStr) {
      throw new Error(t('当前 NEAR 账户缺少签名密钥', 'Missing NEAR signing credentials'));
    }
    return { resolved, creds };
  }

  function assertNearKeyFeeBalance(resolved, amount) {
    validateSufficientChainBalance({ wallet: resolved, chain: 'near', tokenSymbol: 'NEAR', amount, isNative: true });
  }

  async function addNearAccessKeyAsync({ wallet, newPublicKeyStr } = {}) {
    const chains = requireNearKeysChains('addNearAccessKey');
    const { resolved, creds } = await resolveNearKeySigner(wallet);
    return chains.addNearAccessKey({
      rpcPost: nearRpcPostAsync,
      accountId: creds.accountId,
      publicKeyStr: creds.publicKeyStr,
      privateKeyStr: creds.privateKeyStr,
      newPublicKeyStr,
      translate: t,
      explorerBase: NEAR_EXPLORER_TX,
      assertFunds: () => assertNearKeyFeeBalance(resolved, 0.002)
    });
  }

  async function deleteNearAccessKeyAsync({ wallet, targetPublicKeyStr, skipSafetyCheck = false } = {}) {
    const chains = requireNearKeysChains('deleteNearAccessKey');
    const { resolved, creds } = await resolveNearKeySigner(wallet);
    return chains.deleteNearAccessKey({
      rpcPost: nearRpcPostAsync,
      accountId: creds.accountId,
      publicKeyStr: creds.publicKeyStr,
      privateKeyStr: creds.privateKeyStr,
      currentPublicKeys: [creds.publicKeyStr, creds.publicKeyHandleStr],
      targetPublicKeyStr,
      skipSafetyCheck,
      translate: t,
      explorerBase: NEAR_EXPLORER_TX,
      // 本地安全拦截先行，只有通过后才做余额预检（余额不足同样零广播）。
      assertFunds: () => assertNearKeyFeeBalance(resolved, 0.002)
    });
  }

  async function rotateNearAccountKeyAsync({ wallet, newMnemonic, deleteOldKey = true } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const cryptoEngine = getCryptoEngine();
    const resolved = await ensureWalletSigningKeysAsync(wallet);
    const creds = getWalletNearSignerCredentials(resolved);
    if (!creds.accountId || !creds.publicKeyStr || !creds.privateKeyStr) {
      throw new Error(t('当前 NEAR 账户缺少签名密钥', 'Missing NEAR signing credentials'));
    }

    // 新助记词派生在旧层（凭据解析），换钥顺序与签名广播在 Chains（keys.mjs）。
    const newDerived = await cryptoEngine.deriveNearFromSeedAsync(newMnemonic, 0);
    const rotated = await requireNearKeysChains('rotateNearAccessKey').rotateNearAccessKey({
      rpcPost: nearRpcPostAsync,
      accountId: creds.accountId,
      publicKeyStr: creds.publicKeyStr,
      privateKeyStr: creds.privateKeyStr,
      newPublicKeyStr: newDerived.nearPublicKey,
      newPrivateKeyStr: newDerived.nearPrivateKey,
      deleteOldKey,
      translate: t,
      explorerBase: NEAR_EXPLORER_TX,
      // 本地余额预检先行：不足时零 RPC、零广播。
      assertFunds: () => validateSufficientChainBalance({ wallet: resolved, chain: 'near', tokenSymbol: 'NEAR', amount: 0.005, isNative: true })
    }).catch((err) => {
      if (err && err.code === 'NEAR_KEYS_ROTATE_UNCONFIRMED') {
        throw new Error(t('新密钥已提交但尚未在链上确认，已中止删除旧密钥以确保安全', 'New key not yet confirmed on-chain; aborted removing old key for safety'));
      }
      throw err;
    });

    return {
      addTxHash: rotated.addTxHash,
      deleteTxHash: rotated.deleteTxHash,
      newDerived,
      explorerUrl: rotated.explorerUrl
    };
  }

  async function registerNearNamedAccountOnChain({
    implicitAccountId,
    publicKeyStr,
    privateKeyStr,
    newAccountId,
    availableBalanceNear = null,
    wallet = null,
    sweepImplicitToNamed = true
  } = {}) {
    const resolvedWallet = wallet ? await ensureWalletSigningKeysAsync(wallet) : null;
    const sender = implicitAccountId || (resolvedWallet && (resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress));
    const pub = publicKeyStr || (resolvedWallet && resolvedWallet.nearPublicKey);
    const priv = privateKeyStr || (resolvedWallet && resolvedWallet.nearPrivateKey);
    const domain = String(newAccountId || '').trim().toLowerCase();

    if (!/^[a-z0-9_-]{2,59}\.near$/.test(domain)) {
      throw new Error(t('请输入有效的 .near 域名（如 alice.near）', 'Enter a valid .near account ID (e.g. alice.near)'));
    }
    if (!sender || !pub || !priv) {
      throw new Error(t('缺少 NEAR 账户签名凭据', 'Missing NEAR account signing credentials'));
    }

    const chains = getNearNamedAccountChains('registerNearNamedAccount');
    // 余额预检（本地先行）：缓存余额不足时零 RPC；无缓存才查一次 view_account。
    let knownBal = availableBalanceNear;
    if (knownBal === null || knownBal === undefined) {
      if (resolvedWallet && typeof resolvedWallet.nearBalance === 'number') knownBal = resolvedWallet.nearBalance;
    }
    if (knownBal === null || knownBal === undefined) {
      const balRes = await nearRpcPostAsync(
        { jsonrpc: '2.0', id: 'reg-bal', method: 'query', params: { request_type: 'view_account', finality: 'final', account_id: sender } },
        8000
      );
      knownBal = balRes && balRes.result && balRes.result.amount !== undefined
        ? Number(fromBaseUnits(String(balRes.result.amount), 24))
        : 0;
    }
    validateSufficientChainBalance({
      wallet: { nearBalance: knownBal },
      chain: 'near',
      tokenSymbol: 'NEAR',
      amount: 0.05,
      isNative: true,
      gasBuffer: 0.005
    });

    try {
      return await chains.registerNearNamedAccount({
        rpcPost: nearRpcPostAsync,
        sender,
        publicKeyStr: pub,
        privateKeyStr: priv,
        newAccountId: domain,
        sweepImplicitToNamed,
        localFtBalances: (resolvedWallet && resolvedWallet.nearNep141Balances) || {},
        fetchAccountFtTokens: fetchFastNearAccountFt,
        signDigest: (() => {
          const engine = getCryptoEngine();
          return engine && typeof engine.ed25519SignAsync === 'function'
            ? (digest, seedHex) => engine.ed25519SignAsync(digest, seedHex)
            : null;
        })(),
        translate: t,
        explorerBase: NEAR_EXPLORER_TX,
        assertFunds: () => validateSufficientChainBalance({
          wallet: { nearBalance: knownBal },
          chain: 'near',
          tokenSymbol: 'NEAR',
          amount: 0.05,
          isNative: true,
          gasBuffer: 0.005
        })
      });
    } catch (err) {
      if (err && err.code === 'NEAR_ACCOUNT_ID_INVALID') {
        throw new Error(t('请输入有效的 .near 域名（如 alice.near）', 'Enter a valid .near account ID (e.g. alice.near)'));
      }
      throw err;
    }
  }

  /** MPC 载荷归一（32 字节摘要 / EdDSA ≤1232 字节）与请求体组装在 Chains（near/mpc.mjs），这里只做文案映射。 */
  function normalizePayload32Bytes(payloadHash32Bytes) {
    try {
      return getNearMpcChains('normalizeMpcDigest32').normalizeMpcDigest32(payloadHash32Bytes);
    } catch (err) {
      if (err && err.code === 'NEAR_MPC_PAYLOAD_LENGTH_INVALID') {
        throw new Error(t('MPC 签名载荷必须是 32 字节哈希', 'payloadHash32Bytes must be exactly 32 bytes'));
      }
      if (err && err.code === 'NEAR_MPC_PAYLOAD_FORMAT_INVALID') {
        throw new Error(t('无效的 MPC 32 字节载荷格式', 'Invalid payloadHash32Bytes format'));
      }
      throw err;
    }
  }

  function normalizeMpcEddsaBytes(payloadInput) {
    try {
      return getNearMpcChains('normalizeMpcEddsaPayload').normalizeMpcEddsaPayload(payloadInput);
    } catch (err) {
      if (err && err.code === 'NEAR_MPC_EDDSA_PAYLOAD_TOO_LARGE') {
        throw new Error(t('EdDSA MPC 签名载荷不能超过 1232 字节', 'EdDSA payload must not exceed 1232 bytes'));
      }
      if (err && err.code === 'NEAR_MPC_PAYLOAD_FORMAT_INVALID') {
        throw new Error(t('无效的 EdDSA MPC 载荷格式', 'Invalid EdDSA payload format'));
      }
      throw err;
    }
  }

  function decodeSuccessValueJson(b64) {
    return getNearMpcChains('decodeMpcSuccessValueJson').decodeMpcSuccessValueJson(b64, {
      decodeBase64: base64ToBytes,
      decodeText: (bytes) => new TextDecoder().decode(bytes)
    });
  }

  /**
   * Calls v1.signer on NEAR Mainnet (`sign`) so the user's NEAR master account can authorize
   * cross-chain MPC signatures across both domain_id: 0 (Secp256k1 EVM/BTC/Pearl) and domain_id: 1 (Ed25519 Solana).
   * 请求体（payload/payload_v2、path、key_version）由 Chains 组装；签名广播与钱包凭据解析留在这里。
   */
  async function requestNearMpcChainSignature({
    wallet,
    payloadHash32Bytes,
    payloadBytes = null,
    path = 'ethereum-1',
    domainId = null,
    keyVersion = 0,
    depositYocto = '1'
  } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    let prepared;
    try {
      prepared = getNearMpcChains('buildMpcSignRequest').buildMpcSignRequest({
        payloadHash32Bytes,
        payloadBytes,
        path,
        domainId,
        keyVersion
      });
    } catch (err) {
      if (err && err.code === 'NEAR_MPC_DOMAIN_UNSUPPORTED') {
        throw new Error(t('不支持的 MPC 签名域', 'Unsupported MPC signing domain'));
      }
      throw err;
    }
    const requestBody = prepared.requestBody;
    const isEddsa = prepared.isEddsa;

    const depositNear = Number(fromBaseUnits(String(depositYocto || '1'), 24));
    validateSufficientChainBalance({
      wallet,
      chain: 'near',
      tokenSymbol: 'NEAR',
      amount: depositNear > 0 ? depositNear : 0.000001,
      isNative: true,
      gasBuffer: 0.005
    });

    await ensureWalletSigningKeysAsync(wallet);

    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(t('NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
    }

    const useDirectOutcome = api.signAndSendNearFunctionCall === signAndSendNearFunctionCall;
    let txHash;
    let outcomeObj = null;
    const callParams = {
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      receiverId: V1_SIGNER_CONTRACT,
      methodName: 'sign',
      argsJson: JSON.stringify(requestBody),
      gas: '250000000000000',
      depositYocto: String(depositYocto)
    };
    if (useDirectOutcome) {
      outcomeObj = await _signAndSendNearFunctionCallWithOutcome(callParams);
      txHash = outcomeObj.txHash;
    } else {
      api._lastNearOutcome = null;
      txHash = await api.signAndSendNearFunctionCall(callParams);
      outcomeObj = api._lastNearOutcome && api._lastNearOutcome.txHash === txHash ? api._lastNearOutcome : null;
    }

    let mpcSignature = null;
    if (outcomeObj && outcomeObj.successValueB64) {
      mpcSignature = decodeSuccessValueJson(outcomeObj.successValueB64);
    }

    return {
      txHash,
      explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`,
      signerContract: V1_SIGNER_CONTRACT,
      accountId,
      path: requestBody.request.path,
      domainId: isEddsa ? 1 : 0,
      keyVersion,
      mpcSignature
    };
  }

