// Domain 层 · Earn 池筛选/分类/APY（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；文案函数由调用方注入。

function norm(value) {
  return String(value || '').trim().toLowerCase();
}

export function getFilteredStakingPools(pools, filterKey, searchQuery) {
  const list = Array.isArray(pools) ? pools : [];
  const query = norm(searchQuery);
  if (query) {
    return list.filter((pool) => {
      const haystack = [
        pool.id, pool.name, pool.protocol, pool.inSymbol, pool.outSymbol,
        pool.chainLabel, pool.chain, pool.contract, pool.tokenContract, pool.inputMint
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(query);
    });
  }
  const filter = norm(filterKey) || 'featured';
  if (filter === 'all') return list;
  if (filter === 'lending') {
    return list.filter((pool) => pool.category === 'lending' || pool.isAaveV3 || pool.isBurrowSupply || pool.isErc4626 || pool.isLockConvert);
  }
  if (filter === 'staking') {
    return list.filter((pool) => pool.category === 'staking' || (!pool.isAaveV3 && !pool.isBurrowSupply && !pool.isErc4626 && !pool.isLockConvert));
  }
  if (filter === 'near') return list.filter((pool) => pool.chain === 'near');
  if (filter === 'sol') return list.filter((pool) => pool.chain === 'sol');
  if (filter === 'evm') return list.filter((pool) => pool.chain !== 'near' && pool.chain !== 'sol');
  return list.filter((pool) => Boolean(pool.featured));
}

export function getPoolCategoryMeta(pool, t = (zh) => zh) {
  if (!pool) return { label: '', cls: 'cat-staking' };
  if (pool.isAaveV3 || pool.isBurrowSupply) {
    return { label: t('借贷 Lending', 'Lending'), cls: 'cat-lending' };
  }
  if (pool.isErc4626 || pool.isLockConvert || pool.category === 'lending') {
    return { label: t('金库 Vault', 'Vault'), cls: 'cat-vault' };
  }
  return { label: t('质押 Staking', 'Staking'), cls: 'cat-staking' };
}

export function getEffectivePoolRate(pool, lockDays = 181) {
  if (!pool) return null;
  if (pool.isLockConvert && Array.isArray(pool.lockTiers) && pool.lockTiers.length > 0) {
    const days = Number(lockDays || 181);
    const hit = pool.lockTiers.find((tier) => Number(tier.days) === days) || pool.lockTiers[pool.lockTiers.length - 1];
    return hit ? Number(hit.rate) : pool.rate;
  }
  return pool.rate;
}

export function formatLockTierLabel(tier, t = (zh) => zh) {
  const days = Number(tier.days);
  const pct = `${Math.round(Number(tier.rate) * 100)}%`;
  if (days === 15) return t(`2周 (15天 · ${pct})`, `2W (15d · ${pct})`);
  if (days === 45) return t(`1.5个月 (45天 · ${pct})`, `1.5M (45d · ${pct})`);
  if (days === 91) return t(`3个月 (91天 · ${pct})`, `3M (91d · ${pct})`);
  if (days === 181) return t(`6个月 (181天 · ${pct})`, `6M (181d · ${pct})`);
  return t(`${days}天 · ${pct}`, `${days}d · ${pct}`);
}

export function formatPoolApyText(pool, t = (zh) => zh) {
  if (!pool) return '--';
  if (pool.isLockConvert) {
    if (Array.isArray(pool.lockTiers) && pool.lockTiers.length > 0) {
      const minPct = Math.round(pool.lockTiers[0].rate * 100);
      const maxPct = Math.round(pool.lockTiers[pool.lockTiers.length - 1].rate * 100);
      return t(`${minPct}%~${maxPct}% 兑换`, `${minPct}%~${maxPct}%`);
    }
    return '--';
  }
  if (typeof pool.apy === 'number' && Number.isFinite(pool.apy)) {
    if (pool.isJupiterDao || pool.isAsrEstimated) {
      return t(`ASR 估算 ~${pool.apy.toFixed(2)}%`, `ASR Est. ~${pool.apy.toFixed(2)}%`);
    }
    return `${pool.apy.toFixed(2)}%`;
  }
  return '--';
}
