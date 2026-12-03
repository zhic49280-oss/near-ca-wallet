// Domain 层 · 矿池配置缓存（网络遥测与矿工查询共享的阈值/费率快照）。
// 旧实现是 src/mining-pro.js 顶层 poolConfigCache；拆层后必须仍是同一个可变对象，
// 否则「先刷新网络 bar 再查矿工」会丢掉矿池阈值回退。

/** 矿池阈值/费率缓存（缺值为 null，不伪造 0）。 */
export interface PoolConfigCache {
  heroMinPaymentPrl: number | null;
  heroFeePercent: number | null;
  kryptexThresholdPrl: number | null;
  kryptexFeePercent: number | null;
}

/** HeroMiners config（只读阈值字段）。 */
export interface HeroPoolConfig {
  coinUnits?: unknown;
  minPaymentThreshold?: unknown;
  fee?: unknown;
  [field: string]: unknown;
}

/** Kryptex 池信息（只读阈值/费率字段）。 */
export interface KryptexPoolInfo {
  defpay?: unknown;
  minpay?: unknown;
  fee?: unknown;
  [field: string]: unknown;
}

export function createPoolConfigCache(): PoolConfigCache {
  return {
    heroMinPaymentPrl: null,
    heroFeePercent: null,
    kryptexThresholdPrl: null,
    kryptexFeePercent: null
  };
}

/** 进程内唯一实例（不落盘、不跨会话）。 */
export const poolConfigCache = createPoolConfigCache();

/** HeroMiners `config.minPaymentThreshold`（最小单位）→ PRL 阈值与费率；缺值不动缓存。 */
export function primeHeroPoolConfig(
  cache: PoolConfigCache | null | undefined,
  heroConfig: HeroPoolConfig | null | undefined,
  grainsPerPrl: unknown
): void {
  if (!cache || !heroConfig) return;
  const toNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const num = Number(v);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };
  const coinUnits = toNum(heroConfig.coinUnits) || (grainsPerPrl as number);
  const minPayRaw = toNum(heroConfig.minPaymentThreshold);
  const fee = toNum(heroConfig.fee);
  if (minPayRaw !== null && coinUnits > 0) {
    cache.heroMinPaymentPrl = Number((minPayRaw / coinUnits).toFixed(8));
  }
  if (fee !== null) cache.heroFeePercent = fee;
}

/** Kryptex 池信息里的阈值与费率（fee <= 1 视为小数比例）写入缓存；缺值不动缓存。 */
export function primeKryptexPoolConfig(
  cache: PoolConfigCache | null | undefined,
  kryptexInfo: KryptexPoolInfo | null | undefined
): void {
  if (!cache || !kryptexInfo) return;
  const toNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const num = Number(v);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };
  const threshold = toNum(kryptexInfo.defpay) ?? toNum(kryptexInfo.minpay) ?? null;
  const feeRaw = toNum(kryptexInfo.fee);
  const feePct = feeRaw !== null ? Number((feeRaw <= 1 ? feeRaw * 100 : feeRaw).toFixed(2)) : null;
  if (threshold !== null) cache.kryptexThresholdPrl = threshold;
  if (feePct !== null) cache.kryptexFeePercent = feePct;
}
