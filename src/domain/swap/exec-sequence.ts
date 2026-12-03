// Domain 层 · Swap 多段执行序列（阶段划分、依赖顺序、中止点、重放保护）与阶段金额守恒。
// 纯函数 / 纯状态机：不 import UI/State/具体链，不碰私钥、不发网络、不写存储；文案 `t` 由旧层注入。
// 旧分片只负责把 `mark()` 的结果映射到 stepper/DOM，并执行真实的链上调用。
//
// 类型口径：阶段 key 是执行日志的主键；金额一律用 base units 十进制字符串（可接受 bigint/number 输入），
// 任何解析失败都 fail-closed 返回 SWAP_AMOUNT_* 而不是补 0 放行。

export const SWAP_STAGE_STATUS: Readonly<Record<string, string>> = Object.freeze({ ACTIVE: 'active', DONE: 'done', ERROR: 'error' });

/** 需要移交跨链轮询的阶段（完成这些阶段后不再由本地继续推进）。 */
export const SWAP_TRANSIT_STAGES: readonly string[] = Object.freeze(['bridge_in', 'bridge_out', 'origin_deposit', 'sol_bridge_out', 'arc_relay', 'base_1click']);

/** 智能路由阶段类型（报价里是大写，这里统一成小写 key）。 */
export const SMART_HUB_STAGE_TYPES: Readonly<Record<string, string>> = Object.freeze({
  ORIGIN_DEX: 'origin_dex',
  BRIDGE_IN: 'bridge_in',
  NEAR_SWAP: 'near_swap',
  BRIDGE_OUT: 'bridge_out',
  DEST_DEX: 'dest_dex'
});

const SMART_HUB_ORDER: readonly string[] = ['origin_dex', 'bridge_in', 'near_swap', 'bridge_out', 'dest_dex'];

/** 复合路由 → 逻辑阶段序列（按执行先后，后者依赖前者）。 */
const ROUTE_SEQUENCES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  NEARCOM_CONFIDENTIAL_SWAP: ['origin_deposit'],
  SOL_DEX_TO_CROSS_CHAIN: ['sol_dex_swap', 'sol_bridge_out'],
  CROSS_CHAIN_TO_SOL_DEX: ['origin_deposit', 'sol_dex_swap'],
  CROSS_CHAIN_TO_EVM_DEX: ['origin_deposit', 'evm_dex_swap'],
  EVM_TO_ARC_MAINNET: ['evm_bridge', 'arc_dex_swap'],
  CROSS_CHAIN_TO_ARC_MAINNET: ['origin_deposit', 'base_relay', 'arc_dex_swap'],
  ARC_MAINNET_TO_CROSS_CHAIN: ['arc_dex_swap', 'arc_relay', 'base_1click'],
  NEAR_TO_PRL_REF: ['near_swap', 'prl_bridge'],
  PRL_TO_NEAR_REF: ['origin_deposit', 'prl_swap_usdc'],
  PRL_TO_NEAR_DCL: ['prl_swap_usdc', 'dcl_swap'],
  EXTERNAL_TO_PRL: ['origin_deposit', 'ref_swap', 'prl_bridge']
});

const KIND_BY_COMPOSITE: Readonly<Record<string, string>> = Object.freeze({
  SMART_HUB_ROUTE: 'smart_hub',
  NEARCOM_CONFIDENTIAL_SWAP: 'nearcom_confidential',
  SOL_DEX_TO_CROSS_CHAIN: 'sol_dex_to_cross_chain',
  CROSS_CHAIN_TO_SOL_DEX: 'cross_chain_to_sol_dex',
  CROSS_CHAIN_TO_EVM_DEX: 'cross_chain_to_evm_dex',
  EVM_TO_ARC_MAINNET: 'evm_to_arc_mainnet',
  CROSS_CHAIN_TO_ARC_MAINNET: 'cross_chain_to_arc_mainnet',
  ARC_MAINNET_TO_CROSS_CHAIN: 'arc_mainnet_to_cross_chain',
  NEAR_TO_PRL_REF: 'near_to_prl_ref',
  PRL_TO_NEAR_REF: 'prl_to_near_ref',
  PRL_TO_NEAR_DCL: 'prl_to_near_dcl',
  EXTERNAL_TO_PRL: 'external_to_prl'
});

/** 报价里的一段（智能路由的原始阶段；字段按各阶段类型可选）。 */
export interface SwapQuoteStageLike {
  type?: string;
  [field: string]: unknown;
}

/** 计划函数只读的最小报价形状（`stages` 可缺省，缺省时按复合路由回退）。 */
export interface SwapQuoteLike {
  compositeType?: string;
  stages?: SwapQuoteStageLike[];
  [field: string]: unknown;
}

/** 一个逻辑执行阶段。 */
export interface SwapStage {
  key: string;
  type: string;
  index: number;
  dependsOn: string | null;
  quoteStage?: SwapQuoteStageLike;
}

/** 一次兑换拆出的阶段计划。 */
export interface SwapExecPlan {
  kind: string;
  compositeType: string;
  stages: SwapStage[];
  inTransitAfter: SwapStage | null;
  supported: boolean;
}

/** 执行日志步骤 key 的输入（字符串 key 或带 key/type 的步骤对象）。 */
export interface StageKeyLike {
  key?: string;
  type?: string;
  [field: string]: unknown;
}

/** 执行日志使用的阶段 key 列表。 */
export interface SwapStageKeysPlan {
  kind: string;
  compositeType: string;
  supported: boolean;
  keys: string[];
  source: 'quote' | 'fallback';
  stages: Array<string | StageKeyLike>;
}

/** 源链余额与「发送 + 留存」的守恒结论。 */
export interface StageConservation {
  ok: boolean;
  code: string | null;
  sendRaw: string;
  feeRaw: string;
  retainedRaw: string;
  overspendRaw?: string;
}

/** 阶段实际增量 → 下一段可发送金额。 */
export interface StageSweep {
  ok: boolean;
  code: string | null;
  sendRaw: string;
  expectedRaw: string;
  deltaRaw?: string;
  retainedRaw: string;
  feeRaw?: string;
}

/** PRL 源链后续段分类。 */
export interface PearlOriginFollowUp {
  followUp: boolean;
  nearDcl: boolean;
  nearRef: boolean;
  external: boolean;
  kind: 'none' | 'near_dcl' | 'near_ref' | 'external' | 'unknown';
  destAssetMode: 'prl_near' | 'token';
  recipientMode: 'near' | 'quote';
}

/** 执行日志条目。 */
export interface JournalEntry {
  index: number;
  key: string;
  status: string;
  txHash: string;
  chain: string;
  error: string;
  startedAt: number;
  endedAt: number;
}

/** 执行日志快照（对外只读副本）。 */
export interface JournalSnapshot {
  aborted: { index: number; key: string; error: string } | null;
  nextIndex: number;
  stages: JournalEntry[];
}

/** `mark()` 的元信息。 */
export interface StageMarkMeta {
  txHash?: string;
  chain?: string;
  error?: unknown;
}

/** 带 code 的执行阶段错误（行为与迁移前完全一致：Error + 附加字段）。 */
export interface SwapExecError extends Error {
  code?: string;
  index?: number;
  stageIndex?: number;
  stageKey?: string;
  stageCount?: number;
  expectedIndex?: number;
  status?: string;
  abortedAt?: string;
  stageError?: string;
}

/** 执行日志 API。 */
export interface SwapExecJournal {
  mark: (index: number, status?: string, meta?: StageMarkMeta) => JournalSnapshot;
  fail: (index: number, error: unknown) => JournalSnapshot & { error?: unknown };
  canRun: (index: number) => boolean;
  stageKey: (index: number) => string;
  snapshot: () => JournalSnapshot;
}

function lower(value: unknown): string {
  return String(value === undefined || value === null ? '' : value).toLowerCase();
}

function normalizeType(rawType: unknown): string {
  const key = upperSnake(rawType);
  if (SMART_HUB_STAGE_TYPES[key]) return SMART_HUB_STAGE_TYPES[key];
  const lowered = lower(rawType);
  return SMART_HUB_ORDER.includes(lowered) ? lowered : 'unsupported';
}

function upperSnake(value: unknown): string {
  return String(value === undefined || value === null ? '' : value).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

function linearStages(keys: readonly string[]): SwapStage[] {
  return keys.map((key, index) => ({ key, type: key, index, dependsOn: index === 0 ? null : keys[index - 1] }));
}

/**
 * 把一次兑换拆成有序阶段。
 * 输入：{ quote, stages }（`stages` 供智能路由直接传入，缺省读 quote.stages）
 * 输出：{ kind, compositeType, stages:[{key,type,index,dependsOn}], inTransitAfter, supported }
 * - 未知路由按单段源链转出处理（supported=false，旧层据此走直连 1Click 收口）；
 * - 智能路由阶段顺序固定为 origin_dex → bridge_in → near_swap → bridge_out → dest_dex，
 *   与报价里出现的顺序不一致时直接 `SWAP_STAGE_OUT_OF_ORDER`（在发起任何网络请求前中止）。
 */
export function planSwapExecSequence({ quote = null, stages = null }: { quote?: SwapQuoteLike | null; stages?: SwapQuoteStageLike[] | null } = {}): SwapExecPlan {
  const compositeType = String((quote && quote.compositeType) || '');
  const kind = KIND_BY_COMPOSITE[compositeType] || (compositeType ? 'composite_other' : 'direct_1click');

  if (compositeType === 'SMART_HUB_ROUTE') {
    const quoteStages = quote && Array.isArray(quote.stages) ? quote.stages : [];
    const rawStages = Array.isArray(stages) ? stages : quoteStages;
    if (rawStages.length === 0) {
      const err = new Error('SMART_HUB_ROUTE has no stages') as SwapExecError;
      err.code = 'SWAP_STAGE_UNKNOWN';
      throw err;
    }
    const types = rawStages.map((stage) => normalizeType(stage && stage.type));
    const unsupported = types.findIndex((type) => type === 'unsupported');
    if (unsupported >= 0) {
      const err = new Error(`Unsupported smart route stage ${rawStages[unsupported] && rawStages[unsupported].type}`) as SwapExecError;
      err.code = 'SWAP_STAGE_UNSUPPORTED';
      err.stageIndex = unsupported;
      throw err;
    }
    const ranks = types.map((type) => SMART_HUB_ORDER.indexOf(type));
    for (let i = 1; i < ranks.length; i += 1) {
      if (ranks[i] <= ranks[i - 1]) {
        const err = new Error(`Smart route stages out of order: ${types.join(' -> ')}`) as SwapExecError;
        err.code = 'SWAP_STAGE_OUT_OF_ORDER';
        err.stageIndex = i;
        throw err;
      }
    }
    const list: SwapStage[] = types.map((type, index) => ({
      key: type,
      type,
      index,
      dependsOn: index === 0 ? null : types[index - 1],
      quoteStage: rawStages[index]
    }));
    return {
      kind,
      compositeType,
      stages: list,
      inTransitAfter: list.find((stage) => SWAP_TRANSIT_STAGES.includes(stage.key)) || null,
      supported: true
    };
  }

  const keys = ROUTE_SEQUENCES[compositeType] || ['origin_deposit'];
  const list = linearStages(keys);
  return {
    kind,
    compositeType,
    stages: list,
    inTransitAfter: list.find((stage) => SWAP_TRANSIT_STAGES.includes(stage.key)) || null,
    supported: Boolean(ROUTE_SEQUENCES[compositeType]) || !compositeType
  };
}

/**
 * 执行日志使用的阶段 key 列表（旧分片 advanceStep 的索引口径）。
 * 输入：{ quote, minSteps, fallbackSteps }
 * - 报价给的阶段数 >= 展示步数（minSteps）时，用报价阶段 key（顺序即依赖顺序）；
 * - 不够（智能路由报价阶段被省略/未知路由）时退回展示步（fallbackSteps），
 *   保证日志索引不越界，也不会把计划外的阶段凭空补出来；
 * - 报价阶段未知/顺序错乱由 planSwapExecSequence 抛 SWAP_STAGE_* 错误，这里原样上抛（发网络前中止）。
 */
export function resolveExecStageKeys({ quote = null, minSteps = 0, fallbackSteps = [] }: { quote?: SwapQuoteLike | null; minSteps?: number; fallbackSteps?: Array<string | StageKeyLike> } = {}): SwapStageKeysPlan {
  const plan = planSwapExecSequence({ quote: quote || {} });
  const keys = plan.stages.map((stage) => stage.key);
  const required = Math.max(0, Number(minSteps) || 0);
  const fallback = Array.isArray(fallbackSteps) ? fallbackSteps.slice() : [];
  const useQuote = keys.length > 0 && keys.length >= required;
  return {
    kind: plan.kind,
    compositeType: plan.compositeType,
    supported: plan.supported,
    keys,
    source: useQuote ? 'quote' : 'fallback',
    stages: useQuote ? keys : fallback
  };
}

/**
 * 源链可用余额拆分：实际可发送量 + 留存（Gas/找零），守恒 `expected = send + retained`。
 * 用于阶段余额增量核对，防止把同一笔增量重复作为下一段输入。
 */
export function reconcileStageConservation({ expectedRaw = '0', sentRaw = '0', feeRaw = '0' }: { expectedRaw?: string | number | bigint; sentRaw?: string | number | bigint; feeRaw?: string | number | bigint } = {}): StageConservation {
  const toBig = (value: string | number | bigint | null | undefined): bigint | null => {
    if (value === null || value === undefined || value === '') return null;
    try {
      const big = BigInt(typeof value === 'bigint' ? value : String(value));
      return big < 0n ? null : big;
    } catch (err) {
      return null;
    }
  };
  const expected = toBig(expectedRaw);
  const sent = toBig(sentRaw);
  const fee = toBig(feeRaw);
  if (expected === null || sent === null || fee === null) {
    return { ok: false, code: 'SWAP_AMOUNT_INVALID', sendRaw: '0', feeRaw: '0', retainedRaw: '0' };
  }
  const total = sent + fee;
  if (total > expected) {
    return {
      ok: false,
      code: 'SWAP_AMOUNT_OVERSPEND',
      sendRaw: sent.toString(),
      feeRaw: fee.toString(),
      retainedRaw: '0',
      overspendRaw: (total - expected).toString()
    };
  }
  return {
    ok: true,
    code: null,
    sendRaw: sent.toString(),
    feeRaw: fee.toString(),
    retainedRaw: (expected - total).toString(),
    overspendRaw: '0'
  };
}

/**
 * 阶段实际增量 → 下一段可发送金额。
 * 输入：{ preRaw, postRaw, expectedRaw, feeRaw }
 * - pre 为 null（阶段性快照缺失）时按 expected 全额发送；
 * - 增量不超过 expected；超出部分留在账户，不重复发送；
 * - 增量必须与「发送 + 留存」守恒，否则判失败（不静默放行）。
 */
export function planStageSweep({ preRaw = null, postRaw = null, expectedRaw = '0', feeRaw = '0' }: { preRaw?: string | number | bigint | null; postRaw?: string | number | bigint | null; expectedRaw?: string | number | bigint; feeRaw?: string | number | bigint } = {}): StageSweep {
  const toBig = (value: string | number | bigint | null | undefined): bigint | null => {
    if (value === null || value === undefined || value === '') return null;
    try {
      const big = BigInt(typeof value === 'bigint' ? value : String(value));
      return big < 0n ? null : big;
    } catch (err) {
      return null;
    }
  };
  const expected = toBig(expectedRaw);
  const fee = toBig(feeRaw || '0');
  const pre = preRaw === null || preRaw === undefined || preRaw === '' ? null : toBig(preRaw);
  const post = postRaw === null || postRaw === undefined || postRaw === '' ? null : toBig(postRaw);
  if (expected === null || fee === null || (preRaw !== null && preRaw !== undefined && preRaw !== '' && pre === null) || (postRaw !== null && postRaw !== undefined && postRaw !== '' && post === null)) {
    return { ok: false, code: 'SWAP_AMOUNT_INVALID', sendRaw: '0', expectedRaw: '0', retainedRaw: '0' };
  }
  let delta = expected;
  if (pre !== null) {
    delta = post !== null && post > pre ? post - pre : 0n;
    if (delta <= 0n) {
      return { ok: false, code: 'SWAP_STAGE_BALANCE_UNCHANGED', sendRaw: '0', expectedRaw: expected.toString(), retainedRaw: expected.toString() };
    }
  }
  const sendRaw = delta > expected ? expected : delta;
  const retainedRaw = expected - sendRaw;
  const conservation = reconcileStageConservation({ expectedRaw: expected.toString(), sentRaw: sendRaw.toString(), feeRaw: retainedRaw.toString() });
  if (!conservation.ok) {
    return { ok: false, code: conservation.code, sendRaw: '0', expectedRaw: expected.toString(), retainedRaw: retainedRaw.toString() };
  }
  return {
    ok: true,
    code: null,
    sendRaw: sendRaw.toString(),
    expectedRaw: expected.toString(),
    deltaRaw: delta.toString(),
    retainedRaw: retainedRaw.toString(),
    feeRaw: fee.toString()
  };
}

/* ==================== PRL 源链后续段分类（121/122 共用口径） ==================== */

/**
 * PRL 源链后续段分类（PRL 在 NEAR → 目标链）。
 * - 直连 1Click 报价不走本分支（isDirect1Click → kind 'none'）；
 * - 目标为 QTC 资产 → near_dcl（Ref 换 USDC 后再 DCL 换 QTC）；
 * - 目标为其他 NEAR NEP-141（非 PRL、非 QTC）→ near_ref；
 * - 目标为非 NEAR 链 → external；其余（同链 PRL 等）→ unknown / none。
 */
export function classifyPearlOriginFollowUp({
  originIsPrl = false,
  destIsPrl = false,
  fromBlockchain = '',
  toBlockchain = '',
  toAssetId = '',
  toContractAddress = '',
  qtcNearAssetId = '',
  prlNearContract = '',
  isDirect1Click = false
}: {
  originIsPrl?: boolean;
  destIsPrl?: boolean;
  fromBlockchain?: string;
  toBlockchain?: string;
  toAssetId?: string;
  toContractAddress?: string;
  qtcNearAssetId?: string;
  prlNearContract?: string;
  isDirect1Click?: boolean;
} = {}): PearlOriginFollowUp {
  const toChain = String(toBlockchain || '').toLowerCase();
  const toAsset = String(toAssetId || '');
  const toContract = String(toContractAddress || '');
  const followUp = Boolean(originIsPrl) && !destIsPrl
    && String(fromBlockchain || '').toLowerCase() === 'prl' && !isDirect1Click;
  const nearDcl = followUp && toChain === 'near' && toAsset === String(qtcNearAssetId || '');
  const nearRef = followUp && toChain === 'near' && Boolean(toContract)
    && toContract !== String(prlNearContract || '') && !nearDcl;
  const external = followUp && toChain !== 'near';
  const kind = !followUp ? 'none' : nearDcl ? 'near_dcl' : nearRef ? 'near_ref' : external ? 'external' : 'unknown';
  return {
    followUp,
    nearDcl,
    nearRef,
    external,
    kind,
    // PRL 后续段统一先收到 NEAR 上的 PRL，并用本人 NEAR 账户做中转收款人。
    destAssetMode: followUp ? 'prl_near' : 'token',
    recipientMode: followUp ? 'near' : 'quote'
  };
}

function stageError(code: string, message: string, extra: Record<string, unknown> = {}): SwapExecError {
  const err = new Error(message) as SwapExecError;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/**
 * 执行日志（每笔兑换一份）：记录阶段状态，拒绝已完成阶段重放、跳段、以及中止后继续。
 * - mark(index, 'active' | 'done')：必须按顺序推进；已完成阶段再标记 → SWAP_STAGE_REPLAY；
 * - mark(index, 'error') / fail(index, reason)：写入失败并永久中止本笔（后续阶段 → SWAP_STAGE_BLOCKED_AFTER_ABORT）；
 * - 未知索引 → SWAP_STAGE_UNKNOWN（包含 plan 与 stepper 步数不一致的情况）。
 */
export function createSwapExecJournal({ stages = [], minStages = 0, now = () => Date.now() }: { stages?: Array<string | StageKeyLike>; minStages?: number; now?: () => number } = {}): SwapExecJournal {
  const list = Array.isArray(stages) ? stages.slice() : [];
  // 旧 stepper 允许预留步（UI 步数与实际执行索引可能不同），补足空位只为顺序判定，不产生真实阶段。
  while (list.length < minStages) list.push(`stage_${list.length}`);
  const entries: JournalEntry[] = list.map((stage, index) => ({
    index,
    key: typeof stage === 'string' ? stage : String((stage && (stage.key || stage.type)) || `stage_${index}`),
    status: 'pending',
    txHash: '',
    chain: '',
    error: '',
    startedAt: 0,
    endedAt: 0
  }));
  let aborted: JournalEntry | null = null;

  const snapshot = (): JournalSnapshot => ({
    aborted: aborted ? { index: aborted.index, key: aborted.key, error: aborted.error } : null,
    nextIndex: entries.findIndex((entry) => entry.status !== 'done'),
    stages: entries.map((entry) => ({ ...entry }))
  });

  function ensureIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= entries.length) {
      throw stageError('SWAP_STAGE_UNKNOWN', `Unknown swap stage index ${index}`, { index, stageCount: entries.length });
    }
  }

  function frontier(): number {
    let index = 0;
    while (index < entries.length && entries[index].status === 'done') index += 1;
    return index;
  }

  function mark(index: number, status: string = SWAP_STAGE_STATUS.ACTIVE, meta: StageMarkMeta = {}): JournalSnapshot {
    ensureIndex(index);
    const normalized = String(status || '').toLowerCase();
    if (!Object.values(SWAP_STAGE_STATUS).includes(normalized)) {
      throw stageError('SWAP_STAGE_BAD_STATUS', `Unknown stage status ${status}`, { index, status });
    }
    const entry = entries[index];
    if (entry.status === 'done') {
      throw stageError('SWAP_STAGE_REPLAY', `Stage ${entry.key} already completed; refusing to replay`, {
        stageKey: entry.key,
        index
      });
    }
    if (aborted) {
      throw stageError('SWAP_STAGE_BLOCKED_AFTER_ABORT', `Stage ${entry.key} blocked: aborted at ${aborted.key}`, {
        stageKey: entry.key,
        index,
        abortedAt: aborted.key
      });
    }
    const next = frontier();
    if (index > next) {
      throw stageError('SWAP_STAGE_OUT_OF_ORDER', `Stage ${entry.key} cannot run before ${entries[next].key}`, {
        stageKey: entry.key,
        index,
        expectedIndex: next
      });
    }
    if (normalized === SWAP_STAGE_STATUS.ERROR) {
      entry.status = 'error';
      entry.error = String((meta && meta.error) || '');
      entry.endedAt = now();
      aborted = entry;
      throw stageError('SWAP_STAGE_FAILED', `Stage ${entry.key} failed: ${entry.error}`, {
        stageKey: entry.key,
        index,
        stageError: entry.error
      });
    }
    if (normalized === SWAP_STAGE_STATUS.ACTIVE) {
      entry.status = 'active';
      if (!entry.startedAt) entry.startedAt = now();
    } else {
      entry.status = 'done';
      if (!entry.startedAt) entry.startedAt = now();
      entry.endedAt = now();
      if (meta && meta.txHash) entry.txHash = String(meta.txHash);
      if (meta && meta.chain) entry.chain = String(meta.chain);
    }
    return snapshot();
  }

  return {
    mark,
    // 失败记录（供 catch 分支调用）：写入 error 并永久中止本笔，不抛错（原始错误由调用方继续抛出）。
    fail(index: number, error: unknown): JournalSnapshot & { error?: unknown } {
      try {
        mark(index, SWAP_STAGE_STATUS.ERROR, { error });
      } catch (err) {
        return { ...snapshot(), error: err };
      }
      return snapshot();
    },
    canRun(index: number): boolean {
      return !aborted && Number.isInteger(index) && index === frontier();
    },
    stageKey(index: number): string {
      return entries[index] ? entries[index].key : '';
    },
    snapshot
  };
}
