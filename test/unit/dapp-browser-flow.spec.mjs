// 真实行为测试：DApp 浏览器编排层（dapp-browser-flow.mjs）。
// 覆盖：URL 启动与并发门锁、书签/连接状态隔离与钱包切换、NEAR 账户水合、原生壳事件、
// 只读 RPC 分发、签名闸门（未授权 4100 + 审批/盲签二次确认/设备鉴权 + 真实结果整形）。
import { describe, it, expect, vi } from 'vitest';
import { createDappBrowserFlow, createDappBrowserSession } from '../../src/domain/wallet/dapp-browser-flow.mjs';
import { createDappOriginStore } from '../../src/infra/dapp-storage.mjs';
import { createNativeDappBridge } from '../../src/infra/dapp-native-bridge.mjs';
import { createDappAccountDiscovery } from '../../src/infra/dapp-account-discovery.mjs';
import { crypto as infraCrypto } from '../../src/infra/crypto/index.mjs';

const CODECS = {
  base64ToBytes: infraCrypto.base64ToBytes,
  bytesToBase64: infraCrypto.bytesToBase64,
  bytesToBase58: infraCrypto.base58Encode,
  base58ToBytes: infraCrypto.base58Decode
};

const CATALOG = [
  { id: 'uniswap', name: 'Uniswap', url: 'https://app.uniswap.org', chain: 'EVM' },
  { id: 'rhea', name: 'Rhea', url: 'https://app.rhea.finance', chain: 'NEAR' }
];

const EVM_CHAINS = {
  eth: { chainId: 1, symbol: 'ETH' },
  base: { chainId: 8453, symbol: 'ETH' }
};

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); }
  };
}

function createHarness(overrides = {}) {
  const storage = makeMemoryStorage();
  const store = createDappOriginStore({ storage });
  const opened = [];
  const responses = [];
  const providerEvents = [];
  const overlayCalls = [];
  const toasts = [];
  const webFallbacks = [];
  const launchStates = [];
  const plugin = overrides.plugin === null ? null : {
    openUrl: async (opts) => {
      if (overrides.openUrlError) throw overrides.openUrlError;
      opened.push(opts);
    },
    sendResponse: async (res) => { responses.push(res); },
    emitProviderEvent: async (ev) => { providerEvents.push(ev); },
    setOverlayVisible: async ({ visible }) => { overlayCalls.push(visible); },
    addListener: () => ({ remove() {} })
  };
  const bridge = createNativeDappBridge({ plugin });

  let walletView = overrides.walletView === undefined ? {
    id: 'w1',
    evmAddress: '0x1111111111111111111111111111111111111111',
    solAddress: '9xQeWvG816bUx9EPf1Wq1i7t3f9Jp3Y8Y9h1kK7rXyZa',
    nearNamedAccount: 'alice.near',
    nearAccountId: 'alice.near',
    nearPublicKey: 'ed25519:11111111111111111111111111111111',
    discoveredNearAccounts: [],
    hasMnemonic: true
  } : overrides.walletView;

  let approveOpen = false;
  const session = createDappBrowserSession();
  const rendered = { connected: 0, catalog: 0, approveProps: [] };

  const flow = createDappBrowserFlow({
    session,
    getWalletId: () => (walletView && walletView.id) || '',
    getWalletView: () => walletView,
    getOriginStore: () => store,
    getBridge: () => bridge,
    getAccountDiscovery: () => overrides.discovery || null,
    getCodecs: () => CODECS,
    getEvmChains: () => EVM_CHAINS,
    getCatalog: () => CATALOG,
    isLocalDevHost: () => Boolean(overrides.localDev),
    ensureBridgeListeners: overrides.ensureBridgeListeners || (() => {}),
    ensureSigningKeys: overrides.ensureSigningKeys || (async () => {}),
    discoverNearAccountsByPublicKey: overrides.discoverNearAccountsByPublicKey || null,
    onNearAccountHydrated: ({ namedAccount, discovered }) => {
      if (walletView) {
        walletView = { ...walletView, nearNamedAccount: namedAccount, nearAccountId: namedAccount, discoveredNearAccounts: discovered };
      }
    },
    decodeEvmApprovalCalldata: overrides.decodeEvmApprovalCalldata || (() => null),
    buildSigningPorts: overrides.buildSigningPorts || null,
    executeReadOnlyRpc: overrides.executeReadOnlyRpc || null,
    buildInjectedScript: (cfg) => JSON.stringify(cfg),
    verifySecurityAuth: overrides.verifySecurityAuth || (async () => true),
    runWcRequestImpl: overrides.runWcRequestImpl,
    ui: {
      renderConnectedSection: () => { rendered.connected += 1; },
      renderCatalog: () => { rendered.catalog += 1; },
      toast: (zh, en) => { toasts.push({ zh, en }); },
      toastError: (err, zh, en) => { toasts.push({ err, zh, en }); },
      hasApproveSheet: () => overrides.hasApproveSheet !== false,
      isApproveSheetOpen: () => approveOpen,
      renderApproveSheet: (details) => { rendered.approveProps.push(details); },
      openApproveSheet: () => { approveOpen = true; },
      closeApproveSheet: () => { approveOpen = false; },
      confirmBlindSign: overrides.confirmBlindSign || (async () => false),
      setUrlInput: overrides.setUrlInput || (() => {}),
      closeAllSheets: () => {},
      openWebFallback: (url) => { webFallbacks.push(url); },
      onLaunchStateChange: (v) => { launchStates.push(v); }
    }
  });

  return {
    flow, session, store, opened, responses, providerEvents, overlayCalls,
    toasts, webFallbacks, launchStates, rendered,
    setWalletView: (next) => { walletView = next; },
    isApproveOpen: () => approveOpen
  };
}

describe('DApp 浏览器编排层 (dapp-browser-flow)', () => {
  it('launchUrl 拦截危险 URL、执行并发锁、自动授权目录来源并注入仅已连接地址', async () => {
    const h = createHarness();
    expect(await h.flow.launchUrl('javascript:alert(1)')).toBe(false);
    expect(h.opened).toHaveLength(0);
    expect(h.toasts).toHaveLength(1);

    expect(await h.flow.launchUrl('https://app.uniswap.org')).toBe(true);
    expect(h.opened).toHaveLength(1);
    const cfg = JSON.parse(h.opened[0].injectedScript);
    expect(cfg.authorizedOrigin).toBe('https://app.uniswap.org');
    expect(cfg.evmAddress).toBe('0x1111111111111111111111111111111111111111');
    expect(cfg.nearAccountId).toBe('alice.near');
    expect(h.launchStates).toEqual([true, false]);

    // 外部非目录 URL 不自动连接，注入脚本地址必须全部为空串
    expect(await h.flow.launchUrl('https://untrusted.example/app')).toBe(true);
    const untrustedCfg = JSON.parse(h.opened[1].injectedScript);
    expect(untrustedCfg.evmAddress).toBe('');
    expect(untrustedCfg.solanaPublicKey).toBe('');
    expect(untrustedCfg.nearAccountId).toBe('');
  });

  it('launchUrl 并发重入被拒绝，native bridge 失败时回滚会话并提示', async () => {
    let release;
    const h = createHarness({
      ensureSigningKeys: () => new Promise((r) => { release = r; })
    });
    const first = h.flow.launchUrl('https://app.uniswap.org');
    await Promise.resolve();
    expect(await h.flow.launchUrl('https://app.rhea.finance')).toBe(false);
    release();
    expect(await first).toBe(true);

    const hErr = createHarness({ openUrlError: new Error('webview crashed') });
    expect(await hErr.flow.launchUrl('https://app.uniswap.org')).toBe(false);
    expect(hErr.session.nativeOpen).toBe(false);
    expect(hErr.session.currentOrigin).toBe('');
    expect(hErr.toasts).toHaveLength(1);
  });

  it('无原生壳时走 Web fallback', async () => {
    const h = createHarness({ plugin: null });
    expect(await h.flow.launchUrl('https://app.uniswap.org')).toBe(true);
    expect(h.webFallbacks).toEqual(['https://app.uniswap.org/']);
  });

  it('hydrateNearNamedAccount 优先缓存，缺失公钥时补水合，合并 FastNear + RPC 并遵守冷却', async () => {
    const discovery = createDappAccountDiscovery({
      fetchImpl: async () => ({ ok: true, json: async () => ({ account_ids: ['fast.near', 'a'.repeat(64)] }) }),
      cooldownMs: 60_000
    });
    const ensureSigningKeys = vi.fn(async () => {
      h.setWalletView({
        id: 'w_hyd', evmAddress: '', solAddress: '',
        nearNamedAccount: '', nearAccountId: '', nearPublicKey: 'ed25519:abc123',
        discoveredNearAccounts: [], hasMnemonic: true
      });
    });
    const h = createHarness({
      discovery,
      ensureSigningKeys,
      discoverNearAccountsByPublicKey: async () => ['rpc.tg']
    });

    // 1) 缓存命中不触网
    expect(await h.flow.hydrateNearNamedAccount({ id: 'w0', discoveredNearAccounts: ['cached.near'] })).toBe('cached.near');
    expect(ensureSigningKeys).not.toHaveBeenCalled();

    // 2) 无公钥但有助记词 → 补密钥 + 合并 FastNear/RPC
    const hydrated = await h.flow.hydrateNearNamedAccount({ id: 'w_hyd', nearPublicKey: '', hasMnemonic: true });
    expect(hydrated).toBe('fast.near');
    expect(ensureSigningKeys).toHaveBeenCalledTimes(1);

    // 3) 空结果进入冷却期
    const emptyDiscovery = createDappAccountDiscovery({
      fetchImpl: async () => ({ ok: true, json: async () => ({ account_ids: [] }) }),
      cooldownMs: 60_000
    });
    const hEmpty = createHarness({ discovery: emptyDiscovery });
    expect(await hEmpty.flow.hydrateNearNamedAccount({ id: 'w_none', nearPublicKey: 'ed25519:zzz' })).toBe('');
    expect(emptyDiscovery.isCoolingDown('w_none')).toBe(true);
  });

  it('钱包切换隔离连接、取消待审批弹窗、并仅向已连接命名空间下发 accountsChanged', async () => {
    const h = createHarness();
    await h.flow.launchUrl('https://app.uniswap.org');
    expect(h.flow.getConnectedOriginsView()).toHaveLength(1);

    // 挂起一个审批请求
    const approvalPromise = h.flow.requestApproval({ origin: 'https://app.uniswap.org', method: 'personal_sign' });
    await vi.waitFor(() => expect(h.isApproveOpen()).toBe(true));

    // 切换钱包 → 待审批自动拒绝 + 仅未连接命名空间收到空账户
    const w2 = {
      id: 'w2',
      evmAddress: '0x2222222222222222222222222222222222222222',
      solAddress: '',
      nearNamedAccount: ''
    };
    h.setWalletView(w2);
    h.flow.syncForWallet(w2);
    expect(await approvalPromise).toBe(false);
    expect(h.flow.getConnectedOriginsView()).toHaveLength(0);
    expect(h.providerEvents.some((e) => e.namespace === 'evm' && e.payload === '[]')).toBe(true);

    h.setWalletView({ id: 'w1', evmAddress: '0x1111111111111111111111111111111111111111' });
    h.flow.disconnectOrigin('https://app.uniswap.org');
    expect(h.flow.isOriginDisconnected('https://app.uniswap.org', 'evm', 'w1')).toBe(true);
    h.flow.clearWalletConnections('w1');
    expect(h.flow.isOriginDisconnected('https://app.uniswap.org', 'evm', 'w1')).toBe(false);
  });

  it('RPC 分发与签名闸门：未授权 4100、不支持 4200、盲签二次确认拒绝 4001、授权后返回签名', async () => {
    const signCalls = [];
    const h = createHarness({
      buildSigningPorts: ({ confirmRequest }) => ({
        evmChains: [{ key: 'eth', chainId: 1, symbol: 'ETH' }],
        ports: {
          confirmRequest,
          signEvmMessage: async (plan) => {
            signCalls.push(plan);
            return '0x' + 'aa'.repeat(65);
          }
        }
      }),
      executeReadOnlyRpc: async ({ request, hooks }) => {
        if (request.method === 'wallet_switchEthereumChain') {
          hooks.setEvmChain('base');
          hooks.onSessionChainChanged('0x2105');
          return null;
        }
        return '0x10';
      },
      confirmBlindSign: async () => false
    });

    await h.flow.launchUrl('https://app.uniswap.org');

    // 1) 未授权来源 → 4100 + 0 次签名
    await h.flow.handleIncomingBridgePayload({
      nativeOrigin: 'https://evil.example',
      nativeUrl: 'https://evil.example/',
      payload: JSON.stringify({ id: 'r-evil', namespace: 'evm', method: 'personal_sign', params: ['0x1234'] })
    });
    expect(JSON.parse(h.responses.find((r) => r.id === 'r-evil').errorJson).code).toBe(4100);
    expect(signCalls).toHaveLength(0);

    // 2) 不支持方法 → 4200
    await h.flow.handleIncomingBridgePayload({
      nativeOrigin: 'https://app.uniswap.org',
      nativeUrl: 'https://app.uniswap.org/',
      payload: JSON.stringify({ id: 'r-unsup', namespace: 'evm', method: 'eth_signTransaction', params: [] })
    });
    expect(JSON.parse(h.responses.find((r) => r.id === 'r-unsup').errorJson).code).toBe(4200);

    // 3) 只读切链更新 session.activeEvmChainKey 并推送 chainChanged
    await h.flow.handleIncomingBridgePayload({
      nativeOrigin: 'https://app.uniswap.org',
      nativeUrl: 'https://app.uniswap.org/',
      payload: JSON.stringify({ id: 'r-switch', namespace: 'evm', method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2105' }] })
    });
    expect(h.session.activeEvmChainKey).toBe('base');
    expect(h.providerEvents.some((e) => e.eventName === 'chainChanged' && e.payload === '0x2105')).toBe(true);

    // 4) eth_sign 盲签二次确认拒绝 → 4001 + 0 次签名
    const blindTask = h.flow.handleIncomingBridgePayload({
      nativeOrigin: 'https://app.uniswap.org',
      nativeUrl: 'https://app.uniswap.org/',
      payload: JSON.stringify({
        id: 'r-blind',
        namespace: 'evm',
        method: 'eth_sign',
        params: ['0x1111111111111111111111111111111111111111', '0x' + 'ab'.repeat(32)]
      })
    });
    await vi.waitFor(() => expect(h.isApproveOpen()).toBe(true));
    await h.flow.confirmApproval();
    await blindTask;
    expect(JSON.parse(h.responses.find((r) => r.id === 'r-blind').errorJson).code).toBe(4001);
    expect(signCalls).toHaveLength(0);

    // 5) 授权 personal_sign 审批通过 → 恰好 1 次签名且返回结果
    const signTask = h.flow.handleIncomingBridgePayload({
      nativeOrigin: 'https://app.uniswap.org',
      nativeUrl: 'https://app.uniswap.org/',
      payload: JSON.stringify({
        id: 'r-sign',
        namespace: 'evm',
        method: 'personal_sign',
        params: ['0x68656c6c6f', '0x1111111111111111111111111111111111111111']
      })
    });
    await vi.waitFor(() => expect(h.isApproveOpen()).toBe(true));
    await h.flow.confirmApproval();
    await signTask;
    const signRes = h.responses.find((r) => r.id === 'r-sign');
    expect(signRes.errorJson).toBeUndefined();
    expect(JSON.parse(signRes.resultJson)).toBe('0x' + 'aa'.repeat(65));
    expect(signCalls).toHaveLength(1);
  });

  it('pageChanged 非法 URL 清空上下文，browserClosed 取消待审批请求', async () => {
    const h = createHarness();
    await h.flow.launchUrl('https://app.uniswap.org');
    h.flow.handlePageChanged({ url: 'javascript:alert(1)' });
    expect(h.session.currentUrl).toBe('');
    expect(h.session.currentOrigin).toBe('');

    const pending = h.flow.requestApproval({ origin: 'https://app.uniswap.org', method: 'personal_sign' });
    await vi.waitFor(() => expect(h.isApproveOpen()).toBe(true));
    h.flow.handleBrowserClosed();
    expect(h.session.nativeOpen).toBe(false);
    expect(await pending).toBe(false);
  });
});
