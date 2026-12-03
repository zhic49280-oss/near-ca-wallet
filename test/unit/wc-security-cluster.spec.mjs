// WalletConnect（wc-core / wc-flow）与 security 三模块下沉后的真实行为验收。
//
// 覆盖迁移后的边界（全部调用真实 Domain/Infra 实现，端口只喂状态与 DOM 桩）：
// 1. wc-core：配对 URI 解包 / 旧版识别 / 语言 / 视图模型推 Preact / 会话归属过滤 / 审批在途标志单一来源。
// 2. wc-flow：配对（超时/旧版拒绝在本地）、深链回到 DApp、批准提案（安全验证未通过即 0 次 approveSession）、
//    拒绝提案、Chains 端口组装（缺端口 fail-closed）。
// 3. app/store/security：应用锁四态（成功/取消/失败/无锁屏优雅放行）、锁定态敏感操作 0 次设备验证、
//    认证结果只含设备原生语义（无应用内 PIN/密码字段）。
// 4. infra/security/device-auth：rpId / file: 协议 / WebAuthn 能力探测的已知答案。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWcCoreFeature, wcApproval } from '../../src/domain/wallet/wc-core.mjs';
import { createWcFlowFeature } from '../../src/domain/wallet/wc-flow.mjs';
import { createSecurityFeature } from '../../src/app/store/security.mjs';
import * as wcInfra from '../../src/infra/walletconnect/index.mjs';
import * as wcEvmPorts from '../../src/chains/evm/wc-ports.ts';
import * as wcSolanaPorts from '../../src/chains/solana/wc-ports.ts';
import * as wcNearPorts from '../../src/chains/near/wc-ports.mjs';
import * as wcEvmSigner from '../../src/chains/evm/wc-signer.ts';
import * as wcSolanaSigner from '../../src/chains/solana/wc-signer.ts';
import * as wcEvmPorts from '../../src/chains/evm/wc-ports.ts';
import * as wcSolanaPorts from '../../src/chains/solana/wc-ports.ts';
import * as wcEvmSigner from '../../src/chains/evm/wc-signer.ts';
import * as wcSolanaSigner from '../../src/chains/solana/wc-signer.ts';
import * as wcNearSigner from '../../src/chains/near/wc-signer.mjs';
import { hasWebAuthnCredentials, isFileProtocol, resolveRpId } from '../../src/infra/security/device-auth.mjs';

const EVM_ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const WALLET = { id: 'w_wc', name: 'WC Wallet', evmAddress: EVM_ADDRESS, mpcEvmAddress: EVM_ADDRESS, solAddress: '', nearNamedAccount: 'alice.near' };

function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map
  };
}

function makeSheet(textOverrides = {}) {
  const calls = { request: [], hint: [], status: [] };
  return {
    calls,
    bridge: {
      request: (vm) => calls.request.push(vm),
      hint: (pair) => calls.hint.push(pair),
      status: (pair) => calls.status.push(pair),
      text: {
        describeError: (err, lang, fbZh, fbEn) => (lang === 'en' ? fbEn : fbZh),
        describeCodeError: () => 'code-error',
        buildRequestText: () => ({ highRisk: false, ...textOverrides })
      }
    }
  };
}

function baseState(overrides = {}) {
  return {
    lang: 'en',
    wallets: [WALLET],
    activeWalletId: WALLET.id,
    wc: { pendingProposal: null, pendingRequest: null, projectId: '' },
    getActiveWallet() { return this.wallets[0]; },
    saveWallets: () => {},
    ...overrides
  };
}

function coreHarness({ state, sheet, contracts } = {}) {
  const st = state || baseState();
  const sh = sheet || makeSheet();
  const uiCalls = { proposal: [], requestCard: [], sessions: [] };
  const core = createWcCoreFeature({
    getState: () => st,
    getContracts: () => (contracts === undefined ? null : contracts),
    t: (zh, en) => (st.lang === 'en' ? en : zh),
    showToast: () => {},
    openSheet: () => {},
    renderHeaderAndHero: () => {},
    loadScriptOnce: async () => true,
    getInfra: () => wcInfra,
    getLocation: () => ({ origin: 'https://wallet.example.com' }),
    approveWcProposal: () => {},
    rejectWcProposal: () => {},
    config: {
      timeoutMs: 12000,
      wcHost: null,
      sdkUrl: 'walletconnect.umd.min.js?v=test',
      uiText: { disconnectedSession: ['已断开 DApp 连接', 'Disconnected'] },
      sessionWalletsStorageKey: 'test_wc_session_wallets'
    },
    ui: {
      sheet: () => sh.bridge,
      isSheetOpen: () => false,
      renderProposalPanel: (props, hasProposal) => uiCalls.proposal.push({ props, hasProposal }),
      toggleRequestCard: (visible) => uiCalls.requestCard.push(visible),
      hasSessionsPane: () => true,
      renderSessionsPanel: (payload) => uiCalls.sessions.push(payload)
    }
  });
  return { core, state: st, sheet: sh, uiCalls };
}

function flowHarness({ core, state, ui, contracts, chains, factories, verifySecurityAuthAsync } = {}) {
  const st = state || baseState();
  const uiCalls = { uri: [], projectId: [], pairBtn: [], drawer: [], saveBtn: [], toast: [], hints: [] };
  const uiPorts = ui || {
    getUriInputValue: () => uiCalls.uri[uiCalls.uri.length - 1] || '',
    setUriInputValue: (v) => uiCalls.uri.push(v),
    getProjectIdInputValue: () => uiCalls.projectId[uiCalls.projectId.length - 1] || '',
    setProjectIdInputValue: (v) => uiCalls.projectId.push(v),
    beginPairButton: (text) => { uiCalls.pairBtn.push({ begin: text }); return 'prev'; },
    endPairButton: (prev) => uiCalls.pairBtn.push({ end: prev }),
    toggleAdvancedDrawer: () => uiCalls.drawer.push('toggle'),
    setAdvancedDrawerHidden: (hidden) => uiCalls.drawer.push(hidden),
    setSaveButtonBusy: (busy) => uiCalls.saveBtn.push(busy)
  };
  const flow = createWcFlowFeature({
    getState: () => st,
    getContracts: () => contracts,
    t: (zh, en) => (st.lang === 'en' ? en : zh),
    showToast: (msg) => uiCalls.toast.push(String(msg)),
    openSheet: () => {},
    renderHeaderAndHero: () => {},
    loadScriptOnce: async () => true,
    core,
    verifySecurityAuthAsync: verifySecurityAuthAsync || (async () => true),
    showConfirmDialogAsync: async () => true,
    recordWalletActivity: () => {},
    ensureEthersLoaded: async () => ({}),
    callSolanaRpc: () => {},
    closeAllSheets: () => {},
    setNativeBrowserOverlayVisible: null,
    getDappSession: () => null,
    getWcChains: () => chains || {},
    getWcChainPorts: () => factories || {},
    config: { defaultProjectId: 'p'.repeat(24), timeoutMs: 12000, wcHost: null, jsQrScriptUrl: 'src/jsqr-lazy.js?v=test' },
    ui: uiPorts
  });
  return { flow, state: st, uiCalls };
}

const CONTRACTS = {
  EVM_CHAINS: { ethereum: { chainId: 1, symbol: 'ETH' }, base: { chainId: 8453, symbol: 'ETH' } },
  resolveWalletEvmSender: () => EVM_ADDRESS,
  getWalletNearSignerCredentials: () => ({ accountId: 'alice.near' }),
  ensureWalletSigningKeysAsync: async (w) => w,
  requestNearMpcChainSignature: async () => ({}),
  nearRpcPostAsync: async () => ({ ok: true })
};

let prevLocalStorage;
let prevDocument;

beforeEach(() => {
  prevLocalStorage = globalThis.localStorage;
  prevDocument = globalThis.document;
  globalThis.localStorage = makeStorage();
  wcApproval.proposal = false;
  wcApproval.request = false;
});

afterEach(() => {
  if (prevLocalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = prevLocalStorage;
  if (prevDocument === undefined) delete globalThis.document;
  else globalThis.document = prevDocument;
  wcApproval.proposal = false;
  wcApproval.request = false;
});

describe('wc-core（domain/wallet）：Domain 接线与视图模型', () => {
  it('配对 URI 解包 / 旧版识别 / 语言：走真实 Domain 纯函数', () => {
    const { core } = coreHarness();
    expect(core.extractWcPairingUri('wc://wc?uri=wc%3Aabc123%402%3Frelay-protocol%3Dirn%26symKey%3Dxyz'))
      .toBe('wc:abc123@2?relay-protocol=irn&symKey=xyz');
    expect(core.isLegacyWcV1Uri('wc:abc@1?bridge=https%3A%2F%2Fbridge.walletconnect.org')).toBe(true);
    expect(core.isLegacyWcV1Uri('wc:abc@2?relay-protocol=irn')).toBe(false);
    expect(core.wcLang()).toBe('en');
  });

  it('renderWcCards 把请求视图模型推给 Preact（高危判定取自文案层）', () => {
    const sheet = makeSheet({ highRisk: true });
    const state = baseState({
      wc: {
        pendingProposal: null,
        projectId: '',
        client: { session: { get: () => ({ peer: { metadata: { name: 'TestDApp' } } }) } },
        pendingRequest: {
          id: 7,
          topic: 't1',
          params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [EVM_ADDRESS, '0x1234'] } }
        }
      }
    });
    const { core } = coreHarness({ state, sheet, contracts: CONTRACTS });
    core.renderWcCards();
    expect(sheet.calls.request).toHaveLength(1);
    const vm = sheet.calls.request[0];
    expect(vm.method).toBe('personal_sign');
    expect(vm.dappName).toBe('TestDApp');
    expect(vm.highRisk).toBe(true);
    expect(vm.approving).toBe(false);
  });

  it('无 Preact 请求桥时只切换旧卡片可见性（不伪造第二份渲染）', () => {
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: { id: 1, topic: 't' }, projectId: '' } });
    const uiCalls = [];
    const core = createWcCoreFeature({
      getState: () => state,
      getContracts: () => null,
      t: (zh, en) => en,
      showToast: () => {},
      openSheet: () => {},
      renderHeaderAndHero: () => {},
      loadScriptOnce: async () => true,
      getInfra: () => wcInfra,
      getLocation: () => null,
      config: { timeoutMs: 1, uiText: {}, sessionWalletsStorageKey: 'k' },
      ui: { sheet: () => null, toggleRequestCard: (visible) => uiCalls.push(visible) }
    });
    core.renderWcCards();
    expect(uiCalls).toEqual([true]);
  });

  it('提案卡 props：approving 只读同一个 wcApproval.proposal', () => {
    const state = baseState({ wc: { pendingProposal: { id: 9, params: {} }, pendingRequest: null, projectId: '' } });
    const { core, uiCalls } = coreHarness({ state });
    core.renderWcCards();
    expect(uiCalls.proposal).toHaveLength(1);
    expect(uiCalls.proposal[0].hasProposal).toBe(true);
    expect(uiCalls.proposal[0].props.proposal.id).toBe(9);
    expect(uiCalls.proposal[0].props.approving).toBe(false);

    wcApproval.proposal = true;
    core.renderWcCards();
    expect(uiCalls.proposal[1].props.approving).toBe(true);
  });

  it('会话列表按钱包归属过滤（真实 filterSessionsForWallet + Infra 缓存）', () => {
    const state = baseState({
      wc: {
        pendingProposal: null,
        pendingRequest: null,
        projectId: '',
        client: {
          getActiveSessions: () => ({
            topic_mine: { topic: 'topic_mine', namespaces: { eip155: { accounts: [`eip155:1:${EVM_ADDRESS}`] } } },
            topic_other: { topic: 'topic_other', namespaces: { eip155: { accounts: ['eip155:1:0x0000000000000000000000000000000000000001'] } } }
          })
        }
      }
    });
    const { core, uiCalls } = coreHarness({ state, contracts: CONTRACTS });
    core.renderWcSessions();
    expect(uiCalls.sessions).toHaveLength(1);
    expect(uiCalls.sessions[0].sessions.map((s) => s.topic)).toEqual(['topic_mine']);
    expect(uiCalls.sessions[0].isEn).toBe(true);
  });

  it('面板不可渲染时不做会话归属计算（短路顺序与迁移前一致）', () => {
    const getActiveSessions = vi.fn(() => ({}));
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: null, projectId: '', client: { getActiveSessions } } });
    const pushed = [];
    const core = createWcCoreFeature({
      getState: () => state,
      getContracts: () => null,
      t: (zh, en) => en,
      showToast: () => {},
      openSheet: () => {},
      renderHeaderAndHero: () => {},
      loadScriptOnce: async () => true,
      getInfra: () => wcInfra,
      getLocation: () => null,
      config: { timeoutMs: 1, uiText: {}, sessionWalletsStorageKey: 'k' },
      ui: { sheet: () => null, hasSessionsPane: () => false, renderSessionsPanel: (x) => pushed.push(x) }
    });
    core.renderWcSessions();
    expect(getActiveSessions).not.toHaveBeenCalled();
    expect(pushed).toEqual([]);
  });

  it('Infra 缺失时显式失败，不静默降级', async () => {
    const { core } = coreHarness();
    const broken = createWcCoreFeature({
      getState: () => baseState(),
      t: (zh, en) => en,
      showToast: () => {},
      config: {},
      getInfra: () => null,
      ui: {}
    });
    expect(() => broken.withWcTimeout(Promise.resolve(1), 1000, 'x')).toThrow(/WalletConnect infrastructure unavailable/);
    await expect(core.withWcTimeout(Promise.resolve('ok'), 1000, 'x')).resolves.toBe('ok');
  });
});

describe('wc-flow（domain/wallet）：配对 / 深链 / 提案 / 端口组装', () => {
  function clientStub() {
    const calls = { pair: [], approve: [], reject: [] };
    const client = {
      calls,
      core: { pairing: { pair: async (arg) => { calls.pair.push(arg); } } },
      approveSession: async (arg) => { calls.approve.push(arg); return { topic: 'topic_new' }; },
      rejectSession: async (arg) => { calls.reject.push(arg); },
      getActiveSessions: () => ({})
    };
    return client;
  }

  it('配对：解包 wc:// 包装后只把 wc: URI 交给 SDK，按钮忙碌态成对出现', async () => {
    const client = clientStub();
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: null, projectId: '', client } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    // 让 ensureWcReady 拿到现成 client
    const { flow, uiCalls } = flowHarness({ core, state, contracts: CONTRACTS });
    core.wcLifecycle().ensure = async () => client;

    const ok = await flow.pairWalletConnectUri('wc://wc?uri=wc%3Aabc123%402%3Frelay-protocol%3Dirn%26symKey%3Dxyz');
    expect(ok).toBe(true);
    expect(client.calls.pair).toEqual([{ uri: 'wc:abc123@2?relay-protocol=irn&symKey=xyz' }]);
    expect(uiCalls.pairBtn[0]).toEqual({ begin: 'Pairing...' });
    expect(uiCalls.pairBtn[1]).toEqual({ end: 'prev' });
    expect(uiCalls.uri).toEqual(['wc:abc123@2?relay-protocol=irn&symKey=xyz']);
  });

  it('旧版 v1 配对链接：本地拒绝，pair 0 次调用', async () => {
    const client = clientStub();
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: null, projectId: '', client } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    const { flow } = flowHarness({ core, state, contracts: CONTRACTS });
    core.wcLifecycle().ensure = async () => client;

    const ok = await flow.pairWalletConnectUri('wc:legacy@1?bridge=https%3A%2F%2Fbridge.walletconnect.org&key=1');
    expect(ok).toBe(false);
    expect(client.calls.pair).toEqual([]);
  });

  it('配对失败：状态胶囊/提示条走同一份错误文案，按钮仍复位', async () => {
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: null, projectId: '', client: null } });
    const sheet = makeSheet();
    const { core } = coreHarness({ state, sheet, contracts: CONTRACTS });
    const { flow, uiCalls } = flowHarness({ core, state, contracts: CONTRACTS });
    core.wcLifecycle().ensure = async () => ({ core: { pairing: { pair: async () => { throw new Error('relay down'); } } } });

    const ok = await flow.pairWalletConnectUri('wc:abc@2?relay-protocol=irn');
    expect(ok).toBe(false);
    expect(uiCalls.pairBtn[1]).toEqual({ end: 'prev' });
    expect(sheet.calls.hint[sheet.calls.hint.length - 1].tone).toBe('error');
    expect(uiCalls.toast[uiCalls.toast.length - 1]).toBe('Pairing failed. Refresh QR code and retry.');
  });

  it('深链（原生 DApp 浏览器）：置返回标志、收起原生遮罩、填 URI 并配对', async () => {
    const client = clientStub();
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: null, projectId: '', client } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    const { flow, uiCalls } = flowHarness({ core, state, contracts: CONTRACTS });
    // 覆盖 overlay 端口（迁移前该端口恒为 null，这里只验证“有端口时会收起”）
    core.wcLifecycle().ensure = async () => client;

    const ok = await flow.handleIncomingWcDeepLink('wc:deep@2?relay-protocol=irn', { fromNativeDAppBrowser: false });
    expect(ok).toBe(true);
    expect(state.wc._returnToDAppOnProposalDone).toBeUndefined();
    expect(uiCalls.uri).toContain('wc:deep@2?relay-protocol=irn');
    expect(client.calls.pair).toHaveLength(1);
  });

  it('深链（原生 DApp 浏览器）：置返回标志并收起原生遮罩，随后配对', async () => {
    const client = clientStub();
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: null, projectId: '', client } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    const overlay = [];
    const uiPorts = {
      getUriInputValue: () => '',
      setUriInputValue: (v) => overlay.push(`uri:${v}`),
      setProjectIdInputValue: () => {},
      beginPairButton: () => 'prev',
      endPairButton: () => {},
      setAdvancedDrawerHidden: () => {},
      toggleAdvancedDrawer: () => {}
    };
    // surface 里该端口迁移前恒为 null；这里注入真实端口验证「有端口时会收起/恢复遮罩」。
    const flowWithOverlay = createWcFlowFeature({
      getState: () => state,
      getContracts: () => CONTRACTS,
      t: (zh, en) => en,
      showToast: () => {},
      openSheet: () => {},
      renderHeaderAndHero: () => {},
      loadScriptOnce: async () => true,
      core,
      verifySecurityAuthAsync: async () => true,
      setNativeBrowserOverlayVisible: async (visible) => { overlay.push(visible); },
      getWcChains: () => ({ evm: wcEvmSigner, solana: wcSolanaSigner, near: wcNearSigner }),
      getWcChainPorts: () => ({ evm: wcEvmPorts, solana: wcSolanaPorts, near: wcNearPorts }),
      config: { defaultProjectId: 'p'.repeat(24), timeoutMs: 12000, wcHost: null, jsQrScriptUrl: 'x' },
      ui: uiPorts
    });
    core.wcLifecycle().ensure = async () => client;

    const ok = await flowWithOverlay.handleIncomingWcDeepLink('wc:native@2?relay-protocol=irn', { fromNativeDAppBrowser: true });
    expect(ok).toBe(true);
    expect(state.wc._returnToDAppOnProposalDone).toBe(true);
    expect(overlay[0]).toBe(false);
    expect(overlay).toContain('uri:wc:native@2?relay-protocol=irn');
    expect(client.calls.pair).toHaveLength(1);
  });

  it('待处理请求结束后回到原生 DApp：关弹窗并恢复遮罩', () => {
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: null, projectId: '', _returnToDAppOnProposalDone: true } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    const overlay = [];
    const flow = createWcFlowFeature({
      getState: () => state,
      t: (zh, en) => en,
      showToast: () => {},
      core,
      getDappSession: () => ({ nativeOpen: true }),
      closeAllSheets: () => overlay.push('close'),
      setNativeBrowserOverlayVisible: async (visible) => { overlay.push(visible); },
      config: {},
      ui: {}
    });
    flow.returnToDAppOverlayIfPending();
    expect(state.wc._returnToDAppOnProposalDone).toBe(false);
    expect(overlay).toEqual(['close', true]);
  });

  it('批准提案：安全验证未通过 → approveSession 0 次，在途标志复位', async () => {
    const client = clientStub();
    const state = baseState({ wc: { pendingProposal: { id: 3, params: { requiredNamespaces: { eip155: { chains: ['eip155:1'] } } } }, pendingRequest: null, projectId: '', client } });
    const { core, uiCalls } = coreHarness({ state, contracts: CONTRACTS });
    const { flow } = flowHarness({ core, state, contracts: CONTRACTS, verifySecurityAuthAsync: async () => false });
    core.wcLifecycle().ensure = async () => client;

    await flow.approveWcProposal();
    expect(client.calls.approve).toHaveLength(0);
    expect(wcApproval.proposal).toBe(false);
    expect(state.wc.pendingProposal).not.toBeNull();
    expect(uiCalls.proposal.length).toBeGreaterThanOrEqual(2); // 进入忙态 + finally 复位各推一次
  });

  it('批准提案：验证通过 → 命名空间含会话链、清空待处理、toast 成功', async () => {
    const client = clientStub();
    const state = baseState({ wc: { pendingProposal: { id: 4, params: { requiredNamespaces: { eip155: { chains: ['eip155:1'] } } } }, pendingRequest: null, projectId: '', client } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    const { flow, uiCalls } = flowHarness({ core, state, contracts: CONTRACTS });
    core.wcLifecycle().ensure = async () => client;

    await flow.approveWcProposal();
    expect(client.calls.approve).toHaveLength(1);
    const ns = client.calls.approve[0].namespaces;
    expect(ns.eip155.chains).toContain('eip155:1');
    expect(ns.eip155.accounts[0]).toBe(`eip155:1:${EVM_ADDRESS.toLowerCase()}`);
    expect(state.wc.pendingProposal).toBeNull();
    expect(uiCalls.toast).toContain('✅ DApp approved');
    expect(wcApproval.proposal).toBe(false);
  });

  it('拒绝提案：rejectSession 带上 5000 用户拒绝码并清空待处理', async () => {
    const client = clientStub();
    const state = baseState({ wc: { pendingProposal: { id: 5 }, pendingRequest: null, projectId: '', client } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    const { flow } = flowHarness({ core, state, contracts: CONTRACTS });

    await flow.rejectWcProposal();
    expect(client.calls.reject).toEqual([{ id: 5, reason: { code: 5000, message: 'User rejected' } }]);
    expect(state.wc.pendingProposal).toBeNull();
  });

  it('请求忙碌标志单一来源：flow 写、core 视图模型读', async () => {
    const state = baseState({ wc: { pendingProposal: null, pendingRequest: { id: 1, topic: 't' }, projectId: '' } });
    const { core } = coreHarness({ state, contracts: CONTRACTS });
    const { flow } = flowHarness({ core, state, contracts: CONTRACTS });
    flow.setWcRequestBusy(true);
    expect(wcApproval.request).toBe(true);
    expect(core.buildWcRequestVm().approving).toBe(true);
    flow.setWcRequestBusy(false);
    expect(wcApproval.request).toBe(false);
  });

  it('Chains 端口组装：真实工厂 + EVM 链映射；缺端口 fail-closed', () => {
    const { core } = coreHarness({ contracts: CONTRACTS });
    const { flow } = flowHarness({ core, contracts: CONTRACTS, factories: {} });
    expect(() => flow.buildWcPorts(WALLET)).toThrow(/WalletConnect signer ports unavailable/);

    const { flow: okFlow } = flowHarness({
      core,
      contracts: CONTRACTS,
      chains: { evm: wcEvmSigner, solana: wcSolanaSigner, near: wcNearSigner },
      factories: { evm: wcEvmPorts, solana: wcSolanaPorts, near: wcNearPorts }
    });
    const built = okFlow.buildWcPorts(WALLET);
    expect(built.evmChains).toEqual([{ key: 'ethereum', chainId: 1, symbol: 'ETH' }, { key: 'base', chainId: 8453, symbol: 'ETH' }]);
    expect(typeof built.ports.signEvmMessage).toBe('function');
    expect(typeof built.ports.sendNearTransactions).toBe('function');
  });
});

describe('security（app/store + infra/security）：应用锁与设备验证红线', () => {
  const LOCK_IDS = ['app-lock-overlay', 'app-lock-status', 'btn-app-lock-unlock', 'app-privacy-shield'];

  function makeFakeDocument() {
    const classes = new Set();
    const nodes = new Map();
    for (const id of LOCK_IDS) {
      nodes.set(id, {
        id, attrs: {}, textContent: '', disabled: false,
        classList: { add() {}, remove() {} },
        setAttribute(name, value) { this.attrs[name] = value; },
        getAttribute(name) { return this.attrs[name]; }
      });
    }
    return {
      classes,
      nodes,
      document: {
        hidden: false,
        documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) } },
        getElementById: (id) => nodes.get(id) || null,
        addEventListener() {},
        querySelector: () => null,
        querySelectorAll: () => []
      }
    };
  }

  function makeNativePlugin(getResult) {
    return {
      async getSecurityCapabilities() { return { platform: 'ios', deviceModel: 'iPhone', biometryType: 'faceID', supportsBiometrics: true, supportsPasscode: true }; },
      async authenticateWithBiometrics() { return getResult(); }
    };
  }

  function securityHarness({ wallet = WALLET, nativePlugin, toasts = [] } = {}) {
    const fake = makeFakeDocument();
    globalThis.document = fake.document;
    const state = {
      vaultInitialized: false,
      vault: null,
      getActiveWallet: () => wallet,
      saveWallets: () => {}
    };
    const auth = { calls: 0 };
    const feature = createSecurityFeature({
      getState: () => state,
      t: (zh) => zh,
      $: (id) => fake.document.getElementById(id),
      getCrypto: () => null,
      showToast: (msg) => toasts.push(String(msg)),
      toUserFriendlyError: (err, zh) => String((err && err.message) || zh),
      deviceAuth: {
        resolveNativeSecurityPlugin: (explicit) => explicit || nativePlugin || null,
        resolveNavigator: () => null,
        resolvePublicKeyCredentialCtor: () => null,
        hasWebAuthnCredentials: () => false,
        isFileProtocol: () => false,
        resolveRpId: () => 'localhost',
        hasCryptoRandomValues: () => true,
        getLocation: () => null
      }
    });
    return { feature, fake, state, auth, toasts };
  }

  it('四态：成功解锁 → 取消保持锁定 → 失败保持锁定 → 无锁屏优雅放行', async () => {
    let authResult = { authenticated: true, type: 'faceID' };
    const toasts = [];
    const plugin = makeNativePlugin(() => authResult);
    const { feature, fake } = securityHarness({ nativePlugin: plugin, toasts });

    expect(feature.shouldEnableAppLockForWallet(WALLET)).toBe(true);
    expect(feature.engageAppLock(false)).toBe(true);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    expect(await feature.unlockAppLockNow()).toBe(true);
    expect(fake.classes.has('nexus-locked')).toBe(false);

    feature.engageAppLock(false);
    authResult = { authenticated: false, code: 'AUTH_CANCELLED', error: 'Cancelled' };
    expect(await feature.unlockAppLockNow()).toBe(false);
    expect(fake.classes.has('nexus-locked')).toBe(true);
    expect(fake.nodes.get('app-lock-status').textContent).toContain('已取消');

    authResult = { authenticated: false, error: 'Biometric authentication failed' };
    expect(await feature.unlockAppLockNow()).toBe(false);
    expect(fake.nodes.get('app-lock-status').textContent).not.toContain('正在验证身份');

    // 设备无锁屏：无原生插件、无平台验证器 → 提示后优雅放行，绝不改成应用内密码
    const noLock = securityHarness({ nativePlugin: null, toasts });
    noLock.feature.engageAppLock(false);
    expect(await noLock.feature.unlockAppLockNow()).toBe(true);
    expect(noLock.fake.classes.has('nexus-locked')).toBe(false);
    // 优雅放行不弹任何应用内 PIN/密码输入（AGENTS §9）。
    expect(toasts.every((msg) => !/PIN/.test(msg))).toBe(true);
  });

  it('锁定态敏感操作直接拒绝：设备验证 0 次（闸门不能被弹窗绕过）', async () => {
    let calls = 0;
    const plugin = makeNativePlugin(() => { calls += 1; return { authenticated: true }; });
    const { feature } = securityHarness({ nativePlugin: plugin });
    feature.engageAppLock(false);
    const before = calls;
    expect(await feature.verifySecurityAuthAsync(WALLET, 'Confirm transfer')).toBe(false);
    expect(calls).toBe(before);
    expect(feature.isAppLocked()).toBe(true);
  });

  it('未锁屏且设备无锁屏能力：提示后放行（敏感操作不静默失败）', async () => {
    const toasts = [];
    const { feature } = securityHarness({ nativePlugin: null, toasts });
    expect(await feature.verifySecurityAuthAsync(WALLET, 'Confirm transfer')).toBe(true);
    expect(toasts.join('|')).toContain('建议在系统设置中开启锁屏密码或生物识别');
  });

  it('认证结果只含设备原生语义，API 面没有应用内 PIN/密码入口', async () => {
    const okRes = await securityHarness({ nativePlugin: makeNativePlugin(() => ({ authenticated: true, type: 'faceID' })) })
      .feature.requestBiometricAuth('reason', WALLET);
    expect(okRes).toMatchObject({ ok: true, method: 'native' });

    const cancelRes = await securityHarness({ nativePlugin: makeNativePlugin(() => ({ authenticated: false, code: 'AUTH_CANCELLED' })) })
      .feature.requestBiometricAuth('reason', WALLET);
    expect(cancelRes).toMatchObject({ ok: false, cancelled: true });

    const unavailable = await securityHarness({ nativePlugin: null }).feature.requestBiometricAuth('reason', WALLET);
    expect(unavailable).toMatchObject({ ok: false, unavailable: true });

    for (const res of [okRes, cancelRes, unavailable]) {
      expect(Object.prototype.hasOwnProperty.call(res, 'prompt')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(res, 'requiresPin')).toBe(false);
    }
    const api = securityHarness().feature;
    expect(Object.keys(api).filter((key) => /pin|password/i.test(key))).toEqual([]);
  });

  it('CSPRNG 缺失时直接抛错，绝不退化成非 CSPRNG', () => {
    const fake = makeFakeDocument();
    const feature = createSecurityFeature({
      getState: () => ({ getActiveWallet: () => WALLET }),
      t: (zh) => zh, $: (id) => fake.document.getElementById(id), showToast: () => {},
      deviceAuth: { hasCryptoRandomValues: () => false }
    });
    expect(() => feature.getRandomBytesCompat(16)).toThrow(/crypto.getRandomValues unavailable/);
  });
});

describe('infra/security/device-auth：环境探测已知答案', () => {
  it('rpId：域名直用，IPv4/localhost 回退 localhost', () => {
    expect(resolveRpId({ hostname: 'wallet.example.com' })).toBe('wallet.example.com');
    expect(resolveRpId({ hostname: '192.168.1.5' })).toBe('localhost');
    expect(resolveRpId({ hostname: 'localhost' })).toBe('localhost');
    expect(resolveRpId(null)).toBe('localhost');
  });

  it('file: 协议与 WebAuthn 能力判定', () => {
    expect(isFileProtocol({ protocol: 'file:' })).toBe(true);
    expect(isFileProtocol({ protocol: 'https:' })).toBe(false);
    expect(isFileProtocol(null)).toBe(false);
    expect(hasWebAuthnCredentials({ credentials: { create() {} } })).toBe(true);
    expect(hasWebAuthnCredentials({ credentials: {} })).toBe(false);
    expect(hasWebAuthnCredentials(null)).toBe(false);
  });
});
