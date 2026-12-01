  // ==================== Unified Send Sheet (100% Real On-Chain Balances) ====================

  const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
  let _sendTargetEvmChain = 'eth';

  // C2-SEND-FLOW：校验/Gas 校准/最大可花/执行编排与端口装配的纯逻辑全部在 src/domain/send/*
  // （input / submission / gas-reconcile / availability / flow）。字段区（币种/来源/收款人/数量/
  // 可用余额/Gas 提示条/确认按钮）由 src/app/components/SendFormPanel.jsx 独占渲染（Preact 单一
  // owner）。本分片只做状态读写、能力注入与 DOM 壳（banner/胶囊显隐），零 innerHTML、零按钮文案直写。
  const SEND_DOMAIN_MODULES = ['./input', './preflight', './gas-reconcile', './execute', './flow', './availability', './preview', './route',
    './cross-quote', './receipt', './send-asset', './submission', './errors', './activity', './route-preview', './sheet'];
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

  // 稳定错误码 → 用户文案（唯一实现在 Domain；i18n 与金额格式化由本层注入）。
  function describeSendDomainError(res) {
    const domain = requireSendDomain('describeSendFailure');
    return domain ? domain.describeSendFailure(res, { t, formatBalance: (v) => formatBal(v, 4), formatGas: (v) => formatBal(v, 6) }) : '';
  }
  function getSendFromBaseUnits() {
    const contracts = getContracts();
    return contracts && typeof contracts.fromBaseUnits === 'function' ? (raw, dec) => contracts.fromBaseUnits(raw, dec) : null;
  }
  const isNativeSendAsset = (asset) => Boolean(sendDomainFn('isNativeSendAsset')?.(asset));
  const sendDec = (a, fb = 8) => {
    const fn = sendDomainFn('resolveSendDecimals');
    return fn ? fn(a, fb) : (a?.decimals ?? fb);
  };
  const isSendMaxSweepActive = (st, asset, amtStr) => Boolean(sendDomainFn('isSendMaxSweepActive')?.(st && st.send, asset, amtStr));

  function renderSendEvmChainPills() {
    const tokens = getTokens();
    pushSendPanelProps('send-evm-chain-pills', { choices: EVM_CHAIN_KEYS.map((ck) => ({ key: ck, label: tokens.getChainMeta(ck).shortName })), activeKey: _sendTargetEvmChain });
  }

  function setSendTargetEvmChain(chainKey) {
    const ck = String(chainKey || '').toLowerCase();
    if (!EVM_CHAIN_KEYS.includes(ck)) return;
    _sendTargetEvmChain = ck;
    renderSendEvmChainPills();
    handleSendRecipientInput();
  }

  function getSendSourceEntriesForWallet(wallet) {
    const tokens = getTokens();
    const domain = requireSendDomain('buildSendSourceEntries');
    if (!domain) return [];
    return domain.buildSendSourceEntries({
      groups: buildAllOnChainAssetGroups(wallet || getState().getActiveWallet()),
      resolveChainMeta: (blockchain) => tokens.getChainMeta(blockchain),
      shortenAddress: (address, head, tail) => shortenAddr(address, head, tail)
    });
  }

  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) {
    const fn = sendDomainFn('resolveWalletNativeBalanceForToken') || getSendFw()?.resolveWalletNativeBalanceForToken;
    if (!wallet || typeof fn !== 'function') return null;
    const st = getState();
    return fn(wallet, blockchain, symbol, contractAddress, (w, bc, addr) => st.getWalletErc20Balance(w, bc, addr));
  }

  // 来源链选项（含余额文本）仍按 Domain 规则选择，面板只渲染 vdom 与选中态。
  function populateSendSourceSelect(symbolKey, preferredChainKey = '', preferredAssetId = '') {
    const wallet = getState().getActiveWallet();
    const domain = requireSendDomain('selectSendSourceEntry');
    if (!wallet || !domain) return;
    const { matching, chosen } = domain.selectSendSourceEntry(getSendSourceEntriesForWallet(wallet), { symbolKey, preferredAssetId, preferredChainKey });
    pushSendFormVm({
      symbol: String(symbolKey || ''),
      sourceKey: chosen ? chosen.key : '',
      sourceOptions: matching.map((e) => ({
        key: e.key,
        label: `${e.chainLabel}${e.balance !== null && e.balance !== undefined ? ` (${formatBal(e.balance, 4)} ${e.symbol})` : ''}`
      }))
    });
  }

  // 语言切换后按钮态/文案必须跟随：state.onLanguageChange 是旧层唯一的语言变更通知通道（重推同一份 props 即重算文案）。
  let _sendLangBound = false;
  function bindSendLanguageRefresh() {
    const st = getState();
    if (_sendLangBound || !st || typeof st.onLanguageChange !== 'function') return;
    _sendLangBound = true;
    st.onLanguageChange(() => { if (_sendFormVm.symbol) pushSendFormVm({}); });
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

  function openSendSheet(opts = {}) {
    const st = getState();
    const wallet = st.getActiveWallet();
    const domain = requireSendDomain('buildSendSheetPlan');
    if (!wallet || !domain) return;
    bindSendLanguageRefresh();
    const sheetPlan = domain.buildSendSheetPlan({
      entries: getSendSourceEntriesForWallet(wallet),
      opts,
      defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
      evmChainKeys: EVM_CHAIN_KEYS
    });
    // 重新打开 = 全新表单：选项、选中项、余额、金额、收款人、发送中标记一次性替换，杜绝上次残留。
    pushSendFormVm({ symbolOptions: sheetPlan.symbolOptions, busy: false, amount: '', recipient: '', available: null, availableEffective: null, availableText: '' }, true);
    populateSendSourceSelect(sheetPlan.initialSymbol, opts.chainKey || '', opts.assetId || '');
    _sendTargetEvmChain = sheetPlan.targetEvmChain;
    $('send-evm-chain-row')?.classList.add('hidden');
    $('send-route-preview')?.classList.add('hidden');
    pushSendPanelProps('send-detected-net', { text: '', tone: '' });
    setSendFieldValue('send-recipient-input', 'recipient', opts.recipient || '', true);
    clearSendMaxSweepState(st);
    if (typeof resetSendTxReceipt === 'function') resetSendTxReceipt();
    hideSendGasFix();
    resetSendCrossQuoteState();
    updateSendAvailabilityUI();
    if (opts.recipient) handleSendRecipientInput();
    openSheet('sheet-send');
  }

  function clearSendMaxSweepState(st) {
    if (!st || !st.send || typeof st.send !== 'object') return;
    const fn = sendDomainFn('buildSendMaxSweepRecord');
    Object.assign(st.send, fn ? fn({ active: false }) : { _isMaxSweep: false, _maxSweepKey: '', _maxSweepAmount: '' });
  }

  // 提交成功后一次性清空 State 与 DOM（严禁跨币种/跨弹窗残留金额与收款人）。
  function resetSendFormAfterSuccess(st) {
    clearSendField('send-amount-input', 'amount');
    clearSendField('send-recipient-input', 'recipient');
    pushSendFormVm({ amount: '', busy: false });
    clearSendMaxSweepState(st);
    resetSendCrossQuoteState();
    const resetPlan = sendDomainFn('buildSendFormResetPlan')?.();
    const fields = resetPlan ? resetPlan.stateFields : ['recipient', 'amount', 'quote'];
    if (st.send && typeof st.send === 'object') {
      fields.forEach((f) => { st.send[f] = f === 'quote' ? null : ''; });
    }
  }

  function markSendMaxSweep(asset, amtStr, active = true) {
    const st = getState();
    if (!st.send) st.send = {};
    const fn = sendDomainFn('buildSendMaxSweepRecord');
    const record = fn
      ? fn({ asset, amountStr: amtStr, active })
      : { _isMaxSweep: Boolean(active && amtStr && amtStr !== '0'), _maxSweepKey: active ? asset.key : '', _maxSweepAmount: active ? amtStr : '' };
    Object.assign(st.send, record);
    return record;
  }

  // 钱包级 Gas 计划（实时缓存 TTL + 链默认 buffer）在 Domain 里派生 walletKey。
  function resolveEffectiveSendGasPlan(wallet, asset) {
    const st = getState();
    const contracts = getContracts();
    return sendDomainFn('resolveWalletSendGasPlan')({
      asset,
      wallet,
      liveGasCache: st.send && st.send._liveGas,
      buffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {}
    });
  }

  // 实时 Gas 预取：TTL 判定/缓存写入/提示条刷新都在 Domain，网络走 contracts（fetch 只在链层）。
  async function prefetchSendLiveGasAsync(force = false) {
    const st = getState();
    const fn = sendDomainFn('runSendLiveGasPrefetch');
    if (!fn) return null;
    return fn({
      asset: getSelectedSendAsset(),
      wallet: st.getActiveWallet(),
      force,
      deps: {
        contracts: getContracts(),
        readCache: () => (st.send && st.send._liveGas) || null,
        writeCache: (record) => {
          if (!st.send) st.send = {};
          st.send._liveGas = record;
        },
        onUpdated: () => handleSendAmountInput({ preserveMaxSweep: Boolean(st.send._isMaxSweep) })
      }
    });
  }

  function checkChainAddressValid(crypto, net, addr) {
    const fn = sendDomainFn('checkSendRecipientAddress');
    const validateFn = crypto && typeof crypto.validateChainAddress === 'function'
      ? (network, address) => crypto.validateChainAddress(network, address)
      : null;
    if (fn) {
      const res = fn({ address: addr, detectNetwork: () => net, validateAddress: validateFn, t });
      return { valid: Boolean(res.valid), error: res.error || '' };
    }
    if (!net) return { valid: false, error: t('无法识别地址格式，请核对', 'Unrecognized address format') };
    if (!validateFn) return { valid: true, error: '' };
    const legacy = validateFn(net, addr);
    return legacy && typeof legacy === 'object' ? { valid: Boolean(legacy.valid), error: legacy.error || '' } : { valid: Boolean(legacy), error: '' };
  }

  // 切币种：选项先落到面板，再按 Domain 计划做「金额/Max/回执/旧报价」四清。
  function handleSendAssetChange(symbol) {
    const sym = String(symbol !== undefined && symbol !== null ? symbol : ($('send-asset-select')?.value || '')).toUpperCase();
    if (!sym) return;
    pushSendFormVm({ symbol: sym });
    populateSendSourceSelect(sym);
    const domain = requireSendDomain('planSendAssetChange');
    const change = domain ? domain.planSendAssetChange({ asset: getSelectedSendAsset(), evmChainKeys: EVM_CHAIN_KEYS }) : { targetEvmChain: '' };
    resetSendCrossQuoteState();
    if (change.clearMaxSweep) clearSendMaxSweepState(getState());
    // 切换币种/来源链必须清空金额：不做 activeElement 保护，避免输入框聚焦时残留旧金额。
    if (change.clearAmount) clearSendField('send-amount-input', 'amount');
    if (change.clearReceipt && typeof resetSendTxReceipt === 'function') resetSendTxReceipt();
    if (change.targetEvmChain) _sendTargetEvmChain = change.targetEvmChain;
    updateSendAvailabilityUI();
    handleSendRecipientInput();
    handleSendAmountInput();
  }

  function getSelectedSendAsset() {
    // 浏览器里选中项来自面板视图模型（零 DOM 回读）；Node 旧单测/未开 sheet 才回退读 select。
    const sym = String(_sendFormVm.symbol || ($('send-asset-select')?.value || '')).toUpperCase();
    const srcKey = _sendFormVm.sourceKey || ($('send-source-select')?.value || '');
    const allEntries = getSendSourceEntriesForWallet(getState().getActiveWallet());
    return allEntries.find((e) => e.key === srcKey) || allEntries.find((e) => e.symbolKey === sym) || allEntries[0] || null;
  }

  function getSendSourceAvailable() {
    const wallet = getState().getActiveWallet();
    const asset = getSelectedSendAsset();
    if (!wallet || !asset) return null;
    return getWalletNativeBalanceForToken(wallet, asset.blockchain, asset.symbol, asset.contractAddress);
  }

  // 来源链/币种切换后必须清空金额（含 Max 快照），不允许聚焦中残留；同时刷新可用余额与面板按钮态。
  function updateSendAvailabilityUI(sourceKey) {
    if (sourceKey !== undefined && sourceKey !== null) pushSendFormVm({ sourceKey: String(sourceKey) });
    clearSendMaxSweepState(getState());
    clearSendField('send-amount-input', 'amount');
    const wallet = getState().getActiveWallet();
    const asset = getSelectedSendAsset();
    const avail = getSendSourceAvailable();
    pushSendPanelProps('send-available-bal', { text: asset ? `${formatBal(avail, 6)} ${asset.symbol}` : '' });
    // 确认按钮的余额拦截用「扣 Gas 预留后的可用余额」，与执行前 planSendSubmission 同一口径。
    const fn = sendDomainFn('buildSendAvailabilityView');
    const view = fn && asset && wallet
      ? fn({ asset, avail, gasPlan: resolveEffectiveSendGasPlan(wallet, asset), fromBaseUnits: getSendFromBaseUnits(), formatBalance: (v) => formatBal(v, 4) })
      : { available: avail, availableEffective: null, availableText: '--' };
    pushSendFormVm({ available: view.available, availableEffective: view.availableEffective, availableText: view.availableText });
    if (asset && isNativeSendAsset(asset)) prefetchSendLiveGasAsync(false).catch(() => {});
    handleSendAmountInput();
  }

  // Gas 预留提示条：容器可见性仍由本分片切换，正文由 Preact 渲染。
  function hideSendGasFix() {
    $('send-gas-fix-banner')?.classList.add('hidden');
    pushSendPanelProps('send-gas-fix-text', { text: '' });
  }

  function handleSendAmountInput(opts = {}) {
    updateSendRoutePreview();
    const st = getState();
    const wallet = st.getActiveWallet();
    const asset = getSelectedSendAsset();
    const amtStr = opts && opts.value !== undefined ? String(opts.value) : readSendFieldText('amount', 'send-amount-input');
    setSendFieldState('amount', amtStr);
    if (!(opts && opts.preserveMaxSweep)) clearSendMaxSweepState(st);
    const fn = sendDomainFn('evaluateSendAmountHintView');
    const hint = fn && wallet && asset
      ? fn({
        asset,
        amountStr: amtStr,
        avail: getSendSourceAvailable(),
        gasPlan: resolveEffectiveSendGasPlan(wallet, asset),
        fromBaseUnits: getSendFromBaseUnits(),
        contracts: getContracts(),
        t,
        formatBalance: (v) => formatBal(v, 6)
      })
      : null;
    $('send-gas-fix-banner')?.classList.toggle('hidden', !(hint && hint.showFix));
    pushSendPanelProps('send-gas-fix-text', { text: hint ? hint.text : '' });
    return hint ? hint.feePlan : null;
  }

  function applySendMaxSpendableFix() {
    const feePlan = handleSendAmountInput();
    const maxStr = feePlan && feePlan.maxSpendableStr;
    if (!maxStr || maxStr === '0') return;
    const asset = getSelectedSendAsset();
    setSendFieldValue('send-amount-input', 'amount', maxStr, true);
    if (asset) markSendMaxSweep(asset, maxStr);
    handleSendAmountInput({ preserveMaxSweep: true });
  }

  let _sendMaxSeq = 0;

  // 「全部」按钮：编排（实时 Gas 预取 → 最大可花 → Max 快照）在 Domain，这里注入陈旧判定。
  async function setSendMaxAmount() {
    const wallet = getState().getActiveWallet();
    const asset = getSelectedSendAsset();
    const fn = sendDomainFn('resolveSendMaxAmount');
    if (!asset || !fn) return;
    const maxBtn = $('btn-send-max');
    const seq = ++_sendMaxSeq;
    if (maxBtn) maxBtn.disabled = true;
    try {
      const plan = await fn({
        asset,
        bal: getSendSourceAvailable(),
        deps: buildSendDeps(wallet, asset),
        isStale: () => seq !== _sendMaxSeq || (getSelectedSendAsset() || {}).key !== asset.key
      });
      if (plan.code === 'SEND_BALANCE_SYNCING') {
        showToast(t('余额同步中，请稍候', 'Balance syncing, please wait'));
        return;
      }
      if (!plan.ok) return;
      setSendFieldValue('send-amount-input', 'amount', plan.amountStr, true);
      const sweep = markSendMaxSweep(asset, plan.amountStr, Boolean(plan.amountStr && plan.amountStr !== '0'));
      handleSendAmountInput({ preserveMaxSweep: sweep._isMaxSweep });
    } finally {
      if (maxBtn) maxBtn.disabled = false;
    }
  }

  async function pasteToSendAddress() {
    const text = await navigator.clipboard.readText().catch(() => '');
    if (!text) return showToast(t('请手动粘贴地址', 'Please paste address manually'));
    setSendFieldValue('send-recipient-input', 'recipient', text.trim());
    handleSendRecipientInput();
  }

  function handleSendRecipientInput(value) {
    const crypto = getCrypto();
    const raw = value !== undefined && value !== null ? String(value) : readSendFieldText('recipient', 'send-recipient-input');
    setSendFieldState('recipient', raw);
    // 地址识别 + 逐链校验 + 提示文案的唯一实现在 Domain（sheet.mjs#resolveSendRecipientUi）。
    const fn = sendDomainFn('resolveSendRecipientUi');
    const view = fn
      ? fn({
        address: raw,
        targetEvmChain: _sendTargetEvmChain,
        detectNetwork: (address) => crypto.detectAddressNetwork(address),
        validateAddress: typeof crypto.validateChainAddress === 'function' ? (network, addr) => crypto.validateChainAddress(network, addr) : null,
        chainMeta: (chainKey) => getTokens().getChainMeta(chainKey),
        t
      })
      : { text: '', tone: '', showEvmRow: false };
    pushSendPanelProps('send-detected-net', { text: view.text || '', tone: view.tone || '' });
    $('send-evm-chain-row')?.classList[view.showEvmRow ? 'remove' : 'add']('hidden');
    if (view.showEvmRow) renderSendEvmChainPills();
    updateSendRoutePreview();
  }

  let _sendExecGuard = null;
  function getSendExecutionGuard() {
    if (_sendExecGuard) return _sendExecGuard;
    const fn = sendDomainFn('createSendExecutionGuard');
    if (fn) _sendExecGuard = fn();
    return _sendExecGuard;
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

  function isSendCrossQuoteCached(cacheKey) {
    const fn = sendDomainFn('isSendCrossQuoteFresh');
    if (!fn) return false;
    return Boolean(fn({ cached: _sendCachedCrossQuote, key: cacheKey }) && _sendCachedCrossQuote && _sendCachedCrossQuote.quote && _sendCachedCrossQuote.quote.ok);
  }

  // 执行编排与端口装配都在 Domain（flow.mjs）；这里只给能力（Chain 客户端、UI 副作用、状态读写）。
  // 私钥/签名/提交仍只经 Chains（dispatch 能力 → dispatchOnChainSend → 链适配器）。
  function buildSendDeps(wallet, asset) {
    const st = getState();
    const contracts = getContracts();
    const intents = getIntents();
    const crypto = getCrypto();
    return {
      t, toast: showToast, describeError: describeSendDomainError, friendlyError: toUserFriendlyError,
      shortenAddress: shortenAddr, formatAmount: formatBal, crypto, contracts, intents,
      fromBaseUnits: getSendFromBaseUnits(),
      readRawUnits: () => (asset ? getWalletTokenRawBaseUnits(wallet, asset.blockchain, asset.contractAddress) : null),
      validateAddress: typeof crypto.validateChainAddress === 'function' ? (network, addr) => crypto.validateChainAddress(network, addr) : null,
      resolveDestAsset: ({ symbol, network, assetId, targetChain }) => resolveDestinationAssetForNetwork(symbol, network, assetId, targetChain),
      hasPendingFollowUp: typeof hasPendingSwapFollowUp === 'function' ? hasPendingSwapFollowUp : null,
      resolveGasPlan: () => resolveEffectiveSendGasPlan(wallet, asset),
      readLiveGasCache: () => (st.send && st.send._liveGas) || null,
      prefetchLiveGas: (force) => prefetchSendLiveGasAsync(force),
      // 实时 Gas 自动微调：金额下调后必须同步 State/DOM 与 Max 快照，再刷新提示条。
      applyAmount: (amountStr) => {
        setSendFieldValue('send-amount-input', 'amount', amountStr, true);
        markSendMaxSweep(asset, amountStr);
        handleSendAmountInput({ preserveMaxSweep: true });
      },
      refreshAmountHint: () => handleSendAmountInput(),
      quoteCrossChain: async ({ amountText, dry, destAsset, recipient }) => {
        const plan = planSendCrossQuote(asset, destAsset, amountText, recipient, wallet, dry);
        if (!plan) return { plan: null, quote: null };
        const quote = dry && isSendCrossQuoteCached(plan.key) ? _sendCachedCrossQuote.quote : await intents.quoteIntentSwapOrWithdraw(plan.request);
        return { plan, quote };
      },
      resolveQuoteOutHuman: (quote, destAsset) => quote && (quote.amountOutFormatted
        || intents.fromBaseUnits(String(quote.amountOut || '0'), (destAsset && destAsset.decimals) ?? 8)),
      buildPreviewPlan: (args) => (typeof buildSendTxFlowPlan === 'function' ? buildSendTxFlowPlan(args) : null),
      confirmPreview: (previewConfig) => (typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync(previewConfig) : true),
      authorize: (reason) => verifySecurityAuthAsync(wallet, reason),
      closeTxFlow: (onlyIfOpen) => (typeof closeTxFlowModal === 'function' && (!onlyIfOpen || $('sheet-tx-flow')?.classList.contains('open')) ? closeTxFlowModal() : null),
      startStepper: (title, steps) => (typeof createTxStepperController === 'function' ? createTxStepperController(title, steps) : null),
      ensureEthers: () => (typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded() : null),
      ensureSigningKeys: () => (typeof contracts.ensureWalletSigningKeysAsync === 'function' ? contracts.ensureWalletSigningKeysAsync(wallet) : null),
      dispatch: (args) => dispatchOnChainSend({ contracts, ...args }),
      applyOptimisticSpend: (chain, netAmount, fee, txHash) => applyOptimisticChainSpend(wallet, chain, netAmount, fee, txHash),
      recordActivity: (item) => recordWalletActivity(wallet, item),
      submitDepositHash: (payload) => intents.submitExternalDepositTxHash(payload).catch(() => {}),
      applyOrder: (order) => {
        st.swap.activeOrder = order;
        if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(order);
        renderSwapOrderCard();
        startOrderStatusPolling();
      },
      showReceipt: (payload) => (typeof renderSendTxReceipt === 'function' ? renderSendTxReceipt(payload) : closeAllSheets()),
      resetForm: () => resetSendFormAfterSuccess(st),
      refreshBalances: () => refreshAllBalancesAsync(false),
      setBusy: (busy) => pushSendFormVm({ busy: Boolean(busy) }),
      guard: getSendExecutionGuard()
    };
  }

  async function executeUnifiedSend() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const asset = getSelectedSendAsset();
    const fn = sendDomainFn('runUnifiedSendFlow');
    if (!fn) return showToast(t('余额或参数校验未通过', 'Balance or validation check failed'));
    if (!wallet || !asset) return;
    const amountText = readSendFieldText('amount', 'send-amount-input');
    await fn({
      input: {
        wallet, asset,
        recipientText: readSendFieldText('recipient', 'send-recipient-input'),
        amountText,
        avail: getSendSourceAvailable(),
        isMaxSweep: isSendMaxSweepActive(st, asset, amountText),
        liveGasCache: (st.send && st.send._liveGas) || null,
        pendingOrder: st.swap && st.swap.activeOrder,
        walletId: wallet.id || wallet.nearNamedAccount || '',
        evmChainKeys: EVM_CHAIN_KEYS,
        targetEvmChain: _sendTargetEvmChain,
        oneClickSupported: isOneClickAsset(asset, asset.blockchain)
      },
      ports: sendDomainFn('buildSendFlowPorts')({ wallet, asset, deps: buildSendDeps(wallet, asset) })
    });
  }

  // 跨链路由摘要（#send-route-preview）由 Preact SendFeeSummaryPanel 独占渲染；
  // 缺框架的宿主（旧 bundle / 未挂载 App）才写纯文本兜底，二者永不同时生效。
  function showSendRouteSummary(props, fallbackText) {
    if (pushSendPanelProps('send-route-preview', props)) return;
    const previewEl = $('send-route-preview');
    if (previewEl) previewEl.textContent = fallbackText || '';
  }
