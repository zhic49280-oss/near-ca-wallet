  // ==================== Earn / Liquid Staking Controller ====================
  // 池筛选/APY 口径/可动余额统一走 Domain（170 的 earnUiFn → NearCAExecution.earnUi / NearCAFramework / 模块直连）；
  // 质押前置校验（最低量 + 原生 Gas）在 src/domain/earn/execute.mjs，错误文案在 errors.mjs，
  // 下单预览（APY/锁定期/手续费）在 src/domain/earn/pools.mjs。本分片只留事件编排、鉴权、步进器与 DOM。

  let _stakingRefreshSeq = 0;
  let _stakingFeedbackRefreshSeq = 0;

  // 质押前置校验 + 错误文案：单一解析入口（浏览器 NearCAExecution，Node 旧测试 require 同一模块）。
  let _earnPreflight;
  function earnPreflight() {
    if (_earnPreflight === undefined) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null;
      _earnPreflight = {
        assertStakePreconditions: (bridge && bridge.earn && bridge.earn.assertStakePreconditions)
          || safeRequire('./domain/earn/execute.mjs')?.assertStakePreconditions || null,
        describeEarnError: (bridge && bridge.earnErrors && bridge.earnErrors.describeEarnError)
          || safeRequire('./domain/earn/errors.mjs')?.describeEarnError || null
      };
    }
    return _earnPreflight;
  }

  async function refreshStakingMetrics(showFeedback = false) {
    const st = getState();
    const contracts = getContracts();
    if (st.staking.loading && !showFeedback) return;
    st.staking.loading = true;
    const reqSeq = ++_stakingRefreshSeq;
    const fbSeq = showFeedback ? ++_stakingFeedbackRefreshSeq : 0;
    const refreshBtn = $('btn-earn-refresh');
    const loadingZh = '刷新中...';
    const loadingEn = 'Refreshing...';
    let prevBtnTxt = '';
    if (refreshBtn && showFeedback) {
      if (!refreshBtn.dataset) refreshBtn.dataset = {};
      if (!refreshBtn.disabled) {
        const raw = String(refreshBtn.textContent || '').trim();
        if (raw && raw !== loadingZh && raw !== loadingEn) {
          refreshBtn.dataset.baseLabel = raw;
        }
      }
      prevBtnTxt = refreshBtn.dataset.baseLabel || '';
      refreshBtn.disabled = true;
      refreshBtn.textContent = t(loadingZh, loadingEn);
    }
    try {
      const pools = await contracts.fetchLiveStakingMetrics({
        useCache: !showFeedback && Boolean(st.staking.pools),
        onFastUpdate: (fastPools) => {
          if (reqSeq !== _stakingRefreshSeq) return;
          if (Array.isArray(fastPools) && fastPools.length > 0) {
            st.staking.pools = fastPools;
            renderEarnView();
          }
        }
      });
      if (reqSeq !== _stakingRefreshSeq) return;
      st.staking.pools = pools;
      if (typeof st.saveCachedStakingMetrics === 'function') st.saveCachedStakingMetrics(pools);
      renderEarnView();
      const detailSheet = $('sheet-token-detail');
      if (detailSheet && detailSheet.classList && detailSheet.classList.contains('open')) {
        renderTokenDetailSheet();
      }
      if (showFeedback) showToast(t('已同步实时质押年化', 'Staking APY synced'));
    } catch (err) {
      if (reqSeq !== _stakingRefreshSeq) return;
      if (showFeedback) {
        const msg = contracts && typeof contracts.toUserFriendlyError === 'function'
          ? contracts.toUserFriendlyError(err, '获取质押利率失败，请稍后重试', 'Failed to refresh APY. Please try again.')
          : t('获取质押利率失败', 'Failed to fetch APY');
        showToast(msg);
      }
    } finally {
      if (reqSeq === _stakingRefreshSeq) {
        st.staking.loading = false;
      }
      if (refreshBtn && showFeedback && fbSeq === _stakingFeedbackRefreshSeq) {
        refreshBtn.disabled = false;
        const base = (refreshBtn.dataset && refreshBtn.dataset.baseLabel) || prevBtnTxt;
        refreshBtn.textContent = base || t('刷新利率', 'Refresh APY');
      }
    }
  }
  const refreshEarnMetricsAsync = refreshStakingMetrics;

  // 薄 delegate：保留旧函数名/返回形状，真实判定全在 Domain（口径缺失时给安全默认值，金额类宁缺勿造）。
  function getEarnPoolAvailableBalance(wallet, pool) {
    return earnUiFn('resolveEarnPoolAvailableBalance')?.({ wallet, pool, contracts: getContracts() }) ?? null;
  }
  const getFilteredStakingPools = (pools, filterKey, searchQuery) => earnUiFn('getFilteredStakingPools')?.(pools, filterKey, searchQuery) ?? [];
  const getPoolCategoryMeta = (pool) => earnUiFn('getPoolCategoryMeta')?.(pool, t) ?? { label: '', cls: 'cat-staking' };
  const getEffectivePoolRate = (pool) => earnUiFn('getEffectivePoolRate')?.(pool, getState().staking.lockDays || 181) ?? (pool ? pool.rate : null);
  const formatLockTierLabel = (tier) => earnUiFn('formatLockTierLabel')?.(tier, t) ?? '--';
  const formatPoolApyText = (p) => earnUiFn('formatPoolApyText')?.(p, t) ?? '--';

  async function executeSelectedStakeInner() {
    const st = getState();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet) return;

    const pools = st.staking.pools || contracts.STAKING_POOLS;
    const pool = (contracts.findStakingPool && contracts.findStakingPool(st.staking.selectedPoolId))
      || pools.find((p) => p.id === st.staking.selectedPoolId)
      || pools[0];
    const amt = Number($('earn-amount-in')?.value || 0);
    const avail = getEarnPoolAvailableBalance(wallet, pool);
    const preflight = earnPreflight();
    if (!preflight.assertStakePreconditions) {
      showToast(t('质押前置校验不可用，请刷新页面后重试', 'Stake precheck unavailable, please refresh and retry'));
      return;
    }

    try {
      // 最低质押量 + 原生 Gas 预留：Domain 单一口径（原来这里内联了两份分支判断）。
      preflight.assertStakePreconditions({
        pool,
        amount: amt,
        available: avail,
        nativeAvailable: wallet.nativeBalances?.[pool.chain] ?? (pool.chain === 'near' ? wallet.nearBalance : 0) ?? 0,
        wrappedBalance: pool.isNativeWrapSupply && contracts.resolveWalletPoolTokenBalance
          ? (contracts.resolveWalletPoolTokenBalance(wallet, { ...pool, isTokenStake: true, useNativeOrPrecompile: false }) || 0)
          : null,
        gasReserve: pool.chain === 'near' ? 0.12 : (pool.chain === 'eth' ? 0.005 : 0.002),
        minNativeBuffer: (contracts.DEFAULT_GAS_BUFFERS && contracts.DEFAULT_GAS_BUFFERS[String(pool.chain || '').toLowerCase()]) || 0
      });
      contracts.validateSufficientChainBalance({
        wallet,
        chain: pool.chain,
        tokenSymbol: pool.inSymbol,
        amount: amt,
        isNative: !pool.isTokenStake && !pool.isNativeWrapSupply,
        tokenBalance: (pool.isTokenStake || pool.isNativeWrapSupply) ? avail : null
      });
    } catch (err) {
      const msg = preflight.describeEarnError?.(err, { chainLabel: pool.chainLabel, symbol: pool.inSymbol, evm: pool.chain !== 'near' })
        || (contracts && typeof contracts.toUserFriendlyError === 'function'
          ? contracts.toUserFriendlyError(err, '无法发起质押，请检查余额后重试', 'Unable to stake. Please check your balance and try again.')
          : t('无法发起质押，请检查余额后重试', 'Unable to stake. Please check your balance and try again.'));
      showToast(msg);
      return;
    }

    const earnChainName = typeof getTxFlowChainName === 'function' ? getTxFlowChainName(pool.chain) : String(pool.chain || '').toUpperCase();
    const stakePreview = earnUiFn('buildStakePreviewView')?.({
      pool,
      amount: amt,
      apyMap: st.staking.apyMap,
      lockDays: st.staking.lockDays || 181,
      chainName: earnChainName,
      t
    }) || null;
    if (!stakePreview) {
      showToast(t('质押预览不可用，请刷新页面后重试', 'Stake preview unavailable, please refresh and retry'));
      return;
    }

    if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(stakePreview))) return;
    if (!(await verifySecurityAuthAsync(wallet, `${t('确认质押', 'Confirm stake')} ${amt} ${pool.inSymbol}`))) {
      if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
      return;
    }

    const stepper = typeof createTxStepperController === 'function'
      ? createTxStepperController(t('正在执行质押', 'Executing Stake'), stakePreview.steps)
      : null;
    if (stepper) stepper.setStep(0, 'active');

    const btn = $('btn-execute-stake');
    const prevBtnTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('质押提交中...', 'Staking...');
    }
    try {
      if (pool.chain !== 'near' && pool.chain !== 'sol') {
        await ensureEthersLoaded();
      }
      const res = await contracts.executeOnChainStaking({
        wallet,
        poolId: pool.id,
        amount: amt,
        lockDays: st.staking.lockDays || 181,
        tokenBalance: pool.isTokenStake ? avail : null
      });
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', explorerUrl: (res && res.explorerUrl) || '', chain: pool.chain });
        stepper.finish(true, {
          text: `${pool.name} ${t('质押成功', 'Staked')}`,
          doneTitle: t('质押成功', 'Stake Completed')
        });
      }
      st.staking.amountIn = '';
      if ($('earn-amount-in')) $('earn-amount-in').value = '';
      if ($('earn-est-out')) $('earn-est-out').textContent = '--';
      const rec = $('earn-tx-receipt');
      if (rec) {
        rec.classList.remove('hidden');
        const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
        if (fw && typeof fw.mountEarnStakeSheetPanel === 'function') {
          fw.mountEarnStakeSheetPanel(rec, {
            mode: 'receipt',
            receipt: { txHash: res.txHash, explorerUrl: res.explorerUrl || '' },
            isEn: st.lang === 'en',
            shortenAddr
          });
        } else {
          rec.innerHTML = `
          <div class="meta-row"><span class="meta-key">${t('交易哈希', 'Transaction ID')}</span><span class="mono text-emerald">${escapeHtml(shortenAddr(res.txHash, 10, 8))}</span></div>
          ${res.explorerUrl && isValidHttpsUrl(res.explorerUrl) ? `<a href="${escapeHtml(res.explorerUrl)}" target="_blank" rel="noopener noreferrer" class="text-cyan" style="font-size:11.5px;">${t('在区块浏览器查看 ↗', 'View on Explorer ↗')}</a>` : ''}
        `;
        }
      }
      recordWalletActivity(wallet, {
        type: 'stake',
        symbol: pool.inSymbol,
        toSymbol: pool.outSymbol,
        chain: pool.chain,
        amount: amt,
        txHash: res.txHash,
        title: `${pool.name} (${pool.inSymbol} ➔ ${pool.outSymbol})`
      });
      showToast(`✅ ${pool.name} ${t('质押成功', 'Staked')}`);
      refreshAllBalancesAsync(false);
      setTimeout(() => refreshAllBalancesAsync(false).catch(() => {}), 5000).unref?.();
      setTimeout(() => refreshAllBalancesAsync(false).catch(() => {}), 15000).unref?.();
    } catch (err) {
      const msg = contracts && typeof contracts.toUserFriendlyError === 'function'
        ? contracts.toUserFriendlyError(err, '质押失败，请稍后重试', 'Staking failed. Please try again.')
        : t('质押失败，请稍后重试', 'Staking failed. Please try again.');
      if (stepper) {
        stepper.setStep(0, 'error', { error: msg });
        stepper.finish(false, msg);
      }
      showToast(msg);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevBtnTxt || t('确认链上质押', 'Confirm On-Chain Stake');
      }
    }
  }
