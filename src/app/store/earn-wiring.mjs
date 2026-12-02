// UI 层 · Earn / Liquid Staking 旧出口装配（原 src/app/legacy/surface/earn.mjs）。
// 唯一实现：src/app/store/earn.mjs（EARN_API）+ src/domain/earn/*。
// 跨表面依赖（导航/鉴权/兑换流程/钱包视图）不静态 import 其它 legacy surface（会与 surface→store 形成环，
// no-circular 门禁直接红），改为组合根 composition/nearca-ui.mjs 调用 bindEarnWiringPorts 注入。

import { mountPanel } from './mount-panel.mjs';
import { EarnPoolsPanel } from '../components/EarnPoolsPanel.jsx';
import { $, ensureEthersLoaded, escapeHtml, formatBal, getContracts, getState, getTokens, isValidHttpsUrl, setHtmlIfChanged, shortenAddr, showToast, t } from './legacy-core.mjs';
import * as earnDomain from '../../domain/earn/index.mjs';
import { EARN_API } from './earn.mjs';
import {
  getEarnPoolAvailableBalance as domainGetEarnPoolAvailableBalance,
  getFilteredStakingPools as domainGetFilteredStakingPools,
  getPoolCategoryMeta as domainGetPoolCategoryMeta,
  getEffectivePoolRate as domainGetEffectivePoolRate,
  formatLockTierLabel as domainFormatLockTierLabel,
  formatPoolApyText as domainFormatPoolApyText,
  formatPoolStakersText as domainFormatPoolStakersText
} from '../../domain/earn/ui-helpers.mjs';
const root = globalThis;

  const __earnPorts = {
    openSheet: null, verifySecurityAuthAsync: null, closeTxFlowModal: null, createTxStepperController: null,
    getTxFlowChainName: null, openTxPreviewModalAsync: null, formatPoolTvlDisplay: null, getPoolIconUrl: null,
    recordWalletActivity: null, refreshAllBalancesAsync: null, renderTokenDetailSheet: null
  };
  export function bindEarnWiringPorts(ports = {}) { Object.assign(__earnPorts, ports); }

  // ==================== Earn / Liquid Staking Helpers（ESM 直连） ====================
  // 唯一实现：src/domain/earn/{ui-helpers,pools,available}.mjs（直接 ESM import，不再经宿主桥）。
  // 本分片只做依赖注入（t / contracts / staking.lockDays）与同名转发，保留原 IIFE 内的绑定形状。
  // earnUiFn 仍供 app/store/earn.mjs 按名字取 Domain 纯函数，缺名字时只告警一次并返回 null。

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
  // 唯一实现 src/app/store/earn.mjs（本片静态 import 并注入宿主端口，不再经 globalThis 桥）。
  // 本分片只留旧层专属的两件事：质押池列表的 Preact 挂载 + 无框架 innerHTML 兜底、UI 入口同名转发。
  // 169 通过宿主端口取 getEarnCtrl()，名字与返回形状保持不变；编排/状态机仍在 src/domain/earn/。

  const __earnFramework = {
    mountEarnPoolsPanel: (containerEl, props = {}) => mountPanel(containerEl, EarnPoolsPanel, props)
  };
  const getEarnFw = () => __earnFramework;

  let __earnApi = null;
  function __earn() {
    if (__earnApi) return __earnApi;
    const api = EARN_API;
    __earnApi = api;
    api.bindEarnHost({
      $, getState, getContracts, getTokens, t, escapeHtml, shortenAddr, formatBal, isValidHttpsUrl, earnUiFn,
      getPoolIconUrl: __earnPorts.getPoolIconUrl, formatPoolTvlDisplay: __earnPorts.formatPoolTvlDisplay, formatPoolApyText, formatPoolStakersText, formatLockTierLabel, setHtmlIfChanged,
      openSheet: __earnPorts.openSheet, showToast, refreshAllBalancesAsync: __earnPorts.refreshAllBalancesAsync, recordWalletActivity: __earnPorts.recordWalletActivity, ensureEthersLoaded, getTxFlowChainName: __earnPorts.getTxFlowChainName,
      verifySecurityAuthAsync: __earnPorts.verifySecurityAuthAsync, renderTokenDetailSheet: __earnPorts.renderTokenDetailSheet, renderPoolsList: renderEarnPoolsList,
      openTxPreviewModalAsync: (typeof __earnPorts.openTxPreviewModalAsync === 'function' ? __earnPorts.openTxPreviewModalAsync : null),
      closeTxFlowModal: (typeof __earnPorts.closeTxFlowModal === 'function' ? __earnPorts.closeTxFlowModal : null),
      createTxStepperController: (typeof __earnPorts.createTxStepperController === 'function' ? __earnPorts.createTxStepperController : null)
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
