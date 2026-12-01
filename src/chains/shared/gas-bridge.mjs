// Chains 层 · Live Gas 估计器与钱包只读快照辅助。
// 依赖规则：不 import UI / Domain / 旧全局；仅处理钱包地址快照与静态回退形状。
import { resolveWalletEvmSender } from './config.mjs';

/** 钱包 → 只读视图：只传地址/余额快照，绝不把私钥或助记词传入 Domain。 */
export function buildGasAccountView(wallet, includeEvmSender = false, ethersLib = null) {
  if (!wallet) return null;
  return {
    evmAddress: includeEvmSender ? resolveWalletEvmSender(wallet, ethersLib) : (wallet.mpcEvmAddress || wallet.evmAddress || null),
    solAddress: wallet.solAddress || null,
    solAtaMints: wallet.solAtaMints || null,
    splBalances: wallet.splBalances || null,
    nearAccountId: wallet.nearNamedAccount || wallet.nearAddress || null,
    nearNep141Balances: wallet.nearNep141Balances || null,
    btcAddress: wallet.btcAddress || null,
    prlAddress: wallet.address || null,
    hasEvmKey: Boolean(wallet.evmPrivateKey),
    hasSolSeed: Boolean(wallet.solPrivateSeedHex)
  };
}

export function fallbackGasEstimate(chainKey, mode, defaultBuffers) {
  return {
    chain: chainKey,
    kind: mode,
    gasReserve: Number((defaultBuffers && defaultBuffers[chainKey]) || 0),
    exactFeeBaseUnits: null,
    liveBalanceBaseUnits: null,
    isLive: false,
    meta: {}
  };
}

export function fallbackDestDexGasEstimate(chainKey, isNewSolAta, defaultBuffers) {
  return {
    chain: chainKey,
    chainKey,
    kind: 'dest_dex',
    gasReserve: Number((defaultBuffers && defaultBuffers[chainKey]) || 0),
    exactFeeBaseUnits: null,
    isLive: false,
    isNewSolAta: Boolean(isNewSolAta),
    meta: {}
  };
}

export function createGasEstimationBridgeRunner({
  modules,
  rpc,
  utxo,
  fallbacks,
  evmChains,
  now = () => Date.now()
} = {}) {
  const estimator = modules.estimator.createGasEstimator({ rpc, utxo });
  return modules.service.createGasEstimationService({
    estimator,
    fallbacks,
    evmChains,
    now
  });
}
