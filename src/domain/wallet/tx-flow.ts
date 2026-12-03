// Domain 层 · 交易流程弹窗（预览 / 步骤条）的纯状态机与展示数值整形。
//
// 依赖规则：不 import UI / Chains / Infra，不碰 DOM，不读 state 全局；i18n、短地址、explorer 链接
// 全部由调用方注入。DOM（`#sheet-tx-flow` 的 class/结构）留在旧层，本模块只给出「该显示什么」。

/** 弹窗模式：关闭 / 预览确认 / 执行中步骤条 / 步骤条终态。 */
export const TX_FLOW_MODES = Object.freeze({
  CLOSED: 'closed',
  PREVIEW: 'preview',
  STEPPER: 'stepper',
  STEPPER_FINISHED: 'stepper_finished'
});

/** 步骤条允许的状态（与 src/app/components/TxFlowModals.jsx 的渲染分支一一对应）。 */
export const TX_FLOW_STEP_STATUSES: readonly string[] = Object.freeze(['pending', 'active', 'auth', 'arriving', 'done', 'error']);

/** 链键 → 展示名（唯一一份；旧分片不再自建映射）。 */
export const TX_FLOW_CHAIN_NAMES: Readonly<Record<string, string>> = Object.freeze({
  near: 'NEAR',
  sol: 'Solana',
  eth: 'Ethereum',
  base: 'Base',
  arb: 'Arbitrum',
  op: 'Optimism',
  pol: 'Polygon',
  avax: 'Avalanche',
  bsc: 'BNB Chain',
  btc: 'Bitcoin',
  prl: 'Pearl',
  arc: 'Arc',
  hood: 'Robinhood Chain',
  hype: 'Hyperliquid'
});

/** 弹窗状态（只有模式；其余字段由调用方持有）。 */
export interface TxFlowState {
  mode: string;
  [key: string]: unknown;
}

/** 步骤条条目（纯展示字段）。 */
export interface TxFlowStep {
  title: string;
  desc: string;
  chain: string;
  status: string;
  txHash: string;
  explorerUrl: string;
  error: string;
}

/** 步骤条内部状态（纯数据，不含 DOM 句柄/定时器）。 */
export interface TxFlowStepperState {
  title: string;
  steps: TxFlowStep[];
  finished: boolean;
  ok: boolean;
  summary: string;
  resumable: boolean;
  inTransit: boolean;
  doneTitle: string;
}

/** 带稳定 code 的迁移错误（旧实现直接给 Error 挂字段，类型上用该形状描述）。 */
interface TxFlowCodedError extends Error {
  code?: string;
  from?: unknown;
  action?: unknown;
  status?: unknown;
}

/** 已知链给展示名，未知链退回大写原样（空 → `--`），绝不猜链名。 */
export function resolveTxFlowChainName(chainKey: unknown): string {
  const k = String(chainKey || '').toLowerCase();
  return TX_FLOW_CHAIN_NAMES[k] || String(chainKey || '').toUpperCase() || '--';
}

/** 预览弹窗的 USD 文案：非正数/非有限值返回空串（不显示假金额）。 */
export function formatTxFlowUsd(val: unknown): string {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `≈ $${n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;
}

/** 预览弹窗的金额文案：非正数/非有限值返回 `--`。 */
export function formatTxFlowNum(val: unknown, maxDec: number = 6): string {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 1000) return n.toFixed(2);
  if (n >= 1) return Number(n.toFixed(Math.min(4, maxDec))).toString();
  return Number(n.toFixed(maxDec)).toString();
}

/** 初始弹窗状态。 */
export function createTxFlowState(): TxFlowState {
  return { mode: TX_FLOW_MODES.CLOSED };
}

function txFlowTransitionError(from: unknown, action: unknown): TxFlowCodedError {
  const err = new Error(`Illegal tx-flow transition: ${from} -> ${action}`) as TxFlowCodedError;
  err.code = 'TX_FLOW_ILLEGAL_TRANSITION';
  err.from = from;
  err.action = action;
  return err;
}

const TX_FLOW_ACTIONS = Object.freeze({
  OPEN_PREVIEW: 'open_preview',
  START_STEPPER: 'start_stepper',
  FINISH_STEPPER: 'finish_stepper',
  CLOSE: 'close'
});

// 每种动作允许的起始模式。拒绝的三种情形都是真实风险：
// - 执行中又开预览/再开一个步骤条 → 会把正在跑的交易弹窗顶掉（用户在签名中途看到别的交易）；
// - 已关闭后又收到 finish → 已被用户关掉的弹窗被异步结果重新顶开。
const TX_FLOW_ALLOWED: Readonly<Record<string, readonly string[]>> = Object.freeze({
  [TX_FLOW_ACTIONS.OPEN_PREVIEW]: [TX_FLOW_MODES.CLOSED, TX_FLOW_MODES.PREVIEW, TX_FLOW_MODES.STEPPER_FINISHED],
  [TX_FLOW_ACTIONS.START_STEPPER]: [TX_FLOW_MODES.CLOSED, TX_FLOW_MODES.PREVIEW, TX_FLOW_MODES.STEPPER, TX_FLOW_MODES.STEPPER_FINISHED],
  [TX_FLOW_ACTIONS.FINISH_STEPPER]: [TX_FLOW_MODES.STEPPER, TX_FLOW_MODES.STEPPER_FINISHED],
  [TX_FLOW_ACTIONS.CLOSE]: [TX_FLOW_MODES.CLOSED, TX_FLOW_MODES.PREVIEW, TX_FLOW_MODES.STEPPER, TX_FLOW_MODES.STEPPER_FINISHED]
});

const TX_FLOW_TARGET: Readonly<Record<string, string>> = Object.freeze({
  [TX_FLOW_ACTIONS.OPEN_PREVIEW]: TX_FLOW_MODES.PREVIEW,
  [TX_FLOW_ACTIONS.START_STEPPER]: TX_FLOW_MODES.STEPPER,
  [TX_FLOW_ACTIONS.FINISH_STEPPER]: TX_FLOW_MODES.STEPPER_FINISHED,
  [TX_FLOW_ACTIONS.CLOSE]: TX_FLOW_MODES.CLOSED
});

/** 交易进行中（步骤条未结束）时禁止切 Tab / 关弹窗。 */
export function isTxFlowBusy(state: TxFlowState | null | undefined): boolean {
  return Boolean(state && state.mode === TX_FLOW_MODES.STEPPER);
}

/**
 * 纯模式状态机：返回新状态；非法转换抛 `TX_FLOW_ILLEGAL_TRANSITION`（带 from/action，绝不静默放行）。
 */
export function transitionTxFlow(state: TxFlowState | null | undefined, action: unknown): TxFlowState {
  const current = state && typeof state === 'object' ? state : createTxFlowState();
  const from = current.mode;
  const act = String(action || '');
  const allowed = TX_FLOW_ALLOWED[act];
  if (!allowed) throw txFlowTransitionError(String(from), act);
  if (!allowed.includes(from)) throw txFlowTransitionError(String(from), act);
  return { mode: TX_FLOW_TARGET[act] };
}

/** 步骤条目归一：只保留展示字段，status 缺省 `pending`。 */
export function normalizeTxFlowSteps(steps: unknown): TxFlowStep[] {
  const list = Array.isArray(steps) ? steps : [];
  return list.map((s) => ({
    title: (s && s.title) || '',
    desc: (s && s.desc) || '',
    chain: (s && s.chain) || '',
    status: (s && s.status) || 'pending',
    txHash: (s && s.txHash) || '',
    explorerUrl: (s && s.explorerUrl) || '',
    error: (s && s.error) || ''
  }));
}

/** 步骤条内部状态（纯数据，不含 DOM 句柄/定时器）。 */
export function createTxFlowStepperState({ title = '', steps = [] }: { title?: unknown; steps?: unknown } = {}): TxFlowStepperState {
  return {
    title: (title || '') as string,
    steps: normalizeTxFlowSteps(steps),
    finished: false,
    ok: false,
    summary: '',
    resumable: false,
    inTransit: false,
    doneTitle: ''
  };
}

function stepError(code: string, details?: Record<string, unknown>): TxFlowCodedError {
  const err = new Error(code) as TxFlowCodedError;
  err.code = code;
  Object.assign(err, details || {});
  return err;
}

/**
 * 步骤更新（纯函数，返回新状态）：越界索引按旧行为静默忽略（返回原状态），
 * 未知 status 与终态后的更新 fail-closed 抛错，避免「交易已完成又退回处理中」。
 * `explorerUrl` 缺省时用注入的 `getExplorerUrl(chain, hash)` 生成。
 */
export function applyTxFlowStepUpdate(
  state: TxFlowStepperState | null | undefined,
  index: unknown,
  status: unknown,
  opts: Record<string, unknown> = {},
  deps: { getExplorerUrl?: unknown } = {}
): TxFlowStepperState {
  const current = state && typeof state === 'object' ? state : createTxFlowStepperState();
  if (current.finished) throw stepError('TX_FLOW_STEP_AFTER_FINISH');
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 0 || idx >= current.steps.length) return current;
  const nextStatus = status || current.steps[idx].status;
  if (!TX_FLOW_STEP_STATUSES.includes(nextStatus as string)) {
    throw stepError('TX_FLOW_STEP_STATUS_UNKNOWN', { status: String(nextStatus) });
  }
  const step: TxFlowStep = { ...current.steps[idx], status: nextStatus as string };
  const o = opts && typeof opts === 'object' ? opts : {};
  if (o.desc !== undefined) step.desc = String(o.desc || '');
  if (o.txHash) {
    step.txHash = String(o.txHash);
    const chainKey = o.chain || step.chain;
    if (o.explorerUrl) step.explorerUrl = String(o.explorerUrl);
    else if (chainKey && typeof deps.getExplorerUrl === 'function') {
      step.explorerUrl = (deps.getExplorerUrl as (chain: unknown, hash: string) => string)(chainKey, step.txHash) || '';
    }
  }
  if (o.error) step.error = String(o.error);
  const steps = current.steps.slice();
  steps[idx] = step;
  return { ...current, steps };
}

/** 收尾（纯函数，返回新状态）：`finish(ok, text)` 或 `finish(ok, { text, resumable, inTransit, doneTitle })`。 */
export function applyTxFlowFinish(
  state: TxFlowStepperState | null | undefined,
  ok: unknown,
  summaryOrOpts: string | Record<string, unknown> = ''
): TxFlowStepperState {
  const current = state && typeof state === 'object' ? state : createTxFlowStepperState();
  const base: TxFlowStepperState = { ...current, finished: true, ok: Boolean(ok) };
  if (summaryOrOpts && typeof summaryOrOpts === 'object') {
    return {
      ...base,
      summary: String(summaryOrOpts.text || ''),
      resumable: Boolean(summaryOrOpts.resumable),
      inTransit: Boolean(summaryOrOpts.inTransit),
      doneTitle: summaryOrOpts.doneTitle ? String(summaryOrOpts.doneTitle) : ''
    };
  }
  return { ...base, summary: String(summaryOrOpts || ''), resumable: false, inTransit: false, doneTitle: '' };
}

/** 交给 `fw.mountTxFlowModal(sheet, { mode:'stepper', stepper })` 的视图模型（步骤深拷贝，外部改动不回写）。 */
export function buildTxFlowStepperView(state: TxFlowStepperState | null | undefined): TxFlowStepperState {
  const s = state && typeof state === 'object' ? state : createTxFlowStepperState();
  return {
    title: s.title || '',
    steps: (Array.isArray(s.steps) ? s.steps : []).map((x) => ({ ...x })),
    finished: Boolean(s.finished),
    ok: Boolean(s.ok),
    summary: s.summary || '',
    resumable: Boolean(s.resumable),
    inTransit: Boolean(s.inTransit),
    doneTitle: s.doneTitle || ''
  };
}
