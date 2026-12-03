// Domain 层 · 应用解锁闸门状态机与敏感操作二次验证判定（全部纯函数）。
// 依赖边界：只依赖同层 ./security-device.ts；不碰 DOM、不碰 infra、不持任何私钥或助记词。
// Vault 解锁后的凭据载荷始终留在调用方（旧分片）与 src/infra/vault 适配器之间，Domain 只处理
// 「是否已解锁」这类 opaque 布尔结论。
//
// 安全红线（AGENTS §9）：验证方式只有设备原生生物识别 / 系统锁屏凭据。本模块不存在、也不允许
// 新增任何应用内 PIN / 独立密码分支；设备未开启系统锁屏时只提示建议开启，然后优雅放行。

import {
  attemptNativeDeviceAuth,
  base64UrlToBytes,
  buildBiometricProfile,
  buildWebAuthnAssertionOptions,
  buildWebAuthnRegistrationOptions,
  bytesToBase64Url,
  classifyAndroidDevice,
  classifyAuthOutcome,
  randomBytes
} from './security-device.ts';
import type { AuthOutcomeClass, BiometricProfile, NativeAuthPluginLike, NativeSecurityInfo } from './security-device.ts';

export {
  attemptNativeDeviceAuth,
  base64UrlToBytes,
  buildBiometricProfile,
  buildWebAuthnAssertionOptions,
  buildWebAuthnRegistrationOptions,
  bytesToBase64Url,
  classifyAndroidDevice,
  classifyAuthOutcome,
  randomBytes
};

/** 后台停留达到该时长后回到前台需重新解锁（与旧实现一致）。 */
const defaultT = (zh: string, en?: string): string => String(zh || en || '');

export const APP_LOCK_TIMEOUT_MS = 60_000;

/** 解锁判定的终态动作：UNLOCK 直接放行；GRACEFUL_PASS 设备无锁屏提示后放行；STAY_LOCKED 保持锁定。 */
export const APP_LOCK_ACTIONS = Object.freeze({
  UNLOCK: 'UNLOCK',
  GRACEFUL_PASS: 'GRACEFUL_PASS',
  STAY_LOCKED: 'STAY_LOCKED'
});

export const APP_LOCK_STATUS = Object.freeze({
  IDLE: 'IDLE',
  UNLOCKED: 'UNLOCKED',
  CANCELLED: 'CANCELLED',
  FAILED: 'FAILED',
  AUTH_UNAVAILABLE: 'AUTH_UNAVAILABLE',
  NO_WALLET: 'NO_WALLET'
});

/** 唯一允许的验证方式。任何新增取值都等于放开非设备原生验证，必须经安全审查。 */
export const AUTH_PROMPT_KINDS = Object.freeze({ DEVICE_NATIVE: 'DEVICE_NATIVE' });

export const SENSITIVE_ACTION_CODES = Object.freeze({
  OK: 'SECURITY_OK',
  LOCKED: 'SECURITY_LOCKED',
  NO_WALLET: 'SECURITY_NO_WALLET',
  AUTH_DENIED: 'SECURITY_AUTH_DENIED'
});

/** 应用锁闸门状态。 */
export interface LockState {
  locked: boolean;
  authenticating: boolean;
  inBackground: boolean;
  backgroundedAt: number;
}

/** 前后台切换要执行的副作用清单（由调用方执行）。 */
export interface LockEffects {
  pauseStreams: boolean;
  setBlur: boolean | null;
  clearLock: boolean;
  reLock: boolean;
  autoPrompt: boolean;
  resumeForeground: boolean;
}

/** 前后台切换判定结果。 */
export interface VisibilityDecision {
  state: LockState;
  effects: LockEffects;
}

/** 解锁判定终态。 */
export interface UnlockDecision {
  action: string;
  status: string;
  hint: boolean;
  reason: string;
}

/** 敏感操作授权计划。 */
export interface SensitiveAuthPlan {
  requiresAuth: boolean;
  blocked: boolean;
  reason: string;
}

export function isWalletBiometricAllowed(wallet: unknown): boolean {
  return Boolean(wallet && (wallet as { biometricEnabled?: unknown }).biometricEnabled !== false);
}

/** 是否应为该钱包启用应用锁：Vault 已初始化 → 必须锁；否则看设备原生能力或已注册的通行密钥。 */
export function shouldEnableAppLock({
  wallet = null,
  vaultActive = false,
  nativePluginAvailable = false,
  hasWebAuthnCredential = false
}: {
  wallet?: unknown;
  vaultActive?: boolean;
  nativePluginAvailable?: boolean;
  hasWebAuthnCredential?: boolean;
} = {}): boolean {
  if (!wallet) return false;
  if (vaultActive) return true;
  if (!isWalletBiometricAllowed(wallet)) return false;
  return Boolean(nativePluginAvailable || hasWebAuthnCredential || (wallet as { webauthnCredentialId?: unknown }).webauthnCredentialId);
}

export function normalizeLockState(state: Record<string, unknown> = {}): LockState {
  return {
    locked: Boolean(state.locked),
    authenticating: Boolean(state.authenticating),
    inBackground: Boolean(state.inBackground),
    backgroundedAt: Number(state.backgroundedAt) || 0
  };
}

/**
 * 前后台切换 → 下一状态 + 副作用清单（纯函数，副作用由调用方执行）。
 * 副作用：pauseStreams 暂停实时流；setBlur true/false 隐私遮罩；clearLock 清除锁定；
 * reLock 重新上锁并自动唤起验证；resumeForeground 回前台补同步。
 */
export function decideVisibilityChange({
  isHidden = false,
  nowMs = 0,
  state = {},
  walletPresent = true,
  appInBackground = false,
  shouldLock = false,
  timeoutMs = APP_LOCK_TIMEOUT_MS
}: {
  isHidden?: boolean;
  nowMs?: unknown;
  state?: Record<string, unknown>;
  walletPresent?: boolean;
  appInBackground?: boolean;
  shouldLock?: boolean;
  timeoutMs?: number;
} = {}): VisibilityDecision {
  const s = normalizeLockState(state);
  const now = Number(nowMs) || 0;
  const idleEffects: LockEffects = {
    pauseStreams: false,
    setBlur: null,
    clearLock: false,
    reLock: false,
    autoPrompt: false,
    resumeForeground: false
  };

  if (!walletPresent) {
    return {
      state: { locked: false, authenticating: false, inBackground: Boolean(isHidden), backgroundedAt: 0 },
      effects: { ...idleEffects, setBlur: false, clearLock: true }
    };
  }

  if (isHidden) {
    const next = { ...s, inBackground: true };
    const effects = { ...idleEffects, pauseStreams: !s.inBackground, setBlur: true };
    if (s.authenticating) return { state: next, effects: { ...effects, setBlur: null } };
    if (!next.backgroundedAt) next.backgroundedAt = now;
    return { state: next, effects };
  }

  // 原生层仍报告在后台（iOS/Android appStateChange 的抖动）：保持原状，不重放同步。
  if (appInBackground) return { state: s, effects: idleEffects };

  const wasInBackground = Boolean(s.inBackground || s.backgroundedAt > 0);
  const leftAt = s.backgroundedAt;
  const next = { ...s, inBackground: false, backgroundedAt: 0 };
  const effects = { ...idleEffects, setBlur: false };
  if (s.authenticating) return { state: next, effects };
  if (!wasInBackground) return { state: next, effects };
  if (leftAt > 0 && (now - leftAt) >= timeoutMs && shouldLock) {
    return { state: next, effects: { ...effects, reLock: true, autoPrompt: true } };
  }
  if (!s.locked) effects.resumeForeground = true;
  return { state: next, effects };
}

/**
 * Vault 解锁失败 → 保持锁定（Vault 已初始化时没有「无锁屏直接放行」的余地），
 * 只有设备能力不可用才额外提示开启系统锁屏，绝不退化成应用内密码输入。
 */
export function evaluateVaultUnlockOutcome({ ok = false, error = null }: { ok?: boolean; error?: unknown } = {}): UnlockDecision {
  if (ok) return { action: APP_LOCK_ACTIONS.UNLOCK, status: APP_LOCK_STATUS.UNLOCKED, hint: false, reason: 'UNLOCKED' };
  const e = (error || {}) as { code?: unknown; message?: unknown };
  const info = classifyAuthOutcome({ code: e.code, message: e.message });
  return {
    action: APP_LOCK_ACTIONS.STAY_LOCKED,
    status: info.unavailable
      ? APP_LOCK_STATUS.AUTH_UNAVAILABLE
      : (info.cancelled ? APP_LOCK_STATUS.CANCELLED : APP_LOCK_STATUS.FAILED),
    hint: info.unavailable,
    reason: info.reason
  };
}

/**
 * 生物识别 / 通行密钥解锁结果 → 终态。
 * 取消、失败保持锁定；设备无锁屏或验证器不可用时提示开启系统锁屏后优雅放行（红线）。
 */
export function evaluateBiometricUnlockOutcome({ walletPresent = true, profileSupported = true, authResult = null }: {
  walletPresent?: boolean;
  profileSupported?: boolean;
  authResult?: unknown;
} = {}): UnlockDecision {
  if (!walletPresent) {
    return { action: APP_LOCK_ACTIONS.UNLOCK, status: APP_LOCK_STATUS.NO_WALLET, hint: false, reason: 'NO_WALLET' };
  }
  if (!profileSupported) {
    return { action: APP_LOCK_ACTIONS.GRACEFUL_PASS, status: APP_LOCK_STATUS.AUTH_UNAVAILABLE, hint: false, reason: 'NO_DEVICE_LOCK' };
  }
  const res = (authResult || {}) as Record<string, unknown>;
  if (res.ok) return { action: APP_LOCK_ACTIONS.UNLOCK, status: APP_LOCK_STATUS.UNLOCKED, hint: false, reason: 'UNLOCKED' };
  if (res.unavailable) {
    return { action: APP_LOCK_ACTIONS.GRACEFUL_PASS, status: APP_LOCK_STATUS.AUTH_UNAVAILABLE, hint: true, reason: 'UNAVAILABLE' };
  }
  const info = classifyAuthOutcome({ code: res.code, message: res.error });
  if (info.unavailable) {
    return { action: APP_LOCK_ACTIONS.GRACEFUL_PASS, status: APP_LOCK_STATUS.AUTH_UNAVAILABLE, hint: true, reason: 'UNAVAILABLE' };
  }
  return {
    action: APP_LOCK_ACTIONS.STAY_LOCKED,
    status: info.cancelled ? APP_LOCK_STATUS.CANCELLED : APP_LOCK_STATUS.FAILED,
    hint: false,
    reason: info.reason
  };
}

/** 原生插件安全能力探测端口。 */
export interface SecurityCapabilityPlugin {
  getSecurityCapabilities?: () => Promise<NativeSecurityInfo | null>;
  authenticateWithBiometrics?: (args: Record<string, unknown>) => Promise<unknown>;
  [key: string]: unknown;
}

/** WebAuthn 平台验证器探测端口。 */
export interface PlatformAuthenticatorLike {
  isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>;
  [key: string]: unknown;
}

/**
 * 采集设备能力快照（原生插件 / WebAuthn 平台验证器由调用方作为端口注入）→ profile。
 * 端口只暴露能力探测，不返回任何密钥材料。
 */
export async function collectBiometricProfile({
  nativePlugin = null,
  platformAuthenticator = null,
  userAgent = '',
  userAgentDataModel = '',
  hasWebAuthnPlatform = undefined,
  t = undefined
}: {
  nativePlugin?: SecurityCapabilityPlugin | null;
  platformAuthenticator?: PlatformAuthenticatorLike | null;
  userAgent?: string;
  userAgentDataModel?: string;
  hasWebAuthnPlatform?: boolean | undefined;
  t?: ((zh: string, en?: string) => string) | undefined;
} = {}): Promise<BiometricProfile> {
  let nativeInfo: NativeSecurityInfo | null = null;
  if (nativePlugin && typeof nativePlugin.getSecurityCapabilities === 'function') {
    try { nativeInfo = await nativePlugin.getSecurityCapabilities(); } catch (_) {}
  }
  let platformAvailable = false;
  if (typeof hasWebAuthnPlatform === 'boolean') {
    platformAvailable = hasWebAuthnPlatform;
  } else if (platformAuthenticator && typeof platformAuthenticator.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
    platformAvailable = await platformAuthenticator.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
  }
  return buildBiometricProfile({
    userAgent,
    userAgentDataModel,
    nativeInfo,
    hasWebAuthnPlatform: platformAvailable,
    nativeAuthAvailable: Boolean(nativePlugin && typeof nativePlugin.authenticateWithBiometrics === 'function'),
    t
  });
}

/** 解锁闸门编排结果。 */
export interface UnlockFlowResult {
  action: string;
  status: string;
  hint: boolean;
  reason?: string;
  viaVault: boolean;
  error: string;
}

/**
 * 解锁闸门编排：Vault 优先（Vault 已初始化时必须走 Vault），否则走设备原生验证。
 * unlockVault / verify 都是调用方注入的端口：Vault 解出的密钥载荷绝不进入 Domain，
 * Domain 只看「解锁成功 / 失败码」与验证结果。
 */
export async function runUnlockFlow({
  walletPresent = true,
  useVault = false,
  unlockVault = null,
  profileSupported = false,
  verify = null
}: {
  walletPresent?: boolean;
  useVault?: boolean;
  unlockVault?: (() => Promise<unknown> | unknown) | null;
  profileSupported?: boolean;
  verify?: (() => Promise<unknown> | unknown) | null;
} = {}): Promise<UnlockFlowResult> {
  if (!walletPresent) {
    return { action: APP_LOCK_ACTIONS.UNLOCK, status: APP_LOCK_STATUS.NO_WALLET, hint: false, viaVault: false, error: '' };
  }
  if (useVault) {
    try {
      if (typeof unlockVault === 'function') await unlockVault();
      return { action: APP_LOCK_ACTIONS.UNLOCK, status: APP_LOCK_STATUS.UNLOCKED, hint: false, viaVault: true, error: '' };
    } catch (err) {
      const e = (err || {}) as { message?: unknown };
      return { ...evaluateVaultUnlockOutcome({ ok: false, error: err }), viaVault: true, error: (e.message as string) || '' };
    }
  }
  const authResult = profileSupported && typeof verify === 'function' ? await verify() : null;
  const auth = (authResult || {}) as { error?: unknown };
  return {
    ...evaluateBiometricUnlockOutcome({ walletPresent: true, profileSupported, authResult }),
    viaVault: false,
    error: (auth.error as string) || ''
  };
}

/** WebAuthn 仪式结果。 */
export interface WebAuthnCeremonyResult {
  ok: boolean;
  cancelled?: boolean;
  unavailable?: boolean;
  error?: string;
  method?: string;
  registered?: boolean;
  credentialId?: string;
  rawMessage?: string;
}

/** 凭证对象端口（navigator.credentials 由调用方注入）。 */
export interface WebAuthnCredentialsLike {
  get?: (options: unknown) => Promise<{ rawId?: unknown; id?: unknown } | null>;
  create?: (options: unknown) => Promise<{ rawId?: unknown; id?: unknown } | null>;
  [key: string]: unknown;
}

/**
 * WebAuthn 仪式编排（凭证对象由调用方作为端口注入）：已有凭证走断言，否则走平台验证器注册。
 * 失败归类仍在 Domain，文案由调用方按 code 渲染。
 */
export async function runWebAuthnCeremony({
  credentials = null,
  challenge = null,
  rpId = 'localhost',
  existingCredentialId = '',
  userLabel = 'Nexus Wallet',
  userId = null,
  t = undefined
}: {
  credentials?: WebAuthnCredentialsLike | null;
  challenge?: unknown;
  rpId?: string;
  existingCredentialId?: string;
  userLabel?: string;
  userId?: unknown;
  t?: ((zh: string, en?: string) => string) | undefined;
} = {}): Promise<WebAuthnCeremonyResult> {
  const tr = typeof t === 'function' ? t : defaultT;
  const hasExisting = Boolean(existingCredentialId);
  try {
    if (hasExisting && credentials && typeof credentials.get === 'function') {
      const assertion = await credentials.get(buildWebAuthnAssertionOptions({
        challenge, rpId, credentialIdBytes: base64UrlToBytes(existingCredentialId)
      }));
      if (!assertion) return { ok: false, cancelled: true, unavailable: false, error: tr('未返回验证凭据', 'No assertion returned') };
      return { ok: true, method: 'webauthn', registered: false, credentialId: bytesToBase64Url(assertion.rawId) || existingCredentialId };
    }
    if (!credentials || typeof credentials.create !== 'function') {
      return { ok: false, cancelled: false, unavailable: true, error: tr('当前浏览器不支持设备通行密钥', 'Biometric passkey unsupported') };
    }
    const cred = await credentials.create(buildWebAuthnRegistrationOptions({ challenge, rpId, userId, userLabel }));
    if (!cred) return { ok: false, cancelled: true, unavailable: false, error: tr('未创建验证凭据', 'No credential created') };
    return { ok: true, method: 'webauthn', registered: true, credentialId: bytesToBase64Url(cred.rawId || cred.id) };
  } catch (err) {
    const e = (err || {}) as { name?: unknown; message?: unknown };
    const info: AuthOutcomeClass = classifyAuthOutcome({ name: e.name, message: e.message, hasRegisteredCredential: hasExisting });
    return {
      ok: false,
      cancelled: info.cancelled,
      unavailable: info.unavailable,
      error: info.cancelled ? tr('已取消生物识别验证', 'Biometric verification cancelled') : '',
      rawMessage: (e.message as string) || ''
    };
  }
}

/**
 * 敏感操作（转账 / 兑换 / 质押 / 查看助记词…）二次验证判定。
 * blocked=true 表示必须直接拒绝，调用方不得发起任何签名、广播或网络请求。
 */
export function planSensitiveAuth({
  walletPresent = true,
  locked = true,
  biometricAllowed = true,
  profileSupported = false
}: {
  walletPresent?: boolean;
  locked?: boolean;
  biometricAllowed?: boolean;
  profileSupported?: boolean;
} = {}): SensitiveAuthPlan {
  if (!walletPresent) return { requiresAuth: false, blocked: true, reason: 'NO_WALLET' };
  if (locked) return { requiresAuth: true, blocked: true, reason: 'APP_LOCKED' };
  if (!biometricAllowed) return { requiresAuth: false, blocked: false, reason: 'BIOMETRIC_DISABLED' };
  if (!profileSupported) return { requiresAuth: false, blocked: false, reason: 'NO_DEVICE_LOCK' };
  return { requiresAuth: true, blocked: false, reason: 'DEVICE_AUTH_REQUIRED' };
}

/** 敏感操作执行结果（executed=false 表示一次签名/广播都没发生）。 */
export interface SensitiveActionResult {
  ok: boolean;
  executed: boolean;
  authorized: boolean;
  code: string;
  result?: unknown;
}

/**
 * 执行敏感操作：判定为 blocked 或验证未通过时，execute 一次都不会被调用（0 次签名/广播）。
 */
export async function runSensitiveAction({
  plan = null,
  authorize = null,
  execute = null
}: {
  plan?: { requiresAuth?: boolean; blocked?: boolean; reason?: string } | null;
  authorize?: (() => Promise<unknown> | unknown) | null;
  execute?: (() => Promise<unknown> | unknown) | null;
} = {}): Promise<SensitiveActionResult> {
  const p = plan || {};
  if (p.blocked) {
    return {
      ok: false,
      executed: false,
      authorized: false,
      code: p.reason === 'APP_LOCKED' ? SENSITIVE_ACTION_CODES.LOCKED : SENSITIVE_ACTION_CODES.NO_WALLET
    };
  }
  if (!p.requiresAuth) {
    const result = typeof execute === 'function' ? await execute() : undefined;
    return { ok: true, executed: true, authorized: false, code: SENSITIVE_ACTION_CODES.OK, result };
  }
  const authorized = typeof authorize === 'function' ? Boolean(await authorize()) : false;
  if (!authorized) {
    return { ok: false, executed: false, authorized: false, code: SENSITIVE_ACTION_CODES.AUTH_DENIED };
  }
  const result = typeof execute === 'function' ? await execute() : undefined;
  return { ok: true, executed: true, authorized: true, code: SENSITIVE_ACTION_CODES.OK, result };
}
