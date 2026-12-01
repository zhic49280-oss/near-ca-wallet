  // Perps 资金 sheet（充值/提现）旧层薄壳。
  // 渲染唯一实现在 src/app/components/PerpFundingPanel.jsx（经 globalThis.__NEARCA_PERP_FUNDING_PANEL__ 落笔）：
  // 本片只保留 Domain 判定 + 中英成对文案 + 跨链报价 / 轮询 / 入金执行编排（签名与发送一律留在这里）。
  let _perpFundingBusy = false;
  let _perpFundingPanelWarned = false;

  const perpFundingL = (zh, en) => ({ zh, en });

  function perpFundingPanelBridge() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g.__NEARCA_PERP_FUNDING_PANEL__ : null;
    if (bridge && typeof bridge.apply === 'function') return bridge;
    if (!_perpFundingPanelWarned) {
      _perpFundingPanelWarned = true;
      if (typeof console !== 'undefined' && console.warn) console.warn('[perp-funding] Preact panel bridge unavailable; skip render');
    }
    return null;
  }

  // 只推视图模型、不写任何 DOM：缺桥时留空态，绝不退回第二份渲染实现。
  function applyPerpFundingView(view) {
    const bridge = perpFundingPanelBridge();
    if (!bridge) return false;
    bridge.apply(view);
    return true;
  }

  /** 成对文案 → 当前语言字符串（toast 等一次性文案用）。 */
  function perpFundingText(text) {
    if (!text) return '';
    return typeof text === 'string' ? text : t(text.zh, text.en);
  }

  function perpDepositFeeWarn(st, amt, entry) {
    const feeWarnOf = perpDomainFn('computePerpDepositFeeWarning');
    const quote = st.perp.fundingQuote;
    const info = feeWarnOf && !st.perp.fundingQuoting && quote && quote.ok
      ? feeWarnOf({ quote, amount: amt, entrySymbol: entry && entry.symbol })
      : null;
    if (!info || !info.warn) return null;
    const pct = Number.isFinite(info.lossPct) && info.lossPct > 0 ? ` (~${info.lossPct.toFixed(1)}%)` : '';
    return perpFundingL(
      `小额跨链充值固定网络/跨链费用占比较高${pct}，建议单笔 >= $10–$20 或使用 Arbitrum 直接充值。`,
      `Small cross-chain deposits incur a fixed network/bridge fee${pct}. Consider >= $10–$20 or Arbitrum direct deposit.`
    );
  }

  function getEligiblePerpOneClickEntries(wallet) {
    const hl = getHyperliquid();
    if (!wallet || !hl) return [];
    return getSendSourceEntriesForWallet(wallet).filter((e) => Number(e.balance || 0) > 0 && hl.isDirectOneClickOriginForHl(e));
  }

  // 三种资金划转的状态判定在 Domain；这里只把错误码翻成中英成对文案，disabled 永远取 Domain 结果。
  function evaluatePerpOneClickState({ entry = null, amount = 0, quote = null, quoteError = '', quoting = false } = {}) {
    const evaluate = perpDomainFn('evaluatePerpOneClickDeposit');
    const res = evaluate ? evaluate({ entry, amount, quote, quoteError, quoting }) : { disabled: true, code: 'unavailable', params: {} };
    const p = res.params || {};
    const symbol = p.symbol || (entry && entry.symbol) || '';
    const text = res.code === 'no_asset' ? perpFundingL('暂无可用跨链资产', 'No eligible asset')
      : res.code === 'amount_required' ? perpFundingL('请输入充值数量', 'Enter amount')
        : res.code === 'balance_insufficient' ? perpFundingL(`${symbol} 余额不足`, `Insufficient ${symbol}`)
          : res.code === 'quoting' ? perpFundingL('正在获取跨链报价...', 'Fetching route...')
            : res.code === 'quote_error' ? perpFundingL('当前路由暂不可用', 'Route unavailable')
              : res.code === 'quote_pending' ? perpFundingL('等待跨链报价', 'Waiting for quote')
                : res.code === 'ready' ? perpFundingL('确认跨链充值', 'Confirm Cross-Chain Deposit') : perpFundingL('充值暂不可用', 'Deposit unavailable');
    const error = res.code === 'balance_insufficient'
      ? perpFundingL(`${symbol} 余额不足 (可用: ${formatBal(p.available, 4)})`, `Insufficient ${symbol} (avail: ${formatBal(p.available, 4)})`)
      : res.code === 'quote_error' && quoteError ? perpFundingL(String(quoteError), String(quoteError)) : null;
    return { disabled: Boolean(res.disabled), error, text };
  }

  function evaluatePerpArbDepositState({ amount = 0, arbUsdc = 0, arbEth = 0 } = {}) {
    const hl = getHyperliquid();
    const minUsdc = hl ? hl.HL_ARB_BRIDGE_MIN_USDC : 5;
    const minEth = hl ? hl.HL_ARB_MIN_ETH_GAS : 0.0002;
    const evaluate = perpDomainFn('evaluatePerpArbDeposit');
    const res = evaluate ? evaluate({ amount, arbUsdc, arbEth, minUsdc, minEth }) : { disabled: true, code: 'unavailable', params: {} };
    const p = res.params || {};
    const usdc = Number(p.available !== undefined ? p.available : arbUsdc) || 0;
    const eth = Number(arbEth) || 0;
    const text = res.code === 'usdc_insufficient' || res.code === 'amount_exceeds' ? perpFundingL('Arbitrum USDC 不足', 'Insufficient Arbitrum USDC')
      : res.code === 'amount_required' ? perpFundingL(`请输入充值数量 (>= ${minUsdc} USDC)`, `Enter amount (>= ${minUsdc} USDC)`)
        : res.code === 'below_min' ? perpFundingL(`最低充值 ${minUsdc} USDC`, `Min ${minUsdc} USDC`)
          : res.code === 'eth_insufficient' ? perpFundingL('Arbitrum ETH 手续费不足', 'Insufficient ETH for Fee')
            : res.code === 'ready' ? perpFundingL('确认 Arbitrum 充值', 'Confirm Arbitrum Deposit') : perpFundingL('充值暂不可用', 'Deposit unavailable');
    const error = res.code === 'usdc_insufficient'
      ? perpFundingL(`Arbitrum USDC 余额不足 (可用 ${usdc.toFixed(2)}，最低需 ${minUsdc} USDC)`, `Insufficient Arbitrum USDC (${usdc.toFixed(2)} avail, need >= ${minUsdc})`)
      : res.code === 'below_min' ? perpFundingL(`最低充值 ${minUsdc} USDC（低于 ${minUsdc} 将无法上账）`, `Minimum deposit is ${minUsdc} USDC`)
        : res.code === 'amount_exceeds' ? perpFundingL(`Arbitrum USDC 余额不足 (当前可用: ${usdc.toFixed(2)} USDC)`, `Insufficient Arbitrum USDC (avail: ${usdc.toFixed(2)})`)
          : res.code === 'eth_insufficient' ? perpFundingL(`Arbitrum 网络需使用 ETH 支付手续费 (需 >= ${minEth} ETH，当前 ${eth.toFixed(5)} ETH)`, `Arbitrum requires ETH for network fees (need >= ${minEth} ETH, avail ${eth.toFixed(5)} ETH)`) : null;
    return { disabled: Boolean(res.disabled), error, text };
  }

  function evaluatePerpWithdrawState({ amount = 0, withdrawable = null } = {}) {
    const hl = getHyperliquid();
    const minW = hl ? hl.HL_WITHDRAW_MIN_USDC : 2;
    const fee = hl ? hl.HL_WITHDRAW_FEE_USDC : 1;
    const evaluate = perpDomainFn('evaluatePerpWithdraw');
    const res = evaluate ? evaluate({ amount, withdrawable, minWithdraw: minW, fee }) : { disabled: true, code: 'unavailable', netReceive: null, params: {} };
    const p = res.params || {};
    const avail = Number(p.available !== undefined ? p.available : withdrawable) || 0;
    const text = res.code === 'available_below_min' ? perpFundingL('可提现余额不足', 'Insufficient Balance')
      : res.code === 'amount_required' ? perpFundingL('请输入提现数量', 'Enter withdraw amount')
        : res.code === 'below_min' ? perpFundingL(`最低提现 ${minW} USDC`, `Min ${minW} USDC`)
          : res.code === 'amount_exceeds' ? perpFundingL('超出可提现余额', 'Exceeds Withdrawable')
            : res.code === 'ready' ? perpFundingL('安全验证并提现', 'Verify & Withdraw') : perpFundingL('提现暂不可用', 'Withdraw unavailable');
    const error = res.code === 'available_below_min'
      ? perpFundingL(`可提现余额不足 (当前 $${avail.toFixed(2)}，最低提现 ${minW} USDC)`, `Insufficient withdrawable ($${avail.toFixed(2)} avail, min ${minW} USDC)`)
      : res.code === 'below_min' ? perpFundingL(`最低提现 ${minW} USDC（含 ${fee} USDC 协议手续费）`, `Minimum withdrawal is ${minW} USDC (incl. ${fee} USDC fee)`)
        : res.code === 'amount_exceeds' ? perpFundingL(`超出可提现余额 (可用: ${avail.toFixed(2)} USDC)`, `Exceeds withdrawable (${avail.toFixed(2)} USDC)`) : null;
    return { disabled: Boolean(res.disabled), error, text, netReceive: res.netReceive === undefined ? null : res.netReceive };
  }

  function evaluatePerpOneClickUI() {
    const st = getState();
    const entries = st.getActiveWallet() ? getEligiblePerpOneClickEntries(st.getActiveWallet()) : [];
    const selKey = $('perp-oc-origin-select')?.value || st.perp.fundingOriginAssetId || '';
    const entry = entries.find((e) => e.key === selKey) || entries[0] || null;
    const amt = Number($('perp-oc-amount')?.value || 0);
    const res = evaluatePerpOneClickState({
      entry,
      amount: amt,
      quote: st.perp.fundingQuote,
      quoteError: st.perp.fundingQuoteError,
      quoting: st.perp.fundingQuoting
    });
    const quote = st.perp.fundingQuote;
    const quoted = !st.perp.fundingQuoting && quote && quote.ok && quote.amountOutFormatted ? quote : null;
    applyPerpFundingView({
      quoteOutText: st.perp.fundingQuoting ? perpFundingL('询价中...', 'Quoting...') : (quoted ? `${quoted.amountOutFormatted} USDC` : '--'),
      quoteOutClassName: quoted ? 'meta-val text-emerald' : 'meta-val',
      feeWarnText: perpDepositFeeWarn(st, amt, entry),
      errors: { oc: res.error },
      buttons: { oc: { text: res.text, disabled: res.disabled } }
    });
    return res;
  }

  function evaluatePerpArbDepositUI() {
    const st = getState();
    const hl = getHyperliquid();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !hl || !contracts) return null;
    const arbUsdc = Number((st.getWalletErc20Balance && st.getWalletErc20Balance(wallet, 'arb', hl.HL_ARB_USDC_ADDRESS)) || 0);
    const arbEth = contracts.resolveWalletChainBalance(wallet, 'arb');
    const res = evaluatePerpArbDepositState({ amount: Number($('perp-arb-amount')?.value || 0), arbUsdc, arbEth });
    applyPerpFundingView({ errors: { arb: res.error }, buttons: { arb: { text: res.text, disabled: res.disabled } } });
    return res;
  }

  function evaluatePerpWithdrawUI() {
    const st = getState();
    const withdrawable = st.perp.account ? Number(st.perp.account.withdrawable || 0) : 0;
    const res = evaluatePerpWithdrawState({ amount: Number($('perp-withdraw-amount')?.value || 0), withdrawable });
    applyPerpFundingView({
      wdNetText: res.netReceive !== null ? `${res.netReceive.toFixed(2)} USDC` : '--',
      errors: { wd: res.error },
      buttons: { wd: { text: res.text, disabled: res.disabled } }
    });
    return res;
  }

  async function setPerpOneClickMax() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    const entries = wallet ? getEligiblePerpOneClickEntries(wallet) : [];
    const entry = entries.find((e) => e.key === ($('perp-oc-origin-select')?.value || '')) || entries[0];
    if (!entry || !$('perp-oc-amount') || !(Number(entry.balance) > 0)) return;

    if (!isNativeSendAsset(entry)) {
      const rawUnits = getWalletTokenRawBaseUnits(wallet, entry.blockchain, entry.contractAddress);
      $('perp-oc-amount').value = formatMaxDecimalString(entry.balance, entry.decimals || 6, rawUnits);
      schedulePerpOneClickQuote();
      return;
    }

    const bc = String(entry.blockchain || '').toLowerCase();
    const liveGas = contracts && typeof contracts.estimateLiveNativeGasAsync === 'function'
      ? await contracts.estimateLiveNativeGasAsync({ wallet, chain: bc, kind: 'transfer' }).catch(() => null)
      : null;
    if (liveGas) {
      const walletKey = wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default';
      st.perp._ocLiveGas = { key: `${walletKey}:${bc}:transfer`, ts: Date.now(), data: liveGas };
    }
    const buffers = (contracts && contracts.DEFAULT_GAS_BUFFERS) || {};
    const gasReserve = (liveGas && Number.isFinite(Number(liveGas.gasReserve)) && Number(liveGas.gasReserve) >= 0)
      ? Number(liveGas.gasReserve)
      : (bc === 'sol' ? 0.000005 : Number(buffers[bc] || 0));
    let effectiveBal = Number(entry.balance || 0);
    let rawUnits = null;
    if (liveGas && liveGas.liveBalanceBaseUnits && contracts && typeof contracts.fromBaseUnits === 'function') {
      const liveNum = Number(contracts.fromBaseUnits(liveGas.liveBalanceBaseUnits, entry.decimals || 18));
      if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= effectiveBal + 1e-12) {
        effectiveBal = liveNum;
        rawUnits = liveGas.liveBalanceBaseUnits;
      }
    }
    const maxInfo = computeExactMaxSpendable({
      balance: effectiveBal,
      rawBaseUnits: rawUnits,
      decimals: entry.decimals || 6,
      isNative: true,
      gasReserve,
      exactFeeBaseUnits: (liveGas && liveGas.exactFeeBaseUnits) || (bc === 'sol' ? '5000' : null)
    });
    $('perp-oc-amount').value = maxInfo.maxAmountStr || '0';
    schedulePerpOneClickQuote();
  }

  function setPerpArbMax() {
    const st = getState();
    const hl = getHyperliquid();
    const wallet = st.getActiveWallet();
    if (!wallet || !hl || !$('perp-arb-amount')) return;
    const usdc = Number((st.getWalletErc20Balance && st.getWalletErc20Balance(wallet, 'arb', hl.HL_ARB_USDC_ADDRESS)) || 0);
    const floorOf = perpDomainFn('floorPerpMaxAmount') || (() => ({ text: '' }));
    $('perp-arb-amount').value = floorOf(usdc).text;
    evaluatePerpArbDepositUI();
  }

  function setPerpWithdrawMax() {
    const st = getState();
    const avail = st.perp.account ? Number(st.perp.account.withdrawable || 0) : 0;
    const floorOf = perpDomainFn('floorPerpMaxAmount') || (() => ({ text: '' }));
    if ($('perp-withdraw-amount')) $('perp-withdraw-amount').value = floorOf(avail).text;
    evaluatePerpWithdrawUI();
  }

  function jumpFromPerpToSwap() {
    closeAllSheets();
    setSwapPanelMode('market');
    switchTab('swap');
  }

  function renderPerpFundingSheet() {
    const st = getState();
    const hl = getHyperliquid();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !hl || !contracts) return;

    const entries = getEligiblePerpOneClickEntries(wallet);
    const hlAddr = contracts.resolveWalletEvmSender(wallet);
    const arbUsdcRaw = st.getWalletErc20Balance ? st.getWalletErc20Balance(wallet, 'arb', hl.HL_ARB_USDC_ADDRESS) : null;
    const arbUsdcKnown = arbUsdcRaw !== null && arbUsdcRaw !== undefined && Number.isFinite(Number(arbUsdcRaw));
    const acct = st.perp.account;
    const spotUsd = acct ? Number(acct.spotUsdc || 0) : 0;
    const wdAvail = acct ? Number(acct.withdrawable || 0) : 0;
    // 7 个显隐判定与 tab 全部来自 Domain（resolvePerpFundingSheetView），本层只把 hidden 原样透传给面板。
    const mode = st.perp.fundingMode === 'withdraw' ? 'withdraw' : 'deposit';
    const tab = st.perp.fundingTab === 'arbitrum' ? 'arbitrum' : 'oneclick';
    const viewOf = perpDomainFn('resolvePerpFundingSheetView');
    const view = viewOf
      ? viewOf({ mode, tab, entriesCount: entries.length, spotUsd })
      : { mode, tab, hidden: { modeDeposit: mode !== 'deposit', modeWithdraw: mode !== 'withdraw', oneclickPanel: tab !== 'oneclick', arbitrumPanel: tab !== 'arbitrum', oneclickEmpty: entries.length > 0, oneclickForm: entries.length === 0, spotBanner: spotUsd < 0.01 } };

    applyPerpFundingView({
      title: view.mode === 'withdraw' ? perpFundingL('提现到钱包', 'Withdraw to Wallet') : perpFundingL('合约充值', 'Deposit Funds'),
      shortAddr: hlAddr ? shortenAddr(hlAddr, 8, 6) : '--',
      arbUsdcText: arbUsdcKnown ? `${Number(arbUsdcRaw).toFixed(2)} USDC` : '--',
      wdAvailText: acct ? `${wdAvail.toFixed(2)} USDC` : '--',
      wdSpotText: `${spotUsd.toFixed(2)} USDC`,
      hidden: view.hidden,
      tab: view.tab
    });

    // 资产下拉的选项由 Preact（PerpFundingInfoPanel）按下发数据渲染，旧分片不再缓存/拼 HTML。
    const sel = $('perp-oc-origin-select');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (sel) {
      const chosen = entries.find((e) => e.key === (st.perp.fundingOriginAssetId || sel.value)) || entries[0] || null;
      const selectedVal = chosen ? chosen.key : '';
      if (fw && typeof fw.mountPerpFundingInfoPanel === 'function') {
        fw.mountPerpFundingInfoPanel(sel, { entries, formatBal, selectedValue: selectedVal });
      }
      if (chosen) {
        st.perp.fundingOriginAssetId = selectedVal;
        applyPerpFundingView({ originAvailText: `${formatBal(chosen.balance, 4)} ${chosen.symbol}` });
      }
    }

    evaluatePerpOneClickUI();
    evaluatePerpArbDepositUI();
    evaluatePerpWithdrawUI();
  }

  let _perpOneClickPollTimer = null;
  let _perpOneClickPollSeq = 0;
  let _perpOneClickPollActive = null;
  let _perpOneClickVisBoundDoc = null;
  let _perpQuoteSeq = 0;

  function isPerpOneClickPollBackgrounded() {
    return Boolean(
      (typeof document !== 'undefined' && document.hidden)
      || (typeof isAppInBackground === 'function' && isAppInBackground())
    );
  }

  function isPerpPollPaused() {
    return isPerpOneClickPollBackgrounded() || (typeof isAppLocked === 'function' && isAppLocked());
  }

  function openPerpFundingSheet(modeOrTab = 'deposit') {
    const st = getState();
    if (_perpQuoteTimer) {
      clearTimeout(_perpQuoteTimer);
      _perpQuoteTimer = null;
    }
    _perpQuoteSeq += 1;
    const targetOf = perpDomainFn('resolvePerpFundingOpenTarget');
    const target = targetOf ? targetOf(modeOrTab) : { mode: modeOrTab === 'withdraw' || modeOrTab === 'transfer' ? 'withdraw' : 'deposit', tab: modeOrTab === 'arbitrum' ? 'arbitrum' : 'oneclick' };
    st.perp.fundingMode = target.mode;
    if (target.tab) st.perp.fundingTab = target.tab;
    resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']);
    st.perp.fundingQuote = null;
    st.perp.fundingQuoteError = '';
    st.perp.fundingQuoting = false;
    renderPerpFundingSheet();
    openSheet('sheet-perp-funding');
  }

  function stopPerpOneClickDepositPolling() {
    _perpOneClickPollSeq += 1;
    _perpOneClickPollActive = null;
    if (_perpOneClickPollTimer) {
      clearTimeout(_perpOneClickPollTimer);
      _perpOneClickPollTimer = null;
    }
  }

  function pausePerpOneClickDepositPolling() {
    if (!_perpOneClickPollActive) return;
    if (_perpOneClickPollTimer) {
      clearTimeout(_perpOneClickPollTimer);
      _perpOneClickPollTimer = null;
    }
    _perpOneClickPollActive.paused = true;
  }

  function resumePerpOneClickDepositPolling() {
    const active = _perpOneClickPollActive;
    if (!active || isPerpPollPaused()) return;
    if (typeof active.isPollInvalid === 'function' && active.isPollInvalid()) {
      stopPerpOneClickDepositPolling();
      return;
    }
    if (active.inFlight || _perpOneClickPollTimer) return;
    if (active.attempts >= active.maxAttempts) {
      if (_perpOneClickPollActive === active) _perpOneClickPollActive = null;
      return;
    }
    active.paused = false;
    _perpOneClickPollTimer = setTimeout(active.tick, 150);
    if (_perpOneClickPollTimer && typeof _perpOneClickPollTimer.unref === 'function') {
      _perpOneClickPollTimer.unref();
    }
  }

  function startPerpOneClickDepositPolling(depositAddress, { intervalMs = 5000, maxAttempts = 24 } = {}) {
    const addr = String(depositAddress || '').trim();
    if (!addr) return;
    stopPerpOneClickDepositPolling();
    const seq = ++_perpOneClickPollSeq;
    const st = getState();
    const startWallet = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
    const startWalletId = startWallet ? startWallet.id : (st ? st.activeWalletId : null);
    st.perp.oneClickDepositStatus = { depositAddress: addr, status: 'PENDING_DEPOSIT', updatedAt: Date.now() };
    let lastNotifiedStatus = '';

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && _perpOneClickVisBoundDoc !== document) {
      _perpOneClickVisBoundDoc = document;
      document.addEventListener('visibilitychange', () => {
        if (isPerpOneClickPollBackgrounded()) pausePerpOneClickDepositPolling();
        else resumePerpOneClickDepositPolling();
      });
    }

    const isPollInvalid = () => {
      if (seq !== _perpOneClickPollSeq) return true;
      const curWallet = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
      const curWalletId = curWallet ? curWallet.id : (st ? st.activeWalletId : null);
      return Boolean(startWalletId && curWalletId !== startWalletId);
    };

    const scheduleNext = (delayMs) => {
      _perpOneClickPollTimer = setTimeout(tick, delayMs);
      if (_perpOneClickPollTimer && typeof _perpOneClickPollTimer.unref === 'function') _perpOneClickPollTimer.unref();
    };
    const pollState = { seq, addr, intervalMs, maxAttempts, attempts: 0, paused: false, inFlight: false, isPollInvalid, tick: null };
    _perpOneClickPollActive = pollState;

    const tick = async () => {
      _perpOneClickPollTimer = null;
      if (isPollInvalid()) return stopPerpOneClickDepositPolling();
      if (isPerpPollPaused()) {
        pollState.paused = true;
        return undefined;
      }
      if (pollState.inFlight) return undefined;
      pollState.paused = false;
      pollState.inFlight = true;
      pollState.attempts += 1;
      try {
        const intents = getIntents();
        if (!intents || typeof intents.fetchSwapOrderStatus !== 'function') return;
        const res = await intents.fetchSwapOrderStatus(addr).catch(() => null);
        if (isPollInvalid()) return stopPerpOneClickDepositPolling();
        if (res && res.ok && res.status) {
          const status = String(res.status).toUpperCase();
          st.perp.oneClickDepositStatus = { depositAddress: addr, status, updatedAt: Date.now() };
          const classify = perpDomainFn('classifyPerpDepositStatus');
          const cls = classify ? classify(status) : { kind: 'unknown', terminal: false, notify: false, refreshBalances: false };
          if (cls.kind === 'success') {
            showToast(`✅ ${t('跨链充值已到账，请点击「一键转入合约」', 'Cross-chain deposit arrived; click Move to Trading')}`);
            refreshPerpDataAsync(false).catch(() => {});
            if (cls.refreshBalances) refreshAllBalancesAsync(false);
            return stopPerpOneClickDepositPolling();
          }
          if (cls.kind === 'failure') {
            showToast(`⚠️ ${t('跨链充值未完成或已退回，请查看交易记录', 'Cross-chain deposit failed or refunded; check activity')}`);
            return stopPerpOneClickDepositPolling();
          }
          if (cls.notify && lastNotifiedStatus !== status) {
            lastNotifiedStatus = status;
            showToast(`⏳ ${t('跨链充值处理中，正在等待到账...', 'Cross-chain deposit processing...')}`);
          }
        }
      } catch (_) {
      } finally {
        pollState.inFlight = false;
      }
      if (isPollInvalid()) return undefined;
      if (pollState.attempts < maxAttempts) {
        if (isPerpPollPaused()) pollState.paused = true;
        else scheduleNext(intervalMs);
      } else if (_perpOneClickPollActive === pollState) {
        _perpOneClickPollActive = null;
      }
      return undefined;
    };

    pollState.tick = tick;
    if (isPerpPollPaused()) {
      pollState.paused = true;
      return;
    }
    scheduleNext(Math.min(intervalMs, 150));
  }

  function setPerpFundingTab(tab) {
    const st = getState();
    if (_perpQuoteTimer) {
      clearTimeout(_perpQuoteTimer);
      _perpQuoteTimer = null;
    }
    _perpQuoteSeq += 1;
    st.perp.fundingTab = tab === 'arbitrum' ? 'arbitrum' : 'oneclick';
    resetFormFields(['perp-oc-amount', 'perp-arb-amount']);
    st.perp.fundingQuote = null;
    st.perp.fundingQuoteError = '';
    st.perp.fundingQuoting = false;
    renderPerpFundingSheet();
  }

  function schedulePerpOneClickQuote(isOriginChange = false) {
    const st = getState();
    const sel = $('perp-oc-origin-select');
    if (sel && sel.value && st.perp.fundingOriginAssetId !== sel.value) st.perp.fundingOriginAssetId = sel.value;
    if (isOriginChange === true) resetFormFields(['perp-oc-amount']);
    st.perp.fundingQuote = null;
    st.perp.fundingQuoteError = '';
    if (_perpQuoteTimer) clearTimeout(_perpQuoteTimer);
    const seq = ++_perpQuoteSeq;
    const amt = Number($('perp-oc-amount')?.value || 0);
    const entries = getEligiblePerpOneClickEntries(st.getActiveWallet());
    const entry = entries.find((e) => e.key === (sel?.value || st.perp.fundingOriginAssetId || '')) || entries[0] || null;
    if (!entry || !Number.isFinite(amt) || amt <= 0 || amt > Number(entry.balance || 0)) {
      st.perp.fundingQuoting = false;
      renderPerpFundingSheet();
      return;
    }
    st.perp.fundingQuoting = true;
    renderPerpFundingSheet();
    _perpQuoteTimer = setTimeout(async () => {
      try {
        if (seq !== _perpQuoteSeq) return;
        const hl = getHyperliquid();
        const wallet = st.getActiveWallet();
        const curEntries = getEligiblePerpOneClickEntries(wallet);
        const curEntry = curEntries.find((e) => e.key === ($('perp-oc-origin-select')?.value || st.perp.fundingOriginAssetId || '')) || curEntries[0];
        if (!hl || !wallet || !curEntry) {
          if (seq === _perpQuoteSeq) st.perp.fundingQuoting = false;
          return;
        }
        const q = await hl.quoteOneClickDepositToHlSpot({ wallet, originToken: curEntry, amount: amt, dry: true });
        if (seq !== _perpQuoteSeq) return;
        st.perp.fundingQuoting = false;
        if (q && q.ok) {
          st.perp.fundingQuote = q;
          st.perp.fundingQuoteError = '';
        } else {
          st.perp.fundingQuote = null;
          st.perp.fundingQuoteError = q && q.error
            ? formatPerpError(q.error, '暂无跨链报价', 'Quote unavailable')
            : t('暂无跨链报价', 'Quote unavailable');
        }
      } catch (err) {
        if (seq !== _perpQuoteSeq) return;
        st.perp.fundingQuoting = false;
        st.perp.fundingQuote = null;
        st.perp.fundingQuoteError = formatPerpError(err, '询价失败，请稍后重试', 'Quote failed. Please try again.');
      } finally {
        if (seq === _perpQuoteSeq) {
          st.perp.fundingQuoting = false;
          evaluatePerpOneClickUI();
        }
      }
    }, 360);
  }

  // 三个资金流程共用的前置：预览弹窗 → 生物识别/系统锁屏验证（忙态锁在调用前已置位）。
  async function perpFundingPreviewAndAuth(preview, authText) {
    if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(preview))) return false;
    const authed = await verifySecurityAuthAsync(getState().getActiveWallet(), authText);
    if (!authed && typeof closeTxFlowModal === 'function') closeTxFlowModal();
    return Boolean(authed);
  }

  function perpFundingStepper(title, steps) {
    const stepper = typeof createTxStepperController === 'function' ? createTxStepperController(title, steps) : null;
    if (stepper) stepper.setStep(0, 'active');
    return stepper;
  }

  async function executePerpOneClickDepositUI() {
    if (_perpFundingBusy) return;
    const st = getState();
    const hl = getHyperliquid();
    const intents = getIntents();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!hl || !intents || !contracts || !wallet) return;

    const parseAmt = perpDomainFn('parsePerpAmountInput') || (() => ({ text: '', amount: NaN, exact: NaN }));
    const { text: rawAmtStr, amount: amt, exact: amtExact } = parseAmt($('perp-oc-amount')?.value);
    const entry = getEligiblePerpOneClickEntries(wallet).find((e) => e.key === ($('perp-oc-origin-select')?.value || ''));
    const check = evaluatePerpOneClickState({
      entry,
      amount: amt,
      quote: st.perp.fundingQuote,
      quoteError: st.perp.fundingQuoteError,
      quoting: false
    });
    if (check.disabled) {
      if (check.error) showToast(perpFundingText(check.error));
      evaluatePerpOneClickUI();
      return;
    }
    const avail = Number(entry.balance || 0);
    const originChainName = typeof getTxFlowChainName === 'function' ? getTxFlowChainName(entry.blockchain) : String(entry.blockchain || '').toUpperCase();
    const fq = st.perp.fundingQuote;
    const estOutStr = fq && fq.amountOutFormatted
      ? `${typeof formatTxFlowNum === 'function' ? formatTxFlowNum(fq.amountOutFormatted, 4) : fq.amountOutFormatted} USDC`
      : '-- USDC';
    const ocSteps = [
      { title: t(`从 ${originChainName} 发送 ${entry.symbol}`, `Send ${entry.symbol} from ${originChainName}`), chain: entry.blockchain },
      { title: t('跨链结算至 Hyperliquid 账户', 'Settle to Hyperliquid account'), chain: 'hype' }
    ];
    const ocPreview = {
      title: t('确认合约跨链充值', 'Confirm Perp Cross-Chain Deposit'),
      subtitle: `${entry.symbol} → Hyperliquid USDC`,
      payLabel: t('充值支付', 'Deposit Pay'),
      payAmountText: `${rawAmtStr || amt} ${entry.symbol}`,
      receiveLabel: t('预计到账', 'Est. Arrival'),
      receiveAmountText: estOutStr,
      networkPath: `${originChainName} → Hyperliquid`,
      feeText: t('由网络自动扣除', 'Network auto-calculated'),
      confirmLabel: t('确认充值', 'Confirm Deposit'),
      steps: ocSteps
    };
    _perpFundingBusy = true;
    applyPerpFundingView({ buttons: { oc: { text: perpFundingL('充值提交中...', 'Depositing...'), disabled: true } } });
    let stepper = null;
    let activeStepIdx = 0;
    try {
      const authText = `${t('跨链充值至 Hyperliquid', 'Cross-chain deposit to Hyperliquid')} (${rawAmtStr || amt} ${entry.symbol})`;
      if (!(await perpFundingPreviewAndAuth(ocPreview, authText))) return;
      stepper = perpFundingStepper(t('正在跨链充值至合约', 'Depositing to Perp'), ocSteps);
      await ensureEthersLoaded();
      const q = await hl.quoteOneClickDepositToHlSpot({ wallet, originToken: entry, amount: amtExact, dry: false });
      if (!q || !q.ok || !q.depositAddress) throw new Error((q && q.error) || t('获取跨链充值路由失败', 'Failed to get deposit route'));

      const walletKey = wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default';
      const ocBc = String(entry.blockchain || '').toLowerCase();
      const ocCached = st.perp && st.perp._ocLiveGas;
      const ocLive = (ocCached && ocCached.key === `${walletKey}:${ocBc}:transfer` && (Date.now() - ocCached.ts) < 60_000) ? ocCached.data : null;
      const ocIsNative = isNativeSendAsset(entry);
      const ocGasBuf = ocIsNative
        ? (ocLive && Number.isFinite(Number(ocLive.gasReserve)) ? Number(ocLive.gasReserve) : (ocBc === 'sol' ? 0.000005 : null))
        : null;
      const ocMeta = (ocLive && ocLive.meta) || {};

      let txHash = '';
      if (entry.blockchain === 'near' && entry.kind !== 'nep141' && entry.symbol === 'NEAR') {
        txHash = (await contracts.signAndSendNearTransfer({ wallet, receiverId: q.depositAddress, amountNear: amtExact, gasBuffer: ocGasBuf })).txHash;
      } else if (entry.blockchain === 'near' && entry.contractAddress) {
        txHash = (await contracts.executeNearNep141Transfer({ wallet, tokenContract: entry.contractAddress, receiverId: q.depositAddress, amount: amtExact, decimals: entry.decimals || 8, tokenSymbol: entry.symbol, tokenBalance: avail })).txHash;
      } else if (entry.blockchain === 'sol') {
        txHash = !entry.contractAddress || entry.contractAddress === 'So11111111111111111111111111111111111111112'
          ? (await contracts.executeSolanaNativeTransfer({ wallet, toAddress: q.depositAddress, amountSol: amtExact, gasBuffer: ocGasBuf })).txHash
          : (await contracts.executeSolanaSplTransfer({ wallet, mintAddress: entry.contractAddress, toAddress: q.depositAddress, amount: amtExact, decimals: entry.decimals || 6, tokenBalance: avail })).txHash;
      } else if (entry.blockchain === 'btc') {
        const res = await contracts.executeBitcoinTransfer({ wallet, toAddress: q.depositAddress, amountBtc: amtExact, feeDeductMode: 'extra', feeRateSatVb: ocMeta.feeRateSatVb ?? null, gasBuffer: ocGasBuf });
        txHash = res.txHash;
        applyOptimisticChainSpend(wallet, 'btc', amt, Number(res.feeBtc) || 0, txHash);
      } else {
        txHash = (await contracts.executeEvmTransfer({
          wallet,
          chainKey: entry.blockchain,
          toAddress: q.depositAddress,
          amount: amtExact,
          tokenContract: entry.contractAddress,
          decimals: entry.decimals || 18,
          tokenBalance: avail,
          gasBuffer: ocGasBuf,
          gasPriceWei: ocIsNative ? (ocMeta.gasPriceWei ?? null) : null,
          gasLimit: ocIsNative ? (ocMeta.gasLimit ?? null) : null
        })).txHash;
      }

      if (stepper) {
        stepper.setStep(0, 'done', { txHash, chain: entry.blockchain });
        activeStepIdx = 1;
        stepper.setStep(1, 'active');
      }
      if (txHash) {
        recordWalletActivity(wallet, {
          type: 'send',
          symbol: entry.symbol,
          chain: entry.blockchain,
          amount: amt,
          to: q.depositAddress,
          txHash,
          title: t('Hyperliquid 跨链充值', 'Hyperliquid Cross-Chain Deposit')
        });
        await intents.submitExternalDepositTxHash({ depositAddress: q.depositAddress, txHash, nearSenderAccount: wallet.nearNamedAccount || wallet.nearAddress }).catch(() => {});
      }
      if (stepper) {
        stepper.setStep(1, 'done');
        stepper.finish(true, t('跨链充值已发送，正在后台追踪到账状态', 'Deposit sent; tracking arrival in background'));
      }
      startPerpOneClickDepositPolling(q.depositAddress);
      resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']);
      st.perp.fundingQuote = null;
      st.perp.fundingQuoteError = '';
      showToast(`✅ ${t('跨链充值已发送，正在后台追踪到账状态', 'Deposit sent; tracking arrival in background')}`);
      closeAllSheets();
      refreshAllBalancesAsync(false);
    } catch (err) {
      st.perp.fundingQuoteError = formatPerpError(err, '跨链充值失败，请稍后重试', 'Deposit failed. Please try again.');
      if (stepper) {
        stepper.setStep(activeStepIdx, 'error', { error: st.perp.fundingQuoteError });
        stepper.finish(false, st.perp.fundingQuoteError);
      }
      evaluatePerpOneClickUI();
      showToast(st.perp.fundingQuoteError);
    } finally {
      _perpFundingBusy = false;
      evaluatePerpOneClickUI();
    }
  }

  async function executePerpArbBridgeDepositUI() {
    if (_perpFundingBusy) return;
    const st = getState();
    const hl = getHyperliquid();
    const wallet = st.getActiveWallet();
    if (!hl || !wallet) return;
    const pre = evaluatePerpArbDepositUI();
    if (pre && pre.disabled) {
      if (pre.error) showToast(perpFundingText(pre.error));
      return;
    }
    const parseAmt = perpDomainFn('parsePerpAmountInput') || (() => ({ text: '', amount: NaN, exact: NaN }));
    const { text: rawAmtStr, amount: amt, exact: amtExact } = parseAmt($('perp-arb-amount')?.value);
    const arbSteps = [{ title: t('向 Hyperliquid 桥接合约转入 USDC', 'Deposit USDC to Hyperliquid bridge'), chain: 'arb' }];
    const arbDone = t('Arbitrum 充值已提交 (约 1~2 分钟到账)', 'Arbitrum deposit sent (~1-2 min arrival)');
    const arbPreview = {
      title: t('确认 Arbitrum 充值', 'Confirm Arbitrum Deposit'),
      subtitle: `${rawAmtStr || amt} USDC → Hyperliquid`,
      payLabel: t('充值数量', 'Deposit Amount'),
      payAmountText: `${rawAmtStr || amt} USDC`,
      receiveLabel: t('预计到账', 'Est. Arrival'),
      receiveAmountText: `${rawAmtStr || amt} USDC`,
      networkPath: 'Arbitrum → Hyperliquid',
      feeText: t('由 Arbitrum 链扣除 ETH 网络费', 'Paid in ETH on Arbitrum'),
      confirmLabel: t('确认充值', 'Confirm Deposit'),
      steps: arbSteps
    };
    _perpFundingBusy = true;
    applyPerpFundingView({ buttons: { arb: { text: perpFundingL('提交充值中...', 'Depositing...'), disabled: true } } });
    let stepper = null;
    try {
      const authText = `${t('Arbitrum 充值 USDC 至 Hyperliquid', 'Deposit Arbitrum USDC to Hyperliquid')} (${rawAmtStr || amt} USDC)`;
      if (!(await perpFundingPreviewAndAuth(arbPreview, authText))) return;
      stepper = perpFundingStepper(t('正在提交 Arbitrum 充值', 'Depositing via Arbitrum'), arbSteps);
      await ensureEthersLoaded();
      const res = await hl.depositArbUsdcToHlBridge({ wallet, amount: amtExact });
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', chain: 'arb' });
        stepper.finish(true, arbDone);
      }
      if (res && res.txHash) {
        recordWalletActivity(wallet, {
          type: 'send',
          symbol: 'USDC',
          chain: 'arb',
          amount: amt,
          txHash: res.txHash,
          title: t('Hyperliquid Arbitrum 充值', 'Hyperliquid Arbitrum Deposit')
        });
      }
      showToast(`✅ ${arbDone}: ${shortenAddr(res.txHash)}`);
      resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']);
      closeAllSheets();
      refreshAllBalancesAsync(false);
      refreshPerpDataAsync(false).catch(() => {});
      setTimeout(() => refreshPerpDataAsync(false).catch(() => {}), 20000).unref?.();
      setTimeout(() => refreshPerpDataAsync(false).catch(() => {}), 60000).unref?.();
    } catch (err) {
      const msg = formatPerpError(err, 'Arbitrum 充值失败，请稍后重试', 'Arbitrum deposit failed. Please try again.');
      if (stepper) {
        stepper.setStep(0, 'error', { error: msg });
        stepper.finish(false, msg);
      }
      showToast(msg);
    } finally {
      _perpFundingBusy = false;
      evaluatePerpArbDepositUI();
    }
  }

  async function executePerpWithdrawUI() {
    if (_perpFundingBusy) return;
    const st = getState();
    const hl = getHyperliquid();
    const wallet = st.getActiveWallet();
    if (!hl || !wallet) return;
    const pre = evaluatePerpWithdrawUI();
    if (pre && pre.disabled) {
      if (pre.error) showToast(perpFundingText(pre.error));
      return;
    }
    const amt = Number($('perp-withdraw-amount')?.value || 0);
    const withdrawable = st.perp.account ? Number(st.perp.account.withdrawable || 0) : 0;
    const wdSteps = [{ title: t('签名提交 Hyperliquid 提现至 Arbitrum', 'Sign & submit withdrawal to Arbitrum'), chain: 'hype' }];
    const wdDone = t('提现请求已提交至 Arbitrum (约几分钟到账)', 'Withdrawal submitted to Arbitrum');
    const wdPreview = {
      title: t('确认合约提现', 'Confirm Perp Withdrawal'),
      subtitle: `${amt} USDC → Arbitrum`,
      payLabel: t('提现金额', 'Withdraw Amount'),
      payAmountText: `${amt} USDC`,
      networkPath: 'Hyperliquid → Arbitrum',
      feeText: t('由 Hyperliquid 扣除标准跨链费', 'Hyperliquid standard bridge fee'),
      confirmLabel: t('确认提现', 'Confirm Withdraw'),
      steps: wdSteps
    };
    _perpFundingBusy = true;
    applyPerpFundingView({ buttons: { wd: { text: perpFundingL('提现提交中...', 'Withdrawing...'), disabled: true } } });
    let stepper = null;
    try {
      const authText = t('提现 USDC 至 Arbitrum 钱包', 'Withdraw USDC to Arbitrum wallet');
      if (!(await perpFundingPreviewAndAuth(wdPreview, authText))) return;
      stepper = perpFundingStepper(t('正在提交合约提现', 'Submitting Withdrawal'), wdSteps);
      await ensureEthersLoaded();
      const wdRes = await hl.withdrawHlToArbitrum({ wallet, amount: amt, withdrawable });
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (wdRes && wdRes.txHash) || '', chain: 'hype' });
        stepper.finish(true, wdDone);
      }
      showToast(`✅ ${wdDone}`);
      resetFormFields(['perp-oc-amount', 'perp-arb-amount', 'perp-withdraw-amount']);
      closeAllSheets();
      await refreshPerpDataAsync(false).catch(() => {});
    } catch (err) {
      const msg = formatPerpError(err, '提现失败，请稍后重试', 'Withdrawal failed. Please try again.');
      if (stepper) {
        stepper.setStep(0, 'error', { error: msg });
        stepper.finish(false, msg);
      }
      showToast(msg);
    } finally {
      _perpFundingBusy = false;
      evaluatePerpWithdrawUI();
    }
  }
