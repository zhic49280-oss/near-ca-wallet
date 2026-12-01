  // ==================== near.com Confidential Intents (1CS) Client ====================
  // 薄 delegate（行数只减不增）：
  // - 金额/费用/前置校验/状态机/请求体 → src/domain/swap/confidential.mjs；
  // - 链名与机密资产归一、NEP-413 意图校验与签名 → src/chains/near/confidential.mjs。
  // 本片只保留 HTTP 传输（Capacitor / dev 代理）、会话缓存、i18n 文案与调用编排。

  const NEARCOM_ORIGIN = 'https://near.com';
  const NEARCOM_CLI_VERSION = '0.4.0';
  const CONFIDENTIAL_VERIFYING_CONTRACT = 'intents.far';

  let _nearcomConfidentialDomain;
  let _nearcomConfidentialChains;
  const _nearcomConfidentialWarned = {};

  function getNearcomConfidentialDomain() {
    if (_nearcomConfidentialDomain !== undefined) return _nearcomConfidentialDomain;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.buildConfidentialSwapQuoteBody === 'function') return (_nearcomConfidentialDomain = fw);
    const mod = safeRequire('./domain/swap/confidential.mjs');
    return (_nearcomConfidentialDomain = mod && typeof mod.buildConfidentialSwapQuoteBody === 'function' ? mod : null);
  }

  function getNearcomConfidentialChains() {
    if (_nearcomConfidentialChains !== undefined) return _nearcomConfidentialChains;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearConfidential) || null;
    const mod = bridge || safeRequire('./chains/near/confidential.mjs');
    return (_nearcomConfidentialChains = mod && typeof mod.signConfidentialNep413Intent === 'function' ? mod : null);
  }

  function warnNearcomConfidentialFallback(feature) {
    if (_nearcomConfidentialWarned[feature]) return;
    _nearcomConfidentialWarned[feature] = true;
    console.warn(`[confidential] Domain/Chains ${feature} unavailable; confidential route fails explicitly`);
  }

  function requireNearcomConfidentialDomain(feature) {
    const mod = getNearcomConfidentialDomain();
    if (mod) return mod;
    warnNearcomConfidentialFallback(feature);
    throw new Error(t('机密路由模块不可用', 'Confidential route module unavailable'));
  }

  function requireNearcomConfidentialChains(feature) {
    const mod = getNearcomConfidentialChains();
    if (mod) return mod;
    warnNearcomConfidentialFallback(feature);
    throw new Error(t('机密意图签名模块不可用', 'Confidential intent module unavailable'));
  }

  function toNearcomChainName(blockchain) {
    return requireNearcomConfidentialChains('mapNearcomChainName').mapNearcomChainName(blockchain);
  }

  function toNearcomConfidentialAssetId(tokenOrAssetId, blockchainHint = '') {
    return requireNearcomConfidentialChains('toConfidentialAssetId')
      .toConfidentialAssetId(tokenOrAssetId, blockchainHint, resolveOneClickAssetId);
  }

  function toNearcomDepositRoutingAsset(confAssetId, chainName) {
    return requireNearcomConfidentialChains('toConfidentialRoutingAsset').toConfidentialRoutingAsset(confAssetId, chainName);
  }

  function generateNearcomUuidV4() {
    return requireNearcomConfidentialChains('generateConfidentialUuidV4').generateConfidentialUuidV4();
  }

  function nearcomQuoteSelectionError(code) {
    if (code === 'invalid-amount') return t('兑换数量无效', 'Invalid swap amount');
    if (code === 'unsupported-token') return t('机密路由不支持该代币', 'Token not supported on confidential route');
    if (code === 'same-asset') return 'same-asset';
    return t('机密路由询价失败', 'Confidential quote failed');
  }

  // 响应读取与超时预算的唯一实现都在 src/domain/swap/confidential.mjs。
  function readNearcomPayload(res) {
    return requireNearcomConfidentialDomain('readConfidentialPayload').readConfidentialPayload(res);
  }

  function nearcomTimeout(kind) {
    return requireNearcomConfidentialDomain('resolveNearcomRequestTimeout').resolveNearcomRequestTimeout(kind);
  }

  async function nearcomApiRequest(apiPath, { method = 'POST', body = undefined, accessToken = '', signal = null, timeoutMs = 0 } = {}) {
    const budget = timeoutMs > 0 ? timeoutMs : nearcomTimeout('default');
    const isGet = String(method || 'GET').toUpperCase() === 'GET';
    const headers = {
      'Accept': 'application/json',
      'x-nearcom-cli-version': NEARCOM_CLI_VERSION
    };
    if (accessToken) {
      headers['Authorization'] = `Bearer ${accessToken}`;
    }
    if (!isGet && body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const isNativeCap = Boolean(
      typeof window !== 'undefined' &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.CapacitorHttp &&
      typeof window.Capacitor.Plugins.CapacitorHttp.request === 'function'
    );
    const directUrl = `${NEARCOM_ORIGIN}${apiPath}`;
    if (isNativeCap) {
      const capRes = await window.Capacitor.Plugins.CapacitorHttp.request({
        url: directUrl,
        method: isGet ? 'GET' : 'POST',
        headers,
        data: !isGet && body !== undefined ? body : undefined,
        connectTimeout: budget,
        readTimeout: budget
      });
      const parsed = typeof capRes.data === 'string' ? (() => { try { return JSON.parse(capRes.data); } catch (_) { return null; } })() : capRes.data;
      return {
        ok: capRes.status >= 200 && capRes.status < 300,
        status: capRes.status || 0,
        data: parsed
      };
    }

    const isDevServer = Boolean(
      typeof window !== 'undefined' &&
      window.location &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
      window.location.port
    );
    const url = isDevServer ? `/nearcom-proxy?path=${encodeURIComponent(apiPath)}` : directUrl;
    const reqOpts = {
      method: isGet ? 'GET' : 'POST',
      headers,
      signal
    };
    if (!isGet && body !== undefined) {
      reqOpts.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    return fetchJsonWithTimeout(url, reqOpts, budget);
  }

  function resolveNearcomSignerCredentials(walletOrParams = {}) {
    const domain = getNearcomConfidentialDomain();
    if (domain && typeof domain.resolveNearcomSignerIdentity === 'function') return domain.resolveNearcomSignerIdentity(walletOrParams);
    const p = walletOrParams || {};
    const signerId = String(p.signerId || p.nearImplicitAddress || p.nearAddress || p.nearAccountId || p.nearNamedAccount || '').trim().toLowerCase();
    return { signerId, nearPrivateSeedHex: String(p.nearPrivateSeedHex || '').trim(), nearPublicKey: String(p.nearPublicKey || '').trim() };
  }

  let _nearcomSessionManager = null;
  function getNearcomSessionManager() {
    if (_nearcomSessionManager) return _nearcomSessionManager;
    const domain = requireNearcomConfidentialDomain('createNearcomSessionManager');
    _nearcomSessionManager = domain.createNearcomSessionManager({
      defaultRecipient: INTENTS_CONTRACT_ID,
      translate: t,
      request: (apiPath, opts) => nearcomApiRequest(apiPath, opts),
      signChallenge: ({ message, recipient, nonce, nearPrivateSeedHex, nearPublicKey }) => {
        const cryptoEngine = getCryptoEngine();
        if (!cryptoEngine || typeof cryptoEngine.signNep413IntentMessageAsync !== 'function') {
          throw new Error(t('NEP-413 签名引擎不可用', 'NEP-413 signer unavailable'));
        }
        return cryptoEngine.signNep413IntentMessageAsync({
          message,
          recipient,
          nonceBytes: Uint8Array.from(nonce),
          nearPrivateSeedHex,
          nearPublicKey
        });
      }
    });
    return _nearcomSessionManager;
  }

  function authenticateNearcomConfidentialSession(walletOrParams = {}, { forceRefresh = false, signal = null } = {}) {
    const { signerId, nearPrivateSeedHex, nearPublicKey } = resolveNearcomSignerCredentials(walletOrParams);
    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    return getNearcomSessionManager().authenticate(
      { signerId, nearPrivateSeedHex, nearPublicKey, fetchRef: curFetch },
      { forceRefresh, signal }
    );
  }

  async function nearcomAuthedRequest(walletOrParams, apiPath, { method = 'POST', body = undefined, signal = null, timeoutMs = 0 } = {}) {
    const domain = requireNearcomConfidentialDomain('planNearcomAuthRetry');
    const budget = timeoutMs > 0 ? timeoutMs : nearcomTimeout('default');
    let sess = await authenticateNearcomConfidentialSession(walletOrParams, { signal });
    let res = await nearcomApiRequest(apiPath, { method, body, accessToken: sess.accessToken, signal, timeoutMs: budget });
    // 401 才作废会话（Domain 判定），随后强制刷新并原样重试一次。
    if (domain.planNearcomAuthRetry(res).retry) {
      getNearcomSessionManager().invalidate(sess.signerId);
      sess = await authenticateNearcomConfidentialSession(walletOrParams, { forceRefresh: true, signal });
      res = await nearcomApiRequest(apiPath, { method, body, accessToken: sess.accessToken, signal, timeoutMs: budget });
    }
    return { res, session: sess };
  }

  async function fetchNearcomConfidentialBalances(wallet) {
    const domain = getNearcomConfidentialDomain();
    const { res } = await nearcomAuthedRequest(wallet, '/api/account/balances', { method: 'GET', timeoutMs: nearcomTimeout('balances') });
    if (!domain) {
      warnNearcomConfidentialFallback('parseConfidentialBalancesResponse');
      return { ok: false, balances: [], error: 'Failed to fetch confidential balances' };
    }
    const parsed = domain.parseConfidentialBalancesResponse(res);
    if (parsed.ok) return parsed;
    return { ok: false, balances: [], error: parsed.error || 'Failed to fetch confidential balances' };
  }

  async function quoteNearcomConfidentialSwap({
    fromToken,
    toToken,
    amountRaw,
    slippageBps = 100,
    nearPrivateSeedHex = '',
    nearPublicKey = '',
    nearImplicitAddress = '',
    nearAddress = '',
    nearAccountId = '',
    wallet = null,
    appFeeBps = 25,
    dry = true,
    signal = null
  } = {}) {
    try {
      const domain = requireNearcomConfidentialDomain('quoteNearcomConfidentialSwap');
      const creds = resolveNearcomSignerCredentials(wallet || {
        nearPrivateSeedHex,
        nearPublicKey,
        nearImplicitAddress: nearImplicitAddress || nearAddress,
        nearAccountId
      });
      if (!creds.signerId || !creds.nearPrivateSeedHex || !creds.nearPublicKey) {
        return { ok: false, error: t('缺少 NEAR 签名凭据', 'Missing NEAR signing credentials') };
      }
      const fromBc = String(fromToken && fromToken.blockchain || '').toLowerCase();
      const toBc = String(toToken && toToken.blockchain || '').toLowerCase();
      const confOriginAsset = toNearcomConfidentialAssetId(fromToken, fromBc);
      const confDestAsset = toNearcomConfidentialAssetId(toToken, toBc);
      const selection = domain.validateConfidentialQuoteSelection({
        amountRaw,
        originAsset: confOriginAsset,
        destinationAsset: confDestAsset,
        fromBlockchain: fromBc,
        toBlockchain: toBc
      });
      if (!selection.ok) return { ok: false, error: nearcomQuoteSelectionError(selection.error) };

      const feeBps = domain.normalizeConfidentialFeeBps(appFeeBps);
      const body = domain.buildConfidentialSwapQuoteBody({
        dry,
        originAsset: confOriginAsset,
        destinationAsset: confDestAsset,
        amountRaw: selection.amountRaw,
        slippageBps,
        userAddress: creds.signerId,
        idempotencyKey: dry ? '' : generateNearcomUuidV4()
      });

      const { res } = await nearcomAuthedRequest(creds, '/api/swap/quote', {
        method: 'POST',
        body,
        signal,
        timeoutMs: nearcomTimeout(dry ? 'quoteDry' : 'quoteLive')
      });
      const parsed = domain.parseConfidentialQuoteResponse(res);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error || `Confidential quote HTTP ${res ? res.status : 'ERR'}` };
      }
      const destDecimals = typeof toToken.decimals === 'number' ? toToken.decimals : resolveTokenDecimals(confDestAsset, toBc);
      // 净额/手续费/文案拼装唯一实现：Domain buildConfidentialQuoteResult（格式化注入 fromBaseUnits）。
      const result = domain.buildConfidentialQuoteResult({
        raw: parsed.raw,
        feeBps,
        destDecimals,
        formatAmount: fromBaseUnits,
        originAsset: confOriginAsset,
        destinationAsset: confDestAsset,
        originChain: toNearcomChainName(fromBc),
        destinationChain: toNearcomChainName(toBc),
        feeRecipient: DEFAULT_REFERRAL_ACCOUNT
      });
      if (result.ok) return result;
      return { ok: false, error: t('机密路由暂无有效报价', 'No valid confidential quote') };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : t('机密路由询价失败', 'Confidential quote failed') };
    }
  }

  async function requestNearcomConfidentialDeposit({ wallet, fromToken, originAsset = '', originChain = '', amountRaw } = {}) {
    const domain = requireNearcomConfidentialDomain('requestNearcomConfidentialDeposit');
    const creds = resolveNearcomSignerCredentials(wallet);
    const bc = originChain || toNearcomChainName(fromToken && fromToken.blockchain);
    const confAsset = originAsset || toNearcomConfidentialAssetId(fromToken, fromToken && fromToken.blockchain);
    const routingAsset = toNearcomDepositRoutingAsset(confAsset, bc);

    const { res } = await nearcomAuthedRequest(creds, '/api/deposit/quote', {
      method: 'POST',
      body: domain.buildConfidentialDepositQuoteBody({
        routingAsset,
        originChain: bc,
        accountId: creds.signerId,
        amountRaw
      }),
      timeoutMs: nearcomTimeout('depositQuote')
    });
    const parsed = domain.parseConfidentialDepositQuoteResponse(res);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error || t('获取 near.com 机密入金地址失败', 'Failed to obtain confidential deposit address') };
    }
    return {
      ok: true,
      depositAddress: parsed.depositAddress,
      memo: parsed.memo,
      amountOut: parsed.amountOut || String(amountRaw),
      proof: parsed.proof
    };
  }

  async function fetchNearcomConfidentialDepositStatus({ wallet, proof } = {}) {
    if (!proof) return { ok: false, status: null, error: 'Missing deposit proof' };
    const domain = requireNearcomConfidentialDomain('fetchNearcomConfidentialDepositStatus');
    const { res } = await nearcomAuthedRequest(wallet, '/api/deposit/status', {
      method: 'POST',
      body: { proof },
      timeoutMs: nearcomTimeout('depositStatus')
    });
    const parsed = domain.parseConfidentialDepositStatusResponse(res);
    if (!parsed.ok) return { ok: false, status: null, error: parsed.error || 'Deposit status check failed' };
    return { ok: true, status: parsed.status };
  }

  // intent → NEP-413 签名 → submit 是重复三次的网络编排，抽成一个编排函数（判定/超时预算仍在 Domain）。
  async function nearcomSignAndSubmitIntent({
    wallet,
    creds,
    intentPath,
    submitPath,
    depositAddress,
    quote = null,
    includeDepositInSubmit = false,
    intentKind = 'intent',
    submitKind = 'submit',
    intentZh,
    intentEn,
    submitZh,
    submitEn
  }) {
    const domain = requireNearcomConfidentialDomain('nearcomSignAndSubmitIntent');
    const { res: intentRes } = await nearcomAuthedRequest(creds, intentPath, {
      method: 'POST',
      body: domain.buildConfidentialIntentBody({ depositAddress, signerId: creds.signerId, quote }),
      timeoutMs: nearcomTimeout(intentKind)
    });
    const intentRead = readNearcomPayload(intentRes);
    if (!intentRead.ok || !intentRead.ok.intent) {
      throw new Error(intentRead.error || t(intentZh, intentEn));
    }
    const signedIntent = await signConfidentialNep413Intent({
      wallet,
      generatedIntent: intentRead.ok.intent,
      expectedRecipient: depositAddress
    });
    const { res: submitRes } = await nearcomAuthedRequest(creds, submitPath, {
      method: 'POST',
      body: includeDepositInSubmit ? { depositAddress, signedIntent } : { signedIntent },
      timeoutMs: nearcomTimeout(submitKind)
    });
    const submitRead = readNearcomPayload(submitRes);
    if (!submitRead.ok || !submitRead.ok.intentHash) {
      throw new Error(submitRead.error || t(submitZh, submitEn));
    }
    return submitRead.ok.intentHash;
  }

  async function signConfidentialNep413Intent({ wallet, generatedIntent, expectedRecipient = '', expectedContract = CONFIDENTIAL_VERIFYING_CONTRACT } = {}) {
    const chains = requireNearcomConfidentialChains('signConfidentialNep413Intent');
    const creds = resolveNearcomSignerCredentials(wallet);
    const cryptoEngine = getCryptoEngine();
    const signNep413 = cryptoEngine && typeof cryptoEngine.signNep413IntentMessageAsync === 'function'
      ? (opts) => cryptoEngine.signNep413IntentMessageAsync(opts)
      : null;
    return chains.signConfidentialNep413Intent({
      generatedIntent,
      expectedRecipient,
      expectedContract: expectedContract || chains.CONFIDENTIAL_VERIFYING_CONTRACT,
      nearPrivateSeedHex: creds.nearPrivateSeedHex,
      nearPublicKey: creds.nearPublicKey,
      signNep413,
      translate: t
    });
  }

  async function executeNearcomConfidentialSwapAndWithdraw({
    wallet,
    originAsset,
    destinationAsset,
    destinationChain,
    amountInRaw,
    slippageBps = 100,
    recipient,
    feeBps = 25,
    feeRecipient = DEFAULT_REFERRAL_ACCOUNT,
    swapDepositAddress: existingSwapDepositAddress = '',
    swapIntentHash: existingSwapIntentHash = '',
    settledOutRaw: existingSettledOutRaw = '',
    onStepASettled = null
  } = {}) {
    const domain = requireNearcomConfidentialDomain('executeNearcomConfidentialSwapAndWithdraw');
    const creds = resolveNearcomSignerCredentials(wallet);
    if (!creds.signerId || !creds.nearPrivateSeedHex || !creds.nearPublicKey) {
      throw new Error(t('缺少 NEAR 签名凭据', 'Missing NEAR signing credentials'));
    }

    let swapQuoteOk = null;
    const progress = domain.restoreConfidentialSwapProgress({
      swapDepositAddress: existingSwapDepositAddress,
      swapIntentHash: existingSwapIntentHash,
      settledOutRaw: existingSettledOutRaw
    });
    let swapDepositAddr = progress.depositAddress;
    let swapIntentHash = progress.intentHash;
    let settledOutStr = progress.settledOut;
    let swapSettled = progress.settled;

    if (!swapSettled) {
      if (!swapDepositAddr) {
        // Step A: 机密兑换（余额前置校验 → quote → intent → NEP-413 → submit）
        const balRes = await fetchNearcomConfidentialBalances(wallet).catch(() => null);
        const input = domain.resolveConfidentialSwapInputAmount({
          amountRaw: amountInRaw,
          balances: balRes && balRes.ok ? balRes.balances : null,
          originAsset
        });
        if (!input.ok) {
          throw new Error(input.error === 'invalid-amount'
            ? t('兑换数量无效', 'Invalid swap amount')
            : t('机密账户余额不足以发起兑换', 'Insufficient confidential balance for swap'));
        }

        const { res: swapQRes } = await nearcomAuthedRequest(creds, '/api/swap/quote', {
          method: 'POST',
          body: domain.buildConfidentialSwapQuoteBody({
            dry: false,
            originAsset,
            destinationAsset,
            amountRaw: input.amountRaw.toString(),
            slippageBps,
            userAddress: creds.signerId,
            idempotencyKey: generateNearcomUuidV4()
          }),
          timeoutMs: nearcomTimeout('quoteLive')
        });
        const parsedQ = domain.parseConfidentialQuoteResponse(swapQRes);
        if (!parsedQ.ok) {
          throw new Error(parsedQ.error || t('创建机密兑换订单失败', 'Failed to create confidential swap quote'));
        }
        swapQuoteOk = parsedQ.raw;
        swapDepositAddr = swapQuoteOk.quote.depositAddress;

        swapIntentHash = await nearcomSignAndSubmitIntent({
          wallet,
          creds,
          intentPath: '/api/swap/intent',
          submitPath: '/api/swap/submit',
          depositAddress: swapDepositAddr,
          quote: swapQuoteOk,
          includeDepositInSubmit: true,
          intentZh: '生成机密兑换签名失败',
          intentEn: 'Failed to generate confidential swap intent',
          submitZh: '提交机密兑换签名失败',
          submitEn: 'Failed to submit confidential swap'
        });
        settledOutStr = String(swapQuoteOk.quote.amountOut || '0');
      }

      // 轮询 /api/swap/status 直到终态（截止 45s / 间隔 1.5s / 终态判定全部在 Domain）
      const pollDeadline = Date.now() + domain.CONFIDENTIAL_SWAP_POLL_DEADLINE_MS;
      while (true) {
        const step = domain.planConfidentialSwapPollStep({ now: Date.now(), deadline: pollDeadline });
        if (step.action === 'timeout') break;
        const { res: stRes } = await nearcomAuthedRequest(creds, '/api/swap/status', {
          method: 'POST',
          body: { depositAddress: swapDepositAddr },
          timeoutMs: nearcomTimeout('swapStatus')
        }).catch(() => ({ res: null }));
        const stOk = readNearcomPayload(stRes).ok;
        if (stOk) {
          const decision = domain.decideConfidentialSwapPoll({ status: stOk.status });
          if (decision.action === 'settled') {
            if (domain.isValidConfidentialRawAmount(stOk.amountOut)) {
              settledOutStr = String(stOk.amountOut);
            }
            swapSettled = true;
            break;
          }
          if (decision.action === 'failed') {
            throw new Error(t(`机密兑换未成交 (${decision.kind})`, `Confidential swap ${decision.kind}`));
          }
        }
        await new Promise((r) => setTimeout(r, step.delayMs));
      }

      if (!swapSettled) {
        const pendingErr = new Error(
          t('机密兑换仍在处理中，请稍后刷新查看状态', 'Confidential swap is still processing. Please refresh status shortly.')
        );
        pendingErr.code = domain.CONFIDENTIAL_SWAP_PENDING;
        pendingErr.swapIntentHash = swapIntentHash;
        pendingErr.swapDepositAddress = swapDepositAddr;
        throw pendingErr;
      }

      if (typeof onStepASettled === 'function') {
        try {
          onStepASettled({
            swapDepositAddress: swapDepositAddr,
            swapIntentHash,
            settledOutRaw: settledOutStr
          });
        } catch (_) {}
      }
    }

    const settledCheck = domain.computeConfidentialWithdrawAmount({ settledOutRaw: settledOutStr, feeSentRaw: '0' });
    if (!settledCheck.ok) {
      throw new Error(t('机密兑换输出金额无效', 'Invalid confidential swap settled output'));
    }

    // Step B: 平台手续费（机密内部转账，尽力而为；低于最小 USD 阈值跳过）
    let actualFeeSentBig = 0n;
    const feePlan = domain.decideConfidentialFeeCollection({
      settledOutRaw: settledOutStr,
      feeBps,
      quoteOutUsd: swapQuoteOk && swapQuoteOk.quote ? swapQuoteOk.quote.amountOutUsd : null,
      minFeeUsd: (typeof APP_FEE_CONFIG !== 'undefined' && APP_FEE_CONFIG.CONFIDENTIAL_MIN_FEE_USD) || domain.CONFIDENTIAL_MIN_FEE_USD,
      feeRecipient,
      signerId: creds.signerId
    });
    if (feePlan.shouldCollect) {
      try {
        const { res: feeQRes } = await nearcomAuthedRequest(creds, '/api/withdraw/quote', {
          method: 'POST',
          body: domain.buildConfidentialFeeWithdrawQuoteBody({
            assetId: destinationAsset,
            amountRaw: feePlan.targetFeeRaw.toString(),
            userAddress: creds.signerId,
            feeRecipient
          }),
          timeoutMs: nearcomTimeout('feeQuote')
        });
        const feeQuoteOk = readNearcomPayload(feeQRes).ok;
        if (feeQuoteOk && feeQuoteOk.quote && feeQuoteOk.quote.depositAddress) {
          await nearcomSignAndSubmitIntent({
            wallet,
            creds,
            intentPath: '/api/withdraw/intent',
            submitPath: '/api/withdraw/submit',
            depositAddress: feeQuoteOk.quote.depositAddress,
            intentKind: 'feeIntent',
            submitKind: 'feeSubmit',
            intentZh: '生成机密手续费签名失败',
            intentEn: 'Failed to generate confidential fee intent',
            submitZh: '提交机密手续费失败',
            submitEn: 'Failed to submit confidential fee'
          });
          actualFeeSentBig = feePlan.targetFeeRaw;
        }
      } catch (_) {}
    }

    // Step C: 机密提现到目标链
    const withdrawPlan = domain.computeConfidentialWithdrawAmount({
      settledOutRaw: settledOutStr,
      feeSentRaw: actualFeeSentBig.toString()
    });
    if (!withdrawPlan.ok) {
      throw new Error(t('机密兑换输出金额无效', 'Invalid confidential swap settled output'));
    }
    const withdrawDestAsset = toNearcomDepositRoutingAsset(destinationAsset, destinationChain);
    const { res: wdQRes } = await nearcomAuthedRequest(creds, '/api/withdraw/quote', {
      method: 'POST',
      body: domain.buildConfidentialWithdrawQuoteBody({
        originAsset: destinationAsset,
        destinationAsset: withdrawDestAsset,
        amountRaw: withdrawPlan.amountRaw.toString(),
        slippageBps,
        userAddress: creds.signerId,
        recipient,
        destinationChainName: destinationChain
      }),
      timeoutMs: nearcomTimeout('withdrawQuote')
    });
    const wdQuoteOk = readNearcomPayload(wdQRes).ok;
    if (!wdQuoteOk || !wdQuoteOk.quote || !wdQuoteOk.quote.depositAddress) {
      throw new Error(readNearcomPayload(wdQRes).error || t('创建机密提现订单失败', 'Failed to create confidential withdrawal quote'));
    }
    const wdDepositAddr = wdQuoteOk.quote.depositAddress;

    const withdrawIntentHash = await nearcomSignAndSubmitIntent({
      wallet,
      creds,
      intentPath: '/api/withdraw/intent',
      submitPath: '/api/withdraw/submit',
      depositAddress: wdDepositAddr,
      intentZh: '生成机密提现签名失败',
      intentEn: 'Failed to generate confidential withdrawal intent',
      submitZh: '提交机密提现失败',
      submitEn: 'Failed to submit confidential withdrawal'
    });

    return {
      ok: true,
      swapIntentHash,
      withdrawIntentHash,
      withdrawDepositAddress: wdDepositAddr,
      amountOut: wdQuoteOk.quote.amountOut,
      feeAmountRaw: actualFeeSentBig.toString()
    };
  }
