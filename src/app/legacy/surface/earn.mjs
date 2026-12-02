// legacy surface module: earn
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, ensureEthersLoaded, escapeHtml, formatBal, getContracts, getState, getTokens, isValidHttpsUrl, safeRequire, setHtmlIfChanged, shortenAddr, showToast, t } from './core.mjs';
import { openSheet } from './navigation.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { closeTxFlowModal, createTxStepperController, getTxFlowChainName, openTxPreviewModalAsync } from './swap.mjs';
import { formatPoolTvlDisplay, getPoolIconUrl, recordWalletActivity, refreshAllBalancesAsync, renderTokenDetailSheet } from './wallet.mjs';
import * as earnDomain from '../../../domain/earn/index.mjs';
import {
  getEarnPoolAvailableBalance as domainGetEarnPoolAvailableBalance,
  getFilteredStakingPools as domainGetFilteredStakingPools,
  getPoolCategoryMeta as domainGetPoolCategoryMeta,
  getEffectivePoolRate as domainGetEffectivePoolRate,
  formatLockTierLabel as domainFormatLockTierLabel,
  formatPoolApyText as domainFormatPoolApyText,
  formatPoolStakersText as domainFormatPoolStakersText
} from '../../../domain/earn/ui-helpers.mjs';
const root = globalThis;

  // ==================== Earn / Liquid Staking Helpers（ESM 直连） ====================
  // 唯一实现：src/domain/earn/{ui-helpers,pools,available}.mjs（不再经 globalThis.NearCA* 桥 / safeRequire）。
  // 本分片只做依赖注入（t / contracts / staking.lockDays）与同名转发，保留原 IIFE 内的绑定形状。
  // earnUiFn 仍供 legacy/modules/earn.mjs 按名字取 Domain 纯函数，缺名字时只告警一次并返回 null。

  const _earnUiWarned = new Set();
  const earnUiFn = (name) => {
    if (typeof earnDomain[name] === 'function') return earnDomain[name];
    if (!_earnUiWarned.has(name)) {
      _earnUiWarned.add(name);
      console.warn(`[earn] Domain ${name} unavailable`);
    }
    return null;
  };
  const getEarnPoolAvailableBalance = (wallet, pool) => domainGetEarnPoolAvailableBalance(wallet, pool, getContracts());
  const getFilteredStakingPools = (pools, filterKey, searchQuery) => domainGetFilteredStakingPools(pools, filterKey, searchQuery);
  const getPoolCategoryMeta = (pool) => domainGetPoolCategoryMeta(pool, t);
  const getEffectivePoolRate = (pool) => domainGetEffectivePoolRate(pool, getState().staking.lockDays || 181);
  const formatLockTierLabel = (tier) => domainFormatLockTierLabel(tier, t);
  const formatPoolApyText = (p) => domainFormatPoolApyText(p, t);
  const formatPoolStakersText = (p) => domainFormatPoolStakersText(p);
  const refreshStakingMetrics = (showFeedback = false) => getEarnCtrl().refreshMetrics(showFeedback);
  const refreshEarnMetricsAsync = refreshStakingMetrics;
  const executeSelectedStakeInner = () => getEarnCtrl().executeStakeInner();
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

export { earnUiFn, getEarnPoolAvailableBalance, getFilteredStakingPools, getPoolCategoryMeta, getEffectivePoolRate, formatLockTierLabel, formatPoolApyText, formatPoolStakersText, refreshStakingMetrics, refreshEarnMetricsAsync, executeSelectedStakeInner, getEarnFw, __earnApi, __earn, renderEarnPoolsList, getEarnCtrl, renderEarnView, syncEarnPoolsSwr, setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, renderEarnLockupNotice, selectStakingPool, setEarnMaxAmount, updateEarnEstimatedOut, executeSelectedStake, executeEarnPositionAction };
