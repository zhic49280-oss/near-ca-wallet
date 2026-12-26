// Domain 层 · 首页聚合资产列表的静态表（唯一数据源）
// 依赖规则：纯数据，不依赖任何层；050（聚合）/ 060（详情主链回退）/ 080（发送符号顺序）共用。

/** 默认可见的核心符号（顺序即无余额时的展示顺序）。 */
export const DEFAULT_VISIBLE_SYMBOLS: readonly string[] = Object.freeze(['NEAR', 'PRL', 'QTC', 'SOL', 'ETH', 'BNB', 'BTC']);
export const DEFAULT_VISIBLE_SET: ReadonlySet<string> = new Set(DEFAULT_VISIBLE_SYMBOLS);

/** 核心符号在「零余额」时展示的主链。 */
export const PRIMARY_CHAIN_BY_DEFAULT_SYMBOL: Readonly<Record<string, string>> = Object.freeze({
  NEAR: 'near',
  PRL: 'prl',
  QTC: 'near',
  SOL: 'sol',
  ETH: 'eth',
  BNB: 'bsc',
  BTC: 'btc'
});

/** 小额资产折叠阈值（USD）。 */
import { HOME_DUST_USD_THRESHOLD } from '../../shared/policy.ts';
export { HOME_DUST_USD_THRESHOLD };

/** 原生链余额定义条目。 */
export interface NativeAssetDef {
  sym: string;
  chain: string;
  name: string;
  balKey: string;
  assetId: string;
  decimals: number;
}

/** NEAR 链上 NEP-141 代币定义条目。 */
export interface NearNep141Def {
  sym: string;
  contract: string;
  assetId: string;
  name: string;
  decimals: number;
}

/** 已知 NEAR 生态/LST 合约的符号与精度。 */
export interface NearNep141MetaEntry {
  sym?: unknown;
  decimals?: unknown;
  token?: Record<string, unknown>;
}

/** 原生 L1/L2 链余额定义（唯一的链键 → 余额列映射）。 */
export const NATIVE_ASSET_DEFS: readonly NativeAssetDef[] = Object.freeze([
  { sym: 'NEAR', chain: 'near', name: 'NEAR Protocol', balKey: 'near', assetId: 'nep141:wrap.near', decimals: 24 },
  { sym: 'PRL', chain: 'prl', name: 'Pearl Network', balKey: 'prl', assetId: 'nep141:prl.omft.near', decimals: 8 },
  { sym: 'SOL', chain: 'sol', name: 'Solana', balKey: 'sol', assetId: 'nep141:sol.omft.near', decimals: 9 },
  { sym: 'ETH', chain: 'eth', name: 'Ethereum', balKey: 'eth', assetId: 'nep141:eth.omft.near', decimals: 18 },
  { sym: 'ETH', chain: 'base', name: 'Base', balKey: 'base', assetId: 'nep141:base.omft.near', decimals: 18 },
  { sym: 'ETH', chain: 'arb', name: 'Arbitrum', balKey: 'arb', assetId: 'nep141:arb.omft.near', decimals: 18 },
  { sym: 'ETH', chain: 'op', name: 'OP Mainnet', balKey: 'op', assetId: 'op:native:eth', decimals: 18 },
  { sym: 'ETH', chain: 'hood', name: 'Robinhood Chain', balKey: 'hood', assetId: 'nep141:hood.omft.near', decimals: 18 },
  { sym: 'USDC', chain: 'arc', name: 'Arc Network', balKey: 'arc', assetId: 'arc:native:usdc', decimals: 18 },
  { sym: 'BNB', chain: 'bsc', name: 'BNB Smart Chain', balKey: 'bsc', assetId: 'nep141:bnb.omdep.near', decimals: 18 },
  { sym: 'POL', chain: 'pol', name: 'Polygon', balKey: 'pol', assetId: 'pol:native:pol', decimals: 18 },
  { sym: 'AVAX', chain: 'avax', name: 'Avalanche', balKey: 'avax', assetId: 'avax:native:avax', decimals: 18 },
  { sym: 'HYPE', chain: 'hype', name: 'HyperEVM', balKey: 'hype', assetId: 'hype:native:hype', decimals: 18 },
  { sym: 'BTC', chain: 'btc', name: 'Bitcoin', balKey: 'btc', assetId: 'nep141:btc.omft.near', decimals: 8 }
]);

/** NEAR 链上 NEP-141 代币定义（ft_balance_of 直接读余额）。 */
export const NEAR_NEP141_DEFS: readonly NearNep141Def[] = Object.freeze([
  { sym: 'PRL', contract: 'prl.omft.near', assetId: '1cs_v1:near:nep141:prl.omft.near', name: 'NEAR Protocol', decimals: 8 },
  { sym: 'QTC', contract: 'qtc.omft.near', assetId: '1cs_v1:near:nep141:qtc.omft.near', name: 'NEAR Protocol', decimals: 12 },
  { sym: 'USDT', contract: 'usdt.tether-token.near', assetId: 'nep141:usdt.tether-token.near', name: 'NEAR Protocol', decimals: 6 },
  {
    sym: 'USDC',
    contract: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
    assetId: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
    name: 'NEAR Protocol',
    decimals: 6
  },
  { sym: 'ETH', contract: 'eth.omft.near', assetId: '1cs_v1:near:nep141:eth.omft.near', name: 'NEAR Protocol', decimals: 18 },
  { sym: 'SOL', contract: 'sol.omft.near', assetId: '1cs_v1:near:nep141:sol.omft.near', name: 'NEAR Protocol', decimals: 9 },
  { sym: 'BTC', contract: 'btc.omft.near', assetId: '1cs_v1:near:nep141:btc.omft.near', name: 'NEAR Protocol', decimals: 8 }
]);

/** 已知 NEAR 生态/LST 合约的符号与精度。 */
export const NEAR_NEP141_META: Readonly<Record<string, NearNep141MetaEntry>> = Object.freeze({
  'token.rhealab.near': { sym: 'RHEA', decimals: 18 },
  'xtoken.rhealab.near': { sym: 'xRHEA', decimals: 18 },
  'otoken.rhealab.near': { sym: 'oRHEA', decimals: 18 },
  'lst.rhealab.near': { sym: 'rNEAR', decimals: 24 },
  'meta-pool.near': { sym: 'stNEAR', decimals: 24 },
  'linear-protocol.near': { sym: 'LiNEAR', decimals: 24 },
  'v2-nearx.stader-labs.near': { sym: 'NearX', decimals: 24 }
});

/** 原生 L1 符号：其包装/跨链版本在没有持仓时不并入该符号。 */
export const NATIVE_L1_SYMBOLS: ReadonlySet<string> = new Set(['SOL', 'BTC', 'NEAR', 'PRL']);
