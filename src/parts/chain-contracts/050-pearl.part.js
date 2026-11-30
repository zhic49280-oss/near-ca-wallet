  // ==================== Pearl Network (Taproot UTXO) Execution ====================
  // C2-BTC-PRL-01：交易构建/签名/广播/核验已迁移到 Chains + Domain；
  // 本分片只保留节点请求（Capacitor/代理差异）、余额查询、钱包校验与 i18n 错误映射。

  async function pearlBlockbookRequest(apiPath, options = {}) {
    const isNativeCap = Boolean(
      typeof window !== 'undefined' &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()
    );
    const directUrl = `https://blockbook.pearlresearch.ai${apiPath}`;
    if (isNativeCap && window.Capacitor?.Plugins?.CapacitorHttp?.request) {
      const res = await window.Capacitor.Plugins.CapacitorHttp.request({
        url: directUrl,
        method: options.method || 'GET',
        headers: options.headers || {},
        data: options.body || undefined,
        connectTimeout: 10000,
        readTimeout: 10000
      });
      if (res && res.status >= 200 && res.status < 300) {
        return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      }
      const err = new Error((res && res.data && res.data.error) || t('Pearl 节点请求失败，请稍后重试', 'Pearl node request failed'));
      if (res && res.status) err.status = res.status;
      throw err;
    }
    const isDevServer =
      !isNativeCap &&
      typeof window !== 'undefined' &&
      window.location &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
      Boolean(window.location.port);
    const url = isDevServer ? `/pearl-proxy?path=${encodeURIComponent(apiPath)}` : directUrl;
    try {
      return await fetchJsonWithTimeout(url, options, 10000);
    } catch (err) {
      const msg = String((err && err.message) || '');
      if (!isNativeCap && !isDevServer && ((err && err.name === 'TypeError') || /failed to fetch|networkerror|cors/i.test(msg))) {
        throw new Error(t('当前网页环境无法直连节点，请使用原生 App 或本地服务', 'Direct node access is restricted in this browser; please use the native App or local server'));
      }
      throw err;
    }
  }

  function getUtxoChainsBridge() {
    const framework = typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null;
    return framework && typeof framework === 'object' ? framework : null;
  }

  function mapPearlChainsError(err) {
    const code = err && err.code;
    const rawMsg = err && err.message ? String(err.message) : '';
    switch (code) {
      case 'PEARL_SIGNER_UNAVAILABLE':
        return new Error(t('缺少 Pearl 签名私钥', 'Pearl signing key unavailable'));
      case 'PEARL_CRYPTO_REQUIRED':
        return new Error(t('签名引擎不可用', 'Transaction signer unavailable'));
      case 'PEARL_AMOUNT_INVALID':
        return new Error(t('转账金额必须大于 0', 'Transfer amount must be positive'));
      case 'PEARL_AMOUNT_TOO_SMALL':
        return new Error(t('Pearl 转账金额过小，请调高转账数量', 'Pearl transfer amount is below minimum threshold'));
      case 'PEARL_FEE_INVALID':
        return new Error(t('Pearl 矿工费必须大于 0', 'Pearl miner fee must be positive'));
      case 'PEARL_ADDRESS_INVALID':
        return new Error(t('Pearl 地址无效', 'Invalid Pearl address'));
      case 'PEARL_NO_UTXOS':
        return new Error(t('Pearl 钱包暂无可用余额记录', 'No spendable PRL balance outputs found'));
      case 'PEARL_UTXOS_IMMATURE':
        return new Error(t('Pearl 钱包可用余额仍在成熟确认中，请稍后重试', 'Spendable PRL balance is still maturing; please retry shortly'));
      case 'PEARL_AMOUNT_BELOW_FEE':
        return new Error(t('转账金额不足以支付矿工费', 'Amount too small to cover miner fee'));
      case 'PEARL_INSUFFICIENT_UTXO': {
        const avail = Number(fromBaseUnits(err.availableRaw, 8));
        const need = Number(fromBaseUnits(err.requiredRaw, 8));
        return new Error(`${t('PRL UTXO 可用余额不足', 'Insufficient PRL UTXO balance')} (${avail.toFixed(6)} < ${need.toFixed(6)} PRL)`);
      }
      case 'PEARL_BROADCAST_FAILED':
        return new Error((err && err.serverError) || t('Pearl 交易广播失败', 'Pearl transaction broadcast failed'));
      case 'PEARL_TX_VERIFY_TIMEOUT':
        return new Error(t('Pearl 交易暂未在节点确认，请在区块浏览器查看', 'Pearl transaction not yet visible on node; please check the explorer'));
      default:
        return new Error(rawMsg || t('Pearl 交易失败', 'Pearl transaction failed'));
    }
  }

  function pearlOutputScriptPubKey(cryptoEngine, prlAddress) {
    const bridge = getUtxoChainsBridge();
    if (!bridge || typeof bridge.pearlScriptPubKey !== 'function') {
      throw new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
    }
    try {
      return bridge.pearlScriptPubKey({ crypto: cryptoEngine, address: prlAddress });
    } catch (err) {
      throw mapPearlChainsError(err);
    }
  }

  function buildSignedPearlTaprootTx(args = {}) {
    const bridge = getUtxoChainsBridge();
    if (!bridge || typeof bridge.buildPearlTaprootTx !== 'function') {
      throw new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
    }
    try {
      return bridge.buildPearlTaprootTx({ ...args, crypto: getCryptoEngine() });
    } catch (err) {
      throw mapPearlChainsError(err);
    }
  }

  async function executePearlTransfer({ wallet, toAddress, amountPrl, feeDeductMode = 'extra', feePerKbPrl = null, gasBuffer = null, tokenBalance = null } = {}) {
    if (!wallet || !wallet.address) {
      throw new Error(t('Pearl 地址不可用', 'Pearl address unavailable'));
    }
    const destAddr = String(toAddress || '').trim();
    const cryptoEngine = getCryptoEngine();
    if (cryptoEngine) {
      pearlOutputScriptPubKey(cryptoEngine, destAddr);
    }

    const reqAmt = Number(amountPrl);
    if (!Number.isFinite(reqAmt) || reqAmt <= 0) {
      throw new Error(t('请输入有效 PRL 数量', 'Enter a valid PRL amount'));
    }

    let resolvedPrl =
      tokenBalance !== null && tokenBalance !== undefined && Number.isFinite(Number(tokenBalance))
        ? Number(tokenBalance)
        : (wallet.nativeBalances && typeof wallet.nativeBalances.prl === 'number'
            ? wallet.nativeBalances.prl
            : (typeof wallet.balance === 'number' ? wallet.balance : null));
    if (resolvedPrl === null) {
      const livePrl = await fetchPearlNativeBalance(wallet.address);
      if (!livePrl || typeof livePrl.formatted !== 'number' || !Number.isFinite(livePrl.formatted)) {
        throw new Error(t('暂时无法确认 PRL 可用余额，请刷新后重试', 'Unable to verify PRL balance; please refresh and retry'));
      }
      resolvedPrl = livePrl.formatted;
      if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
      wallet.nativeBalances.prl = resolvedPrl;
    }
    validateSufficientChainBalance({
      wallet,
      chain: 'prl',
      tokenSymbol: 'PRL',
      amount: reqAmt,
      isNative: feeDeductMode !== 'internal',
      tokenBalance: resolvedPrl,
      gasBuffer
    });

    await ensureWalletSigningKeysAsync(wallet);
    if (!wallet.tweakedPrivateKeyHex) {
      throw new Error(t('缺少 Pearl 签名私钥', 'Pearl signing key unavailable'));
    }

    const bridge = getUtxoChainsBridge();
    if (!bridge || typeof bridge.executePearlTransferOnChain !== 'function') {
      throw new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
    }

    let res;
    try {
      res = await bridge.executePearlTransferOnChain({
        fromAddress: wallet.address,
        toAddress: destAddr,
        amountPrl,
        feeDeductMode,
        feePerKbPrl,
        crypto: cryptoEngine,
        request: pearlBlockbookRequest,
        tweakedPrivateKeyHex: wallet.tweakedPrivateKeyHex
      });
    } catch (err) {
      throw mapPearlChainsError(err);
    }

    return {
      ok: true,
      txHash: res.txHash,
      amountPrl: res.amountPrl,
      feePrl: res.feePrl,
      changePrl: res.changePrl
    };
  }

  async function fetchPearlNativeBalance(prlAddress) {
    const addr = String(prlAddress || '').trim();
    if (!addr) return null;
    try {
      const data = await pearlBlockbookRequest(`/api/v2/address/${encodeURIComponent(addr)}`);
      if (!data || (data.balance === undefined && data.unconfirmedBalance === undefined)) return null;
      const confBig = BigInt(String(data.balance || '0'));
      const unconfBig = BigInt(String(data.unconfirmedBalance || '0'));
      const totalBig = confBig + unconfBig > 0n ? confBig + unconfBig : 0n;
      const absUnconf = unconfBig < 0n ? -unconfBig : unconfBig;
      return {
        raw: totalBig.toString(),
        formatted: Number(fromBaseUnits(totalBig.toString(), 8)),
        confirmedRaw: confBig.toString(),
        confirmedFormatted: Number(fromBaseUnits(confBig.toString(), 8)),
        unconfirmedRaw: unconfBig.toString(),
        unconfirmedFormatted: Number(fromBaseUnits(absUnconf.toString(), 8)) * (unconfBig < 0n ? -1 : 1)
      };
    } catch (_) {
      return null;
    }
  }
