// Chains 层 · NEAR 验证者质押 / Rhea oRHEA / xRHEA / LST / Burrow 链上仓位读取。
// 依赖规则：不 import UI / Domain / 旧全局；RPC 与金额换算由调用方注入。

/** 链上仓位（字段随 type 变化，统一按「已知字段 + 其余未知」承载）。 */
export interface NearStakingPosition {
  type?: string;
  poolId?: string;
  contractId?: string;
  symbol?: string;
  totalAmount?: number;
  canWithdraw?: boolean;
  canClaim?: boolean;
  chain?: string;
  title?: string;
  subtitle?: string;
  [field: string]: unknown;
}

/** Rhea oRHEA 兑换记录（RPC 返回结构，字段按需读取）。 */
interface OrheaConversion {
  conversion_id?: unknown;
  id?: unknown;
  status?: unknown;
  is_withdrawn?: unknown;
  withdrawn?: unknown;
  conversion_detail?: unknown;
  source_amount?: unknown;
  amount?: unknown;
  locked_amount?: unknown;
  source_token_amount?: unknown;
  claimed_amount?: unknown;
  lock_period_days?: unknown;
  start_time_ms?: unknown;
  release_timestamp?: unknown;
  unlock_time?: unknown;
  end_timestamp?: unknown;
  conversion_strategy?: { Oneshot?: { lock_period_days?: unknown } | null } | null;
  [field: string]: unknown;
}

/** 注入的 NEAR 视图调用（fastnear / viewNear）。 */
export type NearFetchJson = (url: string, options: Record<string, unknown>, timeoutMs: number) => Promise<unknown>;
export type NearViewCall = (contractId: string, method: string, args: Record<string, unknown>) => Promise<unknown>;

/** 质押池目录条目（只读取本模块用到的字段）。 */
interface StakingPoolLike {
  id?: string;
  name?: string;
  isBurrowSupply?: boolean;
  tokenContract?: string;
  inSymbol?: string;
  decimals?: number | string;
  [field: string]: unknown;
}

const LST_POOL_ID_MAP: Readonly<Record<string, string>> = Object.freeze({
  'lst.rhealab.near': 'rhea_rnear',
  'meta-pool.near': 'metapool_stnear',
  'linear-protocol.near': 'linear_near',
  'v2-nearx.stader-labs.near': 'stader_nearx'
});

/** Burrow 市场元数据（精度不同，按 token 合同决定 baseDec / defaultInternalDec）。 */
interface BurrowMeta {
  poolId: string;
  symbol: string;
  baseDec: number;
  defaultInternalDec: number;
}

const BURROW_META_MAP: Readonly<Record<string, BurrowMeta>> = Object.freeze({
  'wrap.near': { poolId: 'burrow_near_wnear', symbol: 'NEAR', baseDec: 24, defaultInternalDec: 24 },
  'usdt.tether-token.near': { poolId: 'burrow_near_usdt', symbol: 'USDT', baseDec: 6, defaultInternalDec: 18 },
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': {
    poolId: 'burrow_near_usdc',
    symbol: 'USDC',
    baseDec: 6,
    defaultInternalDec: 18
  }
});

function extractOrheaEntries(orheaAcc: unknown): Array<[unknown, OrheaConversion]> {
  if (Array.isArray(orheaAcc)) {
    return (orheaAcc as OrheaConversion[]).map((c, idx) => [c?.conversion_id ?? c?.id ?? idx, c]);
  }
  if (!orheaAcc || typeof orheaAcc !== 'object') return [];
  const acc = orheaAcc as { conversions?: unknown };
  if (Array.isArray(acc.conversions)) {
    return (acc.conversions as OrheaConversion[]).map((c, idx) => [c?.conversion_id ?? c?.id ?? idx, c]);
  }
  if (acc.conversions && typeof acc.conversions === 'object') {
    return Object.entries(acc.conversions as Record<string, OrheaConversion>);
  }
  return [];
}

function parseOrheaLockPosition(
  orheaAcc: unknown,
  nowMs: number,
  t: (zh: string, en?: string) => string
): NearStakingPosition | null {
  const entries = extractOrheaEntries(orheaAcc);
  if (entries.length === 0) return null;
  let totalRaw = 0n;
  let activeCount = 0;
  const claimableIds: string[] = [];
  const activeIds: string[] = [];
  const nowNs = BigInt(nowMs) * 1000000n;
  for (const [entryId, conv] of entries) {
    if (!conv || typeof conv !== 'object') continue;
    const statusLower = String(conv.status || '').toLowerCase();
    if (conv.is_withdrawn === true || conv.withdrawn === true || statusLower === 'withdrawn' || statusLower === 'claimed') {
      continue;
    }
    const detail = (conv.conversion_detail && typeof conv.conversion_detail === 'object') ? (conv.conversion_detail as OrheaConversion) : conv;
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
}: {
  nearAccountId?: string | null;
  fetchJson?: NearFetchJson | null;
  viewNear?: NearViewCall | null;
  runWithConcurrency?: (<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>) => Promise<R[]>) | null;
  fromBaseUnits?: ((raw: string, decimals: number) => number | string) | null;
  findStakingPool?: ((poolId: string) => StakingPoolLike | null) | null;
  stakingPools?: unknown;
  translate?: unknown;
  now?: () => number;
} = {}): Promise<NearStakingPosition[]> {
  const t = typeof translate === 'function' ? (translate as (zh: string, en?: string) => string) : (zh: string) => zh;
  const json = fetchJson as NearFetchJson;
  const view = viewNear as NearViewCall;
  const mapWithLimit = runWithConcurrency as <T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>) => Promise<R[]>;
  const toUnits = fromBaseUnits as (raw: string, decimals: number) => number | string;
  const acct = String(nearAccountId || '').trim().toLowerCase();
  if (!acct) return [];
  const positions: NearStakingPosition[] = [];
  try {
    const [full, orheaAcc, burrowAcc] = await Promise.all([
      json(`https://api.fastnear.com/v1/account/${encodeURIComponent(acct)}/full`, {}, 5000).catch(() => null),
      view('orhea-conv.rhealab.near', 'get_account', { account_id: acct }).catch(() => null),
      view('contract.main.burrow.near', 'get_account', { account_id: acct }).catch(() => null)
    ]);

    const pools = full && Array.isArray((full as { pools?: unknown }).pools) ? ((full as { pools: Array<Record<string, unknown>> }).pools) : [];
    const validatorResults = await mapWithLimit(
      pools.slice(0, 12),
      6,
      async (p): Promise<NearStakingPosition | null> => {
        const poolId = String((p && p.pool_id) || '').trim();
        if (!poolId) return null;
        const accInfo = await view(poolId, 'get_account', { account_id: acct }).catch(() => null) as Record<string, unknown> | null;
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
    validatorResults.filter(Boolean).forEach((pos) => positions.push(pos as NearStakingPosition));

    const orheaPos = parseOrheaLockPosition(orheaAcc, now(), t);
    if (orheaPos) positions.push(orheaPos);

    const xrheaReqs = await view('xtoken.rhealab.near', 'get_account_unstake_requests', { account_id: acct }).catch(() => null);
    const lstUnstakeStates = await mapWithLimit(
      ['lst.rhealab.near', 'meta-pool.near', 'linear-protocol.near', 'v2-nearx.stader-labs.near'],
      4,
      async (cid) => {
        const [amtStr, availFlag] = await Promise.all([
          view(cid, 'get_account_unstaked_balance', { account_id: acct }).catch(() => null),
          view(cid, 'is_account_unstaked_balance_available', { account_id: acct }).catch(() => null)
        ]);
        return { cid, amtStr, availFlag: Boolean(availFlag) };
      }
    );

    if (Array.isArray(xrheaReqs) && xrheaReqs.length > 0) {
      const nowNs = BigInt(now()) * 1000000n;
      for (const req of xrheaReqs as Array<Record<string, unknown>>) {
        if (!req || !req.request_id) continue;
        const amt = Number(toUnits(String(req.amount || '0'), 18));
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
      const nearAmt = Number(toUnits(String(st.amtStr), 24));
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

    const burrowSupplied = burrowAcc && Array.isArray((burrowAcc as { supplied?: unknown }).supplied)
      ? ((burrowAcc as { supplied: Array<Record<string, unknown>> }).supplied)
      : [];
    if (burrowSupplied.length > 0) {
      const assetInfos = await Promise.all(
        burrowSupplied.map((item) => {
          const tokId = item && item.token_id ? String(item.token_id) : '';
          return tokId ? view('contract.main.burrow.near', 'get_asset', { token_id: tokId }).catch(() => null) : Promise.resolve(null);
        })
      );
      burrowSupplied.forEach((item, idx) => {
        const tokId = String((item && item.token_id) || '').trim();
        const rawBal = String((item && item.balance) || '0');
        if (!tokId || !/^\d+$/.test(rawBal) || BigInt(rawBal) <= 0n) return;
        const poolCfg = Array.isArray(stakingPools)
          ? (stakingPools as StakingPoolLike[]).find((p) => p && p.isBurrowSupply && p.tokenContract === tokId)
          : null;
        const m: BurrowMeta = BURROW_META_MAP[tokId] || {
          poolId: poolCfg && poolCfg.id ? poolCfg.id : `burrow_${tokId}`,
          symbol: poolCfg ? String(poolCfg.inSymbol) : (tokId.split('.')[0] || 'TOKEN').toUpperCase(),
          baseDec: poolCfg ? Number(poolCfg.decimals || 24) : 24,
          defaultInternalDec: poolCfg && Number(poolCfg.decimals) === 24 ? 24 : 18
        };
        const aInfo = assetInfos[idx] as { config?: { extra_decimals?: unknown } } | null;
        const extraDec = aInfo && aInfo.config && aInfo.config.extra_decimals !== undefined
          ? Number(aInfo.config.extra_decimals)
          : null;
        const totalDec = extraDec !== null && Number.isFinite(extraDec) ? (m.baseDec + extraDec) : m.defaultInternalDec;
        const totalAmount = Number(toUnits(rawBal, totalDec));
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
