let _sendCrossQuoteTimer = null;
  let _sendCrossQuoteSeq = 0;
  let _sendCachedCrossQuote = null;
  let _sendCrossQuoteWarn = null;

  // 报价的缓存键/TTL/去抖与请求参数在 Domain（src/domain/send/cross-quote.mjs）；
  // 本分片只保留定时器、真实请求与预览渲染。
  function scheduleSendCrossQuoteAsync({ wallet, asset, destAsset, recipient, rawAmtStr, feeBps, cacheKey = '' }) {
    if (_sendCrossQuoteTimer) {
      clearTimeout(_sendCrossQuoteTimer);
      _sendCrossQuoteTimer = null;
    }
    const intents = getIntents();
    if (!intents || typeof intents.quoteIntentSwapOrWithdraw !== 'function') return;
    const initial = planSendCrossQuote(asset, destAsset, rawAmtStr, recipient, wallet, true);
    if (!initial) return;
    if (isSendCrossQuoteCached(cacheKey || initial.key)) return;
    const domain = getSendDomainModule();
    const debounceMs = domain && Number(domain.SEND_CROSS_QUOTE_DEBOUNCE_MS) > 0 ? Number(domain.SEND_CROSS_QUOTE_DEBOUNCE_MS) : 350;
    const seq = ++_sendCrossQuoteSeq;
    _sendCrossQuoteTimer = setTimeout(async () => {
      _sendCrossQuoteTimer = null;
      const fresh = planSendCrossQuote(asset, destAsset, rawAmtStr, recipient, wallet, true);
      if (!fresh) return;
      const q = await intents.quoteIntentSwapOrWithdraw(fresh.request)
        .catch((err) => ({ ok: false, error: err && err.message ? err.message : '' }));
      if (seq !== _sendCrossQuoteSeq) return;
      if (q && q.ok) {
        _sendCrossQuoteWarn = null;
        const outHuman = q.amountOutFormatted || intents.fromBaseUnits(String(q.amountOut || '0'), destAsset.decimals ?? 8);
        _sendCachedCrossQuote = { key: fresh.key, ts: Date.now(), quote: q, destAsset, outHuman: Number(outHuman) };
      } else {
        if (_sendCachedCrossQuote && _sendCachedCrossQuote.key === fresh.key) _sendCachedCrossQuote = null;
        _sendCrossQuoteWarn = { key: fresh.key, msg: toUserFriendlyError(q && q.error, '暂无法获取跨链报价，请稍后重试', 'Cross-chain quote unavailable') };
      }
      updateSendRoutePreview(false);
    }, debounceMs);
    if (_sendCrossQuoteTimer && typeof _sendCrossQuoteTimer.unref === 'function') {
      _sendCrossQuoteTimer.unref();
    }
  }

  function updateSendRoutePreview(triggerAsyncQuote = true) {
    const previewEl = $('send-route-preview');
    if (!previewEl) return;
    const st = getState();
    const wallet = st.getActiveWallet();
    const crypto = getCrypto();
    const intents = getIntents();
    const asset = getSelectedSendAsset();
    const addr = ($('send-recipient-input')?.value || '').trim();
    const hidePreview = () => {
      previewEl.classList.add('hidden');
      renderSendRouteSummary(previewEl, { visible: false }, '');
    };
    if (!asset || !addr) return hidePreview();
    const net = crypto.detectAddressNetwork(addr);
    const addrCheck = checkChainAddressValid(crypto, net, addr);
    if (!net || !addrCheck.valid) return hidePreview();

    const domain = getSendDomainModule();
    const isEvmOrigin = EVM_CHAIN_KEYS.includes(asset.blockchain);
    const route = domain && typeof domain.classifySendRoute === 'function'
      ? domain.classifySendRoute({ asset, network: net, evmChainKeys: EVM_CHAIN_KEYS, targetEvmChain: _sendTargetEvmChain })
      : {
        targetChain: net === 'evm' ? (_sendTargetEvmChain || (isEvmOrigin ? asset.blockchain : 'eth')) : net,
        isSameChain: asset.blockchain === net || (isEvmOrigin && net === 'evm' && asset.blockchain === _sendTargetEvmChain)
      };
    if (route.isSameChain) return hidePreview();
    const showWarn = (msg) => {
      previewEl.classList.remove('hidden');
      renderSendRouteSummary(previewEl, { visible: true, errorText: msg, isEn: st.lang === 'en' }, msg);
    };
    const oneClickOk = domain && typeof domain.isOneClickSendAsset === 'function'
      ? domain.isOneClickSendAsset(asset, asset.blockchain, {
        intents,
        cachedDefuseTokens: intents && typeof intents.getCachedDefuseTokens === 'function' ? intents.getCachedDefuseTokens() : []
      })
      : isOneClickAsset(asset, asset.blockchain);
    if (asset.blockchain === 'arc' || asset.blockchain === 'hype' || !oneClickOk) {
      return showWarn(t('该网络或代币暂不支持跨链直转，请使用闪兑', 'Cross-chain send is unavailable for this network/token; please use Swap'));
    }
    const destAsset = resolveDestinationAssetForNetwork(asset.symbol, net, asset.assetId, route.targetChain);
    if (!destAsset) {
      return showWarn(t('该代币暂不支持跨链直转到目标网络，请使用闪兑', 'This token cannot be sent directly to the target network; please use Swap'));
    }
    const feeBps = domain && typeof domain.resolveSendCrossAppFeeBps === 'function'
      ? domain.resolveSendCrossAppFeeBps(intents && intents.APP_FEE_CONFIG)
      : ((intents && intents.APP_FEE_CONFIG && Number(intents.APP_FEE_CONFIG.SEND_CROSS_CHAIN_BPS)) ?? 25);
    const feePctText = `${(feeBps / 100).toFixed(2)}%`;
    const rawAmtStr = String($('send-amount-input')?.value || '').trim();
    const amt = Number(rawAmtStr || 0);
    const quotePlan = planSendCrossQuote(asset, destAsset, rawAmtStr, addr, wallet, true);
    let estOutNum = Number.isFinite(amt) && amt > 0 ? amt * (1 - feeBps / 10000) : null;
    let warnText = '';
    if (Number.isFinite(amt) && amt > 0 && wallet && quotePlan) {
      if (isSendCrossQuoteCached(quotePlan.key) && Number.isFinite(_sendCachedCrossQuote.outHuman) && _sendCachedCrossQuote.outHuman > 0) {
        estOutNum = _sendCachedCrossQuote.outHuman;
      } else if (_sendCrossQuoteWarn && _sendCrossQuoteWarn.key === quotePlan.key) {
        estOutNum = null;
        warnText = ` · ${_sendCrossQuoteWarn.msg}`;
      } else if (triggerAsyncQuote) {
        _sendCrossQuoteWarn = null;
        scheduleSendCrossQuoteAsync({ wallet, asset, destAsset, recipient: addr, rawAmtStr, feeBps, cacheKey: quotePlan.key });
      }
    }
    const estOutLabel = estOutNum !== null && estOutNum > 0
      ? `${t('预估到账', 'Est. Receive')}: ~${formatBal(estOutNum, 6)} ${destAsset.symbol || asset.symbol}`
      : '';
    const estText = estOutLabel ? ` · ${estOutLabel}` : warnText;
    const fromChain = String(asset.blockchain || '').toUpperCase();
    const toChain = String(destAsset.blockchain || route.targetChain).toUpperCase();
    previewEl.classList.remove('hidden');
    renderSendRouteSummary(
      previewEl,
      {
        visible: true,
        fromChain,
        toChain,
        feePctText,
        estOutText: estOutLabel,
        warnText: warnText ? warnText.replace(/^ · /, '') : '',
        isEn: st.lang === 'en'
      },
      `${fromChain} ➔ ${toChain} · ${t('跨链服务费', 'Cross-Chain Fee')}: ${feePctText}${estText}`
    );
  }

  // 1Click 资产 ID / 目标资产解析在 Domain（src/domain/send/route.mjs）。
  function resolve1ClickId(tok, chain) {
    const domain = getSendDomainModule();
    if (domain && typeof domain.resolveOneClickAssetId === 'function') {
      return domain.resolveOneClickAssetId(tok, chain, getIntents());
    }
    const raw = String((tok && tok.assetId) || '');
    return /^(nep141:|nep245:|1cs_v1:)/i.test(raw) ? raw : '';
  }

  function isOneClickAsset(tok, chain) {
    const domain = getSendDomainModule();
    if (domain && typeof domain.isOneClickSendAsset === 'function') {
      const intents = getIntents();
      return domain.isOneClickSendAsset(tok, chain, {
        intents,
        cachedDefuseTokens: intents && typeof intents.getCachedDefuseTokens === 'function' ? intents.getCachedDefuseTokens() : []
      });
    }
    const bc = String(chain || (tok && tok.blockchain) || '').toLowerCase();
    return Boolean(resolve1ClickId(tok, chain)) && bc !== 'arc' && bc !== 'hype';
  }

  function resolveDestinationAssetForNetwork(symbol, detectedNet, fallbackAssetId, preferredEvmChain = 'eth') {
    const domain = getSendDomainModule();
    if (domain && typeof domain.resolveDestinationSendAsset === 'function') {
      const intents = getIntents();
      return domain.resolveDestinationSendAsset({
        symbol,
        detectedNet,
        fallbackAssetId,
        preferredEvmChain,
        evmChainKeys: EVM_CHAIN_KEYS,
        coreTokens: getTokens().UNIFIED_CORE_TOKENS || [],
        cachedDefuseTokens: intents && typeof intents.getCachedDefuseTokens === 'function' ? intents.getCachedDefuseTokens() : [],
        swapCatalog: typeof getSwapTokenCatalog === 'function' ? getSwapTokenCatalog() : [],
        intents
      });
    }
    // 显式回退：只在核心代币表里找同链同名资产，找不到就明确拒绝（不猜资产/不猜地址）。
    const symUpper = String(symbol || '').toUpperCase();
    const targetChain = detectedNet === 'evm' ? (EVM_CHAIN_KEYS.includes(preferredEvmChain) ? preferredEvmChain : 'eth') : detectedNet;
    const hit = (getTokens().UNIFIED_CORE_TOKENS || [])
      .find((c) => c.blockchain === targetChain && String(c.symbol).toUpperCase() === symUpper);
    return hit || null;
  }

  async function dispatchOnChainSend({ contracts, wallet, asset, isEvmOrigin, isNativeGas, toAddress, exactAmt, avail, gasBuf, gasMeta }) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (!fw || typeof fw.dispatchSendOnChain !== 'function') return null;
    return fw.dispatchSendOnChain({
      contracts,
      wallet,
      asset,
      isEvmOrigin,
      isNativeGas,
      toAddress,
      exactAmt,
      avail,
      gasBuf,
      gasMeta
    });
  }
