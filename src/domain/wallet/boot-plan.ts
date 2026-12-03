// Domain 层 · 启动编排计划（纯函数：给定当前进度与状态标志，返回下一步动作以及是否应中止）。
// 依赖规则：不 import UI / Chains / Infra；不碰 DOM、timers、i18n、私钥、存储。
//
// 设计取舍：
// - 步骤顺序就是旧分片 bootstrapApp 的既有顺序，一个都不能挪（先建 vault、再载状态、再绑事件、
//   再渲染、最后才解锁/联网/注册 SW），这里只把它变成可断言的表；
// - 每个步骤的“要不要做”一律只看显式标志位：标志缺失 / 类型不对就当 false（fail-closed：宁可不联网，
//   也不在状态不明时把 secret 合回内存）；
// - 真正的 DOM / timer / 网络动作仍由 UI 层执行，本模块只回答“下一步是谁”。
import { decideBootSecretAccess, shouldPollSwapOrder, RESUME_BLOCK_REASONS } from './lifecycle.ts';

/** 启动标志（静态半边 + 动态半边；未声明键按 fail-closed 读取）。 */
export interface BootFlags {
  serviceWorker: string;
  hasWcSessions: boolean;
  applySecrets: boolean;
  engageLock: boolean;
  clearLock: boolean;
  allowNetwork: boolean;
  hasActiveOrder: boolean;
  pollOrder: boolean;
  [key: string]: unknown;
}

/** 下一步动作判定结果。 */
export interface BootAction {
  step: string | null;
  done: boolean;
  abort: boolean;
  reason: string;
}

/** 启动步骤表条目。 */
export interface BootStepDef {
  step: string;
  when: (flags: BootFlags) => boolean;
}

/** 启动驱动结果。 */
export interface BootPlanRunResult {
  steps: string[];
  abort: boolean;
  reason: string;
}

export const BOOT_ABORT_REASONS = Object.freeze({
  OK: 'ok',
  COMPLETE: 'complete',
  ABORTED: 'aborted',
  INVALID_STATE: 'invalid_state'
});

export const SERVICE_WORKER_MODES = Object.freeze({
  REGISTER: 'register',
  UNREGISTER: 'unregister',
  SKIP: 'skip'
});

export const DEEP_LINK_ACTIONS = Object.freeze({
  IGNORE: 'ignore',
  QUEUE: 'queue',
  DISPATCH: 'dispatch'
});

export const LOAD_ERROR_NOTICES = Object.freeze({
  LEGACY_SECRETS: 'legacy_secrets',
  SCAN_INCOMPLETE: 'scan_incomplete'
});

/** 启动步骤表：顺序即执行顺序（与旧分片逐行对应）。 */
export const BOOT_STEPS: readonly BootStepDef[] = Object.freeze<BootStepDef[]>([
  { step: 'vault_bootstrap', when: () => true },
  { step: 'state_init', when: () => true },
  { step: 'load_error_toast', when: () => true },
  { step: 'perp_prefs', when: () => true },
  { step: 'delegated_events', when: () => true },
  { step: 'pull_to_refresh', when: () => true },
  { step: 'security_lifecycle', when: () => true },
  { step: 'foreground_resume', when: () => true },
  { step: 'lang_bind', when: (flags) => flags.langRenderBound !== true },
  { step: 'render', when: () => true },
  { step: 'apply_secrets', when: (flags) => flags.applySecrets === true },
  { step: 'engage_lock', when: (flags) => flags.engageLock === true },
  { step: 'clear_lock', when: (flags) => flags.engageLock !== true && flags.clearLock === true },
  { step: 'network_refresh', when: (flags) => flags.allowNetwork === true },
  { step: 'perp_prefetch', when: (flags) => flags.allowNetwork === true },
  { step: 'swap_order_card', when: (flags) => flags.hasActiveOrder === true },
  { step: 'swap_order_polling', when: (flags) => flags.hasActiveOrder === true && flags.pollOrder === true },
  { step: 'auto_sync', when: () => true },
  { step: 'wc_connect', when: (flags) => flags.hasWcSessions === true },
  { step: 'service_worker_register', when: (flags) => flags.serviceWorker === SERVICE_WORKER_MODES.REGISTER },
  { step: 'service_worker_unregister', when: (flags) => flags.serviceWorker === SERVICE_WORKER_MODES.UNREGISTER }
]);

export const BOOT_STEP_NAMES: readonly string[] = Object.freeze(BOOT_STEPS.map((entry) => entry.step));

/**
 * 启动标志：静态半边（SW 模式 / WC 会话）与动态半边（secret 可用性 / 锁 / 联网 / 在途订单轮询）。
 * 静态半边只看宿主环境，动态半边复用 lifecycle 的纯判定；旧分片只负责把当前 state 摊平成入参。
 */
export function planBootFlags(input: Record<string, unknown> | null = null): BootFlags {
  const flags: BootFlags = { serviceWorker: SERVICE_WORKER_MODES.SKIP, hasWcSessions: false, applySecrets: false, engageLock: false, clearLock: false, allowNetwork: false, hasActiveOrder: false, pollOrder: false };
  if (!input || typeof input !== 'object') return flags;
  const sw = planServiceWorkerMode({ hasServiceWorker: input.hasServiceWorker, protocol: input.protocol, hostname: input.hostname });
  flags.serviceWorker = sw.mode;
  flags.hasWcSessions = input.hasWcSessions === true;
  const access = decideBootSecretAccess({
    vaultInitialized: input.vaultInitialized,
    vaultAvailable: input.vaultAvailable,
    vaultUnlocked: input.vaultUnlocked,
    hasActiveWallet: input.hasActiveWallet,
    lockRequired: input.lockRequired
  });
  flags.applySecrets = access.applySecrets === true;
  flags.engageLock = access.engageLock === true;
  flags.clearLock = access.clearLock === true;
  flags.allowNetwork = access.allowNetwork === true;
  const order = input.activeOrder as { depositAddress?: unknown; status?: unknown; pendingFollowUp?: unknown; followUpFailed?: unknown } | null | undefined;
  flags.hasActiveOrder = Boolean(order && order.depositAddress);
  if (!flags.hasActiveOrder) return flags;
  flags.pollOrder = shouldPollSwapOrder({
    depositAddress: order!.depositAddress,
    status: order!.status,
    pendingFollowUp: order!.pendingFollowUp === true,
    followUpFailed: order!.followUpFailed === true
  }).poll === true;
  return flags;
}

/**
 * 前台恢复的工作清单（顺序即执行顺序）。闸门已经在 lifecycle 判定过，这里只决定“哪些动作、什么顺序”。
 * 输入：{ activeTab, perpSubView, swapPanelMode, pollOrder, hasWcClient, wcSheetOpen, immediateBalanceSync, skipPerpAccountRefresh }
 */
export function planResumeWork(input: Record<string, unknown> | null = null): { steps: string[]; reason: string } {
  const source: Record<string, unknown> = input && typeof input === 'object' ? input : {};
  const steps: string[] = [];
  const tab = String(source.activeTab || '');
  if (tab === 'perp') {
    if (String(source.perpSubView || '') === 'trade') steps.push('perp_live_feed', 'perp_orderbook');
    if (source.skipPerpAccountRefresh !== true) steps.push('perp_account');
  } else if (tab === 'swap' && String(source.swapPanelMode || '') === 'limit') {
    steps.push('limit_orders');
  }
  if (source.pollOrder === true) steps.push('swap_order_refresh');
  steps.push('perp_oneclick_polling');
  if (source.hasWcClient === true || source.wcSheetOpen === true) steps.push('wc_relay');
  steps.push('wc_flush_deeplink');
  if (source.immediateBalanceSync === true) steps.push('balance_sync');
  return { steps, reason: RESUME_BLOCK_REASONS.OK };
}

/**
 * 下一步启动动作。
 * progress: { done: string[], flags: object }
 * 返回 { step, done, abort, reason }：
 * - step 为 null 且 done=true 表示序列结束（reason=complete）；
 * - abort=true 表示中止整个序列（标志非法或调用方显式中止），UI 层不得继续后续步骤。
 */
export function nextBootAction(progress: { done?: unknown; flags?: unknown } | null = null): BootAction {
  const invalid: BootAction = { step: null, done: true, abort: true, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  if (!progress || typeof progress !== 'object') return invalid;
  if (!Array.isArray(progress.done) || progress.done.some((step) => typeof step !== 'string')) return invalid;
  if (!progress.flags || typeof progress.flags !== 'object') return invalid;
  const flags = progress.flags as BootFlags;
  if (flags.abort === true) return { step: null, done: true, abort: true, reason: BOOT_ABORT_REASONS.ABORTED };
  const done = new Set(progress.done);
  for (const entry of BOOT_STEPS) {
    if (done.has(entry.step)) continue;
    if (entry.when(flags) !== true) continue;
    return { step: entry.step, done: false, abort: false, reason: BOOT_ABORT_REASONS.OK };
  }
  return { step: null, done: true, abort: false, reason: BOOT_ABORT_REASONS.COMPLETE };
}

/** 已完成的步骤集合（测试与调试用：把 nextBootAction 反复推进直到结束）。 */
export function runBootPlan(flags: unknown = null, limit: number = BOOT_STEPS.length + 1): BootPlanRunResult {
  const steps: string[] = [];
  let progress: { done: string[]; flags: unknown } = { done: [], flags: flags && typeof flags === 'object' ? flags : null };
  if (!progress.flags) return { steps, abort: true, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  for (let i = 0; i < limit; i += 1) {
    const action = nextBootAction(progress);
    if (action.abort === true) return { steps, abort: true, reason: action.reason };
    if (action.step === null) return { steps, abort: false, reason: action.reason };
    steps.push(action.step);
    progress = { done: [...progress.done, action.step], flags: progress.flags };
  }
  return { steps, abort: true, reason: 'plan_not_terminating' };
}

/** 钱包载入失败时该提示哪一条文案（只给稳定分类，文案与 i18n 留在 UI 层）。 */
export function classifyLoadErrorNotice(loadError: { code?: unknown } | null = null): string | null {
  const code = loadError && typeof loadError === 'object' && typeof loadError.code === 'string' ? loadError.code : '';
  if (code === 'WALLET_LEGACY_SECRETS_BLOCKED') return LOAD_ERROR_NOTICES.LEGACY_SECRETS;
  if (code === 'WALLET_SECRET_SCAN_INCOMPLETE' || code === 'WALLET_SECRET_SCAN_UNAVAILABLE') {
    return LOAD_ERROR_NOTICES.SCAN_INCOMPLETE;
  }
  return null;
}

/**
 * Service Worker 启动模式：
 * - 没有 SW API 或不是 http(s)（Capacitor / file://）→ skip；
 * - localhost / 127.0.0.1 → unregister（本地开发不留旧缓存）；
 * - 其余 → register。
 * 输入类型不对一律 skip（fail-closed：宁可不注册 SW）。
 */
export function planServiceWorkerMode(input: Record<string, unknown> | null = null): { mode: string; reason: string } {
  const skip = { mode: SERVICE_WORKER_MODES.SKIP, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  if (!input || typeof input !== 'object') return skip;
  if (typeof input.hasServiceWorker !== 'boolean' || typeof input.protocol !== 'string') return skip;
  if (input.hasServiceWorker !== true) return { mode: SERVICE_WORKER_MODES.SKIP, reason: 'no_service_worker' };
  if (!/^https?:/.test(input.protocol)) return { mode: SERVICE_WORKER_MODES.SKIP, reason: 'unsupported_protocol' };
  const hostname = typeof input.hostname === 'string' ? input.hostname : '';
  if (/^(localhost|127\.0\.0\.1)$/i.test(hostname)) return { mode: SERVICE_WORKER_MODES.UNREGISTER, reason: 'local_dev' };
  return { mode: SERVICE_WORKER_MODES.REGISTER, reason: BOOT_ABORT_REASONS.OK };
}

/** 深链监听是否该绑定：已绑定 / 没有 window / 没有 Capacitor App 插件 → 不绑定。 */
export function planDeepLinkBinding(input: Record<string, unknown> | null = null): { bind: boolean; reason: string } {
  if (!input || typeof input !== 'object') return { bind: false, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  if (typeof input.bound !== 'boolean' || typeof input.hasWindow !== 'boolean' || typeof input.hasCapApp !== 'boolean') {
    return { bind: false, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  }
  if (input.bound === true) return { bind: false, reason: 'already_bound' };
  if (input.hasWindow !== true) return { bind: false, reason: 'no_window' };
  if (input.hasCapApp !== true) return { bind: false, reason: 'no_native_app_plugin' };
  return { bind: true, reason: BOOT_ABORT_REASONS.OK };
}

/**
 * 前后台恢复注册：
 * - 已注册过 → 整段跳过（proceed=false）；
 * - 安全层已经接管生命周期（_appLockState.lifecycleBound）→ 不重复注册监听（bindListeners=false），
 *   但“已注册”标记照旧立起来（与原实现完全一致）。
 */
export function planForegroundResumeBinding(input: Record<string, unknown> | null = null): { proceed: boolean; bindListeners: boolean; reason: string } {
  if (!input || typeof input !== 'object') return { proceed: false, bindListeners: false, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  if (typeof input.bound !== 'boolean' || typeof input.lockStateBound !== 'boolean' || typeof input.hasWindow !== 'boolean') {
    return { proceed: false, bindListeners: false, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  }
  if (input.bound === true) return { proceed: false, bindListeners: false, reason: 'already_bound' };
  if (input.lockStateBound === true) return { proceed: true, bindListeners: false, reason: 'security_owns_lifecycle' };
  if (input.hasWindow !== true) return { proceed: true, bindListeners: false, reason: 'no_window' };
  return { proceed: true, bindListeners: true, reason: BOOT_ABORT_REASONS.OK };
}

/** 委托事件是否该绑定：已绑定或没有 document → 不绑定。 */
export function planDelegatedBinding(input: Record<string, unknown> | null = null): { bind: boolean; reason: string } {
  if (!input || typeof input !== 'object') return { bind: false, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  if (typeof input.bound !== 'boolean' || typeof input.hasDocument !== 'boolean') {
    return { bind: false, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  }
  if (input.bound === true) return { bind: false, reason: 'already_bound' };
  if (input.hasDocument !== true) return { bind: false, reason: 'no_document' };
  return { bind: true, reason: BOOT_ABORT_REASONS.OK };
}

/**
 * 收到的应用链接怎么处理：
 * - 不是 WalletConnect 链接 → ignore；
 * - 锁屏中或还没有钱包 → queue（等解锁/有钱包后再放行）；
 * - 其余 → dispatch。
 */
export function planIncomingAppUrl(input: Record<string, unknown> | null = null): { action: string; reason: string } {
  if (!input || typeof input !== 'object') return { action: DEEP_LINK_ACTIONS.IGNORE, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  if (input.hasUrl !== true || input.hasWcUri !== true) return { action: DEEP_LINK_ACTIONS.IGNORE, reason: 'not_a_wc_url' };
  if (input.locked === true) return { action: DEEP_LINK_ACTIONS.QUEUE, reason: 'locked' };
  if (input.hasActiveWallet !== true) return { action: DEEP_LINK_ACTIONS.QUEUE, reason: 'no_wallet' };
  return { action: DEEP_LINK_ACTIONS.DISPATCH, reason: BOOT_ABORT_REASONS.OK };
}

/** 排队中的深链是否现在放行：没排队 / 仍锁屏 / 仍无钱包 → 不放行。 */
export function planPendingDeepLinkFlush(input: Record<string, unknown> | null = null): { flush: boolean; reason: string } {
  if (!input || typeof input !== 'object') return { flush: false, reason: BOOT_ABORT_REASONS.INVALID_STATE };
  if (input.hasPending !== true) return { flush: false, reason: 'nothing_pending' };
  if (input.locked === true) return { flush: false, reason: 'locked' };
  if (input.hasActiveWallet !== true) return { flush: false, reason: 'no_wallet' };
  return { flush: true, reason: BOOT_ABORT_REASONS.OK };
}
