  // ==================== Unified Send Sheet (100% Real On-Chain Balances) ====================

  const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
  let _sendTargetEvmChain = 'eth';

  // C2-SEND-FORM：输入校验、余额/Gas 前置判定、签名前 Gas 校准、执行守卫与编排的纯逻辑在
  // src/domain/send/*。字段区（币种/来源/收款人/数量/可用余额/Gas 提示条/确认按钮）由
  // src/app/components/SendFormPanel.jsx 独占渲染（Preact 单一 owner，旧层零 innerHTML、零按钮
  // textContent/disabled 直写）。本分片只留事件、输入框值同步与依赖注入；桥接缺失时显式留痕。
  let _sendDomainCache;
  let _sendDomainWarned = false;
  function getSendDomainModule() {
    if (_sendDomainCache !== undefined) return _sendDomainCache;
    const bridge = typeof globalThis !== 'undefined' ? globalThis.NearCAExecution : null;
    if (bridge && bridge.send && typeof bridge.send.evaluateSendPreflight === 'function') {
      return (_sendDomainCache = bridge.send);
    }
    const merged = {};
    ['./input', './preflight', './gas-reconcile', './execute', './preview', './route', './cross-quote', './receipt', './send-asset', './submission', './errors', './activity', './route-preview', './sheet']
      .forEach((name) => { const mod = safeRequire(`./domain/send/${name}.mjs`); if (mod) Object.assign(merged, mod); });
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

  const getSendFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
  function pushSendPanelProps(slotId, props) {
    const fw = getSendFw();
    if (!fw || typeof fw.setPanelProps !== 'function') return false;
    fw.setPanelProps(slotId, props);
    return true;
  }

  // 表单视图模型：面板只读 'send-form' 这一份 props。旧层只推原始输入（选项/选中项/余额/金额/发送中），
  // 文案与按钮可用性由面板 `resolveSendConfirmView` 计算；输入框值仍由本层写回（不受控输入，渲染不回读 DOM）。
  let _sendFormVm = {};
  function pushSendFormVm(patch = {}, replace = false) {
    _sendFormVm = replace ? { ...patch } : { ..._sendFormVm, ...patch };
    pushSendPanelProps('send-form', _sendFormVm);
    return _sendFormVm;
  }

  // 表单双清红线：State 与 DOM 必须同时清空/写入（切币种、切来源链、关闭、Max、Gas 微调都走这里）。
  function setSendFieldState(field, value) {
    const st = getState();
    if (!st.send || typeof st.send !== 'object') st.send = {};
    st.send[field] = String(value === undefined || value === null ? '' : value);
  }
  function setSendFieldValue(id, field, value, skipFocused = false) {
    const text = String(value === undefined || value === null ? '' : value);
    const el = $(id);
    if (el && (!skipFocused || typeof document === 'undefined' || document.activeElement !== el)) el.value = text;
    setSendFieldState(field, text);
    return text;
  }
  function clearSendField(id, field) {
    if (typeof resetFormFields === 'function') resetFormFields([id]);
    else {
      const el = $(id);
      if (el) el.value = '';
    }
    setSendFieldState(field, '');
  }

  // 稳定错误码 → 用户文案（唯一实现在 Domain；i18n 与金额格式化由本层注入）。
  function describeSendDomainError(res) {
    const domain = requireSendDomain('describeSendFailure');
    if (!domain) return '';
    return domain.describeSendFailure(res, {
      t,
      formatBalance: (v) => formatBal(v, 4),
      formatGas: (v) => formatBal(v, 6)
    });
  }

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
    const groups = buildAllOnChainAssetGroups(wallet || getState().getActiveWallet());
    const domain = requireSendDomain('buildSendSourceEntries');
    if (!domain) return [];
    return domain.buildSendSourceEntries({
      groups,
      resolveChainMeta: (blockchain) => tokens.getChainMeta(blockchain),
      shortenAddress: (address, head, tail) => shortenAddr(address, head, tail)
    });
  }

  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) {
    const fw = getSendFw();
    if (!wallet || !fw || typeof fw.resolveWalletNativeBalanceForToken !== 'function') return null;
    const st = getState();
    return fw.resolveWalletNativeBalanceForToken(
      wallet,
      blockchain,
      symbol,
      contractAddress,
      (w, bc, addr) => st.getWalletErc20Balance(w, bc, addr)
    );
  }

  // 来源链选项（含余额文本）仍按 Domain 规则选择，面板只渲染 vdom 与选中态。
  function populateSendSourceSelect(symbolKey, preferredChainKey = '', preferredAssetId = '') {
    const wallet = getState().getActiveWallet();
    if (!wallet) return;
    const domain = requireSendDomain('selectSendSourceEntry');
    if (!domain) return;
    const entries = getSendSourceEntriesForWallet(wallet);
    const { matching, chosen } = domain.selectSendSourceEntry(entries, { symbolKey, preferredAssetId, preferredChainKey });
    pushSendFormVm({
      symbol: String(symbolKey || ''),
      sourceKey: chosen ? chosen.key : '',
      sourceOptions: matching.map((e) => {
        const balStr = e.balance !== null && e.balance !== undefined ? ` (${formatBal(e.balance, 4)} ${e.symbol})` : '';
        return { key: e.key, label: `${e.chainLabel}${balStr}` };
      })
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

  function openSendSheet(opts = {}) {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    bindSendLanguageRefresh();
    const allEntries = getSendSourceEntriesForWallet(wallet);
    const domain = requireSendDomain('buildSendSheetPlan');
    if (!domain) return;
    const sheetPlan = domain.buildSendSheetPlan({
      entries: allEntries,
      opts,
      defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
      evmChainKeys: EVM_CHAIN_KEYS
    });
    // 重新打开 = 全新表单：选项、选中项、余额、金额、发送中标记一次性替换，杜绝上次残留。
    pushSendFormVm({ symbolOptions: sheetPlan.symbolOptions, busy: false, amount: '', available: null, availableEffective: null, availableText: '' }, true);
    populateSendSourceSelect(sheetPlan.initialSymbol, opts.chainKey || '', opts.assetId || '');
    _sendTargetEvmChain = sheetPlan.targetEvmChain;
    $('send-evm-chain-row')?.classList.add('hidden');

    // 收款人随重开一起重置（State + DOM 双写；输入中不抢焦点）。
    setSendFieldValue('send-recipient-input', 'recipient', opts.recipient || '', true);
    clearSendMaxSweepState(st);
    pushSendPanelProps('send-detected-net', { text: '', tone: '' });
    $('send-route-preview')?.classList.add('hidden');
    if (typeof resetSendTxReceipt === 'function') resetSendTxReceipt();
    hideSendGasFix();
    if (_sendCrossQuoteTimer) {
      clearTimeout(_sendCrossQuoteTimer);
      _sendCrossQuoteTimer = null;
    }
    ++_sendCrossQuoteSeq;
    _sendCrossQuoteWarn = null;
    _sendCachedCrossQuote = null;

    updateSendAvailabilityUI();
    if (opts.recipient) handleSendRecipientInput();
    openSheet('sheet-send');
  }

  function isNativeSendAsset(asset) {
    const fw = getSendFw();
    return Boolean(fw && typeof fw.isNativeSendAsset === 'function' && fw.isNativeSendAsset(asset));
  }

  const sendDec = (a, fb = 8) => {
    const fw = getSendFw();
    return fw && typeof fw.resolveSendDecimals === 'function' ? fw.resolveSendDecimals(a, fb) : (a?.decimals ?? fb);
  };

  function clearSendMaxSweepState(st) {
    if (!st || !st.send || typeof st.send !== 'object') return;
    const domain = getSendDomainModule();
    const cleared = domain && typeof domain.buildSendMaxSweepRecord === 'function'
      ? domain.buildSendMaxSweepRecord({ active: false })
      : { _isMaxSweep: false, _maxSweepKey: '', _maxSweepAmount: '' };
    Object.assign(st.send, cleared);
  }

  // 提交成功后一次性清空 State 与 DOM（严禁跨币种/跨弹窗残留金额与收款人）。
  function resetSendFormAfterSuccess(st) {
    clearSendField('send-amount-input', 'amount');
    clearSendField('send-recipient-input', 'recipient');
    pushSendFormVm({ amount: '', busy: false });
    clearSendMaxSweepState(st);
    _sendCachedCrossQuote = null;
    _sendCrossQuoteWarn = null;
    ++_sendCrossQuoteSeq;
    const domain = getSendDomainModule();
    const fields = domain && typeof domain.buildSendFormResetPlan === 'function'
      ? domain.buildSendFormResetPlan().stateFields
      : ['recipient', 'amount', 'quote'];
    if (st.send && typeof st.send === 'object') {
      fields.forEach((f) => { st.send[f] = f === 'quote' ? null : ''; });
    }
  }

  function markSendMaxSweep(asset, amtStr, active = true) {
    const st = getState();
    if (!st.send) st.send = {};
    const domain = getSendDomainModule();
    const record = domain && typeof domain.buildSendMaxSweepRecord === 'function'
      ? domain.buildSendMaxSweepRecord({ asset, amountStr: amtStr, active })
      : { _isMaxSweep: Boolean(active && amtStr && amtStr !== '0'), _maxSweepKey: active ? asset.key : '', _maxSweepAmount: active ? amtStr : '' };
    Object.assign(st.send, record);
    return record;
  }

  function isSendMaxSweepActive(st, asset, amtStr) {
    const fw = getSendFw();
    return Boolean(fw && typeof fw.isSendMaxSweepActive === 'function' && fw.isSendMaxSweepActive(st && st.send, asset, amtStr));
  }

  function resolveEffectiveSendGasPlan(wallet, asset) {
    const st = getState();
    const contracts = getContracts();
    const fw = getSendFw();
    if (!fw || typeof fw.resolveSendGasPlan !== 'function') {
      return { isNative: false, gasBuffer: null, exactFeeBaseUnits: null, liveGas: null };
    }
    const walletKey = wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none';
    return fw.resolveSendGasPlan({
      asset,
      walletKey,
      liveGasCache: st.send && st.send._liveGas,
      buffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {}
    });
  }

  function resolveSendEffectiveAvail(avail, gasPlan, asset) {
    const domain = getSendDomainModule();
    const contracts = getContracts();
    const fromBaseUnits = contracts && typeof contracts.fromBaseUnits === 'function'
      ? (raw, dec) => contracts.fromBaseUnits(raw, dec)
      : null;
    if (domain && typeof domain.resolveEffectiveSendBalance === 'function') {
      return domain.resolveEffectiveSendBalance({ gasPlan, avail, fromBaseUnits, decimals: sendDec(asset, 18) });
    }
    return { effectiveAvail: avail === null || avail === undefined ? 0 : Number(avail), rawUnits: null };
  }

  async function prefetchSendLiveGasAsync(force = false) {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    const asset = getSelectedSendAsset();
    if (!wallet || !asset || !contracts || typeof contracts.estimateLiveNativeGasAsync !== 'function') return null;
    if (!isNativeSendAsset(asset)) return null;

    const chain = String(asset.blockchain || '').toLowerCase();
    const walletKey = wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default';
    const cacheKey = `${walletKey}:${chain}:transfer`;
    const fresh = resolveEffectiveSendGasPlan(wallet, asset).liveGas;
    if (!force && fresh) return fresh;

    const res = await contracts.estimateLiveNativeGasAsync({ wallet, chain, kind: 'transfer' }).catch(() => null);
    if (res) {
      if (!st.send) st.send = {};
      st.send._liveGas = { key: cacheKey, ts: Date.now(), data: res };
      handleSendAmountInput({ preserveMaxSweep: Boolean(st.send._isMaxSweep) });
    }
    return res;
  }

  async function reconcileSendLiveGasBeforeSignAsync({ wallet, asset, avail, rawAmtStr, forceRefresh = false } = {}) {
    const st = getState();
    const contracts = getContracts();
    const amtStr = String(rawAmtStr || '');
    const domain = requireSendDomain('reconcileSendLiveGasBeforeSign');
    if (!domain || !wallet || !asset) {
      return { ok: true, trimmed: false, amtStr, amt: Number(amtStr || 0), gasPlan: resolveEffectiveSendGasPlan(wallet, asset), gasBuffer: null, gasMeta: {}, effectiveAvail: avail ?? 0, rawUnits: null, code: '' };
    }
    const walletKey = wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default';
    const result = await domain.reconcileSendLiveGasBeforeSign({
      asset,
      amountStr: amtStr,
      avail,
      gasPlan: resolveEffectiveSendGasPlan(wallet, asset),
      isMaxSweep: isSendMaxSweepActive(st, asset, amtStr),
      forceRefresh,
      liveDecimals: sendDec(asset, 18),
      ports: {
        walletKey,
        readLiveGasCache: () => (st.send && st.send._liveGas) || null,
        prefetchLiveGas: (force) => prefetchSendLiveGasAsync(force),
        resolveGasPlan: () => resolveEffectiveSendGasPlan(wallet, asset),
        fromBaseUnits: contracts && typeof contracts.fromBaseUnits === 'function' ? (raw, dec) => contracts.fromBaseUnits(raw, dec) : null,
        resolveFeePlan: (args) => resolveNativeFeeDeductPlan({
          wallet,
          chain: asset.blockchain,
          amount: args.amount,
          avail: args.avail,
          isNative: true,
          gasBuffer: args.gasBuffer,
          decimals: sendDec(asset, 6),
          rawBaseUnits: args.rawBaseUnits,
          exactFeeBaseUnits: args.exactFeeBaseUnits
        })
      }
    });
    // 非 Max 手动输入遇到 Gas 不足：沿旧行为立即刷新 Gas 提示条。
    if (!result.ok && result.code === 'SEND_GAS_INSUFFICIENT') handleSendAmountInput();
    if (!result.ok) return { ...result, error: describeSendDomainError(result) };
    if (result.trimmed && result.applyAmountStr) {
      setSendFieldValue('send-amount-input', 'amount', result.applyAmountStr, true);
      markSendMaxSweep(asset, result.applyAmountStr);
      handleSendAmountInput({ preserveMaxSweep: true });
      result.toastMsg = t(
        `Gas 略有上涨，已自动将发送数量微调为 ${result.applyAmountStr} ${asset.symbol}`,
        `Gas increased slightly; auto-adjusted amount to ${result.applyAmountStr} ${asset.symbol}`
      );
    }
    return result;
  }

  // 签名前实时 Gas 校准 + Solana 免租校验（签名前后各一次，顺序与口径只写一份）。
  async function resolveSendLiveGasForSign(domain, { wallet, asset, avail, rawAmtStr, isNative }) {
    const gas = await reconcileSendLiveGasBeforeSignAsync({ wallet, asset, avail, rawAmtStr });
    if (!gas.ok) return { ok: false, error: gas.error || '' };
    const rent = typeof domain.checkSolRentExemption === 'function'
      ? domain.checkSolRentExemption({ chain: asset.blockchain, isNative, available: gas.effectiveAvail, amount: gas.amt, gasBuffer: gas.gasBuf })
      : { ok: true };
    return rent.ok ? { ok: true, gas } : { ok: false, error: describeSendDomainError(rent) };
  }

  function checkChainAddressValid(crypto, net, addr) {
    const domain = getSendDomainModule();
    const validateFn = crypto && typeof crypto.validateChainAddress === 'function'
      ? (network, address) => crypto.validateChainAddress(network, address)
      : null;
    if (domain && typeof domain.validateSendRecipient === 'function') {
      const res = domain.validateSendRecipient({ address: addr, detectNetwork: () => net, validateAddress: validateFn });
      const error = res.code === 'SEND_RECIPIENT_UNRECOGNIZED'
        ? t('无法识别地址格式，请核对', 'Unrecognized address format')
        : (res.code === 'SEND_RECIPIENT_INVALID' ? (res.detail || t('地址校验和无效，请仔细核对大小写或字符', 'Address checksum invalid, please verify')) : '');
      return { valid: Boolean(res.ok), error };
    }
    if (!net) return { valid: false, error: t('无法识别地址格式，请核对', 'Unrecognized address format') };
    if (!validateFn) return { valid: true, error: '' };
    const legacy = validateFn(net, addr);
    if (legacy && typeof legacy === 'object') return { valid: Boolean(legacy.valid), error: legacy.error || '' };
    return { valid: Boolean(legacy), error: '' };
  }

  // 切币种：选项先落到面板，再按 Domain 计划做「金额/Max/回执/旧报价」四清。
  function handleSendAssetChange(symbol) {
    const sym = String(symbol !== undefined && symbol !== null ? symbol : ($('send-asset-select')?.value || '')).toUpperCase();
    if (!sym) return;
    pushSendFormVm({ symbol: sym });
    populateSendSourceSelect(sym);
    const asset = getSelectedSendAsset();
    const domain = requireSendDomain('planSendAssetChange');
    const change = domain ? domain.planSendAssetChange({ asset, evmChainKeys: EVM_CHAIN_KEYS }) : { targetEvmChain: '' };
    if (_sendCrossQuoteTimer) {
      clearTimeout(_sendCrossQuoteTimer);
      _sendCrossQuoteTimer = null;
    }
    ++_sendCrossQuoteSeq;
    _sendCrossQuoteWarn = null;
    if (change.clearCrossQuote) _sendCachedCrossQuote = null;
    if (change.clearMaxSweep) clearSendMaxSweepState(getState());
    // 切换币种/来源链必须清空金额：不做 activeElement 保护，避免输入框聚焦时残留旧金额。
    if (change.clearAmount) clearSendField('send-amount-input', 'amount');
    if (change.clearReceipt && typeof resetSendTxReceipt === 'function') resetSendTxReceipt();
    updateSendAvailabilityUI();
    if (change.targetEvmChain) _sendTargetEvmChain = change.targetEvmChain;
    handleSendRecipientInput();
    handleSendAmountInput();
  }

  function getSelectedSendAsset() {
    const wallet = getState().getActiveWallet();
    // 浏览器里选中项来自面板视图模型（零 DOM 回读）；Node 旧单测/旧 bundle 才回退读 select。
    const sym = String(_sendFormVm.symbol || ($('send-asset-select')?.value || '')).toUpperCase();
    const srcKey = _sendFormVm.sourceKey || ($('send-source-select')?.value || '');
    const allEntries = getSendSourceEntriesForWallet(wallet);
    return allEntries.find((e) => e.key === srcKey)
      || allEntries.find((e) => e.symbolKey === sym)
      || allEntries[0]
      || null;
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
    const effectiveAvail = asset && wallet
      ? resolveSendEffectiveAvail(avail, resolveEffectiveSendGasPlan(wallet, asset), asset).effectiveAvail
      : null;
    pushSendFormVm({ available: avail, availableEffective: effectiveAvail, availableText: formatBal(effectiveAvail, 4) });
    if (asset && isNativeSendAsset(asset)) {
      prefetchSendLiveGasAsync(false).catch(() => {});
    }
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
    const amtStr = opts && opts.value !== undefined ? String(opts.value) : ($('send-amount-input')?.value || '');
    if (opts && opts.value !== undefined) setSendFieldState('amount', amtStr);
    pushSendFormVm({ amount: amtStr });
    if (!(opts && opts.preserveMaxSweep)) clearSendMaxSweepState(st);
    const fixBanner = $('send-gas-fix-banner');
    if (!fixBanner || !wallet || !asset) {
      if (fixBanner) fixBanner.classList.add('hidden');
      pushSendPanelProps('send-gas-fix-text', { text: '' });
      return null;
    }
    const amt = Number(amtStr || 0);
    if (!Number.isFinite(amt) || amt <= 0 || !isNativeSendAsset(asset)) {
      hideSendGasFix();
      return null;
    }
    const avail = getSendSourceAvailable();
    const gasPlan = resolveEffectiveSendGasPlan(wallet, asset);
    const { effectiveAvail, rawUnits } = resolveSendEffectiveAvail(avail, gasPlan, asset);
    const domain = requireSendDomain('evaluateSendAmountHint');
    if (!domain || typeof domain.evaluateSendAmountHint !== 'function') {
      hideSendGasFix();
      return null;
    }
    const { feePlan, showFix, gasReserve, gasSymbol, maxSpendableStr } = domain.evaluateSendAmountHint({
      asset,
      amount: amt,
      balance: effectiveAvail,
      gasBuffer: gasPlan.gasBuffer,
      decimals: sendDec(asset, 6),
      rawBaseUnits: rawUnits,
      exactFeeBaseUnits: gasPlan.exactFeeBaseUnits,
      contracts: getContracts()
    });
    fixBanner.classList.toggle('hidden', !showFix);
    pushSendPanelProps('send-gas-fix-text', {
      text: showFix
        ? (typeof domain.formatSendGasFixText === 'function'
          ? domain.formatSendGasFixText({ gasReserve, gasSymbol, maxSpendableStr, symbol: asset.symbol, t, formatBalance: (v) => formatBal(v, 6) })
          : '')
        : ''
    });
    return feePlan;
  }

  function applySendMaxSpendableFix() {
    const asset = getSelectedSendAsset();
    const feePlan = handleSendAmountInput();
    if (!feePlan || !feePlan.maxSpendableStr || feePlan.maxSpendableStr === '0') return;
    setSendFieldValue('send-amount-input', 'amount', feePlan.maxSpendableStr, true);
    if (asset) markSendMaxSweep(asset, feePlan.maxSpendableStr);
    $('send-gas-fix-banner')?.classList.add('hidden');
    handleSendAmountInput({ preserveMaxSweep: true });
  }

  let _sendMaxSeq = 0;

  async function setSendMaxAmount() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const asset = getSelectedSendAsset();
    const bal = getSendSourceAvailable();
    const inp = $('send-amount-input');
    if (!inp || !asset) return;
    if (bal === null || bal === undefined) {
      showToast(t('余额同步中，请稍候', 'Balance syncing, please wait'));
      return;
    }
    if (bal <= 0) return;
    const maxSeq = ++_sendMaxSeq;

    if (!isNativeSendAsset(asset)) {
      const rawUnits = getWalletTokenRawBaseUnits(wallet, asset.blockchain, asset.contractAddress);
      const maxStr = formatMaxDecimalString(bal, asset.decimals ?? 6, rawUnits);
      setSendFieldValue('send-amount-input', 'amount', maxStr, true);
      markSendMaxSweep(asset, maxStr);
      handleSendAmountInput({ preserveMaxSweep: true });
      return;
    }

    const maxBtn = $('btn-send-max');
    if (maxBtn) maxBtn.disabled = true;
    const startKey = asset.key;
    try {
      const liveGas = await prefetchSendLiveGasAsync(false).catch(() => null);
      const curAsset = getSelectedSendAsset();
      if (maxSeq !== _sendMaxSeq || !curAsset || curAsset.key !== startKey) return;

      const gasPlan = resolveEffectiveSendGasPlan(wallet, curAsset);
      const activePlan = gasPlan.liveGas ? gasPlan : { liveGas: liveGas || null };
      const { effectiveAvail: effectiveBal, rawUnits } = resolveSendEffectiveAvail(bal, activePlan, curAsset);
      const maxInfo = computeExactMaxSpendable({
        balance: effectiveBal,
        rawBaseUnits: rawUnits,
        decimals: sendDec(curAsset, 6),
        isNative: true,
        gasReserve: gasPlan.gasBuffer || 0,
        exactFeeBaseUnits: gasPlan.exactFeeBaseUnits
      });
      const nextVal = maxInfo.maxAmountStr || '0';
      setSendFieldValue('send-amount-input', 'amount', nextVal, true);
      const sweep = markSendMaxSweep(curAsset, nextVal, Boolean(nextVal && nextVal !== '0'));
      handleSendAmountInput({ preserveMaxSweep: sweep._isMaxSweep });
    } finally {
      if (maxBtn) maxBtn.disabled = false;
    }
  }

  async function pasteToSendAddress() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setSendFieldValue('send-recipient-input', 'recipient', text.trim());
        handleSendRecipientInput();
      }
    } catch (_) {
      showToast(t('请手动粘贴地址', 'Please paste address manually'));
    }
  }

  function handleSendRecipientInput(value) {
    const crypto = getCrypto();
    const tokens = getTokens();
    const raw = value !== undefined && value !== null ? String(value) : ($('send-recipient-input')?.value || '');
    const addr = raw.trim();
    if (value !== undefined && value !== null) setSendFieldState('recipient', raw);
    const evmRow = $('send-evm-chain-row');
    if (!addr) {
      pushSendPanelProps('send-detected-net', { text: '', tone: '' });
      if (evmRow) evmRow.classList.add('hidden');
      updateSendRoutePreview();
      return;
    }
    const net = crypto.detectAddressNetwork(addr);
    const addrCheck = checkChainAddressValid(crypto, net, addr);
    const domain = requireSendDomain('buildSendRecipientDetection');
    if (!domain) {
      updateSendRoutePreview();
      return;
    }
    const chainKey = net === 'evm' ? _sendTargetEvmChain : (net || '');
    const view = domain.buildSendRecipientDetection({
      network: net,
      valid: addrCheck.valid,
      errorText: addrCheck.error,
      chainName: chainKey ? tokens.getChainMeta(chainKey).name : '',
      isEvm: net === 'evm',
      t
    });
    pushSendPanelProps('send-detected-net', { text: view.text, tone: view.tone });
    if (view.showEvmRow) {
      if (evmRow) evmRow.classList.remove('hidden');
      renderSendEvmChainPills();
    } else if (evmRow) {
      evmRow.classList.add('hidden');
    }
    updateSendRoutePreview();
  }

  let _sendExecGuard = null;
  function getSendExecutionGuard() {
    if (_sendExecGuard) return _sendExecGuard;
    const domain = getSendDomainModule();
    if (domain && typeof domain.createSendExecutionGuard === 'function') {
      _sendExecGuard = domain.createSendExecutionGuard();
    }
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
    const domain = requireSendDomain('isSendCrossQuoteFresh');
    if (!domain) return false;
    const fresh = domain.isSendCrossQuoteFresh({ cached: _sendCachedCrossQuote, key: cacheKey });
    return Boolean(fresh && _sendCachedCrossQuote && _sendCachedCrossQuote.quote && _sendCachedCrossQuote.quote.ok);
  }

  async function executeUnifiedSend() {
    const st = getState();
    const crypto = getCrypto();
    const intents = getIntents();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    const asset = getSelectedSendAsset();
    if (!asset) return;
    let rawAmtStr = String($('send-amount-input')?.value || '').trim();
    let amountNum = Number(rawAmtStr || 0);

    // 余额同步中绝不发请求；保持空/未同步语义。
    const avail = getSendSourceAvailable();
    if (avail === null || avail === undefined) {
      showToast(t('余额同步中，请稍候重试', 'Balance syncing, please wait'));
      return;
    }
    let gasPlan = resolveEffectiveSendGasPlan(wallet, asset);
    const isNativeGas = gasPlan.isNative;
    let gasBuf = isNativeGas ? gasPlan.gasBuffer : null;
    let gasMeta = (gasPlan.liveGas && gasPlan.liveGas.meta) || {};
    let effectiveAvail = resolveSendEffectiveAvail(avail, isNativeGas ? gasPlan : null, asset).effectiveAvail;

    const sendChainKey = String(asset.blockchain || '').toLowerCase();
    const sendCacheKey = `${wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default'}:${sendChainKey}:transfer`;
    const domain = requireSendDomain('planSendSubmission');
    if (!domain) {
      showToast(t('余额或参数校验未通过', 'Balance or validation check failed'));
      return;
    }
    const deferStaleNativeGasCheck = typeof domain.shouldDeferStaleNativeGasCheck === 'function'
      ? domain.shouldDeferStaleNativeGasCheck({
        isNative: isNativeGas,
        isMaxSweep: isSendMaxSweepActive(st, asset, rawAmtStr),
        liveGas: st.send && st.send._liveGas,
        cacheKey: sendCacheKey
      })
      : false;

    // 收款地址（含多收款人去重）→ 金额精度 → 余额/Gas 预留 → 跨链能力，全部本地判定，零网络。
    const submission = domain.planSendSubmission({
      asset,
      recipient: String($('send-recipient-input')?.value || '').trim(),
      rawAmount: rawAmtStr,
      detectNetwork: (address) => crypto.detectAddressNetwork(address),
      validateAddress: typeof crypto.validateChainAddress === 'function'
        ? (network, address) => crypto.validateChainAddress(network, address)
        : null,
      evmChainKeys: EVM_CHAIN_KEYS,
      targetEvmChain: _sendTargetEvmChain,
      balance: effectiveAvail,
      isNative: isNativeGas,
      gasBuffer: gasBuf,
      nativeGasReserve: !isNativeGas && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(asset.blockchain) : 0,
      nativeBalance: !isNativeGas
        ? (typeof contracts.resolveWalletChainBalance === 'function'
          ? contracts.resolveWalletChainBalance(wallet, asset.blockchain)
          : Number((wallet.nativeBalances && wallet.nativeBalances[asset.blockchain]) ?? 0))
        : null,
      deferStaleGasCheck: deferStaleNativeGasCheck,
      decimals: sendDec(asset, 8),
      pendingOrder: st.swap && st.swap.activeOrder,
      walletId: wallet.id || wallet.nearNamedAccount || '',
      hasPendingFollowUp: typeof hasPendingSwapFollowUp === 'function' ? hasPendingSwapFollowUp : null,
      oneClickSupported: isOneClickAsset(asset, asset.blockchain),
      resolveDestAsset: ({ symbol, network, assetId, targetChain }) => resolveDestinationAssetForNetwork(symbol, network, assetId, targetChain)
    });
    if (!submission.ok) {
      if (submission.code === 'SEND_GAS_INSUFFICIENT') handleSendAmountInput();
      const msg = describeSendDomainError(submission);
      if (msg) showToast(msg);
      return;
    }
    const recipient = submission.recipient;
    rawAmtStr = submission.amount.text;
    amountNum = submission.amount.value;
    const detectedNet = submission.network;
    const isSameChain = submission.route.isSameChain;
    const isEvmOrigin = submission.route.isEvmOrigin;
    const targetEvmChain = submission.route.targetChain;
    const preDestAsset = submission.destAsset;

    // 4) 幂等/重复提交拦截：同一意图在途或刚成功过则直接拒绝
    const guard = getSendExecutionGuard();
    if (guard) {
      const begin = guard.begin({
        walletId: wallet.id || wallet.nearNamedAccount || '',
        chain: sendChainKey,
        assetId: asset.assetId,
        recipient,
        amount: rawAmtStr
      });
      if (!begin.ok) {
        const blocked = describeSendDomainError(begin);
        if (blocked) showToast(blocked);
        return;
      }
    }

    let sendSucceeded = false;
    let sendStepper = null;
    // 按钮的「发送中…」由 Preact 面板按 busy 渲染，旧层不再改 textContent / disabled。
    pushSendFormVm({ busy: true });

    try {
      if (isNativeGas) {
        const preGas = await resolveSendLiveGasForSign(domain, { wallet, asset, avail, rawAmtStr, isNative: isNativeGas });
        if (!preGas.ok) throw new Error(preGas.error);
        ({ gasPlan, gasBuf, gasMeta, effectiveAvail } = preGas.gas);
        if (preGas.gas.trimmed) {
          rawAmtStr = preGas.gas.amtStr;
          amountNum = preGas.gas.amt;
          if (preGas.gas.toastMsg) showToast(preGas.gas.toastMsg);
        }
      }

      let exactAmt = rawAmtStr || amountNum;
      let preQuotedCross = null;
      let authReason = '';

      if (!isSameChain) {
        await contracts.ensureWalletSigningKeysAsync(wallet);
        const preQuotePlan = planSendCrossQuote(asset, preDestAsset, exactAmt, recipient, wallet, true);
        if (!preQuotePlan) throw new Error(t('跨链金额无效，请重新输入', 'Invalid cross-chain amount'));
        preQuotedCross = isSendCrossQuoteCached(preQuotePlan.key)
          ? _sendCachedCrossQuote.quote
          : await intents.quoteIntentSwapOrWithdraw(preQuotePlan.request);
        if (!preQuotedCross.ok) {
          throw new Error(toUserFriendlyError(preQuotedCross.error, '获取跨链转账路由失败，请重试', 'Failed to obtain cross-chain route'));
        }
      }
      const outHuman = preQuotedCross && (preQuotedCross.amountOutFormatted || intents.fromBaseUnits(String(preQuotedCross.amountOut || '0'), (preDestAsset && preDestAsset.decimals) ?? 8));
      authReason = typeof domain.buildSendAuthReason === 'function'
        ? domain.buildSendAuthReason({ isCrossChain: !isSameChain, amountText: exactAmt, asset, destAsset: preDestAsset, outHuman, t, formatAmount: (v, d) => formatBal(v, d) })
        : `${t('确认发送', 'Confirm send')} ${exactAmt} ${asset.symbol}`;

      const sendPlan = typeof buildSendTxFlowPlan === 'function'
        ? buildSendTxFlowPlan({ asset, exactAmt, amountNum, recipient, isSameChain, detectedNet, targetEvmChain, preDestAsset, preQuotedCross, gasPlan })
        : null;
      if (sendPlan && typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(sendPlan.previewConfig))) return;

      if (!(await verifySecurityAuthAsync(wallet, authReason))) {
        if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
        return;
      }
      if (isNativeGas) {
        const postGas = await resolveSendLiveGasForSign(domain, { wallet, asset, avail, rawAmtStr: String(exactAmt), isNative: isNativeGas });
        if (!postGas.ok) {
          if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
          throw new Error(postGas.error);
        }
        ({ gasPlan, gasBuf, gasMeta, effectiveAvail } = postGas.gas);
        if (postGas.gas.trimmed) {
          exactAmt = postGas.gas.amtStr;
          amountNum = postGas.gas.amt;
          if (postGas.gas.toastMsg) showToast(postGas.gas.toastMsg);
        }
      }
      sendStepper = sendPlan && typeof createTxStepperController === 'function'
        ? createTxStepperController(t('正在发送转账', 'Sending Transfer'), sendPlan.steps)
        : null;
      if (sendStepper) sendStepper.setStep(0, 'active');
      if (isEvmOrigin) await ensureEthersLoaded();
      await contracts.ensureWalletSigningKeysAsync(wallet);

      if (!isSameChain) {
        const realQuotePlan = planSendCrossQuote(asset, preDestAsset, exactAmt, recipient, wallet, false);
        if (!realQuotePlan) throw new Error(t('跨链金额无效，请重新输入', 'Invalid cross-chain amount'));
        preQuotedCross = await intents.quoteIntentSwapOrWithdraw(realQuotePlan.request);
        if (!preQuotedCross.ok || !preQuotedCross.depositAddress) {
          throw new Error(toUserFriendlyError(preQuotedCross.error, '获取跨链转账路由失败，请重试', 'Failed to obtain cross-chain route'));
        }
      }

      // Case 1: Same-chain direct on-chain transfer
      if (isSameChain) {
        const sent = await dispatchOnChainSend({ contracts, wallet, asset, isEvmOrigin, isNativeGas, toAddress: recipient, exactAmt, avail: effectiveAvail, gasBuf, gasMeta });
        if (!sent || !sent.txHash) {
          throw new Error(t('暂不支持该代币的同链转账', 'Direct transfer is not supported for this token yet'));
        }
        const isUtxo = asset.blockchain === 'prl' || asset.blockchain === 'btc';
        const activityItem = typeof domain.buildSendActivityItem === 'function'
          ? domain.buildSendActivityItem({ asset, recipient, txHash: sent.txHash, amount: amountNum, fee: sent.fee, netSent: sent.netSent, t, shortenAddress: (address) => shortenAddr(address) })
          : null;
        if (!activityItem) throw new Error('SEND_ACTIVITY_DOMAIN_UNAVAILABLE');
        const netSent = activityItem.amount;
        if (isUtxo) applyOptimisticChainSpend(wallet, asset.blockchain, netSent, activityItem.fee || 0, sent.txHash);
        recordWalletActivity(wallet, activityItem);
        const sentMsg = t('转账已发出', 'Transfer sent');
        if (sendStepper) {
          sendStepper.setStep(0, 'done', { txHash: sent.txHash, chain: asset.blockchain });
          sendStepper.finish(true, { text: sentMsg, doneTitle: t('转账已发出', 'Transfer Sent') });
        }
        if (typeof renderSendTxReceipt === 'function') {
          renderSendTxReceipt({ chain: asset.blockchain, symbol: asset.symbol, amount: netSent, recipient, txHash: sent.txHash, statusText: sentMsg, activityItem });
        } else {
          closeAllSheets();
        }
        resetSendFormAfterSuccess(st);
        sendSucceeded = true;
        showToast(`✅ ${sentMsg}: ${shortenAddr(sent.txHash)}`);
        refreshAllBalancesAsync(false);
        return;
      }

      // Case 2: Cross-chain L1 -> L1 transfer via pre-quoted 1Click ORIGIN_CHAIN -> DESTINATION_CHAIN
      const destAsset = preDestAsset;
      const quote = preQuotedCross;
      const crossSent = await dispatchOnChainSend({ contracts, wallet, asset, isEvmOrigin, isNativeGas, toAddress: quote.depositAddress, exactAmt, avail: effectiveAvail, gasBuf, gasMeta });
      const depositTxHash = (crossSent && crossSent.txHash) || '';
      const depositFeeNum = (crossSent && crossSent.fee !== null && crossSent.fee !== undefined && Number.isFinite(Number(crossSent.fee))) ? Number(crossSent.fee) : null;
      if (depositTxHash && (asset.blockchain === 'prl' || asset.blockchain === 'btc')) {
        applyOptimisticChainSpend(wallet, asset.blockchain, amountNum, depositFeeNum || 0, depositTxHash);
      }

      if (!depositTxHash) {
        throw new Error(t(`暂不支持从 ${String(asset.blockchain || '').toUpperCase()} 发起跨链发送`, `Cross-chain send from ${String(asset.blockchain || '').toUpperCase()} is unavailable`));
      }

      if (sendStepper) {
        sendStepper.setStep(0, 'done', { txHash: depositTxHash, chain: asset.blockchain });
        sendStepper.setStep(1, 'active');
      }
      const nearSenderAccount = wallet.nearNamedAccount || wallet.nearAddress;
      await intents.submitExternalDepositTxHash({
        depositAddress: quote.depositAddress,
        txHash: depositTxHash,
        nearSenderAccount
      }).catch(() => {});

      st.swap.activeOrder = typeof domain.buildCrossChainSendOrder === 'function'
        ? domain.buildCrossChainSendOrder({ wallet, asset, destAsset, quote, depositTxHash })
        : st.swap.activeOrder;
      if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
      renderSwapOrderCard();
      startOrderStatusPolling();

      const crossActivityItem = typeof domain.buildCrossChainSendActivityItem === 'function'
        ? domain.buildCrossChainSendActivityItem({ asset, recipient, txHash: depositTxHash, amount: amountNum, fee: depositFeeNum, t, shortenAddress: (address) => shortenAddr(address) })
        : null;
      if (!crossActivityItem) throw new Error('SEND_ACTIVITY_DOMAIN_UNAVAILABLE');
      recordWalletActivity(wallet, crossActivityItem);
      const crossMsg = t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min');
      if (sendStepper) {
        sendStepper.setStep(1, 'active');
        sendStepper.finish(true, { text: crossMsg, inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
      }
      if (typeof renderSendTxReceipt === 'function') {
        renderSendTxReceipt({ chain: asset.blockchain, symbol: asset.symbol, amount: amountNum, recipient, txHash: depositTxHash, statusText: crossMsg, activityItem: crossActivityItem });
      } else {
        closeAllSheets();
      }
      resetSendFormAfterSuccess(st);
      sendSucceeded = true;
      showToast(`✅ ${crossMsg}: ${shortenAddr(depositTxHash)}`);
      refreshAllBalancesAsync(false);
    } catch (err) {
      const errMsg = toUserFriendlyError(err, '转账失败，请重试', 'Transfer failed. Please try again.');
      if (sendStepper) {
        sendStepper.setStep(0, 'error', { error: errMsg });
        sendStepper.finish(false, errMsg);
      } else if (typeof closeTxFlowModal === 'function' && $('sheet-tx-flow')?.classList.contains('open')) {
        closeTxFlowModal();
      }
      showToast(errMsg);
    } finally {
      if (guard) guard.finish({ ok: sendSucceeded });
      pushSendFormVm({ busy: false });
    }
  }

  // 跨链路由摘要（#send-route-preview）由 Preact SendFeeSummaryPanel 独占渲染；
  // 缺框架的宿主（旧 bundle / 未挂载 App）才写纯文本兜底，二者永不同时生效。
  function showSendRouteSummary(props, fallbackText) {
    if (pushSendPanelProps('send-route-preview', props)) return;
    const previewEl = $('send-route-preview');
    if (previewEl) previewEl.textContent = fallbackText || '';
  }
