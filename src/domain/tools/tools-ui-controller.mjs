// Domain 层 · Hub 工具与交易流程控制器（Solana 租金回收、Deep Mining Pro、Tx Preview/Stepper）。
// 零 DOM、零私钥、零 Infra 直接依赖；所有 DOM/硬件/合约端口通过 runtime 注入。

import { buildMiningTelemetryView } from './mining.mjs';
import { buildRentSummaryText, buildRentExecuteLabel, buildRentReclaimView } from './solana-rent.mjs';
import * as defaultTxFlow from '../wallet/tx-flow.mjs';
import * as defaultTxFlowPlan from '../wallet/tx-flow-plan.mjs';

/** 创建 Solana 租金回收 & 粉尘销毁编排控制器。 */
export function createSolRentController(runtime = {}) {
  const {
    getState, getContracts, getChains, t = (zh) => zh, formatBal = (v) => String(v ?? '--'),
    shortenAddr = (a) => String(a || ''), toUserFriendlyError = (_e, zh, en) => t(zh, en),
    getSwapTokenCatalog = () => [], getSymbolPrice = () => null, openSheet = () => {},
    renderPanel = () => {}, setSummaryText = () => {}, setRefreshBusy = () => {}, setExecBusy = () => {},
    openTxPreview = async () => true, showConfirm = async () => true, verifySecurityAuth = async () => true,
    closeTxFlow = () => {}, createTxStepper = () => null, refreshBalances = async () => {},
    showToast = () => {}, scanTimeoutMs = 10000
  } = runtime;

  let _accounts = [];
  let _selectedAtas = new Set();
  let _scanSeq = 0;
  let _reclaimInFlight = false;

  const getPlan = (override) => {
    const chains = getChains();
    return chains && typeof chains.selectReclaimAccounts === 'function'
      ? chains.selectReclaimAccounts({ accounts: _accounts, selectedAtas: override || _selectedAtas })
      : null;
  };

  function openSheetFlow() {
    const wallet = getState()?.getActiveWallet?.();
    if (!wallet || !wallet.solAddress) {
      showToast(t('当前账户暂不支持 Solana 租金回收', 'Solana rent reclaim is not available for this account'));
      return false;
    }
    _accounts = [];
    _selectedAtas = new Set();
    openSheet('sheet-sol-rent');
    scan();
    return true;
  }

  function renderList() {
    const plan = getPlan();
    if (!plan) return null;
    setSummaryText(buildRentSummaryText({ emptyCount: plan.emptyCount, dustCount: plan.dustCount, t }));
    setExecBusy(plan.selectedCount === 0, buildRentExecuteLabel({ selection: plan, t }));
    renderPanel({ accounts: _accounts, selectedAtas: Array.from(_selectedAtas), loading: false });
    return plan;
  }

  async function scan() {
    const st = getState();
    const wallet = st?.getActiveWallet?.();
    const contracts = getContracts();
    if (!wallet || !wallet.solAddress || !contracts || typeof contracts.scanSolanaReclaimableAccounts !== 'function') return false;

    const scanningLabel = t('扫描中...', 'Scanning...');
    setRefreshBusy(true, scanningLabel);
    setExecBusy(true, scanningLabel);
    setSummaryText(scanningLabel);
    renderPanel({ accounts: [], selectedAtas: [], loading: true });

    const tokenByMint = new Map(getSwapTokenCatalog()
      .filter((item) => String(item.blockchain || '').toLowerCase() === 'sol' && item.contractAddress)
      .map((item) => [item.contractAddress, item]));

    const scanSeq = ++_scanSeq;
    const activeWalletId = wallet.id;
    const activeSolAddr = wallet.solAddress;
    const isStale = () => {
      const cur = st.getActiveWallet();
      return scanSeq !== _scanSeq || !cur || cur.id !== activeWalletId || cur.solAddress !== activeSolAddr;
    };

    try {
      const scanPromise = contracts.scanSolanaReclaimableAccounts(activeSolAddr, {
        priceResolver: (mint) => {
          const tk = tokenByMint.get(mint);
          const p = tk ? getSymbolPrice(tk.symbol) : null;
          return p !== null && Number.isFinite(Number(p)) ? Number(p) : null;
        }
      });
      const timeoutPromise = new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error(t('Solana 网络响应超时，请点击刷新重试', 'Solana network timed out, please tap Refresh'))), scanTimeoutMs);
        if (timer && typeof timer.unref === 'function') timer.unref();
      });
      const res = await Promise.race([scanPromise, timeoutPromise]);
      if (isStale()) return false;
      _accounts = (res.accounts || []).map((acc) => ({ ...acc, symbol: tokenByMint.get(acc.mint)?.symbol || shortenAddr(acc.mint) }));
      const chains = getChains();
      _selectedAtas = new Set(chains && typeof chains.defaultRentSelection === 'function' ? chains.defaultRentSelection(_accounts) : []);
      renderList();
      return true;
    } catch (err) {
      if (isStale()) return false;
      setSummaryText('--');
      setExecBusy(true, t('暂不可回收', 'Unavailable'));
      renderPanel({ accounts: [], selectedAtas: [], loading: false, errorMsg: toUserFriendlyError(err, '扫描失败', 'Scan failed') });
      return false;
    } finally {
      if (scanSeq === _scanSeq) setRefreshBusy(false, t('刷新', 'Refresh'));
    }
  }

  function toggleItem(ataAddress, isChecked) {
    if (isChecked) _selectedAtas.add(ataAddress);
    else _selectedAtas.delete(ataAddress);
    renderList();
  }

  async function executeReclaim() {
    if (_reclaimInFlight) return false;
    const wallet = getState()?.getActiveWallet?.();
    const contracts = getContracts();
    const plan = getPlan();
    if (!wallet || !plan || plan.selectedCount === 0 || !contracts || typeof contracts.executeSolanaRentReclaim !== 'function') return false;

    const view = buildRentReclaimView({ selection: plan, t, formatAmount: formatBal });
    _reclaimInFlight = true;
    const reclaimingLabel = t('回收中...', 'Reclaiming...');
    setExecBusy(true, reclaimingLabel, { capturePrev: true });
    let stepper = null;
    try {
      if (!(await openTxPreview(view.preview))) return false;
      if (view.hasBurn && !(await showConfirm(view.burnConfirmMessage, { danger: true, title: view.preview.title }))) {
        closeTxFlow();
        return false;
      }
      if (!(await verifySecurityAuth(wallet, view.promptText))) { closeTxFlow(); return false; }
      stepper = createTxStepper(t('正在回收 Solana 租金', 'Reclaiming Solana Rent'), view.preview.steps);
      if (stepper) stepper.setStep(0, 'active');
      const res = await contracts.executeSolanaRentReclaim({ wallet, accounts: plan.selected });
      const firstHash = res.txHashes?.[0] || '';
      const successMsg = `${t('已回收', 'Reclaimed')} +${res.reclaimedSol.toFixed(4)} SOL (${res.closedCount} ${t('个账户', 'accounts')})`;
      if (stepper) { stepper.setStep(0, 'done', { txHash: firstHash, chain: 'sol' }); stepper.finish(true, successMsg); }
      showToast(`✅ ${successMsg}${firstHash ? `: ${shortenAddr(firstHash)}` : ''}`);
      await scan();
      refreshBalances(false);
      return true;
    } catch (err) {
      const errMsg = toUserFriendlyError(err, '租金回收失败', 'Rent reclaim failed');
      if (stepper) { stepper.setStep(0, 'error', { error: errMsg }); stepper.finish(false, errMsg); }
      showToast(errMsg);
      await scan().catch(() => {});
      return false;
    } finally {
      _reclaimInFlight = false;
      setExecBusy(_selectedAtas.size === 0, null, { restorePrevIfMatches: reclaimingLabel });
    }
  }

  return {
    openSheet: openSheetFlow, scan, renderList, toggleItem, executeReclaim,
    isReclaimBusy: () => _reclaimInFlight,
    getAccounts: () => _accounts,
    getSelectedAtas: () => Array.from(_selectedAtas)
  };
}

/** 创建 Deep Mining Pro 控制器（矿工收藏、矿池切换、算力/收益查询代际守卫、静态 Web 提示）。 */
export function createMiningController(runtime = {}) {
  const {
    getState, getMining = () => null, ensureMiningLoaded = async () => null,
    t = (zh) => zh, formatBal = (v) => String(v ?? '--'),
    toUserFriendlyError = (_e, zh, en) => t(zh, en), isStaticWeb = () => false,
    openSheet = () => {}, readAddressInput = () => '', writeAddressInput = () => {},
    setQueryBusy = () => {}, renderWatchlist = () => {}, renderPoolSelector = () => {},
    renderNetworkBar = () => {}, renderTelemetry = () => {}, showToast = () => {}
  } = runtime;

  let _queryGen = 0;

  async function refreshNetworkBar() {
    const st = getState();
    const mining = getMining() || await ensureMiningLoaded();
    if (!mining) return false;
    try {
      st.mining.networkStats = await mining.fetchNetworkAndPoolTelemetry();
      renderNetworkBar();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function runDeepQuery(triggerTarget = null) {
    const st = getState();
    const mining = getMining() || await ensureMiningLoaded();
    const addr = String(readAddressInput() || '').trim();
    if (!addr) {
      showToast(t('请输入 prl1p... 矿工地址', 'Enter prl1p... miner address'));
      return false;
    }
    if (!mining) return false;
    const myGen = ++_queryGen;
    st.mining.minerAddress = addr;
    st.mining.loading = true;
    st.mining.telemetry = null;
    renderTelemetry();
    setQueryBusy(true, t('查询中...', 'Querying...'), triggerTarget);
    try {
      const tel = await mining.queryMinerDeepStats(addr, st.mining.poolKey);
      if (myGen !== _queryGen) return false;
      st.mining.loading = false;
      st.mining.telemetry = tel;
      renderTelemetry();
      if (tel && tel.hashrateCurrent === null && tel.unpaidBalancePrl === null && (tel.workersOnlineCount === null || tel.workersOnlineCount === 0)) {
        if (isStaticWeb()) showToast(t('网页版暂无法直接连接矿池，请使用原生 App 查看矿机状态', 'Pool status is unavailable in web view; please use the native App'));
      }
      return true;
    } catch (err) {
      if (myGen !== _queryGen) return false;
      st.mining.loading = false;
      renderTelemetry();
      const errMsg = toUserFriendlyError(err, '矿工数据查询失败', 'Miner query failed');
      showToast(isStaticWeb() ? t('网页版暂无法直接连接矿池，请使用原生 App 查看矿机状态', 'Pool status is unavailable in web view; please use the native App') : errMsg);
      return false;
    } finally {
      if (myGen === _queryGen && st.mining.loading) { st.mining.loading = false; renderTelemetry(); }
      if (myGen === _queryGen) setQueryBusy(false, t('查询', 'Query'), triggerTarget);
    }
  }

  async function openSheetFlow() {
    const st = getState();
    const wallet = st?.getActiveWallet?.();
    const activeId = wallet ? wallet.id : null;
    const walletChanged = Boolean(wallet && st.mining._boundWalletId !== activeId);
    if (walletChanged) { st.mining.telemetry = null; st.mining._boundWalletId = activeId; }
    if (wallet && wallet.address && (!readAddressInput() || walletChanged)) {
      writeAddressInput(wallet.address);
      st.mining.minerAddress = wallet.address;
    }
    openSheet('sheet-mining-pro');
    await ensureMiningLoaded();
    renderWatchlist();
    renderPoolSelector();
    renderTelemetry();
    refreshNetworkBar();
    if (readAddressInput() && !st.mining.telemetry) runDeepQuery();
  }

  function setPoolKey(poolKey) {
    getState().mining.poolKey = poolKey;
    renderPoolSelector();
    runDeepQuery();
  }

  function selectSavedMiner(addr) {
    writeAddressInput(addr);
    runDeepQuery();
  }

  async function saveCurrentAddress() {
    const mining = getMining() || await ensureMiningLoaded();
    const addr = String(readAddressInput() || '').trim();
    if (!addr || !mining) return false;
    try {
      mining.addSavedMinerAddress(addr, '', getState().mining.poolKey);
      renderWatchlist();
      showToast(t('已加入矿工收藏列表', 'Saved to watchlist'));
      return true;
    } catch (err) {
      showToast(toUserFriendlyError(err, '无效 Pearl 地址', 'Invalid Pearl address'));
      return false;
    }
  }

  async function removeSavedMiner(addr) {
    const mining = getMining() || await ensureMiningLoaded();
    if (!mining) return false;
    mining.removeSavedMinerAddress(addr);
    renderWatchlist();
    return true;
  }

  function buildTelemetryView() {
    const st = getState();
    return buildMiningTelemetryView({ telemetry: st.mining.telemetry, poolKey: st.mining.poolKey, t, formatAmount: formatBal });
  }

  return {
    openSheet: openSheetFlow, refreshNetworkBar, setPoolKey, selectSavedMiner,
    saveCurrentAddress, removeSavedMiner, runDeepQuery, buildTelemetryView
  };
}

/** 创建交易预览与步骤条 UI 编排控制器（单态机守护防顶替 + 承诺结算）。 */
export function createTxFlowUiController(runtime = {}) {
  const {
    getState, t = (zh) => zh, shortenAddr = (a) => String(a || ''),
    resolveRecipient = () => '', isDirectOneClickQuote = () => false,
    getExplorerUrl = () => '', toUserFriendlyError = (err, zh) => String(err || zh),
    getTxFlowDomain = () => ({ ...defaultTxFlow, ...defaultTxFlowPlan }),
    hasMountTarget = () => false, setSheetOpen = () => {}, mountModal = () => {},
    bindBackdropOnce = () => {}, onWarn = () => {}
  } = runtime;

  let _resolve = null;
  let _backdropBound = false;
  let _state = null;

  const txFn = (name) => {
    const dom = getTxFlowDomain();
    const fn = dom && dom[name];
    if (typeof fn !== 'function') throw Object.assign(new Error(`Tx-flow domain unavailable: ${name}`), { code: 'TX_FLOW_DOMAIN_UNAVAILABLE' });
    return fn;
  };
  const flowState = () => (_state || (_state = txFn('createTxFlowState')()));
  const transitionMode = (action) => {
    try { _state = txFn('transitionTxFlow')(flowState(), action); return true; }
    catch (e) { onWarn((e && e.code) || action); return false; }
  };

  function closeModal() {
    transitionMode('close');
    if (_resolve) { const pending = _resolve; _resolve = null; try { pending(false); } catch (_) {} }
    setSheetOpen(false);
    mountModal({ open: false });
  }

  function buildSwapPlan(input) {
    const st = getState();
    return txFn('buildSwapTxFlowPlan')(Object.assign({}, input, {
      amountOut: st.swap.amountOut, slippageBps: input.slippageBps || st.swap.slippageBps
    }), { t, shortenAddr, resolveRecipient, isDirectOneClickQuote });
  }

  function openPreviewModal(previewConfig) {
    if (!hasMountTarget()) return Promise.resolve(true);
    if (_resolve) { const prev = _resolve; _resolve = null; prev(false); }
    if (!transitionMode('open_preview')) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (confirmed) => {
        if (settled) { if (!confirmed && flowState().mode === 'preview') closeModal(); return; }
        settled = true;
        _resolve = null;
        if (!confirmed) closeModal();
        resolve(Boolean(confirmed));
      };
      _resolve = finish;
      if (!_backdropBound) {
        _backdropBound = true;
        bindBackdropOnce(() => { if (_resolve) _resolve(false); else if (flowState().mode === 'preview') closeModal(); });
      }
      setSheetOpen(true);
      mountModal({ open: true, mode: 'preview', preview: previewConfig || {}, onCancel: () => finish(false), onConfirm: () => finish(true) });
    });
  }

  function createStepper(titleOrConfig, initialSteps = []) {
    const cfg = (titleOrConfig && typeof titleOrConfig === 'object' && !Array.isArray(titleOrConfig))
      ? titleOrConfig : { title: titleOrConfig, steps: initialSteps };
    const stepsInput = Array.isArray(cfg.steps) ? cfg.steps : initialSteps;
    if (!hasMountTarget()) return { setStep() {}, finish() {}, close() {} };
    let stepper = txFn('createTxFlowStepperState')({ title: cfg.title || t('正在执行交易', 'Executing Transaction'), steps: stepsInput });
    const renderStepper = () => {
      if (!transitionMode(stepper.finished ? 'finish_stepper' : 'start_stepper')) return;
      setSheetOpen(true);
      mountModal({ open: true, mode: 'stepper', stepper: txFn('buildTxFlowStepperView')(stepper), onClose: () => closeModal() });
    };
    renderStepper();
    return {
      setStep(index, status, opts = {}) {
        try {
          stepper = txFn('applyTxFlowStepUpdate')(stepper, index, status, {
            desc: opts.desc, txHash: opts.txHash, chain: opts.chain, explorerUrl: opts.explorerUrl,
            error: opts.error ? toUserFriendlyError(opts.error, '该步骤执行失败，请稍后重试', 'Step failed. Please try again.') : ''
          }, { getExplorerUrl });
        } catch (e) { onWarn((e && e.code) || `setStep:${index}`); return; }
        renderStepper();
      },
      finish(ok, summaryOrOpts = '') { stepper = txFn('applyTxFlowFinish')(stepper, ok, summaryOrOpts); renderStepper(); },
      close() { closeModal(); }
    };
  }

  return {
    isBusy: () => txFn('isTxFlowBusy')(flowState()),
    getChainName: (k) => txFn('resolveTxFlowChainName')(k),
    formatUsd: (v) => txFn('formatTxFlowUsd')(v),
    formatNum: (v, d = 6) => txFn('formatTxFlowNum')(v, d),
    closeModal, buildSwapPlan, openPreviewModal, createStepper
  };
}
