// UI 层 · 应用锁 / 设备验证外壳（原 src/app/legacy/modules/security.mjs 的最终落点）。
//
// 分层归属：
// - 判定与状态机（解锁闸门、可见性决策、敏感操作授权、设备能力整形、WebAuthn 仪式编排、CSPRNG）
//   全在 src/domain/wallet/security.mjs（纯函数，不碰 DOM/Infra，不持私钥助记词）；
// - 环境探测（Capacitor 原生插件 / navigator / PublicKeyCredential / location）在
//   src/infra/security/device-auth.mjs，由组合根作为 deviceAuth 端口注入（UI 层不直接 import Infra）；
// - 本模块只做「锁屏 DOM 铬件 + Vault 解锁 + 前后台生命周期 + toast」的装配。
//
// 红线（AGENTS §9）：验证方式只有设备原生生物识别 / 系统锁屏凭据；设备无锁屏时提示开启后优雅放行，
// 本模块不存在、也不允许新增任何应用内 PIN、独立密码弹窗或非设备原生验证分支。
import * as securityDomain from '../../domain/wallet/security.mjs';
import { APP_LOCK_TIMEOUT_MS } from '../../domain/wallet/security.mjs';

export { APP_LOCK_TIMEOUT_MS };

/**
 * 创建应用锁外壳。
 *
 * @param {object} ports
 *   getState / t / $ / getCrypto / showToast / toUserFriendlyError /
 *   getRenderAll / getHandleForegroundResume / getIsAppInBackground / getSetCapAppBackgrounded /
 *   getRefreshAllBalancesAsync / getRefreshPerpDataAsync / getEnsureStakingMetricsFresh /
 *   getStopOrderStatusPolling / getStopAutoPriceAndBalanceSync / getPausePerpOneClickDepositPolling /
 *   getPausePerpRealtime / getStopPerpLiveFeed /
 *   deviceAuth: { resolveNativeSecurityPlugin, resolveNavigator, resolvePublicKeyCredentialCtor,
 *                hasWebAuthnCredentials, isFileProtocol, resolveRpId, hasCryptoRandomValues }
 * @returns {object} 与迁移前 SECURITY_API 同名同形的业务入口（不含宿主注入入口）。
 */
export function createSecurityFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  const dev = p.deviceAuth && typeof p.deviceAuth === 'object' ? p.deviceAuth : {};

  const appLockState = { locked: false, authenticating: false, backgroundedAt: 0, inBackground: false, lifecycleBound: false };
  let cachedBioProfile = null;
  let noDeviceAuthHinted = false;

  /** 宿主直接能力（函数值，装配时已定义）。 */
  function dep(name) {
    const fn = p[name];
    return typeof fn === 'function' ? fn : null;
  }

  /** 宿主惰性能力（部分模块用 const 声明在 surface/security 之后，如 pausePerpRealtime，调用期才解析）。 */
  function optional(name) {
    const getter = p['get' + name];
    return typeof getter === 'function' ? getter() : null;
  }

  function t(zh, en) {
    const fn = dep('t');
    return fn ? fn(zh, en) : zh;
  }
  function getState() {
    const fn = dep('getState');
    return fn ? fn() : null;
  }
  function $(id) {
    const fn = dep('$');
    return fn ? fn(id) : null;
  }
  function getCrypto() {
    const fn = dep('getCrypto');
    return fn ? fn() : null;
  }
  function showToast(msg, tone) {
    const fn = dep('showToast');
    if (fn) fn(msg, tone);
  }
  function toUserFriendlyError(err, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.') {
    const fn = dep('toUserFriendlyError');
    return fn ? fn(err, fallbackZh, fallbackEn) : t(fallbackZh, fallbackEn);
  }

  /** Infra 探测端口（缺失时显式视为「无原生能力」，绝不伪造可用）。 */
  function deviceAuthApi() {
    return {
      resolveNativeSecurityPlugin: typeof dev.resolveNativeSecurityPlugin === 'function' ? dev.resolveNativeSecurityPlugin : () => null,
      resolveNavigator: typeof dev.resolveNavigator === 'function' ? dev.resolveNavigator : () => null,
      resolvePublicKeyCredentialCtor: typeof dev.resolvePublicKeyCredentialCtor === 'function' ? dev.resolvePublicKeyCredentialCtor : () => null,
      hasWebAuthnCredentials: typeof dev.hasWebAuthnCredentials === 'function' ? dev.hasWebAuthnCredentials : () => false,
      isFileProtocol: typeof dev.isFileProtocol === 'function' ? dev.isFileProtocol : () => false,
      resolveRpId: typeof dev.resolveRpId === 'function' ? dev.resolveRpId : () => 'localhost',
      hasCryptoRandomValues: typeof dev.hasCryptoRandomValues === 'function' ? dev.hasCryptoRandomValues : () => false,
      getLocation: typeof dev.getLocation === 'function' ? dev.getLocation : () => null
    };
  }

  function getNativeSecurityPlugin(explicitPlugin) {
    return deviceAuthApi().resolveNativeSecurityPlugin(explicitPlugin);
  }

  // CSPRNG 兼容导出：缺 crypto.getRandomValues 时直接抛错，绝不退化成非 CSPRNG 兜底（实现唯一在 Domain randomBytes）。
  function getRandomBytesCompat(len) {
    if (!deviceAuthApi().hasCryptoRandomValues()) throw new Error('crypto.getRandomValues unavailable');
    return securityDomain.randomBytes(len);
  }

  async function detectDeviceBiometricProfileAsync(overrides = {}) {
    const api = deviceAuthApi();
    const nav = api.resolveNavigator(overrides);
    const profile = await securityDomain.collectBiometricProfile({
      nativePlugin: getNativeSecurityPlugin(overrides.nativePlugin),
      platformAuthenticator: api.resolvePublicKeyCredentialCtor(overrides),
      userAgent: typeof overrides.userAgent === 'string' ? overrides.userAgent : (nav && nav.userAgent ? String(nav.userAgent) : ''),
      userAgentDataModel: typeof overrides.userAgentDataModel === 'string' ? overrides.userAgentDataModel : (nav && nav.userAgentData && nav.userAgentData.model ? String(nav.userAgentData.model) : ''),
      hasWebAuthnPlatform: typeof overrides.hasWebAuthnPlatform === 'boolean' ? overrides.hasWebAuthnPlatform : undefined,
      t
    });
    const autoDetected = !overrides.userAgent && !overrides.userAgentDataModel && !overrides.nativePlugin
      && typeof overrides.hasWebAuthnPlatform !== 'boolean';
    if (autoDetected) cachedBioProfile = profile;
    return profile;
  }

  async function registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides = {}) {
    const api = deviceAuthApi();
    const nav = api.resolveNavigator(overrides);
    if (!api.hasWebAuthnCredentials(nav)) {
      return { ok: false, unavailable: true, error: t('当前浏览器不支持设备通行密钥', 'Biometric passkey unsupported') };
    }
    const locationRef = api.getLocation();
    if (api.isFileProtocol(locationRef) && !overrides.navigator) {
      return { ok: false, unavailable: true, error: t('本地文件协议不支持设备通行密钥', 'Passkey requires HTTPS or localhost') };
    }
    const PubKeyCred = api.resolvePublicKeyCredentialCtor(overrides);
    if (PubKeyCred && typeof PubKeyCred.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      const avail = await PubKeyCred.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
      if (!avail) return { ok: false, unavailable: true, error: t('未检测到平台生物识别验证器', 'Platform authenticator unavailable') };
    }
    const st = getState(), activeWallet = wallet || st.getActiveWallet(), credId = activeWallet && activeWallet.webauthnCredentialId;
    const res = await securityDomain.runWebAuthnCeremony({
      credentials: nav.credentials,
      challenge: getRandomBytesCompat(32),
      rpId: api.resolveRpId(locationRef),
      existingCredentialId: credId || '',
      userLabel: (activeWallet && (activeWallet.nearNamedAccount || activeWallet.name)) || 'Nexus Wallet',
      userId: getRandomBytesCompat(16),
      t
    });
    if (res.ok && res.registered && activeWallet && res.credentialId) {
      activeWallet.webauthnCredentialId = res.credentialId;
      st.saveWallets();
    }
    if (!res.ok && !res.error) res.error = toUserFriendlyError(res.rawMessage, '生物识别验证失败，请重试', 'Biometric verification failed. Please retry.');
    return res;
  }

  function getAppLockState() { return appLockState; }
  function getCachedBiometricProfile() { return cachedBioProfile; }
  function isWalletBiometricAllowed(wallet) { return securityDomain.isWalletBiometricAllowed(wallet); }
  function isAppLocked() { return Boolean(appLockState.locked); }

  function shouldEnableAppLockForWallet(wallet, overrides = {}) {
    if (!wallet) return false;
    const st = getState();
    const vaultActive = Boolean(st && st.vaultInitialized && st.vault);
    return securityDomain.shouldEnableAppLock({ wallet, vaultActive, nativePluginAvailable: Boolean(getNativeSecurityPlugin(overrides.nativePlugin)), hasWebAuthnCredential: Boolean(wallet.webauthnCredentialId) });
  }

  function setRootClass(cls, enabled) {
    if (typeof document === 'undefined' || !document.documentElement || !document.documentElement.classList) return;
    document.documentElement.classList.toggle(cls, Boolean(enabled));
  }

  function setLockChrome(visible, statusText) {
    const overlay = $('app-lock-overlay'), statusEl = $('app-lock-status');
    if (overlay) overlay.setAttribute('aria-hidden', visible ? 'false' : 'true');
    if (statusEl && statusText) statusEl.textContent = statusText;
  }

  function lockStatusText(status, rawError) {
    if (status === 'CANCELLED') return t('已取消验证，请点击下方按钮重试', 'Verification cancelled. Tap below to retry.');
    if (status === 'AUTH_UNAVAILABLE') return t('当前设备未开启锁屏或生物识别，请到系统设置中开启', 'No device screen lock or biometrics; enable it in system settings');
    return toUserFriendlyError(rawError, '验证未通过，请重试', 'Verification failed. Please retry.');
  }

  function clearAppLock() {
    const wasLocked = Boolean(appLockState.locked), st = getState();
    appLockState.locked = false;
    appLockState.backgroundedAt = 0;
    setRootClass('nexus-locked', false);
    setLockChrome(false);
    const hasWallet = Boolean(st && st.getActiveWallet());
    const resume = optional('HandleForegroundResume');
    if (st && st._deferredBootSync) {
      st._deferredBootSync = false;
      if (hasWallet) {
        const refreshBalances = optional('RefreshAllBalancesAsync');
        if (typeof refreshBalances === 'function') refreshBalances(false).catch(() => {});
        const refreshPerp = optional('RefreshPerpDataAsync');
        if (typeof refreshPerp === 'function') refreshPerp(false).catch(() => {});
        const ensureStaking = optional('EnsureStakingMetricsFresh');
        if (typeof ensureStaking === 'function') ensureStaking(300_000);
        if (typeof resume === 'function') resume({ immediateBalanceSync: false, skipPerpAccountRefresh: true });
      }
    } else if (wasLocked && hasWallet && typeof resume === 'function') {
      resume({ immediateBalanceSync: true });
    }
  }

  function setBackgroundPrivacyBlur(enabled) {
    const st = getState();
    if (enabled && (!st.getActiveWallet() || appLockState.authenticating)) return;
    setRootClass('nexus-privacy-blur', Boolean(enabled));
    const shield = $('app-privacy-shield');
    if (shield) shield.setAttribute('aria-hidden', enabled ? 'false' : 'true');
  }

  function engageAppLock(autoPrompt = false, overrides = {}) {
    const st = getState(), wallet = st.getActiveWallet();
    if (!shouldEnableAppLockForWallet(wallet, overrides)) { clearAppLock(); return false; }
    if (st.vaultInitialized && st.vault) {
      try { st.vault.lock(); } catch (_) {}
      if (typeof st.stripVaultSecrets === 'function') { try { st.stripVaultSecrets(); } catch (_) {} }
    }
    const crypto = getCrypto();
    if (crypto && typeof crypto.clearPbkdf2Cache === 'function') crypto.clearPbkdf2Cache();
    else if (typeof globalThis !== 'undefined' && typeof globalThis.__clearPbkdf2Cache === 'function') globalThis.__clearPbkdf2Cache();
    appLockState.locked = true;
    setRootClass('nexus-locked', true);
    setLockChrome(true, t('请通过生物识别或锁屏密码解锁', 'Unlock with Biometrics or Device Passcode'));
    if (autoPrompt) unlockAppLockNow(overrides).catch(() => {});
    return true;
  }

  async function unlockAppLockNow(overrides = {}) {
    const st = getState(), wallet = st.getActiveWallet();
    if (!wallet) { clearAppLock(); return true; }
    if (appLockState.authenticating) return false;
    const statusEl = $('app-lock-status'), unlockBtn = $('btn-app-lock-unlock');
    if (unlockBtn) unlockBtn.disabled = true;
    if (statusEl) statusEl.textContent = t('正在验证身份...', 'Verifying identity...');
    const useVault = Boolean(st.vaultInitialized && st.vault), bioAllowed = isWalletBiometricAllowed(wallet);
    const profile = useVault || !bioAllowed ? { supported: false }
      : (getNativeSecurityPlugin(overrides.nativePlugin) ? { supported: true } : (cachedBioProfile || await detectDeviceBiometricProfileAsync(overrides)));
    if (useVault) appLockState.authenticating = true;
    try {
      const outcome = await securityDomain.runUnlockFlow({
        walletPresent: true,
        useVault,
        // Vault 解出的密钥载荷只在适配器与 state 之间流动；Domain 只看到成功/失败。
        unlockVault: useVault ? async () => {
          const payload = await st.vault.unlock();
          if (typeof st.applyVaultSecrets === 'function') st.applyVaultSecrets(payload);
        } : null,
        profileSupported: Boolean(profile && profile.supported),
        verify: () => requestBiometricAuth(t('验证身份以解锁 Nexus Wallet', 'Verify identity to unlock Nexus Wallet'), wallet, overrides)
      });
      if (outcome.hint) hintEnableDeviceLock();
      if (outcome.action !== 'STAY_LOCKED') {
        clearAppLock();
        const renderAll = optional('RenderAll');
        if (outcome.viaVault && typeof renderAll === 'function') renderAll();
        return true;
      }
      if (statusEl) statusEl.textContent = lockStatusText(outcome.status, outcome.error);
      return false;
    } finally {
      if (useVault) { appLockState.authenticating = false; appLockState.backgroundedAt = 0; }
      if (unlockBtn) unlockBtn.disabled = false;
    }
  }

  function handleAppVisibilityChange(isHidden, nowMs = Date.now(), overrides = {}) {
    const st = getState(), wallet = st.getActiveWallet();
    const appInBackground = optional('IsAppInBackground');
    const decision = securityDomain.decideVisibilityChange({
      isHidden, nowMs, state: appLockState, walletPresent: Boolean(wallet),
      appInBackground: typeof appInBackground === 'function' ? Boolean(appInBackground()) : false,
      shouldLock: Boolean(wallet) && shouldEnableAppLockForWallet(wallet, overrides)
    });
    Object.assign(appLockState, decision.state);
    const fx = decision.effects;
    if (fx.pauseStreams) {
      const pauseRealtime = optional('PausePerpRealtime') || optional('StopPerpLiveFeed');
      if (typeof pauseRealtime === 'function') pauseRealtime();
      const stopPolling = optional('StopOrderStatusPolling');
      if (typeof stopPolling === 'function') stopPolling();
      const stopAutoSync = optional('StopAutoPriceAndBalanceSync');
      if (typeof stopAutoSync === 'function') stopAutoSync({ fromBackground: true });
      const pauseDeposit = optional('PausePerpOneClickDepositPolling');
      if (typeof pauseDeposit === 'function') pauseDeposit();
    }
    if (fx.setBlur === true) setBackgroundPrivacyBlur(true);
    else if (fx.setBlur === false) setBackgroundPrivacyBlur(false);
    if (fx.clearLock) { clearAppLock(); return; }
    if (fx.reLock) { engageAppLock(true, overrides); return; }
    const resume = optional('HandleForegroundResume');
    if (fx.resumeForeground && typeof resume === 'function') resume({ immediateBalanceSync: true });
  }

  function initAppSecurityLifecycle() {
    if (appLockState.lifecycleBound || typeof document === 'undefined') return;
    appLockState.lifecycleBound = true;
    document.addEventListener('visibilitychange', () => handleAppVisibilityChange(Boolean(document.hidden), Date.now()));
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('focus', () => handleAppVisibilityChange(false, Date.now()));
    const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (capApp && typeof capApp.addListener === 'function') {
      try {
        capApp.addListener('appStateChange', (stateInfo) => {
          const isActive = Boolean(stateInfo && stateInfo.isActive);
          const setBackgrounded = optional('SetCapAppBackgrounded');
          if (typeof setBackgrounded === 'function') setBackgrounded(!isActive);
          handleAppVisibilityChange(!isActive, Date.now());
        });
      } catch (_) {}
    }
  }

  async function requestBiometricAuth(reason, wallet, overrides = {}) {
    if (appLockState.authenticating) return { ok: false, cancelled: true, busy: true, error: t('身份验证正在进行中', 'Authentication already in progress') };
    const promptReason = String(reason || t('请验证身份以继续', 'Authenticate to continue'));
    appLockState.authenticating = true;
    try {
      const native = await securityDomain.attemptNativeDeviceAuth({ plugin: getNativeSecurityPlugin(overrides.nativePlugin), promptReason, t });
      if (native.supported) {
        if (native.ok) return { ok: true, method: 'native', biometryType: native.biometryType };
        const cancelled = Boolean(native.cancelled);
        const fallback = native.threw ? t('生物识别验证异常，请重试', 'Biometric verification failed; please retry') : t('生物识别未通过', 'Biometric authentication failed');
        return { ok: false, code: native.code, unavailable: native.unavailable, cancelled,
          error: cancelled ? t('已取消生物识别验证', 'Biometric verification cancelled') : toUserFriendlyError(native.rawMessage || native.code, fallback, fallback) };
      }
      const webauthnRes = await registerOrVerifyWebAuthnPasskeyAsync(promptReason, wallet, overrides);
      if (webauthnRes.ok) return { ok: true, method: 'webauthn', biometryType: 'passkey', credentialId: webauthnRes.credentialId };
      return webauthnRes;
    } finally {
      appLockState.authenticating = false;
      appLockState.backgroundedAt = 0;
    }
  }

  // 设备能力不足时的友好提示（每次会话仅提示一次）；只建议开启系统锁屏，绝不要求应用内密码。
  function hintEnableDeviceLock() {
    if (noDeviceAuthHinted) return;
    noDeviceAuthHinted = true;
    showToast(t('建议在系统设置中开启锁屏密码或生物识别，以更好保护资产', 'Enable a device screen lock or biometrics in system settings to better protect your assets'));
  }

  async function verifySecurityAuthAsync(wallet, reason = '') {
    const w = wallet || getState().getActiveWallet();
    const biometricAllowed = isWalletBiometricAllowed(w);
    const profile = w && biometricAllowed ? (cachedBioProfile || await detectDeviceBiometricProfileAsync()) : null;
    const plan = securityDomain.planSensitiveAuth({
      walletPresent: Boolean(w), locked: isAppLocked(), biometricAllowed, profileSupported: Boolean(profile && profile.supported)
    });
    // 应用处于锁定态：直接拒绝，签名调用次数必须为 0（不能靠弹窗「补验」绕过闸门）。
    if (plan.blocked) return false;
    if (!plan.requiresAuth) {
      if (plan.reason === 'NO_DEVICE_LOCK') hintEnableDeviceLock();
      return true;
    }
    const res = await requestBiometricAuth(reason, w);
    if (res && res.ok) return true;
    if (res && res.unavailable) {
      hintEnableDeviceLock();
      return true;
    }
    showToast(res && res.cancelled
      ? t('已取消验证', 'Verification cancelled')
      : toUserFriendlyError(res && res.error, '验证未通过，请重试', 'Verification failed. Please retry.'));
    return false;
  }

  return {
    APP_LOCK_TIMEOUT_MS,
    getAppLockState,
    getCachedBiometricProfile,
    getNativeSecurityPlugin,
    getRandomBytesCompat,
    isWalletBiometricAllowed,
    isAppLocked,
    shouldEnableAppLockForWallet,
    detectDeviceBiometricProfileAsync,
    registerOrVerifyWebAuthnPasskeyAsync,
    clearAppLock,
    setBackgroundPrivacyBlur,
    engageAppLock,
    unlockAppLockNow,
    handleAppVisibilityChange,
    initAppSecurityLifecycle,
    requestBiometricAuth,
    hintEnableDeviceLock,
    verifySecurityAuthAsync
  };
}
