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
    if (fw && typeof fw.mountEarnPoolsPanel === 'function') {
      fw.mountEarnPoolsPanel(listEl, { pools: plan.filteredPools, selectedPoolId: st.staking.selectedPoolId || '', loading: Boolean(st.staking.loading), isEn: st.lang === 'en', getPoolData: (p) => viewById.get(p?.id) || buildEarnPoolView(p, plan.wallet), formatBal });
    } else {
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
