// Domain 层 · 首页聚合资产列表的「视图模型」（纯函数）
// 可见性过滤 / 排序 / 小额拆分 / 组合总 USD 的唯一实现；原始分组来自 token-list-groups.mjs。
// 依赖规则：不得依赖 UI / Chains / Infra；静态表与原始分组汇总在 token-list-tables.mjs / token-list-groups.mjs。
import { buildAllOnChainAssetGroups } from './token-list-groups.ts';
import type { AssetGroup, AssetGroupEntry, TokenListDeps, TokenListWalletLike } from './token-list-groups.ts';
import {
  DEFAULT_VISIBLE_SYMBOLS,
  DEFAULT_VISIBLE_SET,
  PRIMARY_CHAIN_BY_DEFAULT_SYMBOL,
  HOME_DUST_USD_THRESHOLD
} from './token-list-tables.ts';

// 旧命名空间（NearCAExecution.tokenList）保持完整：表与原始分组一并从本出口可见。
export * from './token-list-tables.ts';
export * from './token-list-groups.ts';

export function buildAggregatedAssetGroups(wallet: TokenListWalletLike | null, deps: TokenListDeps = {}): AssetGroup[] {
  if (!wallet) return [];
  const allGroups = buildAllOnChainAssetGroups(wallet, deps);
  const visibleGroups: AssetGroup[] = [];

  for (const g of allGroups) {
    const hasPosBalance = typeof g.totalBalance === 'number' && g.totalBalance > 0;
    const isDefaultCore = DEFAULT_VISIBLE_SET.has(g.symbolKey);

    // 非核心符号余额为 0 或未加载 → 隐藏
    if (!isDefaultCore && !hasPosBalance) continue;

    const positiveEntries = g.entries.filter(
      (e) => typeof e.balance === 'number' && Number.isFinite(e.balance) && e.balance > 0
    );
    let visibleEntries: AssetGroupEntry[];
    if (positiveEntries.length > 0) {
      visibleEntries = positiveEntries;
    } else if (isDefaultCore) {
      const primaryChain = PRIMARY_CHAIN_BY_DEFAULT_SYMBOL[g.symbolKey];
      const primaryEntry = g.entries.find((e) => e.isNative && e.blockchain === primaryChain)
        || g.entries.find((e) => e.blockchain === primaryChain)
        || g.entries[0];
      visibleEntries = primaryEntry ? [primaryEntry] : [];
    } else {
      visibleEntries = [];
    }

    if (visibleEntries.length === 0) continue;

    g.entries = visibleEntries;
    g.items = visibleEntries;
    g.primaryToken = visibleEntries[0].token || g.primaryToken;
    visibleGroups.push(g);
  }

  visibleGroups.sort((a, b) => {
    const posA = typeof a.totalBalance === 'number' && a.totalBalance > 0;
    const posB = typeof b.totalBalance === 'number' && b.totalBalance > 0;
    if (posA !== posB) return posA ? -1 : 1;
    if (posA && posB) {
      const usdA = a.totalUsd || 0;
      const usdB = b.totalUsd || 0;
      if (usdB !== usdA) return usdB - usdA;
      if (b.totalBalance !== a.totalBalance) return (b.totalBalance as number) - (a.totalBalance as number);
    }
    const idxA = DEFAULT_VISIBLE_SYMBOLS.indexOf(a.symbolKey);
    const idxB = DEFAULT_VISIBLE_SYMBOLS.indexOf(b.symbolKey);
    if (idxA !== -1 || idxB !== -1) {
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    }
    return String(a.symbol).localeCompare(String(b.symbol));
  });

  return visibleGroups;
}

/** 小额资产（非核心符号且 USD < 阈值）拆分。 */
export function partitionDustAssetGroups(
  groups: unknown,
  threshold: number = HOME_DUST_USD_THRESHOLD
): { mainGroups: AssetGroup[]; dustGroups: AssetGroup[]; dustTotalUsd: number } {
  const list = Array.isArray(groups) ? groups as AssetGroup[] : [];
  const mainGroups: AssetGroup[] = [];
  const dustGroups: AssetGroup[] = [];
  let dustTotalUsd = 0;
  for (const g of list) {
    if (!g) continue;
    const isDust = Boolean(
      !DEFAULT_VISIBLE_SET.has(g.symbolKey) &&
      typeof g.totalBalance === 'number' &&
      Number.isFinite(g.totalBalance) &&
      g.totalBalance > 0 &&
      typeof g.totalUsd === 'number' &&
      Number.isFinite(g.totalUsd) &&
      g.totalUsd < threshold
    );
    if (isDust) {
      dustGroups.push(g);
      dustTotalUsd += g.totalUsd as number;
    } else {
      mainGroups.push(g);
    }
  }
  return { mainGroups, dustGroups, dustTotalUsd };
}

/** 组合总 USD（含小额资产）；没有任何可用价格时为 null（UI 显示 `--`）。 */
export function summarizePortfolioUsd(groups: unknown): { anyUsd: boolean; totalUsd: number | null } {
  let anyUsd = false;
  let totalUsd = 0;
  for (const g of Array.isArray(groups) ? groups as AssetGroup[] : []) {
    if (g && typeof g.totalUsd === 'number' && Number.isFinite(g.totalUsd)) {
      anyUsd = true;
      totalUsd += g.totalUsd;
    }
  }
  return { anyUsd, totalUsd: anyUsd ? totalUsd : null };
}

/**
 * 首页资产列表视图模型（旧分片唯一需要的产物）。
 * @returns {{mainGroups:Array, dustGroups:Array, dustTotalUsd:number, portfolioUsd:number|null, anyUsd:boolean}}
 */
export function buildAssetListViewModel(
  wallet: TokenListWalletLike | null,
  deps: TokenListDeps = {}
): {
  mainGroups: AssetGroup[];
  dustGroups: AssetGroup[];
  dustTotalUsd: number;
  portfolioUsd: number | null;
  anyUsd: boolean;
} {
  const groups = buildAggregatedAssetGroups(wallet, deps);
  const { anyUsd, totalUsd } = summarizePortfolioUsd(groups);
  const threshold = Number.isFinite(deps && deps.dustThreshold) ? (deps.dustThreshold as number) : HOME_DUST_USD_THRESHOLD;
  const { mainGroups, dustGroups, dustTotalUsd } = partitionDustAssetGroups(groups, threshold);
  return { mainGroups, dustGroups, dustTotalUsd, portfolioUsd: anyUsd ? totalUsd : null, anyUsd };
}
