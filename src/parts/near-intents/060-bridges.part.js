  // 桥接端点、EVM 链 id、资产映射与请求/响应归一的唯一实现：src/infra/bridges.mjs（纯数据 + 纯函数）。
  // 本分片只保留网络调用与用户文案；桥表不再在旧层重复声明。
  function getBridgeInfra() {
    const infra = getInfra();
    if (!infra || typeof infra.buildRelayQuoteRequest !== 'function' || typeof infra.buildLifiQuoteRequest !== 'function') {
      throw new Error('Bridge catalog unavailable (src/infra.js missing); run npm run build');
    }
    return infra;
  }

  // 桥表引用：Infra bundle 在 index.html 里先于本分片加载（script #3 < #6）。
  // Infra 被局部替身/缺失时只降级为“没有桥表”，绝不复制一份端点/地址；报价函数会显式失败。
  const _bridgeInfraAtLoad = getInfra() || {};
  const ARC_BRIDGE_EVM_CHAINS = _bridgeInfraAtLoad.ARC_BRIDGE_EVM_CHAINS || Object.freeze({});
  const ARC_USDC_CONTRACT = _bridgeInfraAtLoad.ARC_USDC_CONTRACT || '';
  const BASE_USDC_1CLICK_ID = _bridgeInfraAtLoad.BASE_USDC_1CLICK_ID || '';
  const BASE_USDC_EVM = _bridgeInfraAtLoad.BASE_USDC_EVM || '';

  async function quoteRelayBridge({
    user,
    recipient,
    originChainId,
    destinationChainId,
    originCurrency,
    destinationCurrency,
    amount,
    slippageBps = 100,
    signal = null
  } = {}) {
    try {
      const request = getBridgeInfra().buildRelayQuoteRequest({
        user,
        recipient,
        originChainId,
        destinationChainId,
        originCurrency,
        destinationCurrency,
        amount,
        slippageBps
      });
      if (!request.ok) {
        return { ok: false, error: t('缺少有效的 EVM 地址', 'Valid EVM address required for Relay bridge quote') };
      }
      const resp = await fetchJsonWithTimeout(
        request.url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request.body),
          signal
        },
        DEFAULT_TIMEOUT_MS
      );
      return getBridgeInfra().parseRelayQuoteResponse(resp);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Relay quote failed' };
    }
  }

  async function quoteLifiBridge({
    fromChain,
    toChain,
    fromToken,
    toToken,
    fromAmount,
    fromAddress,
    toAddress,
    slippageBps = 100,
    signal = null
  } = {}) {
    try {
      const request = getBridgeInfra().buildLifiQuoteRequest({
        fromChain,
        toChain,
        fromToken,
        toToken,
        fromAmount,
        fromAddress,
        toAddress,
        slippageBps
      });
      if (!request.ok) {
        return { ok: false, error: t('缺少有效的 EVM 地址', 'Valid EVM address required for LI.FI bridge quote') };
      }
      const resp = await fetchJsonWithTimeout(request.url, { signal }, DEFAULT_TIMEOUT_MS);
      return getBridgeInfra().parseLifiQuoteResponse(resp);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'LI.FI quote failed' };
    }
  }
