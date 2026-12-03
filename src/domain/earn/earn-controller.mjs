// Domain 层 · Earn / 流动性质押页完整控制器编排（零 DOM、零私钥、零 Infra 直接依赖）。
// 所有 DOM 读写、弹窗、合约调用、余额刷新均通过 runtime ports 注入；纯计算复用同层 pools/available/execute/actions/errors。

import {
  formatPoolApyText,
  resolvePoolStakersText,
  getPoolCategoryMeta,
  getFilteredStakingPools,
  resolvePoolUnitRate,
  computeEarnOutputAmount,
  buildEarnLockupNotice,
  buildStakePreviewView,
  buildStakingPoolSnapshot,
  mergeStakingPoolSnapshot
} from './pools.mjs';
import { resolveEarnPoolAvailableBalance, resolveEarnMaxSpend } from './available.mjs';
import { buildEarnPositionItems } from './position-items.mjs';
import { planEarnPositionAction, buildEarnRedeemPreviewView, assertEarnTxHash } from './actions.mjs';
import { buildStakePreflightPlan, assertStakePreconditions } from './execute.mjs';
import { describeEarnError } from './errors.mjs';

const EARN_ACTION_LABELS = Object.freeze({
  near_unstake: ({ t, target }) => `${t('解质押 NEAR', 'Unstake NEAR')} (${target})`,
  near_withdraw: ({ t, target }) => `${t('提取 NEAR', 'Withdraw NEAR')} (${target})`,
  sol_validator_deactivate: ({ t, target }) => `${t('解质押 SOL 验证节点', 'Deactivate SOL Stake')} (${String(target).split('|')[0]?.slice(0, 8) || ''})`,
  sol_validator_withdraw: ({ t, target }) => `${t('提取 SOL 验证节点', 'Withdraw SOL Stake')} (${String(target).split('|')[0]?.slice(0, 8) || ''})`,
  aave_withdraw: ({ t, target }) => `${t('提取 Aave V3 存款', 'Withdraw Aave V3')} (${target})`,
  burrow_withdraw: ({ t }) => t('提取 Burrow 存款', 'Withdraw Burrow'),
  orhea_claim: ({ t }) => t('领取 RHEA 到期兑换', 'Claim Matured RHEA'),
  xrhea_unstake: ({ t }) => t('解质押 xRHEA', 'Unstake xRHEA'),
  xrhea_claim: ({ t }) => t('领取已解锁 RHEA', 'Claim Unlocked RHEA'),
  near_lst_unstake: ({ t, target }) => `${t('解质押 NEAR LST', 'Unstake NEAR LST')} (${String(target).split('|')[0] || ''})`,
  near_lst_withdraw: ({ t, target }) => `${t('提取 NEAR LST', 'Withdraw NEAR LST')} (${target})`,
  jup_dao_toggle: ({ t }) => t('开启 JUP 30天解锁', 'Start JUP 30d Unlock'),
  jup_dao_withdraw: ({ t }) => t('提取已解锁 JUP', 'Withdraw JUP'),
  lst_exit: ({ t, target }) => `${t('换回流动性质押', 'Exit LST')} (${String(target).split('|')[0] || ''})`,
  erc4626_cooldown: ({ t }) => t('发起 sUSDe 冷却解锁', 'Cooldown sUSDe'),
  erc4626_unstake: ({ t }) => t('提取已冷却 sUSDe', 'Unstake sUSDe'),
  erc4626_redeem: ({ t }) => t('赎回金库资产', 'Redeem Vault')
});

function pickFriendlyError(contracts, err, t, zh, en) {
  return contracts && typeof contracts.toUserFriendlyError === 'function'
    ? contracts.toUserFriendlyError(err, zh, en)
    : t(zh, en);
}

/** 构造 Earn 持仓操作确认文案（供安全鉴权与预览标题使用）。 */
export function buildEarnActionAuthLabel({ actionType, actionTarget, customAmount, t, formatBal } = {}) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  const fmt = typeof formatBal === 'function' ? formatBal : (v) => String(v ?? '');
  const builder = EARN_ACTION_LABELS[actionType];
  const baseLabel = builder ? builder({ t: tr, target: actionTarget }) : tr('确认质押赎回操作', 'Confirm Stake Redemption');
  const num = Number(customAmount);
  return customAmount !== null && customAmount !== undefined && Number.isFinite(num) && num > 0
    ? `${baseLabel} · ${fmt(num, 4)}`
    : baseLabel;
}

/** 构造单个质押池卡片视图模型（缺值一律返回 `--`，不造假 APY/TVL）。 */
export function buildEarnPoolViewModel({ pool, wallet, contracts, t, formatPoolTvl, getPoolIconUrl } = {}) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  return {
    id: pool?.id || '',
    apyText: formatPoolApyText(pool, tr),
    availBalance: resolveEarnPoolAvailableBalance({ wallet, pool, contracts }),
    tvlText: typeof formatPoolTvl === 'function' ? formatPoolTvl(pool) : (pool?.tvlText || '--'),
    stakersText: resolvePoolStakersText(pool),
    catMeta: getPoolCategoryMeta(pool, tr),
    iconUrl: typeof getPoolIconUrl === 'function' ? getPoolIconUrl(pool) : (pool?.icon || '')
  };
}

/** 创建 Earn / 流动性质押页编排控制器（状态机、防重入锁、SWR 同步、前置校验与步进器协同）。 */
export function createEarnController(runtime = {}) {
  const {
    getState, getContracts, t = (zh) => zh, formatBal = (v) => String(v ?? '--'),
    shortenAddr = (a) => String(a || ''), getPoolIconUrl = (p) => p?.icon || '',
    formatPoolTvl = (p) => p?.tvlText || '--', getTxFlowChainName = (c) => String(c || '').toUpperCase(),
    readSwrSnapshot = () => null, writeSwrSnapshot = () => {}, now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id),
    scheduleBgRefresh = () => {}, renderEarnView = () => {}, renderTokenDetailIfOpen = () => {},
    openEarnSheet = () => {}, setFilterPillsUi = () => {}, setSearchInputUi = () => {},
    setAmountInputUi = () => {}, readAmountInputUi = () => '', setEstOutUi = () => {},
    setLockupNoticeUi = () => {}, setReceiptUi = () => {}, setStakeBusyUi = () => {},
    setRefreshBusyUi = () => {}, setActionBusyUi = () => {}, openTxPreview = async () => true,
    verifySecurityAuth = async () => true, closeTxFlow = () => {}, createTxStepper = () => null,
    ensureEthersLoaded = async () => {}, recordActivity = () => {}, refreshBalances = async () => {},
    showToast = () => {}
  } = runtime;

  let _lastSwrRef = null;
  let _searchTimer = null;
  let _refreshSeq = 0;
  let _feedbackRefreshSeq = 0;
  let _stakeInFlight = false;
  let _actionInFlight = false;

  const hasPools = (arr) => Array.isArray(arr) && arr.length > 0;

  const getActivePool = (st, contracts) => {
    const pools = hasPools(st?.staking?.pools) ? st.staking.pools : (contracts?.STAKING_POOLS || []);
    return (contracts?.findStakingPool && contracts.findStakingPool(st?.staking?.selectedPoolId))
      || pools.find((p) => p.id === st?.staking?.selectedPoolId) || pools[0] || null;
  };

  function syncPoolsSwr(st = getState(), contracts = getContracts()) {
    if (!st || !st.staking) return;
    if (!hasPools(st.staking.pools) && typeof st.loadCachedStakingMetrics === 'function') {
      try { st.loadCachedStakingMetrics(); } catch (_) {}
    }
    if (!hasPools(st.staking.pools)) {
      try {
        const merged = hasPools(contracts?.STAKING_POOLS)
          ? mergeStakingPoolSnapshot({ pools: contracts.STAKING_POOLS, snapshot: readSwrSnapshot(), now })
          : null;
        if (hasPools(merged)) st.staking.pools = merged;
      } catch (_) {}
    }
    if (Array.isArray(st.staking.pools) && st.staking.pools.length > 0 && st.staking.pools !== _lastSwrRef) {
      _lastSwrRef = st.staking.pools;
      if (typeof st.saveCachedStakingMetrics === 'function') {
        try { st.saveCachedStakingMetrics(st.staking.pools); } catch (_) {}
      } else {
        try { writeSwrSnapshot(buildStakingPoolSnapshot({ pools: st.staking.pools })); } catch (_) {}
      }
    }
  }

  function buildRenderPlan() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st?.getActiveWallet?.();
    if (!wallet || !contracts) return null;
    syncPoolsSwr(st, contracts);
    const allPools = hasPools(st.staking.pools) ? st.staking.pools : (contracts.STAKING_POOLS || []);
    const activeFilter = st.staking.filter || 'featured';
    const searchQuery = st.staking.search || '';
    const filteredPools = getFilteredStakingPools(allPools, activeFilter, searchQuery);
    const posItems = buildEarnPositionItems({ wallet, t, formatBal });
    const poolViews = filteredPools.map((pool) => buildEarnPoolViewModel({ pool, wallet, contracts, t, formatPoolTvl, getPoolIconUrl }));
    const activePool = allPools.find((p) => p.id === st.staking.selectedPoolId)
      || (contracts.findStakingPool && contracts.findStakingPool(st.staking.selectedPoolId))
      || filteredPools[0] || allPools[0] || null;
    if (activePool && st.staking.selectedPoolId !== activePool.id) st.staking.selectedPoolId = activePool.id;
    const avail = activePool ? resolveEarnPoolAvailableBalance({ wallet, pool: activePool, contracts }) : null;
    const lockDays = Number(st.staking.lockDays || 181);
    const unitRate = activePool ? resolvePoolUnitRate(activePool, lockDays) : null;
    return {
      wallet, allPools, activeFilter, searchQuery, filteredPools, posItems, poolViews, activePool, avail, unitRate,
      unitRateText: activePool && unitRate !== null ? `1 ${activePool.inSymbol} = ${unitRate.toFixed(4)} ${activePool.outSymbol}` : '--',
      lockDays, lockupNotice: activePool ? buildEarnLockupNotice(activePool, t) : ''
    };
  }

  function setFilter(filterKey) {
    if (_searchTimer) { clearTimer(_searchTimer); _searchTimer = null; }
    const st = getState();
    st.staking.filter = String(filterKey || 'featured').toLowerCase();
    st.staking.search = '';
    setSearchInputUi('');
    setFilterPillsUi(st.staking.filter, '');
    renderEarnView();
  }

  function handleSearch(query, useDebounce = false) {
    getState().staking.search = String(query || '');
    if (_searchTimer) { clearTimer(_searchTimer); _searchTimer = null; }
    if (useDebounce && typeof setTimer === 'function') {
      _searchTimer = setTimer(() => { _searchTimer = null; renderEarnView(); }, 150);
      if (_searchTimer && typeof _searchTimer.unref === 'function') _searchTimer.unref();
      return;
    }
    renderEarnView();
  }

  function selectLockTier(days) {
    getState().staking.lockDays = Number(days) || 181;
    renderEarnView();
  }

  function updateEstimatedOut(rawValue = readAmountInputUi()) {
    const st = getState();
    const activePool = getActivePool(st, getContracts());
    const strVal = rawValue === undefined || rawValue === null ? '' : String(rawValue);
    st.staking.amountIn = strVal;
    if (!activePool) return '--';
    const estimate = computeEarnOutputAmount({ amount: Number(strVal || 0), rate: resolvePoolUnitRate(activePool, st.staking.lockDays || 181) });
    const text = estimate !== null ? `${formatBal(estimate, 5)} ${activePool.outSymbol}` : '--';
    setEstOutUi(text);
    return text;
  }

  function selectPool(poolId) {
    const st = getState();
    const contracts = getContracts();
    st.staking.selectedPoolId = poolId;
    st.staking.amountIn = '';
    setAmountInputUi('');
    setEstOutUi('--');
    setReceiptUi(null);
    const pool = contracts?.findStakingPool?.(poolId) || (st.staking.pools || []).find((p) => p.id === poolId);
    setLockupNoticeUi(buildEarnLockupNotice(pool, t));
    renderEarnView();
    openEarnSheet();
  }

  function setMaxAmount() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st?.getActiveWallet?.();
    const activePool = wallet && contracts ? getActivePool(st, contracts) : null;
    if (!activePool) return null;
    const avail = resolveEarnPoolAvailableBalance({ wallet, pool: activePool, contracts });
    const spend = resolveEarnMaxSpend({ pool: activePool, available: avail });
    if (!spend.ok) return null;
    setAmountInputUi(spend.value);
    updateEstimatedOut(spend.value);
    return spend.value;
  }

  async function refreshMetrics(showFeedback = false) {
    const st = getState();
    const contracts = getContracts();
    if (st.staking.loading && !showFeedback) return;
    st.staking.loading = true;
    const reqSeq = ++_refreshSeq;
    const fbSeq = showFeedback ? ++_feedbackRefreshSeq : 0;
    if (showFeedback) setRefreshBusyUi(true, t('刷新中...', 'Refreshing...'));
    try {
      const pools = await contracts.fetchLiveStakingMetrics({
        useCache: !showFeedback && Boolean(st.staking.pools),
        onFastUpdate: (fastPools) => {
          if (reqSeq === _refreshSeq && Array.isArray(fastPools) && fastPools.length > 0) {
            st.staking.pools = fastPools;
            renderEarnView();
          }
        }
      });
      if (reqSeq !== _refreshSeq) return;
      st.staking.pools = pools;
      if (typeof st.saveCachedStakingMetrics === 'function') st.saveCachedStakingMetrics(pools);
      renderEarnView();
      renderTokenDetailIfOpen();
      if (showFeedback) showToast(t('已同步实时质押年化', 'Staking APY synced'));
    } catch (err) {
      if (reqSeq === _refreshSeq && showFeedback) {
        showToast(pickFriendlyError(contracts, err, t, '获取质押利率失败，请稍后重试', 'Failed to refresh APY. Please try again.'));
      }
    } finally {
      if (reqSeq === _refreshSeq) st.staking.loading = false;
      if (showFeedback && fbSeq === _feedbackRefreshSeq) setRefreshBusyUi(false, t('刷新利率', 'Refresh APY'));
    }
  }

  async function executeStakeInner() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st?.getActiveWallet?.();
    if (!wallet || !contracts) return false;
    const pool = getActivePool(st, contracts);
    const amt = Number(readAmountInputUi() || 0);
    const avail = resolveEarnPoolAvailableBalance({ wallet, pool, contracts });

    const preflightPlan = buildStakePreflightPlan({
      pool, amount: amt, available: avail, wallet,
      readWrappedBalance: (p) => (contracts.resolveWalletPoolTokenBalance ? contracts.resolveWalletPoolTokenBalance(wallet, { ...p, isTokenStake: true, useNativeOrPrecompile: false }) : null),
      gasBuffers: contracts.DEFAULT_GAS_BUFFERS
    });
    if (!preflightPlan) {
      showToast(t('质押池不可用，请刷新页面后重试', 'Staking pool unavailable, please refresh and retry'));
      return false;
    }
    try {
      assertStakePreconditions(preflightPlan.preflight);
      contracts.validateSufficientChainBalance({ wallet, ...preflightPlan.validate });
    } catch (err) {
      const msg = describeEarnError(err, t, { chainLabel: pool.chainLabel, symbol: pool.inSymbol, evm: pool.chain !== 'near' })
        || pickFriendlyError(contracts, err, t, '无法发起质押，请检查余额后重试', 'Unable to stake. Please check your balance and try again.');
      showToast(msg);
      return false;
    }

    const stakePreview = buildStakePreviewView({ pool, amount: amt, apyMap: st.staking.apyMap, lockDays: st.staking.lockDays || 181, chainName: getTxFlowChainName(pool.chain), t });
    if (!stakePreview) {
      showToast(t('质押预览不可用，请刷新页面后重试', 'Stake preview unavailable, please refresh and retry'));
      return false;
    }
    if (!(await openTxPreview(stakePreview))) return false;
    if (!(await verifySecurityAuth(wallet, `${t('确认质押', 'Confirm stake')} ${amt} ${pool.inSymbol}`))) {
      closeTxFlow();
      return false;
    }

    const stepper = createTxStepper(t('正在执行质押', 'Executing Stake'), stakePreview.steps);
    if (stepper) stepper.setStep(0, 'active');
    setStakeBusyUi(true, t('质押提交中...', 'Staking...'));
    try {
      if (pool.chain !== 'near' && pool.chain !== 'sol') await ensureEthersLoaded();
      const res = await contracts.executeOnChainStaking({
        wallet, poolId: pool.id, amount: amt, lockDays: st.staking.lockDays || 181, tokenBalance: pool.isTokenStake ? avail : null
      });
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: res?.txHash || '', explorerUrl: res?.explorerUrl || '', chain: pool.chain });
        stepper.finish(true, { text: `${pool.name} ${t('质押成功', 'Staked')}`, doneTitle: t('质押成功', 'Stake Completed') });
      }
      st.staking.amountIn = '';
      setAmountInputUi('');
      setEstOutUi('--');
      setReceiptUi({ txHash: res.txHash, explorerUrl: res.explorerUrl || '' });
      recordActivity(wallet, { type: 'stake', symbol: pool.inSymbol, toSymbol: pool.outSymbol, chain: pool.chain, amount: amt, txHash: res.txHash, title: `${pool.name} (${pool.inSymbol} ➔ ${pool.outSymbol})` });
      showToast(`✅ ${pool.name} ${t('质押成功', 'Staked')}`);
      refreshBalances(false);
      scheduleBgRefresh([5000, 15000]);
      return true;
    } catch (err) {
      const msg = pickFriendlyError(contracts, err, t, '质押失败，请稍后重试', 'Staking failed. Please try again.');
      if (stepper) { stepper.setStep(0, 'error', { error: msg }); stepper.finish(false, msg); }
      showToast(msg);
      return false;
    }
  }

  async function executeStake() {
    if (_stakeInFlight) return false;
    _stakeInFlight = true;
    setStakeBusyUi(true, t('处理中...', 'Processing...'));
    try {
      return await executeStakeInner();
    } finally {
      _stakeInFlight = false;
      setStakeBusyUi(false, t('确认链上质押', 'Confirm On-Chain Stake'));
    }
  }

  async function executePositionAction(actionType, actionTarget, customAmount = null, triggerEl = null) {
    if (_actionInFlight) return false;
    const contracts = getContracts();
    const wallet = getState()?.getActiveWallet?.();
    if (!wallet || !contracts) return false;

    const parsedCustom = customAmount !== null && customAmount !== undefined && Number.isFinite(Number(customAmount)) && Number(customAmount) > 0
      ? Number(customAmount) : null;
    const authLabel = buildEarnActionAuthLabel({ actionType, actionTarget, customAmount: parsedCustom, t, formatBal });
    const plan = planEarnPositionAction({
      actionType, actionTarget, customAmount: parsedCustom, wallet,
      findPool: contracts.findStakingPool,
      readPoolTokenBalance: (pool) => (contracts.resolveWalletPoolTokenBalance ? contracts.resolveWalletPoolTokenBalance(wallet, pool) : 0),
      t, formatBal, shortenAddr
    });
    if (!plan) {
      showToast(t('该操作暂不可用，请刷新页面后重试', 'Action unavailable, please refresh and retry'));
      return false;
    }
    const actionChain = plan.chain;
    const actionPreview = buildEarnRedeemPreviewView({ chain: actionChain, authLabel, amount: parsedCustom, chainName: getTxFlowChainName(actionChain), t, formatBal });
    if (!actionPreview) {
      showToast(t('赎回预览不可用，请刷新页面后重试', 'Redemption preview unavailable, please refresh and retry'));
      return false;
    }

    _actionInFlight = true;
    setActionBusyUi(true, { actionType, actionTarget, triggerEl, label: t('处理中...', 'Processing...') });
    let stepper = null;
    try {
      if (!(await openTxPreview(actionPreview))) return false;
      if (!(await verifySecurityAuth(wallet, authLabel))) { closeTxFlow(); return false; }
      stepper = createTxStepper(t('正在执行赎回操作', 'Executing Redemption'), actionPreview.steps);
      if (stepper) stepper.setStep(0, 'active');
      showToast(t('正在提交赎回请求...', 'Submitting redemption...'));
      if (plan.needsEthers) await ensureEthersLoaded();
      let res = null;
      for (const call of plan.calls) res = await contracts[call.method]({ wallet, ...call.args });
      assertEarnTxHash(res, { actionType });
      recordActivity(wallet, { type: 'unstake', txHash: res.txHash, ...plan.record(res) });
      showToast(`✅ ${t(plan.toastZh, plan.toastEn)}: ${shortenAddr(res.txHash)}`);
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: res?.txHash || '', chain: actionChain });
        stepper.finish(true, { text: t('交易已提交', 'Transaction submitted'), doneTitle: t('操作已完成', 'Completed') });
      }
      refreshBalances(false);
      scheduleBgRefresh([5000]);
      return true;
    } catch (err) {
      const msg = describeEarnError(err, t, { chainLabel: actionChain, evm: actionChain !== 'near' })
        || pickFriendlyError(contracts, err, t, '赎回失败，请稍后重试', 'Redemption failed. Please try again.');
      if (stepper) { stepper.setStep(0, 'error', { error: msg }); stepper.finish(false, msg); }
      showToast(msg);
      return false;
    } finally {
      _actionInFlight = false;
      setActionBusyUi(false, { actionType, actionTarget, triggerEl });
    }
  }

  return {
    syncPoolsSwr, buildRenderPlan, setFilter, handleSearch, selectLockTier, selectPool,
    setMaxAmount, updateEstimatedOut, refreshMetrics, executeStakeInner, executeStake,
    executePositionAction, isStakeBusy: () => _stakeInFlight, isActionBusy: () => _actionInFlight,
    dispose: () => { if (_searchTimer) { clearTimer(_searchTimer); _searchTimer = null; } }
  };
}
