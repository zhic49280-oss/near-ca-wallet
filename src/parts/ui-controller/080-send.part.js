  // ==================== Unified Send Sheet (100% Real On-Chain Balances) ====================

  const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
  let _sendTargetEvmChain = 'eth';

  // C2-SEND-FLOW：校验/Gas 校准/最大可花/跨链报价/执行编排与端口装配全部在 src/domain/send/*；
  // 交互顺序（开 sheet / 切币 / 金额 / Max / 收款人 / 执行）的唯一实现在 domain/send/sheet-flow.mjs。
  // 字段区（币种/来源/收款人/数量/可用余额/Gas 提示条/确认按钮）由 src/app/components/SendFormPanel.jsx 独占渲染。
  // 本分片只保留：Domain 桥、表单原始读写（State + DOM 双写）、跨链报价缓存、面板 props 原语与薄 delegate。
  const SEND_DOMAIN_MODULES = ['./input', './preflight', './gas-reconcile', './execute', './flow', './availability', './preview', './route',
    './cross-quote', './receipt', './send-asset', './submission', './errors', './activity', './route-preview', './sheet', './sheet-flow'];
  let _sendDomainCache;
  let _sendDomainWarned = false;
  function getSendDomainModule() {
    if (_sendDomainCache !== undefined) return _sendDomainCache;
    const bridge = typeof globalThis !== 'undefined' ? globalThis.NearCAExecution : null;
    if (bridge && bridge.send && typeof bridge.send.evaluateSendPreflight === 'function') return (_sendDomainCache = bridge.send);
    const merged = {};
    SEND_DOMAIN_MODULES.forEach((name) => { const mod = safeRequire(`./domain/send/${name}.mjs`); if (mod) Object.assign(merged, mod); });
    return (_sendDomainCache = typeof merged.evaluateSendPreflight === 'function' ? merged : null);
  }
  function requireSendDomain(feature) {
    const mod = getSendDomainModule();
    if (mod) return mod;
    if (!_sendDomainWarned) {
      _sendDomainWarned = true;
      console.warn(`[send] Domain ${feature} unavailable; using legacy fallback`);
    }
    return null;
  }
  const sendDomainFn = (name) => {
    const domain = getSendDomainModule();
    return domain && typeof domain[name] === 'function' ? domain[name] : null;
  };

  const getSendFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
  function pushSendPanelProps(slotId, props) {
    const fw = getSendFw();
    if (!fw || typeof fw.setPanelProps !== 'function') return false;
    fw.setPanelProps(slotId, props);
    return true;
  }

  // 表单视图模型（槽 'send-form'）：选项/选中项/余额/金额/发送中。按钮态由面板按 Domain 规则计算。
  let _sendFormVm = {};
  function pushSendFormVm(patch = {}, replace = false) {
    _sendFormVm = replace ? { ...patch } : { ..._sendFormVm, ...patch };
    pushSendPanelProps('send-form', _sendFormVm);
    return _sendFormVm;
  }

  // 表单双清红线（AGENTS §4）：输入框在 SendFormPanel 中为非受控节点，State 与 DOM 必须同步写入/清空。
  function setSendFieldState(field, value) {
    const st = getState();
    if (!st.send || typeof st.send !== 'object') st.send = {};
    st.send[field] = String(value === undefined || value === null ? '' : value);
    pushSendFormVm({ [field]: st.send[field] });
    return st.send[field];
  }
  function setSendFieldValue(id, field, value, skipFocused = false) {
    const text = String(value === undefined || value === null ? '' : value);
    const el = $(id);
    if (el && (!skipFocused || typeof document === 'undefined' || document.activeElement !== el)) el.value = text;
    return setSendFieldState(field, text);
  }
  function clearSendField(id, field) {
    if (typeof resetFormFields === 'function') resetFormFields([id]);
    else {
      const el = $(id);
      if (el) el.value = '';
    }
    return setSendFieldState(field, '');
  }
  function readSendFieldText(field, domId) {
    const domVal = $(domId)?.value;
    if (domVal !== undefined && domVal !== null && String(domVal) !== '') return String(domVal);
    const st = getState();
    return String((st && st.send && st.send[field]) || '');
  }

  const isNativeSendAsset = (asset) => Boolean(sendDomainFn('isNativeSendAsset')?.(asset));
  const sendDec = (a, fb = 8) => {
    const fn = sendDomainFn('resolveSendDecimals');
    return fn ? fn(a, fb) : (a?.decimals ?? fb);
  };

  // —— 编排实例（懒创建：宿主全局在拼接 IIFE 末尾才全部就绪）——
  let _sendFlow = null;
  function buildSendHost() {
    return {
      t, toast: showToast, formatBal, shortenAddr, toUserFriendlyError, now: () => Date.now(),
      $, getState, getTokens, getContracts, getIntents, getCrypto, getFramework: getSendFw,
      getFormVm: () => _sendFormVm, pushFormVm: pushSendFormVm, pushPanelProps: pushSendPanelProps,
      setFieldValue: setSendFieldValue, setFieldState: setSendFieldState, clearField: clearSendField,
      readFieldText: readSendFieldText, openSheet, resetFormFields,
      getWalletTokenRawBaseUnits, buildAllOnChainAssetGroups, getWalletDefaultRecipientForChain,
      isOneClickAsset, resolveDestinationAssetForNetwork,
      hasPendingSwapFollowUp: typeof hasPendingSwapFollowUp === 'function' ? hasPendingSwapFollowUp : null,
      resetSendTxReceipt: typeof resetSendTxReceipt === 'function' ? resetSendTxReceipt : null,
      renderSendTxReceipt: typeof renderSendTxReceipt === 'function' ? renderSendTxReceipt : null,
      recordWalletActivity, applyOptimisticChainSpend, verifySecurityAuthAsync, buildSendTxFlowPlan,
      dispatchOnChainSend, refreshAllBalancesAsync, renderSwapOrderCard, startOrderStatusPolling,
      updateSendRoutePreview: typeof updateSendRoutePreview === 'function' ? updateSendRoutePreview : null,
      openTxPreviewModalAsync: typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null,
      closeTxFlowModal: typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null,
      createTxStepperController: typeof createTxStepperController === 'function' ? createTxStepperController : null,
      ensureEthersLoaded: typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null,
      readClipboard: () => (typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard.readText().catch(() => '') : Promise.resolve('')),
      getTargetEvmChain: () => _sendTargetEvmChain,
      setTargetEvmChain: (ck) => { _sendTargetEvmChain = ck; },
      resetCrossQuoteState: resetSendCrossQuoteState,
      crossQuote: { plan: planSendCrossQuote, isCached: isSendCrossQuoteCached, cachedQuote: () => _sendCachedCrossQuote && _sendCachedCrossQuote.quote }
    };
  }
  function sendFlow() {
    if (_sendFlow) return _sendFlow;
    const factory = sendDomainFn('createSendSheetFlow');
    if (!factory) return null;
    _sendFlow = factory({
      getDomain: getSendDomainModule,
      evmChainKeys: EVM_CHAIN_KEYS,
      defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
      host: buildSendHost()
    });
    return _sendFlow;
  }
  function flowCall(name, ...args) {
    const flow = sendFlow();
    return flow && typeof flow[name] === 'function' ? flow[name](...args) : null;
  }

  function openSendSheet(opts = {}) { return flowCall('openSheet', opts); }
  function handleSendAssetChange(symbol) { return flowCall('onAssetChange', symbol); }
  function getSelectedSendAsset() { return flowCall('getSelectedAsset'); }
  function updateSendAvailabilityUI(sourceKey) { return flowCall('refreshAvailability', sourceKey); }
  function handleSendAmountInput(opts = {}) { return flowCall('onAmountInput', opts); }
  function applySendMaxSpendableFix() { return flowCall('applyMaxFix'); }
  function setSendMaxAmount() { return flowCall('setMaxAmount') || Promise.resolve(); }
  function pasteToSendAddress() { return flowCall('pasteRecipient') || Promise.resolve(); }
  function handleSendRecipientInput(value) { return flowCall('onRecipientInput', value); }
  function executeUnifiedSend() { return flowCall('execute') || Promise.resolve(); }
  function renderSendEvmChainPills() { return flowCall('renderEvmChainPills'); }
  function setSendTargetEvmChain(chainKey) { return flowCall('setTargetEvmChain', chainKey); }
  function resolveEffectiveSendGasPlan(wallet, asset) { return flowCall('resolveGasPlan', wallet, asset); }
  function prefetchSendLiveGasAsync(force = false) { return flowCall('prefetchLiveGas', force) || Promise.resolve(null); }
  function checkChainAddressValid(crypto, net, addr) { return flowCall('checkAddressValid', crypto, net, addr) || { valid: false, error: '' }; }
  function getSendSourceEntriesForWallet(wallet) { return flowCall('getSourceEntries', wallet) || []; }
  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) {
    return flowCall('getWalletNativeBalanceForToken', wallet, blockchain, symbol, contractAddress);
  }

  // 跨链报价的定时器/序号/缓存：切币种、切来源链、关闭弹窗、提交成功都必须失效。
  function resetSendCrossQuoteState() {
    if (_sendCrossQuoteTimer) {
      clearTimeout(_sendCrossQuoteTimer);
      _sendCrossQuoteTimer = null;
    }
    ++_sendCrossQuoteSeq;
    _sendCrossQuoteWarn = null;
    _sendCachedCrossQuote = null;
  }

  // 跨链报价请求（dry 预览与真实下单共用同一份参数，只有 dry 不同）。
  function planSendCrossQuote(asset, destAsset, amountStr, recipient, wallet, dry) {
    const domain = requireSendDomain('planSendCrossQuoteRequest');
    const intents = getIntents();
    if (!domain || typeof domain.planSendCrossQuoteRequest !== 'function') return null;
    return domain.planSendCrossQuoteRequest({
      walletId: (wallet && wallet.id) || '',
      asset,
      destAsset,
      rawAmountStr: amountStr,
      recipient,
      refundTo: getWalletDefaultRecipientForChain(wallet, asset.blockchain) || (wallet.nearNamedAccount || wallet.nearAddress),
      decimals: sendDec(asset, 8),
      appFeeBps: domain.resolveSendCrossAppFeeBps(intents && intents.APP_FEE_CONFIG),
      dry,
      intents,
      resolveOneClickId: (tok, chain) => domain.resolveOneClickAssetId(tok, chain, intents)
    });
  }

  // 报价过期判定（缓存键 + TTL + 上游 ok）在 Domain；这里只把缓存引用交给它。
  function isSendCrossQuoteCached(cacheKey) {
    const plan = sendDomainFn('planSendCrossQuoteReuse');
    return Boolean(plan && plan({ cached: _sendCachedCrossQuote, key: cacheKey }).reusable);
  }

  // 跨链路由摘要（#send-route-preview）由 Preact SendFeeSummaryPanel 独占渲染；
  // 缺框架的宿主（旧 bundle / 未挂载 App）才写纯文本兜底，二者永不同时生效。
  function showSendRouteSummary(props, fallbackText) {
    if (pushSendPanelProps('send-route-preview', props)) return;
    const previewEl = $('send-route-preview');
    if (previewEl) previewEl.textContent = fallbackText || '';
  }
