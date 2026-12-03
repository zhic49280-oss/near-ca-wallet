// Domain 层 · Swap 后续交付（Stage 2/3）描述符表的共享纯工具：
// 常量、base-unit 解析、能力探测、到账增量取额、Gas 档位、Arc 目标判定与双语失败入口。
// 不读 DOM / 不发请求 / 不碰钱包私钥；调用方注入 `deps.{t,contracts,intents,fromBaseUnits,toBaseUnits}`。
import { resolveFollowUpGasReserveMode as resolveFollowUpGasReserveModeRaw } from './order-followup.mjs';

/** 双语翻译函数（UI 注入）。 */
type TrFn = (zh: string, en: string) => string;
/** 金额口径（base units 十进制字符串，也接受 number/bigint）。 */
type RawAmount = string | number | bigint | null | undefined;

/** 后续交付计划（order.followUp*；字段按各步骤读取面声明，未知扩展键透传）。 */
export interface FollowUpPlanLike {
  tokenIn?: string;
  tokenOut?: string;
  inputDecimals?: number;
  amountUsdcRaw?: string | number;
  amountRaw?: string | number | null;
  slippageBps?: number;
  gasReserveMode?: string;
  reserveSol?: number;
  reserveNative?: number;
  chainKey?: string;
  isNewSolAta?: boolean;
  outputMint?: string;
  isDcl?: boolean;
  poolIds?: string[];
  followUpDclSwap?: FollowUpPlanLike | null;
  followUpBridgeOut?: FollowUpPlanLike | null;
  destinationAsset?: string;
  hubContract?: string;
  hubDecimals?: number;
  destContract?: string;
  expectedInRaw?: string | number;
  arrivalPreRaw?: string | number | null;
  arrivalExpectedRaw?: string;
  arrivalTxHash?: string;
  [field: string]: unknown;
}

/** 钱包余额面（只读 ATA/SPL 缓存；私钥/助记词不进入本层）。 */
export interface FollowUpWalletLike {
  solAtaMints?: Record<string, unknown>;
  splBalances?: Record<string, unknown>;
  [field: string]: unknown;
}

/** Solana 余额读结果（ATA 判定用）。 */
export interface FollowUpSolBalanceLike {
  splFetchFailed?: boolean;
  ataMints?: Record<string, unknown>;
  [field: string]: unknown;
}

/** 依赖注入面（链客户端命名空间 + 单位换算 + 矿工费表）。 */
export interface FollowUpSharedDeps {
  t?: TrFn;
  contracts?: Record<string, unknown> | null;
  intents?: Record<string, unknown> | null;
  chainMinGasReserves?: Record<string, number> | null;
  fromBaseUnits?: (raw: string | number, decimals?: number) => string;
  toBaseUnits?: (amount: string | number, decimals?: number) => string;
  [field: string]: unknown;
}

/** Gas 预留档位。 */
export interface FollowUpGasMode {
  isExtraMode: boolean;
  reserveHuman: number;
}

/** 取额守卫的输入。 */
export interface NativeSpendLike {
  hasPre: boolean;
  deltaRaw: string;
  amountRaw: string;
}

const resolveFollowUpGasReserveMode = resolveFollowUpGasReserveModeRaw as unknown as (args: { mode?: string; reserveHuman?: number; extraThreshold?: number; defaultReserve?: number }) => FollowUpGasMode;

const DEFAULT_T = (zh: string, en: string) => en;
const SOL_WSOL_MINT = 'So11111111111111111111111111111111111111112';
const EVM_NATIVE_SENTINEL = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE';
const ARC_RELAY_RESERVE_USDC6 = 20000n;
const ARC_WEI_PER_USDC = 1000000000000n;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HUB_DECIMALS_DEFAULT = 8;

/** 每条 EVM 链的「多留 Gas」阈值（与迁移前旧层同一张表）。 */
export const SWAP_FOLLOWUP_EVM_GAS_EXTRA: Readonly<Record<string, number>> = Object.freeze({
  eth: 0.005, base: 0.002, arb: 0.002, op: 0.002, hood: 0.002,
  bsc: 0.002, pol: 0.2, avax: 0.02, hype: 0.005, arc: 0.05
});

const toBig = (raw: unknown): bigint => {
  if (raw === undefined || raw === null || raw === '') return 0n;
  try {
    return BigInt(typeof raw === 'bigint' ? raw : String(raw));
  } catch (_) {
    return 0n;
  }
};

const hasMethod = (ns: Record<string, unknown> | null | undefined, name: string): boolean => Boolean(ns && typeof ns[name] === 'function');
const tr = (deps: FollowUpSharedDeps, zh: string, en: string): string => (typeof deps.t === 'function' ? deps.t(zh, en) : (en || zh));

/** 失败即停手：抛出的消息就是用户看到的文案（与迁移前 `new Error(t(...))` 完全一致）。 */
function fail(deps: FollowUpSharedDeps, zh: string, en: string): never {
  throw new Error(tr(deps, zh, en));
}

/**
 * 到账增量取额（Ref→DCL / Ref→BridgeOut 的嵌套步骤复用）：
 * - hasPre=false（没有基准余额）→ 直接用预期值，绝不拿「当前全部余额」当本阶段产出；
 * - hasPre=true → 增量优先，并被 expectedRaw 封顶；增量 <=0 视为第一阶段未到账（unchanged）。
 * 所有金额为 base units 十进制字符串。
 */
export function resolveSwapFollowUpArrivalDelta({ preRaw = null, postRaw = null, expectedRaw = '0' }: { preRaw?: unknown; postRaw?: unknown; expectedRaw?: unknown } = {}): { hasPre: boolean; unchanged: boolean; deltaRaw: string; amountRaw: string } {
  const expected = toBig(expectedRaw);
  const hasPre = preRaw !== undefined && preRaw !== null && preRaw !== '';
  const pre = toBig(preRaw);
  const post = postRaw === undefined || postRaw === null || postRaw === '' ? null : toBig(postRaw);
  let delta = hasPre ? (post !== null && post > pre ? post - pre : 0n) : expected;
  if (expected > 0n && delta > expected) delta = expected;
  const unchanged = hasPre && delta <= 0n;
  const amount = hasPre ? delta : (delta > 0n ? delta : expected);
  return { hasPre, unchanged, deltaRaw: delta.toString(), amountRaw: amount.toString() };
}

const readRaw = (read: { raw?: unknown } | null | undefined): unknown => (read && read.raw !== undefined && read.raw !== null ? read.raw : null);

function bridgeConsts(deps: FollowUpSharedDeps): { baseUsdcEvm: string; baseUsdc1click: string; arcUsdc: string } {
  const intents = deps.intents || {};
  return {
    baseUsdcEvm: String(intents.BASE_USDC_EVM || ''),
    baseUsdc1click: String(intents.BASE_USDC_1CLICK_ID || ''),
    arcUsdc: String(intents.ARC_USDC_CONTRACT || '')
  };
}

function refSwapTarget(follow: FollowUpPlanLike | null | undefined, contracts: Record<string, unknown> | null | undefined): 'dcl' | 'ref' {
  const isDcl = Boolean(follow && follow.isDcl && Array.isArray(follow.poolIds) && follow.poolIds.length > 0 && hasMethod(contracts, 'executeNearDclPoolSwap'));
  return isDcl ? 'dcl' : 'ref';
}

/** Ref 之后若还有嵌套步骤，先读哪一个合约的「切换前余额」。 */
function preOutTarget(follow: FollowUpPlanLike): { token: string; decimals: number } | null {
  const dclFollow = follow.followUpDclSwap || null;
  if (dclFollow && dclFollow.tokenIn) return { token: dclFollow.tokenIn, decimals: 6 };
  const outFollow = follow.followUpBridgeOut || null;
  if (outFollow && follow.tokenOut) return { token: follow.tokenOut, decimals: outFollow.hubDecimals || HUB_DECIMALS_DEFAULT };
  return null;
}

function solIsNewAta(follow: FollowUpPlanLike, wallet: FollowUpWalletLike | null | undefined, balRes: FollowUpSolBalanceLike | null | undefined): boolean {
  let isNew = Boolean(follow.isNewSolAta);
  if (follow.outputMint && balRes && !balRes.splFetchFailed && balRes.ataMints && typeof balRes.ataMints === 'object') {
    isNew = !balRes.ataMints[follow.outputMint];
  } else if (follow.outputMint && follow.isNewSolAta === undefined) {
    const hasTracked = Boolean(wallet && wallet.solAtaMints && typeof wallet.solAtaMints === 'object');
    isNew = hasTracked
      ? !wallet!.solAtaMints![follow.outputMint]
      : !(wallet && wallet.splBalances && Object.prototype.hasOwnProperty.call(wallet.splBalances, follow.outputMint));
  }
  return isNew;
}

function solGasMode(follow: FollowUpPlanLike): FollowUpGasMode {
  return resolveFollowUpGasReserveMode({
    mode: follow.gasReserveMode, reserveHuman: follow.reserveSol, extraThreshold: 0.008, defaultReserve: 0.0035
  });
}

function evmGasMode(follow: FollowUpPlanLike, deps: FollowUpSharedDeps): FollowUpGasMode {
  const chainKey = String(follow.chainKey || '').toLowerCase();
  const mins = ((deps.contracts && deps.contracts.CHAIN_MIN_GAS_RESERVES) || deps.chainMinGasReserves || null) as Record<string, number> | null;
  const defaultMinHuman = (mins && mins[chainKey]) || 0.0005;
  return resolveFollowUpGasReserveMode({
    mode: follow.gasReserveMode,
    reserveHuman: follow.reserveNative,
    extraThreshold: SWAP_FOLLOWUP_EVM_GAS_EXTRA[chainKey] || 0.002,
    defaultReserve: defaultMinHuman
  });
}

/** Arc 目标资产是否还需要在 Arc 主网内再换一次（与旧层 needsArcSwap 同口径）。 */
function arcNeedsSwap(follow: FollowUpPlanLike, deps: FollowUpSharedDeps): boolean {
  const consts = bridgeConsts(deps);
  const destLower = String(follow.destContract || consts.arcUsdc).toLowerCase();
  return Boolean(follow.destContract) && destLower !== consts.arcUsdc.toLowerCase() && destLower !== EVM_NATIVE_SENTINEL.toLowerCase();
}

const NATIVE_SPEND_FAILURES: Readonly<Record<string, Readonly<Record<string, readonly [string, string]>>>> = Object.freeze({
  sol: {
    notArrived: ['第一阶段 SOL 资金尚未到账，请稍后重试', 'Stage 1 SOL funds not yet arrived; please retry shortly'],
    unknown: ['未检测到第二阶段到账余额且缺少预期金额，已停止自动兑换以保护账户资金', 'Stage 2 arrival not detected and expected amount missing; aborted to protect funds'],
    insufficient: ['Solana 账户 SOL 余额不足以保留手续费', 'Insufficient SOL after fee reserve']
  },
  evm: {
    notArrived: ['第一阶段资金尚未到账，请稍后重试', 'Stage 1 funds not yet arrived; please retry shortly'],
    unknown: ['未检测到第二阶段到账余额且缺少预期金额，已停止自动兑换以保护账户资金', 'Stage 2 arrival not detected and expected amount missing; aborted to protect funds'],
    insufficient: ['目标链原生 Gas 余额不足', 'Insufficient native balance after gas reserve']
  }
});

/** 原生币后续兑换的取额守卫：未到账 / 金额未知 / 连 Gas 都留不出，全部 fail-closed。 */
function assertNativeSpend({ spend, expectedRaw, kind, deps }: { spend: NativeSpendLike; expectedRaw: string | undefined; kind: string; deps: FollowUpSharedDeps }): bigint {
  const labels = NATIVE_SPEND_FAILURES[kind];
  const delta = toBig(spend.deltaRaw);
  const expected = toBig(expectedRaw);
  if (spend.hasPre && delta <= 0n) fail(deps, labels.notArrived[0], labels.notArrived[1]);
  if (delta <= 0n && expected <= 0n) fail(deps, labels.unknown[0], labels.unknown[1]);
  const amount = toBig(spend.amountRaw);
  if (amount <= 0n) fail(deps, labels.insufficient[0], labels.insufficient[1]);
  return amount;
}

export {
  DEFAULT_T,
  SOL_WSOL_MINT,
  EVM_NATIVE_SENTINEL,
  ARC_RELAY_RESERVE_USDC6,
  ARC_WEI_PER_USDC,
  EVM_ADDRESS_RE,
  HUB_DECIMALS_DEFAULT,
  toBig,
  hasMethod,
  tr,
  fail,
  readRaw,
  bridgeConsts,
  refSwapTarget,
  preOutTarget,
  solIsNewAta,
  solGasMode,
  evmGasMode,
  arcNeedsSwap,
  NATIVE_SPEND_FAILURES,
  assertNativeSpend
};
