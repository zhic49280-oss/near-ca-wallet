// Chains 层 · 旧分片 src/parts/chain-contracts/060 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as bitcoinChainsModule from './index.mjs';

export function createBitcoinContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { getCryptoEngine, t, fromBaseUnits, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, validateSufficientChainBalance } = rt;
    // ==================== Bitcoin Mainnet BIP-86 Self-Custody (bc1p) ====================
    // C2-BTC-PRL-01：交易构建/签名/本地验签/广播已迁移到 Chains + Domain；
    // C-BTC-NODE-02：节点客户端（主备端点/冷却/广播 txid 校验）、网络费率、余额整形的唯一实现也已在
    //   Chains（src/chains/bitcoin/{api,fees,balances}.mjs）。
    // 本分片只保留宿主传输（Capacitor Http / fetch）、钱包校验与 i18n 错误映射。

    let _bitcoinChains = bitcoinChainsModule;
    let _bitcoinChainsWarned = false;
    function getBitcoinChains() {
      if (_bitcoinChains) return _bitcoinChains;
      const mod = bitcoinChainsModule;
      if (!mod) {
        if (!_bitcoinChainsWarned) {
          _bitcoinChainsWarned = true;
          console.warn('[chains] Bitcoin Chains module unavailable (src/chains/bitcoin/index.mjs); Bitcoin calls will fail explicitly');
        }
        return null;
      }
      _bitcoinChains = mod;
      return mod;
    }

    function requireBitcoinChains(feature) {
      const mod = getBitcoinChains();
      if (mod) return mod;
      const err = new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
      err.code = 'BITCOIN_CHAINS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    function getBitcoinDomainBridge() {
      const sendPort = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('send') : null;
      if (sendPort && typeof sendPort.executeBitcoinTransferOnChain === 'function') return sendPort;
      const uiPort = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('ui') : null;
      return uiPort && typeof uiPort.executeBitcoinTransferOnChain === 'function' ? uiPort : null;
    }

    function bitcoinNativeRequest() {
      return typeof window !== 'undefined' &&
        window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform() &&
        window.Capacitor.Plugins &&
        window.Capacitor.Plugins.CapacitorHttp &&
        typeof window.Capacitor.Plugins.CapacitorHttp.request === 'function'
        ? window.Capacitor.Plugins.CapacitorHttp.request.bind(window.Capacitor.Plugins.CapacitorHttp)
        : null;
    }

    /** 只读 JSON 传输：原生走 Capacitor Http（无 CORS），浏览器走 fetchJsonWithTimeout。 */
    async function btcSendJson(url, options = {}, timeoutMs = 8000) {
      const nativeRequest = bitcoinNativeRequest();
      if (nativeRequest) {
        const res = await nativeRequest({
          url,
          method: options.method || 'GET',
          headers: options.headers || {},
          data: options.body || undefined,
          connectTimeout: timeoutMs,
          readTimeout: timeoutMs
        });
        if (res && res.status >= 200 && res.status < 300) {
          return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
        }
        const err = new Error(t('Bitcoin 网络节点请求失败，请稍后重试', 'Bitcoin network request failed'));
        err.status = res ? res.status : 0;
        throw err;
      }
      return fetchJsonWithTimeout(url, options, timeoutMs);
    }

    /** 广播传输：POST text/plain，成功返回原始响应体（txid 校验与失败分类在 Chains）。 */
    async function btcSendText(url, rawHex, timeoutMs = 10000) {
      const nativeRequest = bitcoinNativeRequest();
      if (nativeRequest) {
        const res = await nativeRequest({
          url,
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          data: rawHex,
          connectTimeout: timeoutMs,
          readTimeout: timeoutMs
        });
        const body = typeof res?.data === 'string' ? res.data.trim() : String(res?.data || '');
        if (res && res.status >= 200 && res.status < 300) return body;
        const err = new Error(body || `BTC broadcast HTTP ${res ? res.status : 'error'}`);
        err.status = res ? res.status : 0;
        throw err;
      }
      const fetchFn = (typeof globalThis !== 'undefined' && globalThis.fetch) || (typeof fetch !== 'undefined' ? fetch : null);
      if (!fetchFn) throw new Error(t('网络连接不可用', 'Network connection unavailable'));
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: rawHex,
          signal: ctrl ? ctrl.signal : undefined
        });
        const text = typeof res.text === 'function' ? (await res.text()).trim() : '';
        if (res.ok) return text;
        const err = new Error(text || `BTC broadcast HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    /** 节点客户端（端点轮换 / 冷却 / 400 共识拒绝不换节点）唯一实现在 Chains。 */
    let _btcApiClient = null;
    function getBtcApiClient() {
      if (!_btcApiClient) {
        _btcApiClient = requireBitcoinChains('btcApiClient').createBitcoinApiClient({
          sendJson: btcSendJson,
          sendText: btcSendText
        });
      }
      return _btcApiClient;
    }

    /** 费率（mempool 优先 / blockstream 兜底 / 60s TTL / 单飞）唯一实现在 Chains。 */
    let _btcFeeService = null;
    async function fetchBtcFeeRateSatVb(timeoutMs = 5000) {
      if (!_btcFeeService) {
        _btcFeeService = requireBitcoinChains('fetchBtcFeeRateSatVb').createBtcFeeRateService({
          fetchJson: (url, init, ms) => fetchJsonWithTimeout(url, init, ms)
        });
      }
      return _btcFeeService.getSatPerVb({ timeoutMs });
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

    function bitcoinOutputScriptPubKey(cryptoEngine, btcAddress) {
      try {
        return requireBitcoinChains('bitcoinScriptPubKey').bitcoinScriptPubKey({ crypto: cryptoEngine, address: btcAddress });
      } catch (err) {
        throw mapBitcoinChainsError(err);
      }
    }

    function buildSignedBitcoinTaprootTx(args = {}) {
      try {
        return requireBitcoinChains('buildBitcoinTaprootTx').buildBitcoinTaprootTx({ ...args, crypto: getCryptoEngine() });
      } catch (err) {
        throw mapBitcoinChainsError(err);
      }
    }

    async function btcApiRequestJson(apiPath, options = {}, timeoutMs = 8000) {
      return getBtcApiClient().requestJson(apiPath, options, timeoutMs);
    }

    async function btcBroadcastRawTx(rawHex, timeoutMs = 10000) {
      return getBtcApiClient().broadcastRawTx(rawHex, timeoutMs);
    }

    async function fetchBitcoinNativeBalance(btcAddress) {
      const addr = String(btcAddress || '').trim();
      if (!addr) return null;
      try {
        const data = await btcApiRequestJson(`/address/${encodeURIComponent(addr)}`, {}, 8000);
        return requireBitcoinChains('fetchBitcoinNativeBalance').shapeBitcoinAddressBalance(data, {
          toBtc: (rawSats) => Number(fromBaseUnits(rawSats, 8))
        });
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

      const bridge = getBitcoinDomainBridge();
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
  return { _bitcoinChains, _bitcoinChainsWarned, getBitcoinChains, requireBitcoinChains, getBitcoinDomainBridge, bitcoinNativeRequest, btcSendJson, btcSendText, _btcApiClient, getBtcApiClient, _btcFeeService, fetchBtcFeeRateSatVb, mapBitcoinChainsError, bitcoinOutputScriptPubKey, buildSignedBitcoinTaprootTx, btcApiRequestJson, btcBroadcastRawTx, fetchBitcoinNativeBalance, executeBitcoinTransfer };
}
