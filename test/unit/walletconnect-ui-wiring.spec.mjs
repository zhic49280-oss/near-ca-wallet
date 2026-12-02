// 接线测试：真实 src/ui-controller.js（229/230）→ Domain 计划 → Chains 签名。
// 断言：授权通过时 DApp 只收到签名（已知答案）；未授权会话/链/方法时本地拒绝且签名器 0 次调用。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const wcPairing = require('../../src/domain/wallet/wc-pairing.mjs');
const wcSession = require('../../src/domain/wallet/wc-session.mjs');
const wcRequest = require('../../src/domain/wallet/wc-request.mjs');
const wcRequestFlow = require('../../src/domain/wallet/wc-request-flow.mjs');
const evmSigner = require('../../src/chains/evm/wc-signer.mjs');
const solanaSigner = require('../../src/chains/solana/wc-signer.mjs');
const nearSigner = require('../../src/chains/near/wc-signer.mjs');
const ethers = require('../../ethers.umd.min.js');

const EVM_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const EVM_ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const EXPECTED_PERSONAL_SIGN =
  '0x1f5ab21532719eaea8a32815e885be00e936fc1ba7d686b7c6e257f08d6f497273f8a0f8852df118d831b2a6a17f5a19d0f6ab9d445f3a0ffa7b7c439be682851c';
const UI_PATH = require.resolve('../../src/app-bundle.js');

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

let savedGlobals = null;

function loadUi({ signerSpy }) {
  delete require.cache[UI_PATH];
  const ui = require('../../src/app-bundle.js').ui;
  // 产物求值会发布 NearCAExecution.bytes/solana 等，WC 桩在 require 之后安装（调用期解析）。
  globalThis.NearCAExecution = Object.assign({}, globalThis.NearCAExecution || {}, {
    wcDomain: { ...wcPairing, ...wcSession, ...wcRequest, ...wcRequestFlow },
    wcChains: {
      evm: { ...evmSigner, signWcPersonalMessage: signerSpy },
      solana: solanaSigner,
      near: nearSigner
    }
  });
  // 产物求值会重新发布 NearCAState/NearCAContracts，harness 的桩必须在 require 之后装回。
  if (savedGlobals) Object.assign(globalThis, savedGlobals);
  // 假 DOM：摘掉真实 Preact 挂载入口（toast/面板），保留纯函数。
  globalThis.NearCAFramework = Object.assign({}, globalThis.NearCAFramework);
  for (const k of Object.keys(globalThis.NearCAFramework)) {
    if (k.startsWith('mount') || k === 'render') delete globalThis.NearCAFramework[k];
  }
  return ui;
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
  globalThis.NearCAState = state;
  globalThis.NearCAContracts = {
    EVM_CHAINS: { ethereum: { chainId: 1, symbol: 'ETH' }, base: { chainId: 8453, symbol: 'ETH' } },
    resolveWalletEvmSender: () => EVM_ADDRESS,
    getWalletNearSignerCredentials: () => ({ accountId: 'alice.near', publicKeyStr: 'ed25519:test', privateKeyStr: 'ed25519:test' }),
    validateSufficientChainBalance: () => {},
    ensureWalletSigningKeysAsync: async (w) => w,
    requestNearMpcChainSignature: mpcSpy,
    sendEvmContractCall: async () => ({ txHash: '0xfeed' })
  };
  globalThis.ethers = ethers;
  globalThis.document = makeDom();
  savedGlobals = { NearCAState: state, NearCAContracts: globalThis.NearCAContracts };
  return { wallet, session, responded, mpcSpy };
}

describe('UI → Domain → Chains 接线（WalletConnect 签名请求）', () => {
  beforeEach(() => {
    globalThis.localStorage = globalThis.localStorage || undefined;
  });

  it('授权通过：只回传签名（已知答案），本地私钥路径不触发 MPC', async () => {
    const signerSpy = vi.fn(evmSigner.signWcPersonalMessage);
    const harness = makeHarness({
      request: {
        id: 11,
        topic: 'topic_wc',
        params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [EVM_ADDRESS, 'Hello WalletConnect!'] } }
      }
    });
    loadUi({ signerSpy });
    await globalThis.approveWcRequest();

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
    const signerSpy = vi.fn(evmSigner.signWcPersonalMessage);
    const harness = makeHarness({
      sessionChains: ['eip155:56'],
      request: {
        id: 12,
        topic: 'topic_wc',
        params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [EVM_ADDRESS, '0x1234'] } }
      }
    });
    loadUi({ signerSpy });
    await globalThis.approveWcRequest();

    expect(signerSpy).not.toHaveBeenCalled();
    expect(harness.mpcSpy).not.toHaveBeenCalled();
    expect(harness.responded).toHaveLength(1);
    expect(harness.responded[0].response.error.code).toBe(4100);
  });

  it('会话未批准该方法：本地拒绝且 0 次签名调用', async () => {
    const signerSpy = vi.fn(evmSigner.signWcPersonalMessage);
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
    loadUi({ signerSpy });
    await globalThis.approveWcRequest();

    expect(signerSpy).not.toHaveBeenCalled();
    expect(harness.responded).toHaveLength(1);
    expect(harness.responded[0].response.error.code).toBe(4100);
  });
});
