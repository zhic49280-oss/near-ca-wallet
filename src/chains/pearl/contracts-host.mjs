// Chains 层 · 旧分片 src/parts/chain-contracts/050 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as pearlChainsModule from './index.mjs';

export function createPearlContractsHost(opts, peers) {
  const { rt } = opts || {};
  const { getCryptoEngine, t, fromBaseUnits, fetchJsonWithTimeout, ensureWalletSigningKeysAsync, validateSufficientChainBalance } = rt;
    // ==================== Pearl Network (Taproot UTXO) Execution ====================
    // C2-BTC-PRL-01：交易构建/签名/广播/核验已迁移到 Chains + Domain；
    // C-PRL-NODE-02：节点地址构造（直连 / 本地代理）与余额整形也在 Chains（src/chains/pearl/{api,balances}.mjs）。
    // 本分片只保留宿主传输（Capacitor Http / 本地代理 fetch）、余额请求与 i18n 错误映射。

    let _pearlChains = pearlChainsModule;
    let _pearlChainsWarned = false;
    function getPearlChains() {
      if (_pearlChains) return _pearlChains;
      const mod = pearlChainsModule;
      if (!mod) {
        if (!_pearlChainsWarned) {
          _pearlChainsWarned = true;
          console.warn('[chains] Pearl Chains module unavailable (src/chains/pearl/index.mjs); Pearl calls will fail explicitly');
        }
        return null;
      }
      _pearlChains = mod;
      return mod;
    }

    function requirePearlChains(feature) {
      const mod = getPearlChains();
      if (mod) return mod;
      const err = new Error(t('转账模块不可用，请刷新页面后重试', 'Transfer module unavailable; please reload'));
      err.code = 'PEARL_CHAINS_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }

    function isPearlNativeCapacitor() {
      return Boolean(typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    }

    function isPearlDevServer(isNativeCap) {
      return Boolean(!isNativeCap && typeof window !== 'undefined' && window.location && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname || '') && window.location.port);
    }

    async function pearlBlockbookRequest(apiPath, options = {}) {
      const isNativeCap = isPearlNativeCapacitor();
      const isDevServer = isPearlDevServer(isNativeCap);
      const url = requirePearlChains('pearlBlockbookRequest').buildPearlApiUrl({ apiPath, isDevServer });
      if (isNativeCap && window.Capacitor?.Plugins?.CapacitorHttp?.request) {
        const res = await window.Capacitor.Plugins.CapacitorHttp.request({
          url,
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

    // 稳定 code → 中英文案表（带金额参数的 PEARL_INSUFFICIENT_UTXO / serverError 分支单独处理）。
    const PEARL_CHAINS_ERROR_MESSAGES = {
      PEARL_SIGNER_UNAVAILABLE: ['缺少 Pearl 签名私钥', 'Pearl signing key unavailable'],
      PEARL_CRYPTO_REQUIRED: ['签名引擎不可用', 'Transaction signer unavailable'],
      PEARL_AMOUNT_INVALID: ['转账金额必须大于 0', 'Transfer amount must be positive'],
      PEARL_AMOUNT_TOO_SMALL: ['Pearl 转账金额过小，请调高转账数量', 'Pearl transfer amount is below minimum threshold'],
      PEARL_FEE_INVALID: ['Pearl 矿工费必须大于 0', 'Pearl miner fee must be positive'],
      PEARL_ADDRESS_INVALID: ['Pearl 地址无效', 'Invalid Pearl address'],
      PEARL_NO_UTXOS: ['Pearl 钱包暂无可用余额记录', 'No spendable PRL balance outputs found'],
      PEARL_UTXOS_IMMATURE: ['Pearl 钱包可用余额仍在成熟确认中，请稍后重试', 'Spendable PRL balance is still maturing; please retry shortly'],
      PEARL_AMOUNT_BELOW_FEE: ['转账金额不足以支付矿工费', 'Amount too small to cover miner fee'],
      PEARL_TX_VERIFY_TIMEOUT: ['Pearl 交易暂未在节点确认，请在区块浏览器查看', 'Pearl transaction not yet visible on node; please check the explorer']
    };

    function mapPearlChainsError(err) {
      const code = err && err.code;
      const rawMsg = err && err.message ? String(err.message) : '';
      if (code === 'PEARL_INSUFFICIENT_UTXO') {
        const avail = Number(fromBaseUnits(err.availableRaw, 8));
        const need = Number(fromBaseUnits(err.requiredRaw, 8));
        return new Error(`${t('PRL UTXO 可用余额不足', 'Insufficient PRL UTXO balance')} (${avail.toFixed(6)} < ${need.toFixed(6)} PRL)`);
      }
      if (code === 'PEARL_BROADCAST_FAILED') {
        return new Error((err && err.serverError) || t('Pearl 交易广播失败', 'Pearl transaction broadcast failed'));
      }
      const message = PEARL_CHAINS_ERROR_MESSAGES[code];
      if (message) return new Error(t(message[0], message[1]));
      return new Error(rawMsg || t('Pearl 交易失败', 'Pearl transaction failed'));
    }

    function pearlOutputScriptPubKey(cryptoEngine, prlAddress) {
      try {
        return requirePearlChains('pearlScriptPubKey').pearlScriptPubKey({ crypto: cryptoEngine, address: prlAddress });
      } catch (err) {
        throw mapPearlChainsError(err);
      }
    }

    function buildSignedPearlTaprootTx(args = {}) {
      try {
        return requirePearlChains('buildPearlTaprootTx').buildPearlTaprootTx({ ...args, crypto: getCryptoEngine() });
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

      const sendPort = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('send') : null;
      const uiPort = typeof rt.getDomainPort === 'function' ? rt.getDomainPort('ui') : null;
      const bridge = (sendPort && typeof sendPort.executePearlTransferOnChain === 'function')
        ? sendPort
        : (uiPort && typeof uiPort.executePearlTransferOnChain === 'function' ? uiPort : null);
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
      const chains = getPearlChains();
      if (!chains) return null;
      try {
        const data = await pearlBlockbookRequest(chains.pearlAddressApiPath(addr));
        return chains.shapePearlAddressBalance(data, {
          toPrl: (rawGrains) => Number(fromBaseUnits(rawGrains, 8))
        });
      } catch (_) {
        return null;
      }
    }
  return { _pearlChains, _pearlChainsWarned, getPearlChains, requirePearlChains, isPearlNativeCapacitor, isPearlDevServer, pearlBlockbookRequest, PEARL_CHAINS_ERROR_MESSAGES, mapPearlChainsError, pearlOutputScriptPubKey, buildSignedPearlTaprootTx, executePearlTransfer, fetchPearlNativeBalance };
}
