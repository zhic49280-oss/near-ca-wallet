// Domain 层 · Swap 多段订单「后续交付（Stage 2/3）」的动作描述符表（纯函数，零 DOM / 零请求）。
// 依赖规则：不读 DOM / 不读全局状态 / 不发请求 / 不接触私钥；链上命名空间只做「能力探测（typeof）」，
// 真正调用一律由旧层按描述符的 `calls` 执行（`source: contracts|intents|legacy`）。
// 步骤表按旧层 if-chain 优先级拼接：NEAR 侧 5 步 + 跨链侧 5 步；金额/取额/Gas/文案在 Domain，
// 读链、签名、广播、落盘与轮询节奏留在旧层。
import { SWAP_FOLLOWUP_NEAR_STEPS } from './followup-steps-near.ts';
import { SWAP_FOLLOWUP_CHAIN_STEPS } from './followup-steps-chain.ts';

/** 步骤表的公共读取面（两条链的步骤各自带更细的类型，这里只做统一调度所需的最小形状）。 */
interface FollowUpStepLike {
  key: string;
  chain: string;
  needsEthers?: boolean;
  can?: (ctx: { order: FollowUpOrderLike | null; deps: Record<string, unknown> }) => boolean;
  reads?: (ctx: { order: FollowUpOrderLike | null; wallet: unknown; site: Record<string, unknown>; reads: Record<string, unknown>; deps: Record<string, unknown> }) => unknown[] | null | undefined;
  resolve?: (ctx: { order: FollowUpOrderLike | null; wallet: unknown; site: Record<string, unknown>; reads: Record<string, unknown>; deps: Record<string, unknown> }) => unknown;
}

/** 订单（本模块只按步骤 key 取待办字段）。 */
interface FollowUpOrderLike {
  followUpExecuted?: boolean;
  [field: string]: unknown;
}

/** 步骤表：顺序即优先级（与迁移前旧层 if-chain 一致）。 */
export const SWAP_FOLLOWUP_ACTIONS: FollowUpStepLike[] = [
  ...(SWAP_FOLLOWUP_NEAR_STEPS as unknown as FollowUpStepLike[]),
  ...(SWAP_FOLLOWUP_CHAIN_STEPS as unknown as FollowUpStepLike[])
];

const STEP_BY_KEY = new Map(SWAP_FOLLOWUP_ACTIONS.map((step) => [step.key, step]));

/**
 * 选出本轮要执行的后续交付步骤（按表顺序 = 旧层 if-chain 优先级）。
 * - 已 `followUpExecuted` 或没有任何待办 → null；
 * - `exclude` 里的键会被跳过（某步骤缺地址/金额为 0 时由调用方排除后重选，保持旧层「继续往后看」的语义）；
 * - `can` 只做 typeof 能力探测，零网络、零副作用。
 */
export function planSwapFollowUpStep({ order = null, deps = null, exclude = [] }: { order?: FollowUpOrderLike | null; deps?: Record<string, unknown> | null; exclude?: unknown[] } = {}): { key: string; chain: string; needsEthers: boolean } | null {
  if (!order || typeof order !== 'object' || order.followUpExecuted) return null;
  const skipped = new Set(Array.isArray(exclude) ? exclude : []);
  const ctx = { order, deps: deps || {} };
  for (const step of SWAP_FOLLOWUP_ACTIONS) {
    if (skipped.has(step.key) || !order[step.key]) continue;
    if (typeof step.can === 'function' && !step.can(ctx)) continue;
    return { key: step.key, chain: step.chain, needsEthers: Boolean(step.needsEthers) };
  }
  return null;
}

/** 步骤的读前准备清单（纯声明）：旧层按 kind 抓数；第二遍拿到的 reads 会让 Domain 追加条件读（如实时 Gas / ATA）。 */
export function planSwapFollowUpReads({ key = '', order = null, wallet = null, site = null, reads = {}, deps = null }: { key?: string; order?: FollowUpOrderLike | null; wallet?: unknown; site?: Record<string, unknown> | null; reads?: Record<string, unknown> | null; deps?: Record<string, unknown> | null } = {}): unknown[] {
  const step = STEP_BY_KEY.get(key);
  if (!step || typeof step.reads !== 'function') return [];
  return step.reads({ order, wallet, site: site || {}, reads: reads || {}, deps: deps || {} }) || [];
}

/**
 * 生成动作描述符：`{ chain, needsEthers, calls[], patch, remove, toast, toastTx, startPolling, next, skipPersist }`。
 * - `skip` 表示本步骤当前不可执行（缺地址/金额为 0），调用方排除后重选下一步；
 * - 金额与到账判定不满足时**抛错**（fail-closed，绝不拿猜出来的金额下单）。
 */
export function resolveSwapFollowUpAction({ key = '', order = null, wallet = null, site = null, reads = {}, deps = null }: { key?: string; order?: FollowUpOrderLike | null; wallet?: unknown; site?: Record<string, unknown> | null; reads?: Record<string, unknown> | null; deps?: Record<string, unknown> | null } = {}): unknown {
  const step = STEP_BY_KEY.get(key);
  if (!step) return null;
  return step.resolve!({ order, wallet, site: site || {}, reads: reads || {}, deps: deps || {} }) || null;
}

// 只显式转出与后续交付相关的名字，避免把 shared 里的通用小工具污染 Domain 出口/浏览器桥。
export { resolveSwapFollowUpArrivalDelta, SWAP_FOLLOWUP_EVM_GAS_EXTRA } from './followup-shared.ts';
