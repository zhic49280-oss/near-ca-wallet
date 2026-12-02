// UI 层 · 应用锁 / 设备原生验证外壳（原 src/app/legacy/surface/security.mjs，装配上提到 store）。
//
// 分层归属（与迁移前一致）：
// - 判定与状态机：src/domain/wallet/security.mjs（纯函数）
// - 锁屏 DOM 铬件 / Vault 解锁 / 前后台生命周期外壳：src/app/store/security.mjs（createSecurityFeature）
// - 原生插件 / WebAuthn / location 探测：src/infra/security/device-auth.mjs（Infra，由本文件注入）
// 本文件只剩宿主端口注入与同名转发；跨表面宿主动作（前台恢复、余额/质押刷新、永续实时流暂停、
// 订单状态轮询停止）经 store/host-ports.mjs 的惰性端口表解析——这些旧表面又会反向调用
// isAppLocked/verifySecurityAuthAsync，静态 import 会成环（旧 surface 的循环豁免随表面层删除一起消失）。
//
// 红线（AGENTS §9）：验证方式只有设备原生生物识别 / 系统锁屏凭据；设备无锁屏时仅提示建议开启并优雅放行，
// 本文件不存在、也不允许新增任何应用内 PIN、独立密码弹窗或非设备原生验证分支。
// CSPRNG 走 crypto.getRandomValues，绝不非 CSPRNG 兜底。

import { $, getCrypto, getState, showToast, t, toUserFriendlyError } from './legacy-core.mjs';
import { APP_LOCK_TIMEOUT_MS, createSecurityFeature } from './security.mjs';
import { legacyHostPort } from './host-ports.mjs';

// 设备探测能力（Infra）由组合根 src/app/composition/index.mjs 注入到端口表
// `platform.deviceAuth`：UI 层不得直接 import Infra（check:deps 的 ui-no-chains-or-infra）。
function deviceAuthPort(name) {
  const bundle = legacyHostPort('platform.deviceAuth');
  const fn = bundle && bundle[name];
  return typeof fn === 'function' ? fn : null;
}

/** 惰性设备端口：createSecurityFeature 每次调用能力时读取，注入缺失则显式视为「无原生能力」。 */
const deviceAuthPorts = {
  get resolveNativeSecurityPlugin() { return deviceAuthPort('resolveNativeSecurityPlugin'); },
  get resolveNavigator() { return deviceAuthPort('resolveNavigator'); },
  get resolvePublicKeyCredentialCtor() { return deviceAuthPort('resolvePublicKeyCredentialCtor'); },
  get hasWebAuthnCredentials() { return deviceAuthPort('hasWebAuthnCredentials'); },
  get isFileProtocol() { return deviceAuthPort('isFileProtocol'); },
  get resolveRpId() { return deviceAuthPort('resolveRpId'); },
  get hasCryptoRandomValues() { return deviceAuthPort('hasCryptoRandomValues'); },
  getLocation: () => (typeof location !== 'undefined' ? location : null)
};

export { APP_LOCK_TIMEOUT_MS };

const __securityFeature = createSecurityFeature({
  getState, t, $, getCrypto, showToast, toUserFriendlyError,
  getRenderAll: () => legacyHostPort('renderAll'),
  getHandleForegroundResume: () => legacyHostPort('handleForegroundResume'),
  getIsAppInBackground: () => legacyHostPort('isAppInBackground'),
  getSetCapAppBackgrounded: () => legacyHostPort('setCapAppBackgrounded'),
  getRefreshAllBalancesAsync: () => legacyHostPort('refreshAllBalancesAsync'),
  getRefreshPerpDataAsync: () => legacyHostPort('refreshPerpDataAsync'),
  getEnsureStakingMetricsFresh: () => legacyHostPort('ensureStakingMetricsFresh'),
  getStopOrderStatusPolling: () => legacyHostPort('stopOrderStatusPolling'),
  getStopAutoPriceAndBalanceSync: () => legacyHostPort('stopAutoPriceAndBalanceSync'),
  getPausePerpOneClickDepositPolling: () => legacyHostPort('pausePerpOneClickDepositPolling'),
  getPausePerpRealtime: () => legacyHostPort('pausePerpRealtime'),
  getStopPerpLiveFeed: () => legacyHostPort('stopPerpLiveFeed'),
  deviceAuth: deviceAuthPorts
});

/** 锁屏四态状态对象（lifecycle 直接读 lifecycleBound，必须同一引用）。 */
export const _appLockState = __securityFeature.getAppLockState();
/** 最近一次自动探测的设备能力快照（hub 的 near-keys 宿主直接读这个绑定，保持活绑定）。 */
export let _cachedBioProfile = __securityFeature.getCachedBiometricProfile();

function __security() { return __securityFeature; }

export function getNativeSecurityPlugin(explicitPlugin) { return __security().getNativeSecurityPlugin(explicitPlugin); }
export function getRandomBytesCompat(len) { return __security().getRandomBytesCompat(len); }
export function isWalletBiometricAllowed(wallet) { return __security().isWalletBiometricAllowed(wallet); }
export function isAppLocked() { return __security().isAppLocked(); }
export function shouldEnableAppLockForWallet(wallet, overrides = {}) { return __security().shouldEnableAppLockForWallet(wallet, overrides); }
export function clearAppLock() { return __security().clearAppLock(); }
export function setBackgroundPrivacyBlur(enabled) { return __security().setBackgroundPrivacyBlur(enabled); }
export function engageAppLock(autoPrompt = false, overrides = {}) { return __security().engageAppLock(autoPrompt, overrides); }
export function unlockAppLockNow(overrides = {}) { return __security().unlockAppLockNow(overrides); }
export function handleAppVisibilityChange(isHidden, nowMs = Date.now(), overrides = {}) {
  return __security().handleAppVisibilityChange(isHidden, nowMs, overrides);
}
export function initAppSecurityLifecycle() { return __security().initAppSecurityLifecycle(); }
export function requestBiometricAuth(reason, wallet, overrides = {}) { return __security().requestBiometricAuth(reason, wallet, overrides); }
export function hintEnableDeviceLock() { return __security().hintEnableDeviceLock(); }
export function registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides = {}) {
  return __security().registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides);
}
export function verifySecurityAuthAsync(wallet, reason = '') { return __security().verifySecurityAuthAsync(wallet, reason); }
export async function detectDeviceBiometricProfileAsync(overrides = {}) {
  const profile = await __security().detectDeviceBiometricProfileAsync(overrides);
  const autoDetected = !overrides.userAgent && !overrides.userAgentDataModel && !overrides.nativePlugin
    && typeof overrides.hasWebAuthnPlatform !== 'boolean';
  if (autoDetected) _cachedBioProfile = profile;
  return profile;
}

export { __security, __securityFeature };
