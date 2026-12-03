// Domain 层 · Earn 指标整形（NEAR / Solana 池）：把已落地的抓取结果整成池字段补丁。
// 依赖规则：零 I/O、零全局、零 i18n 探测；网络结果由调用方以 settled 形状（{status,value}）传入，
// 池对象写入通过注入的 `patch(poolId, fields)` 完成，文案语言由 `lang` 传入。
// 不伪造数据：任何上游缺值都保持 null（UI 显示 `--`），绝不回填 0 或默认 APY。

import {
  apyFromDailyApySeries,
  apyFromRatio,
  apyFromRewardPerSecond,
  apyFromValidatorMetrics,
  boundedApy,
  lockTierRates,
  rateFromUnitPrice,
  scaledRawToAmount
} from './metrics-core.ts';
import { formatRateRange, formatTvlToken } from './format-metrics.ts';
import { settledValue } from './types.ts';
import type { EarnPoolLike, JsonDict, LlamaResolvers, MetricResults } from './types.ts';

/** 池字段写入器。 */
export type PoolPatch = (poolId: string, fields: Record<string, unknown>) => void;

/** NEAR / Solana 池整形入参。 */
export interface NearSolanaMetricsArgs {
  results?: MetricResults;
  patch: PoolPatch;
  findPool?: ((poolId: string) => EarnPoolLike | null) | null;
  llama?: Partial<LlamaResolvers> | null;
  fromBaseUnits?: ((raw: string, decimals: number) => string) | null;
  readJupiterLockerLocked?: ((accountDataBase64: string) => string | null) | null;
  lang?: string;
}

/**
 * 应用 NEAR / Solana 池指标（Rhea 系列、Meta Pool、LiNEAR、Stader、Solana LST、Jupiter DAO）。
 */
export function applyNearSolanaPoolMetrics({
  results = {},
  patch,
  findPool,
  llama,
  fromBaseUnits,
  readJupiterLockerLocked = null,
  lang = 'zh'
}: NearSolanaMetricsArgs): void {
  if (typeof patch !== 'function') throw new Error('applyNearSolanaPoolMetrics: patch capability required');
  const llamaApy = llama && typeof llama.apy === 'function' ? llama.apy : () => null;

  // 1. Rhea Liquid Staking (NEAR -> rNEAR, lst.rhealab.near)
  const rnearSummary = settledValue(results.rnearSummaryRes) as JsonDict | null;
  if (rnearSummary) {
    const ftPrice = rnearSummary.ft_price ? scaledRawToAmount(rnearSummary.ft_price, 12, 12) : null;
    const ftRate = ftPrice ? rateFromUnitPrice(ftPrice) : null;
    if (ftRate !== null) patch('rhea_rnear', { rate: ftRate });
    const stakedNear = rnearSummary.total_staked_near_amount
      ? scaledRawToAmount(rnearSummary.total_staked_near_amount, 18, 6)
      : null;
    const tvlText = stakedNear ? formatTvlToken(stakedNear, 'NEAR', null, lang) : null;
    if (tvlText) patch('rhea_rnear', { tvlText, tvlTokenAmount: stakedNear });
  }
  const rnearAccounts = Number(settledValue(results.rnearAccountsRes));
  if (rnearAccounts > 0) patch('rhea_rnear', { stakersCount: rnearAccounts });
  let rnearApy: number | null = null;
  const rnearApyRaw = settledValue(results.rnearApyRes) as JsonDict | null;
  if (rnearApyRaw && rnearApyRaw.data !== undefined) {
    rnearApy = boundedApy(rnearApyRaw.data, { maxPercent: 10_000 });
  }
  if (rnearApy === null) {
    rnearApy = llamaApy((p) => p.project === 'rhea-lst' && String(p.symbol || '').toUpperCase() === 'RNEAR');
  }
  if (rnearApy !== null) patch('rhea_rnear', { apy: rnearApy });

  // 2. Rhea xRHEA Staking (RHEA -> xRHEA, xtoken.rhealab.near)
  const xrheaVp = settledValue(results.xrheaVpRes);
  if (xrheaVp !== null && xrheaVp !== undefined) {
    const priceRheaPerXrhea = Number(xrheaVp) / 1e8;
    const rate = rateFromUnitPrice(priceRheaPerXrhea);
    if (rate !== null) patch('rhea_xrhea', { rate });
  }
  let xrheaApy: number | null = null;
  const xrheaMeta = settledValue(results.xrheaMetaRes) as JsonDict | null;
  if (xrheaMeta) {
    const lockedRaw = xrheaMeta.cur_locked_token_amount || xrheaMeta.locked_token_amount;
    xrheaApy = apyFromRewardPerSecond({
      rewardPerSec: xrheaMeta.reward_per_sec,
      lockedAmount: lockedRaw,
      maxPercent: 500
    });
    const lockedRhea = lockedRaw ? scaledRawToAmount(lockedRaw, 12, 6) : null;
    const tvlText = lockedRhea ? formatTvlToken(lockedRhea, 'RHEA', null, lang) : null;
    if (tvlText) patch('rhea_xrhea', { tvlText, tvlTokenAmount: lockedRhea });
    if (Number(xrheaMeta.current_account_num) > 0) {
      patch('rhea_xrhea', { stakersCount: Number(xrheaMeta.current_account_num) });
    }
  }
  if (xrheaApy === null) {
    xrheaApy = llamaApy((p) => p.project === 'rhea-lst' && String(p.symbol || '').toUpperCase() === 'XRHEA');
  }
  if (xrheaApy !== null) patch('rhea_xrhea', { apy: xrheaApy });

  // 3. Rhea oRHEA Convert (orhea-conv.rhealab.near)
  const orheaStrat = settledValue(results.orheaStratRes);
  if (orheaStrat && typeof orheaStrat === 'object') {
    const lockInfo = lockTierRates(orheaStrat);
    if (lockInfo) {
      patch('rhea_orhea_convert', {
        lockTiers: lockInfo.tiers,
        rate: lockInfo.maxRate,
        rateRangeText: formatRateRange(lockInfo.minRate, lockInfo.maxRate, 'RHEA'),
        apy: null
      });
    }
  }
  const orheaAmounts = settledValue(results.orheaAmountsRes) as JsonDict | null;
  if (orheaAmounts && orheaAmounts['otoken.rhealab.near']) {
    const amtOrhea = scaledRawToAmount(orheaAmounts['otoken.rhealab.near'], 12, 6);
    const tvlText = amtOrhea ? formatTvlToken(amtOrhea, 'oRHEA', null, lang) : null;
    if (tvlText) patch('rhea_orhea_convert', { tvlText, tvlTokenAmount: amtOrhea });
  }
  const orheaAccounts = Number(settledValue(results.orheaAccountsRes));
  if (orheaAccounts > 0) patch('rhea_orhea_convert', { stakersCount: orheaAccounts });

  // 4 & 5. Meta Pool (stNEAR) & LiNEAR —— 验证人指标（narwallets metrics_json）
  // st_near_30_day_apy / linear_30_day_apy 是「验证人佣金扣减后、按质押量加权」的净值口径，直接用净值、不再二次扣佣金。
  const narMetrics = settledValue(results.narRes);
  if (narMetrics) {
    const vm = apyFromValidatorMetrics(narMetrics);
    if (vm.stNearApy !== null) patch('metapool_stnear', { apy: vm.stNearApy });
    if (vm.stNearRate !== null) patch('metapool_stnear', { rate: vm.stNearRate });
    if (vm.linearApy !== null) patch('linear_near', { apy: vm.linearApy });
  }
  const metapoolState = settledValue(results.metapoolStateRes) as JsonDict | null;
  if (metapoolState) {
    const staked = metapoolState.total_for_staking
      ? scaledRawToAmount(metapoolState.total_for_staking, 18, 6)
      : null;
    const tvlText = staked ? formatTvlToken(staked, 'NEAR', null, lang) : null;
    if (tvlText) patch('metapool_stnear', { tvlText, tvlTokenAmount: staked });
    if (Number(metapoolState.accounts_count) > 0) {
      patch('metapool_stnear', { stakersCount: Number(metapoolState.accounts_count) });
    }
  }
  const linearSummary = settledValue(results.linearSummaryRes) as JsonDict | null;
  if (linearSummary) {
    const linearPrice = linearSummary.ft_price ? scaledRawToAmount(linearSummary.ft_price, 12, 12) : null;
    const linearRate = linearPrice ? rateFromUnitPrice(linearPrice) : null;
    if (linearRate !== null) patch('linear_near', { rate: linearRate });
    const linearStaked = linearSummary.total_staked_near_amount
      ? scaledRawToAmount(linearSummary.total_staked_near_amount, 18, 6)
      : null;
    const linearTvl = linearStaked ? formatTvlToken(linearStaked, 'NEAR', null, lang) : null;
    if (linearTvl) patch('linear_near', { tvlText: linearTvl, tvlTokenAmount: linearStaked });
  }
  const linearAccounts = Number(settledValue(results.linearAccountsRes));
  if (linearAccounts > 0) patch('linear_near', { stakersCount: linearAccounts });

  // 6. Stader NearX
  const staderPriceRaw = settledValue(results.staderPriceRes);
  const staderPrice = staderPriceRaw ? scaledRawToAmount(staderPriceRaw, 12, 12) : null;
  const staderRate = staderPrice ? rateFromUnitPrice(staderPrice) : null;
  if (staderRate !== null) patch('stader_nearx', { rate: staderRate });
  const staderTotalRaw = settledValue(results.staderTotalRes);
  const staderStaked = staderTotalRaw ? scaledRawToAmount(staderTotalRaw, 18, 6) : null;
  const staderTvl = staderStaked ? formatTvlToken(staderStaked, 'NEAR', null, lang) : null;
  if (staderTvl) patch('stader_nearx', { tvlText: staderTvl, tvlTokenAmount: staderStaked });
  const staderAccounts = Number(settledValue(results.staderAccountsRes));
  if (staderAccounts > 0) patch('stader_nearx', { stakersCount: staderAccounts });
  const nearxApy = llamaApy((p) => String(p.chain || '').toLowerCase() === 'near' && /nearx/i.test(String(p.symbol || '')));
  if (nearxApy !== null) patch('stader_nearx', { apy: nearxApy });

  // 7-11. Solana LSTs & Jupiter DAO Staking
  const sanctumRes = settledValue(results.sanctumValRes) as JsonDict | null;
  const sanctumVals = sanctumRes && sanctumRes.solValues ? sanctumRes.solValues as JsonDict : {};
  const setRateFromSanctum = (poolId: string, symKey: string) => {
    if (!sanctumVals[symKey]) return;
    const solPerLst = Number(sanctumVals[symKey]) / 1e9;
    const rate = rateFromUnitPrice(solPerLst);
    if (rate !== null) patch(poolId, { rate });
  };
  setRateFromSanctum('jito_sol', 'JitoSOL');
  setRateFromSanctum('jupiter_sol', 'jupSOL');
  setRateFromSanctum('marinade_msol', 'mSOL');
  setRateFromSanctum('sanctum_inf', 'INF');

  const jitoApyRaw = settledValue(results.jitoApyRes) as JsonDict | null;
  if (jitoApyRaw && Array.isArray(jitoApyRaw.apy)) {
    const jitoApy = apyFromDailyApySeries(jitoApyRaw.apy);
    if (jitoApy !== null) patch('jito_sol', { apy: jitoApy });
  }
  const jitoPool = typeof findPool === 'function' ? findPool('jito_sol') : null;
  if (!(jitoPool && jitoPool.apy)) {
    const jitoLlama = llamaApy((p) => p.project === 'jito-liquid-staking' && String(p.symbol || '').toUpperCase() === 'JITOSOL');
    if (jitoLlama !== null) patch('jito_sol', { apy: jitoLlama });
  }
  const jitoRateRaw = settledValue(results.jitoRateRes) as JsonDict | null;
  if (!(jitoPool && jitoPool.rate) && jitoRateRaw && jitoRateRaw.outAmount && typeof fromBaseUnits === 'function') {
    const r = Number(fromBaseUnits(String(jitoRateRaw.outAmount), 9));
    if (Number.isFinite(r) && r > 0) patch('jito_sol', { rate: r });
  }

  // Jupiter DAO Staking（JUP -> Staked JUP）：Solana Locker CVMdMd… 账户 offset 73 的锁仓量做 TVL。
  const jupLockerRaw = settledValue(results.jupLockerRes) as JsonDict | null;
  const jupLockerValue = jupLockerRaw && jupLockerRaw.value ? jupLockerRaw.value as JsonDict : null;
  const jupLockerData = jupLockerValue && jupLockerValue.data ? (jupLockerValue.data as unknown[])[0] : null;
  if (jupLockerData && typeof readJupiterLockerLocked === 'function') {
    const lockedRaw = readJupiterLockerLocked(String(jupLockerData));
    const lockedJup = lockedRaw === null || lockedRaw === undefined ? null : Number(lockedRaw) / 1e6;
    if (lockedJup !== null && Number.isFinite(lockedJup) && lockedJup > 0) {
      const tvlText = formatTvlToken(lockedJup, 'JUP', null, lang);
      patch('jupiter_jup', { rate: 1.0, apy: null, isAsrEstimated: false, tvlText, tvlTokenAmount: lockedJup });
    }
  } else {
    patch('jupiter_jup', { rate: 1.0, apy: null, isAsrEstimated: false });
  }

  // Solana LST 持有人数与 TVL（按实时汇率折算成已质押的 SOL 数量）
  const jupAssetsRaw = settledValue(results.jupAssetsRes);
  const jupAssets = Array.isArray(jupAssetsRaw) ? jupAssetsRaw as JsonDict[] : [];
  const jupAssetPoolMap: Record<string, { id: string; sym: string; stakersOnly?: boolean; solConverted?: boolean }> = {
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { id: 'jupiter_jup', sym: 'JUP', stakersOnly: true },
    J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: { id: 'jito_sol', sym: 'JitoSOL', solConverted: true },
    jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v: { id: 'jupiter_sol', sym: 'jupSOL', solConverted: true },
    mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { id: 'marinade_msol', sym: 'mSOL', solConverted: true },
    '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm': { id: 'sanctum_inf', sym: 'INF', solConverted: true }
  };
  for (const asset of jupAssets) {
    if (!asset) continue;
    const cfg = jupAssetPoolMap[String(asset.id || '')]
      || Object.values(jupAssetPoolMap).find((c) => c.sym.toLowerCase() === String(asset.symbol || '').toLowerCase());
    if (!cfg) continue;
    const patchFields: Record<string, unknown> = {};
    if (Number(asset.holderCount) > 0) patchFields.stakersCount = Number(asset.holderCount);
    if (!cfg.stakersOnly && Number(asset.totalSupply) > 0) {
      const poolObj = typeof findPool === 'function' ? findPool(cfg.id) : null;
      const solPerLst = sanctumVals[cfg.sym]
        ? Number(sanctumVals[cfg.sym]) / 1e9
        : (poolObj && Number(poolObj.rate) > 0 ? 1 / Number(poolObj.rate) : 1);
      const stakedAmount = cfg.solConverted && Number.isFinite(solPerLst) && solPerLst > 0
        ? Number(asset.totalSupply) * solPerLst
        : Number(asset.totalSupply);
      const unitLabel = cfg.solConverted ? 'SOL' : cfg.sym;
      const tvlText = formatTvlToken(stakedAmount, unitLabel, Number(asset.mcap || 0), lang);
      if (tvlText) patchFields.tvlText = tvlText;
    }
    if (Object.keys(patchFields).length > 0) patch(cfg.id, patchFields);
  }

  const jupsolApy = llamaApy((p) => p.project === 'jupiter-staked-sol' && String(p.symbol || '').toUpperCase() === 'JUPSOL');
  if (jupsolApy !== null) patch('jupiter_sol', { apy: jupsolApy });

  let msolApy: number | null = null;
  const marinadeApy = settledValue(results.marinadeApyRes) as JsonDict | null;
  if (marinadeApy) {
    msolApy = apyFromRatio(marinadeApy.value, { maxPercent: 50 });
    const endP = Number(marinadeApy.end_price);
    const endRate = Number.isFinite(endP) && endP > 0 ? rateFromUnitPrice(endP) : null;
    const msolPool = typeof findPool === 'function' ? findPool('marinade_msol') : null;
    if (!(msolPool && msolPool.rate) && endRate !== null) patch('marinade_msol', { rate: endRate });
  }
  if (msolApy === null) {
    msolApy = llamaApy((p) => p.project === 'marinade-liquid-staking' && String(p.symbol || '').toUpperCase() === 'MSOL');
  }
  if (msolApy !== null) patch('marinade_msol', { apy: msolApy });

  const infApy = llamaApy((p) => p.project === 'sanctum-infinity' && String(p.symbol || '').toUpperCase() === 'INF');
  if (infApy !== null) patch('sanctum_inf', { apy: infApy });
}
