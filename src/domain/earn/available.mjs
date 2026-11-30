// Domain 层 · Earn 池可用余额（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；合约余额查询由调用方注入。

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function resolveEarnPoolAvailableBalance({ wallet, pool, contracts = null } = {}) {
  if (!wallet || !pool) return null;
  if (pool.isBurrowSupply && pool.isNativeWrapSupply) {
    const nativeNear = wallet.nativeBalances ? numberOrNull(wallet.nativeBalances.near) : null;
    const wnearRaw = wallet.nearNep141Balances && wallet.nearNep141Balances[pool.tokenContract]
      ? wallet.nearNep141Balances[pool.tokenContract].formatted
      : null;
    const wnear = numberOrNull(wnearRaw);
    if (nativeNear === null && wnear === null) return null;
    return (nativeNear || 0) + (wnear || 0);
  }
  if (pool.isAaveV3 && pool.isNativeWrapSupply) {
    const nativeEth = wallet.nativeBalances ? numberOrNull(wallet.nativeBalances[pool.chain]) : null;
    const weth = contracts && typeof contracts.resolveWalletPoolTokenBalance === 'function'
      ? contracts.resolveWalletPoolTokenBalance(wallet, { ...pool, useNativeOrPrecompile: false })
      : 0;
    const wethNum = numberOrNull(weth);
    if (nativeEth === null && !(wethNum > 0)) return null;
    return (nativeEth || 0) + (wethNum || 0);
  }
  if (contracts && typeof contracts.resolveWalletPoolTokenBalance === 'function' && (pool.isTokenStake && !pool.useNativeOrPrecompile)) {
    return contracts.resolveWalletPoolTokenBalance(wallet, pool);
  }
  if (!pool.isTokenStake || pool.useNativeOrPrecompile) {
    return wallet.nativeBalances ? numberOrNull(wallet.nativeBalances[pool.chain]) : null;
  }
  return 0;
}
