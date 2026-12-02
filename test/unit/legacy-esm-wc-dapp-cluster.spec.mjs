// 钱包/DApp 簇 ESM 化（180/235 → src/app/legacy/modules/*.mjs + Domain/Infra）的真实行为测试。
// WalletConnect（wc-core / wc-flow）与 security 已下沉：见 test/unit/wc-security-cluster.spec.mjs。
//
// 覆盖迁移后的边界：
// 1. 模块求值即发布宿主桥，桥对象与模块导出同一份（浏览器经典脚本只能走桥）。
// 2. NEAR 删钥红线：删自己 / 删最后一把 full-access 在任何 RPC 之前本地拒绝且零调用。
// 3. 模块层不读取钱包秘密字段（助记词/私钥读取由分片宿主端口代读）。
// 4. QR 硬件端口（Infra）与扫码控制器（Domain）在无摄像头环境显式降级，不假装已启动。
// 5. DApp 模块经宿主解析真实 Domain，危险 scheme 仍被拒绝。
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as nearKeys from '../../src/app/legacy/modules/near-keys.mjs';
import * as nearKeys from '../../src/app/store/near-keys.mjs';
import { createQrHardware } from '../../src/infra/qr/scanner.mjs';
import { createQrScannerController } from '../../src/domain/wallet/picker-qr-controller.mjs';
import * as dappBrowser from '../../src/app/legacy/modules/dapp-browser.mjs';

const require = createRequire(import.meta.url);
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
// F4：不要 require 整包（会重新求值模块并覆盖桥对象）；直接取 Infra ESM 源。
const infra = require(path.join(SRC, 'infra', 'index.mjs'));
const safeRequire = (rel) => {
  try { return require(path.join(SRC, rel)); } catch (_) { return null; }
};

const CURRENT_KEY = 'ed25519:3D4YudUahN1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7';
const APP_KEY = 'ed25519:9Q8N1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7abc';
const FULL_1 = { public_key: CURRENT_KEY, access_key: { permission: 'FullAccess' } };
const FULL_2 = { public_key: 'ed25519:7Xk1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7zzz', access_key: { permission: 'FullAccess' } };
const APP_1 = { public_key: APP_KEY, access_key: { permission: { FunctionCall: { allowance: '1', receiver_id: 'x.near' } } } };

function baseState(overrides = {}) {
  return {
    lang: 'en',
    wc: { pendingProposal: null, pendingRequest: null, projectId: '' },
    saveWallets: () => true,
    ...overrides
  };
}



describe('钱包/DApp 簇 ESM 化：宿主桥与 Domain 接线', () => {
  it('模块求值即发布宿主桥，桥对象与模块导出同一份', () => {
    const bridges = [
      ['NearCANearKeys', nearKeys.NEAR_KEYS_API],
      ['NearCADappBrowser', dappBrowser.DAPP_BROWSER_API]
    ];
    for (const [key, api] of bridges) {
      expect(globalThis[key], `${key} 必须由模块求值发布`).toBe(api);
      expect(typeof api).toBe('object');
    }

    expect(typeof nearKeys.NEAR_KEYS_API.bindNearKeysHost).toBe('function');
    expect(typeof dappBrowser.DAPP_BROWSER_API.bindDappBrowserHost).toBe('function');
    // QR 已迁出旧模块：不再有全局桥，硬件经 src/infra/qr/scanner.mjs 静态装配。
    expect(globalThis['Near' + 'CAQrScanner']).toBeUndefined();
    // WalletConnect / security 已下沉：旧模块全局桥必须随迁移一起消失（实现由 surface 静态装配）。
    for (const key of ['NearCAWalletConnectCore', 'NearCAWalletConnectFlow', 'NearCASecurity']) {
      expect(globalThis[key], `${key} 旧桥必须删除`).toBeUndefined();
    }
  });
});

describe('NEAR 访问密钥：本地拒绝红线（模块入口，非 Domain 兜底）', () => {
  function nearKeysHarness({ rawKeys, currentKeys }) {
    const calls = [];
    const toasts = [];
    const contracts = {
      getWalletNearSignerCredentials: () => ({ accountId: 'alice.near', publicKeyStr: currentKeys[0], publicKeyHandleStr: currentKeys[0] }),
      fetchNearAccessKeysAsync: async () => { calls.push('fetch'); return { exists: true, keys: rawKeys.slice() }; },
      deleteNearAccessKeyAsync: async ({ targetPublicKeyStr }) => { calls.push(`delete:${targetPublicKeyStr}`); return { txHash: 'HASH' }; }
    };
    nearKeys.bindNearKeysHost({
      getCrypto: () => null,
      getState: () => baseState({ getActiveWallet: () => ({ id: 'w1', nearNamedAccount: 'alice.near', nearAddress: 'alice.near' }) }),
      getContracts: () => contracts,
      getIntents: () => null,
      $: () => null,
      t: (zh) => zh,
      showToast: (msg) => toasts.push(String(msg)),
      showConfirmDialogAsync: async () => true,
      verifySecurityAuthAsync: async () => true,
      toUserFriendlyError: (err, zh) => String((err && err.message) || zh),
      openSheet: () => {},
      escapeHtml: (v) => String(v ?? ''),
      shortenAddr: (v) => String(v ?? ''),
      formatBal: (v) => String(v ?? '--'),
      refreshAllBalancesAsync: async () => {},
      renderAll: () => {},
      renderHubView: () => {},
      resolveWalletEvmAddress: () => '',
      requireBalanceSyncDomain: (feature) => safeRequire('domain/wallet/balance-sync.mjs'),
      safeRequire,
      getExecution: () => null,
      walletHasMasterMnemonic: () => true,
      walletHasCustomPrl: () => false,
      isCustomPrlAccount: () => false,
      walletHasLocalEvmKey: () => false,
      walletHasLocalSolKey: () => false,
      checkNearRotationSameKey: () => ({ same: false })
    });
    return { calls, toasts };
  }

  it('删自己：任何 RPC 之前本地拒绝（fetch/delete 均零调用）', async () => {
    const { calls, toasts } = nearKeysHarness({ rawKeys: [FULL_1, APP_1], currentKeys: [CURRENT_KEY] });
    await nearKeys.refreshNearAccessKeysSheet();
    expect(calls).toEqual(['fetch']);

    calls.length = 0;
    await nearKeys.deleteNearAccessKeyFromSheet(CURRENT_KEY);
    expect(toasts.join('|')).toContain('不能删除当前钱包正在使用的密钥');
    expect(calls).toEqual([]);
  });

  it('删最后一把 full-access：本地拒绝且零链上调用', async () => {
    const { calls, toasts } = nearKeysHarness({ rawKeys: [FULL_1, APP_1], currentKeys: [APP_KEY] });
    await nearKeys.refreshNearAccessKeysSheet();
    calls.length = 0;

    await nearKeys.deleteNearAccessKeyFromSheet(CURRENT_KEY);
    expect(toasts.join('|')).toContain('必须至少保留一把完全权限密钥');
    expect(calls).toEqual([]);
  });

  it('允许删除时：只经 Chains 删除一次，随后刷新列表', async () => {
    const { calls } = nearKeysHarness({ rawKeys: [FULL_1, FULL_2, APP_1], currentKeys: [CURRENT_KEY] });
    await nearKeys.refreshNearAccessKeysSheet();
    calls.length = 0;

    await nearKeys.deleteNearAccessKeyFromSheet(APP_KEY);
    expect(calls.filter((c) => c.startsWith('delete:'))).toEqual([`delete:${APP_KEY}`]);
    expect(calls.filter((c) => c === 'fetch').length).toBe(1);
  });

  it('模块层不读取钱包助记词/私钥字段：秘密字段由宿主端口代读', async () => {
    const secretTouch = () => { throw new Error('MODULE_READ_SECRET'); };
    const poisoned = {
      id: 'poisoned',
      nearNamedAccount: 'alice.near',
      nearAddress: 'alice.near',
      nearPublicKey: CURRENT_KEY,
      address: '',
      btcAddress: '',
      nativeBalances: {},
      get mnemonic() { return secretTouch(); },
      get prlMnemonic() { return secretTouch(); },
      get evmPrivateKey() { return secretTouch(); },
      get solPrivateSeedHex() { return secretTouch(); }
    };
    const toasts = [];
    nearKeys.bindNearKeysHost({
      getCrypto: () => ({ validateMnemonic: () => ({ valid: false }), derivePearlFromSeedAsync: async () => '' }),
      getState: () => baseState({ getActiveWallet: () => poisoned }),
      getContracts: () => null,
      getIntents: () => null,
      $: () => null,
      t: (zh) => zh,
      showToast: (msg) => toasts.push(String(msg)),
      showConfirmDialogAsync: async () => true,
      verifySecurityAuthAsync: async () => true,
      toUserFriendlyError: (err, zh) => String((err && err.message) || zh),
      openSheet: () => {},
      escapeHtml: (v) => String(v ?? ''),
      shortenAddr: (v) => String(v ?? ''),
      formatBal: (v) => String(v ?? '--'),
      refreshAllBalancesAsync: async () => {},
      renderAll: () => {},
      renderHubView: () => {},
      resolveWalletEvmAddress: () => '',
      requireBalanceSyncDomain: () => safeRequire('domain/wallet/balance-sync.mjs'),
      safeRequire,
      getExecution: () => null,
      // 宿主端口代读秘密字段：模块只能看到布尔/派发结果。
      walletHasMasterMnemonic: () => false,
      walletHasCustomPrl: () => true,
      isCustomPrlAccount: () => true,
      walletHasLocalEvmKey: () => true,
      walletHasLocalSolKey: () => false,
      checkNearRotationSameKey: () => ({ same: false })
    });

    await expect(nearKeys.restoreDefaultPrlAccountUI()).resolves.toBeUndefined();
    expect(toasts.join('|')).toContain('当前钱包缺少主助记词');
  });
});

describe('QR 扫码硬件端口与控制器降级', () => {
  afterEach(() => {
    delete globalThis.BarcodeDetector;
    delete globalThis.createImageBitmap;
    vi.restoreAllMocks();
  });

  it('无摄像头环境显式降级为「相册选图」提示，不假装已启动', async () => {
    const statusEl = { textContent: '', setAttribute() {}, classList: { contains: () => false } };
    const hardware = createQrHardware({ getVideoEl: () => null, ensureJsQrLoaded: async () => null });
    expect(hardware.hasCameraSupport()).toBe(false);
    const ctrl = createQrScannerController({
      t: (zh, en) => en || zh,
      parsePayload: (raw) => safeRequire('domain/wallet/wc-pairing.mjs').parseScannedPayload(raw),
      openSheet: () => {},
      setStatusText: (msg) => { statusEl.textContent = msg; },
      hasCameraSupport: hardware.hasCameraSupport,
      isScannerOpen: () => true,
      showToast: () => {}
    });

    const started = await ctrl.openScanner('wc');
    expect(started).toBe(false);
    expect(String(statusEl.textContent)).toContain('Camera unavailable here');
  });

  it('BarcodeDetector 可用时摄像头循环把二维码原始载荷交给控制器', async () => {
    const detected = [];
    globalThis.BarcodeDetector = class {
      constructor(opts) { this.opts = opts; }
      async detect() { return [{ rawValue: 'wc:abc@2?relay-protocol=irn' }, { rawValue: '' }]; }
    };
    const tracks = [{ stop: vi.fn() }];
    const videoEl = { readyState: 2, srcObject: null, play: vi.fn(async () => {}) };
    const hardware = createQrHardware({ getVideoEl: () => videoEl, ensureJsQrLoaded: async () => null });
    await hardware.attachStreamAndPlay({ getTracks: () => tracks });
    const mode = await hardware.startCameraLoop(async (raw) => detected.push(raw), () => false);
    expect(mode).toBe('active');
    await new Promise((r) => setTimeout(r, 280));
    expect(detected[0]).toBe('wc:abc@2?relay-protocol=irn');
    hardware.stopStreamResources();
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(videoEl.srcObject).toBe(null);
  });

  it('相册图片经 BarcodeDetector 解码返回原始二维码文本', async () => {
    globalThis.BarcodeDetector = class { async detect() { return [{ rawValue: 'near:alice.near' }]; } };
    globalThis.createImageBitmap = async () => ({ width: 120, height: 120 });
    const hardware = createQrHardware({ getVideoEl: () => null, ensureJsQrLoaded: async () => null });
    const res = await hardware.decodeImageFile({ name: 'shot.png' });
    expect(res).toEqual({ supported: true, rawQr: 'near:alice.near' });
  });

  it('无检测器也无 jsQR 时图片解码显式返回 unsupported（不伪造结果）', async () => {
    const hardware = createQrHardware({ getVideoEl: () => null, ensureJsQrLoaded: async () => null });
    await expect(hardware.decodeImageFile({ name: 'shot.png' })).resolves.toEqual({ supported: false, rawQr: '' });
  });
});

describe('DApp 浏览器的端口降级', () => {
  it('DApp 浏览器模块经宿主解析真实 Domain，危险 scheme 仍被拒绝', () => {
    dappBrowser.bindDappBrowserHost({
      getState: () => baseState({ getActiveWallet: () => null }),
      getContracts: () => null,
      getCrypto: () => null,
      getInfra: () => infra,
      $: () => null,
      t: (zh, en) => en,
      showToast: () => {},
      openSheet: () => {},
      safeRequire,
      closeAllSheets: () => {},
      syncSheetScrollLock: null,
      showConfirmDialogAsync: null,
      toUserFriendlyError: (err, zh, en) => en || zh,
      verifySecurityAuthAsync: async () => true,
      buildWcPorts: () => ({ evmChains: [], ports: {} }),
      handleIncomingWcDeepLink: async () => false,
      getDAppBrowser: () => null,
      session: {},
      getLaunching: () => false,
      setLaunching: () => {},
      ensureBridgeListeners: () => {},
      getExecution: () => null,
      walletHasMnemonic: () => false,
      config: { connStorageKey: 'k1', disconnStorageKey: 'k2' }
    });

    const domain = dappBrowser.getDappDomain();
    expect(domain && typeof domain.sanitizeDappUrl).toBe('function');
    expect(domain.sanitizeDappUrl('https://app.uniswap.org/swap')).toBe('https://app.uniswap.org/swap');
    expect(domain.sanitizeDappUrl('javascript:alert(1)')).toBe(null);
    expect(domain.sanitizeDappUrl('http://evil.example')).toBe(null);
  });
});
