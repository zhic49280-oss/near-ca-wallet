// Domain 层 · Swap 跨链阶段金额：前/后余额增量、Gas/ATA 预留后的可发送金额（纯函数，BigInt）。
// 只做算术与边界判定；余额读取、签名广播留在上层与 Chains 层。
//
// 类型口径：金额一律 base units 十进制字符串（也接受 number/bigint 输入），解析失败保持原语义（null 或落 0n）。

type RawAmount = string | number | bigint | null | undefined;
type TrFn = (zh: string, en: string) => string;

/** 阶段增量判定结果。 */
export interface StageDeltaResult {
  ok: boolean;
  code: string | null;
  hasPre: boolean;
  deltaRaw: string;
  sendRaw: string;
}

/** SOL 跨链可发送 lamports 判定结果。 */
export interface SolBridgeAmountResult {
  ok: boolean;
  code: string | null;
  sendLamports: string;
  deltaLamports: string;
  maxSendable: string;
}

/** 扣预留后的跨链本金。 */
export interface BridgeAmountAfterReserve {
  ok: boolean;
  bridgeAmtRaw: string;
  stageAmtRaw: string;
}

/** 跨链阶段入口校验结果。 */
export interface BridgeStageAmountPlan {
  ok: boolean;
  code: string | null;
  bridgeAmtRaw: string;
  quoteAmtRaw: string;
  reserveRaw: string;
}

/** Arc 主网 USDC 跨链金额计划。 */
export interface ArcUsdcBridgePlan {
  ok: boolean;
  code: string | null;
  arcUsdcRaw: string;
  bridgeUsdc6: string | null;
  bridgeWei: string | null;
  maxSpendableWei: string;
}

export const ARC_USDC_WEI_TO_6 = 1000000000000n;
export const ARC_GAS_RESERVE_HUMAN = '0.02';

function toBig(value: RawAmount): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    return BigInt(typeof value === 'bigint' ? value : String(value));
  } catch (_) {
    return null;
  }
}

function bigMin(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

/**
 * 阶段增量（NEAR/SOL/EVM 同构）：用执行前后余额差证明“这一步真的换出了资产”。
 * - 没有前置快照时按预期值放行（无法测量，不阻断）；
 * - 有前置快照但余额没增加 → ok=false（上层抛错暂停第二阶段，保护既有余额）；
 * - 增量超过预期值 → 截断到预期值，避免把用户原有余额当成本阶段产出继续跨链。
 */
export function computeStageDelta({ preRaw = null, postRaw = null, expectedRaw = '0' }: { preRaw?: RawAmount; postRaw?: RawAmount; expectedRaw?: RawAmount } = {}): StageDeltaResult {
  const pre = toBig(preRaw);
  const post = toBig(postRaw);
  const expected = toBig(expectedRaw) || 0n;
  const hasPre = pre !== null;
  let delta = 0n;
  if (hasPre && post !== null) {
    delta = post > pre ? post - pre : 0n;
  } else if (!hasPre) {
    delta = expected;
  }
  if (hasPre && delta <= 0n) {
    return { ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', hasPre, deltaRaw: '0', sendRaw: '0' };
  }
  if (expected > 0n && delta > expected) delta = expected;
  const send = hasPre ? delta : (delta > 0n ? delta : expected);
  return { ok: true, code: null, hasPre, deltaRaw: delta.toString(), sendRaw: send.toString() };
}

/**
 * SOL 跨链第二阶段可发送 lamports：增量与“余额 - Gas 预留”取小。
 */
export function computeSolBridgeAmount({
  preLamports = null,
  postLamports = null,
  expectedLamports = '0',
  reserveLamports = '0'
}: { preLamports?: RawAmount; postLamports?: RawAmount; expectedLamports?: RawAmount; reserveLamports?: RawAmount } = {}): SolBridgeAmountResult {
  const pre = toBig(preLamports);
  const post = toBig(postLamports) || 0n;
  const expected = toBig(expectedLamports) || 0n;
  const reserve = toBig(reserveLamports) || 0n;
  const hasPre = pre !== null;
  let delta = hasPre ? (post > pre ? post - pre : 0n) : expected;
  if (hasPre && delta <= 0n) {
    return { ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', sendLamports: '0', deltaLamports: '0', maxSendable: '0' };
  }
  if (expected > 0n && delta > expected) delta = expected;
  const maxSendable = post > reserve ? post - reserve : 0n;
  const send = bigMin(delta, maxSendable);
  if (send <= 0n) {
    return {
      ok: false,
      code: 'SWAP_STAGE_INSUFFICIENT_FOR_BRIDGE',
      sendLamports: '0',
      deltaLamports: delta.toString(),
      maxSendable: maxSendable.toString()
    };
  }
  return {
    ok: true,
    code: null,
    sendLamports: send.toString(),
    deltaLamports: delta.toString(),
    maxSendable: maxSendable.toString()
  };
}

/**
 * BRIDGE_IN 阶段：阶段金额扣掉目标链 Gas 预留后才是真正跨链本金。
 */
export function computeBridgeAmountAfterReserve({ stageAmtRaw = '0', reserveRaw = '0' }: { stageAmtRaw?: RawAmount; reserveRaw?: RawAmount } = {}): BridgeAmountAfterReserve {
  const stage = toBig(stageAmtRaw) || 0n;
  const reserve = toBig(reserveRaw) || 0n;
  const bridge = stage > reserve ? stage - reserve : 0n;
  return { ok: bridge > 0n, bridgeAmtRaw: bridge.toString(), stageAmtRaw: stage.toString() };
}

/**
 * 跨链阶段入口校验：本段能真正发出去的金额 = 阶段金额 − 链原生 Gas 预留。
 * 输入：{ stageAmtRaw, reserveRaw, isPostOriginDex, amountIn }
 * 输出：{ ok, code, bridgeAmtRaw, quoteAmtRaw, reserveRaw }
 * - 源链兑换后的段（isPostOriginDex）用 BigInt 判预留后余额，<= 0 → SWAP_BRIDGE_AMOUNT_INSUFFICIENT；
 * - 首段沿用用户输入金额（amountIn，已是人类单位）判 > 0，预留只影响 bridgeAmtRaw；
 * - 报价金额 quoteAmtRaw：源链兑换后的段扣预留，首段用原阶段金额（预留在余额校验里已扣）。
 */
export function planBridgeStageAmount({ stageAmtRaw = '0', reserveRaw = '0', isPostOriginDex = false, amountIn = 0 }: { stageAmtRaw?: RawAmount; reserveRaw?: RawAmount; isPostOriginDex?: boolean; amountIn?: string | number } = {}): BridgeStageAmountPlan {
  const stage = toBig(stageAmtRaw) || 0n;
  const reserve = toBig(reserveRaw) || 0n;
  const bridge = stage > reserve ? stage - reserve : 0n;
  const amt = Number(amountIn);
  const ok = isPostOriginDex ? bridge > 0n : Number.isFinite(amt) && amt > 0;
  return {
    ok,
    code: ok ? null : 'SWAP_BRIDGE_AMOUNT_INSUFFICIENT',
    bridgeAmtRaw: bridge.toString(),
    quoteAmtRaw: (isPostOriginDex ? bridge : stage).toString(),
    reserveRaw: reserve.toString()
  };
}

/** Arc 原生 18 位 → Arc USDC 6 位（整数除法，向下取整）。 */
export function shiftArcNativeToUsdc6(raw: RawAmount): string {
  const value = toBig(raw) || 0n;
  return (value / ARC_USDC_WEI_TO_6).toString();
}

/** Arc USDC 6 位 → 18 位。 */
export function scaleArcUsdc6ToWei18(raw: RawAmount): bigint {
  const value = toBig(raw) || 0n;
  return value * ARC_USDC_WEI_TO_6;
}

/**
 * Arc 主网 Stage 1（DEX → USDC）之后可跨链的 USDC 金额。
 * 规则：增量优先、截断到预期、再截断到“余额 - Gas 预留”，最后换算成 6 位。
 */
export function planArcUsdcBridgeAmount({
  amountRaw = '0',
  decimals = 18,
  isArcSwapStage1 = false,
  preArcWei = null,
  postArcWei = null,
  expectedOutUsdc6 = '0',
  reserveWei = '0'
}: {
  amountRaw?: RawAmount;
  decimals?: string | number;
  isArcSwapStage1?: boolean;
  preArcWei?: RawAmount;
  postArcWei?: RawAmount;
  expectedOutUsdc6?: RawAmount;
  reserveWei?: RawAmount;
} = {}): ArcUsdcBridgePlan {
  const raw = toBig(amountRaw) || 0n;
  const directUsdc6 = (!isArcSwapStage1 && Number(decimals) === 18) ? shiftArcNativeToUsdc6(raw) : String(raw);
  if (!isArcSwapStage1) {
    return { ok: true, code: null, arcUsdcRaw: directUsdc6, bridgeUsdc6: null, bridgeWei: null, maxSpendableWei: '0' };
  }
  const pre = toBig(preArcWei);
  const post = toBig(postArcWei);
  const hasPre = pre !== null;
  const reserve = toBig(reserveWei) || 0n;
  const postValue = post || 0n;
  const maxSpendable = postValue > reserve ? postValue - reserve : 0n;
  const expectedWei = scaleArcUsdc6ToWei18(expectedOutUsdc6);
  let delta = (hasPre && post !== null && postValue > pre) ? (postValue - pre) : 0n;
  if (hasPre && delta <= 0n) {
    return {
      ok: false,
      code: 'SWAP_STAGE_BALANCE_UNCHANGED',
      arcUsdcRaw: directUsdc6,
      bridgeUsdc6: '0',
      bridgeWei: '0',
      maxSpendableWei: maxSpendable.toString()
    };
  }
  let bridgeWei = hasPre ? delta : expectedWei;
  if (expectedWei > 0n && bridgeWei > expectedWei) bridgeWei = expectedWei;
  if (post !== null && bridgeWei > maxSpendable) bridgeWei = maxSpendable;
  const bridgeUsdc6 = bridgeWei / ARC_USDC_WEI_TO_6;
  if (bridgeUsdc6 <= 0n) {
    return {
      ok: false,
      code: 'SWAP_STAGE_INSUFFICIENT_FOR_BRIDGE',
      arcUsdcRaw: directUsdc6,
      bridgeUsdc6: '0',
      bridgeWei: bridgeWei.toString(),
      maxSpendableWei: maxSpendable.toString()
    };
  }
  return {
    ok: true,
    code: null,
    arcUsdcRaw: bridgeUsdc6.toString(),
    bridgeUsdc6: bridgeUsdc6.toString(),
    bridgeWei: bridgeWei.toString(),
    maxSpendableWei: maxSpendable.toString()
  };
}

/** 阶段余额未增加时的用户文案（subject 为空则用通用文案）。 */
export function describeStageBalanceError({ subject = '', txHash = '' }: { subject?: string; txHash?: string } = {}, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  const hashSuffix = txHash ? ` (Tx: ${txHash})` : '';
  const zh = subject
    ? `第一阶段兑换后 ${subject} 余额未增加，已暂停第二阶段以保护既有余额${hashSuffix}`
    : `第一阶段兑换后余额未增加，已暂停第二阶段以保护既有余额${hashSuffix}`;
  const en = subject
    ? `${subject} balance did not increase after Stage 1 swap; Stage 2 paused to protect existing balance${hashSuffix}`
    : `Balance did not increase after Stage 1 swap; Stage 2 paused to protect existing balance${hashSuffix}`;
  return tr(zh, en);
}

/** 阶段 1 交易未确认时的用户文案。 */
export function describeStageUnconfirmedError({ txHash = '' }: { txHash?: string } = {}, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  return tr(
    `第一阶段交易尚未确认，已暂停第二阶段以保护既有余额 (Tx: ${txHash})`,
    `Stage 1 tx not yet confirmed on-chain; Stage 2 paused to protect existing balance (Tx: ${txHash})`
  );
}
