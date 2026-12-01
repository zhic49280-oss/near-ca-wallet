  // ==================== Earn / Liquid Staking Controller ====================

  // 池筛选/APY 口径/金额分区/Max 可花上限都是 Domain 纯函数（src/domain/earn/{pools,available}.mjs）；
  // 旧分片只留视图模型与中英文案：浏览器读 NearCAExecution.earnUi（或 NearCAFramework 平铺），
  // Node 单测 safeRequire 真实模块；都缺失时显式回退并一次性 console.warn，绝不静默吞掉。
  let _earnUiDomain;
  const _earnUiWarned = new Set();
  function earnUiFn(name) {
    if (_earnUiDomain === undefined) {
      const host = typeof globalThis !== 'undefined' ? globalThis : null;
      _earnUiDomain = [
        host && host.NearCAExecution ? host.NearCAExecution.earnUi : null,
        host ? host.NearCAFramework : null,
        safeRequire('./domain/earn/pools.mjs'),
        safeRequire('./domain/earn/available.mjs'),
        safeRequire('./domain/earn/position-items.mjs'),
        safeRequire('./domain/earn/actions.mjs'),
        safeRequire('./domain/earn/execute.mjs'),
        safeRequire('./domain/earn/errors.mjs')
      ].filter(Boolean);
    }
    for (const candidate of _earnUiDomain) {
      if (typeof candidate[name] === 'function') return candidate[name];
    }
    if (!_earnUiWarned.has(name)) { _earnUiWarned.add(name); console.warn(`[earn] Domain ${name} unavailable; using legacy fallback`); }
    return null;
  }

  const getEarnFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);

  // Earn 三个区块（池列表 / 持仓区 / 质押 sheet 的锁仓档位与回执）的 DOM 由 Preact 组件独占：
  // EarnPoolsPanel、EarnPositionsPanel、EarnStakeSheetPanel。本分片只推视图模型，永不写这些容器的 innerHTML，
  // 除非当前宿主没有 Preact 面板（Node 单测里的无框架 document）——那种情况下把同一份视图模型序列化成旧模板，
  // 保证老测试仍能校验数据口径，且两条路径不可能同时写同一个容器（同 id 只允许一个节点）。
  function pushEarnPanel(containerEl, mountName, props) {
    const fw = getEarnFw();
    if (!fw || typeof fw[mountName] !== 'function') return false;
    fw[mountName](containerEl, props);
    return true;
  }

  function setEarnText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  // 薄 wrapper：保留旧函数名/返回形状，真实判定在 Domain；桥接缺失时显式兜底（金额类宁缺勿造）。
  function partitionEarnPosition(position) {
    const fn = earnUiFn('partitionStakingPositionAmounts');
    if (fn) return fn(position);
    const staked = Number(position?.stakedNear) || 0;
    const unstaked = Number(position?.unstakedNear) || 0;
    const total = Number(position?.totalNear) || 0;
    const ready = Boolean(position?.canWithdraw && unstaked > 0);
    return { staked, unstaking: ready ? 0 : unstaked, withdrawable: ready ? unstaked : 0, total, ready, mode: staked > 0 ? 'staked' : 'unstaking', hasPosition: total > 0 };
  }
  const resolveEarnUnitRate = (pool) => earnUiFn('resolvePoolUnitRate')?.(pool, getState().staking.lockDays || 181) ?? null;
  const getEarnPoolMinStake = (pool) => earnUiFn('resolveEarnPoolMinStake')?.(pool) ?? 0;
  const resolveEarnMaxAmount = (pool, available) => earnUiFn('resolveEarnMaxSpend')?.({ pool, available }) ?? { ok: false };
  const computeEarnOutputValue = (amount, rate) => earnUiFn('computeEarnOutputAmount')?.({ amount, rate }) ?? null;

  let _lastEarnSwrRef = null;
  function syncEarnPoolsSwr(st, contracts) {
    if (!st || !st.staking) return;
    if (!st.staking.pools && typeof st.loadCachedStakingMetrics === 'function') {
      try { st.loadCachedStakingMetrics(); } catch (_) {}
    }
    if (!st.staking.pools && typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      try {
        const snap = JSON.parse(localStorage.getItem('near_ca_earn_pools_swr_v1') || 'null');
        const merge = earnUiFn('mergeStakingPoolSnapshot');
        const merged = merge && Array.isArray(contracts?.STAKING_POOLS)
          ? merge({ pools: contracts.STAKING_POOLS, snapshot: snap, now: () => Date.now() })
          : null;
        if (merged) st.staking.pools = merged;
      } catch (_) {}
    }
    if (Array.isArray(st.staking.pools) && st.staking.pools.length > 0 && st.staking.pools !== _lastEarnSwrRef) {
      _lastEarnSwrRef = st.staking.pools;
      if (typeof st.saveCachedStakingMetrics === 'function') {
        try { st.saveCachedStakingMetrics(st.staking.pools); } catch (_) {}
      } else if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
        const snapshot = earnUiFn('buildStakingPoolSnapshot');
        try { if (snapshot) localStorage.setItem('near_ca_earn_pools_swr_v1', JSON.stringify(snapshot({ pools: st.staking.pools }))); } catch (_) {}
      }
    }
  }

  // 单个池卡片的视图模型：数值全部走 Domain 口径（formatPoolApyText / getPoolCategoryMeta / resolveEarnPoolAvailableBalance），
  // 缺值一律 `--`，绝不回填 0 或默认 APY。Preact 面板与 Node 兜底模板共用这一份，不再各自重算。
  function buildEarnPoolView(pool, wallet) {
    return {
      id: pool?.id || '',
      apyText: formatPoolApyText(pool),
      availBalance: getEarnPoolAvailableBalance(wallet, pool),
      tvlText: formatPoolTvlDisplay(pool),
      stakersText: formatPoolStakersText(pool),
      catMeta: getPoolCategoryMeta(pool),
      iconUrl: getPoolIconUrl(pool)
    };
  }

  // 仅在无 Preact 宿主时使用（Node 单测 fake document）：模板与迁移前逐字节一致。
  function earnPoolCardHtml(pool, view, selected) {
    const tokens = getTokens();
    const catMeta = view.catMeta;
    return `
            <div class="staking-pool-card ${selected ? 'selected' : ''}" data-action="select-staking-pool" data-pool-id="${escapeHtml(pool.id)}">
              <div class="flex items-center gap-3">
                ${tokens.renderTokenIconWithBadge({ symbol: pool.outSymbol, blockchain: pool.chain, logoURI: view.iconUrl }, 36, true)}
                <div class="flex flex-col">
                  <div class="flex items-center gap-1" style="flex-wrap:wrap;">
                    <span style="font-weight:700;color:#fff;">${escapeHtml(pool.name)}</span>
                    <span class="pool-cat-badge ${catMeta.cls}">${escapeHtml(catMeta.label)}</span>
                  </div>
                  <span style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(pool.inSymbol)} ➔ ${escapeHtml(pool.outSymbol)} · ${escapeHtml(pool.chainLabel)}</span>
                  <span style="font-size:10.5px;color:var(--text-muted);margin-top:2px;">🔒 ${escapeHtml(t('总质押', 'TVL'))}: ${escapeHtml(view.tvlText)} · 👥 ${escapeHtml(t('人数', 'Stakers'))}: ${escapeHtml(view.stakersText)}</span>
                </div>
              </div>
              <div class="flex flex-col" style="text-align:right;flex-shrink:0;">
                <span class="text-emerald" style="font-weight:800;font-size:14px;">${escapeHtml(view.apyText)}</span>
                <span style="font-size:11px;color:var(--text-muted);">${escapeHtml(formatBal(view.availBalance, 4))} ${escapeHtml(pool.inSymbol)}</span>
              </div>
            </div>
          `;
  }

  // 持仓区视图模型（NEAR 验证节点 / oRHEA / xRHEA / NEAR LST / Burrow / Solana / EVM）的唯一实现在
  // src/domain/earn/position-items.mjs：阈值、动作类型、标题全部在 Domain 判定；本分片只注入钱包快照与
  // 文案/金额格式化。Domain 缺失时返回空列表（不拼假行），由页面显示"暂无持仓"。
  function buildEarnPositionItems(wallet) {
    const build = earnUiFn('buildEarnPositionItems');
    if (!build) return [];
    return build({ wallet, t, formatBal });
  }

  // 仅在无 Preact 宿主时使用（Node 单测 fake document）。
  function earnPositionRowHtml(it) {
    const tokens = getTokens();
    return `
          <div class="flex items-center justify-between gap-2" style="padding:6px 8px;border-radius:10px;background:rgba(255,255,255,0.03);">
            <div class="flex items-center gap-2">
              ${tokens.renderTokenIconWithBadge({ symbol: it.symbol, blockchain: it.chain }, 28, true)}
              <div class="flex flex-col">
                <span class="mono" style="font-weight:700;font-size:12.5px;color:#fff;">${escapeHtml(it.title)}</span>
                <span style="font-size:11px;color:var(--text-secondary);">${escapeHtml(it.subtitle)}</span>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <span class="mono text-emerald" style="font-weight:700;font-size:12.5px;">${escapeHtml(it.amountText)}</span>
              ${it.actionType && it.actionTarget ? `<button type="button" class="mini-action-btn" style="padding:4px 8px;font-size:11px;" data-action="earn-pos-action" data-type="${escapeHtml(it.actionType)}" data-target="${escapeHtml(it.actionTarget)}">${escapeHtml(it.actionLabel)}</button>` : ''}
            </div>
          </div>
        `;
  }

  function renderEarnView() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    syncEarnPoolsSwr(st, contracts);

    const allPools = st.staking.pools || contracts.STAKING_POOLS;
    const activeFilter = st.staking.filter || 'featured';
    const searchQuery = st.staking.search || '';
    const filteredPools = getFilteredStakingPools(allPools, activeFilter, searchQuery);

    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('#earn-pool-filters .filter-pill').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-filter') === activeFilter && !searchQuery);
      });
    }
    const searchEl = $('earn-pool-search');
    if (searchEl && searchEl.value !== searchQuery) searchEl.value = searchQuery;

    // 持仓区：视图模型在这里拼装，DOM 由 EarnPositionsPanel 渲染。
    const myPosCard = $('earn-my-positions-card');
    const myPosList = $('earn-my-positions-list');
    if (myPosCard && myPosList) {
      const posItems = buildEarnPositionItems(wallet);
      myPosCard.classList.toggle('hidden', posItems.length === 0);
      const myPosCount = $('earn-my-positions-count');
      if (myPosCount) {
        const nextCount = String(posItems.length);
        if (myPosCount.textContent !== nextCount) myPosCount.textContent = nextCount;
      }
      const mounted = pushEarnPanel(myPosList, 'mountEarnValidatorsPanel', { items: posItems, isEn: st.lang === 'en' });
      if (!mounted) setHtmlIfChanged(myPosList, posItems.map(earnPositionRowHtml).join(''));
    }

    // 池列表：数值走 Domain 口径，DOM 由 EarnPoolsPanel 渲染（无 Preact 宿主时才走 innerHTML 兜底）。
    const poolViews = filteredPools.map((p) => buildEarnPoolView(p, wallet));
    const listEl = $('staking-pools-list');
    if (listEl) {
      const viewById = new Map(poolViews.map((v) => [v.id, v]));
      const poolPanelProps = {
        pools: filteredPools,
        selectedPoolId: st.staking.selectedPoolId || '',
        loading: Boolean(st.staking.loading),
        isEn: st.lang === 'en',
        getPoolData: (p) => viewById.get(p?.id) || buildEarnPoolView(p, wallet),
        formatBal
      };
      const fw = getEarnFw();
      if (fw && typeof fw.mountEarnPoolsPanel === 'function') {
        fw.mountEarnPoolsPanel(listEl, poolPanelProps);
      } else {
        setHtmlIfChanged(listEl, filteredPools.length === 0
          ? `<div class="ios-glass-card text-center" style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(t('未找到匹配的质押池或合约', 'No matching staking pools found'))}</div>`
          : filteredPools.map((p) => earnPoolCardHtml(p, viewById.get(p.id), st.staking.selectedPoolId === p.id)).join(''));
      }
    }

    const activePool = allPools.find((p) => p.id === st.staking.selectedPoolId)
      || (contracts.findStakingPool && contracts.findStakingPool(st.staking.selectedPoolId))
      || filteredPools[0]
      || allPools[0];
    if (!activePool) return;
    if (st.staking.selectedPoolId !== activePool.id) st.staking.selectedPoolId = activePool.id;

    const avail = getEarnPoolAvailableBalance(wallet, activePool);
    setEarnText('earn-selected-title', `${activePool.name} (${activePool.inSymbol} ➔ ${activePool.outSymbol})`);
    setEarnText('earn-avail-balance', `${formatBal(avail, 5)} ${activePool.inSymbol}`);
    setEarnText('earn-in-symbol', activePool.inSymbol);
    setEarnText('earn-live-apy', formatPoolApyText(activePool));
    setEarnText('earn-tvl-val', formatPoolTvlDisplay(activePool));
    setEarnText('earn-stakers-val', formatPoolStakersText(activePool));

    // 锁仓档位（仅 oRHEA 转换池）：行可见性留在这里，档位 pills 由 EarnStakeSheetPanel 渲染。
    const lockRow = $('earn-lock-row');
    const lockTiersEl = $('earn-lock-tiers');
    if (lockRow && lockTiersEl) {
      const isLockConvert = Boolean(activePool.isLockConvert);
      lockRow.classList.toggle('hidden', !isLockConvert);
      const mounted = pushEarnPanel(lockTiersEl, 'mountEarnStakeSheetPanel', {
        mode: 'lock-tiers',
        tiers: isLockConvert && Array.isArray(activePool.lockTiers) ? activePool.lockTiers : [],
        selectedDays: Number(st.staking.lockDays || 181),
        isEn: st.lang === 'en',
        formatLockTierLabel
      });
      if (!mounted) lockTiersEl.innerHTML = '';
    }

    const unitRate = resolveEarnUnitRate(activePool);
    setEarnText('earn-live-rate', unitRate !== null
      ? `1 ${activePool.inSymbol} = ${unitRate.toFixed(4)} ${activePool.outSymbol}`
      : '--');
    renderEarnLockupNotice(activePool);
    updateEarnEstimatedOut();
  }

  let _earnSearchTimer = null;

  function setEarnPoolFilter(filterKey) {
    if (_earnSearchTimer) {
      clearTimeout(_earnSearchTimer);
      _earnSearchTimer = null;
    }
    const st = getState();
    st.staking.filter = String(filterKey || 'featured').toLowerCase();
    st.staking.search = '';
    if ($('earn-pool-search')) $('earn-pool-search').value = '';
    renderEarnView();
  }

  function handleEarnPoolSearch(query, useDebounce = false) {
    getState().staking.search = String(query || '');
    if (_earnSearchTimer) {
      clearTimeout(_earnSearchTimer);
      _earnSearchTimer = null;
    }
    if (useDebounce && typeof setTimeout === 'function') {
      _earnSearchTimer = setTimeout(() => {
        _earnSearchTimer = null;
        renderEarnView();
      }, 150);
      if (_earnSearchTimer && typeof _earnSearchTimer.unref === 'function') _earnSearchTimer.unref();
      return;
    }
    renderEarnView();
  }

  function selectEarnLockTier(days) {
    getState().staking.lockDays = Number(days) || 181;
    renderEarnView();
  }

  // 锁仓提示类型码 + 文案唯一实现都在 Domain（pools.mjs: getEarnPoolLockupKind / buildEarnLockupNotice）：
  // 本分片只注入 `t`；Domain 缺失时返回空串（隐藏提示行），绝不显示半句假警告。
  function getEarnPoolLockupNotice(pool) {
    return earnUiFn('buildEarnLockupNotice')?.(pool, t) ?? '';
  }

  function renderEarnLockupNotice(pool) {
    const el = $('earn-lockup-notice');
    if (!el) return;
    const msg = getEarnPoolLockupNotice(pool);
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
  }

  function selectStakingPool(poolId) {
    const st = getState();
    st.staking.selectedPoolId = poolId;
    st.staking.amountIn = '';
    if ($('earn-amount-in')) $('earn-amount-in').value = '';
    if ($('earn-est-out')) $('earn-est-out').textContent = '--';
    // 回执清空：Preact 面板拿到 receipt: null 即整块移除，旧分片不再写 innerHTML。
    const rec = $('earn-tx-receipt');
    if (rec) {
      rec.classList.add('hidden');
      if (!pushEarnPanel(rec, 'mountEarnStakeSheetPanel', { mode: 'receipt', receipt: null, isEn: st.lang === 'en' })) {
        rec.innerHTML = '';
      }
    }
    const contracts = getContracts();
    const pool = contracts?.findStakingPool?.(poolId) || (st.staking.pools || []).find((p) => p.id === poolId);
    renderEarnLockupNotice(pool);
    renderEarnView();
    openSheet('sheet-earn-stake');
  }

  function setEarnMaxAmount() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    const pools = st.staking.pools || contracts.STAKING_POOLS;
    const activePool = contracts.findStakingPool?.(st.staking.selectedPoolId) || pools.find((p) => p.id === st.staking.selectedPoolId) || pools[0];
    if (!activePool) return;
    const spend = resolveEarnMaxAmount(activePool, getEarnPoolAvailableBalance(wallet, activePool));
    if (!spend.ok) return;
    if ($('earn-amount-in')) $('earn-amount-in').value = spend.value;
    updateEarnEstimatedOut();
  }

  function updateEarnEstimatedOut() {
    const st = getState();
    const contracts = getContracts();
    const pools = st.staking.pools || contracts.STAKING_POOLS;
    const activePool = contracts.findStakingPool?.(st.staking.selectedPoolId) || pools.find((p) => p.id === st.staking.selectedPoolId) || pools[0];
    const inpEl = $('earn-amount-in');
    const rawValue = inpEl ? inpEl.value : '';
    const amt = Number(rawValue || 0);
    st.staking.amountIn = rawValue || '';
    const outEl = $('earn-est-out');
    if (!outEl || !activePool) return;
    const estimate = computeEarnOutputValue(amt, resolveEarnUnitRate(activePool));
    outEl.textContent = estimate !== null ? `${formatBal(estimate, 5)} ${activePool.outSymbol}` : '--';
  }

  let _earnStakeInFlight = false;

  async function executeSelectedStake() {
    if (_earnStakeInFlight) return;
    _earnStakeInFlight = true;
    const lockBtn = $('btn-execute-stake');
    const lockPrevTxt = lockBtn ? lockBtn.textContent : '';
    if (lockBtn) {
      lockBtn.disabled = true;
      lockBtn.textContent = t('处理中...', 'Processing...');
    }
    try {
      await executeSelectedStakeInner();
    } finally {
      _earnStakeInFlight = false;
      if (lockBtn) {
        lockBtn.disabled = false;
        lockBtn.textContent = lockPrevTxt || t('确认链上质押', 'Confirm On-Chain Stake');
      }
    }
  }

  let _earnActionInFlight = false;

  async function executeEarnPositionAction(actionType, actionTarget, customAmount = null, triggerEl = null) {
    if (_earnActionInFlight) return;
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    const parsedCustom = customAmount !== null && customAmount !== undefined && Number.isFinite(Number(customAmount)) && Number(customAmount) > 0
      ? Number(customAmount)
      : null;
    const actionLabelMap = {
      near_unstake: `${t('解质押 NEAR', 'Unstake NEAR')} (${actionTarget})`,
      near_withdraw: `${t('提取 NEAR', 'Withdraw NEAR')} (${actionTarget})`,
      sol_validator_deactivate: `${t('解质押 SOL 验证节点', 'Deactivate SOL Stake')} (${String(actionTarget).split('|')[0]?.slice(0, 8) || ''})`,
      sol_validator_withdraw: `${t('提取 SOL 验证节点', 'Withdraw SOL Stake')} (${String(actionTarget).split('|')[0]?.slice(0, 8) || ''})`,
      aave_withdraw: `${t('提取 Aave V3 存款', 'Withdraw Aave V3')} (${actionTarget})`,
      burrow_withdraw: `${t('提取 Burrow 存款', 'Withdraw Burrow')}`,
      orhea_claim: t('领取 RHEA 到期兑换', 'Claim Matured RHEA'),
      xrhea_unstake: t('解质押 xRHEA', 'Unstake xRHEA'),
      xrhea_claim: t('领取已解锁 RHEA', 'Claim Unlocked RHEA'),
      near_lst_unstake: `${t('解质押 NEAR LST', 'Unstake NEAR LST')} (${String(actionTarget).split('|')[0] || ''})`,
      near_lst_withdraw: `${t('提取 NEAR LST', 'Withdraw NEAR LST')} (${actionTarget})`,
      jup_dao_toggle: t('开启 JUP 30天解锁', 'Start JUP 30d Unlock'),
      jup_dao_withdraw: t('提取已解锁 JUP', 'Withdraw JUP'),
      lst_exit: `${t('换回流动性质押', 'Exit LST')} (${String(actionTarget).split('|')[0] || ''})`,
      erc4626_cooldown: `${t('发起 sUSDe 冷却解锁', 'Cooldown sUSDe')}`,
      erc4626_unstake: `${t('提取已冷却 sUSDe', 'Unstake sUSDe')}`,
      erc4626_redeem: `${t('赎回金库资产', 'Redeem Vault')}`
    };
    const baseAuthLabel = actionLabelMap[actionType] || t('确认质押赎回操作', 'Confirm Stake Redemption');
    const authLabel = parsedCustom ? `${baseAuthLabel} · ${formatBal(parsedCustom, 4)}` : baseAuthLabel;
    const btn = (triggerEl && typeof triggerEl.closest === 'function' ? triggerEl.closest('button') : triggerEl)
      || (typeof document !== 'undefined'
        ? Array.from(document.querySelectorAll('button[data-action="earn-pos-action"]')).find(
            (el) => el.getAttribute('data-type') === String(actionType) && el.getAttribute('data-target') === String(actionTarget)
          ) || null
        : null);
    const planAction = earnUiFn('planEarnPositionAction');
    const plan = planAction ? planAction({
      actionType,
      actionTarget,
      customAmount: parsedCustom,
      wallet,
      findPool: contracts.findStakingPool,
      readPoolTokenBalance: (pool) => (contracts.resolveWalletPoolTokenBalance ? contracts.resolveWalletPoolTokenBalance(wallet, pool) : 0),
      t,
      formatBal,
      shortenAddr
    }) : null;
    if (!plan) {
      showToast(t('该操作暂不可用，请刷新页面后重试', 'Action unavailable, please refresh and retry'));
      return;
    }
    const actionChain = plan.chain;
    const actionChainName = typeof getTxFlowChainName === 'function' ? getTxFlowChainName(actionChain) : String(actionChain).toUpperCase();
    const previewFn = earnUiFn('buildEarnRedeemPreviewView');
    const actionPreview = previewFn ? previewFn({ chain: actionChain, authLabel, amount: parsedCustom, chainName: actionChainName, t, formatBal }) : null;
    if (!actionPreview) {
      showToast(t('赎回预览不可用，请刷新页面后重试', 'Redemption preview unavailable, please refresh and retry'));
      return;
    }
    _earnActionInFlight = true;
    const prevTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('处理中...', 'Processing...');
    }
    // 每个动作都是「提交 → 记流水 → 成功 toast」：方法/参数/流水/文案由 Domain 计划给出，避免十几段复制粘贴漂移。
    const finishEarnAction = (res, record, toastZh, toastEn) => {
      recordWalletActivity(wallet, { type: 'unstake', txHash: res.txHash, ...record });
      showToast(`✅ ${t(toastZh, toastEn)}: ${shortenAddr(res.txHash)}`);
    };
    let stepper = null;
    try {
      if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(actionPreview))) return;
      if (!(await verifySecurityAuthAsync(wallet, authLabel))) {
        if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
        return;
      }
      stepper = typeof createTxStepperController === 'function'
        ? createTxStepperController(t('正在执行赎回操作', 'Executing Redemption'), actionPreview.steps)
        : null;
      if (stepper) stepper.setStep(0, 'active');
      showToast(t('正在提交赎回请求...', 'Submitting redemption...'));
      if (plan.needsEthers) await ensureEthersLoaded();
      let res = null;
      for (const call of plan.calls) {
        res = await contracts[call.method]({ wallet, ...call.args });
      }
      // 没有真实 txHash 一律当失败（Domain 抛 EARN_TX_HASH_MISSING），绝不在未确认时弹成功。
      const assertTxHash = earnUiFn('assertEarnTxHash');
      if (assertTxHash) assertTxHash(res, { actionType });
      finishEarnAction(res, plan.record(res), plan.toastZh, plan.toastEn);
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', chain: actionChain });
        stepper.finish(true, { text: t('交易已提交', 'Transaction submitted'), doneTitle: t('操作已完成', 'Completed') });
      }
      refreshAllBalancesAsync(false);
      setTimeout(() => refreshAllBalancesAsync(false).catch(() => {}), 5000).unref?.();
    } catch (err) {
      // 错误文案单一入口：Domain 稳定 code → 文案，未命中再回落旧通用映射。
      const describe = earnUiFn('describeEarnError');
      const msg = (describe ? describe(err, t, { chainLabel: actionChain, evm: actionChain !== 'near' }) : null)
        || (contracts && typeof contracts.toUserFriendlyError === 'function'
          ? contracts.toUserFriendlyError(err, '赎回失败，请稍后重试', 'Redemption failed. Please try again.')
          : t('赎回失败，请稍后重试', 'Redemption failed. Please try again.'));
      if (stepper) {
        stepper.setStep(0, 'error', { error: msg });
        stepper.finish(false, msg);
      }
      showToast(msg);
    } finally {
      _earnActionInFlight = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevTxt;
      }
    }
  }
