// 010-security / crypto-engine / token-registry ESM 化后的真实行为验收：
// 1) 应用锁四态逐步断言：成功解锁 / 取消保持锁定 / 失败保持锁定 / 设备无锁屏提示后优雅放行；
// 2) 认证结果对象只含设备原生语义（method: native|webauthn），绝不含应用内 prompt / requiresPin 字段；
// 3) 锁定态敏感操作直接拒绝，且不会触发任何一次设备认证（签名闸门不会被弹窗绕过）；
// 4) NearCACrypto ≡ NearCAInfra.crypto 同一引用；NearCATokens 只转发 Infra 原对象（改价对旧消费者可见）。
//
// 前置：先 npm run build（本测试加载真实拼接产物 src/ui-controller.js / crypto-engine.js / token-registry.js）。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { installCryptoGlobals } from '../../src/infra/crypto/surface.mjs';

const require = createRequire(import.meta.url);

require('../../src/app-bundle.js').crypto;
const infra = require('../../src/app-bundle.js').infra;
const tokenRegistry = require('../../src/app-bundle.js').tokens;
const ui = require('../../src/app-bundle.js').ui;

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

const WALLET = { id: 'w_security_shell', name: 'Shell Wallet', webauthnCredentialId: 'cred-1' };
let prevDoc;
let prevWin;
let prevState;
let fake;

beforeEach(() => {
  prevDoc = globalThis.document;
  prevWin = globalThis.window;
  prevState = globalThis.NearCAState;
  fake = makeFakeDocument();
  globalThis.document = fake.document;
  globalThis.NearCAState = makeState(WALLET);
});

afterEach(() => {
  if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  if (prevState === undefined) delete globalThis.NearCAState; else globalThis.NearCAState = prevState;
});

describe('应用锁四态（010-security 薄桥 → ESM 模块 → Domain）', () => {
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
    expect(ui.shouldEnableAppLockForWallet(WALLET)).toBe(true);
    expect(ui.engageAppLock(false)).toBe(true);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    expect(await ui.unlockAppLockNow()).toBe(true);
    expect(authCalls).toBe(1);
    expect(fake.classes.has('nexus-locked')).toBe(false);

    // 2) 取消：保持锁定，状态文案为「已取消验证」
    ui.engageAppLock(false);
    authResult = { authenticated: false, code: 'AUTH_CANCELLED', error: 'Cancelled' };
    expect(await ui.unlockAppLockNow()).toBe(false);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    expect(fake.nodes.get('app-lock-status').textContent).toContain('已取消');

    // 3) 失败：保持锁定，状态文案为通用失败提示（不是「正在验证身份」）
    authResult = { authenticated: false, error: 'Biometric authentication failed' };
    expect(await ui.unlockAppLockNow()).toBe(false);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    const failedText = fake.nodes.get('app-lock-status').textContent;
    expect(failedText).not.toBe('');
    expect(failedText).not.toContain('正在验证身份');

    // 锁定态敏感操作：直接拒绝，且不额外触发一次设备认证（0 次签名闸门开启）
    const callsBeforeGuardedAction = authCalls;
    expect(await ui.verifySecurityAuthAsync(WALLET, 'Confirm transfer')).toBe(false);
    expect(authCalls).toBe(callsBeforeGuardedAction);
    expect(fake.classes.has('nexus-locked')).toBe(true);

    // 4) 设备无锁屏：提示开启系统锁屏后优雅放行（绝不改成应用内密码）
    delete globalThis.window.Capacitor;
    expect(await ui.unlockAppLockNow()).toBe(true);
    expect(fake.classes.has('nexus-locked')).toBe(false);
    expect(authCalls).toBe(callsBeforeGuardedAction);
  });
});

describe('认证结果对象只含设备原生语义', () => {
  it('native 成功 / 取消 / WebAuthn 不可用 三类结果都不含 prompt / requiresPin 字段', async () => {
    const nativeOk = await ui.requestBiometricAuth('reason', WALLET, {
      nativePlugin: makeNativePlugin(() => ({ authenticated: true, type: 'faceID' }))
    });
    expect(nativeOk).toMatchObject({ ok: true, method: 'native' });

    const nativeCancel = await ui.requestBiometricAuth('reason', WALLET, {
      nativePlugin: makeNativePlugin(() => ({ authenticated: false, code: 'AUTH_CANCELLED', error: 'Cancelled' }))
    });
    expect(nativeCancel).toMatchObject({ ok: false, cancelled: true });

    const webauthnUnavailable = await ui.requestBiometricAuth('reason', WALLET, { navigator: {} });
    expect(webauthnUnavailable).toMatchObject({ ok: false, unavailable: true });

    for (const result of [nativeOk, nativeCancel, webauthnUnavailable]) {
      expect(Object.prototype.hasOwnProperty.call(result, 'prompt')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(result, 'requiresPin')).toBe(false);
      expect(result.method === undefined || ['native', 'webauthn'].includes(result.method)).toBe(true);
    }

    // 唯一出口面里不存在任何应用内 PIN / 密码 API（AGENTS §9）。
    // security 已下沉（app/store + infra/security）：旧 NearCASecurity 全局桥随迁移删除，
    // 旧出口只剩 surface/security.mjs 注入到 NearCAUI 的同名转发。
    expect(globalThis['Near' + 'CASecurity']).toBeUndefined();
    const api = globalThis.NearCAUI;
    expect(api && typeof api.verifySecurityAuthAsync).toBe('function');
    // 三层实现面（store / domain / infra）都不存在应用内 PIN/密码入口。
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
  it('NearCACrypto 与 NearCAInfra.crypto 是同一对象（浏览器/Node 出口一致）', () => {
    expect(globalThis.NearCACrypto).toBe(infra.crypto);
    expect(require('../../src/app-bundle.js').crypto).toBe(infra.crypto);
    expect(globalThis.__clearPbkdf2Cache).toBe(infra.clearPbkdf2Cache);
    // 重新安装（幂等）：返回引擎本身并写同一引用到宿主；键集合与打包产物逐字一致
    // （Vitest 里 Vite 的 ESM 图与 require 的打包产物是两个模块实例，故这里比对键集合而不是跨图身份）。
    const root = {};
    const engine = installCryptoGlobals({ root });
    expect(root.NearCACrypto).toBe(engine);
    expect(root.__clearPbkdf2Cache).toBeTypeOf('function');
    expect(Object.keys(engine)).toEqual(Object.keys(infra.crypto));
    expect(typeof engine.sha256Bytes).toBe('function');
  });

  it('NearCATokens 只转发 Infra 原对象：改价原地回填对旧消费者立即可见', () => {
    expect(globalThis.NearCATokens).toBe(tokenRegistry);
    expect(tokenRegistry.UNIFIED_CORE_TOKENS).toBe(infra.UNIFIED_CORE_TOKENS);
    expect(tokenRegistry.setLiveDefuseTokens).toBe(infra.setLiveDefuseTokens);
    expect(tokenRegistry.resolveTokenIcon).toBe(infra.resolveTokenIcon);

    const core = tokenRegistry.findTokenByAssetId('nep141:wrap.near');
    const prevPrice = core ? core.price : null;
    try {
      tokenRegistry.setLiveDefuseTokens([{ assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', price: 7.77 }]);
      expect(core.price).toBe(7.77);
      expect(infra.findTokenByAssetId('nep141:wrap.near').price).toBe(7.77);
    } finally {
      tokenRegistry.setLiveDefuseTokens([]);
      if (core) core.price = prevPrice;
    }
  });
});
