import { NEAR_USDC_ASSET_ID, NEAR_WRAP_ASSET_ID, PRL_NEAR_ASSET_ID } from '../../shared/assets.ts';
// Domain 层 · Smart Hub 跨链路由（任意链 → NEAR 流动性枢纽 → 任意链）的路径选择与费用比较。
// 纯函数：入口/出口候选剪枝、阶段组合上限、DEX-only 腿判定、收款人解析、候选排序（含 0.3% 容差与阶段数偏好）、
// 阶段明细组装、平台服务费 bps 决策。所有报价/余额由调用方注入，本模块不发请求、不持私钥。
// 排序容差复用 relay.ts 的常量，避免第二套阈值。

import { RELAY_STAGE_TOLERANCE_NUM, RELAY_STAGE_TOLERANCE_DEN } from './relay.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';

/** 兑换代币（本模块只读这些字段）。 */
export interface HubTokenLike {
  contractAddress?: string;
  decimals?: number;
  symbol?: string;
  [field: string]: unknown;
}

/** NEAR 枢纽池（入口/出口候选的来源）。 */
export interface HubPool {
  key: string;
  contract: string;
  asset: string;
  decimals: number;
  symbol: string;
}

/** DEX/桥报价（只读候选剪枝与金额字段）。 */
export interface HubQuoteLike {
  ok?: boolean;
  amountOut?: string | number | null;
  isDcl?: boolean;
  poolIds?: string[];
  [field: string]: unknown;
}

/** 入口候选（NEAR 直入或桥入报价产出）。 */
export interface HubEntryOption {
  contract: string;
  decimals: number;
  symbol: string;
  out: string;
  bridgeIn: HubQuoteLike | null;
  hubAsset: string;
}

/** 出口候选（NEAR 终态或桥出枢纽）。 */
export interface HubExitOption {
  contract: string;
  decimals: number;
  symbol: string;
  asset: string;
  isFinal: boolean;
}

/** 候选组合（排序前）。 */
export interface HubCandidate {
  outBig: string | number | bigint;
  stageCount: number;
  e: HubEntryOption;
  x: HubExitOption;
  swapQ?: HubQuoteLike | null;
  midOut?: string;
  bridgeOut?: HubQuoteLike | null;
  destDexQ?: HubQuoteLike | null;
}

/** 排序后的候选（outBig 已转 BigInt）。 */
export type HubRankedCandidate = Omit<HubCandidate, 'outBig'> & { outBig: bigint };

/** 智能路由阶段明细（buildHubStages 的真实输出）。 */
export interface HubStageLike {
  type: string;
  chain?: string;
  quote?: unknown;
  originAsset?: string;
  destinationAsset?: string;
  hubContract?: string;
  hubDecimals?: number;
  hubSymbol?: string;
  expectedOut?: string | number | null;
  tokenIn?: string;
  tokenOut?: string;
  inDecimals?: number;
  inSymbol?: string;
  outDecimals?: number;
  outSymbol?: string;
  expectedIn?: string;
  isDcl?: boolean;
  poolIds?: string[];
  refQuote?: HubQuoteLike;
  recipient?: string;
  [field: string]: unknown;
}

export const HUB_STAGE_TYPE = Object.freeze({
  ORIGIN_DEX: 'ORIGIN_DEX',
  BRIDGE_IN: 'BRIDGE_IN',
  NEAR_SWAP: 'NEAR_SWAP',
  BRIDGE_OUT: 'BRIDGE_OUT',
  DEST_DEX: 'DEST_DEX'
});

/** NEAR 枢纽资产（每条候选路由的入口/出口只能落在这里）。 */
export const SMART_HUB_POOLS: readonly HubPool[] = Object.freeze([
  { key: 'wnear', contract: 'wrap.near', asset: NEAR_WRAP_ASSET_ID, decimals: 24, symbol: 'wNEAR' },
  { key: 'usdc', contract: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1', asset: NEAR_USDC_ASSET_ID, decimals: 6, symbol: 'USDC' },
  { key: 'prl', contract: 'prl.omft.near', asset: PRL_NEAR_ASSET_ID, decimals: 8, symbol: 'PRL' }
]);

/** USDC 枢纽合约（组合排序里优先，减少一次 NEAR 内部兑换）。 */
export const SMART_HUB_USDC_CONTRACT = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';

/** 单次报价最多评估的组合数（并发与延迟上限）。 */
export const SMART_HUB_MAX_COMBOS = 6;

/** 跨链 1Click 平台服务费（bps）。 */
export const SMART_HUB_CROSS_CHAIN_FEE_BPS = PLATFORM_FEE_BPS;

/** 1Click / 1CS 资产 ID 形态。 */
export function isOneClickAssetId(assetId: unknown): boolean {
  return /^(nep141:|nep245:|1cs_v1:)/i.test(String(assetId || ''));
}

/**
 * 判定源/目标是否为「DEX-only」腿：非 1Click 资产且有代币合约，且不是原生币哨兵。
 * 这类腿必须先在本链 DEX 换回原生币，才能进入 1Click 桥。
 */
export function classifyHubLegs({ fromBc = '', toBc = '', fromToken = null, toToken = null, fromAsset = '', toAsset = '' }: { fromBc?: string; toBc?: string; fromToken?: HubTokenLike | null; toToken?: HubTokenLike | null; fromAsset?: string; toAsset?: string } = {}, {
  solNativeMint = '',
  evmNativeSentinel = '',
  evmChains = []
}: { solNativeMint?: string; evmNativeSentinel?: string; evmChains?: string[] } = {}): { originIsSolDex: boolean; originIsEvmDex: boolean; targetIsSolDex: boolean; targetIsEvmDex: boolean } {
  const evmSet = new Set((evmChains || []).map((c) => String(c || '').toLowerCase()));
  const src = String(fromBc || '').toLowerCase();
  const dst = String(toBc || '').toLowerCase();
  const fromContract = String((fromToken && fromToken.contractAddress) || '');
  const toContract = String((toToken && toToken.contractAddress) || '');
  const originIsSolDex = src === 'sol' && !isOneClickAssetId(fromAsset) && Boolean(fromContract)
    && fromContract.toLowerCase() !== String(solNativeMint || '').toLowerCase();
  const originIsEvmDex = evmSet.has(src) && !isOneClickAssetId(fromAsset) && Boolean(fromContract)
    && fromContract.toLowerCase() !== String(evmNativeSentinel || '').toLowerCase();
  const targetIsSolDex = dst === 'sol' && !isOneClickAssetId(toAsset) && Boolean(toContract)
    && toContract.toLowerCase() !== String(solNativeMint || '').toLowerCase();
  const targetIsEvmDex = evmSet.has(dst) && !isOneClickAssetId(toAsset) && Boolean(toContract)
    && toContract.toLowerCase() !== String(evmNativeSentinel || '').toLowerCase();
  return { originIsSolDex, originIsEvmDex, targetIsSolDex, targetIsEvmDex };
}

/** 按优先级取第一个合法 EVM 地址（0x + 40 hex）。 */
export function pickEvmAddress(candidates: unknown[] = []): string {
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (/^0x[0-9a-fA-F]{40}$/.test(value)) return value;
  }
  return '';
}

/** 桥出收款人：SOL DEX 用 Solana 地址、EVM DEX 用 EVM 地址，其余直接用目标收款人。 */
export function resolveHubBridgeOutRecipient({
  targetIsSolDex = false,
  targetIsEvmDex = false,
  solAddress = '',
  evmAddress = '',
  recipient = ''
}: { targetIsSolDex?: boolean; targetIsEvmDex?: boolean; solAddress?: string; evmAddress?: string; recipient?: string } = {}): string {
  if (targetIsSolDex) return String(solAddress || '').trim() || recipient;
  if (targetIsEvmDex) return pickEvmAddress([evmAddress]) || recipient;
  return recipient;
}

/** 入口桥的 appFee：已免收（0bps）。 */
export function resolveHubEntryFeeBps({ hasBridgeOut = false }: { hasBridgeOut?: boolean } = {}): number {
  return hasBridgeOut ? 0 : SMART_HUB_CROSS_CHAIN_FEE_BPS;
}

/** 最终服务费：已免收（0bps）。 */
export function resolveHubServiceFeeBps({ hasBridgeIn = false, hasBridgeOut = false }: { hasBridgeIn?: boolean; hasBridgeOut?: boolean } = {}): number {
  return hasBridgeIn || hasBridgeOut ? SMART_HUB_CROSS_CHAIN_FEE_BPS : 0;
}

/** 入口枢纽池：Pearl 只走 PRL 枢纽；其他链优先 USDC + wNEAR。 */
export function selectHubEntryPools(fromBc = ''): HubPool[] {
  const bc = String(fromBc || '').toLowerCase();
  if (bc === 'prl') return SMART_HUB_POOLS.filter((h) => h.key === 'prl');
  return SMART_HUB_POOLS.filter((h) => h.key === 'usdc' || h.key === 'wnear');
}

/** 出口枢纽池：到 NEAR 直落目标代币，到 Pearl 只走 PRL，其他链走 USDC + wNEAR。 */
export function selectHubExitPools(toBc = ''): HubPool[] {
  const bc = String(toBc || '').toLowerCase();
  if (bc === 'prl') return SMART_HUB_POOLS.filter((h) => h.key === 'prl');
  return SMART_HUB_POOLS.filter((h) => h.key === 'usdc' || h.key === 'wnear');
}

/** 源链就在 NEAR 时不需要桥入，直接以源代币为入口候选。 */
export function createNearEntryOption({
  contract = '',
  decimals = 0,
  symbol = '',
  amountRaw = '0',
  hubAsset = ''
}: { contract?: string; decimals?: number; symbol?: string; amountRaw?: string | number; hubAsset?: string } = {}): HubEntryOption {
  return { contract, decimals, symbol, out: String(amountRaw), bridgeIn: null, hubAsset };
}

/** 桥入报价 → 入口候选；报价无效返回 null（候选被剪掉，不做兜底金额）。 */
export function createBridgedEntryOption({ pool = null, quote = null }: { pool?: HubPool | null; quote?: HubQuoteLike | null } = {}): HubEntryOption | null {
  if (!pool || !quote || !quote.ok) return null;
  const out = String(quote.amountOut === null || quote.amountOut === undefined ? '' : quote.amountOut);
  if (!/^\d+$/.test(out) || BigInt(out) <= 0n) return null;
  return { contract: pool.contract, decimals: pool.decimals, symbol: pool.symbol, out, bridgeIn: quote, hubAsset: pool.asset };
}

/** 目标链就在 NEAR 时是终态出口（不再桥出）。 */
export function createNearExitOption({ contract = '', decimals = 0, symbol = '', asset = '' }: { contract?: string; decimals?: number; symbol?: string; asset?: string } = {}): HubExitOption {
  return { contract, decimals, symbol, asset, isFinal: true };
}

/** 桥出枢纽候选。 */
export function createHubExitOption({ pool = null }: { pool?: HubPool | null } = {}): HubExitOption | null {
  if (!pool) return null;
  return { contract: pool.contract, decimals: pool.decimals, symbol: pool.symbol, asset: pool.asset, isFinal: false };
}

/** 桥出的目标资产：目标链 DEX-only 腿先桥原生币，再本地 DEX 换回目标代币。 */
export function resolveHubBridgeOutDestination({
  targetIsSolDex = false,
  targetIsEvmDex = false,
  toBc = '',
  toAsset = '',
  solAssetId = '',
  evmNativeMap = {}
}: { targetIsSolDex?: boolean; targetIsEvmDex?: boolean; toBc?: string; toAsset?: string; solAssetId?: string; evmNativeMap?: Record<string, string> } = {}): string {
  if (targetIsSolDex) return solAssetId;
  const evmAsset = targetIsEvmDex ? (evmNativeMap || {})[String(toBc || '').toLowerCase()] : '';
  return evmAsset || toAsset;
}

/**
 * 入口 x 出口组合生成：
 * - 终态出口（NEAR）无条件保留；
 * - 源链在 NEAR、或入口/出口是同一枢纽资产（同币跨链）时，走**直桥**：不插 NEAR_SWAP 阶段，
 *   由 buildHubStages 依据 best.swapQ 缺省自动省略，isDirectHubBridge 据此打直连文案；
 * - 完全相同 (entry, exit) 组合去重，避免重复候选挤占 maxCombos；
 * - USDC 枢纽优先，最多 maxCombos 个。
 * 历史缺陷：旧条件 `!sameBridgeAsset` 在两侧资产 id 写法一致时会把直桥组合剪掉，
 * 导致 isDirectHubBridge 成为不可达分支；已按上述语义修正（同币跨链保留直桥候选）。
 */
export function buildHubCombinations({
  entries = [],
  exits = [],
  fromBc = '',
  bridgeInOriginAsset = '',
  bridgeOutDestAsset = '',
  maxCombos = SMART_HUB_MAX_COMBOS
}: { entries?: HubEntryOption[]; exits?: HubExitOption[]; fromBc?: string; bridgeInOriginAsset?: string; bridgeOutDestAsset?: string; maxCombos?: number } = {}): Array<{ e: HubEntryOption; x: HubExitOption; priority: number }> {
  const src = String(fromBc || '').toLowerCase();
  const sameBridgeAsset = String(bridgeInOriginAsset || '').toLowerCase() === String(bridgeOutDestAsset || '').toLowerCase();
  const combos: Array<{ e: HubEntryOption; x: HubExitOption; priority: number }> = [];
  const seen = new Set<string>();
  (entries || []).forEach((e) => {
    (exits || []).forEach((x) => {
      // 同枢纽（同币）跨链也保留：这是直桥，阶段更少，交给排序偏好；
      // 这里只去重完全相同的 (entry, exit)，避免重复候选挤占 maxCombos。
      const key = String(e.contract) + '|' + String(x.contract);
      if (seen.has(key)) return;
      seen.add(key);
      combos.push({ e, x, priority: e.contract === SMART_HUB_USDC_CONTRACT ? 0 : 1 });
    });
  });
  combos.sort((a, b) => a.priority - b.priority);
  return combos.slice(0, Math.max(0, Number(maxCombos) || 0));
}

/** 实际执行的阶段数（0 表示没有任何真实阶段，候选作废）。 */
export function countHubStages({
  hasOriginDex = false,
  hasBridgeIn = false,
  hasNearSwap = false,
  hasBridgeOut = false,
  hasDestDex = false
}: { hasOriginDex?: boolean; hasBridgeIn?: boolean; hasNearSwap?: boolean; hasBridgeOut?: boolean; hasDestDex?: boolean } = {}): number {
  return [hasOriginDex, hasBridgeIn, hasNearSwap, hasBridgeOut, hasDestDex].filter(Boolean).length;
}

/**
 * 候选排序：输出更高者优先；输出差距在 0.3% 内时阶段更少者优先；完全相同再比阶段数。
 * （容差常量来自 relay.ts，与中继对账同一套口径。）
 */
export function rankHubCandidates(candidates: HubCandidate[] = []): HubRankedCandidate[] {
  const valid = (Array.isArray(candidates) ? candidates : [])
    .filter((c) => {
      if (!c) return false;
      try { return BigInt(c.outBig) > 0n; } catch (_) { return false; }
    })
    .map((c) => ({ ...c, outBig: BigInt(c.outBig) }));
  return valid.sort((a, b) => {
    if (a.outBig === b.outBig) return a.stageCount - b.stageCount;
    if (a.stageCount !== b.stageCount) {
      const fewer = a.stageCount < b.stageCount ? a : b;
      const more = a.stageCount < b.stageCount ? b : a;
      if (more.outBig * RELAY_STAGE_TOLERANCE_DEN <= fewer.outBig * RELAY_STAGE_TOLERANCE_NUM) {
        return a === fewer ? -1 : 1;
      }
    }
    return b.outBig > a.outBig ? 1 : -1;
  });
}

/** 选中候选 → 可执行阶段明细（不含任何文案；label 由旧分片拼）。 */
export function buildHubStages({
  best = null,
  stage0Dex = null,
  fromBc = '',
  toBc = '',
  bridgeInOriginAsset = '',
  bridgeOutDestAsset = '',
  bridgeOutRecipient = ''
}: {
  best?: HubRankedCandidate | null;
  stage0Dex?: { chain?: string; quote?: unknown } | null;
  fromBc?: string;
  toBc?: string;
  bridgeInOriginAsset?: string;
  bridgeOutDestAsset?: string;
  bridgeOutRecipient?: string;
} = {}): HubStageLike[] {
  const stages: HubStageLike[] = [];
  if (!best) return stages;
  if (stage0Dex) {
    stages.push({ type: HUB_STAGE_TYPE.ORIGIN_DEX, chain: stage0Dex.chain, quote: stage0Dex.quote });
  }
  if (best.e && best.e.bridgeIn) {
    stages.push({
      type: HUB_STAGE_TYPE.BRIDGE_IN,
      originAsset: bridgeInOriginAsset,
      destinationAsset: best.e.hubAsset,
      hubContract: best.e.contract,
      hubDecimals: best.e.decimals,
      hubSymbol: best.e.symbol,
      expectedOut: best.e.out
    });
  }
  if (best.swapQ) {
    stages.push({
      type: HUB_STAGE_TYPE.NEAR_SWAP,
      tokenIn: best.e.contract,
      tokenOut: best.x.contract,
      inDecimals: best.e.decimals,
      inSymbol: best.e.symbol,
      outDecimals: best.x.decimals,
      outSymbol: best.x.symbol,
      expectedIn: best.e.out,
      expectedOut: best.midOut,
      isDcl: Boolean(best.swapQ.isDcl),
      poolIds: Array.isArray(best.swapQ.poolIds) ? best.swapQ.poolIds : [],
      refQuote: best.swapQ
    });
  }
  if (best.bridgeOut) {
    stages.push({
      type: HUB_STAGE_TYPE.BRIDGE_OUT,
      originAsset: best.x.asset,
      destinationAsset: bridgeOutDestAsset,
      hubContract: best.x.contract,
      hubDecimals: best.x.decimals,
      hubSymbol: best.x.symbol,
      recipient: bridgeOutRecipient,
      expectedIn: best.midOut,
      expectedOut: best.bridgeOut.amountOut
    });
  }
  if (best.destDexQ) {
    stages.push({ type: HUB_STAGE_TYPE.DEST_DEX, chain: toBc, quote: best.destDexQ });
  }
  return stages;
}

/** 候选是否为「入口即出口」的直桥（阶段只有 BRIDGE_IN，标签用直连文案）。 */
export function isDirectHubBridge(best: HubRankedCandidate | null | undefined): boolean {
  return Boolean(best && best.e && best.e.bridgeIn && !best.swapQ && !best.bridgeOut && !best.destDexQ);
}
