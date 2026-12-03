// Domain 层 · 挖矿（Pearl Mining Pro）共享常量（唯一实现）。
// 旧的 src/mining-pro.js 里这些字面量同时被 UI 入口与遥测抓取使用，这里集中一次，
// Chains 只引用自己需要的网络常量（见 src/chains/pearl/mining-api.mjs），
// 资产 ID / 兑换口径属于 Domain。

export const PRLSCAN_TX_EXPLORER_BASE = 'https://prlscan.com/tx/';

/** Pearl 最小单位：1 PRL = 1e8 grains。 */
export const GRAINS_PER_PRL = 1e8;
/** HeroMiners 的算力上报单位是 2^-32 缩放（真实 H/s 需乘回 2^32）。 */
export const HERO_HASHRATE_SCALE = 4294967296;
/** HeroMiners 的难度上报单位是 2^16 缩放。 */
export const HERO_DIFFICULTY_SCALE = 65536;
/** 154 vBytes * 2 grains/vByte Taproot 手续费缓冲，归集前预留在源地址。 */
export const DEFAULT_PRL_FEE_BUFFER = 0.00000308;
/** HeroMiners 矿机「最近一次 share」在 30 分钟内视为在线。 */
export const HERO_ONLINE_GRACE_SEC = 1800;
/** 收藏矿工地址的本地存储键，与旧实现完全一致（不可改，否则用户收藏丢失）。 */
export const SAVED_MINERS_STORAGE_KEY = 'near_ca_saved_miners_v1';

export const PRL_ORIGIN_ASSET_ID = 'nep141:prl.omft.near';
export const PRL_ON_NEAR_ASSET_ID = '1cs_v1:near:nep141:prl.omft.near';
export const NEAR_WRAP_ASSET_ID = 'nep141:wrap.near';
export const NEAR_USDT_ASSET_ID = 'nep141:usdt.tether-token.near';
export const NEAR_USDC_ASSET_ID =
  'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
