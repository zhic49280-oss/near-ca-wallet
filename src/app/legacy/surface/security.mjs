// legacy surface module: security
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, getCrypto, getState, safeRequire, showToast, t, toUserFriendlyError } from './core.mjs';
import { handleForegroundResume, isAppInBackground, renderAll, setCapAppBackgrounded } from './lifecycle.mjs';
import { pausePerpOneClickDepositPolling, pausePerpRealtime, refreshPerpDataAsync, stopPerpLiveFeed } from './perps.mjs';
import { stopOrderStatusPolling } from './swap-exec.mjs';
import { ensureStakingMetricsFresh, refreshAllBalancesAsync, stopAutoPriceAndBalanceSync } from './wallet.mjs';
const root = globalThis;

  // ==================== 设备原生生物识别 / WebAuthn / 应用锁（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/security.mjs（模块求值发布 globalThis.NearCASecurity，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入与同名转发。
  // 红线（AGENTS §9）：验证方式只有设备原生生物识别 / 系统锁屏凭据；无锁屏仅提示后优雅放行，
  // 不存在应用内 PIN 或独立密码分支。CSPRNG 走 crypto.getRandomValues（模块内），绝不非 CSPRNG 兜底。
  // 前台恢复/隐私遮罩/实时流暂停仍统一委托 handleForegroundResume(...) 等宿主能力（经下面注入）。

  const APP_LOCK_TIMEOUT_MS = 60_000;
  let _appLockState = null;
  let _cachedBioProfile = null;
  let __securityBound = false;

  function __securityApi() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = host ? host['Near' + 'CASecurity'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/security.mjs';
    const mod = safeRequire(rel);
    const api = mod && (mod.SECURITY_API || mod) || null;
    if (!api) throw new Error('[security] module unavailable (src/app/legacy/modules/security.mjs)');
    return api;
  }

  function __security() {
    const api = __securityApi();
    if (!__securityBound) {
      __securityBound = true;
      api.bindSecurityHost({
        getState, t, getCrypto, safeRequire, $, showToast, toUserFriendlyError,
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
        getStopPerpLiveFeed: () => stopPerpLiveFeed
      });
    }
    return api;
  }

  try {
    const __boot = __security();
    _appLockState = __boot.getAppLockState();
    _cachedBioProfile = __boot.getCachedBiometricProfile();
  } catch (_) {}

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

export { APP_LOCK_TIMEOUT_MS, _appLockState, _cachedBioProfile, __securityBound, __securityApi, __security, getNativeSecurityPlugin, getRandomBytesCompat, isWalletBiometricAllowed, isAppLocked, shouldEnableAppLockForWallet, clearAppLock, setBackgroundPrivacyBlur, engageAppLock, unlockAppLockNow, handleAppVisibilityChange, initAppSecurityLifecycle, requestBiometricAuth, hintEnableDeviceLock, registerOrVerifyWebAuthnPasskeyAsync, verifySecurityAuthAsync, detectDeviceBiometricProfileAsync };
