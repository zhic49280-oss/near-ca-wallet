// Chains 层 · Live Gas 估计器与钱包只读快照辅助。
// 依赖规则：不 import UI / Domain / 旧全局；仅处理钱包地址快照与静态回退形状。
import { resolveWalletEvmSender, type EvmSenderEthersLib } from './config.ts';

/** 钱包只读快照入参（只读取地址/余额类字段）。 */
export interface GasWalletSnapshot {
  evmAddress?: string | null;
  mpcEvmAddress?: string | null;
  solAddress?: string | null;
  solAtaMints?: unknown;
  splBalances?: unknown;
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  nearNep141Balances?: unknown;
  btcAddress?: string | null;
  address?: string | null;
  evmPrivateKey?: string | null;
  solPrivateSeedHex?: string | null;
  [field: string]: unknown;
}

/** 交给 Domain 的只读账户视图。 */
export interface GasAccountView {
  evmAddress: string | null;
  solAddress: string | null;
  solAtaMints: unknown;
  splBalances: unknown;
  nearAccountId: string | null;
  nearNep141Balances: unknown;
  btcAddress: string | null;
  prlAddress: string | null;
  hasEvmKey: boolean;
  hasSolSeed: boolean;
}

/** 钱包 → 只读视图：只传地址/余额快照，绝不把私钥或助记词传入 Domain。 */
export function buildGasAccountView(
  wallet: GasWalletSnapshot | null | undefined,
  includeEvmSender = false,
  ethersLib: EvmSenderEthersLib | null = null
): GasAccountView | null {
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

/** 静态回退 Gas 估计形状（isLive=false，金额来自调用方的默认表）。 */
export interface FallbackGasEstimate {
  chain: string;
  /** dest_dex 回退形状额外带上 chainKey（与旧实现逐字一致）。 */
  chainKey?: string;
  kind: string;
  gasReserve: number;
  exactFeeBaseUnits: null;
  /** dest_dex 回退形状不带实时余额（与旧实现逐字一致）。 */
  liveBalanceBaseUnits?: null;
  isLive: false;
  isNewSolAta?: boolean;
  meta: Record<string, unknown>;
}

export function fallbackGasEstimate(
  chainKey: string,
  mode: string,
  defaultBuffers: Record<string, unknown> | null | undefined
): FallbackGasEstimate {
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

export function fallbackDestDexGasEstimate(
  chainKey: string,
  isNewSolAta: unknown,
  defaultBuffers: Record<string, unknown> | null | undefined
): FallbackGasEstimate {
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

/** 注入的 Gas 估计模块组（estimator 负责单链估算，service 负责编排）。 */
export interface GasEstimationModules {
  estimator: {
    createGasEstimator: (opts: Record<string, unknown>) => unknown;
  };
  service: {
    createGasEstimationService: (opts: Record<string, unknown>) => unknown;
  };
}

export function createGasEstimationBridgeRunner({
  modules,
  rpc,
  utxo,
  fallbacks,
  evmChains,
  now = () => Date.now()
}: {
  modules: GasEstimationModules;
  rpc?: unknown;
  utxo?: unknown;
  fallbacks?: unknown;
  evmChains?: unknown;
  now?: () => number;
}): unknown {
  const estimator = modules.estimator.createGasEstimator({ rpc, utxo });
  return modules.service.createGasEstimationService({
    estimator,
    fallbacks,
    evmChains,
    now
  });
}
