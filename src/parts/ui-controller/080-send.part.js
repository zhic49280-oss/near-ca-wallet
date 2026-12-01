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
    ['./input', './preflight', './gas-reconcile', './execute', './preview', './route', './cross-quote', './receipt', './send-asset']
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

  // 稳定错误码 → 用户文案（i18n 只在 UI 层做）。
  function describeSendDomainError(res) {
    const p = (res && res.params) || {};
    const gasSym = p.gasSymbol || resolveSendGasSymbol(p.chain || '');
    switch (res && res.code) {
      case 'SEND_AMOUNT_INVALID':
        return t('请输入大于 0 的转账数量', 'Enter a positive amount');
      case 'SEND_BALANCE_INSUFFICIENT':
        return `${p.symbol || ''} ${t('余额不足', 'balance insufficient')}`;
      case 'SEND_GAS_INSUFFICIENT':
        return `${gasSym} ${t('网络手续费余额不足', 'network fee insufficient')}`;
      case 'SEND_NATIVE_GAS_INSUFFICIENT':
        return `${gasSym} ${t('网络手续费余额不足', 'network fee balance insufficient')} (${Number(p.nativeBalance || 0).toFixed(5)} < ${Number(p.required || 0)})`;
      case 'SEND_SOL_RENT_EXEMPT':
        return t('Solana 账户剩余 SOL 低于免租阈值 (0.000891 SOL)，请点击「全部」或减少发送金额', 'Remaining SOL would fall below rent-exempt minimum (0.000891 SOL). Tap Max or send less.');
      case 'SEND_GAS_SPIKE':
        return String(p.maxSpendableStr || '0') === '0'
          ? t(`当前 ${gasSym} Gas 暴涨（需约 ${formatBal(Number(p.gasReserve || 0), 6)} ${gasSym}），余额已不足支付手续费`, `${gasSym} gas spiked (~${formatBal(Number(p.gasReserve || 0), 6)} ${gasSym}); balance cannot cover fee`)
          : t(`当前 ${gasSym} Gas 突然大幅上涨（需约 ${formatBal(Number(p.gasReserve || 0), 6)} ${gasSym}），已超出自动微调范围，请重新确认金额`, `${gasSym} gas spiked sharply (~${formatBal(Number(p.gasReserve || 0), 6)} ${gasSym}), exceeding safe auto-trim limit. Please re-confirm amount.`);
      case 'SEND_DUPLICATE_SUBMIT':
        return t('该笔转账刚刚已提交，请勿重复发送', 'This transfer was just submitted; please do not resend.');
      case 'SEND_IN_FLIGHT':
        return '';
      default:
        return '';
    }
  }

  function resolveSendGasSymbol(chain) {
    const domain = getSendDomainModule();
    if (domain && typeof domain.resolveSendGasSymbol === 'function') return domain.resolveSendGasSymbol(chain);
    const legacyMap = { sol: 'SOL', near: 'NEAR', prl: 'PRL', btc: 'BTC', bsc: 'BNB', pol: 'POL', avax: 'AVAX', hype: 'HYPE', arc: 'USDC' };
    return legacyMap[String(chain || '').toLowerCase()] || 'ETH';
  }

  function renderSendEvmChainPills() {
    const row = $('send-evm-chain-row');
    const pills = $('send-evm-chain-pills');
    if (!row || !pills) return;
    const tokens = getTokens();
    const choices = EVM_CHAIN_KEYS;
    pills.innerHTML = choices.map((ck) => {
      const meta = tokens.getChainMeta(ck);
      return `<button type="button" class="filter-pill ${_sendTargetEvmChain === ck ? 'active' : ''}" data-action="set-send-evm-chain" data-chain="${ck}">${escapeHtml(meta.shortName)}</button>`;
    }).join('');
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
    const entries = [];
    const seenKey = new Set();
    for (const g of groups) {
      for (const e of g.entries) {
        const key = `${String(g.symbolKey)}|${String(e.blockchain)}|${String(e.contractAddress || '')}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        const chainMeta = tokens.getChainMeta(e.blockchain);
        entries.push({
          key: `${e.blockchain}|${e.assetId}|${e.contractAddress || ''}`,
          symbolKey: g.symbolKey,
          symbol: g.symbol,
          blockchain: e.blockchain,
          chainLabel: e.kind === 'nep141'
            ? `${chainMeta.name} (${shortenAddr(e.contractAddress, 6, 4)})`
            : `${chainMeta.name}`,
          networkName: e.networkName,
          assetId: e.assetId,
          contractAddress: e.contractAddress || null,
          decimals: e.decimals,
          kind: e.kind,
          balance: e.balance
        });
      }
    }
    return entries;
  }

  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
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

    const domain = getSendDomainModule();
    const entries = getSendSourceEntriesForWallet(wallet);
    const { matching, chosen } = domain && typeof domain.selectSendSourceEntry === 'function'
      ? domain.selectSendSourceEntry(entries, { symbolKey, preferredAssetId, preferredChainKey })
      : (() => { const m = entries.filter((e) => e.symbolKey === String(symbolKey || '').toUpperCase()); return { matching: m, chosen: m.find((e) => typeof e.balance === 'number' && e.balance > 0) || m[0] || null }; })();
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
    const domain = getSendDomainModule();
    const uniqueSymbols = domain && typeof domain.buildSendSymbolOptions === 'function'
      ? domain.buildSendSymbolOptions(allEntries, { defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS })
      : [...new Set(allEntries.map((e) => e.symbolKey))];
    let initialSymbol = String(opts.symbol || '').toUpperCase();
    if (!initialSymbol && opts.assetId) {
      const hit = allEntries.find((e) => e.assetId.toLowerCase() === String(opts.assetId).toLowerCase());
      if (hit) initialSymbol = hit.symbolKey;
    }
    if (!initialSymbol || !uniqueSymbols.includes(initialSymbol)) {
      initialSymbol = uniqueSymbols.includes('NEAR') ? 'NEAR' : (uniqueSymbols[0] || '');
    }

    const sel = $('send-asset-select');
    if (sel) {
      sel.innerHTML = uniqueSymbols.map((sym) => `<option value="${escapeHtml(sym)}">${escapeHtml(sym)}</option>`).join('');
      sel.value = initialSymbol;
    }

    populateSendSourceSelect(initialSymbol, opts.chainKey || '', opts.assetId || '');
    const selectedSendAsset = getSelectedSendAsset();
    const initialChain = String(opts.chainKey || selectedSendAsset?.blockchain || 'eth').toLowerCase();
    _sendTargetEvmChain = EVM_CHAIN_KEYS.includes(initialChain) ? initialChain : 'eth';
    $('send-evm-chain-row')?.classList.add('hidden');

    const recInp = $('send-recipient-input');
    if (recInp && (typeof document === 'undefined' || document.activeElement !== recInp)) {
      recInp.value = opts.recipient || '';
    }
    const amtInp = $('send-amount-input');
    if (amtInp && (typeof document === 'undefined' || document.activeElement !== amtInp)) {
      amtInp.value = '';
    }
    clearSendMaxSweepState(st);
    if ($('send-detected-net')) $('send-detected-net').textContent = '';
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
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return Boolean(fw && typeof fw.isNativeSendAsset === 'function' && fw.isNativeSendAsset(asset));
  }

  const sendDec = (a, fb = 8) => {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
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
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return Boolean(fw && typeof fw.isSendMaxSweepActive === 'function' && fw.isSendMaxSweepActive(st && st.send, asset, amtStr));
  }

  function resolveEffectiveSendGasPlan(wallet, asset) {
    const st = getState();
    const contracts = getContracts();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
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
    if (_sendCrossQuoteTimer) {
      clearTimeout(_sendCrossQuoteTimer);
      _sendCrossQuoteTimer = null;
    }
    ++_sendCrossQuoteSeq;
    _sendCrossQuoteWarn = null;
    _sendCachedCrossQuote = null;
    clearSendMaxSweepState(getState());
    const sym = ($('send-asset-select')?.value || '').toUpperCase();
    populateSendSourceSelect(sym);
    const amtInput = $('send-amount-input');
    if (amtInput && (typeof document === 'undefined' || document.activeElement !== amtInput)) amtInput.value = '';
    if (typeof resetSendTxReceipt === 'function') resetSendTxReceipt();
    updateSendAvailabilityUI();
    const asset = getSelectedSendAsset();
    if (asset && EVM_CHAIN_KEYS.includes(asset.blockchain)) {
      _sendTargetEvmChain = asset.blockchain;
    }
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
    const amtInpUi = $('send-amount-input');
    if (!amtInpUi || typeof document === 'undefined' || document.activeElement !== amtInpUi) {
      clearSendMaxSweepState(getState());
      if (typeof resetFormFields === 'function') {
        resetFormFields(['send-amount-input']);
      } else if (amtInpUi) {
        amtInpUi.value = '';
      }
    }
    const asset = getSelectedSendAsset();
    const bal = getSendSourceAvailable();
    const el = $('send-available-bal');
    if (el && asset) {
      el.textContent = `${formatBal(bal, 6)} ${asset.symbol}`;
    }
    if (asset && isNativeSendAsset(asset)) {
      prefetchSendLiveGasAsync(false).catch(() => {});
    }
    handleSendAmountInput();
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
    const fixText = $('send-gas-fix-text');
    if (!fixBanner || !wallet || !asset) {
      if (fixBanner) fixBanner.classList.add('hidden');
      return null;
    }
    const amt = Number($('send-amount-input')?.value || 0);
    if (!Number.isFinite(amt) || amt <= 0 || !isNativeSendAsset(asset)) {
      fixBanner.classList.add('hidden');
      if (fixText) fixText.textContent = '';
      return null;
    }
    const avail = getSendSourceAvailable();
    const gasPlan = resolveEffectiveSendGasPlan(wallet, asset);
    const { effectiveAvail, rawUnits } = resolveSendEffectiveAvail(avail, gasPlan, asset);
    const domain = requireSendDomain('evaluateSendAmountHint');
    if (!domain || typeof domain.evaluateSendAmountHint !== 'function') {
      fixBanner.classList.add('hidden');
      if (fixText) fixText.textContent = '';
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
    if (fixText) {
      fixText.textContent = showFix
        ? t(
          `需预留约 ${formatBal(gasReserve, 6)} ${gasSymbol} Gas，最大可转 ${maxSpendableStr} ${asset.symbol}`,
          `Reserve ~${formatBal(gasReserve, 6)} ${gasSymbol} for gas. Max: ${maxSpendableStr} ${asset.symbol}`
        )
        : '';
    }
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
    const labelEl = $('send-detected-net');
    const evmRow = $('send-evm-chain-row');
    if (!labelEl) return;
    if (!addr) {
      labelEl.textContent = '';
      if (evmRow) evmRow.classList.add('hidden');
      updateSendRoutePreview();
      return;
    }
    const net = crypto.detectAddressNetwork(addr);
    const addrCheck = checkChainAddressValid(crypto, net, addr);
    if (net && !addrCheck.valid) {
      if (evmRow) evmRow.classList.add('hidden');
      labelEl.style.color = 'var(--rose-alert)';
      labelEl.textContent = addrCheck.error || t('地址校验和无效，请仔细核对大小写或字符', 'Address checksum invalid, please verify');
      updateSendRoutePreview();
      return;
    }
    if (net === 'evm') {
      if (evmRow) evmRow.classList.remove('hidden');
      renderSendEvmChainPills();
      const evmMeta = tokens.getChainMeta(_sendTargetEvmChain);
      labelEl.style.color = 'var(--cyan-glow)';
      labelEl.textContent = `${t('已识别目标网络', 'Detected Network')}: ${evmMeta.name} (EVM)`;
    } else if (net) {
      if (evmRow) evmRow.classList.add('hidden');
      const meta = tokens.getChainMeta(net);
      labelEl.style.color = 'var(--cyan-glow)';
      labelEl.textContent = `${t('已识别目标网络', 'Detected Network')}: ${meta.name}`;
    } else {
      if (evmRow) evmRow.classList.add('hidden');
      labelEl.style.color = 'var(--rose-alert)';
      labelEl.textContent = t('无法识别地址格式，请核对', 'Unrecognized address format');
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
      resolveOneClickId: resolve1ClickId
    });
  }

  function isSendCrossQuoteCached(cacheKey) {
    const domain = getSendDomainModule();
    const fresh = domain && typeof domain.isSendCrossQuoteFresh === 'function'
      ? domain.isSendCrossQuoteFresh({ cached: _sendCachedCrossQuote, key: cacheKey })
      : Boolean(_sendCachedCrossQuote && _sendCachedCrossQuote.key === cacheKey && (Date.now() - _sendCachedCrossQuote.ts) < 15_000);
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
    const recipient = ($('send-recipient-input')?.value || '').trim();
    let rawAmtStr = String($('send-amount-input')?.value || '').trim();
    let amountNum = Number(rawAmtStr || 0);
    if (!asset) return;

    const domain = requireSendDomain('evaluateSendPreflight');
    // 1) 收款地址：逐链识别 + 校验（本地，零网络）
    const detectedNet = recipient ? crypto.detectAddressNetwork(recipient) : '';
    const recCheck = checkChainAddressValid(crypto, detectedNet, recipient);
    if (!recCheck.valid) {
      showToast(recipient
        ? (recCheck.error || t('收款地址格式或校验和无效', 'Invalid recipient address or checksum'))
        : t('请输入收款地址', 'Enter recipient address'));
      return;
    }
    // 2) 金额规范化：小数位/精度（本地，零网络）
    const amountCheck = domain && typeof domain.normalizeSendAmount === 'function'
      ? domain.normalizeSendAmount(rawAmtStr, { decimals: sendDec(asset, 8) })
      : null;
    if (amountCheck && !amountCheck.ok) {
      showToast(amountCheck.code === 'SEND_AMOUNT_TOO_PRECISE'
        ? t(`超出该代币精度（最多 ${amountCheck.decimals} 位小数）`, `Too many decimal places (max ${amountCheck.decimals})`)
        : t('请输入大于 0 的转账数量', 'Enter a positive amount'));
      return;
    }
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      showToast(t('请输入大于 0 的转账数量', 'Enter a positive amount'));
      return;
    }

    // 3) 余额与 Gas 预留：本地先判定，不足直接拒绝，绝不先打 RPC/聚合器
    const avail = getSendSourceAvailable();
    if (avail === null || avail === undefined) {
      showToast(t('余额同步中，请稍候重试', 'Balance syncing, please wait'));
      return;
    }
    let gasPlan = resolveEffectiveSendGasPlan(wallet, asset);
    const isNativeGas = gasPlan.isNative;
    let gasBuf = isNativeGas ? gasPlan.gasBuffer : null;
    let gasMeta = (gasPlan.liveGas && gasPlan.liveGas.meta) || {};
    const liveBal = resolveSendEffectiveAvail(avail, isNativeGas ? gasPlan : null, asset);
    let effectiveAvail = liveBal.effectiveAvail;
    let rawUnits = isNativeGas ? liveBal.rawUnits : null;

    const sendChainKey = String(asset.blockchain || '').toLowerCase();
    const sendCacheKey = `${wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default'}:${sendChainKey}:transfer`;
    const deferStaleNativeGasCheck = typeof domain.shouldDeferStaleNativeGasCheck === 'function'
      ? domain.shouldDeferStaleNativeGasCheck({
        isNative: isNativeGas,
        isMaxSweep: isSendMaxSweepActive(st, asset, rawAmtStr),
        liveGas: st.send && st.send._liveGas,
        cacheKey: sendCacheKey
      })
      : Boolean(isNativeGas && (isSendMaxSweepActive(st, asset, rawAmtStr) || (st.send && st.send._liveGas && st.send._liveGas.key === sendCacheKey)));

    if (domain && typeof domain.evaluateSendPreflight === 'function') {
      const pre = domain.evaluateSendPreflight({
        asset,
        amount: amountNum,
        balance: effectiveAvail,
        isNative: isNativeGas,
        gasBuffer: gasBuf,
        nativeGasReserve: !isNativeGas && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(asset.blockchain) : 0,
        nativeBalance: !isNativeGas
          ? (typeof contracts.resolveWalletChainBalance === 'function'
            ? contracts.resolveWalletChainBalance(wallet, asset.blockchain)
            : Number((wallet.nativeBalances && wallet.nativeBalances[asset.blockchain]) ?? 0))
          : null,
        deferStaleGasCheck: deferStaleNativeGasCheck
      });
      if (!pre.ok) {
        if (pre.code === 'SEND_GAS_INSUFFICIENT') handleSendAmountInput();
        showToast(describeSendDomainError(pre) || toUserFriendlyError(null, '余额或参数校验未通过', 'Balance or validation check failed'));
        return;
      }
    } else {
      // 显式回退（Domain 不可用的宿主）：链层本地校验，语义与迁移前一致。
      try {
        contracts.validateSufficientChainBalance({
          wallet, chain: asset.blockchain, tokenSymbol: asset.symbol, amount: amountNum,
          isNative: isNativeGas, tokenBalance: effectiveAvail, gasBuffer: gasBuf
        });
        const minNative = !isNativeGas && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(asset.blockchain) : 0;
        const nativeBal = !isNativeGas && typeof contracts.resolveWalletChainBalance === 'function' ? contracts.resolveWalletChainBalance(wallet, asset.blockchain) : 0;
        if (minNative > 0 && nativeBal + 1e-12 < minNative) {
          throw new Error(`${resolveSendGasSymbol(sendChainKey)} ${t('网络手续费余额不足', 'network fee balance insufficient')} (${Number(nativeBal).toFixed(5)} < ${minNative})`);
        }
        if (sendChainKey === 'sol' && isNativeGas) {
          const remainingSol = effectiveAvail - amountNum - (typeof gasBuf === 'number' ? gasBuf : 0.00001);
          if (remainingSol > 1e-9 && remainingSol < 0.00089088) {
            throw new Error(t('Solana 账户剩余 SOL 低于免租阈值 (0.000891 SOL)，请点击「全部」或减少发送金额', 'Remaining SOL would fall below rent-exempt minimum (0.000891 SOL). Tap Max or send less.'));
          }
        }
      } catch (err) {
        showToast(toUserFriendlyError(err, '余额或参数校验未通过', 'Balance or validation check failed'));
        return;
      }
    }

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
        if (asset.blockchain === 'sol') {
          const feeSol = typeof gasBuf === 'number' ? gasBuf : 0.00001;
          const remainingSol = effectiveAvail - amountNum - feeSol;
          if (remainingSol > 1e-9 && remainingSol < 0.00089088) {
            throw new Error(t('Solana 账户剩余 SOL 低于免租阈值 (0.000891 SOL)，请点击「全部」或减少发送金额', 'Remaining SOL would fall below rent-exempt minimum (0.000891 SOL). Tap Max or send less.'));
          }
        }
      }

      const isEvmOrigin = EVM_CHAIN_KEYS.includes(asset.blockchain);
      const targetEvmChain = detectedNet === 'evm'
        ? (_sendTargetEvmChain || (isEvmOrigin ? asset.blockchain : 'eth'))
        : detectedNet;
      const isSameChain =
        (asset.blockchain === 'near' && detectedNet === 'near') ||
        (asset.blockchain === 'sol' && detectedNet === 'sol') ||
        (isEvmOrigin && detectedNet === 'evm' && asset.blockchain === targetEvmChain) ||
        (asset.blockchain === 'prl' && detectedNet === 'prl') ||
        (asset.blockchain === 'btc' && detectedNet === 'btc');

      let exactAmt = rawAmtStr || amountNum;
      let preQuotedCross = null;
      let preDestAsset = null;
      let authReason = `${t('确认发送', 'Confirm send')} ${exactAmt} ${asset.symbol}`;

      if (!isSameChain) {
        const existingOrder = st.swap && st.swap.activeOrder;
        const hasPendingMultiStage = existingOrder && existingOrder.walletId === wallet.id &&
          hasPendingSwapFollowUp(existingOrder) && !existingOrder.followUpExecuted && (
          existingOrder.followUpFailed ||
          !['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED'].includes(String(existingOrder.status || '').toUpperCase())
        );
        if (hasPendingMultiStage) {
          throw new Error(t('当前有一笔多段闪兑正在执行，请等待完成后再发起跨链发送', 'A multi-step swap is in progress. Please wait for it to finish before sending cross-chain.'));
        }
        const canBroadcastOrigin =
          asset.blockchain === 'near' ||
          asset.blockchain === 'sol' ||
          asset.blockchain === 'prl' ||
          asset.blockchain === 'btc' ||
          (isEvmOrigin && asset.blockchain !== 'arc' && asset.blockchain !== 'hype');
        if (!canBroadcastOrigin || !isOneClickAsset(asset, asset.blockchain)) {
          throw new Error(t('所选源链或代币暂不支持跨链直转，请使用闪兑', 'Cross-chain send is unavailable for this source chain/token; please use Swap'));
        }
        preDestAsset = resolveDestinationAssetForNetwork(asset.symbol, detectedNet, asset.assetId, targetEvmChain);
        if (!preDestAsset) {
          throw new Error(t('该代币暂不支持跨链直转到目标网络，请使用闪兑', 'This token cannot be sent directly to the target network; please use Swap'));
        }
        await contracts.ensureWalletSigningKeysAsync(wallet);
        const preQuotePlan = planSendCrossQuote(asset, preDestAsset, exactAmt, recipient, wallet, true);
        if (!preQuotePlan) throw new Error(t('跨链金额无效，请重新输入', 'Invalid cross-chain amount'));
        preQuotedCross = isSendCrossQuoteCached(preQuotePlan.key)
          ? _sendCachedCrossQuote.quote
          : await intents.quoteIntentSwapOrWithdraw(preQuotePlan.request);
        if (!preQuotedCross.ok) {
          throw new Error(toUserFriendlyError(preQuotedCross.error, '获取跨链转账路由失败，请重试', 'Failed to obtain cross-chain route'));
        }
        const outHuman = preQuotedCross.amountOutFormatted || intents.fromBaseUnits(String(preQuotedCross.amountOut || '0'), preDestAsset.decimals ?? 8);
        authReason = `${t('确认跨链发送', 'Confirm cross-chain send')} ${exactAmt} ${asset.symbol} → ~${formatBal(Number(outHuman), 6)} ${preDestAsset.symbol || asset.symbol}`;
      }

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
        if (asset.blockchain === 'sol') {
          const feeSol = typeof gasBuf === 'number' ? gasBuf : 0.00001;
          const remainingSol = effectiveAvail - amountNum - feeSol;
          if (remainingSol > 1e-9 && remainingSol < 0.00089088) {
            if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
            throw new Error(t('Solana 账户剩余 SOL 低于免租阈值 (0.000891 SOL)，请点击「全部」或减少发送金额', 'Remaining SOL would fall below rent-exempt minimum (0.000891 SOL). Tap Max or send less.'));
          }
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
        const feeVal = isUtxo ? (sent.fee || 0) : null;
        const netSent = isUtxo ? (sent.netSent || amountNum) : amountNum;
        if (isUtxo) applyOptimisticChainSpend(wallet, asset.blockchain, netSent, feeVal, sent.txHash);
        const activityItem = {
          type: 'send',
          symbol: asset.symbol,
          chain: asset.blockchain,
          amount: netSent,
          fee: feeVal && feeVal > 0 ? feeVal : null,
          netAmount: isUtxo ? -(netSent + feeVal) : null,
          counterparty: isUtxo ? recipient : undefined,
          txHash: sent.txHash,
          title: `${t('转账至', 'Sent to')} ${shortenAddr(recipient)}`
        };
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

      st.swap.activeOrder = {
        walletId: wallet.id,
        depositAddress: quote.depositAddress,
        memo: quote.memo || null,
        status: 'PENDING_DEPOSIT',
        fromSymbol: asset.symbol,
        toSymbol: destAsset.symbol || asset.symbol,
        originTxHash: depositTxHash,
        autoBroadcasted: true,
        createdAt: Date.now()
      };
      if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
      renderSwapOrderCard();
      startOrderStatusPolling();

      const crossActivityItem = {
        type: 'send',
        symbol: asset.symbol,
        chain: asset.blockchain,
        amount: amountNum,
        fee: depositFeeNum,
        netAmount: depositFeeNum !== null ? -(amountNum + depositFeeNum) : null,
        counterparty: recipient,
        txHash: depositTxHash,
        title: `${t('跨链转账至', 'Cross-chain to')} ${shortenAddr(recipient)}`
      };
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


  function renderSendRouteSummary(previewEl, props, fallbackText) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountSendFeeSummaryPanel === 'function') {
      fw.mountSendFeeSummaryPanel(previewEl, props);
      return;
    }
    previewEl.textContent = fallbackText || '';
  }

