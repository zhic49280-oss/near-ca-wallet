// Domain 层 · Earn 指标整形（EVM / 借贷池）：Lido、Arc Steakhouse、Aave V3、Burrow、Ethena sUSDe、Kinetiq kHYPE。
// 依赖规则：零全局、零 i18n 探测；链上只读结果由调用方以 settled 形状传入，缺口回补用的 eth_call 由注入的 `ethCall` 端口提供，
// 池对象写入通过 `patch(poolId, fields)` 完成。不伪造数据：缺值保持 null（UI `--`），绝不回填 0 / 默认 APY。
// 代币价格不在本层猜测：NEAR 计价由调用方注入 `nearPriceUsd`（来自代币注册表实时价），拿不到就是 null → TVL 只显示数量不带 USD。

import { apyFromLidoApr, apyFromSupplyApr, rateFromUnitPrice, scaledRawToAmount } from './metrics-core.ts';
import { formatTvlToken, formatUsdCompact } from './format-metrics.ts';
import { settledValue } from './types.ts';
import type { EarnPoolLike, JsonDict, MetricResults } from './types.ts';
import type { PoolPatch } from './metrics-pools-near.ts';

const ARC_STEAK_VAULT = '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298';

/** EVM / 借贷池整形入参。 */
export interface EvmMetricsArgs {
  results?: MetricResults;
  patch: PoolPatch;
  findPool?: ((poolId: string) => EarnPoolLike | null) | null;
  llama?: {
    apy?: (predicate: (pool: import('./types.ts').LlamaPoolLike) => boolean) => number | null;
    tvlUsd?: (predicate: (pool: import('./types.ts').LlamaPoolLike) => boolean) => number | null;
    tvlText?: (predicate: (pool: import('./types.ts').LlamaPoolLike) => boolean) => string | null;
  } | null;
  ethCall?: ((chainKey: string, to: string, data: string, timeoutMs?: number) => Promise<unknown>) | null;
  fromBaseUnits?: ((raw: string, decimals: number) => string) | null;
  nearPriceUsd?: number | null;
  lang?: string;
}

/**
 * 应用 EVM / 借贷池指标。
 */
export async function applyEvmPoolMetrics({
  results = {},
  patch,
  findPool,
  llama,
  ethCall = null,
  fromBaseUnits = null,
  nearPriceUsd = null,
  lang = 'zh'
}: EvmMetricsArgs): Promise<{ patched: boolean }> {
  if (typeof patch !== 'function') throw new Error('applyEvmPoolMetrics: patch capability required');
  const llamaApy = llama && typeof llama.apy === 'function' ? llama.apy : () => null;
  const llamaTvlUsd = llama && typeof llama.tvlUsd === 'function' ? llama.tvlUsd : () => null;
  const llamaTvlText = llama && typeof llama.tvlText === 'function' ? llama.tvlText : () => null;

  // 12. Lido Liquid Staking (ETH -> stETH)：Lido 官方 smaApr；TVL 用 blockscout 供应量（ETH）+ DeFiLlama USD 折算。
  const lidoRes = settledValue(results.lidoRes) as JsonDict | null;
  if (lidoRes && lidoRes.data) {
    const lidoApy = apyFromLidoApr(lidoRes);
    if (lidoApy !== null) patch('lido_steth', { apy: lidoApy, rate: 1.0 });
  }
  const lidoUsd = llamaTvlUsd((p) => p.project === 'lido' && String(p.symbol || '').toUpperCase() === 'STETH');
  let lidoTvlSet = false;
  const lidoInfo = settledValue(results.lidoBlockscoutRes) as JsonDict | null;
  if (lidoInfo) {
    const hCount = Number(lidoInfo.holders_count || lidoInfo.holders);
    if (Number.isFinite(hCount) && hCount > 0) patch('lido_steth', { stakersCount: hCount });
    try {
      const supRaw = lidoInfo.total_supply;
      const ethStaked = supRaw ? scaledRawToAmount(supRaw, 12, 6) : null;
      if (ethStaked !== null && Number.isFinite(ethStaked) && ethStaked > 0) {
        const tvlText = formatTvlToken(ethStaked, 'ETH', lidoUsd, lang);
        if (tvlText) {
          patch('lido_steth', { tvlText });
          lidoTvlSet = true;
        }
      }
    } catch (_) {}
  }
  if (!lidoTvlSet) {
    const lidoTvl = llamaTvlText((p) => p.project === 'lido' && String(p.symbol || '').toUpperCase() === 'STETH');
    if (lidoTvl) patch('lido_steth', { tvlText: lidoTvl });
  }

  // 13. Arc Mainnet Steakhouse Prime USDC（ERC-4626）：APY 取 DeFiLlama，TVL/汇率取链上 totalAssets / previewDeposit。
  const arcSteakApy = llamaApy((p) => String(p.chain || '').toLowerCase() === 'arc' && String(p.symbol || '').toUpperCase() === 'STEAKUSDC');
  if (arcSteakApy !== null) patch('arc_steak_usdc', { apy: arcSteakApy });
  let arcAssetsHex = settledValue(results.arcSteakAssetsRes);
  let arcPreviewHex = settledValue(results.arcSteakPreviewRes);
  if ((!arcAssetsHex || !arcPreviewHex) && typeof ethCall === 'function') {
    const arcRpcCall = async (data: string) => {
      const viaChain = await ethCall('arc', ARC_STEAK_VAULT, data, 5000).catch(() => null);
      // ethCall 已走 rpc.mainnet.arc.io 主节点；此处不再对同一节点重复请求。
      return viaChain || null;
    };
    const [fbAssets, fbPreview] = await Promise.all([
      arcAssetsHex ? Promise.resolve(arcAssetsHex) : arcRpcCall('0x01e1d114'),
      arcPreviewHex ? Promise.resolve(arcPreviewHex) : arcRpcCall('0xef8b30f7000000000000000000000000000000000000000000000000000f4240')
    ]);
    if (fbAssets) arcAssetsHex = fbAssets;
    if (fbPreview) arcPreviewHex = fbPreview;
  }
  const arcUsd = llamaTvlUsd((p) => String(p.chain || '').toLowerCase() === 'arc' && String(p.symbol || '').toUpperCase() === 'STEAKUSDC');
  let arcTvlSet = false;
  if (arcAssetsHex) {
    try {
      const usdcStaked = Number(BigInt(String(arcAssetsHex))) / 1e6;
      if (Number.isFinite(usdcStaked) && usdcStaked > 0) {
        const tvlText = formatTvlToken(usdcStaked, 'USDC', arcUsd || usdcStaked, lang);
        if (tvlText) {
          patch('arc_steak_usdc', { tvlText });
          arcTvlSet = true;
        }
      }
    } catch (_) {}
  }
  if (!arcTvlSet && Number(arcUsd) > 0) {
    const tvlText = formatTvlToken(arcUsd, 'USDC', arcUsd, lang);
    if (tvlText) patch('arc_steak_usdc', { tvlText });
  }
  if (arcPreviewHex) {
    const arcRate = scaledRawToAmount(arcPreviewHex, 12, 6);
    if (arcRate !== null && Number.isFinite(arcRate) && arcRate > 0) patch('arc_steak_usdc', { rate: arcRate });
  }

  // 14. Aave V3 Base USDC
  const baseAaveApy = llamaApy((p) => String(p.chain || '').toLowerCase() === 'base' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'USDC');
  if (baseAaveApy !== null) patch('aave_base_usdc', { apy: baseAaveApy, rate: 1.0 });
  const baseUsd = llamaTvlUsd((p) => String(p.chain || '').toLowerCase() === 'base' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'USDC');
  const aaveBaseInfo = settledValue(results.aaveBaseInfoRes) as JsonDict | null;
  if (aaveBaseInfo) {
    const attributes = aaveBaseInfo.data ? (aaveBaseInfo.data as JsonDict).attributes as JsonDict | undefined : undefined;
    const holders = attributes && attributes.holders ? (attributes.holders as JsonDict).count : null;
    const hCount = Number(holders);
    if (Number.isFinite(hCount) && hCount > 0) patch('aave_base_usdc', { stakersCount: hCount });
  }
  if (Number(baseUsd) > 0) {
    const tvlText = formatTvlToken(baseUsd, 'USDC', baseUsd, lang);
    if (tvlText) patch('aave_base_usdc', { tvlText });
  } else {
    const aaveBaseSupply = settledValue(results.aaveBaseSupplyRes);
    if (aaveBaseSupply) {
      try {
        const usdcSupply = Number(BigInt(String(aaveBaseSupply))) / 1e6;
        if (Number.isFinite(usdcSupply) && usdcSupply > 0) {
          const tvlText = formatTvlToken(usdcSupply, 'USDC', usdcSupply, lang);
          if (tvlText) patch('aave_base_usdc', { tvlText });
        }
      } catch (_) {}
    }
  }

  // 14b. Aave V3 Ethereum USDC / 14c. Aave V3 Arbitrum USDC：APY+TVL 全用 DeFiLlama（同链同项目同币种取 TVL 最高池）。
  applyAaveStablePool({
    patch, llamaApy, llamaTvlUsd, lang,
    poolId: 'aave_eth_usdc', chainLabel: 'Ethereum',
    info: settledValue(results.aaveEthUsdcInfoRes)
  });
  applyAaveStablePool({
    patch, llamaApy, llamaTvlUsd, lang,
    poolId: 'aave_arb_usdc', chainLabel: 'Arbitrum',
    info: settledValue(results.aaveArbUsdcInfoRes)
  });

  // 14d. Aave V3 Ethereum ETH (WETH)
  const ethWethApy = llamaApy((p) => p.chain === 'Ethereum' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'WETH');
  if (ethWethApy !== null) patch('aave_eth_weth', { apy: ethWethApy, rate: 1.0 });
  const ethWethUsd = llamaTvlUsd((p) => p.chain === 'Ethereum' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'WETH');
  let ethWethTvlSet = false;
  const ethWethInfo = settledValue(results.aaveEthWethInfoRes) as JsonDict | null;
  if (ethWethInfo) {
    const hCount = Number(ethWethInfo.holders_count || ethWethInfo.holders);
    if (Number.isFinite(hCount) && hCount > 0) patch('aave_eth_weth', { stakersCount: hCount });
    try {
      const supRaw = ethWethInfo.total_supply;
      const ethSupplied = supRaw ? scaledRawToAmount(supRaw, 12, 6) : null;
      if (ethSupplied !== null && Number.isFinite(ethSupplied) && ethSupplied > 0) {
        const tvlText = formatTvlToken(ethSupplied, 'ETH', ethWethUsd, lang);
        if (tvlText) {
          patch('aave_eth_weth', { tvlText });
          ethWethTvlSet = true;
        }
      }
    } catch (_) {}
  }
  if (!ethWethTvlSet && Number(ethWethUsd) > 0) {
    const tvlText = formatUsdCompact(ethWethUsd, lang);
    if (tvlText) patch('aave_eth_weth', { tvlText });
  }

  // 14e. Burrow Finance（Rhea Lend）NEAR & USDT
  const burrowAccountsRaw = Number(settledValue(results.burrowAccountsRes));
  const burrowAccountsCount = burrowAccountsRaw > 0 ? burrowAccountsRaw : null;
  applyBurrowAsset({
    patch, llamaApy, llamaTvlUsd, lang, findPool,
    poolId: 'burrow_near_wnear',
    rpcRes: results.burrowWnearRes,
    baseDec: 24,
    sym: 'NEAR',
    llamaSyms: ['WNEAR', 'NEAR'],
    nearPriceUsd,
    burrowAccountsCount
  });
  applyBurrowAsset({
    patch, llamaApy, llamaTvlUsd, lang, findPool,
    poolId: 'burrow_near_usdt',
    rpcRes: results.burrowUsdtRes,
    baseDec: 6,
    sym: 'USDT',
    llamaSyms: ['USDT'],
    nearPriceUsd,
    burrowAccountsCount
  });

  // 15. Ethena sUSDe（ETH ERC-4626）
  const susdeApy = llamaApy((p) => p.project === 'ethena-usde' && String(p.symbol || '').toUpperCase() === 'SUSDE');
  if (susdeApy !== null) patch('ethena_susde', { apy: susdeApy });
  const susdeUsd = llamaTvlUsd((p) => p.project === 'ethena-usde' && String(p.symbol || '').toUpperCase() === 'SUSDE');
  const susdeInfo = settledValue(results.susdeBlockscoutRes) as JsonDict | null;
  if (susdeInfo) {
    const hCount = Number(susdeInfo.holders_count || susdeInfo.holders);
    if (Number.isFinite(hCount) && hCount > 0) patch('ethena_susde', { stakersCount: hCount });
  }
  let susdeTvlSet = false;
  const susdeTotalAssets = settledValue(results.susdeTotalAssetsRes);
  if (susdeTotalAssets) {
    try {
      const usdeStaked = scaledRawToAmount(susdeTotalAssets, 12, 6);
      if (usdeStaked !== null && Number.isFinite(usdeStaked) && usdeStaked > 0) {
        const tvlText = formatTvlToken(usdeStaked, 'USDe', susdeUsd || usdeStaked, lang);
        if (tvlText) {
          patch('ethena_susde', { tvlText });
          susdeTvlSet = true;
        }
      }
    } catch (_) {}
  }
  if (!susdeTvlSet && Number(susdeUsd) > 0) {
    const tvlText = formatTvlToken(susdeUsd, 'USDe', susdeUsd, lang);
    if (tvlText) patch('ethena_susde', { tvlText });
  }
  const ethSusdeAssets = settledValue(results.ethSusdeAssetsRes);
  if (ethSusdeAssets) {
    const perShare = scaledRawToAmount(ethSusdeAssets, 12, 6);
    const susdeRate = perShare ? rateFromUnitPrice(perShare) : null;
    if (susdeRate !== null) patch('ethena_susde', { rate: susdeRate });
  }

  // 16. Kinetiq kHYPE（HyperEVM）
  const khypeApy = llamaApy((p) => p.project === 'kinetiq-khype' && String(p.symbol || '').toUpperCase() === 'KHYPE');
  if (khypeApy !== null) patch('hyper_khype', { apy: khypeApy });
  const khypeInfo = settledValue(results.khypeInfoRes) as JsonDict | null;
  if (khypeInfo) {
    const attributes = khypeInfo.data ? (khypeInfo.data as JsonDict).attributes as JsonDict | undefined : undefined;
    const khypeHolders = attributes && attributes.holders ? (attributes.holders as JsonDict).count : null;
    const hCount = Number(khypeHolders || khypeInfo.holders_count);
    if (Number.isFinite(hCount) && hCount > 0) patch('hyper_khype', { stakersCount: hCount });
  }
  const hyperKhype = settledValue(results.hyperKhypeRes) as JsonDict | null;
  const hyperKhypeData = hyperKhype && hyperKhype.data ? hyperKhype.data as JsonDict : null;
  const routeSummary = hyperKhypeData && hyperKhypeData.routeSummary ? hyperKhypeData.routeSummary as JsonDict : null;
  const hyperKhypeOut = routeSummary ? routeSummary.amountOut : null;
  if (hyperKhypeOut && typeof fromBaseUnits === 'function') {
    const r = Number(fromBaseUnits(String(hyperKhypeOut), 18));
    if (Number.isFinite(r) && r > 0) patch('hyper_khype', { rate: r });
  }
  const khypeUsd = llamaTvlUsd((p) => p.project === 'kinetiq-khype' && String(p.symbol || '').toUpperCase() === 'KHYPE');
  let khypeTvlSet = false;
  const khypeSupply = settledValue(results.khypeSupplyRes);
  if (khypeSupply) {
    try {
      const supply = scaledRawToAmount(khypeSupply, 12, 6);
      const pool = typeof findPool === 'function' ? findPool('hyper_khype') : null;
      const poolR = pool ? pool.rate : null;
      const hypeStaked = supply !== null && poolR && Number(poolR) > 0 ? (supply / Number(poolR)) : supply;
      if (hypeStaked !== null && Number.isFinite(hypeStaked) && hypeStaked > 0) {
        const tvlText = formatTvlToken(hypeStaked, 'HYPE', khypeUsd, lang);
        if (tvlText) {
          patch('hyper_khype', { tvlText });
          khypeTvlSet = true;
        }
      }
    } catch (_) {}
  }
  if (!khypeTvlSet) {
    const khypeTvl = llamaTvlText((p) => p.project === 'kinetiq-khype' && String(p.symbol || '').toUpperCase() === 'KHYPE');
    if (khypeTvl) patch('hyper_khype', { tvlText: khypeTvl });
  }

  return { patched: true };
}

/** Aave V3 稳定币池入参。 */
interface AaveStablePoolArgs {
  patch: PoolPatch;
  llamaApy: (predicate: (pool: import('./types.ts').LlamaPoolLike) => boolean) => number | null;
  llamaTvlUsd: (predicate: (pool: import('./types.ts').LlamaPoolLike) => boolean) => number | null;
  lang: string;
  poolId: string;
  chainLabel: string;
  info: unknown;
}

/** Aave V3 稳定币池（Ethereum / Arbitrum）：APY 与 TVL 同源 DeFiLlama，持有人数来自 blockscout。 */
function applyAaveStablePool({ patch, llamaApy, llamaTvlUsd, lang, poolId, chainLabel, info }: AaveStablePoolArgs): void {
  const apy = llamaApy((p) => p.chain === chainLabel && p.project === 'aave-v3' && p.symbol === 'USDC');
  if (apy !== null) patch(poolId, { apy, rate: 1.0 });
  const usd = llamaTvlUsd((p) => p.chain === chainLabel && p.project === 'aave-v3' && p.symbol === 'USDC');
  if (Number(usd) > 0) {
    const tvlText = formatTvlToken(usd, 'USDC', usd, lang);
    if (tvlText) patch(poolId, { tvlText });
  }
  if (info) {
    const infoDict = info as JsonDict;
    const attributes = infoDict.data ? (infoDict.data as JsonDict).attributes as JsonDict | undefined : undefined;
    const holders = attributes && attributes.holders ? (attributes.holders as JsonDict).count : null;
    const hCount = Number(holders || infoDict.holders_count);
    if (Number.isFinite(hCount) && hCount > 0) patch(poolId, { stakersCount: hCount });
  }
}

/** Burrow 资产整形入参。 */
interface BurrowAssetArgs {
  patch: PoolPatch;
  llamaApy: (predicate: (pool: import('./types.ts').LlamaPoolLike) => boolean) => number | null;
  llamaTvlUsd: (predicate: (pool: import('./types.ts').LlamaPoolLike) => boolean) => number | null;
  lang: string;
  findPool?: ((poolId: string) => EarnPoolLike | null) | null;
  poolId: string;
  rpcRes: unknown;
  baseDec: number;
  sym: string;
  llamaSyms: string[];
  nearPriceUsd: number | null;
  burrowAccountsCount: number | null;
}

/** Burrow：链上 supply 余额（含 extra_decimals）优先，DeFiLlama 只做兜底。 */
function applyBurrowAsset({
  patch, llamaApy, llamaTvlUsd, lang, poolId, rpcRes, baseDec, sym, llamaSyms, nearPriceUsd, burrowAccountsCount
}: BurrowAssetArgs): void {
  const isBurrowProj = (p: import('./types.ts').LlamaPoolLike) => String(p.chain || '').toLowerCase() === 'near' && /burrow|rhea-lend/i.test(String(p.project || ''));
  const symMatch = (p: import('./types.ts').LlamaPoolLike) => llamaSyms.includes(String(p.symbol || '').toUpperCase());
  let apy = llamaApy((p) => isBurrowProj(p) && symMatch(p));
  const llamaUsd = llamaTvlUsd((p) => isBurrowProj(p) && symMatch(p));
  const fields: Record<string, unknown> = {};
  const asset = settledValue(rpcRes) as JsonDict | null;
  if (asset && typeof asset === 'object') {
    fields.rate = 1.0;
    if (apy === null) apy = apyFromSupplyApr(asset.supply_apr);
    const supplied = asset.supplied as JsonDict | undefined;
    const supBal = supplied ? supplied.balance : undefined;
    if (supBal) {
      try {
        const assetConfig = asset.config as JsonDict | undefined;
        const totalDec = baseDec + Number((assetConfig && assetConfig.extra_decimals) || 0);
        const shift = Math.max(0, totalDec - 6);
        const suppliedAmt = scaledRawToAmount(supBal, shift, 6);
        if (suppliedAmt !== null && Number.isFinite(suppliedAmt) && suppliedAmt > 0) {
          fields.tvlTokenAmount = suppliedAmt;
          const isUsdStable = sym === 'USDT' || sym === 'USDC';
          const unitPx = isUsdStable ? 1.0 : (sym === 'NEAR' ? nearPriceUsd : null);
          const computedUsd = (typeof unitPx === 'number' && unitPx > 0) ? suppliedAmt * unitPx : null;
          fields.tvlUsd = computedUsd;
          const tvlText = formatTvlToken(suppliedAmt, sym, computedUsd, lang);
          if (tvlText) fields.tvlText = tvlText;
        }
      } catch (_) {}
    }
  }
  if (!fields.tvlText && Number(llamaUsd) > 0) {
    if (sym === 'USDT' || sym === 'USDC') {
      fields.tvlTokenAmount = llamaUsd;
      fields.tvlUsd = llamaUsd;
      const tvlText = formatTvlToken(llamaUsd, sym, llamaUsd, lang);
      if (tvlText) fields.tvlText = tvlText;
    } else {
      fields.tvlUsd = llamaUsd;
      const compactUsd = formatUsdCompact(llamaUsd, lang);
      if (compactUsd) fields.tvlText = compactUsd;
    }
  }
  if (apy !== null) {
    fields.apy = apy;
    if (!fields.rate) fields.rate = 1.0;
  }
  if (burrowAccountsCount) fields.stakersCount = burrowAccountsCount;
  if (Object.keys(fields).length > 0) patch(poolId, fields);
}
