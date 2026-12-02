  // ==================== Native Biometrics, WebAuthn & Security Modal ====================
  // 判定/状态机：src/domain/wallet/security.mjs（纯函数，不碰 DOM/infra，不持私钥助记词）；
  // 本分片只留设备插件探测、WebAuthn 实调用、Vault 适配器调用（src/infra/vault）与锁屏 DOM。
  // 红线（AGENTS §9）：验证方式只有设备原生生物识别 / 系统锁屏凭据；设备无锁屏时提示开启后优雅放行，
  // 绝不存在应用内 PIN、独立密码弹窗或任何非设备原生验证分支。

  let _cachedBioProfile = null, _securityDomainMod = null, _noDeviceAuthHinted = false;

  function securityDomain() {
    if (_securityDomainMod) return _securityDomainMod;
    const mod = (globalThis.NearCAExecution && globalThis.NearCAExecution.walletSecurity) || safeRequire('./domain/wallet/security.mjs');
    if (mod) return (_securityDomainMod = mod);
    const err = new Error('security domain unavailable');
    err.code = 'SECURITY_DOMAIN_UNAVAILABLE';
    throw err;
  }

  function getNativeSecurityPlugin(explicitPlugin) {
    if (explicitPlugin) return explicitPlugin;
    const cap = (typeof window !== 'undefined' && window.Capacitor) || (typeof globalThis !== 'undefined' && globalThis.Capacitor) || null;
    const plugins = cap && cap.Plugins ? cap.Plugins : null;
    return (plugins && (plugins.NativeSecurity || plugins.LocalAuthentication)) || null;
  }

  function getNavigatorObj(overrides = {}) {
    if (overrides.navigator) return overrides.navigator;
    if (typeof window !== 'undefined' && window && window !== globalThis && window.navigator) return window.navigator;
    if (typeof navigator !== 'undefined' && navigator) return navigator;
    return (typeof globalThis !== 'undefined' && globalThis.navigator) || null;
  }

  function getPublicKeyCredCtor(overrides = {}) {
    if (overrides.PublicKeyCredential) return overrides.PublicKeyCredential;
    if (typeof window !== 'undefined' && window && window !== globalThis && window.PublicKeyCredential) return window.PublicKeyCredential;
    if (typeof PublicKeyCredential !== 'undefined') return PublicKeyCredential;
    if (typeof globalThis !== 'undefined' && globalThis.PublicKeyCredential) return globalThis.PublicKeyCredential;
    return null;
  }

  // CSPRNG 兼容导出：缺 crypto.getRandomValues 时直接抛错，绝不退化成 Math.random 兜底（实现唯一在 Domain randomBytes）。
  function getRandomBytesCompat(len) {
    const api = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof window !== 'undefined' && window.crypto) || null;
    if (!api || typeof api.getRandomValues !== 'function') throw new Error('crypto.getRandomValues unavailable');
    return securityDomain().randomBytes(len);
  }

  async function detectDeviceBiometricProfileAsync(overrides = {}) {
    const nav = getNavigatorObj(overrides);
    const profile = await securityDomain().collectBiometricProfile({
      nativePlugin: getNativeSecurityPlugin(overrides.nativePlugin),
      platformAuthenticator: getPublicKeyCredCtor(overrides),
      userAgent: typeof overrides.userAgent === 'string' ? overrides.userAgent : (nav && nav.userAgent ? String(nav.userAgent) : ''),
      userAgentDataModel: typeof overrides.userAgentDataModel === 'string' ? overrides.userAgentDataModel : (nav && nav.userAgentData && nav.userAgentData.model ? String(nav.userAgentData.model) : ''),
      hasWebAuthnPlatform: typeof overrides.hasWebAuthnPlatform === 'boolean' ? overrides.hasWebAuthnPlatform : undefined,
      t
    });
    const autoDetected = !overrides.userAgent && !overrides.userAgentDataModel && !overrides.nativePlugin
      && typeof overrides.hasWebAuthnPlatform !== 'boolean';
    if (autoDetected) _cachedBioProfile = profile;
    return profile;
  }

  async function registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides = {}) {
    const D = securityDomain(), nav = getNavigatorObj(overrides);
    if (!nav || !nav.credentials || typeof nav.credentials.create !== 'function') {
      return { ok: false, unavailable: true, error: t('当前浏览器不支持设备通行密钥', 'Biometric passkey unsupported') };
    }
    if (typeof location !== 'undefined' && location.protocol === 'file:' && !overrides.navigator) {
      return { ok: false, unavailable: true, error: t('本地文件协议不支持设备通行密钥', 'Passkey requires HTTPS or localhost') };
    }
    const PubKeyCred = getPublicKeyCredCtor(overrides);
    if (PubKeyCred && typeof PubKeyCred.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      const avail = await PubKeyCred.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
      if (!avail) return { ok: false, unavailable: true, error: t('未检测到平台生物识别验证器', 'Platform authenticator unavailable') };
    }
    const st = getState(), activeWallet = wallet || st.getActiveWallet(), credId = activeWallet && activeWallet.webauthnCredentialId;
    const res = await D.runWebAuthnCeremony({
      credentials: nav.credentials,
      challenge: getRandomBytesCompat(32),
      rpId: (typeof location !== 'undefined' && location.hostname && !/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname)) ? location.hostname : 'localhost',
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

  // 与 Domain APP_LOCK_TIMEOUT_MS 对齐（唯一定义在 security.mjs）；旧 NearCAUI 仍导出这个常量。
  const APP_LOCK_TIMEOUT_MS = 60_000;
  const _appLockState = { locked: false, authenticating: false, backgroundedAt: 0, inBackground: false, lifecycleBound: false };
  const isWalletBiometricAllowed = (wallet) => securityDomain().isWalletBiometricAllowed(wallet);
  function isAppLocked() { return Boolean(_appLockState.locked); }

  function shouldEnableAppLockForWallet(wallet, overrides = {}) {
    if (!wallet) return false;
    const st = getState();
    const vaultActive = Boolean(st && st.vaultInitialized && st.vault);
    return securityDomain().shouldEnableAppLock({ wallet, vaultActive, nativePluginAvailable: Boolean(getNativeSecurityPlugin(overrides.nativePlugin)), hasWebAuthnCredential: Boolean(wallet.webauthnCredentialId) });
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
    const wasLocked = Boolean(_appLockState.locked), st = getState();
    _appLockState.locked = false;
    _appLockState.backgroundedAt = 0;
    setRootClass('nexus-locked', false);
    setLockChrome(false);
    const hasWallet = Boolean(st && st.getActiveWallet());
    if (st && st._deferredBootSync) {
      st._deferredBootSync = false;
      if (hasWallet) {
        if (typeof refreshAllBalancesAsync === 'function') refreshAllBalancesAsync(false).catch(() => {});
        if (typeof refreshPerpDataAsync === 'function') refreshPerpDataAsync(false).catch(() => {});
        if (typeof ensureStakingMetricsFresh === 'function') ensureStakingMetricsFresh(300_000);
        if (typeof handleForegroundResume === 'function') handleForegroundResume({ immediateBalanceSync: false, skipPerpAccountRefresh: true });
      }
    } else if (wasLocked && hasWallet && typeof handleForegroundResume === 'function') handleForegroundResume({ immediateBalanceSync: true });
  }

  function setBackgroundPrivacyBlur(enabled) {
    const st = getState();
    if (enabled && (!st.getActiveWallet() || _appLockState.authenticating)) return;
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
    _appLockState.locked = true;
    setRootClass('nexus-locked', true);
    setLockChrome(true, t('请通过生物识别或锁屏密码解锁', 'Unlock with Biometrics or Device Passcode'));
    if (autoPrompt && typeof unlockAppLockNow === 'function') unlockAppLockNow(overrides).catch(() => {});
    return true;
  }

  async function unlockAppLockNow(overrides = {}) {
    const D = securityDomain(), st = getState(), wallet = st.getActiveWallet();
    if (!wallet) { clearAppLock(); return true; }
    if (_appLockState.authenticating) return false;
    const statusEl = $('app-lock-status'), unlockBtn = $('btn-app-lock-unlock');
    if (unlockBtn) unlockBtn.disabled = true;
    if (statusEl) statusEl.textContent = t('正在验证身份...', 'Verifying identity...');
    const useVault = Boolean(st.vaultInitialized && st.vault), bioAllowed = isWalletBiometricAllowed(wallet);
    const profile = useVault || !bioAllowed ? { supported: false }
      : (getNativeSecurityPlugin(overrides.nativePlugin) ? { supported: true } : (_cachedBioProfile || await detectDeviceBiometricProfileAsync(overrides)));
    if (useVault) _appLockState.authenticating = true;
    try {
      const outcome = await D.runUnlockFlow({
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
        if (outcome.viaVault && typeof renderAll === 'function') renderAll();
        return true;
      }
      if (statusEl) statusEl.textContent = lockStatusText(outcome.status, outcome.error);
      return false;
    } finally {
      if (useVault) { _appLockState.authenticating = false; _appLockState.backgroundedAt = 0; }
      if (unlockBtn) unlockBtn.disabled = false;
    }
  }

  function handleAppVisibilityChange(isHidden, nowMs = Date.now(), overrides = {}) {
    const st = getState(), wallet = st.getActiveWallet();
    const decision = securityDomain().decideVisibilityChange({
      isHidden, nowMs, state: _appLockState, walletPresent: Boolean(wallet),
      appInBackground: typeof isAppInBackground === 'function' ? isAppInBackground() : false,
      shouldLock: Boolean(wallet) && shouldEnableAppLockForWallet(wallet, overrides)
    });
    Object.assign(_appLockState, decision.state);
    const fx = decision.effects;
    if (fx.pauseStreams) {
      if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); else if (typeof stopPerpLiveFeed === 'function') stopPerpLiveFeed();
      if (typeof stopOrderStatusPolling === 'function') stopOrderStatusPolling();
      if (typeof stopAutoPriceAndBalanceSync === 'function') stopAutoPriceAndBalanceSync({ fromBackground: true });
      if (typeof pausePerpOneClickDepositPolling === 'function') pausePerpOneClickDepositPolling();
    }
    if (fx.setBlur === true) setBackgroundPrivacyBlur(true);
    else if (fx.setBlur === false) setBackgroundPrivacyBlur(false);
    if (fx.clearLock) { clearAppLock(); return; }
    if (fx.reLock) { engageAppLock(true, overrides); return; }
    if (fx.resumeForeground && typeof handleForegroundResume === 'function') handleForegroundResume({ immediateBalanceSync: true });
  }

  function initAppSecurityLifecycle() {
    if (_appLockState.lifecycleBound || typeof document === 'undefined') return;
    _appLockState.lifecycleBound = true;
    document.addEventListener('visibilitychange', () => handleAppVisibilityChange(Boolean(document.hidden), Date.now()));
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('focus', () => handleAppVisibilityChange(false, Date.now()));
    const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (capApp && typeof capApp.addListener === 'function') {
      try {
        capApp.addListener('appStateChange', (stateInfo) => {
          const isActive = Boolean(stateInfo && stateInfo.isActive);
          if (typeof setCapAppBackgrounded === 'function') setCapAppBackgrounded(!isActive);
          handleAppVisibilityChange(!isActive, Date.now());
        });
      } catch (_) {}
    }
  }

  async function requestBiometricAuth(reason, wallet, overrides = {}) {
    const D = securityDomain();
    if (_appLockState.authenticating) return { ok: false, cancelled: true, busy: true, error: t('身份验证正在进行中', 'Authentication already in progress') };
    const promptReason = String(reason || t('请验证身份以继续', 'Authenticate to continue'));
    _appLockState.authenticating = true;
    try {
      const native = await D.attemptNativeDeviceAuth({ plugin: getNativeSecurityPlugin(overrides.nativePlugin), promptReason, t });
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
      _appLockState.authenticating = false;
      _appLockState.backgroundedAt = 0;
    }
  }

  // 设备能力不足时的友好提示（每次会话仅提示一次）；只建议开启系统锁屏，绝不要求应用内密码。
  function hintEnableDeviceLock() {
    if (_noDeviceAuthHinted) return;
    _noDeviceAuthHinted = true;
    showToast(t('建议在系统设置中开启锁屏密码或生物识别，以更好保护资产', 'Enable a device screen lock or biometrics in system settings to better protect your assets'));
  }

  async function verifySecurityAuthAsync(wallet, reason = '') {
    const D = securityDomain(), w = wallet || getState().getActiveWallet();
    const biometricAllowed = isWalletBiometricAllowed(w);
    const profile = w && biometricAllowed ? (_cachedBioProfile || await detectDeviceBiometricProfileAsync()) : null;
    const plan = D.planSensitiveAuth({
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
