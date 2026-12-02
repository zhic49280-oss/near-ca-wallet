import { describe, it, expect, vi } from 'vitest';
import {
  APP_LOCK_ACTIONS,
  APP_LOCK_STATUS,
  APP_LOCK_TIMEOUT_MS,
  AUTH_PROMPT_KINDS,
  SENSITIVE_ACTION_CODES,
  attemptNativeDeviceAuth,
  buildBiometricProfile,
  classifyAuthOutcome,
  collectBiometricProfile,
  decideVisibilityChange,
  evaluateBiometricUnlockOutcome,
  evaluateVaultUnlockOutcome,
  isWalletBiometricAllowed,
  planSensitiveAuth,
  randomBytes,
  runSensitiveAction,
  runUnlockFlow,
  runWebAuthnCeremony,
  shouldEnableAppLock
} from '../../src/domain/wallet/security.mjs';

const zh = (z) => z;
const IDLE_STATE = Object.freeze({ locked: false, authenticating: false, backgroundedAt: 0, inBackground: false });

describe('security domain · 解锁闸门四条路径（成功 / 取消 / 失败 / 无锁屏）', () => {
  it('成功解锁：设备原生验证通过 → UNLOCK，状态 UNLOCKED', async () => {
    const verify = vi.fn(async () => ({ ok: true, method: 'native', biometryType: 'faceID' }));
    const outcome = await runUnlockFlow({ walletPresent: true, profileSupported: true, verify });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(outcome.action).toBe(APP_LOCK_ACTIONS.UNLOCK);
    expect(outcome.status).toBe(APP_LOCK_STATUS.UNLOCKED);
    expect(outcome.hint).toBe(false);
  });

  it('取消验证：保持锁定（STAY_LOCKED / CANCELLED），不会顺带解锁', async () => {
    const outcome = await runUnlockFlow({
      walletPresent: true,
      profileSupported: true,
      verify: async () => ({ ok: false, cancelled: true, error: 'Biometric verification cancelled' })
    });
    expect(outcome.action).toBe(APP_LOCK_ACTIONS.STAY_LOCKED);
    expect(outcome.status).toBe(APP_LOCK_STATUS.CANCELLED);
    expect(outcome.hint).toBe(false);
  });

  it('验证失败：保持锁定（STAY_LOCKED / FAILED）', async () => {
    const outcome = await runUnlockFlow({
      walletPresent: true,
      profileSupported: true,
      verify: async () => ({ ok: false, error: 'Biometric authentication failed' })
    });
    expect(outcome.action).toBe(APP_LOCK_ACTIONS.STAY_LOCKED);
    expect(outcome.status).toBe(APP_LOCK_STATUS.FAILED);
  });

  it('设备无锁屏（无可用平台验证器）：提示后优雅放行，绝不阻塞、绝不改成应用内密码', async () => {
    const verify = vi.fn(async () => ({ ok: true }));
    const outcome = await runUnlockFlow({ walletPresent: true, profileSupported: false, verify });
    expect(verify).not.toHaveBeenCalled();
    expect(outcome.action).toBe(APP_LOCK_ACTIONS.GRACEFUL_PASS);
    expect(outcome.status).toBe(APP_LOCK_STATUS.AUTH_UNAVAILABLE);
  });

  it('验证器临时不可用（AUTH_UNAVAILABLE）：优雅放行并提示开启系统锁屏', async () => {
    const outcome = await runUnlockFlow({
      walletPresent: true,
      profileSupported: true,
      verify: async () => ({ ok: false, unavailable: true, code: 'AUTH_UNAVAILABLE', error: 'not enrolled' })
    });
    expect(outcome.action).toBe(APP_LOCK_ACTIONS.GRACEFUL_PASS);
    expect(outcome.hint).toBe(true);
  });

  it('逐步推进：锁定 → 取消仍锁定 → 重试成功才解锁', async () => {
    let authResult = { ok: false, cancelled: true, error: 'cancelled' };
    const verify = async () => authResult;
    const first = await runUnlockFlow({ walletPresent: true, profileSupported: true, verify });
    expect(first.action).toBe(APP_LOCK_ACTIONS.STAY_LOCKED);
    authResult = { ok: true, method: 'native' };
    const second = await runUnlockFlow({ walletPresent: true, profileSupported: true, verify });
    expect(second.action).toBe(APP_LOCK_ACTIONS.UNLOCK);
  });

  it('Vault 分支：解锁失败保持锁定；仅设备能力不可用时提示开启锁屏', async () => {
    const cancelled = await runUnlockFlow({
      walletPresent: true,
      useVault: true,
      unlockVault: async () => { const e = new Error('cancelled'); e.code = 'AUTH_CANCELLED'; throw e; }
    });
    expect(cancelled.action).toBe(APP_LOCK_ACTIONS.STAY_LOCKED);
    expect(cancelled.status).toBe(APP_LOCK_STATUS.CANCELLED);
    expect(cancelled.viaVault).toBe(true);

    const unavailable = await runUnlockFlow({
      walletPresent: true,
      useVault: true,
      unlockVault: async () => { const e = new Error('passcode not set'); e.code = 'AUTH_UNAVAILABLE'; throw e; }
    });
    expect(unavailable.action).toBe(APP_LOCK_ACTIONS.STAY_LOCKED);
    expect(unavailable.status).toBe(APP_LOCK_STATUS.AUTH_UNAVAILABLE);
    expect(unavailable.hint).toBe(true);
  });

  it('Vault 分支：unlockVault 成功即解锁，且 Domain 拿不到解密载荷（端口只返回 void）', async () => {
    let captured = 'sentinel';
    const outcome = await runUnlockFlow({
      walletPresent: true,
      useVault: true,
      unlockVault: async () => { captured = undefined; return undefined; }
    });
    expect(captured).toBeUndefined();
    expect(outcome.action).toBe(APP_LOCK_ACTIONS.UNLOCK);
    expect(outcome.viaVault).toBe(true);
  });

  it('无钱包：直接放行（NO_WALLET），不触发任何验证', async () => {
    const verify = vi.fn(async () => ({ ok: true }));
    const outcome = await runUnlockFlow({ walletPresent: false, profileSupported: true, verify });
    expect(verify).not.toHaveBeenCalled();
    expect(outcome.status).toBe(APP_LOCK_STATUS.NO_WALLET);
  });
});

describe('security domain · 红线：任何分支都不存在应用内 PIN / 独立密码验证', () => {
  const ACTIONS = new Set(Object.values(APP_LOCK_ACTIONS));

  it('验证方式枚举只允许设备原生一种，且不存在 PIN 相关出口', () => {
    expect(Object.keys(AUTH_PROMPT_KINDS)).toEqual(['DEVICE_NATIVE']);
    expect(Object.values(AUTH_PROMPT_KINDS).join()).not.toMatch(/pin|passcode-entry|password-entry/i);
  });

  it('全部输入组合的判定结果只落在三个终态，且不携带任何 PIN 提示字段', async () => {
    const authResults = [
      null,
      { ok: true },
      { ok: false, cancelled: true, error: 'cancelled' },
      { ok: false, error: 'fail' },
      { ok: false, unavailable: true, code: 'AUTH_UNAVAILABLE' },
      { ok: false, error: 'PIN required' },
      { ok: false, prompt: 'pin', error: 'enter 6-digit PIN' }
    ];
    for (const walletPresent of [true, false]) {
      for (const profileSupported of [true, false]) {
        for (const authResult of authResults) {
          const outcome = await runUnlockFlow({
            walletPresent,
            profileSupported,
            verify: async () => authResult
          });
          expect(ACTIONS.has(outcome.action)).toBe(true);
          expect(Object.keys(outcome)).not.toContain('prompt');
          expect(Object.keys(outcome)).not.toContain('requiresPin');
          expect(JSON.stringify(outcome)).not.toMatch(/"prompt"\s*:\s*"pin"/i);
        }
      }
    }
  });

  it('带 PIN 字样的失败结果只会保持锁定，绝不会被当成解锁手段', async () => {
    const outcome = await runUnlockFlow({
      walletPresent: true,
      profileSupported: true,
      verify: async () => ({ ok: false, error: 'enter 6-digit PIN' })
    });
    expect(outcome.action).toBe(APP_LOCK_ACTIONS.STAY_LOCKED);
    expect(outcome.status).toBe(APP_LOCK_STATUS.FAILED);
  });

  it('evaluateBiometricUnlockOutcome 直接输入也不产生 PIN 分支', () => {
    const outcomes = [
      evaluateBiometricUnlockOutcome({ walletPresent: true, profileSupported: true, authResult: { ok: true } }),
      evaluateBiometricUnlockOutcome({ walletPresent: true, profileSupported: true, authResult: { ok: false, cancelled: true } }),
      evaluateBiometricUnlockOutcome({ walletPresent: true, profileSupported: true, authResult: { ok: false, error: 'x' } }),
      evaluateBiometricUnlockOutcome({ walletPresent: true, profileSupported: false }),
      evaluateVaultUnlockOutcome({ ok: false, error: { code: 'AUTH_UNAVAILABLE' } })
    ];
    for (const o of outcomes) {
      expect(ACTIONS.has(o.action)).toBe(true);
      expect(typeof o.hint).toBe('boolean');
    }
  });
});

describe('security domain · 敏感操作未解锁时 0 次签名调用', () => {
  it('锁定态：plan 直接 blocked，execute / authorize 一次都不执行', async () => {
    const execute = vi.fn(async () => 'signed-tx');
    const authorize = vi.fn(async () => true);
    const plan = planSensitiveAuth({ walletPresent: true, locked: true, biometricAllowed: true, profileSupported: true });
    expect(plan.blocked).toBe(true);
    const res = await runSensitiveAction({ plan, authorize, execute });
    expect(res.ok).toBe(false);
    expect(res.code).toBe(SENSITIVE_ACTION_CODES.LOCKED);
    expect(execute).not.toHaveBeenCalled();
    expect(authorize).not.toHaveBeenCalled();
  });

  it('未解锁且用户取消验证：依旧 0 次签名调用', async () => {
    const execute = vi.fn(async () => 'signed-tx');
    const plan = planSensitiveAuth({ walletPresent: true, locked: false, biometricAllowed: true, profileSupported: true });
    expect(plan.requiresAuth).toBe(true);
    const res = await runSensitiveAction({ plan, authorize: async () => false, execute });
    expect(res.code).toBe(SENSITIVE_ACTION_CODES.AUTH_DENIED);
    expect(execute).not.toHaveBeenCalled();
  });

  it('已解锁 + 验证通过：只执行一次签名', async () => {
    const execute = vi.fn(async () => 'signed-tx');
    const plan = planSensitiveAuth({ walletPresent: true, locked: false, biometricAllowed: true, profileSupported: true });
    const res = await runSensitiveAction({ plan, authorize: async () => true, execute });
    expect(res.ok).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(res.result).toBe('signed-tx');
  });

  it('无钱包 / 免验证（生物识别关闭、无锁屏）都按既有产品取舍处理', async () => {
    const noWallet = planSensitiveAuth({ walletPresent: false });
    expect(noWallet.blocked).toBe(true);
    const unlocked = await runSensitiveAction({ plan: noWallet, execute: vi.fn() });
    expect(unlocked.code).toBe(SENSITIVE_ACTION_CODES.NO_WALLET);

    expect(planSensitiveAuth({ walletPresent: true, locked: false, biometricAllowed: false }).requiresAuth).toBe(false);
    expect(planSensitiveAuth({ walletPresent: true, locked: false, profileSupported: false }).reason).toBe('NO_DEVICE_LOCK');
  });
});

describe('security domain · 前后台锁定状态机', () => {
  it('无钱包：清锁并撤回遮罩', () => {
    const d = decideVisibilityChange({ isHidden: true, nowMs: 10, state: IDLE_STATE, walletPresent: false });
    expect(d.effects.clearLock).toBe(true);
    expect(d.effects.setBlur).toBe(false);
    expect(d.state.inBackground).toBe(true);
  });

  it('切入后台：暂停流 + 遮罩，并记录后台时间', () => {
    const d = decideVisibilityChange({ isHidden: true, nowMs: 1000, state: IDLE_STATE, walletPresent: true });
    expect(d.effects.pauseStreams).toBe(true);
    expect(d.effects.setBlur).toBe(true);
    expect(d.state.backgroundedAt).toBe(1000);
  });

  it('后台 < 60s 回前台：不重新上锁，只补一次同步', () => {
    const hidden = decideVisibilityChange({ isHidden: true, nowMs: 1000, state: IDLE_STATE, walletPresent: true });
    const back = decideVisibilityChange({ isHidden: false, nowMs: 1000 + APP_LOCK_TIMEOUT_MS - 1, state: hidden.state, walletPresent: true, shouldLock: true });
    expect(back.effects.reLock).toBe(false);
    expect(back.effects.resumeForeground).toBe(true);
    expect(back.effects.setBlur).toBe(false);
  });

  it('后台 >= 60s 回前台：重新上锁并自动唤起验证', () => {
    const hidden = decideVisibilityChange({ isHidden: true, nowMs: 1000, state: IDLE_STATE, walletPresent: true });
    const back = decideVisibilityChange({ isHidden: false, nowMs: 1000 + APP_LOCK_TIMEOUT_MS, state: hidden.state, walletPresent: true, shouldLock: true });
    expect(back.effects.reLock).toBe(true);
    expect(back.effects.autoPrompt).toBe(true);
    expect(back.effects.resumeForeground).toBe(false);
  });

  it('超时但不应启用锁（生物识别关闭）：不上锁，只补同步', () => {
    const hidden = decideVisibilityChange({ isHidden: true, nowMs: 0, state: IDLE_STATE, walletPresent: true });
    const back = decideVisibilityChange({ isHidden: false, nowMs: APP_LOCK_TIMEOUT_MS + 5, state: hidden.state, walletPresent: true, shouldLock: false });
    expect(back.effects.reLock).toBe(false);
    expect(back.effects.resumeForeground).toBe(true);
  });

  it('重复前台事件（原生层抖动）不重复同步；验证中切回不改遮罩', () => {
    const first = decideVisibilityChange({ isHidden: false, nowMs: 5000, state: IDLE_STATE, walletPresent: true });
    expect(first.effects.resumeForeground).toBe(false);
    const bgStill = decideVisibilityChange({ isHidden: false, nowMs: 5001, state: IDLE_STATE, walletPresent: true, appInBackground: true });
    expect(bgStill.effects.resumeForeground).toBe(false);
    expect(bgStill.effects.setBlur).toBe(null);
    const authing = decideVisibilityChange({ isHidden: true, nowMs: 6000, state: { ...IDLE_STATE, authenticating: true }, walletPresent: true });
    expect(authing.effects.setBlur).toBe(null);
    expect(authing.state.backgroundedAt).toBe(0);
  });
});

describe('security domain · 设备能力整形与认证失败分类', () => {
  it('Android 多品牌归类（Xiaomi / Huawei / Honor / Samsung / Pixel）', () => {
    const xiaomi = buildBiometricProfile({ userAgent: 'Mozilla/5.0 (Linux; Android 14; 24031PN0DC Build/UKQ1) AppleWebKit/537.36' });
    expect(xiaomi.platform).toBe('android');
    expect(xiaomi.deviceModel).toMatch(/Xiaomi.*24031PN0DC/);
    expect(buildBiometricProfile({ userAgent: 'Mozilla/5.0 (Linux; Android 12; NOH-AN00 Build/HUAWEINOH-AN00)' }).brand).toBe('Huawei');
    expect(buildBiometricProfile({ userAgent: 'Mozilla/5.0 (Linux; Android 14; HONOR BVL-AN16 Build/HONORBVL)' }).brand).toBe('Honor');
    expect(buildBiometricProfile({ userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S9280 Build/UP1A)' }).brand).toBe('Samsung');
    expect(buildBiometricProfile({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro Build/AP3A)' }).brand).toBe('Google Pixel');
  });

  it('iOS / Windows / macOS 走设备原生锁屏文案，Web 无验证器时 supported=false', () => {
    const ios = buildBiometricProfile({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)' });
    expect(ios.platform).toBe('ios');
    expect(ios.methodsText).toMatch(/Face ID \/ Touch ID/);
    expect(buildBiometricProfile({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }).methodsText).toMatch(/Windows Hello/);
    expect(buildBiometricProfile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }).methodsText).toMatch(/Touch ID/);
    expect(buildBiometricProfile({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }).supported).toBe(false);
  });

  it('原生插件能力快照优先：指纹/人脸/锁屏凭据进入 methods 且 supported=true', () => {
    const profile = buildBiometricProfile({
      userAgent: 'Dalvik/2.1.0 (Linux; Android 14)',
      nativeInfo: { platform: 'android', brand: 'Xiaomi', model: '24031PN0DC', hasFingerprint: true, hasFace: true, supportsPasscode: true, supportsBiometrics: true },
      nativeAuthAvailable: true,
      t: (_z, en) => en
    });
    expect(profile.nativeAvailable).toBe(true);
    expect(profile.methodsText).toMatch(/Fingerprint/);
    expect(profile.methodsText).toMatch(/Face Unlock/);
    expect(profile.supported).toBe(true);
  });

  it('collectBiometricProfile 通过注入端口读取能力，不抛出', async () => {
    const plugin = {
      getSecurityCapabilities: async () => ({ platform: 'ios', supportsBiometrics: true, supportsPasscode: true }),
      authenticateWithBiometrics: async () => ({ authenticated: true })
    };
    const p1 = await collectBiometricProfile({ nativePlugin: plugin, userAgent: 'Mozilla/5.0 (iPhone)' });
    expect(p1.nativeAvailable).toBe(true);

    const throwing = { getSecurityCapabilities: async () => { throw new Error('nope'); } };
    const p2 = await collectBiometricProfile({ nativePlugin: throwing, userAgent: 'Mozilla/5.0 (iPhone)' });
    expect(p2.platform).toBe('ios');

    const authenticator = { isUserVerifyingPlatformAuthenticatorAvailable: async () => true };
    const p3 = await collectBiometricProfile({ platformAuthenticator: authenticator, userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
    expect(p3.hasWebAuthnPlatform).toBe(true);
    expect(p3.supported).toBe(true);
  });

  it('认证失败分类：取消 / 不可用 / 普通失败互斥且不可用优先', () => {
    expect(classifyAuthOutcome({ name: 'NotAllowedError', message: 'The operation either timed out or was not allowed' }).cancelled).toBe(true);
    expect(classifyAuthOutcome({ name: 'AbortError' }).cancelled).toBe(true);
    expect(classifyAuthOutcome({ code: 'AUTH_UNAVAILABLE' }).unavailable).toBe(true);
    expect(classifyAuthOutcome({ name: 'SecurityError', hasRegisteredCredential: false }).unavailable).toBe(true);
    expect(classifyAuthOutcome({ name: 'SecurityError', hasRegisteredCredential: true }).unavailable).toBe(false);
    const both = classifyAuthOutcome({ code: 'AUTH_UNAVAILABLE', message: 'cancelled' });
    expect(both.reason).toBe('UNAVAILABLE');
    expect(classifyAuthOutcome({ message: 'fail' }).reason).toBe('FAILED');
  });

  it('randomBytes 返回指定长度且每次不同', () => {
    const a = randomBytes(32);
    const b = randomBytes(32);
    expect(a.length).toBe(32);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });
});

describe('security domain · WebAuthn 仪式与原生验证端口', () => {
  it('首次启用：注册平台验证器并返回 credentialId', async () => {
    const credentials = { create: vi.fn(async (opts) => ({ rawId: new Uint8Array([1, 2, 3]), opts })) , get: vi.fn() };
    const res = await runWebAuthnCeremony({ credentials, challenge: randomBytes(32), rpId: 'localhost', userId: randomBytes(16), userLabel: 'w1' });
    expect(res.ok).toBe(true);
    expect(res.registered).toBe(true);
    expect(credentials.create).toHaveBeenCalledTimes(1);
    expect(credentials.get).not.toHaveBeenCalled();
  });

  it('已注册凭证：走断言并把 credentialId 转成 allowCredentials 字节', async () => {
    const seen = [];
    const credentials = {
      create: vi.fn(),
      get: vi.fn(async (opts) => { seen.push(opts.publicKey.allowCredentials[0].id); return { rawId: new Uint8Array([9, 8, 7]) }; })
    };
    const res = await runWebAuthnCeremony({ credentials, challenge: randomBytes(32), rpId: 'localhost', existingCredentialId: 'AQID' });
    expect(res.ok).toBe(true);
    expect(res.registered).toBe(false);
    expect(Array.from(seen[0])).toEqual([1, 2, 3]);
    expect(credentials.create).not.toHaveBeenCalled();
  });

  it('用户取消（NotAllowedError）→ cancelled，不注册新凭证', async () => {
    const credentials = { create: vi.fn(), get: vi.fn(async () => { const e = new Error('cancel'); e.name = 'NotAllowedError'; throw e; }) };
    const res = await runWebAuthnCeremony({ credentials, challenge: randomBytes(32), rpId: 'localhost', existingCredentialId: 'AQID' });
    expect(res.ok).toBe(false);
    expect(res.cancelled).toBe(true);
    expect(res.unavailable).toBe(false);
  });

  it('无凭证端口 → unavailable；原生插件优先且失败码被归类', async () => {
    const res = await runWebAuthnCeremony({ credentials: null, challenge: randomBytes(32) });
    expect(res.unavailable).toBe(true);

    const plugin = { authenticateWithBiometrics: async () => ({ authenticated: false, code: 'AUTH_CANCELLED' }) };
    const native = await attemptNativeDeviceAuth({ plugin, promptReason: 'unlock', t: zh });
    expect(native.supported).toBe(true);
    expect(native.ok).toBe(false);
    expect(native.cancelled).toBe(true);

    const noPlugin = await attemptNativeDeviceAuth({ plugin: null });
    expect(noPlugin.supported).toBe(false);

    const throwing = { authenticateWithBiometrics: async () => { const e = new Error('passcode not set'); throw e; } };
    const threw = await attemptNativeDeviceAuth({ plugin: throwing });
    expect(threw.threw).toBe(true);
    expect(threw.unavailable).toBe(true);
  });
});

describe('security domain · 应用锁启用条件', () => {
  it('Vault 已初始化必然启用；biometricEnabled=false 或无私钥能力则不启用', () => {
    expect(shouldEnableAppLock({ wallet: { id: 'w' }, vaultActive: true })).toBe(true);
    expect(shouldEnableAppLock({ wallet: { id: 'w', biometricEnabled: false }, vaultActive: true })).toBe(true);
    expect(shouldEnableAppLock({ wallet: { id: 'w', biometricEnabled: false }, nativePluginAvailable: true })).toBe(false);
    expect(shouldEnableAppLock({ wallet: { id: 'w' }, nativePluginAvailable: true })).toBe(true);
    expect(shouldEnableAppLock({ wallet: { id: 'w', webauthnCredentialId: 'cred' } })).toBe(true);
    expect(shouldEnableAppLock({ wallet: null })).toBe(false);
    expect(isWalletBiometricAllowed({ biometricEnabled: false })).toBe(false);
    expect(isWalletBiometricAllowed({})).toBe(true);
  });
});
