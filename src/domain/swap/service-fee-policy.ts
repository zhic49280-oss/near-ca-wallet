// Domain 层 · 平台服务费策略唯一入口。
// 数值来自 src/shared/fees.ts（共享内核），Domain 内所有费率逻辑只从这里取策略，
// 禁止在报价/执行/订单模块重新写死费率数字。
import {
  PLATFORM_FEE_BPS,
  DEFAULT_APP_FEE_BPS,
  PLATFORM_APP_FEE_CONFIG,
  CONFIDENTIAL_MIN_FEE_USD
} from '../../shared/fees.ts';

export {
  PLATFORM_FEE_BPS,
  DEFAULT_APP_FEE_BPS,
  PLATFORM_APP_FEE_CONFIG,
  CONFIDENTIAL_MIN_FEE_USD
};

/** 当前平台服务费率（bps）。 */
export function resolvePlatformFeeBps(): number {
  return PLATFORM_FEE_BPS;
}

/**
 * 归一化调用方显式传入的费率：负值/非有限值归零，其余四舍五入取整。
 * 只用于“机制保留”的显式覆盖场景，产品默认费率永远是 PLATFORM_FEE_BPS。
 */
export function normalizeRequestedFeeBps(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return PLATFORM_FEE_BPS;
  return Math.max(0, Math.round(num));
}

export { DEFAULT_APP_FEE_BPS as DEFAULT_SERVICE_FEE_BPS };
