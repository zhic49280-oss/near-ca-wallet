// Chains 层 · NEAR 验证者质押 / Rhea oRHEA / xRHEA / LST / Burrow 链上仓位读取。
// 依赖规则：不 import UI / Domain / 旧全局；RPC 与金额换算由调用方注入。

const LST_POOL_ID_MAP = Object.freeze({
  'lst.rhealab.near': 'rhea_rnear',
  'meta-pool.near': 'metapool_stnear',
  'linear-protocol.near': 'linear_near',
  'v2-nearx.stader-labs.near': 'stader_nearx'
});

const BURROW_META_MAP = Object.freeze({
  'wrap.near': { poolId: 'burrow_near_wnear', symbol: 'NEAR', baseDec: 24, defaultInternalDec: 24 },
  'usdt.tether-token.near': { poolId: 'burrow_near_usdt', symbol: 'USDT', baseDec: 6, defaultInternalDec: 18 },
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': {
    poolId: 'burrow_near_usdc',
    symbol: 'USDC',
    baseDec: 6,
    defaultInternalDec: 18
  }
});

function extractOrheaEntries(orheaAcc) {
  if (Array.isArray(orheaAcc)) {
    return orheaAcc.map((c, idx) => [c?.conversion_id ?? c?.id ?? idx, c]);
  }
  if (!orheaAcc || typeof orheaAcc !== 'object') return [];
  if (Array.isArray(orheaAcc.conversions)) {
    return orheaAcc.conversions.map((c, idx) => [c?.conversion_id ?? c?.id ?? idx, c]);
  }
  if (orheaAcc.conversions && typeof orheaAcc.conversions === 'object') {
    return Object.entries(orheaAcc.conversions);
  }
  return [];
}

function parseOrheaLockPosition(orheaAcc, nowMs, t) {
  const entries = extractOrheaEntries(orheaAcc);
  if (entries.length === 0) return null;
  let totalRaw = 0n;
  let activeCount = 0;
  const claimableIds = [];
  const activeIds = [];
  const nowNs = BigInt(nowMs) * 1000000n;
  for (const [entryId, conv] of entries) {
    if (!conv || typeof conv !== 'object') continue;
    const statusLower = String(conv.status || '').toLowerCase();
    if (conv.is_withdrawn === true || conv.withdrawn === true || statusLower === 'withdrawn' || statusLower === 'claimed') {
      continue;
    }
    const detail = (conv.conversion_detail && typeof conv.conversion_detail === 'object') ? conv.conversion_detail : conv;
    const convId = conv.conversion_id ?? conv.id ?? entryId ?? null;
    const sourceVal = detail.source_amount ?? detail.amount ?? detail.locked_amount ?? detail.source_token_amount ?? '0';
    const claimedVal = detail.claimed_amount ?? '0';
    try {
      const remainingBig = BigInt(String(sourceVal)) - BigInt(String(claimedVal));
      if (remainingBig <= 0n) continue;
      totalRaw += remainingBig;
      activeCount += 1;
      if (convId !== null && convId !== undefined) {
        activeIds.push(String(convId));
        const lockDays = Number(conv.conversion_strategy?.Oneshot?.lock_period_days ?? detail.lock_period_days ?? 0);
        const startMs = Number(detail.start_time_ms ?? conv.start_time_ms ?? 0);
        let isClaimable = false;
        if (Number.isFinite(startMs) && startMs > 0 && Number.isFinite(lockDays) && lockDays > 0) {
          isClaimable = (startMs + lockDays * 86400_000) <= nowMs;
        } else {
          const releaseTime = detail.release_timestamp ?? detail.unlock_time ?? detail.end_timestamp ?? conv.release_timestamp ?? conv.unlock_time ?? conv.end_timestamp ?? 0;
          const relBig = BigInt(String(releaseTime || '0'));
          if (relBig > 0n) {
            isClaimable = relBig < 1000000000000000n ? (Number(relBig) <= nowMs) : (relBig <= nowNs);
          }
        }
        if (isClaimable) claimableIds.push(String(convId));
      }
    } catch (_) {}
  }
  const totalAmount = Number(totalRaw / 10n ** 12n) / 1e6;
  if (!Number.isFinite(totalAmount) || totalAmount <= 0.00001) return null;
  return {
    type: 'lock_convert',
    poolId: 'rhea_orhea_convert',
    contractId: 'orhea-conv.rhealab.near',
    symbol: 'oRHEA',
    totalAmount,
    activeIds,
    claimableIds,
    canClaim: claimableIds.length > 0,
    chain: 'near',
    title: 'Rhea oRHEA Convert',
    subtitle: t(`锁仓兑换中 (${activeCount} 笔)`, `Locked Converting (${activeCount})`)
  };
}

export async function fetchNearAccountStakingPositions({
  nearAccountId,
  fetchJson,
  viewNear,
  runWithConcurrency,
  fromBaseUnits,
  findStakingPool,
  stakingPools = [],
  translate,
  now = () => Date.now()
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  const acct = String(nearAccountId || '').trim().toLowerCase();
  if (!acct) return [];
  const positions = [];
  try {
    const [full, orheaAcc, burrowAcc] = await Promise.all([
      fetchJson(`https://api.fastnear.com/v1/account/${encodeURIComponent(acct)}/full`, {}, 5000).catch(() => null),
      viewNear('orhea-conv.rhealab.near', 'get_account', { account_id: acct }).catch(() => null),
      viewNear('contract.main.burrow.near', 'get_account', { account_id: acct }).catch(() => null)
    ]);

    const pools = full && Array.isArray(full.pools) ? full.pools : [];
    const validatorResults = await runWithConcurrency(
      pools.slice(0, 12),
      6,
      async (p) => {
        const poolId = String((p && p.pool_id) || '').trim();
        if (!poolId) return null;
        const accInfo = await viewNear(poolId, 'get_account', { account_id: acct }).catch(() => null);
        if (!accInfo) return null;
        const stakedRaw = BigInt(String(accInfo.staked_balance || '0'));
        const unstakedRaw = BigInt(String(accInfo.unstaked_balance || '0'));
        if (stakedRaw + unstakedRaw <= 5n * 10n ** 20n) return null;
        const stakedNear = Number(stakedRaw / 10n ** 18n) / 1e6;
        const unstakedNear = Number(unstakedRaw / 10n ** 18n) / 1e6;
        return {
          type: 'validator',
          poolId,
          stakedNear,
          unstakedNear,
          totalNear: stakedNear + unstakedNear,
          canWithdraw: Boolean(accInfo.can_withdraw) && unstakedRaw > 10n ** 18n
        };
      }
    );
    validatorResults.filter(Boolean).forEach((pos) => positions.push(pos));

    const orheaPos = parseOrheaLockPosition(orheaAcc, now(), t);
    if (orheaPos) positions.push(orheaPos);

    const xrheaReqs = await viewNear('xtoken.rhealab.near', 'get_account_unstake_requests', { account_id: acct }).catch(() => null);
    const lstUnstakeStates = await runWithConcurrency(
      ['lst.rhealab.near', 'meta-pool.near', 'linear-protocol.near', 'v2-nearx.stader-labs.near'],
      4,
      async (cid) => {
        const [amtStr, availFlag] = await Promise.all([
          viewNear(cid, 'get_account_unstaked_balance', { account_id: acct }).catch(() => null),
          viewNear(cid, 'is_account_unstaked_balance_available', { account_id: acct }).catch(() => null)
        ]);
        return { cid, amtStr, availFlag: Boolean(availFlag) };
      }
    );

    if (Array.isArray(xrheaReqs) && xrheaReqs.length > 0) {
      const nowNs = BigInt(now()) * 1000000n;
      for (const req of xrheaReqs) {
        if (!req || !req.request_id) continue;
        const amt = Number(fromBaseUnits(String(req.amount || '0'), 18));
        if (!(amt > 0.00001)) continue;
        const unlockTs = BigInt(String(req.unlock_timestamp || req.release_timestamp || '0'));
        positions.push({
          type: 'xrhea_unstake',
          poolId: 'rhea_xrhea',
          contractId: 'xtoken.rhealab.near',
          requestId: String(req.request_id),
          symbol: 'RHEA',
          totalAmount: amt,
          canWithdraw: unlockTs > 0n && unlockTs <= nowNs,
          chain: 'near',
          title: 'Rhea xRHEA Unstake',
          subtitle: unlockTs > 0n && unlockTs <= nowNs
            ? t('已解锁可领取 RHEA', 'Unlocked — ready to claim')
            : t('xRHEA 解质押解锁中', 'xRHEA unstaking cooldown')
        });
      }
    }

    for (const st of lstUnstakeStates) {
      if (!st || !st.amtStr || !/^\d+$/.test(String(st.amtStr))) continue;
      const nearAmt = Number(fromBaseUnits(String(st.amtStr), 24));
      if (!(nearAmt > 0.0001)) continue;
      const pid = LST_POOL_ID_MAP[st.cid] || st.cid;
      const poolInfo = typeof findStakingPool === 'function' ? findStakingPool(pid) : null;
      positions.push({
        type: 'near_lst_unstaked',
        poolId: pid,
        contractId: st.cid,
        symbol: 'NEAR',
        totalAmount: nearAmt,
        canWithdraw: st.availFlag,
        chain: 'near',
        title: `${(poolInfo && poolInfo.name) || st.cid}`,
        subtitle: st.availFlag
          ? t('解质押已完成，可提取 NEAR', 'Unstake ready to withdraw')
          : t('解质押冷却中 (约 2-3 天)', 'Unbonding (~2-3 days)')
      });
    }

    const burrowSupplied = burrowAcc && Array.isArray(burrowAcc.supplied) ? burrowAcc.supplied : [];
    if (burrowSupplied.length > 0) {
      const assetInfos = await Promise.all(
        burrowSupplied.map((item) => {
          const tokId = item && item.token_id ? String(item.token_id) : '';
          return tokId ? viewNear('contract.main.burrow.near', 'get_asset', { token_id: tokId }).catch(() => null) : Promise.resolve(null);
        })
      );
      burrowSupplied.forEach((item, idx) => {
        const tokId = String((item && item.token_id) || '').trim();
        const rawBal = String((item && item.balance) || '0');
        if (!tokId || !/^\d+$/.test(rawBal) || BigInt(rawBal) <= 0n) return;
        const poolCfg = Array.isArray(stakingPools) ? stakingPools.find((p) => p && p.isBurrowSupply && p.tokenContract === tokId) : null;
        const m = BURROW_META_MAP[tokId] || {
          poolId: poolCfg ? poolCfg.id : `burrow_${tokId}`,
          symbol: poolCfg ? poolCfg.inSymbol : (tokId.split('.')[0] || 'TOKEN').toUpperCase(),
          baseDec: poolCfg ? Number(poolCfg.decimals || 24) : 24,
          defaultInternalDec: poolCfg && Number(poolCfg.decimals) === 24 ? 24 : 18
        };
        const aInfo = assetInfos[idx];
        const extraDec = aInfo && aInfo.config && aInfo.config.extra_decimals !== undefined
          ? Number(aInfo.config.extra_decimals)
          : null;
        const totalDec = extraDec !== null && Number.isFinite(extraDec) ? (m.baseDec + extraDec) : m.defaultInternalDec;
        const totalAmount = Number(fromBaseUnits(rawBal, totalDec));
        if (Number.isFinite(totalAmount) && totalAmount > 0.00001) {
          positions.push({
            type: 'burrow_supply',
            poolId: m.poolId,
            tokenContract: tokId,
            symbol: m.symbol,
            totalAmount,
            decimals: poolCfg ? Number(poolCfg.decimals || m.baseDec) : m.baseDec,
            internalDecimals: totalDec,
            rawInternalBalance: rawBal,
            chain: 'near',
            title: `Burrow ${m.symbol}`,
            subtitle: t('Burrow 活期存款', 'Burrow Supply Position')
          });
        }
      });
    }
  } catch (_) {}
  return positions;
}
