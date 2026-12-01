  // ==================== Solana Rent Reclaim & Dust Burn ====================
  // 选择计划（空账户/粉尘/WSOL 判定、可回收 SOL）在 src/chains/solana/rent.mjs；
  // 确认文案/预览/销毁警告在 src/domain/tools/solana-rent.mjs（浏览器走 NearCAExecution，Node 旧测试 require 同一模块）。
  // 本分片只留扫描编排、选择态、执行编排（预览/鉴权/步进器/toast）与 DOM。

  let _solRentScanAccounts = [];
  let _solRentSelectedAtas = new Set();
  let _solRentScanSeq = 0;
  let _solRentReclaimInFlight = false;

  let _solRentDomain;
  function getSolRentDomain() {
    if (_solRentDomain === undefined) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null;
      const chains = (bridge && bridge.solana) || safeRequire('./chains/solana/rent.mjs') || null;
      const tools = (bridge && bridge.tools) || safeRequire('./domain/tools/solana-rent.mjs') || null;
      if (!chains || !tools) console.warn('[sol-rent] Domain/Chains rent helpers unavailable (NearCAExecution.solana / .tools)');
      _solRentDomain = { chains, tools };
    }
    return _solRentDomain;
  }

  function solRentFw() {
    return (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
  }

  function solRentPlan(selectedOverride) {
    const { chains } = getSolRentDomain();
    if (!chains || typeof chains.selectReclaimAccounts !== 'function') return null;
    return chains.selectReclaimAccounts({
      accounts: _solRentScanAccounts,
      selectedAtas: selectedOverride || _solRentSelectedAtas
    });
  }

  function openSolRentReclaimSheet() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet || !wallet.solAddress) {
      showToast(t('当前账户暂不支持 Solana 租金回收', 'Solana rent reclaim is not available for this account'));
      return;
    }
    _solRentScanAccounts = [];
    _solRentSelectedAtas = new Set();
    openSheet('sheet-sol-rent');
    scanSolRentReclaimUI();
  }

  async function scanSolRentReclaimUI() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const contracts = getContracts();
    const listEl = $('sol-rent-list');
    const sumEl = $('sol-rent-summary');
    if (!wallet || !wallet.solAddress || !contracts || typeof contracts.scanSolanaReclaimableAccounts !== 'function') return;

    const fw = solRentFw();
    const refreshBtn = $('btn-refresh-sol-rent');
    const execBtn = $('btn-execute-sol-rent');
    const loadingZh = '扫描中...';
    const loadingEn = 'Scanning...';
    let prevRefreshTxt = '';
    if (refreshBtn) {
      if (!refreshBtn.dataset) refreshBtn.dataset = {};
      if (!refreshBtn.disabled) {
        const raw = String(refreshBtn.textContent || '').trim();
        if (raw && raw !== loadingZh && raw !== loadingEn) {
          refreshBtn.dataset.baseLabel = raw;
        }
      }
      prevRefreshTxt = refreshBtn.dataset.baseLabel || '';
      refreshBtn.disabled = true;
      refreshBtn.textContent = t(loadingZh, loadingEn);
    }
    if (execBtn) {
      execBtn.disabled = true;
      execBtn.textContent = t(loadingZh, loadingEn);
    }
    if (sumEl) sumEl.textContent = t(loadingZh, loadingEn);
    if (listEl && fw && typeof fw.mountSolRentPanel === 'function') {
      fw.mountSolRentPanel(listEl, { accounts: [], selectedAtas: [], loading: true, isEn: st.lang === 'en', formatBal });
    }

    const tokenByMint = new Map(getSwapTokenCatalog()
      .filter((item) => String(item.blockchain || '').toLowerCase() === 'sol' && item.contractAddress)
      .map((item) => [item.contractAddress, item]));

    const scanSeq = ++_solRentScanSeq;
    const activeWalletId = wallet.id;
    const activeSolAddr = wallet.solAddress;
    const isStaleScan = () => {
      const cur = st.getActiveWallet();
      return scanSeq !== _solRentScanSeq || !cur || cur.id !== activeWalletId || cur.solAddress !== activeSolAddr;
    };

    try {
      const scanPromise = contracts.scanSolanaReclaimableAccounts(activeSolAddr, {
        priceResolver: (mint) => {
          const tk = tokenByMint.get(mint);
          if (!tk) return null;
          const p = getSymbolPrice(tk.symbol);
          return p !== null && Number.isFinite(Number(p)) ? Number(p) : null;
        }
      });
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(t('Solana 网络响应超时，请点击刷新重试', 'Solana network timed out, please tap Refresh'))), 10000)
      );
      const res = await Promise.race([scanPromise, timeoutPromise]);
      if (isStaleScan()) return;
      _solRentScanAccounts = (res.accounts || []).map((acc) => {
        const tk = tokenByMint.get(acc.mint);
        return { ...acc, symbol: tk ? tk.symbol : shortenAddr(acc.mint) };
      });
      const { chains } = getSolRentDomain();
      const defaults = chains && typeof chains.defaultRentSelection === 'function' ? chains.defaultRentSelection(_solRentScanAccounts) : [];
      _solRentSelectedAtas = new Set(defaults);
      renderSolRentList();
    } catch (err) {
      if (isStaleScan()) return;
      if (sumEl) sumEl.textContent = '--';
      if (execBtn) {
        execBtn.disabled = true;
        execBtn.textContent = t('暂不可回收', 'Unavailable');
      }
      if (listEl && fw && typeof fw.mountSolRentPanel === 'function') {
        const errText = toUserFriendlyError(err, '扫描失败', 'Scan failed');
        fw.mountSolRentPanel(listEl, { accounts: [], selectedAtas: [], loading: false, errorMsg: errText, isEn: st.lang === 'en', formatBal });
      }
    } finally {
      if (refreshBtn && scanSeq === _solRentScanSeq) {
        refreshBtn.disabled = false;
        const base = (refreshBtn.dataset && refreshBtn.dataset.baseLabel) || prevRefreshTxt;
        refreshBtn.textContent = base || t('刷新', 'Refresh');
      }
    }
  }

  function renderSolRentList() {
    const listEl = $('sol-rent-list');
    if (!listEl) return;
    const { tools } = getSolRentDomain();
    const plan = solRentPlan();
    if (!plan || !tools) return;

    const sumEl = $('sol-rent-summary');
    const execBtn = $('btn-execute-sol-rent');
    if (sumEl) sumEl.textContent = tools.buildRentSummaryText({ emptyCount: plan.emptyCount, dustCount: plan.dustCount, t });
    if (execBtn) {
      execBtn.disabled = plan.selectedCount === 0;
      execBtn.textContent = tools.buildRentExecuteLabel({ selection: plan, t });
    }

    const fw = solRentFw();
    if (fw && typeof fw.mountSolRentPanel === 'function') {
      fw.mountSolRentPanel(listEl, {
        accounts: _solRentScanAccounts,
        selectedAtas: Array.from(_solRentSelectedAtas),
        loading: false,
        isEn: getState().lang === 'en',
        formatBal
      });
    }
  }

  function toggleSolRentItem(ataAddress, isChecked) {
    if (isChecked) _solRentSelectedAtas.add(ataAddress);
    else _solRentSelectedAtas.delete(ataAddress);
    renderSolRentList();
  }

  async function executeSolRentReclaimUI() {
    if (_solRentReclaimInFlight) return;
    const st = getState();
    const wallet = st.getActiveWallet();
    const contracts = getContracts();
    const { tools } = getSolRentDomain();
    const plan = solRentPlan();
    if (!wallet || !plan || plan.selectedCount === 0 || !contracts || typeof contracts.executeSolanaRentReclaim !== 'function') return;
    if (!tools) return;

    const view = tools.buildRentReclaimView({ selection: plan, t, formatAmount: formatBal });
    _solRentReclaimInFlight = true;
    const btn = $('btn-execute-sol-rent');
    const prevTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('回收中...', 'Reclaiming...');
    }
    let stepper = null;
    const solSteps = view.preview.steps;
    try {
      if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(view.preview))) return;
      if (view.hasBurn && !(await showConfirmDialogAsync(view.burnConfirmMessage, {
        danger: true,
        title: view.preview.title
      }))) {
        if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
        return;
      }
      if (!(await verifySecurityAuthAsync(wallet, view.promptText))) {
        if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
        return;
      }
      stepper = typeof createTxStepperController === 'function'
        ? createTxStepperController(t('正在回收 Solana 租金', 'Reclaiming Solana Rent'), solSteps)
        : null;
      if (stepper) stepper.setStep(0, 'active');
      const res = await contracts.executeSolanaRentReclaim({ wallet, accounts: plan.selected });
      const firstHash = res.txHashes && res.txHashes[0] ? res.txHashes[0] : '';
      const successMsg = `${t('已回收', 'Reclaimed')} +${res.reclaimedSol.toFixed(4)} SOL (${res.closedCount} ${t('个账户', 'accounts')})`;
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: firstHash, chain: 'sol' });
        stepper.finish(true, successMsg);
      }
      showToast(`✅ ${successMsg}${firstHash ? `: ${shortenAddr(firstHash)}` : ''}`);
      await scanSolRentReclaimUI();
      refreshAllBalancesAsync(false);
    } catch (err) {
      const errMsg = toUserFriendlyError(err, '租金回收失败', 'Rent reclaim failed');
      if (stepper) {
        stepper.setStep(0, 'error', { error: errMsg });
        stepper.finish(false, errMsg);
      }
      showToast(errMsg);
      await scanSolRentReclaimUI().catch(() => {});
    } finally {
      _solRentReclaimInFlight = false;
      if (btn && _solRentSelectedAtas.size > 0) {
        btn.disabled = false;
      }
      if (btn && btn.textContent === t('回收中...', 'Reclaiming...')) {
        btn.textContent = prevTxt;
      }
    }
  }
