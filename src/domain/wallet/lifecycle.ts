// Domain 层 · 钱包生命周期（前后台 / 定时器 / 钱包切换）纯判定
// 依赖规则：不 import UI / Chains / Infra；不碰 DOM、timers、i18n、私钥。
//
// 红线（fail-closed）：输入不完整时一律返回"不恢复 / 不轮询 / 重新验证 / 延迟动作"，
// 绝不返回"允许继续"。这里只做判定，真正的 DOM/timer/网络动作仍由 UI 层执行。

export const WALLET_LIFECYCLE_ERRORS = Object.freeze({
  INVALID_STATE: 'WALLET_LIFECYCLE_INVALID_STATE',
  DOMAIN_UNAVAILABLE: 'WALLET_LIFECYCLE_DOMAIN_UNAVAILABLE'
});

/** 前台恢复被拒绝的原因（稳定码，文案由 UI 层翻译）。 */
export const RESUME_BLOCK_REASONS = Object.freeze({
  OK: 'ok',
  BACKGROUND: 'background',
  LOCKED: 'locked',
  AUTHENTICATING: 'authenticating',
  NO_WALLET: 'no_wallet',
  REVERIFY_REQUIRED: 'reverify_required',
  INVALID_STATE: 'invalid_state'
});

export const VAULT_BOOT_ACTIONS = Object.freeze({
  NONE: 'none',
  ALREADY_INITIALIZED: 'already_initialized',
  MIGRATE_LEGACY: 'migrate_legacy',
  INITIALIZE_FROM_STATE: 'initialize_from_state'
});

/** 终态订单不再轮询（除非还有未完成的后续交付）。 */
export const TERMINAL_SWAP_ORDER_STATUSES = Object.freeze(['SUCCESS', 'COMPLETED', 'REFUNDED', 'FAILED']);

/** 钱包切换时必须清掉的瞬时上下文（顺序即清理顺序）。 */
export const WALLET_SWITCH_CLEANUP = Object.freeze([
  'wcPendingDeepLink',
  'perpRealtimeFeed',
  'orderStatusPolling',
  'perpOneClickPolling',
  'dappSession'
]);

/** 前台恢复判定结果。 */
export interface ForegroundResumeDecision {
  resume: boolean;
  requireReverify: boolean;
  reason: string;
}

/** 启动 secret / 锁判定结果。 */
export interface BootSecretAccessDecision {
  applySecrets: boolean;
  engageLock: boolean;
  clearLock: boolean;
  allowNetwork: boolean;
  reason: string;
}

/** 订单轮询判定结果。 */
export interface SwapOrderPollDecision {
  poll: boolean;
  reason: string;
}

/** 钱包切换清理判定结果。 */
export interface WalletSwitchCleanupPlan {
  switched: boolean;
  requireReverify: boolean;
  blockResume: boolean;
  reloadSecrets: boolean;
  clearSecret: boolean;
  clear: string[];
  reason: string;
}

/** Vault 运行时端口（Infra 注入；Domain 不直接依赖 Infra 实现）。 */
export interface VaultRuntimeLike {
  isInitialized(): boolean;
  migrateFromLegacy(): Promise<{ migrated?: boolean } | null>;
  confirm(): void;
  initializeFromState?(input: { wallets?: unknown; activeWalletId?: unknown }): Promise<unknown>;
}

/** 存储适配器端口（只读 getItem）。 */
export interface LocalStorageAdapterLike {
  getItem(key: string): string | null;
}

/** Infra 端口（组合根注入；Domain 只按接口使用）。 */
export interface VaultInfraLike {
  createVaultRuntime(input: { nativePlugin: unknown; storage: LocalStorageAdapterLike; splitWalletState: (state: unknown) => unknown }): VaultRuntimeLike;
  getNativeVaultPlugin?(): unknown;
  createLocalStorageAdapter(): LocalStorageAdapterLike;
}

/** Vault 引导写入的宿主状态（只声明本模块读写的字段）。 */
export interface VaultStateLike {
  vault?: unknown;
  vaultInitialized?: boolean;
  wallets?: unknown[];
  activeWalletId?: unknown;
  [key: string]: unknown;
}

/** Vault 引导编排结果（稳定 status 供 UI 决定提示）。 */
export interface VaultBootstrapResult {
  status: string;
  reason: string;
}

function isBool(value: unknown): boolean {
  return typeof value === 'boolean';
}

/**
 * 是否允许做前台恢复（余额/行情/订单状态轮询）。
 * 输入：{ hidden, capBackgrounded, locked, authenticating, hasActiveWallet, backgroundedMs, lockTimeoutMs }
 * - 任一字段类型不对 → 不恢复（invalid_state）；
 * - 后台 / 锁定 / 验证中 / 无钱包 → 不恢复；
 * - 后台停留超过锁定阈值 → 不恢复且要求重新验证（锁屏由安全层接管）。
 */
export function decideForegroundResume(input: Record<string, unknown> | null = null): ForegroundResumeDecision {
  if (!input || typeof input !== 'object') {
    return { resume: false, requireReverify: true, reason: RESUME_BLOCK_REASONS.INVALID_STATE };
  }
  const { hidden, capBackgrounded, locked, authenticating, hasActiveWallet } = input;
  if (![hidden, capBackgrounded, locked, authenticating, hasActiveWallet].every(isBool)) {
    return { resume: false, requireReverify: true, reason: RESUME_BLOCK_REASONS.INVALID_STATE };
  }
  if (hidden || capBackgrounded) {
    return { resume: false, requireReverify: false, reason: RESUME_BLOCK_REASONS.BACKGROUND };
  }
  if (locked) return { resume: false, requireReverify: true, reason: RESUME_BLOCK_REASONS.LOCKED };
  if (authenticating) {
    return { resume: false, requireReverify: false, reason: RESUME_BLOCK_REASONS.AUTHENTICATING };
  }
  if (!hasActiveWallet) return { resume: false, requireReverify: false, reason: RESUME_BLOCK_REASONS.NO_WALLET };

  const backgroundedMs = Number(input.backgroundedMs);
  const lockTimeoutMs = Number(input.lockTimeoutMs);
  if (Number.isFinite(backgroundedMs) && backgroundedMs > 0 && Number.isFinite(lockTimeoutMs) && lockTimeoutMs > 0) {
    if (backgroundedMs >= lockTimeoutMs) {
      return { resume: false, requireReverify: true, reason: RESUME_BLOCK_REASONS.REVERIFY_REQUIRED };
    }
  }
  return { resume: true, requireReverify: false, reason: RESUME_BLOCK_REASONS.OK };
}

/**
 * 启动时的 secret / 锁判定。
 * 输入：{ vaultInitialized, vaultAvailable, vaultUnlocked, hasActiveWallet, lockRequired }
 * - 只有 vault 已初始化 + runtime 存在 + 已解锁，才允许把 secret 合回内存；
 * - 有钱包且需要锁、但 secret 不可用 → 上锁（不允许在锁屏外做任何网络同步）。
 */
export function decideBootSecretAccess(input: Record<string, unknown> | null = null): BootSecretAccessDecision {
  const deny = (reason: string) => ({
    applySecrets: false,
    engageLock: true,
    clearLock: false,
    allowNetwork: false,
    reason
  });
  if (!input || typeof input !== 'object') return deny(RESUME_BLOCK_REASONS.INVALID_STATE);
  const { vaultInitialized, vaultAvailable, vaultUnlocked, hasActiveWallet, lockRequired } = input;
  if (![vaultInitialized, vaultAvailable, vaultUnlocked, hasActiveWallet, lockRequired].every(isBool)) {
    return deny(RESUME_BLOCK_REASONS.INVALID_STATE);
  }
  if (!hasActiveWallet) {
    return { applySecrets: false, engageLock: false, clearLock: true, allowNetwork: false, reason: RESUME_BLOCK_REASONS.NO_WALLET };
  }
  const secretsAvailable = vaultInitialized === true && vaultAvailable === true && vaultUnlocked === true;
  if (!secretsAvailable && lockRequired === true) {
    return deny(RESUME_BLOCK_REASONS.LOCKED);
  }
  return {
    applySecrets: secretsAvailable,
    engageLock: false,
    clearLock: true,
    allowNetwork: true,
    reason: RESUME_BLOCK_REASONS.OK
  };
}

/**
 * 订单状态是否还需要轮询。
 * 输入：{ depositAddress, status, pendingFollowUp, followUpFailed }
 * - 没有充值地址 → 不轮询（不是本应用的订单）；
 * - 终态且无未完成后续 → 不轮询；
 * - 状态缺失按"未终态"处理（宁可多查一次，也不假装成功）。
 */
export function shouldPollSwapOrder(input: Record<string, unknown> | null = null): SwapOrderPollDecision {
  if (!input || typeof input !== 'object') return { poll: false, reason: RESUME_BLOCK_REASONS.INVALID_STATE };
  const depositAddress = typeof input.depositAddress === 'string' ? input.depositAddress.trim() : '';
  if (!depositAddress) return { poll: false, reason: 'no_deposit_address' };
  if (input.pendingFollowUp !== undefined && !isBool(input.pendingFollowUp)) {
    return { poll: false, reason: RESUME_BLOCK_REASONS.INVALID_STATE };
  }
  const pendingFollowUp = input.pendingFollowUp === true && input.followUpFailed !== true;
  const status = String(input.status || '').toUpperCase();
  const terminal = TERMINAL_SWAP_ORDER_STATUSES.includes(status);
  if (terminal && !pendingFollowUp) return { poll: false, reason: 'terminal' };
  return { poll: true, reason: pendingFollowUp ? 'pending_follow_up' : 'in_flight' };
}

/**
 * Service Worker 更新时是否必须推迟重载（有输入 / 在途交易 / 锁屏 / 弹窗中一律推迟）。
 * 输入：{ onboarding, pendingSeed, locked, authenticating, sheetOpen, swapExecuting, perpSubmitting }
 * 任一标志非 boolean → 推迟（fail-closed：宁可等下次启动）。
 */
export function shouldDeferServiceWorkerReload(input: Record<string, unknown> | null = null): { defer: boolean; reason: string } {
  const defer = (reason: string) => ({ defer: true, reason });
  if (!input || typeof input !== 'object') return defer(RESUME_BLOCK_REASONS.INVALID_STATE);
  const flags = ['onboarding', 'pendingSeed', 'locked', 'authenticating', 'sheetOpen', 'swapExecuting', 'perpSubmitting'];
  for (const key of flags) {
    if (!isBool(input[key])) return defer(RESUME_BLOCK_REASONS.INVALID_STATE);
    if (input[key] === true) return defer(key);
  }
  return { defer: false, reason: RESUME_BLOCK_REASONS.OK };
}

/**
 * 是否允许建/迁移 vault（产品取舍：无原生插件且未显式开 dev 时浏览器仍用旧明文）。
 * 输入：{ hasNativePlugin, devEnabled }
 */
export function decideVaultBootstrap(input: Record<string, unknown> | null = null): { enabled: boolean; reason: string } {
  const none = (reason: string) => ({ enabled: false, reason });
  if (!input || typeof input !== 'object') return none(RESUME_BLOCK_REASONS.INVALID_STATE);
  if (!isBool(input.hasNativePlugin) || !isBool(input.devEnabled)) return none(RESUME_BLOCK_REASONS.INVALID_STATE);
  if (!input.hasNativePlugin && !input.devEnabled) return none('vault_unavailable');
  return { enabled: true, reason: RESUME_BLOCK_REASONS.OK };
}

/**
 * 运行期未初始化时要做什么：先迁移旧明文，再按内存钱包初始化。
 * 输入：{ runtimeInitialized, hasLegacyBlob, walletCount }
 * - 已经初始化 → 什么都不做（不能因为内存里还没加载钱包就重跑初始化）；
 * - 输入不完整 → NONE（fail-closed，不猜）。
 */
export function decideVaultInitialization(input: Record<string, unknown> | null = null): { action: string; reason: string } {
  const none = (reason: string) => ({ action: VAULT_BOOT_ACTIONS.NONE, reason });
  if (!input || typeof input !== 'object') return none(RESUME_BLOCK_REASONS.INVALID_STATE);
  if (!isBool(input.runtimeInitialized) || !isBool(input.hasLegacyBlob)) {
    return none(RESUME_BLOCK_REASONS.INVALID_STATE);
  }
  if (input.runtimeInitialized === true) return { action: VAULT_BOOT_ACTIONS.ALREADY_INITIALIZED, reason: 'already_initialized' };
  if (input.hasLegacyBlob === true) return { action: VAULT_BOOT_ACTIONS.MIGRATE_LEGACY, reason: 'legacy_blob' };
  const walletCount = Number(input.walletCount);
  if (Number.isInteger(walletCount) && walletCount > 0) {
    return { action: VAULT_BOOT_ACTIONS.INITIALIZE_FROM_STATE, reason: 'wallets_present' };
  }
  return none('nothing_to_initialize');
}

/**
 * 建 / 迁移 vault 的编排（依赖全部注入：infra 适配器、宿主 state、Domain 自己的拆分函数）。
 * 不 import Infra / UI；返回稳定 status 供 UI 决定是否提示，绝不静默吞掉失败。
 */
export async function bootstrapWalletVault({
  infra,
  state,
  splitWalletState,
  devEnabled = false
}: {
  infra?: Partial<VaultInfraLike> | null;
  state?: VaultStateLike | null;
  splitWalletState?: ((input: unknown) => unknown) | null;
  devEnabled?: boolean;
} = {}): Promise<VaultBootstrapResult> {
  if (!infra || typeof infra.createVaultRuntime !== 'function' || typeof splitWalletState !== 'function') {
    return { status: 'skipped', reason: 'infra_unavailable' };
  }
  if (!state || typeof state !== 'object') return { status: 'failed', reason: RESUME_BLOCK_REASONS.INVALID_STATE };
  let nativePlugin: unknown = null;
  try {
    nativePlugin = typeof infra.getNativeVaultPlugin === 'function' ? infra.getNativeVaultPlugin() : null;
  } catch (_) {
    nativePlugin = null;
  }
  try {
    const storage = infra.createLocalStorageAdapter!();
    const gate = decideVaultBootstrap({ hasNativePlugin: Boolean(nativePlugin), devEnabled: devEnabled === true });
    if (gate.enabled !== true) return { status: 'skipped', reason: gate.reason };
    const runtime = infra.createVaultRuntime({ nativePlugin, storage, splitWalletState });
    state.vault = runtime;
    state.vaultInitialized = Boolean(runtime.isInitialized());
    const action = decideVaultInitialization({
      runtimeInitialized: state.vaultInitialized,
      hasLegacyBlob: Boolean(storage.getItem('near_ca_wallets_v1') || storage.getItem('pearl_user_wallets_v4')),
      walletCount: Array.isArray(state.wallets) ? state.wallets.length : 0
    });
    if (action.action === VAULT_BOOT_ACTIONS.ALREADY_INITIALIZED) {
      return { status: 'ready', reason: action.reason };
    }
    if (action.action === VAULT_BOOT_ACTIONS.MIGRATE_LEGACY) {
      const result = await runtime.migrateFromLegacy();
      if (!result || !result.migrated) return { status: 'ready', reason: 'migration_failed' };
      runtime.confirm();
      state.vaultInitialized = true;
      return { status: 'migrated', reason: action.reason };
    }
    if (action.action !== VAULT_BOOT_ACTIONS.INITIALIZE_FROM_STATE) return { status: 'skipped', reason: action.reason };
    if (typeof runtime.initializeFromState !== 'function') return { status: 'ready', reason: 'init_unavailable' };
    // 新用户 onboarding：没有旧明文，直接以当前状态建 vault（public 落盘，secret 加密）。
    await runtime.initializeFromState({ wallets: state.wallets, activeWalletId: state.activeWalletId });
    state.vaultInitialized = true;
    return { status: 'initialized', reason: action.reason };
  } catch (err) {
    state.vaultInitialized = false;
    return { status: 'failed', reason: ((err && (err as { code?: string }).code) as string) || 'VAULT_BOOTSTRAP_FAILED' };
  }
}

/**
 * 钱包切换清理清单。
 * 输入：{ previousWalletId, nextWalletId, hasVault, vaultUnlocked }
 * - id 不完整（非字符串 / undefined）→ 视为"切换了但来源不明"：要求重新验证 + 阻塞恢复；
 * - 同一钱包 → 不清理、不阻塞；
 * - 真的切换 → 清理瞬时上下文；vault 未解锁时阻塞恢复（不能拿旧 wallet 的 secret 继续跑）。
 */
export function planWalletSwitchCleanup(input: Record<string, unknown> | null = null): WalletSwitchCleanupPlan {
  const unknown = {
    switched: true,
    requireReverify: true,
    blockResume: true,
    reloadSecrets: true,
    clearSecret: false,
    clear: [...WALLET_SWITCH_CLEANUP],
    reason: RESUME_BLOCK_REASONS.INVALID_STATE
  };
  if (!input || typeof input !== 'object') return unknown;
  if (typeof input.previousWalletId !== 'string' || typeof input.nextWalletId !== 'string') return unknown;
  const previous = input.previousWalletId.trim();
  const next = input.nextWalletId.trim();
  if (!previous && !next) {
    return {
      switched: false,
      requireReverify: false,
      blockResume: false,
      reloadSecrets: false,
      clearSecret: false,
      clear: [],
      reason: 'no_wallet'
    };
  }
  if (previous === next) {
    return {
      switched: false,
      requireReverify: false,
      blockResume: false,
      reloadSecrets: false,
      clearSecret: false,
      clear: [],
      reason: RESUME_BLOCK_REASONS.OK
    };
  }
  if (!isBool(input.hasVault) || !isBool(input.vaultUnlocked)) return unknown;
  const needsSecrets = input.hasVault === true && input.vaultUnlocked !== true;
  return {
    switched: true,
    requireReverify: needsSecrets,
    blockResume: needsSecrets,
    reloadSecrets: needsSecrets,
    clearSecret: false,
    clear: [...WALLET_SWITCH_CLEANUP],
    reason: needsSecrets ? RESUME_BLOCK_REASONS.REVERIFY_REQUIRED : 'switched'
  };
}
