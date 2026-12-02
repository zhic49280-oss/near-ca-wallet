// legacy surface module: security
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。
//
// 本文件只剩旧 IIFE 端口注入与同名转发：
// - 锁屏/Vault/生命周期外壳：src/app/store/security.mjs（UI 层，createSecurityFeature）
// - 判定与状态机：src/domain/wallet/security.mjs（纯函数）
// - 原生插件 / WebAuthn / location 探测：src/infra/security/device-auth.mjs（Infra）
// 红线（AGENTS §9）：验证方式只有设备原生生物识别 / 系统锁屏凭据；无锁屏仅提示后优雅放行，
// 不存在应用内 PIN 或独立密码分支。CSPRNG 走 crypto.getRandomValues，绝不非 CSPRNG 兜底。

import { $, getCrypto, getState, showToast, t, toUserFriendlyError } from '../../store/legacy-core.mjs';
import { handleForegroundResume, isAppInBackground, renderAll, setCapAppBackgrounded } from '../../store/lifecycle.mjs';
import { pausePerpOneClickDepositPolling, pausePerpRealtime, refreshPerpDataAsync, stopPerpLiveFeed } from './perps.mjs';
import { stopOrderStatusPolling } from './swap-exec.mjs';
import { ensureStakingMetricsFresh, refreshAllBalancesAsync, stopAutoPriceAndBalanceSync } from './wallet.mjs';
import { createSecurityFeature, APP_LOCK_TIMEOUT_MS } from '../../store/security.mjs';
import {
  hasCryptoRandomValues,
  hasWebAuthnCredentials,
  isFileProtocol,
  resolveNativeSecurityPlugin,
  resolveNavigator,
  resolvePublicKeyCredentialCtor,
  resolveRpId
} from '../../../infra/security/device-auth.mjs';

  // ==================== 设备原生生物识别 / WebAuthn / 应用锁（UI 装配） ====================
  // 唯一实现：判定/状态机 src/domain/wallet/security.mjs，锁屏外壳 src/app/store/security.mjs，
  // 设备探测 src/infra/security/device-auth.mjs。本分片只做宿主注入与同名转发。
  // 前台恢复/隐私遮罩/实时流暂停仍统一委托 handleForegroundResume(...) 等宿主能力（经下面注入）。

  const __securityFeature = createSecurityFeature({
    getState, t, $, getCrypto, showToast, toUserFriendlyError,
    getRenderAll: () => renderAll,
    getHandleForegroundResume: () => handleForegroundResume,
    getIsAppInBackground: () => isAppInBackground,
    getSetCapAppBackgrounded: () => setCapAppBackgrounded,
    getRefreshAllBalancesAsync: () => refreshAllBalancesAsync,
    getRefreshPerpDataAsync: () => refreshPerpDataAsync,
    getEnsureStakingMetricsFresh: () => ensureStakingMetricsFresh,
    getStopOrderStatusPolling: () => stopOrderStatusPolling,
    getStopAutoPriceAndBalanceSync: () => stopAutoPriceAndBalanceSync,
    getPausePerpOneClickDepositPolling: () => pausePerpOneClickDepositPolling,
    getPausePerpRealtime: () => pausePerpRealtime,
    getStopPerpLiveFeed: () => stopPerpLiveFeed,
    deviceAuth: {
      resolveNativeSecurityPlugin,
      resolveNavigator,
      resolvePublicKeyCredentialCtor,
      hasWebAuthnCredentials,
      isFileProtocol,
      resolveRpId,
      hasCryptoRandomValues,
      getLocation: () => (typeof location !== 'undefined' ? location : null)
    }
  });

  /** 锁屏四态状态对象（lifecycle 分片读 lifecycleBound，必须同一引用）。 */
  const _appLockState = __securityFeature.getAppLockState();
  /** 最近一次自动探测的设备能力快照（hub 分片的 near-keys 宿主直接读这个绑定）。 */
  let _cachedBioProfile = __securityFeature.getCachedBiometricProfile();

  function __security() { return __securityFeature; }

  function getNativeSecurityPlugin(explicitPlugin) { return __security().getNativeSecurityPlugin(explicitPlugin); }
  function getRandomBytesCompat(len) { return __security().getRandomBytesCompat(len); }
  function isWalletBiometricAllowed(wallet) { return __security().isWalletBiometricAllowed(wallet); }
  function isAppLocked() { return __security().isAppLocked(); }
  function shouldEnableAppLockForWallet(wallet, overrides = {}) { return __security().shouldEnableAppLockForWallet(wallet, overrides); }
  function clearAppLock() { return __security().clearAppLock(); }
  function setBackgroundPrivacyBlur(enabled) { return __security().setBackgroundPrivacyBlur(enabled); }
  function engageAppLock(autoPrompt = false, overrides = {}) { return __security().engageAppLock(autoPrompt, overrides); }
  function unlockAppLockNow(overrides = {}) { return __security().unlockAppLockNow(overrides); }
  function handleAppVisibilityChange(isHidden, nowMs = Date.now(), overrides = {}) {
    return __security().handleAppVisibilityChange(isHidden, nowMs, overrides);
  }
  function initAppSecurityLifecycle() { return __security().initAppSecurityLifecycle(); }
  function requestBiometricAuth(reason, wallet, overrides = {}) { return __security().requestBiometricAuth(reason, wallet, overrides); }
  function hintEnableDeviceLock() { return __security().hintEnableDeviceLock(); }
  function registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides = {}) {
    return __security().registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides);
  }
  function verifySecurityAuthAsync(wallet, reason = '') { return __security().verifySecurityAuthAsync(wallet, reason); }
  async function detectDeviceBiometricProfileAsync(overrides = {}) {
    const profile = await __security().detectDeviceBiometricProfileAsync(overrides);
    const autoDetected = !overrides.userAgent && !overrides.userAgentDataModel && !overrides.nativePlugin
      && typeof overrides.hasWebAuthnPlatform !== 'boolean';
    if (autoDetected) _cachedBioProfile = profile;
    return profile;
  }

export { APP_LOCK_TIMEOUT_MS, _appLockState, _cachedBioProfile, __security, __securityFeature, getNativeSecurityPlugin, getRandomBytesCompat, isWalletBiometricAllowed, isAppLocked, shouldEnableAppLockForWallet, clearAppLock, setBackgroundPrivacyBlur, engageAppLock, unlockAppLockNow, handleAppVisibilityChange, initAppSecurityLifecycle, requestBiometricAuth, hintEnableDeviceLock, registerOrVerifyWebAuthnPasskeyAsync, verifySecurityAuthAsync, detectDeviceBiometricProfileAsync };
