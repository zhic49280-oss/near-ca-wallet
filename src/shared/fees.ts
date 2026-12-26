// Shared kernel · 平台服务费的唯一数值来源（纯数据，零依赖，任何层只读引用）。
//
// 规则：这里只放“值”，不放业务逻辑；Domain/Infra 的费率计算函数从本文件取值。
// 禁止在业务调用点重新写死 appFeeBps / *_FEE_BPS 数字（由 scripts/check-ssot.js 门禁拦截）。

/** 钱包平台服务费（bps）。当前产品策略：免收所有平台服务费。 */
export const PLATFORM_FEE_BPS = 0;

/** 1Click 请求默认 appFee；与平台服务费同源，避免 Infra 单独写死默认值。 */
export const DEFAULT_APP_FEE_BPS = PLATFORM_FEE_BPS;

/** near.com 机密（1CS）手续费最低收取阈值（USD）；费率为 0 时不会触发。 */
export const CONFIDENTIAL_MIN_FEE_USD = 0.01;

/** 对外兼容的旧配置形状；所有 BPS 全部从 PLATFORM_FEE_BPS 派生。 */
export const PLATFORM_APP_FEE_CONFIG = Object.freeze({
  SWAP_CROSS_CHAIN_BPS: PLATFORM_FEE_BPS,
  SWAP_SAME_CHAIN_BPS: PLATFORM_FEE_BPS,
  SEND_CROSS_CHAIN_BPS: PLATFORM_FEE_BPS,
  CONFIDENTIAL_MIN_FEE_USD
});
