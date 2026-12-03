// 接线测试：Domain wc-core / wc-flow → Domain 计划 → Chains 签名（零全局注入）。
// 断言：授权通过时 DApp 只收到签名（已知答案）；未授权会话/链/方法时本地拒绝且签名器 0 次调用。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createWcCoreFeature } from '../../src/domain/wallet/wc-core.mjs';
import { createWcFlowFeature } from '../../src/domain/wallet/wc-flow.mjs';
import * as wcPairing from '../../src/domain/wallet/wc-pairing.mjs';
import * as wcSession from '../../src/domain/wallet/wc-session.mjs';
import * as wcRequest from '../../src/domain/wallet/wc-request.ts';
import * as wcRequestFlow from '../../src/domain/wallet/wc-request-flow.mjs';
import * as wcInfra from '../../src/infra/walletconnect/index.mjs';
import * as evmSigner from '../../src/chains/evm/wc-signer.ts';
import * as solanaSigner from '../../src/chains/solana/wc-signer.ts';
import * as nearSigner from '../../src/chains/near/wc-signer.mjs';
import * as evmWcPorts from '../../src/chains/evm/wc-ports.ts';
import * as solanaWcPorts from '../../src/chains/solana/wc-ports.ts';
import * as evmSigner from '../../src/chains/evm/wc-signer.ts';
import * as solanaSigner from '../../src/chains/solana/wc-signer.ts';
import * as evmWcPorts from '../../src/chains/evm/wc-ports.ts';
import * as solanaWcPorts from '../../src/chains/solana/wc-ports.ts';
import * as nearWcPorts from '../../src/chains/near/wc-ports.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

const EVM_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const EVM_ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const EXPECTED_PERSONAL_SIGN =
  '0x1f5ab21532719eaea8a32815e885be00e936fc1ba7d686b7c6e257f08d6f497273f8a0f8852df118d831b2a6a17f5a19d0f6ab9d445f3a0ffa7b7c439be682851c';

function makeDom() {
  const classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  const el = () => null;
  return {
    hidden: false,
    getElementById: el,
    querySelector: el,
    querySelectorAll: () => [],
    createElement: () => ({ classList, setAttribute() {}, appendChild() {}, insertBefore() {} }),
    addEventListener() {},
    removeEventListener() {},
    documentElement: { lang: 'en', classList },
    body: { classList, appendChild() {}, removeChild() {} }
  };
}

function makeHarness({ sessionChains = ['eip155:1'], sessionMethods = ['personal_sign'], request }) {
  const wallet = {
    id: 'w_wc',
    name: 'WC Wallet',
    evmPrivateKey: EVM_KEY,
    evmAddress: EVM_ADDRESS,
    mpcEvmAddress: EVM_ADDRESS,
    solAddress: ''
  };
  const responded = [];
  const session = {
    topic: 'topic_wc',
    peer: { metadata: { name: 'TestDApp', url: 'https://dapp.example' } },
    namespaces: {
      eip155: {
        chains: sessionChains,
        accounts: [`eip155:1:${EVM_ADDRESS}`],
        methods: sessionMethods
      }
    }
  };
  const client = {
    getActiveSessions: () => ({ topic_wc: session }),
    session: { get: (topic) => (topic === 'topic_wc' ? session : null) },
    respondSessionRequest: async (arg) => { responded.push(arg); },
    disconnectSession: async () => {},
    rejectSession: async () => {}
  };
  const state = {
    lang: 'en',
    wallets: [wallet],
    activeWalletId: wallet.id,
    getActiveWallet() { return this.wallets[0]; },
    wc: { client, projectId: 'p'.repeat(24), initProjectId: 'p'.repeat(24), pendingProposal: null, pendingRequest: request }
  };
  const mpcSpy = vi.fn(async () => {
    throw new Error('MPC path must not be used when a local key exists');
  });
  const contracts = {
    EVM_CHAINS: { ethereum: { chainId: 1, symbol: 'ETH' }, base: { chainId: 8453, symbol: 'ETH' } },
    resolveWalletEvmSender: () => EVM_ADDRESS,
    getWalletNearSignerCredentials: () => ({ accountId: 'alice.near', publicKeyStr: 'ed25519:test', privateKeyStr: 'ed25519:test' }),
    validateSufficientChainBalance: () => {},
    ensureWalletSigningKeysAsync: async (w) => w,
    requestNearMpcChainSignature: mpcSpy,
    sendEvmContractCall: async () => ({ txHash: '0xfeed' })
  };
  const t = (zh, en) => (state.lang === 'en' ? en : zh);
  const wcDomain = { ...wcPairing, ...wcSession, ...wcRequest, ...wcRequestFlow };
  const wcInfraPort = {
    ...wcInfra,
    createWcModuleBridge: () => ({
      requireDomain: () => wcDomain,
      requireChains: () => ({ evm: evmSigner, solana: solanaSigner, near: nearSigner }),
      reset: () => {}
    })
  };
  const core = createWcCoreFeature({
    getState: () => state,
    getContracts: () => contracts,
    t,
    showToast: () => {},
    renderHeaderAndHero: () => {},
    loadScriptOnce: async () => true,
    getInfra: () => wcInfraPort,
    getLocation: () => null,
    approveWcProposal: async () => {},
    rejectWcProposal: async () => {},
    config: {
      timeoutMs: 12000,
      wcHost: globalThis,
      sdkUrl: 'walletconnect.umd.min.js',
      uiText: {
        noProjectId: ['未配置 ID', 'No ID'],
        loading: ['加载组件...', 'Loading...'],
        connecting: ['连接中...', 'Connecting...'],
        ready: ['已就绪', 'Ready'],
        disconnected: ['连接断开', 'Disconnected'],
        reconnecting: ['重新连接中...', 'Reconnecting...'],
        initTimeoutStatus: ['连接超时', 'Init timeout'],
        proposalNoResponse: ['DApp 暂未响应', 'No response'],
        sdkMissing: ['WalletConnect SDK 未加载', 'WalletConnect SDK unavailable'],
        initTimeout: ['连接服务初始化超时', 'Connection service timed out'],
        relayerTimeout: ['连接通道恢复超时', 'Connection recovery timed out'],
        disconnectedSession: ['已断开 DApp 连接', 'Disconnected']
      },
      sessionWalletsStorageKey: 'near_ca_wc_session_wallets_v1'
    },
    ui: {
      sheet: () => null,
      isSheetOpen: () => false,
      renderProposalPanel: () => {},
      toggleRequestCard: () => {},
      hasSessionsPane: () => false,
      renderSessionsPanel: () => {}
    }
  });
  const flow = createWcFlowFeature({
    getState: () => state,
    getContracts: () => contracts,
    t,
    showToast: () => {},
    renderHeaderAndHero: () => {},
    loadScriptOnce: async () => true,
    core,
    openSheet: () => {},
    verifySecurityAuthAsync: async () => true,
    showConfirmDialogAsync: async () => true,
    recordWalletActivity: () => {},
    ensureEthersLoaded: async () => ethers,
    callSolanaRpc: () => { throw new ReferenceError('callSolanaRpc is not defined'); },
    closeAllSheets: () => {},
    getDappSession: () => null,
    getWcChains: () => ({ evm: evmSigner, solana: solanaSigner, near: nearSigner }),
    getWcChainPorts: () => ({ evm: evmWcPorts, solana: solanaWcPorts, near: nearWcPorts }),
    config: { defaultProjectId: 'p'.repeat(24), timeoutMs: 12000, wcHost: globalThis, jsQrScriptUrl: '' },
    ui: {}
  });
  globalThis.document = makeDom();
  return { wallet, session, responded, mpcSpy, flow };
}

describe('UI → Domain → Chains 接线（WalletConnect 签名请求）', () => {
  beforeEach(() => {
    globalThis.localStorage = globalThis.localStorage || undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete globalThis.document;
  });

  it('授权通过：只回传签名（已知答案），本地私钥路径不触发 MPC', async () => {
    const signerSpy = vi.spyOn(evmSigner, 'signWcPersonalMessage');
    const harness = makeHarness({
      request: {
        id: 11,
        topic: 'topic_wc',
        params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [EVM_ADDRESS, 'Hello WalletConnect!'] } }
      }
    });
    await harness.flow.approveWcRequest();

    expect(signerSpy).toHaveBeenCalledTimes(1);
    expect(harness.mpcSpy).not.toHaveBeenCalled();
    expect(harness.responded).toHaveLength(1);
    expect(harness.responded[0].response).toEqual({ id: 11, jsonrpc: '2.0', result: EXPECTED_PERSONAL_SIGN });
    // 回给 DApp 的内容绝不能带私钥/助记词
    expect(JSON.stringify(harness.responded[0])).not.toMatch(/private|mnemonic|seed/i);
    // 签名器只拿到计划对象（无 wallet 字段直接透传密钥）
    const planArg = signerSpy.mock.calls[0][0];
    expect(planArg.message).toBe('Hello WalletConnect!');
    expect(planArg.wallet.mpcEvmAddress).toBe(EVM_ADDRESS);
    expect(planArg.ethers).toBeTruthy();
  });

  it('会话未批准该链：本地拒绝 4100，签名器 0 次调用', async () => {
    const signerSpy = vi.spyOn(evmSigner, 'signWcPersonalMessage');
    const harness = makeHarness({
      sessionChains: ['eip155:56'],
      request: {
        id: 12,
        topic: 'topic_wc',
        params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [EVM_ADDRESS, '0x1234'] } }
      }
    });
    await harness.flow.approveWcRequest();

    expect(signerSpy).not.toHaveBeenCalled();
    expect(harness.mpcSpy).not.toHaveBeenCalled();
    expect(harness.responded).toHaveLength(1);
    expect(harness.responded[0].response.error.code).toBe(4100);
  });

  it('会话未批准该方法：本地拒绝且 0 次签名调用', async () => {
    const signerSpy = vi.spyOn(evmSigner, 'signWcPersonalMessage');
    const harness = makeHarness({
      sessionMethods: ['personal_sign'],
      request: {
        id: 13,
        topic: 'topic_wc',
        params: {
          chainId: 'eip155:1',
          request: { method: 'eth_signTypedData_v4', params: [EVM_ADDRESS, JSON.stringify({ domain: {}, types: {}, message: {} })] }
        }
      }
    });
    await harness.flow.approveWcRequest();

    expect(signerSpy).not.toHaveBeenCalled();
    expect(harness.responded).toHaveLength(1);
    expect(harness.responded[0].response.error.code).toBe(4100);
  });
});
