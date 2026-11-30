  // ==================== Bitcoin Mainnet BIP-86 Self-Custody (bc1p) ====================
  // C2-BTC-PRL-01：交易构建/签名/本地验签/广播已迁移到 Chains + Domain；
  // 本分片只保留双节点请求（mempool/blockstream 主备 + 冷却）、余额查询、钱包校验与 i18n 错误映射。

  const BTC_API_BASES = [
    'https://mempool.space/api',
    'https://blockstream.info/api'
  ];
  const _btcApiCooldownUntil = {};

  // 公共 BTC 费率查询：60s TTL 缓存 + in-flight 去重 + 主备降级（mempool -> blockstream）
  const BTC_FEE_RATE_TTL_MS = 60_000;
  let _btcFeeRateCache = { ts: 0, satPerVbyte: 0 };
  let _btcFeeRateInFlight = null;
  async function fetchBtcFeeRateSatVb(timeoutMs = 5000) {
    const now = Date.now();
    if (_btcFeeRateCache.satPerVbyte > 0 && now - _btcFeeRateCache.ts < BTC_FEE_RATE_TTL_MS) {
      return _btcFeeRateCache.satPerVbyte;
    }
    if (_btcFeeRateInFlight) return _btcFeeRateInFlight;
    _btcFeeRateInFlight = (async () => {
      let rate = 0;
      const mempoolFees = await fetchJsonWithTimeout('https://mempool.space/api/v1/fees/recommended', {}, timeoutMs)
        .then((r) => (r && r.data !== undefined ? r.data : r))
        .catch(() => null);
      if (mempoolFees && Number(mempoolFees.halfHourFee || mempoolFees.fastestFee) > 0) {
        rate = Math.ceil(Number(mempoolFees.halfHourFee || mempoolFees.fastestFee));
      } else {
        const bsFees = await fetchJsonWithTimeout('https://blockstream.info/api/fee-estimates', {}, timeoutMs)
          .then((r) => (r && r.data !== undefined ? r.data : r))
          .catch(() => null);
        if (bsFees && Number(bsFees['2'] || bsFees['3'] || bsFees['1']) > 0) {
          rate = Math.ceil(Number(bsFees['2'] || bsFees['3'] || bsFees['1']));
        }
      }
      if (rate > 0) _btcFeeRateCache = { ts: Date.now(), satPerVbyte: rate };
      return rate > 0 ? rate : (_btcFeeRateCache.satPerVbyte > 0 ? _btcFeeRateCache.satPerVbyte : 0);
    })().finally(() => {
      _btcFeeRateInFlight = null;
    });
    return _btcFeeRateInFlight;
  }

  function getBitcoinChainsBridge() {
    const framework = typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null;
    return framework && typeof framework === 'object' ? framework : null;
  }

  function mapBitcoinChainsError(err) {
    const code = err && err.code;
    const rawMsg = err && err.message ? String(err.message) : '';
    switch (code) {
      case 'BTC_SIGNER_UNAVAILABLE':
      case 'BTC_FROM_REQUIRED':
        return new Error(t('Bitcoin 账户密钥不可用', 'Bitcoin account key unavailable'));
      case 'BTC_CRYPTO_REQUIRED':
        return new Error(t('签名引擎不可用', 'Transaction signer unavailable'));
      case 'BTC_ADDRESS_REQUIRED':
        return new Error(t('Bitcoin 收款地址不能为空', 'Bitcoin recipient address required'));
      case 'BTC_ADDRESS_INVALID':
        return new Error(t('Bitcoin 收款地址无效', 'Invalid Bitcoin recipient address'));
      case 'BTC_AMOUNT_INVALID':
        return new Error(t('请输入有效 BTC 数量', 'Enter a valid BTC amount'));
      case 'BTC_AMOUNT_DUST':
        return new Error(t('BTC 转账金额不能低于粉尘阈值 (0.00000546 BTC)', 'BTC transfer amount must be at least 0.00000546 BTC (dust limit)'));
      case 'BTC_AMOUNT_BELOW_DUST':
        return new Error(t('转账金额扣除矿工费后低于最小转账限制 (0.00000546 BTC)', 'Amount after miner fee is below minimum 0.00000546 BTC limit'));
      case 'BTC_FEE_INVALID':
        return new Error(t('BTC 矿工费必须大于 0', 'BTC miner fee must be positive'));
      case 'BTC_NO_UTXOS':
        return new Error(t('Bitcoin 钱包暂无可用余额记录', 'No spendable BTC balance outputs found'));
      case 'BTC_INSUFFICIENT_UTXO': {
        const avail = Number(fromBaseUnits(err.availableRaw, 8));
        const need = Number(fromBaseUnits(err.requiredRaw, 8));
        return new Error(`${t('BTC 可用余额不足', 'Insufficient BTC balance')} (${avail.toFixed(8)} < ${need.toFixed(8)} BTC)`);
      }
      case 'BTC_FEE_RATE_UNAVAILABLE':
      case 'BTC_FEE_RATE_INVALID':
        return new Error(t('无法获取实时 Bitcoin 网络费率，请稍后重试', 'Failed to fetch live Bitcoin fee rate'));
      case 'BTC_SIGNATURE_INVALID':
      case 'BTC_SIGNATURE_VERIFY_FAILED':
        return new Error(t('Bitcoin 交易本地签名校验失败', 'Bitcoin transaction signature verification failed'));
      case 'BTC_BROADCAST_FAILED':
        return new Error(t('Bitcoin 交易广播失败', 'Bitcoin transaction broadcast failed'));
      case 'BTC_TX_VERIFY_TIMEOUT':
        return new Error(t('Bitcoin 交易暂未在节点确认，请在区块浏览器查看', 'Bitcoin transaction not yet visible on node; please check the explorer'));
      default:
        return new Error(rawMsg || t('Bitcoin 交易失败', 'Bitcoin transaction failed'));
    }
  }

  function bitcoinTaprootScriptPubKey(cryptoEngine, btcAddress) {
    const bridge = getBitcoinChainsBridge();
    if (!bridge || typeof bridge.bitcoinTaprootScriptPubKey !== 'function') {
      throw new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
    }
    try {
      return bridge.bitcoinTaprootScriptPubKey({ crypto: cryptoEngine, address: btcAddress });
    } catch (err) {
      throw mapBitcoinChainsError(err);
    }
  }

  function bitcoinOutputScriptPubKey(cryptoEngine, btcAddress) {
    const bridge = getBitcoinChainsBridge();
    if (!bridge || typeof bridge.bitcoinScriptPubKey !== 'function') {
      throw new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
    }
    try {
      return bridge.bitcoinScriptPubKey({ crypto: cryptoEngine, address: btcAddress });
    } catch (err) {
      throw mapBitcoinChainsError(err);
    }
  }

  function buildSignedBitcoinTaprootTx(args = {}) {
    const bridge = getBitcoinChainsBridge();
    if (!bridge || typeof bridge.buildBitcoinTaprootTx !== 'function') {
      throw new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
    }
    try {
      return bridge.buildBitcoinTaprootTx({ ...args, crypto: getCryptoEngine() });
    } catch (err) {
      throw mapBitcoinChainsError(err);
    }
  }

  async function btcApiRequestJson(apiPath, options = {}, timeoutMs = 8000) {
    const isNativeCap = Boolean(
      typeof window !== 'undefined' &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()
    );
    const now = Date.now();
    let candidates = BTC_API_BASES.filter((b) => !(_btcApiCooldownUntil[b] > now));
    if (candidates.length === 0) candidates = [...BTC_API_BASES];

    let lastErr = null;
    for (const base of candidates) {
      const fullUrl = `${base}${apiPath}`;
      try {
        if (isNativeCap && window.Capacitor?.Plugins?.CapacitorHttp?.request) {
          const res = await window.Capacitor.Plugins.CapacitorHttp.request({
            url: fullUrl,
            method: options.method || 'GET',
            headers: options.headers || {},
            data: options.body || undefined,
            connectTimeout: timeoutMs,
            readTimeout: timeoutMs
          });
          if (res && res.status >= 200 && res.status < 300) {
            return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          }
          if (res && (res.status === 429 || res.status >= 500)) {
            _btcApiCooldownUntil[base] = Date.now() + 60_000;
          }
          const err = new Error(t('Bitcoin 网络节点请求失败，请稍后重试', 'Bitcoin network request failed'));
          if (res && res.status) err.status = res.status;
          throw err;
        }
        return await fetchJsonWithTimeout(fullUrl, options, timeoutMs);
      } catch (err) {
        lastErr = err;
        if (shouldCooldownRpcError(err)) {
          _btcApiCooldownUntil[base] = Date.now() + 90_000;
        }
      }
    }
    throw lastErr || new Error(t('Bitcoin 节点请求失败', 'Bitcoin API request failed'));
  }

  async function btcBroadcastRawTx(rawHex, timeoutMs = 10000) {
    const isNativeCap = Boolean(
      typeof window !== 'undefined' &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()
    );
    const fetchFn = (typeof globalThis !== 'undefined' && globalThis.fetch) || (typeof fetch !== 'undefined' ? fetch : null);
    const now = Date.now();
    let bases = BTC_API_BASES.filter((b) => !(_btcApiCooldownUntil[b] > now));
    if (bases.length === 0) bases = [...BTC_API_BASES];
    let lastErr = null;
    for (const base of bases) {
      const fullUrl = `${base}/tx`;
      try {
        if (isNativeCap && window.Capacitor?.Plugins?.CapacitorHttp?.request) {
          const res = await window.Capacitor.Plugins.CapacitorHttp.request({
            url: fullUrl,
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            data: rawHex,
            connectTimeout: timeoutMs,
            readTimeout: timeoutMs
          });
          const bodyStr = typeof res?.data === 'string' ? res.data.trim() : String(res?.data || '');
          if (res && res.status >= 200 && res.status < 300 && /^[0-9a-fA-F]{64}$/.test(bodyStr)) {
            return bodyStr;
          }
          const err = new Error(bodyStr || `BTC broadcast HTTP ${res ? res.status : 'error'}`);
          err.status = res ? res.status : 0;
          if (err.status === 400) throw Object.assign(err, { isConsensusReject: true });
          throw err;
        }
        if (!fetchFn) throw new Error(t('网络连接不可用', 'Network connection unavailable'));
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
        try {
          const res = await fetchFn(fullUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: rawHex,
            signal: ctrl ? ctrl.signal : undefined
          });
          const text = typeof res.text === 'function' ? (await res.text()).trim() : '';
          if (res.ok && /^[0-9a-fA-F]{64}$/.test(text)) {
            return text;
          }
          const err = new Error(text || `BTC broadcast HTTP ${res.status}`);
          err.status = res.status;
          if (res.status === 400) err.isConsensusReject = true;
          throw err;
        } finally {
          if (timer) clearTimeout(timer);
        }
      } catch (err) {
        if (err && err.isConsensusReject) throw err;
        if (shouldCooldownRpcError(err)) _btcApiCooldownUntil[base] = Date.now() + 90_000;
        lastErr = err;
      }
    }
    throw lastErr || new Error(t('Bitcoin 交易广播失败', 'Bitcoin transaction broadcast failed'));
  }

  async function fetchBitcoinNativeBalance(btcAddress) {
    const addr = String(btcAddress || '').trim();
    if (!addr) return null;
    try {
      const data = await btcApiRequestJson(`/address/${encodeURIComponent(addr)}`, {}, 8000);
      const cs = data && data.chain_stats;
      const ms = data && data.mempool_stats;
      if (!cs) return null;
      const confSats = BigInt(String(cs.funded_txo_sum || 0)) - BigInt(String(cs.spent_txo_sum || 0));
      const mempoolDelta = ms
        ? (BigInt(String(ms.funded_txo_sum || 0)) - BigInt(String(ms.spent_txo_sum || 0)))
        : 0n;
      const totalSats = confSats + mempoolDelta > 0n ? confSats + mempoolDelta : 0n;
      return {
        raw: totalSats.toString(),
        formatted: Number(fromBaseUnits(totalSats.toString(), 8)),
        confirmedRaw: confSats.toString(),
        confirmedFormatted: Number(fromBaseUnits((confSats > 0n ? confSats : 0n).toString(), 8)),
        mempoolDeltaSats: mempoolDelta.toString()
      };
    } catch (_) {
      return null;
    }
  }

  async function executeBitcoinTransfer({ wallet, toAddress, amountBtc, feeDeductMode = 'extra', feeRateSatVb = null, gasBuffer = null, tokenBalance = null } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const destAddr = String(toAddress || '').trim();
    const cryptoEngine = getCryptoEngine();
    if (cryptoEngine && typeof cryptoEngine.validateChainAddress === 'function') {
      const chk = cryptoEngine.validateChainAddress('btc', destAddr);
      if (!chk || !chk.valid) {
        throw new Error(t('Bitcoin 收款地址无效', 'Invalid Bitcoin recipient address'));
      }
    }

    const reqAmt = Number(amountBtc);
    if (!Number.isFinite(reqAmt) || reqAmt <= 0) {
      throw new Error(t('请输入有效 BTC 数量', 'Enter a valid BTC amount'));
    }
    let resolvedBtc =
      tokenBalance !== null && tokenBalance !== undefined && Number.isFinite(Number(tokenBalance))
        ? Number(tokenBalance)
        : (wallet.nativeBalances && typeof wallet.nativeBalances.btc === 'number'
            ? wallet.nativeBalances.btc
            : (typeof wallet.btcBalance === 'number' ? wallet.btcBalance : null));
    if (resolvedBtc === null) {
      await ensureWalletSigningKeysAsync(wallet);
      if (!wallet.btcAddress) {
        throw new Error(t('Bitcoin 账户密钥不可用', 'Bitcoin account key unavailable'));
      }
      const liveBtc = await fetchBitcoinNativeBalance(wallet.btcAddress);
      if (!liveBtc || typeof liveBtc.formatted !== 'number' || !Number.isFinite(liveBtc.formatted)) {
        throw new Error(t('暂时无法确认 BTC 可用余额，请刷新后重试', 'Unable to verify BTC balance; please refresh and retry'));
      }
      resolvedBtc = liveBtc.formatted;
      if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
      wallet.nativeBalances.btc = resolvedBtc;
    }
    validateSufficientChainBalance({
      wallet,
      chain: 'btc',
      tokenSymbol: 'BTC',
      amount: reqAmt,
      isNative: feeDeductMode !== 'internal',
      tokenBalance: resolvedBtc,
      gasBuffer
    });

    await ensureWalletSigningKeysAsync(wallet);
    if (!wallet.btcAddress || !wallet.btcTweakedPrivateKeyHex) {
      throw new Error(t('Bitcoin 账户密钥不可用', 'Bitcoin account key unavailable'));
    }

    const bridge = getBitcoinChainsBridge();
    if (!bridge || typeof bridge.executeBitcoinTransferOnChain !== 'function') {
      throw new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
    }

    let res;
    try {
      res = await bridge.executeBitcoinTransferOnChain({
        fromAddress: wallet.btcAddress,
        toAddress: destAddr,
        amountBtc,
        feeDeductMode,
        feeRateSatVb,
        crypto: cryptoEngine,
        request: (apiPath) => btcApiRequestJson(apiPath, {}, 8000),
        fetchFeeRate: () => fetchBtcFeeRateSatVb(5000),
        broadcast: (rawHex) => btcBroadcastRawTx(rawHex, 10000),
        tweakedPrivateKeyHex: wallet.btcTweakedPrivateKeyHex
      });
    } catch (err) {
      throw mapBitcoinChainsError(err);
    }

    return {
      ok: true,
      txHash: res.txHash,
      explorerUrl: res.explorerUrl,
      amountBtc: res.amountBtc,
      feeBtc: res.feeBtc,
      feeRateSatVb: res.feeRateSatVb,
      changeBtc: res.changeBtc
    };
  }
