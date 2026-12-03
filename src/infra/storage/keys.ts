// Infra · 本地存储键（唯一来源）。
// 值与 legacy 分片里的常量逐字一致：改键名就是一次存储迁移事故，必须同步写迁移代码。
// 注意：src/infra/vault/vault-store.mjs 已导出 VAULT_STORAGE_KEY / PUBLIC_WALLETS_STORAGE_KEY /
// LEGACY_WALLETS_STORAGE_KEY 三个同值常量（vault 内部使用），这里不再导出同名顶层常量，
// 避免 src/infra/index.mjs 的 `export *` 出现重名冲突。
//
// 类型口径：Object.freeze 的字面量对象保留字面量类型（键值仍是 string），运行期形状不变。

/** 全部存储键（值必须与既有实现完全一致）。 */
export const STORAGE_KEYS = Object.freeze({
  wallets: 'near_ca_wallets_v1',
  legacyWallets: 'pearl_user_wallets_v4',
  publicWallets: 'near_ca_wallet_public_v1',
  vault: 'near_ca_vault_v1',
  contacts: 'near_ca_contacts_v1',
  legacyContacts: 'pearl_contacts_v1',
  lang: 'near_ca_lang_v1',
  favoriteTokens: 'near_ca_fav_tokens_v1',
  liveTokens: 'near_ca_live_tokens_v1',
  stakingMetrics: 'near_ca_staking_metrics_v3',
  perpSnapshot: 'near_ca_perp_snapshot_v1',
  perpCandles: 'near_ca_perp_candles_v1',
  swapPair: 'near_ca_swap_pair_v1',
  activeSwapOrder: 'near_ca_active_swap_order_v1',
  wcProjectId: 'near_ca_wc_project_id',
  legacyWcProjectId: 'pearl_wc_project_id'
});

/** 单钱包订单键前缀（公共键不带后缀）。 */
export const ACTIVE_SWAP_ORDER_KEY_PREFIX = STORAGE_KEYS.activeSwapOrder;

/**
 * 单钱包订单键：`near_ca_active_swap_order_v1_<walletId>`；无 walletId 时退化为公共键。
 * 与 legacy 完全一致（含 trim：空白 walletId 视为“无钱包”）。
 */
export function activeSwapOrderKey(walletId: unknown = ''): string {
  const wid = String(walletId === undefined || walletId === null ? '' : walletId).trim();
  return wid ? `${ACTIVE_SWAP_ORDER_KEY_PREFIX}_${wid}` : ACTIVE_SWAP_ORDER_KEY_PREFIX;
}
