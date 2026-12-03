// Domain 层 · Swap 多段订单后续交付（Stage 2/3）的纯规则：
// 步骤优先级、到账增量取额（含 Gas 预留封顶）、Gas 预留档位、实时 Gas 覆盖、代币余额与失败文案。
// 只做判定/取数，不发请求、不写存储、不渲染；链上调用与 i18n 由调用方负责。

/** 后续交付步骤（与旧层 if-chain 的优先级顺序一致）。 */
export const SWAP_FOLLOWUP_STEP_ORDER = [
  'followUpConfidentialSwap',
  'followUpRefSwap',
  'followUpDclSwap',
  'followUpSolBridgeOut',
  'followUpBridgeOut',
  'followUpSolDexSwap',
  'followUpEvmDexSwap',
  'followUpArcRelay',
  'followUpArcDexSwap',
  'followUpBaseOneClick'
];

/** 取额失败原因码（文案由调用方按步骤翻译）。 */
export const SWAP_FOLLOWUP_SPEND_CODES = Object.freeze({
  OK: 'OK',
  NOT_ARRIVED: 'FOLLOWUP_STAGE_NOT_ARRIVED',
  AMOUNT_UNKNOWN: 'FOLLOWUP_AMOUNT_UNKNOWN',
  INSUFFICIENT: 'FOLLOWUP_INSUFFICIENT_AFTER_RESERVE'
});

/** 实时 Gas 估算结果（estimateDestDexGasAsync 输出）。 */
export interface FollowUpLiveGas {
  exactFeeBaseUnits?: unknown;
  gasReserve?: unknown;
  [field: string]: unknown;
}

/** base units 换算端口。 */
type ToBaseUnitsFn = (value: unknown, decimals: unknown) => string;

/** 余额映射端口：{ [contract]: { formatted } }。 */
export type FollowUpBalanceMap = Record<string, { formatted?: unknown; [field: string]: unknown } | null | undefined>;

const toBig = (raw: unknown): bigint => {
  if (raw === undefined || raw === null || raw === '') return 0n;
  try {
    return BigInt(typeof raw === 'bigint' ? raw : String(raw));
  } catch (_) {
    return 0n;
  }
};

/**
 * 本单还要跑哪些后续步骤（按优先级），无后续时 primary 为 null。
 */
export function planSwapFollowUpSteps(order: Record<string, unknown> | null = null): { hasFollowUp: boolean; steps: string[]; primary: string | null } {
  if (!order || typeof order !== 'object' || order.followUpExecuted) {
    return { hasFollowUp: false, steps: [], primary: null };
  }
  const steps = SWAP_FOLLOWUP_STEP_ORDER.filter((key) => Boolean(order[key]));
  return { hasFollowUp: steps.length > 0, steps, primary: steps[0] || null };
}

/**
 * 阶段 2 的取额规则（fail-closed）：
 * - hasPre 表示调用前已记录过基准余额；此时增量 <=0 说明阶段 1 未到账 → NOT_ARRIVED；
 * - 没有任何增量和预期值时 → AMOUNT_UNKNOWN（宁可停手，不用猜测金额）；
 * - 否则 增量优先（<=0 时用预期值），再被 expectedRaw 与「可用 - Gas 预留」双重封顶；
 * - 封顶后 <=0 → INSUFFICIENT。
 * 所有金额以 base units 十进制字符串返回，便于旧层继续用 BigInt 比较。
 */
export function resolveFollowUpSpendAmount({
  availableRaw = '0',
  preRaw = null,
  expectedRaw = '0',
  reserveRaw = '0',
  requirePre = false
}: { availableRaw?: unknown; preRaw?: unknown; expectedRaw?: unknown; reserveRaw?: unknown; requirePre?: unknown } = {}) {
  const available = toBig(availableRaw);
  const pre = toBig(preRaw);
  const expected = toBig(expectedRaw);
  const reserve = toBig(reserveRaw);
  const hasPre = requirePre || (preRaw !== undefined && preRaw !== null && preRaw !== '');
  const delta = available > pre ? available - pre : 0n;
  const maxSpendable = available > reserve ? available - reserve : 0n;
  let amount = delta > 0n ? delta : expected;
  if (expected > 0n && amount > expected) amount = expected;
  if (amount > maxSpendable) amount = maxSpendable;
  let code: string = SWAP_FOLLOWUP_SPEND_CODES.OK;
  if (hasPre && delta <= 0n) code = SWAP_FOLLOWUP_SPEND_CODES.NOT_ARRIVED;
  else if (delta <= 0n && expected <= 0n) code = SWAP_FOLLOWUP_SPEND_CODES.AMOUNT_UNKNOWN;
  else if (amount <= 0n) code = SWAP_FOLLOWUP_SPEND_CODES.INSUFFICIENT;
  // 失败时金额必须是 0：绝不让调用方拿着“猜出来的”金额继续下单。
  if (code !== SWAP_FOLLOWUP_SPEND_CODES.OK) amount = 0n;
  return {
    ok: code === SWAP_FOLLOWUP_SPEND_CODES.OK,
    code,
    hasPre,
    deltaRaw: delta.toString(),
    maxSpendableRaw: maxSpendable.toString(),
    expectedRaw: expected.toString(),
    amountRaw: amount.toString()
  };
}

/**
 * Gas 预留档位：显式 auto/extra 优先，否则按用户预留值是否达到该链“多留”阈值推断。
 * 阈值缺省时回落 defaultThreshold。
 */
export function resolveFollowUpGasReserveMode({
  mode = null,
  reserveHuman = null,
  extraThreshold = 0.002,
  defaultReserve = 0
}: { mode?: unknown; reserveHuman?: unknown; extraThreshold?: unknown; defaultReserve?: unknown } = {}) {
  const reserve = typeof reserveHuman === 'number' && Number.isFinite(reserveHuman) ? reserveHuman : Number(defaultReserve) || 0;
  const hasExplicit = mode === 'auto' || mode === 'extra';
  const threshold = typeof extraThreshold === 'number' && Number.isFinite(extraThreshold) ? extraThreshold : 0.002;
  const isExtraMode = hasExplicit ? mode === 'extra' : reserve >= threshold;
  return { isExtraMode, hasExplicit, reserveHuman: reserve };
}

/**
 * 实时 Gas 覆盖：estimateDestDexGasAsync 的结果优先（exactFeeBaseUnits → gasReserve），
 * 两者都不可用时沿用 fallbackRaw，绝不把 0 当成“免 Gas”。
 * deps: { toBaseUnits?: (value: string, decimals: number) => string }
 */
export function pickFollowUpLiveGasReserve({ fallbackRaw = '0', liveDest = null, decimals = 18, toBaseUnits = null }: { fallbackRaw?: unknown; liveDest?: FollowUpLiveGas | null; decimals?: unknown; toBaseUnits?: ToBaseUnitsFn | null } = {}): { reserveRaw: string; source: string } {
  const conv = typeof toBaseUnits === 'function' ? toBaseUnits : null;
  const exact = liveDest && liveDest.exactFeeBaseUnits;
  if (exact !== undefined && exact !== null && /^\d+$/.test(String(exact)) && toBig(exact) > 0n) {
    return { reserveRaw: String(exact), source: 'exact' };
  }
  const humanGas = liveDest ? Number(liveDest.gasReserve) : NaN;
  if (conv && Number.isFinite(humanGas) && humanGas > 0) {
    return { reserveRaw: String(conv(String((liveDest as FollowUpLiveGas).gasReserve), decimals)), source: 'estimate' };
  }
  const fallback = fallbackRaw === undefined || fallbackRaw === null || fallbackRaw === '' ? '0' : fallbackRaw;
  return { reserveRaw: String(fallback), source: 'fallback' };
}

/**
 * 原生币（SOL/ETH/…)阶段 2 的完整取额计划：Gas 档位 → 实时 Gas 覆盖 → 增量取额。
 * liveDest 必须由调用方在非 extra 模式下先行拉取；extra 模式不覆盖预留。
 * deps: { toBaseUnits }
 */
export function planFollowUpNativeSpend({
  availableRaw = '0',
  preRaw = null,
  expectedRaw = '0',
  reserveHuman = 0,
  reserveRaw = null,
  liveDest = null,
  decimals = 18,
  toBaseUnits = null
}: { availableRaw?: unknown; preRaw?: unknown; expectedRaw?: unknown; reserveHuman?: unknown; reserveRaw?: unknown; liveDest?: FollowUpLiveGas | null; decimals?: unknown; toBaseUnits?: ToBaseUnitsFn | null } = {}) {
  let baseReserveRaw;
  if (reserveRaw !== undefined && reserveRaw !== null && reserveRaw !== '') {
    baseReserveRaw = String(reserveRaw);
  } else {
    const conv = typeof toBaseUnits === 'function' ? toBaseUnits : null;
    baseReserveRaw = conv ? String(conv(String(Number(reserveHuman) || 0), decimals)) : '0';
  }
  const picked = pickFollowUpLiveGasReserve({ fallbackRaw: baseReserveRaw, liveDest, decimals, toBaseUnits });
  const spend = resolveFollowUpSpendAmount({ availableRaw, preRaw, expectedRaw, reserveRaw: picked.reserveRaw });
  return { ...spend, reserveRaw: picked.reserveRaw, reserveSource: picked.source };
}

/**
 * 第一阶段成交但余额没有增加时的统一文案（含可选 Tx 便于人工核对）。
 * deps: t(zh, en)
 */
export function describeFollowUpStageUnchanged({ txHash = '' }: { txHash?: unknown } = {}, t: ((zh: string, en: string) => string) | null = null): string {
  const tr: (zh: string, en: string) => string = typeof t === 'function' ? t : (zh: string) => zh;
  const suffix = txHash ? ` (Tx: ${txHash})` : '';
  return tr(
    `第一阶段兑换后余额未增加，已暂停第二阶段以保护既有余额${suffix}`,
    `Balance did not increase after Stage 1 swap; Stage 2 paused to protect existing balance${suffix}`
  );
}

/**
 * NEP-141 代币余额（人类可读）：实时余额优先，其次钱包缓存，都缺失时返回 null（显示/校验用 `--`，不当 0）。
 * deps: { liveMap?, walletBalances? } 均为 { [contract]: { formatted } } 形状。
 */
export function resolveFollowUpTokenBalance({ liveMap = null, tokenContract = '', walletBalances = null }: { liveMap?: FollowUpBalanceMap | null; tokenContract?: unknown; walletBalances?: FollowUpBalanceMap | null } = {}): number | null {
  const key = String(tokenContract || '');
  if (!key) return null;
  const live = liveMap && liveMap[key];
  if (live && live.formatted !== undefined) return Number(live.formatted);
  const cached = walletBalances && walletBalances[key];
  if (cached && cached.formatted !== undefined) return Number(cached.formatted);
  return null;
}

