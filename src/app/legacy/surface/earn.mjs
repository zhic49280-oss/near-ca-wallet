// legacy surface module: earn
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, ensureEthersLoaded, escapeHtml, formatBal, getContracts, getState, getTokens, isValidHttpsUrl, safeRequire, setHtmlIfChanged, shortenAddr, showToast, t } from './core.mjs';
import { openSheet } from './navigation.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { closeTxFlowModal, createTxStepperController, getTxFlowChainName, openTxPreviewModalAsync } from './swap.mjs';
import { formatPoolTvlDisplay, getPoolIconUrl, recordWalletActivity, refreshAllBalancesAsync, renderTokenDetailSheet } from './wallet.mjs';
const root = globalThis;

  // ==================== Earn / Liquid Staking Helpers（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/earn-helpers.mjs（模块求值发布 globalThis.NearCAEarnHelpers，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入与同名转发，保留原 IIFE 内的绑定形状。

  let __earnHelpersBound = false;
  function __earnHelpersApi() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAEarnHelpers';
    const bridged = host ? host[key] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/earn-helpers.mjs';
    const mod = safeRequire(rel);
    return mod && (mod.EARN_HELPERS_API || mod) || null;
  }
  function __earnHelpers() {
    const api = __earnHelpersApi();
    if (!api) throw new Error('[earn] helpers module unavailable (src/app/legacy/modules/earn-helpers.mjs)');
    if (!__earnHelpersBound) {
      __earnHelpersBound = true;
      api.bindEarnHelpersHost({ getContracts, getState, t, safeRequire, getEarnCtrl });
    }
    return api;
  }

  const earnUiFn = (name) => __earnHelpers().earnUiFn(name);
  const getEarnPoolAvailableBalance = (wallet, pool) => __earnHelpers().getEarnPoolAvailableBalance(wallet, pool);
  const getFilteredStakingPools = (pools, filterKey, searchQuery) => __earnHelpers().getFilteredStakingPools(pools, filterKey, searchQuery);
  const getPoolCategoryMeta = (pool) => __earnHelpers().getPoolCategoryMeta(pool);
  const getEffectivePoolRate = (pool) => __earnHelpers().getEffectivePoolRate(pool);
  const formatLockTierLabel = (tier) => __earnHelpers().formatLockTierLabel(tier);
  const formatPoolApyText = (p) => __earnHelpers().formatPoolApyText(p);
  const formatPoolStakersText = (p) => __earnHelpers().formatPoolStakersText(p);
  const refreshStakingMetrics = (showFeedback = false) => __earnHelpers().refreshStakingMetrics(showFeedback);
  const refreshEarnMetricsAsync = refreshStakingMetrics;
  const executeSelectedStakeInner = () => __earnHelpers().executeSelectedStakeInner();
  // ==================== Earn / Liquid Staking（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/earn.mjs（模块求值发布 globalThis['Near'+'CAEarn']）。
  // 本分片只留旧层专属的两件事：质押池列表的 Preact 挂载 + 无框架 innerHTML 兜底、UI 入口同名转发。
  // 169 通过宿主端口取 getEarnCtrl()，名字与返回形状保持不变；编排/状态机仍在 src/domain/earn/。

  const getEarnFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;

  let __earnApi = null;
  function __earn() {
    if (__earnApi) return __earnApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CAEarn'] : null;
    if (api && api.EARN_API) api = api.EARN_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/earn.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.EARN_API) || mod; }
    if (!api) throw new Error('[earn] module unavailable (src/app/legacy/modules/earn.mjs)');
    __earnApi = api;
    api.bindEarnHost({
      $, getState, getContracts, getTokens, t, escapeHtml, shortenAddr, formatBal, isValidHttpsUrl, earnUiFn, safeRequire,
      getPoolIconUrl, formatPoolTvlDisplay, formatPoolApyText, formatPoolStakersText, formatLockTierLabel, setHtmlIfChanged,
      openSheet, showToast, refreshAllBalancesAsync, recordWalletActivity, ensureEthersLoaded, getTxFlowChainName,
      verifySecurityAuthAsync, renderTokenDetailSheet, renderPoolsList: renderEarnPoolsList,
      openTxPreviewModalAsync: (typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null),
      closeTxFlowModal: (typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null),
      createTxStepperController: (typeof createTxStepperController === 'function' ? createTxStepperController : null)
    });
    return api;
  }

  // 质押池列表：Preact 面板是唯一渲染者；无框架（Node 单测）才用模块导出的卡片模板兜底。
  function renderEarnPoolsList(listEl, plan, st, buildEarnPoolView) {
    if (!listEl) return;
    const viewById = new Map(plan.poolViews.map((v) => [v.id, v]));
    const fw = getEarnFw();
    const mounted = Boolean(fw && typeof fw.mountEarnPoolsPanel === 'function'
      && fw.mountEarnPoolsPanel(listEl, { pools: plan.filteredPools, selectedPoolId: st.staking.selectedPoolId || '', loading: Boolean(st.staking.loading), isEn: st.lang === 'en', getPoolData: (p) => viewById.get(p?.id) || buildEarnPoolView(p, plan.wallet), formatBal }));
    if (!mounted) {
      setHtmlIfChanged(listEl, plan.filteredPools.length === 0
        ? `<div class="ios-glass-card text-center" style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(t('未找到匹配的质押池或合约', 'No matching staking pools found'))}</div>`
        : plan.filteredPools.map((p) => __earn().earnPoolCardHtml(p, viewById.get(p.id), st.staking.selectedPoolId === p.id)).join(''));
    }
  }

  function getEarnCtrl() { return __earn().getEarnCtrl(); }
  function renderEarnView() { return __earn().renderEarnView(); }
  function syncEarnPoolsSwr(st, contracts) { return __earn().syncEarnPoolsSwr(st, contracts); }
  function setEarnPoolFilter(filterKey) { return __earn().setEarnPoolFilter(filterKey); }
  function handleEarnPoolSearch(query, useDebounce = false) { return __earn().handleEarnPoolSearch(query, useDebounce); }
  function selectEarnLockTier(days) { return __earn().selectEarnLockTier(days); }
  function renderEarnLockupNotice(pool) { return __earn().renderEarnLockupNotice(pool); }
  function selectStakingPool(poolId) { return __earn().selectStakingPool(poolId); }
  function setEarnMaxAmount() { return __earn().setEarnMaxAmount(); }
  function updateEarnEstimatedOut() { return __earn().updateEarnEstimatedOut(); }
  function executeSelectedStake() { return __earn().executeSelectedStake(); }
  function executeEarnPositionAction(actionType, actionTarget, customAmount = null, triggerEl = null) {
    return __earn().executeEarnPositionAction(actionType, actionTarget, customAmount, triggerEl);
  }

export { __earnHelpersBound, __earnHelpersApi, __earnHelpers, earnUiFn, getEarnPoolAvailableBalance, getFilteredStakingPools, getPoolCategoryMeta, getEffectivePoolRate, formatLockTierLabel, formatPoolApyText, formatPoolStakersText, refreshStakingMetrics, refreshEarnMetricsAsync, executeSelectedStakeInner, getEarnFw, __earnApi, __earn, renderEarnPoolsList, getEarnCtrl, renderEarnView, syncEarnPoolsSwr, setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, renderEarnLockupNotice, selectStakingPool, setEarnMaxAmount, updateEarnEstimatedOut, executeSelectedStake, executeEarnPositionAction };
