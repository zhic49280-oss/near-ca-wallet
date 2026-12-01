  // ==================== Earn / Liquid Staking Controller ====================

  // 池筛选/APY 口径/金额分区/Max 可花上限都是 Domain 纯函数（src/domain/earn/{pools,available}.mjs）；
  // 旧分片只留视图模型与中英文案：浏览器读 NearCAExecution.earnUi（或 NearCAFramework 平铺），
  // Node 单测 safeRequire 真实模块；都缺失时显式回退并一次性 console.warn，绝不静默吞掉。
  let _earnUiDomain;
  const _earnUiWarned = new Set();
  function earnUiFn(name) {
    if (_earnUiDomain === undefined) {
      const host = typeof globalThis !== 'undefined' ? globalThis : null;
      _earnUiDomain = [host?.NearCAExecution?.earnUi, host?.NearCAFramework, safeRequire('./domain/earn/pools.mjs')]
        .find((candidate) => candidate && typeof candidate.mergeStakingPoolSnapshot === 'function') || null;
    }
    if (_earnUiDomain && typeof _earnUiDomain[name] === 'function') return _earnUiDomain[name];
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
    const stakersCount = pool ? pool.stakersCount : null;
    return {
      id: pool?.id || '',
      apyText: formatPoolApyText(pool),
      availBalance: getEarnPoolAvailableBalance(wallet, pool),
      tvlText: formatPoolTvlDisplay(pool),
      stakersText: (typeof stakersCount === 'number' && Number.isFinite(stakersCount) && stakersCount > 0)
        ? stakersCount.toLocaleString('en-US')
        : '--',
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

  // NEAR 钱包字段里的四类持仓只有阈值/文案/动作不同，用一张表描述，避免四段复制粘贴各自漂移。
  const EARN_NEAR_POSITION_SPECS = {
    lock_convert: {
      min: 0.00001,
      sym: 'oRHEA',
      chain: (vp) => vp.chain || 'near',
      title: (vp) => vp.poolId || 'Rhea oRHEA Convert',
      sub: () => t('锁仓兑换中', 'Locked Converting'),
      amount: (vp, sym) => `${formatBal(vp.totalAmount, 4)} ${sym}`,
      action: (vp) => (Boolean(vp.canClaim) && Array.isArray(vp.claimableIds) && vp.claimableIds.length > 0)
        ? { type: 'orhea_claim', target: vp.claimableIds.join(','), label: t('领取 RHEA', 'Claim') }
        : null
    },
    xrhea_unstake: {
      min: 0.00001,
      sym: 'RHEA',
      chain: () => 'near',
      title: () => 'Rhea xRHEA Unstake',
      sub: () => t('xRHEA 解质押解锁中', 'xRHEA unstaking cooldown'),
      amount: (vp, sym) => `${formatBal(vp.totalAmount, 4)} ${sym}`,
      action: (vp) => (vp.canWithdraw && vp.requestId)
        ? { type: 'xrhea_claim', target: String(vp.requestId), label: t('领取 RHEA', 'Claim') }
        : null
    },
    near_lst_unstaked: {
      min: 0.0001,
      sym: 'NEAR',
      chain: () => 'near',
      title: (vp) => vp.contractId || 'NEAR LST',
      sub: () => t('解质押冷却中', 'Unbonding'),
      amount: (vp) => `${formatBal(vp.totalAmount, 4)} NEAR`,
      action: (vp) => (vp.canWithdraw && vp.contractId)
        ? { type: 'near_lst_withdraw', target: vp.contractId, label: t('提取', 'Withdraw') }
        : null
    },
    burrow_supply: {
      min: 0.00001,
      sym: 'NEAR',
      chain: () => 'near',
      title: (vp, sym) => `Burrow ${sym}`,
      sub: () => t('Burrow 活期存款', 'Burrow Supply Position'),
      amount: (vp, sym) => `${formatBal(vp.totalAmount, 4)} ${sym}`,
      action: (vp) => ({ type: 'burrow_withdraw', target: `${vp.tokenContract || 'wrap.near'}|${vp.decimals || 24}`, label: t('提取', 'Withdraw') })
    }
  };

  // 持仓区视图模型（NEAR 验证节点 / oRHEA 转换 / xRHEA / NEAR LST / Burrow / Solana / EVM）。
  // 只做展示拼装，判定口径全部来自 Domain（partitionStakingPositionAmounts 等）。
  function buildEarnPositionItems(wallet, isEn) {
    const posItems = [];
    const valList = Array.isArray(wallet.nearStakingPositions) ? wallet.nearStakingPositions : [];
    for (const vp of valList) {
      if (!vp) continue;
      const spec = EARN_NEAR_POSITION_SPECS[vp.type];
      if (spec) {
        if (!(vp.totalAmount > spec.min)) continue;
        const sym = vp.symbol || spec.sym;
        const act = spec.action(vp) || {};
        posItems.push({
          symbol: sym,
          chain: spec.chain(vp),
          title: vp.title || spec.title(vp, sym),
          subtitle: vp.subtitle || spec.sub(vp, sym),
          amountText: spec.amount(vp, sym),
          actionType: act.type || '',
          actionTarget: act.target || '',
          actionLabel: act.label || ''
        });
        continue;
      }
      const buckets = partitionEarnPosition(vp);
      if (!buckets.hasPosition) continue;
      const unlocked = buckets.unstaking + buckets.withdrawable;
      let statusText;
      if (buckets.mode === 'mixed') {
        statusText = `${t('质押中', 'Staked')}: ${formatBal(buckets.staked, 4)} · ${buckets.ready ? t('可提现', 'Withdrawable') : t('解质押冷却中', 'Unstaking')}: ${formatBal(unlocked, 4)}`;
      } else if (buckets.mode === 'staked') {
        statusText = t('验证节点质押中', 'Validator Staked');
      } else {
        statusText = buckets.ready ? t('已解质押 · 可提取', 'Unstaked · Ready') : t('解质押冷却中 (4 Epochs)', 'Unstaking (Cooldown)');
      }
      posItems.push({
        symbol: 'NEAR',
        chain: 'near',
        title: vp.poolId,
        subtitle: statusText,
        amountText: `${formatBal(buckets.total, 4)} NEAR`,
        actionType: buckets.ready ? 'near_withdraw' : (buckets.staked > 0 ? 'near_unstake' : ''),
        actionTarget: vp.poolId,
        actionLabel: buckets.ready ? t('提取', 'Withdraw') : (buckets.staked > 0 ? t('解质押', 'Unstake') : '')
      });
    }

    const nepMap = wallet.nearNep141Balances || {};
    const nearLstContracts = [
      { cid: 'lst.rhealab.near', sym: 'rNEAR', name: 'Rhea Staked NEAR', actionType: 'near_lst_unstake' },
      { cid: 'xtoken.rhealab.near', sym: 'xRHEA', name: 'Staked RHEA', actionType: 'xrhea_unstake' },
      { cid: 'meta-pool.near', sym: 'stNEAR', name: 'Meta Pool stNEAR', actionType: 'near_lst_unstake' },
      { cid: 'linear-protocol.near', sym: 'LiNEAR', name: 'LiNEAR Protocol', actionType: 'near_lst_unstake' },
      { cid: 'v2-nearx.stader-labs.near', sym: 'NearX', name: 'Stader NearX', actionType: 'near_lst_unstake' }
    ];
    for (const lst of nearLstContracts) {
      const b = nepMap[lst.cid]?.formatted;
      if (typeof b === 'number' && b > 0.00001) {
        posItems.push({
          symbol: lst.sym,
          chain: 'near',
          title: lst.name,
          subtitle: lst.cid,
          amountText: `${formatBal(b, 4)} ${lst.sym}`,
          actionType: lst.actionType,
          actionTarget: `${lst.cid}|${b}`,
          actionLabel: t('解质押', 'Unstake')
        });
      }
    }

    const solPosList = Array.isArray(wallet.solStakingPositions) ? wallet.solStakingPositions : [];
    for (const sp of solPosList) {
      if (!sp || !(sp.amount > 0.00001)) continue;
      const isJup = sp.type === 'jupiter_dao';
      const subAddr = String(sp.subtitle || '');
      const shortAddr = subAddr.length > 12 ? `${subAddr.slice(0, 6)}...${subAddr.slice(-4)}` : subAddr;
      let actionType = '';
      let actionTarget = '';
      let actionLabel = '';
      if (isJup) {
        if (sp.canWithdraw) {
          actionType = 'jup_dao_withdraw';
          actionTarget = 'withdraw';
          actionLabel = t('提取', 'Withdraw');
        } else if (sp.isMaxLock) {
          actionType = 'jup_dao_toggle';
          actionTarget = 'toggle_max_lock';
          actionLabel = t('开启解锁', 'Unstake');
        }
      } else if (sp.type === 'sol_validator' && sp.subtitle) {
        if (sp.isDeactivating && sp.isReadyToWithdraw) {
          actionType = 'sol_validator_withdraw';
          actionTarget = `${sp.subtitle}|${sp.lamports || 0}|${sp.amount || 0}`;
          actionLabel = t('提取', 'Withdraw');
        } else if (sp.isDeactivating) {
          actionLabel = t('冷却中', 'Cooling');
        } else {
          actionType = 'sol_validator_deactivate';
          actionTarget = `${sp.subtitle}|${sp.amount || 0}`;
          actionLabel = t('解质押', 'Unstake');
        }
      }
      const sym = sp.symbol || (isJup ? 'JUP' : 'SOL');
      posItems.push({
        symbol: sym,
        chain: sp.chain || 'sol',
        title: sp.title || (isJup ? 'Jupiter DAO (ASR)' : 'Solana Validator'),
        subtitle: isJup
          ? t('Jupiter DAO 锁仓质押', 'Jupiter DAO Locked Stake')
          : (shortAddr ? `${t('验证节点质押', 'Validator Stake')} · ${shortAddr}` : t('Solana 原生质押', 'Solana Native Stake')),
        amountText: `${formatBal(sp.amount, 4)} ${sym}`,
        actionType,
        actionTarget,
        actionLabel
      });
    }

    const solSpl = wallet.splBalances || {};
    const solLstMints = [
      { poolId: 'jito_sol', mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', sym: 'JitoSOL', name: 'Jito Liquid Staking' },
      { poolId: 'jupiter_sol', mint: 'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v', sym: 'jupSOL', name: 'Jupiter Staked SOL' },
      { poolId: 'marinade_msol', mint: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', sym: 'mSOL', name: 'Marinade Staked SOL' },
      { poolId: 'sanctum_inf', mint: '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm', sym: 'INF', name: 'Sanctum Infinity' }
    ];
    for (const sl of solLstMints) {
      const b = solSpl[sl.mint];
      if (typeof b === 'number' && b > 0.00001) {
        posItems.push({
          symbol: sl.sym,
          chain: 'sol',
          title: sl.name,
          subtitle: 'Solana LST',
          amountText: `${formatBal(b, 4)} ${sl.sym}`,
          actionType: 'lst_exit',
          actionTarget: `${sl.poolId}|${b}`,
          actionLabel: t('换回 SOL', 'Exit')
        });
      }
    }

    const readErc20PosBal = (chainKey, contractAddr) => {
      const eb = wallet.erc20Balances;
      if (!eb || !chainKey || !contractAddr) return 0;
      const cKey = String(chainKey).toLowerCase();
      const addrLower = String(contractAddr).toLowerCase();
      const nested = eb[cKey]?.[addrLower];
      if (typeof nested === 'number' && Number.isFinite(nested)) return nested;
      const flat = eb[`${cKey}_${addrLower}`];
      if (typeof flat === 'number' && Number.isFinite(flat)) return flat;
      return 0;
    };
    const seenEvmPoolIds = new Set();
    const liveEvmPositions = Array.isArray(wallet.evmStakingPositions) ? wallet.evmStakingPositions : [];
    for (const ep of liveEvmPositions) {
      if (!ep || !(ep.amount > 0.00001)) continue;
      if (ep.poolId) seenEvmPoolIds.add(ep.poolId);
      let actionType = '';
      let actionTarget = '';
      let actionLabel = '';
      if (ep.type === 'aave_v3' && ep.canWithdraw !== false && ep.poolId) {
        actionType = 'aave_withdraw';
        actionTarget = ep.poolId;
        actionLabel = t('提取', 'Withdraw');
      } else if (ep.type === 'erc4626' && ep.poolId) {
        if (ep.canUnstakeCooldown) {
          actionType = 'erc4626_unstake';
          actionTarget = ep.poolId;
          actionLabel = t('领取', 'Claim');
        } else if (ep.needsCooldown) {
          actionType = 'erc4626_cooldown';
          actionTarget = ep.poolId;
          actionLabel = t('发起冷却', 'Cooldown');
        } else if (ep.canRedeem) {
          actionType = 'erc4626_redeem';
          actionTarget = ep.poolId;
          actionLabel = t('赎回', 'Redeem');
        }
      } else if (ep.type === 'liquid_lst' && ep.canExit && ep.poolId) {
        actionType = 'lst_exit';
        actionTarget = `${ep.poolId}|${ep.amount}`;
        actionLabel = t('换回', 'Exit');
      }
      posItems.push({
        symbol: ep.outSymbol || ep.symbol,
        chain: ep.chain || 'eth',
        title: ep.title || ep.poolId,
        subtitle: ep.subtitle || `${String(ep.chain || 'eth').toUpperCase()} Earn`,
        amountText: `${formatBal(ep.amount, 4)} ${ep.symbol || ep.outSymbol}`,
        actionType,
        actionTarget,
        actionLabel
      });
    }

    const evmStakingPositions = [
      { chain: 'eth', contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', sym: 'stETH', title: 'Lido Staked ETH', subtitle: 'Ethereum · Lido', poolId: 'lido_steth', actionType: 'lst_exit' },
      { chain: 'eth', contract: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', sym: 'sUSDe', title: 'Ethena Staked USDe', subtitle: 'Ethereum · Ethena', poolId: 'ethena_susde', actionType: 'erc4626_cooldown' },
      { chain: 'eth', contract: '0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', sym: 'aEthUSDC', title: 'Aave V3 Ethereum USDC', subtitle: 'Ethereum · Aave V3', poolId: 'aave_eth_usdc', actionType: 'aave_withdraw' },
      { chain: 'eth', contract: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', sym: 'aEthWETH', title: 'Aave V3 Ethereum ETH', subtitle: 'Ethereum · Aave V3', poolId: 'aave_eth_weth', actionType: 'aave_withdraw' },
      { chain: 'base', contract: '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', sym: 'aBasUSDC', title: 'Aave V3 Base USDC', subtitle: 'Base · Aave V3', poolId: 'aave_base_usdc', actionType: 'aave_withdraw' },
      { chain: 'arb', contract: '0x724dc807b04555b71ed48a6896b6F41593b8C637', sym: 'aArbUSDCn', title: 'Aave V3 Arbitrum USDC', subtitle: 'Arbitrum · Aave V3', poolId: 'aave_arb_usdc', actionType: 'aave_withdraw' },
      { chain: 'arc', contract: '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', sym: 'steakUSDC', title: 'Steakhouse Prime USDC', subtitle: 'Arc · Morpho', poolId: 'arc_steak_usdc', actionType: 'erc4626_redeem' },
      { chain: 'hype', contract: '0xfD739d4e423301CE9385c1fb8850539D657C296D', sym: 'kHYPE', title: 'Kinetiq Staked HYPE', subtitle: 'HyperEVM · Kinetiq', poolId: 'hyper_khype', actionType: 'lst_exit' }
    ];
    for (const ep of evmStakingPositions) {
      if (ep.poolId && seenEvmPoolIds.has(ep.poolId)) continue;
      const b = readErc20PosBal(ep.chain, ep.contract);
      if (!(typeof b === 'number' && b > 0.00001)) continue;
      const isExit = ep.actionType === 'lst_exit';
      posItems.push({
        symbol: ep.sym,
        chain: ep.chain,
        title: ep.title,
        subtitle: ep.subtitle,
        amountText: `${formatBal(b, 4)} ${ep.sym}`,
        actionType: ep.actionType || '',
        actionTarget: isExit ? `${ep.poolId}|${b}` : (ep.poolId || ''),
        actionLabel: isExit
          ? t('换回', 'Exit')
          : (ep.actionType === 'erc4626_cooldown'
              ? t('发起冷却', 'Cooldown')
              : (ep.actionType === 'erc4626_redeem' ? t('赎回', 'Redeem') : t('提取', 'Withdraw')))
      });
    }
    return posItems;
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
      const posItems = buildEarnPositionItems(wallet, st.lang === 'en');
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
    const stakersCount = activePool.stakersCount;
    setEarnText('earn-stakers-val', (typeof stakersCount === 'number' && Number.isFinite(stakersCount) && stakersCount > 0)
      ? stakersCount.toLocaleString('en-US')
      : '--');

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

  function getEarnPoolLockupNotice(pool) {
    const kindFn = earnUiFn('getEarnPoolLockupKind');
    const kind = kindFn ? kindFn(pool) : '';
    if (kind === 'jupiter_lock') {
      return t('⚠️ 注意：Jupiter DAO 质押将开启永久锁仓，解锁需 30 天冷却期，且需参与治理投票才有 ASR 奖励。', '⚠️ Note: Jupiter DAO staking enables max lock (30-day unlock cooldown) and requires governance voting for ASR rewards.');
    }
    if (kind === 'susde_cooldown') {
      return t('⚠️ 注意：sUSDe 赎回需 7 天冷却期，期间资金不可提前提取。', '⚠️ Note: sUSDe unstaking requires a 7-day cooldown before withdrawal.');
    }
    if (kind === 'near_lst_cooldown') {
      return t('⚠️ 注意：NEAR 流动性质押常规解押需 2~3 天（4 Epochs）冷却期。', '⚠️ Note: NEAR liquid staking unstake requires ~2-3 days (4 epochs) cooldown.');
    }
    if (kind === 'orhea_lock') {
      return t('⚠️ 注意：oRHEA 转换按所选锁仓天数（15~181 天）到期后方可领取。', '⚠️ Note: oRHEA conversion is locked for the selected period (15–181 days) until maturity.');
    }
    return '';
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
    const actionChain = (() => {
      if (actionType === 'sol_validator_deactivate' || actionType === 'sol_validator_withdraw' || actionType === 'jup_dao_toggle' || actionType === 'jup_dao_withdraw') return 'sol';
      if (actionType === 'lst_exit') {
        const [pid] = String(actionTarget || '').split('|');
        const cfg = contracts.findStakingPool ? contracts.findStakingPool(pid) : null;
        return (cfg && cfg.chain) || 'sol';
      }
      if (actionType === 'aave_withdraw' || actionType === 'erc4626_redeem' || actionType === 'erc4626_cooldown' || actionType === 'erc4626_unstake') {
        const cfg = contracts.findStakingPool ? contracts.findStakingPool(actionTarget) : null;
        return (cfg && cfg.chain) || 'eth';
      }
      return 'near';
    })();
    const actionChainName = typeof getTxFlowChainName === 'function' ? getTxFlowChainName(actionChain) : String(actionChain).toUpperCase();
    const actionSteps = [{ title: authLabel, chain: actionChain }];
    const actionPreview = {
      title: t('确认赎回 / 领取', 'Confirm Redeem / Claim'),
      subtitle: authLabel,
      networkPath: actionChainName,
      feeText: actionChain === 'near' ? '< 0.01 NEAR' : (actionChain === 'sol' ? '≈ 0.0005 SOL' : t('由网络自动扣除', 'Network auto-calculated')),
      detailRows: parsedCustom ? [{ label: t('操作数量', 'Amount'), value: formatBal(parsedCustom, 6), mono: true }] : [],
      confirmLabel: t('确认执行', 'Confirm'),
      steps: actionSteps
    };
    _earnActionInFlight = true;
    const prevTxt = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('处理中...', 'Processing...');
    }
    // 每个动作都是「提交 → 记流水 → 成功 toast」，差异走参数，避免十几段复制粘贴各自漂移。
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
        ? createTxStepperController(t('正在执行赎回操作', 'Executing Redemption'), actionSteps)
        : null;
      if (stepper) stepper.setStep(0, 'active');
      showToast(t('正在提交赎回请求...', 'Submitting redemption...'));
      let res = null;
      if (actionType === 'sol_validator_deactivate') {
        const [stakeAcct, amtStr] = String(actionTarget || '').split('|');
        res = await contracts.deactivateSolanaStakeAccount({ wallet, stakeAccount: stakeAcct });
        finishEarnAction(res, {
          symbol: 'SOL', chain: 'sol', amount: Number(amtStr) || 0,
          title: `${t('SOL 验证节点解押', 'Deactivate SOL Stake')} · ${shortenAddr(stakeAcct)}`
        }, '已提交 SOL 质押解押 (冷却约 1 Epoch)', 'SOL stake deactivation submitted');
      } else if (actionType === 'sol_validator_withdraw') {
        const [stakeAcct, lamportsStr, amtStr] = String(actionTarget || '').split('|');
        res = await contracts.withdrawSolanaStakeAccount({ wallet, stakeAccount: stakeAcct, lamports: lamportsStr });
        finishEarnAction(res, {
          symbol: 'SOL', chain: 'sol', amount: Number(amtStr) || 0,
          title: `${t('SOL 验证节点提取', 'Withdraw SOL Stake')} · ${shortenAddr(stakeAcct)}`
        }, 'SOL 已提取至钱包余额', 'SOL withdrawn to wallet');
      } else if (actionType === 'near_unstake' || actionType === 'near_withdraw') {
        const isUnstake = actionType === 'near_unstake';
        res = await contracts[isUnstake ? 'unstakeFromNearValidator' : 'withdrawFromNearValidator']({ wallet, validatorId: actionTarget });
        const pos = (wallet.nearStakingPositions || []).find((x) => x && x.poolId === actionTarget);
        finishEarnAction(res, {
          symbol: 'NEAR', chain: 'near',
          amount: Number((isUnstake ? pos?.stakedNear : pos?.unstakedNear) || pos?.totalNear || 0),
          title: `${isUnstake ? t('解质押', 'Unstake') : t('提取质押', 'Withdraw')} · ${actionTarget}`
        }, isUnstake ? '已提交解质押 (冷却约 4 Epochs)' : '已提取至 NEAR 余额', isUnstake ? 'Unstake submitted' : 'Withdrawn to NEAR balance');
      } else if (actionType === 'aave_withdraw') {
        await ensureEthersLoaded();
        const poolCfg = contracts.findStakingPool ? contracts.findStakingPool(actionTarget) : null;
        const posAmt = parsedCustom || (poolCfg ? Number(contracts.resolveWalletPoolTokenBalance?.(wallet, poolCfg) || 0) : 0);
        res = await contracts.withdrawFromAaveV3({ wallet, poolId: actionTarget, amount: parsedCustom ? String(parsedCustom) : 'max' });
        finishEarnAction(res, {
          symbol: poolCfg?.inSymbol || 'USDC', chain: poolCfg?.chain || 'eth', amount: posAmt,
          title: `${t('Aave V3 提取', 'Aave V3 Withdraw')} · ${actionTarget}`
        }, 'Aave 本息提取已提交', 'Aave V3 withdraw submitted');
      } else if (actionType === 'burrow_withdraw') {
        const [tokContract, decStr] = String(actionTarget || '').split('|');
        res = await contracts.withdrawFromBurrow({ wallet, tokenContract: tokContract, amount: parsedCustom ? String(parsedCustom) : 'max', decimals: Number(decStr) || 24 });
        const sym = tokContract === 'wrap.near'
          ? 'NEAR'
          : (tokContract.includes('usdt') ? 'USDT' : (tokContract.includes('17208628') ? 'USDC' : 'NEAR'));
        finishEarnAction(res, {
          symbol: sym, chain: 'near', amount: parsedCustom || Number(res?.amount || 0),
          title: `${t('Burrow 提取', 'Burrow Withdraw')} · ${sym}`
        }, 'Burrow 存款提取已提交', 'Burrow withdraw submitted');
      } else if (actionType === 'orhea_claim') {
        const ids = String(actionTarget || '').split(',').map((s) => s.trim()).filter(Boolean);
        res = await contracts.claimRheaOrheaConversion({ wallet, conversionIds: ids });
        finishEarnAction(res, {
          symbol: 'RHEA', chain: 'near', amount: Number(res?.amount || 0),
          title: t('领取 oRHEA 到期兑换', 'Claim Matured RHEA')
        }, 'RHEA 领取已提交', 'RHEA claim submitted');
      } else if (actionType === 'xrhea_unstake') {
        const [cid, amtStr] = String(actionTarget || '').split('|');
        const unstakeAmt = parsedCustom || Number(amtStr);
        res = await contracts.unstakeFromNearLst({
          wallet,
          contractId: cid || 'xtoken.rhealab.near',
          amount: unstakeAmt,
          action: 'unstake'
        });
        finishEarnAction(res, {
          symbol: 'RHEA', chain: 'near', amount: unstakeAmt || 0,
          title: t('xRHEA 解质押', 'xRHEA Unstake')
        }, '已提交 xRHEA 解质押请求', 'xRHEA unstake requested');
      } else if (actionType === 'xrhea_claim') {
        res = await contracts.unstakeFromNearLst({
          wallet,
          contractId: 'xtoken.rhealab.near',
          action: 'claim_unstake',
          requestId: actionTarget
        });
        finishEarnAction(res, {
          symbol: 'RHEA', chain: 'near', amount: Number(res?.amount || 0),
          title: t('领取已解锁 RHEA', 'Claim xRHEA Unstake')
        }, 'RHEA 领取已提交', 'RHEA claim submitted');
      } else if (actionType === 'near_lst_unstake') {
        const [cid, amtStr] = String(actionTarget || '').split('|');
        const unstakeAmt = parsedCustom || Number(amtStr);
        res = await contracts.unstakeFromNearLst({
          wallet,
          contractId: cid,
          amount: unstakeAmt,
          action: 'unstake'
        });
        finishEarnAction(res, {
          symbol: 'NEAR', chain: 'near', amount: unstakeAmt || 0,
          title: `${t('解质押', 'Unstake')} · ${cid}`
        }, '已提交 NEAR LST 解质押 (冷却约 2-3 天)', 'NEAR LST unstake submitted');
      } else if (actionType === 'near_lst_withdraw') {
        res = await contracts.unstakeFromNearLst({
          wallet,
          contractId: actionTarget,
          action: 'withdraw_all'
        });
        finishEarnAction(res, {
          symbol: 'NEAR', chain: 'near', amount: Number(res?.amount || 0),
          title: `${t('提取已解质押 NEAR', 'Withdraw NEAR LST')} · ${actionTarget}`
        }, 'NEAR 提取已提交', 'NEAR withdraw submitted');
      } else if (actionType === 'jup_dao_toggle' || actionType === 'jup_dao_withdraw') {
        const isToggle = actionType === 'jup_dao_toggle';
        const jupPos = (wallet.solStakingPositions || []).find((x) => x && x.type === 'jupiter_dao');
        res = await contracts.unstakeJupiterDao({ wallet, action: isToggle ? 'toggle_max_lock' : 'withdraw' });
        finishEarnAction(res, {
          symbol: 'JUP', chain: 'sol', amount: Number(jupPos?.amount || 0),
          title: isToggle ? t('开启 JUP 30天解锁', 'Start JUP 30d Unlock') : t('提取已解锁 JUP', 'Withdraw JUP')
        }, isToggle ? '已关闭永久锁仓，30天解锁倒计时开始' : 'JUP 提取已提交', isToggle ? 'JUP 30d unlock started' : 'JUP withdraw submitted');
      } else if (actionType === 'lst_exit') {
        const [poolId, amtStr] = String(actionTarget || '').split('|');
        const exitAmt = parsedCustom || Number(amtStr);
        const poolCfg = contracts.findStakingPool ? contracts.findStakingPool(poolId) : null;
        if (poolCfg && poolCfg.chain !== 'near' && poolCfg.chain !== 'sol') {
          await ensureEthersLoaded();
        }
        res = await contracts.exitLiquidStakingToken({ wallet, poolId, amount: exitAmt });
        finishEarnAction(res, {
          symbol: poolCfg?.outSymbol || 'LST', toSymbol: poolCfg?.inSymbol || '', chain: poolCfg?.chain || 'sol', amount: exitAmt || 0,
          title: `${t('流动性质押换回', 'Exit LST')} · ${poolCfg?.name || poolId}`
        }, 'LST 换回已提交', 'LST exit swap submitted');
      } else if (actionType === 'erc4626_redeem' || actionType === 'erc4626_cooldown' || actionType === 'erc4626_unstake') {
        await ensureEthersLoaded();
        const poolCfg = contracts.findStakingPool ? contracts.findStakingPool(actionTarget) : null;
        const mode = actionType === 'erc4626_cooldown' ? 'cooldown' : (actionType === 'erc4626_unstake' ? 'unstake' : 'auto');
        res = await contracts.redeemErc4626Vault({ wallet, poolId: actionTarget, shares: parsedCustom ? String(parsedCustom) : 'max', mode });
        finishEarnAction(res, {
          symbol: poolCfg?.inSymbol || 'USDC', chain: poolCfg?.chain || 'eth', amount: parsedCustom || Number(res?.amount || 0),
          title: `${poolCfg?.name || actionTarget} (${mode})`
        },
        actionType === 'erc4626_cooldown' ? '已发起 sUSDe 冷却解锁期' : '金库赎回已提交',
        actionType === 'erc4626_cooldown' ? 'sUSDe cooldown initiated' : 'Vault redeem submitted');
      }
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', chain: actionChain });
        stepper.finish(true, { text: t('交易已提交', 'Transaction submitted'), doneTitle: t('操作已完成', 'Completed') });
      }
      refreshAllBalancesAsync(false);
      setTimeout(() => refreshAllBalancesAsync(false).catch(() => {}), 5000).unref?.();
    } catch (err) {
      const msg = contracts && typeof contracts.toUserFriendlyError === 'function'
        ? contracts.toUserFriendlyError(err, '赎回失败，请稍后重试', 'Redemption failed. Please try again.')
        : t('赎回失败，请稍后重试', 'Redemption failed. Please try again.');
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
