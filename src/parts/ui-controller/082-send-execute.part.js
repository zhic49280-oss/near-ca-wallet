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
      showSendRouteSummary({ visible: false }, '');
    };
    if (!asset || !addr) return hidePreview();
    const net = crypto.detectAddressNetwork(addr);
    const addrCheck = checkChainAddressValid(crypto, net, addr);
    if (!net || !addrCheck.valid) return hidePreview();

    const domain = requireSendDomain('planSendRoutePreview');
    if (!domain || typeof domain.planSendRoutePreview !== 'function' || typeof domain.buildSendRoutePreviewProps !== 'function') {
      return hidePreview();
    }
    const routePlan = domain.planSendRoutePreview({
      asset,
      network: net,
      evmChainKeys: EVM_CHAIN_KEYS,
      targetEvmChain: _sendTargetEvmChain,
      oneClickSupported: isOneClickAsset(asset, asset.blockchain),
      resolveDestAsset: ({ symbol, network, assetId, targetChain }) => resolveDestinationAssetForNetwork(symbol, network, assetId, targetChain)
    });
    if (routePlan.hidden) return hidePreview();
    if (routePlan.warningCode) {
      previewEl.classList.remove('hidden');
      const view = domain.buildSendRoutePreviewProps({ warningCode: routePlan.warningCode, isEn: st.lang === 'en', t });
      return showSendRouteSummary(view.props, view.fallbackText);
    }
    const destAsset = routePlan.destAsset;
    const feeBps = domain.resolveSendCrossAppFeeBps
      ? domain.resolveSendCrossAppFeeBps(intents && intents.APP_FEE_CONFIG)
      : ((intents && intents.APP_FEE_CONFIG && Number(intents.APP_FEE_CONFIG.SEND_CROSS_CHAIN_BPS)) ?? 25);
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
    const view = domain.buildSendRoutePreviewProps({
      fromChain: asset.blockchain,
      toChain: destAsset.blockchain || routePlan.route.targetChain,
      feeBps,
      estOutNum,
      destSymbol: destAsset.symbol || asset.symbol,
      symbol: asset.symbol,
      warnText,
      isEn: st.lang === 'en',
      t,
      formatAmount: (v, d) => formatBal(v, d)
    });
    previewEl.classList.remove('hidden');
    showSendRouteSummary(view.props, view.fallbackText);
  }

  // 1Click 资产解析在 Domain（src/domain/send/route.mjs）；这里只注入 intents 目录。
  function isOneClickAsset(tok, chain) {
    const domain = getSendDomainModule();
    if (!domain || typeof domain.isOneClickSendAsset !== 'function') return false;
    const intents = getIntents();
    return domain.isOneClickSendAsset(tok, chain, {
      intents,
      cachedDefuseTokens: intents && typeof intents.getCachedDefuseTokens === 'function' ? intents.getCachedDefuseTokens() : []
    });
  }

  function resolveDestinationAssetForNetwork(symbol, detectedNet, fallbackAssetId, preferredEvmChain = 'eth') {
    const domain = getSendDomainModule();
    if (!domain || typeof domain.resolveDestinationSendAsset !== 'function') return null;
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

  async function dispatchOnChainSend(args) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return fw && typeof fw.dispatchSendOnChain === 'function' ? fw.dispatchSendOnChain(args) : null;
  }
