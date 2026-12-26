// Shared kernel · 业务策略默认值唯一来源（纯数据，零依赖）。
/** 默认滑点（1%）。 */
export const DEFAULT_SLIPPAGE_BPS = 100;
/** 零滑点（仅流程占位/回退）。 */
export const ZERO_SLIPPAGE_BPS = 0;
/** 合约开仓默认滑点（2%）。 */
export const PERP_OPEN_SLIPPAGE_BPS = 200;
/** 合约市价平仓默认滑点（2.5%）。 */
export const PERP_CLOSE_SLIPPAGE_BPS = 250;
/** 流动性质押退出默认滑点（0.5%）。 */
export const LIQUID_STAKING_EXIT_SLIPPAGE_BPS = 50;
