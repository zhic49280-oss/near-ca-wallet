// 真实行为测试：DApp 浏览器 UI 装配层（src/app/store/dapp-browser.mjs）与
// Domain 业务服务（src/domain/dapp/{protocol,view}.mjs）。
//
// 覆盖：
// 1. 协议兼容键（原 9 键）由真实 Domain/Infra 模块提供，不再有全局桥；URL 策略仍放行回环 http。
// 2. 启动编排：收录来源自动授权 EVM+Solana、注入脚本收到真实地址、原生桥 openUrl 只开一次。
// 3. 安全红线：未授权签名本地 4100，只读 handler 0 调用、签名端口 0 调用；
//    授权只读 → 只读 handler 恰好 1 次且 0 签名；授权签名 → 审批后签名端口恰好 1 次且只读 handler 0 次；
//    eth_sign 盲签二次确认拒绝 → 4001 且 0 签名。
// 4. 断开授权写回持久化；钱包视图整形只暴露地址级公开信息。
// 5. Preact 面板挂载（不在本层拼 HTML）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDappBrowserFeature } from '../../src/app/store/dapp-browser.mjs';
import { registerLegacyHostPorts } from '../../src/app/store/host-ports.mjs';
import { createDappBrowserSession } from '../../src/domain/wallet/dapp-browser-flow.mjs';
import { DAPP_PROTOCOL } from '../../src/domain/dapp/protocol.mjs';
import { toDappWalletView } from '../../src/domain/dapp/view.mjs';
import { createDappOriginStore } from '../../src/infra/dapp-storage.mjs';
import { createNativeDappBridge } from '../../src/infra/dapp-native-bridge.mjs';
import { createDappAccountDiscovery } from '../../src/infra/dapp-account-discovery.mjs';
import { crypto as infraCrypto } from '../../src/infra/crypto/index.mjs';

const EVM_ADDRESS = '0x1111111111111111111111111111111111111111';
const SOL_ADDRESS = '9xQeWvG816bUx9EPf1Wq1i7t3f9Jp3Y8Y9h1kK7rXyZa';
const NEAR_PUBLIC_KEY = 'ed25519:3D4YudUahN1nawWogh8pAKSj92s7UbwLLAt1bGDT1Fy7';

const EVM_CHAINS = {
  eth: { chainId: 1, symbol: 'ETH' },
  base: { chainId: 8453, symbol: 'ETH' }
};

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    dump: () => Object.fromEntries(map)
  };
}

function createMockElement(id) {
  const classes = new Set();
  return {
    id,
    value: '',
    innerHTML: '',
    attributes: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const next = force === undefined ? !classes.has(c) : Boolean(force);
        if (next) classes.add(c); else classes.delete(c);
        return next;
      }
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; }
  };
}

function createHarness(overrides = {}) {
  const storage = createMemoryStorage();
  const dappStorage = createDappOriginStore({ storage });
  const opened = overrides.opened || [];
  const plugin = overrides.plugin === null ? null : {
    openUrl: async (opts) => { opened.push(opts); },
    sendResponse: async () => {},
    emitProviderEvent: async () => {},
    setOverlayVisible: async () => {},
    addListener: () => ({ remove() {} })
  };
  const bridge = createNativeDappBridge({ plugin });
  const timers = [];

  const dom = new Map([
    ['dapp-connected-section', createMockElement('dapp-connected-section')],
    ['dapp-filter-bar', createMockElement('dapp-filter-bar')],
    ['dapp-catalog-list', createMockElement('dapp-catalog-list')],
    ['dapp-url-input', createMockElement('dapp-url-input')],
    ['sheet-dapp-browser', createMockElement('sheet-dapp-browser')],
    ['sheet-dapp-approve', createMockElement('sheet-dapp-approve')],
    ['sheet-backdrop', createMockElement('sheet-backdrop')]
  ]);
  const fakeDocument = {
    querySelector: (sel) => {
      if (sel === '.bottom-sheet.open') {
        return Array.from(dom.values()).find((el) => el.classList.contains('open')) || null;
      }
      return null;
    }
  };

  const wallet = overrides.wallet === undefined
    ? { id: 'w1', evmAddress: EVM_ADDRESS, solAddress: SOL_ADDRESS, nearNamedAccount: 'alice.near', nearPublicKey: NEAR_PUBLIC_KEY }
    : overrides.wallet;

  const state = {
    lang: 'en',
    getActiveWallet: () => wallet,
    activeWalletId: wallet ? wallet.id : '',
    saveWalletsDebounced: () => {}
  };

  const contracts = {
    EVM_CHAINS,
    resolveWalletEvmSender: (w) => (w && w.evmAddress) || '',
    getWalletNearSignerCredentials: (w) => ({
      accountId: (w && (w.nearNamedAccount || w.nearAddress)) || '',
      publicKeyStr: (w && w.nearPublicKey) || ''
    }),
    ensureWalletSigningKeysAsync: async () => {}
  };

  const storeArgs = overrides.storeArgs || [];
  const infra = {
    createDappOriginStore: (args) => { storeArgs.push(args); return dappStorage; },
    createNativeDappBridge: () => createNativeDappBridge({ plugin }),
    createDappAccountDiscovery: () => createDappAccountDiscovery({ fetchImpl: null, timeoutMs: 1 }),
    crypto: {
      base64ToBytes: infraCrypto.base64ToBytes,
      bytesToBase64: infraCrypto.bytesToBase64,
      base58Encode: infraCrypto.base58Encode,
      base58Decode: infraCrypto.base58Decode
    }
  };

  const toasts = [];
  const openedSheets = [];
  const closedAll = [];
  const launchStates = [];
  const signingCalls = [];
  let launching = false;

  // 协议端口：计数只读 handler 调用，签名 request 必须永远不进入这里。
  const readCalls = [];
  const protocol = {
    ...DAPP_PROTOCOL,
    handleDAppRpcRequest: async (req, ctx) => {
      readCalls.push({ method: req.method, origin: req.origin });
      if (req.method === 'eth_accounts') {
        const addr = (ctx && ctx.wallet && ctx.wallet.evmAddress) || '';
        return addr ? [addr] : [];
      }
      return null;
    }
  };

  const feature = createDappBrowserFeature({
    getState: () => state,
    getContracts: () => contracts,
    getCrypto: () => infra.crypto,
    getInfra: () => infra,
    $: (id) => dom.get(id) || null,
    t: (zh, en) => (state.lang === 'en' ? en : zh),
    showToast: (msg) => toasts.push(String(msg)),
    openSheet: (id) => {
      openedSheets.push(id);
      const el = dom.get(id);
      if (el) el.classList.add('open');
    },
    closeAllSheets: () => closedAll.push(true),
    syncSheetScrollLock: () => {},
    showConfirmDialogAsync: overrides.showConfirmDialogAsync || (async () => true),
    toUserFriendlyError: (err, zh, en) => `${en || zh}: ${(err && err.message) || ''}`,
    verifySecurityAuthAsync: async () => (overrides.verifySecurityAuthAsync ? overrides.verifySecurityAuthAsync() : true),
    session: createDappBrowserSession(),
    getLaunching: () => launching,
    setLaunching: (v) => { launching = Boolean(v); launchStates.push(launching); },
    getConnectionStorageKeys: () => ({ connStorageKey: 'conn_k', disconnStorageKey: 'disc_k' }),
    buildWcPorts: () => ({
      evmChains: [{ key: 'eth', chainId: 1, symbol: 'ETH' }],
      ports: {
        signEvmMessage: async (plan) => { signingCalls.push(plan); return '0x' + 'aa'.repeat(65); }
      }
    }),
    handleIncomingWcDeepLink: async () => false,
    buildInjectedScript: (cfg) => JSON.stringify(cfg),
    getProtocol: () => protocol,
    walletHasMnemonic: (w) => Boolean(w && w.mnemonic),
    getDocument: () => fakeDocument,
    getLocation: () => ({ hostname: 'localhost' }),
    getTimers: () => timers
  });

  return {
    feature, plugin, bridge, opened, openedSheets, closedAll, toasts, launchStates, readCalls, signingCalls,
    protocol, dom, storage, storeArgs, contracts, wallet, state
  };
}

function sendBridge(feature, payload) {
  return feature.handleIncomingNativeBridgePayload(payload);
}

describe('DApp 协议兼容键：由真实 Domain/Infra 模块提供（无全局桥）', () => {
  it('7 个 Domain/Chains 键与 2 个 Infra 键可直接静态引用，行为与原兼容 API 一致', async () => {
    expect(DAPP_PROTOCOL.DAPP_CATALOG).toBe(DAPP_PROTOCOL.DAPP_CATALOG);
    expect(Array.isArray(DAPP_PROTOCOL.DAPP_CATALOG)).toBe(true);
    expect(DAPP_PROTOCOL.DAPP_CATALOG.length).toBeGreaterThanOrEqual(10);
    expect(DAPP_PROTOCOL.sanitizeDAppUrl('https://app.uniswap.org/swap')).toBe('https://app.uniswap.org/swap');
    expect(DAPP_PROTOCOL.sanitizeDAppUrl('jup.ag')).toBe('https://jup.ag/');
    expect(DAPP_PROTOCOL.sanitizeDAppUrl('http://localhost:3000/x')).toBe('http://localhost:3000/x');
    expect(DAPP_PROTOCOL.sanitizeDAppUrl('javascript:alert(1)')).toBe(null);
    expect(DAPP_PROTOCOL.sanitizeDAppUrl('http://evil.example')).toBe(null);
    for (const key of ['decodeEvmApprovalCalldata', 'pruneEip712Types', 'resolveEvmChainByIdOrKey', 'handleDAppRpcRequest', 'serializeRpcError']) {
      expect(typeof DAPP_PROTOCOL[key], key).toBe('function');
    }
    expect(globalThis['Near' + 'CADappBrowser']).toBeUndefined();
  });

  it('钱包视图整形只暴露地址级公开信息（无私钥/助记词字段）', () => {
    const view = toDappWalletView(
      { id: 'w1', evmAddress: EVM_ADDRESS, solAddress: SOL_ADDRESS, nearNamedAccount: 'alice.near', mnemonic: 'secret words' },
      {
        resolveEvmSender: () => EVM_ADDRESS,
        getNearSignerCredentials: () => ({ accountId: 'alice.near', publicKeyStr: NEAR_PUBLIC_KEY }),
        hasMnemonic: (w) => Boolean(w && w.mnemonic)
      }
    );
    expect(view).toMatchObject({
      id: 'w1', evmAddress: EVM_ADDRESS, solAddress: SOL_ADDRESS,
      nearAccountId: 'alice.near', nearPublicKey: NEAR_PUBLIC_KEY, hasMnemonic: true
    });
    expect(JSON.stringify(view)).not.toContain('secret words');
    expect(Object.keys(view)).not.toContain('mnemonic');
  });
});

describe('DApp 启动：自动授权 + 注入配置', () => {
  it('收录来源自动授权 EVM/Solana，注入脚本收到真实地址且原生桥只打开一次', async () => {
    const h = createHarness();
    const ok = await h.feature.launchDAppUrl('https://app.uniswap.org');
    expect(ok).toBe(true);
    expect(h.opened).toHaveLength(1);
    const cfg = JSON.parse(h.opened[0].injectedScript);
    expect(cfg.authorizedOrigin).toBe('https://app.uniswap.org');
    expect(cfg.evmAddress).toBe(EVM_ADDRESS);
    expect(cfg.solanaPublicKey).toBe(SOL_ADDRESS);
    expect(h.feature.getLaunchingDApp()).toBe(false);
    expect(h.launchStates).toEqual([true, false]);
    // 连接状态已落盘（EVM + Solana 两个命名空间）
    const persisted = Object.keys(h.storage.dump()).length;
    expect(persisted).toBeGreaterThan(0);
    expect(h.feature.dappFlow().getConnectedOriginsView().length).toBe(1);
  });

  it('危险 scheme 本地拒绝：0 次 openUrl，给出 toast', async () => {
    const h = createHarness();
    await expect(h.feature.launchDAppUrl('javascript:alert(1)')).resolves.toBe(false);
    expect(h.opened).toHaveLength(0);
    expect(h.toasts.length).toBeGreaterThan(0);
  });

  it('Origin store 使用宿主注入的持久化键，而不是硬编码', async () => {
    const h = createHarness();
    await h.feature.launchDAppUrl('https://app.uniswap.org');
    expect(h.storeArgs[0]).toMatchObject({ connectedKey: 'conn_k', disconnectedKey: 'disc_k' });
  });
});

describe('DApp 签名闸门（安全红线）', () => {
  it('未授权来源签名 → 本地 4100，只读 handler 0 次、签名端口 0 次、不弹审批', async () => {
    const h = createHarness();
    await h.feature.launchDAppUrl('https://app.uniswap.org');
    const responses = [];
    h.feature.dappFlow(); // 确保 flow 已创建
    h.plugin.sendResponse = async (res) => responses.push(res);
    await h.feature.ensureDAppBridgeListeners();

    await sendBridge(h.feature, {
      nativeOrigin: 'https://evil.example',
      nativeUrl: 'https://evil.example/',
      payload: JSON.stringify({ id: 'evil-1', namespace: 'evm', method: 'personal_sign', params: ['0x68656c6c6f', EVM_ADDRESS] })
    });
    expect(responses).toHaveLength(1);
    expect(JSON.parse(responses[0].errorJson).code).toBe(4100);
    expect(responses[0].resultJson).toBeUndefined();
    expect(h.readCalls).toHaveLength(0);
    expect(h.signingCalls).toHaveLength(0);
    expect(h.dom.get('sheet-dapp-approve').classList.contains('open')).toBe(false);
  });

  it('授权只读 → 只读 handler 恰好 1 次，0 签名', async () => {
    const h = createHarness();
    await h.feature.launchDAppUrl('https://app.uniswap.org');
    const responses = [];
    h.plugin.sendResponse = async (res) => responses.push(res);
    await h.feature.ensureDAppBridgeListeners();

    await sendBridge(h.feature, {
      nativeOrigin: 'https://app.uniswap.org',
      nativeUrl: 'https://app.uniswap.org/',
      payload: JSON.stringify({ id: 'read-1', namespace: 'evm', method: 'eth_accounts', params: [] })
    });
    expect(responses).toHaveLength(1);
    expect(JSON.parse(responses[0].resultJson)).toEqual([EVM_ADDRESS]);
    expect(h.readCalls).toHaveLength(1);
    expect(h.readCalls[0].method).toBe('eth_accounts');
    expect(h.signingCalls).toHaveLength(0);
  });

  it('授权签名 → 审批后签名端口恰好 1 次，且不进入只读 handler', async () => {
    const h = createHarness();
    await h.feature.launchDAppUrl('https://app.uniswap.org');
    const responses = [];
    h.plugin.sendResponse = async (res) => responses.push(res);
    await h.feature.ensureDAppBridgeListeners();

    const task = sendBridge(h.feature, {
      nativeOrigin: 'https://app.uniswap.org',
      nativeUrl: 'https://app.uniswap.org/',
      payload: JSON.stringify({ id: 'sign-1', namespace: 'evm', method: 'personal_sign', params: ['0x68656c6c6f', EVM_ADDRESS] })
    });
    await vi.waitFor(() => expect(h.dom.get('sheet-dapp-approve').classList.contains('open')).toBe(true));
    await h.feature.confirmDAppApproval();
    await task;

    const res = responses.find((r) => r.id === 'sign-1');
    expect(res && res.errorJson).toBeUndefined();
    expect(JSON.parse(res.resultJson)).toBe('0x' + 'aa'.repeat(65));
    expect(h.signingCalls).toHaveLength(1);
    expect(h.readCalls).toHaveLength(0);
  });

  it('eth_sign 盲签二次确认拒绝 → 4001，0 签名', async () => {
    const h = createHarness({ showConfirmDialogAsync: async () => false });
    await h.feature.launchDAppUrl('https://app.uniswap.org');
    const responses = [];
    h.plugin.sendResponse = async (res) => responses.push(res);
    await h.feature.ensureDAppBridgeListeners();

    const task = sendBridge(h.feature, {
      nativeOrigin: 'https://app.uniswap.org',
      nativeUrl: 'https://app.uniswap.org/',
      payload: JSON.stringify({ id: 'blind-1', namespace: 'evm', method: 'eth_sign', params: [EVM_ADDRESS, '0x' + 'ab'.repeat(32)] })
    });
    await vi.waitFor(() => expect(h.dom.get('sheet-dapp-approve').classList.contains('open')).toBe(true));
    await h.feature.confirmDAppApproval();
    await task;

    const res = responses.find((r) => r.id === 'blind-1');
    expect(JSON.parse(res.errorJson).code).toBe(4001);
    expect(h.signingCalls).toHaveLength(0);
    expect(h.readCalls).toHaveLength(0);
  });
});

describe('DApp 授权生命周期与面板编排', () => {
  it('断开单个来源写回持久化并刷新目录', async () => {
    const h = createHarness();
    await h.feature.launchDAppUrl('https://app.uniswap.org');
    expect(h.feature.dappFlow().getConnectedOriginsView().length).toBe(1);
    h.feature.disconnectDAppOrigin('https://app.uniswap.org');
    expect(h.feature.dappFlow().getConnectedOriginsView()).toEqual([]);
    // 已断开来源会写进 disconnected 标记（防止自动重连），但 connected 列表必须清空。
    const saved = Object.values(h.storage.dump()).map((raw) => JSON.parse(raw));
    expect(saved.some((entry) => Array.isArray(entry) && entry.length === 0)).toBe(true);
    expect(saved.some((entry) => Array.isArray(entry) && entry.some((x) => String(x).includes('https://app.uniswap.org')))).toBe(true);
  });

  it('renderDAppCatalog 通过 Preact 挂载点渲染（本层不拼 HTML）', async () => {
    const mounts = [];
    registerLegacyHostPorts({
      'testHooks.dappFramework': {
        mountDAppBookmarksPanel: (el, props) => { mounts.push({ id: el && el.id, props }); return true; },
        mountDAppApprovePanel: () => true
      }
    });
    try {
      const h = createHarness();
      await h.feature.launchDAppUrl('https://app.uniswap.org');
      h.feature.renderDAppCatalog();
      expect(mounts.some((m) => m.id === 'dapp-catalog-list' && m.props.mode === 'catalog')).toBe(true);
      expect(mounts.some((m) => m.id === 'dapp-connected-section' && m.props.mode === 'connected')).toBe(true);
      expect(mounts.every((m) => m.props.isEn === true)).toBe(true);
    } finally {
      registerLegacyHostPorts({ 'testHooks.dappFramework': null });
    }
  });
});
