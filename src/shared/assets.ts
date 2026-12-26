// Shared kernel · 核心资产 / 合约标识唯一来源（纯数据，零依赖）。
// 各层只引用这里的变量，禁止在业务文件里重新复制资产 ID / 合约地址字面量。
// 门禁：scripts/check-ssot.js 对重复资产 ID 只减不增 + 常量同名基线逐渐清零。

// ---- NEAR / Intents ----
export const WRAP_NEAR_CONTRACT = 'wrap.near';
export const NEAR_WRAP_ASSET_ID = 'nep141:wrap.near';
export const NEAR_USDC_CONTRACT = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
export const NEAR_USDC_ASSET_ID = `nep141:${NEAR_USDC_CONTRACT}`;
export const INTENTS_CONTRACT_ID = 'intents.near';
export const DCL_CONTRACT_ID = 'dclv2.ref-labs.near';
export const REF_FINANCE_CONTRACT = 'v2.ref-finance.near';

// ---- Pearl / Quantus（NEAR 1CS 机密形态） ----
export const PRL_PEARL_ASSET_ID = 'nep141:prl.omft.near';
export const PRL_NEAR_ASSET_ID = '1cs_v1:near:nep141:prl.omft.near';
export const PRL_NEAR_CONTRACT = 'prl.omft.near';
export const QTC_ORIGIN_ASSET_ID = 'nep141:qtc.omft.near';
export const QTC_NEAR_ASSET_ID = '1cs_v1:near:nep141:qtc.omft.near';
export const QTC_NEAR_CONTRACT = 'qtc.omft.near';

// ---- NEAR 生态 / 1Click 跨链资产 ----
export const NEAR_USDT_ASSET_ID = 'nep141:usdt.tether-token.near';
export const SOL_1CLICK_ASSET_ID = 'nep141:sol.omft.near';
export const BTC_1CLICK_ASSET_ID = 'nep141:btc.omft.near';
export const EVM_ETH_ASSET_ID = 'nep141:eth.omft.near';
export const EVM_ARB_ASSET_ID = 'nep141:arb.omft.near';
export const EVM_BASE_ASSET_ID = 'nep141:base.omft.near';
export const EVM_BNB_ASSET_ID = 'nep141:bnb.omdep.near';
export const EVM_HOOD_ASSET_ID = 'nep141:hood.omft.near';
export const EVM_POL_ASSET_ID = 'nep141:pol.omdep.near';
export const EVM_AVAX_ASSET_ID = 'nep141:avax.omdep.near';
export const EVM_OP_ASSET_ID = 'nep245:v2_1.omni.hot.tg:10_11111111111111111111';
export const BASE_USDC_1CLICK_ID = 'nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near';
export const HOOD_USDC_ASSET_ID = 'nep141:hood-0x39dbed3a2bd333467115de45665cc57f813c4571.omft.near';

// ---- Solana / EVM / Arc ----
export const SOL_NATIVE_MINT = 'So11111111111111111111111111111111111111112';
export const WSOL_MINT = SOL_NATIVE_MINT;
export const SPL_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const NATIVE_EVM_SENTINEL = EVM_NATIVE_SENTINEL;
export const INTENTS_EVM_NATIVE_SENTINEL = EVM_NATIVE_SENTINEL;
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
export const ARC_USDC_PRECOMPILE = '0x3600000000000000000000000000000000000000';
export const V1_SIGNER_CONTRACT = 'v1.signer';
