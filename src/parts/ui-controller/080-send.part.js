  // ==================== Unified Send Sheet (100% Real On-Chain Balances) ====================

  const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
  let _sendTargetEvmChain = 'eth';

  // C2-SEND-FORM：输入校验、余额/Gas 前置判定、签名前 Gas 校准、执行守卫与编排的纯逻辑在
  // src/domain/send/*（input / preflight / gas-reconcile / execute / preview）。本分片只留 DOM、
  // 事件与依赖注入；桥接缺失（旧 bundle / 未加载 Domain 的宿主）时显式回退并留痕，绝不静默。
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

  // 发送 sheet 视图由 Preact SendSheetPanel 独占：本分片只推视图模型，不写这些节点的 DOM；select/input 的 value 仍同步读写。
  const getSendFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
  function pushSendPanelProps(slotId, props) {
    const fw = getSendFw();
    if (!fw || typeof fw.setPanelProps !== 'function') return false;
    fw.setPanelProps(slotId, props);
    return true;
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

  function resolveSendGasSymbol(chain) {
    const domain = getSendDomainModule();
    if (domain && typeof domain.resolveSendGasSymbol === 'function') return domain.resolveSendGasSymbol(chain);
    const legacyMap = { sol: 'SOL', near: 'NEAR', prl: 'PRL', btc: 'BTC', bsc: 'BNB', pol: 'POL', avax: 'AVAX', hype: 'HYPE', arc: 'USDC' };
    return legacyMap[String(chain || '').toLowerCase()] || 'ETH';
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

  function populateSendSourceSelect(symbolKey, preferredChainKey = '', preferredAssetId = '') {
    const wallet = getState().getActiveWallet();
    const srcSel = $('send-source-select');
    if (!srcSel || !wallet) return;

    const domain = requireSendDomain('selectSendSourceEntry');
    if (!domain) return;
    const entries = getSendSourceEntriesForWallet(wallet);
    const { matching, chosen } = domain.selectSendSourceEntry(entries, { symbolKey, preferredAssetId, preferredChainKey });
    srcSel.innerHTML = matching.map((e) => {
      const balStr = e.balance !== null ? ` (${formatBal(e.balance, 4)} ${e.symbol})` : '';
      return `<option value="${escapeHtml(e.key)}">${escapeHtml(e.chainLabel + balStr)}</option>`;
    }).join('');
    if (chosen) srcSel.value = chosen.key;
  }

  function openSendSheet(opts = {}) {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    const allEntries = getSendSourceEntriesForWallet(wallet);
    const domain = requireSendDomain('buildSendSheetPlan');
    if (!domain) return;
    const sheetPlan = domain.buildSendSheetPlan({
      entries: allEntries,
      opts,
      defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
      evmChainKeys: EVM_CHAIN_KEYS
    });
    const sel = $('send-asset-select');
    if (sel) {
      sel.innerHTML = sheetPlan.symbolOptions.map((sym) => `<option value="${escapeHtml(sym)}">${escapeHtml(sym)}</option>`).join('');
      sel.value = sheetPlan.initialSymbol;
    }

    populateSendSourceSelect(sheetPlan.initialSymbol, opts.chainKey || '', opts.assetId || '');
    _sendTargetEvmChain = sheetPlan.targetEvmChain;
    $('send-evm-chain-row')?.classList.add('hidden');

    const recInp = $('send-recipient-input');
    if (recInp && (typeof document === 'undefined' || document.activeElement !== recInp)) {
      recInp.value = opts.recipient || '';
    }
    const amtInp = $('send-amount-input');
    if (amtInp) {
      amtInp.value = '';
    }
    clearSendMaxSweepState(st);
    pushSendPanelProps('send-detected-net', { text: '', tone: '' });
    $('send-route-preview')?.classList.add('hidden');
    if (typeof resetSendTxReceipt === 'function') resetSendTxReceipt();
    $('send-gas-fix-banner')?.classList.add('hidden');
    if (_sendCrossQuoteTimer) {
      clearTimeout(_sendCrossQuoteTimer);
      _sendCrossQuoteTimer = null;
    }
    ++_sendCrossQuoteSeq;
    _sendCrossQuoteWarn = null;
    _sendCachedCrossQuote = null;
    const confirmBtn = $('btn-confirm-send');
    if (confirmBtn) confirmBtn.disabled = false;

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
    if (typeof resetFormFields === 'function') {
      resetFormFields(['send-amount-input', 'send-recipient-input']);
    } else {
      if ($('send-amount-input')) $('send-amount-input').value = '';
      if ($('send-recipient-input')) $('send-recipient-input').value = '';
    }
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
      const nextInp = $('send-amount-input');
      if (nextInp && (typeof document === 'undefined' || document.activeElement !== nextInp)) {
        nextInp.value = result.applyAmountStr;
      }
      markSendMaxSweep(asset, result.applyAmountStr);
      handleSendAmountInput({ preserveMaxSweep: true });
      result.toastMsg = t(
        `Gas 略有上涨，已自动将发送数量微调为 ${result.applyAmountStr} ${asset.symbol}`,
        `Gas increased slightly; auto-adjusted amount to ${result.applyAmountStr} ${asset.symbol}`
      );
    }
    return result;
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

  function handleSendAssetChange() {
    const sym = ($('send-asset-select')?.value || '').toUpperCase();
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
    const amtInput = $('send-amount-input');
    if (change.clearAmount && amtInput) amtInput.value = '';
    if (change.clearReceipt && typeof resetSendTxReceipt === 'function') resetSendTxReceipt();
    updateSendAvailabilityUI();
    if (change.targetEvmChain) _sendTargetEvmChain = change.targetEvmChain;
    handleSendRecipientInput();
    handleSendAmountInput();
  }

  function getSelectedSendAsset() {
    const wallet = getState().getActiveWallet();
    const sym = ($('send-asset-select')?.value || '').toUpperCase();
    const srcKey = $('send-source-select')?.value || '';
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

  function updateSendAvailabilityUI() {
    // 来源链/币种切换后必须清空金额（含 Max 快照），不允许聚焦中残留。
    clearSendMaxSweepState(getState());
    if (typeof resetFormFields === 'function') {
      resetFormFields(['send-amount-input']);
    } else {
      const amtInpUi = $('send-amount-input');
      if (amtInpUi) amtInpUi.value = '';
    }
    const asset = getSelectedSendAsset();
    const bal = getSendSourceAvailable();
    if (asset) {
      pushSendPanelProps('send-available-bal', { text: `${formatBal(bal, 6)} ${asset.symbol}` });
    }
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
    if (!opts || !opts.preserveMaxSweep) {
      clearSendMaxSweepState(st);
    }
    const fixBanner = $('send-gas-fix-banner');
    if (!fixBanner || !wallet || !asset) {
      if (fixBanner) fixBanner.classList.add('hidden');
      pushSendPanelProps('send-gas-fix-text', { text: '' });
      return null;
    }
    const amt = Number($('send-amount-input')?.value || 0);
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
    const inp = $('send-amount-input');
    if (inp && (typeof document === 'undefined' || document.activeElement !== inp) && feePlan && feePlan.maxSpendableStr && feePlan.maxSpendableStr !== '0') {
      inp.value = feePlan.maxSpendableStr;
      if (asset) markSendMaxSweep(asset, feePlan.maxSpendableStr);
      $('send-gas-fix-banner')?.classList.add('hidden');
      handleSendAmountInput({ preserveMaxSweep: true });
    }
  }

  let _sendMaxSeq = 0;

  async function setSendMaxAmount() {
    const st = getState();
    const contracts = getContracts();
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
      if (typeof document === 'undefined' || document.activeElement !== inp) {
        inp.value = maxStr;
      }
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
      if (inp && (typeof document === 'undefined' || document.activeElement !== inp)) {
        inp.value = nextVal;
      }
      const sweep = markSendMaxSweep(curAsset, nextVal, Boolean(nextVal && nextVal !== '0'));
      handleSendAmountInput({ preserveMaxSweep: sweep._isMaxSweep });
    } finally {
      if (maxBtn) maxBtn.disabled = false;
    }
  }

  async function pasteToSendAddress() {
    try {
      const text = await navigator.clipboard.readText();
      const inp = $('send-recipient-input');
      if (inp && text) {
        inp.value = text.trim();
        handleSendRecipientInput();
      }
    } catch (_) {
      showToast(t('请手动粘贴地址', 'Please paste address manually'));
    }
  }

  function handleSendRecipientInput() {
    const crypto = getCrypto();
    const tokens = getTokens();
    const addr = ($('send-recipient-input')?.value || '').trim();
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
    const btn = $('btn-confirm-send');
    const prevBtnText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('发送中...', 'Sending...');
    }

    try {
      if (isNativeGas) {
        const preGas = await reconcileSendLiveGasBeforeSignAsync({ wallet, asset, avail, rawAmtStr });
        if (!preGas.ok) {
          throw new Error(preGas.error);
        }
        gasPlan = preGas.gasPlan;
        gasBuf = preGas.gasBuf;
        gasMeta = preGas.gasMeta;
        effectiveAvail = preGas.effectiveAvail;
        if (preGas.trimmed) {
          rawAmtStr = preGas.amtStr;
          amountNum = preGas.amt;
          if (preGas.toastMsg) showToast(preGas.toastMsg);
        }
        const rent = typeof domain.checkSolRentExemption === 'function'
          ? domain.checkSolRentExemption({ chain: asset.blockchain, isNative: isNativeGas, available: effectiveAvail, amount: amountNum, gasBuffer: gasBuf })
          : { ok: true };
        if (!rent.ok) throw new Error(describeSendDomainError(rent));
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
        const postGas = await reconcileSendLiveGasBeforeSignAsync({ wallet, asset, avail, rawAmtStr: String(exactAmt) });
        if (!postGas.ok) {
          if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
          throw new Error(postGas.error);
        }
        gasPlan = postGas.gasPlan;
        gasBuf = postGas.gasBuf;
        gasMeta = postGas.gasMeta;
        effectiveAvail = postGas.effectiveAvail;
        if (postGas.trimmed) {
          exactAmt = postGas.amtStr;
          amountNum = postGas.amt;
          if (postGas.toastMsg) showToast(postGas.toastMsg);
        }
        const rent = typeof domain.checkSolRentExemption === 'function'
          ? domain.checkSolRentExemption({ chain: asset.blockchain, isNative: isNativeGas, available: effectiveAvail, amount: amountNum, gasBuffer: gasBuf })
          : { ok: true };
        if (!rent.ok) {
          if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
          throw new Error(describeSendDomainError(rent));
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
      if (btn) {
        btn.disabled = false;
        if (prevBtnText) btn.textContent = prevBtnText;
      }
    }
  }

  // 跨链路由摘要（#send-route-preview）由 Preact SendFeeSummaryPanel 独占渲染；
  // 缺框架的宿主（旧 bundle / 未挂载 App）才写纯文本兜底，二者永不同时生效。
  function showSendRouteSummary(props, fallbackText) {
    if (pushSendPanelProps('send-route-preview', props)) return;
    const previewEl = $('send-route-preview');
    if (previewEl) previewEl.textContent = fallbackText || '';
  }

