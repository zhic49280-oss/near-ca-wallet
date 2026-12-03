// Domain 层 · 启动编排清单与驱动器（纯编排：不碰 DOM、timer、网络、存储、i18n）。
//
// 分工：
// - 步骤顺序与「这一步要不要做」仍由 boot-plan.mjs 决定（表驱动、可断言）；
// - 本模块只补两件事：① 步骤 → 动作名 的清单（保证每一步都有执行器，孤儿/漏项可测）；
//   ② 真正的异步驱动循环（含「render 之后换全套启动标志」的时序），副作用由 UI 注入。
// 旧分片 240-lifecycle 只提供 { 动作名: 实现 } 与标志摊平，不再自己写 while 循环。
import { BOOT_STEPS, nextBootAction } from './boot-plan.ts';

/** boot-plan 返回的下一步动作（本模块附加动作名与 unknown 标记）。 */
export interface BootActionLike {
  step?: string | null;
  done?: boolean;
  abort?: boolean;
  reason?: string;
}

/** 附带动作名的启动步骤。 */
export interface PlannedBootStep extends BootActionLike {
  action?: string | null;
  unknown?: boolean;
}

/** 启动执行器：动作名 → 实现（由 UI 层注入）。 */
export type BootActionImpl = (context: unknown) => unknown;

/** 启动驱动循环入参（副作用全部由调用方注入）。 */
export interface RunBootSequenceInput {
  plan?: ((progress: { done: string[]; flags: unknown }) => PlannedBootStep) | null;
  flags?: unknown;
  actions?: Record<string, unknown> | null;
  context?: unknown;
  onStep?: ((action: PlannedBootStep) => void) | null;
  flagsAfterStep?: ((step: string, flags: unknown) => unknown) | null;
  warn?: ((...args: unknown[]) => void) | null;
}

/** 启动驱动结果。 */
export interface RunBootSequenceResult {
  steps: string[];
  done: string[];
  abort: boolean;
  reason: string;
}

/** 步骤 → 动作名（动作名即 UI 层注入的执行器键）。顺序与 BOOT_STEPS 一致，缺失项由 bootRegisterGaps 暴露。 */
export const BOOT_ACTION_BY_STEP: Readonly<Record<string, string>> = Object.freeze({
  vault_bootstrap: 'ensureWalletVault',
  state_init: 'initState',
  load_error_toast: 'showLoadErrorNotice',
  perp_prefs: 'loadPerpIntervalPrefs',
  delegated_events: 'bindDelegatedEvents',
  pull_to_refresh: 'initHomePullToRefresh',
  security_lifecycle: 'initAppSecurityLifecycle',
  foreground_resume: 'initForegroundResumeSync',
  lang_bind: 'bindLanguageRender',
  render: 'renderAll',
  apply_secrets: 'applyVaultSecrets',
  engage_lock: 'engageAppLock',
  clear_lock: 'clearAppLock',
  network_refresh: 'refreshAllBalances',
  perp_prefetch: 'prefetchPerpData',
  swap_order_card: 'renderSwapOrderCard',
  swap_order_polling: 'startOrderStatusPolling',
  auto_sync: 'startAutoPriceAndBalanceSync',
  wc_connect: 'connectWalletRelay',
  service_worker_register: 'registerServiceWorker',
  service_worker_unregister: 'unregisterServiceWorker'
});

export const BOOT_STEP_ORDER = Object.freeze(BOOT_STEPS.map((entry) => entry.step));

export const BOOT_ACTION_NAMES = Object.freeze(Object.values(BOOT_ACTION_BY_STEP));

/** 下一步：在 boot-plan 的判定上附带动作名；未知步骤显式标 unknown（调用方必须告警，不得静默跳过）。 */
export function planBootStep(progress: { done?: unknown; flags?: unknown } | null = null): PlannedBootStep {
  const action = nextBootAction(progress);
  if (!action || !action.step) return { ...action, action: null, unknown: false };
  const name = BOOT_ACTION_BY_STEP[action.step];
  return { ...action, action: name || null, unknown: !name };
}

/** 执行器缺口（测试与启动自检用）：返回清单里没有实现的动作名。 */
export function bootRegisterGaps(register: Record<string, unknown> = {}): string[] {
  return BOOT_ACTION_NAMES.filter((name) => typeof (register && register[name]) !== 'function');
}

/**
 * 启动驱动循环：
 * - 每步执行前记录步骤名（先记录再执行，与旧实现一致，失败也能看出停在哪一步）；
 * - 异步执行器（vault 初始化）await 后才进入下一步，避免插入额外微任务改变顺序；
 * - flagsAfterStep 只在指定步骤（旧实现是 render）返回新标志时替换，其余步骤沿用旧标志。
 */
export async function runBootSequence({
  plan = planBootStep,
  flags,
  actions = {},
  context,
  onStep,
  flagsAfterStep,
  warn
}: RunBootSequenceInput = {}): Promise<RunBootSequenceResult> {
  const done: string[] = [];
  const steps: string[] = [];
  let currentFlags = flags;
  if (typeof plan !== 'function') return { steps, done, abort: true, reason: 'no_plan' };
  for (;;) {
    const next = plan({ done: done.slice(), flags: currentFlags });
    if (!next || next.done === true || next.abort === true || !next.step) break;
    const impl = actions ? actions[next.action as string] : null;
    steps.push(next.step);
    if (typeof impl !== 'function') {
      const emit = typeof warn === 'function' ? warn : console.warn;
      emit('[boot] unknown boot step skipped:', next.step, next.action);
    } else {
      if (typeof onStep === 'function') onStep(next);
      const pending = (impl as BootActionImpl)(context);
      if (pending && typeof (pending as { then?: unknown }).then === 'function') await pending;
    }
    done.push(next.step);
    if (typeof flagsAfterStep === 'function') {
      const nextFlags = flagsAfterStep(next.step, currentFlags);
      if (nextFlags && typeof nextFlags === 'object') currentFlags = nextFlags;
    }
  }
  return { steps, done, abort: false, reason: 'complete' };
}
