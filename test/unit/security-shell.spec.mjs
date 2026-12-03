// security / crypto-engine / token-registry ESM 化后的真实行为验收：
// 1) 应用锁四态逐步断言：成功解锁 / 取消保持锁定 / 失败保持锁定 / 设备无锁屏提示后优雅放行；
// 2) 认证结果对象只含设备原生语义（method: native|webauthn），绝不含应用内 prompt / requiresPin 字段；
// 3) 锁定态敏感操作直接拒绝，且不会触发任何一次设备认证（签名闸门不会被弹窗绕过）；
// 4) crypto 与 token-registry 的 ESM 导出与 Infra 同一引用（改价对下游立即可见）。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSecurityFeature } from '../../src/app/store/security.mjs';
import * as securityHost from '../../src/app/store/security-host.mjs';
import * as deviceAuth from '../../src/infra/security/device-auth.mjs';
import { crypto as infraCrypto, clearPbkdf2Cache } from '../../src/infra/crypto/index.mjs';
import { getCryptoEngine, installCryptoGlobals } from '../../src/infra/crypto/surface.mjs';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.mjs';
import * as infra from '../../src/infra/index.mjs';
import { legacySurface } from '../../src/app/composition/nearca-ui.mjs';

const LOCK_IDS = ['app-lock-overlay', 'app-lock-status', 'btn-app-lock-unlock', 'app-privacy-shield'];

function makeFakeDocument() {
  const classes = new Set();
  const nodes = new Map();
  for (const id of LOCK_IDS) {
    nodes.set(id, {
      id,
      attrs: {},
      textContent: '',
      disabled: false,
      classList: { add() {}, remove() {} },
      setAttribute(name, value) { this.attrs[name] = value; },
      getAttribute(name) { return this.attrs[name]; }
    });
  }
  const document = {
    hidden: false,
    documentElement: {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c)
      }
    },
    getElementById: (id) => nodes.get(id) || null,
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => []
  };
  return { document, classes, nodes };
}

function makeState(wallet) {
  return {
    vaultInitialized: false,
    vault: null,
    lang: 'zh',
    wallets: [wallet],
    activeWalletId: wallet.id,
    getActiveWallet() { return wallet; },
    saveWallets() {}
  };
}

function makeNativePlugin(getResult) {
  return {
    async getSecurityCapabilities() {
      return { platform: 'ios', deviceModel: 'iPhone', biometryType: 'faceID', supportsBiometrics: true, supportsPasscode: true };
    },
    async authenticateWithBiometrics() { return getResult(); }
  };
}

function createTestSecurity(state, fake) {
  return createSecurityFeature({
    getState: () => state,
    t: (zh, en) => (state.lang === 'en' ? en : zh),
    $: (id) => fake.document.getElementById(id),
    getCrypto: () => infraCrypto,
    showToast: () => {},
    toUserFriendlyError: (err, zh) => (err && err.message) || zh,
    deviceAuth: {
      ...deviceAuth,
      getLocation: () => (typeof location !== 'undefined' ? location : null)
    }
  });
}

const WALLET = { id: 'w_security_shell', name: 'Shell Wallet', webauthnCredentialId: 'cred-1' };
let prevDoc;
let prevWin;
let fake;
let state;
let sec;

beforeEach(() => {
  prevDoc = globalThis.document;
  prevWin = globalThis.window;
  fake = makeFakeDocument();
  globalThis.document = fake.document;
  state = makeState(WALLET);
  sec = createTestSecurity(state, fake);
});

afterEach(() => {
  if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
});

describe('应用锁四态（store/security → Domain + Infra deviceAuth）', () => {
  it('成功 → 取消 → 失败 → 无锁屏 逐步断言；取消/失败保持锁定且不产生签名授权', async () => {
    let authResult = { authenticated: true, type: 'faceID' };
    let authCalls = 0;
    globalThis.window = {
      Capacitor: {
        Plugins: {
          NativeSecurity: makeNativePlugin(() => { authCalls += 1; return authResult; })
        }
      }
    };

    // 1) 成功解锁
    expect(sec.shouldEnableAppLockForWallet(WALLET)).toBe(true);
    expect(sec.engageAppLock(false)).toBe(true);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    expect(await sec.unlockAppLockNow()).toBe(true);
    expect(authCalls).toBe(1);
    expect(fake.classes.has('nexus-locked')).toBe(false);

    // 2) 取消：保持锁定，状态文案为「已取消验证」
    sec.engageAppLock(false);
    authResult = { authenticated: false, code: 'AUTH_CANCELLED', error: 'Cancelled' };
    expect(await sec.unlockAppLockNow()).toBe(false);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    expect(fake.nodes.get('app-lock-status').textContent).toContain('已取消');

    // 3) 失败：保持锁定，状态文案为通用失败提示（不是「正在验证身份」）
    authResult = { authenticated: false, error: 'Biometric authentication failed' };
    expect(await sec.unlockAppLockNow()).toBe(false);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    const failedText = fake.nodes.get('app-lock-status').textContent;
    expect(failedText).not.toBe('');
    expect(failedText).not.toContain('正在验证身份');

    // 锁定态敏感操作：直接拒绝，且不额外触发一次设备认证（0 次签名闸门开启）
    const callsBeforeGuardedAction = authCalls;
    expect(await sec.verifySecurityAuthAsync(WALLET, 'Confirm transfer')).toBe(false);
    expect(authCalls).toBe(callsBeforeGuardedAction);
    expect(fake.classes.has('nexus-locked')).toBe(true);

    // 4) 设备无锁屏：提示开启系统锁屏后优雅放行（绝不改成应用内密码）
    delete globalThis.window.Capacitor;
    expect(await sec.unlockAppLockNow()).toBe(true);
    expect(fake.classes.has('nexus-locked')).toBe(false);
    expect(authCalls).toBe(callsBeforeGuardedAction);
  });
});

describe('认证结果对象只含设备原生语义', () => {
  it('native 成功 / 取消 / WebAuthn 不可用 三类结果都不含 prompt / requiresPin 字段', async () => {
    const nativeOk = await sec.requestBiometricAuth('reason', WALLET, {
      nativePlugin: makeNativePlugin(() => ({ authenticated: true, type: 'faceID' }))
    });
    expect(nativeOk).toMatchObject({ ok: true, method: 'native' });

    const nativeCancel = await sec.requestBiometricAuth('reason', WALLET, {
      nativePlugin: makeNativePlugin(() => ({ authenticated: false, code: 'AUTH_CANCELLED', error: 'Cancelled' }))
    });
    expect(nativeCancel).toMatchObject({ ok: false, cancelled: true });

    const webauthnUnavailable = await sec.requestBiometricAuth('reason', WALLET, { navigator: {} });
    expect(webauthnUnavailable).toMatchObject({ ok: false, unavailable: true });

    for (const result of [nativeOk, nativeCancel, webauthnUnavailable]) {
      expect(Object.prototype.hasOwnProperty.call(result, 'prompt')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(result, 'requiresPin')).toBe(false);
      expect(result.method === undefined || ['native', 'webauthn'].includes(result.method)).toBe(true);
    }

    // 唯一出口面与三层实现面里不存在任何应用内 PIN / 密码 API（AGENTS §9）。
    const uiSurface = legacySurface.ui;
    expect(typeof securityHost.verifySecurityAuthAsync).toBe('function');
    expect(typeof uiSurface.verifySecurityAuthAsync).toBe('function');
    expect(Object.keys(uiSurface).filter((key) => /^(pin|password)/i.test(key))).toEqual([]);
    const layers = [
      await import('../../src/app/store/security.mjs'),
      await import('../../src/domain/wallet/security.mjs'),
      await import('../../src/infra/security/device-auth.mjs')
    ];
    for (const mod of layers) {
      expect(Object.keys(mod).filter((key) => /^(pin|password)/i.test(key))).toEqual([]);
    }
  });
});

describe('叶子壳 ESM 化：唯一实现与同一引用', () => {
  it('crypto 引擎导出与 Infra.crypto 是同一对象', () => {
    expect(getCryptoEngine()).toBe(infra.crypto);
    expect(infraCrypto).toBe(infra.crypto);
    expect(clearPbkdf2Cache).toBe(infra.clearPbkdf2Cache);
    const root = {};
    const engine = installCryptoGlobals({ root });
    expect(engine).toBe(infra.crypto);
    expect(root.__clearPbkdf2Cache).toBe(clearPbkdf2Cache);
    expect(Object.keys(engine)).toEqual(Object.keys(infra.crypto));
    expect(typeof engine.sha256Bytes).toBe('function');
  });

  it('TOKEN_REGISTRY 与 Infra 转发同一原对象：改价原地回填对下游立即可见', () => {
    expect(TOKEN_REGISTRY.UNIFIED_CORE_TOKENS).toBe(infra.UNIFIED_CORE_TOKENS);
    expect(TOKEN_REGISTRY.setLiveDefuseTokens).toBe(infra.setLiveDefuseTokens);
    expect(TOKEN_REGISTRY.resolveTokenIcon).toBe(infra.resolveTokenIcon);

    const core = TOKEN_REGISTRY.findTokenByAssetId('nep141:wrap.near');
    const prevPrice = core ? core.price : null;
    try {
      TOKEN_REGISTRY.setLiveDefuseTokens([{ assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', price: 7.77 }]);
      expect(core.price).toBe(7.77);
      expect(infra.findTokenByAssetId('nep141:wrap.near').price).toBe(7.77);
    } finally {
      TOKEN_REGISTRY.setLiveDefuseTokens([]);
      if (core) core.price = prevPrice;
    }
  });
});
