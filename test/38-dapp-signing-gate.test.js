// 真实行为测试：内置 DApp 浏览器的签名闸门。
//
// 目标（安全红线）：页面注入的 provider 只能把签名请求转给 WalletConnect 授权路径，
// 未授权来源 = 本地 4100 + 0 次签名；授权来源 = 恰好一次 Chains 签名，且
// 旧 dapp-browser 的直签入口（handleDAppRpcRequest 的签名分支 / executeEvmRawSteps 等）零调用。
'use strict';

const {
  test,
  assert,
  cryptoEngine,
  chainContracts,
  state,
  dappBrowser,
  uiController,
  TEST_MNEMONIC,
  withMockedStorage,
  createMockDomElement
} = require('./helpers.js');
const ethers = require('../ethers.umd.min.js');

const LOCAL_EVM_KEY = '0x' + '11'.repeat(32);
const LOCAL_EVM_ADDRESS = new ethers.Wallet(LOCAL_EVM_KEY).address;
const SOL_ADDRESS = '9xQeWvG816bUx9EPf1Wq1i7t3f9Jp3Y8Y9h1kK7rXyZa';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, label, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(5);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function createDom() {
  const domMap = new Map([
    ['dapp-connected-section', createMockDomElement('dapp-connected-section')],
    ['dapp-catalog-list', createMockDomElement('dapp-catalog-list')],
    ['dapp-filter-bar', createMockDomElement('dapp-filter-bar')],
    ['dapp-url-input', createMockDomElement('dapp-url-input')],
    ['sheet-dapp-browser', createMockDomElement('sheet-dapp-browser', { _isSheet: true })],
    ['sheet-dapp-approve', createMockDomElement('sheet-dapp-approve', { _isSheet: true })],
    ['sheet-backdrop', createMockDomElement('sheet-backdrop')]
  ]);
  const noopStyle = () => ({ setProperty() {}, removeProperty() {}, getPropertyValue: () => '' });
  const noopEl = () => ({ appendChild() {}, removeChild() {}, remove() {}, setAttribute() {}, style: noopStyle() });
  const doc = {
    hidden: false,
    documentElement: { lang: 'en', classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, ...noopEl() },
    head: noopEl(),
    body: { classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, ...noopEl() },
    addEventListener() {},
    removeEventListener() {},
    createElement: (tag) => createMockDomElement(`created-${String(tag)}`, { tagName: String(tag).toUpperCase(), appendChild() {}, removeChild() {}, remove() {}, setAttribute(k, v) { this.attributes[k] = String(v); } }),
    getElementById: (id) => domMap.get(id) || null,
    querySelectorAll: (sel) => {
      if (sel === '.bottom-sheet.open') {
        return Array.from(domMap.values()).filter((el) => el.classList && el.classList.contains('open') && el._isSheet);
      }
      return [];
    },
    querySelector: () => null
  };
  return { domMap, doc };
}

async function withDappHarness(fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevCap = globalThis.Capacitor;
  const prevEthers = globalThis.ethers;
  const { domMap, doc } = createDom();
  globalThis.document = doc;
  globalThis.window = globalThis;
  globalThis.ethers = ethers;

  const listeners = {};
  const responses = [];
  const opened = [];
  const providerEvents = [];
  globalThis.Capacitor = {
    Plugins: {
      NativeDAppBrowser: {
        addListener: (name, handler) => { listeners[name] = handler; return { remove() {} }; },
        openUrl: async (opts) => { opened.push(opts); },
        setOverlayVisible: async () => {},
        emitProviderEvent: async (ev) => { providerEvents.push(ev); },
        sendResponse: async (res) => { responses.push(res); }
      }
    }
  };

  try {
    return await fn({ domMap, listeners, responses, opened, providerEvents });
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevCap === undefined) delete globalThis.Capacitor; else globalThis.Capacitor = prevCap;
    if (prevEthers === undefined) delete globalThis.ethers; else globalThis.ethers = prevEthers;
  }
}

function installLegacySignerSpies() {
  const counts = { handleDappRequest: 0, executeEvmRawSteps: 0, sendEvmContractCall: 0, mpcSignature: 0, nearBatch: 0 };
  const orig = {
    handle: dappBrowser.handleDAppRpcRequest,
    rawSteps: chainContracts.executeEvmRawSteps,
    contractCall: chainContracts.sendEvmContractCall,
    mpc: chainContracts.requestNearMpcChainSignature,
    nearBatch: chainContracts.signAndSendNearActionsBatch
  };
  dappBrowser.handleDAppRpcRequest = async (...args) => {
    counts.handleDappRequest += 1;
    return orig.handle.apply(dappBrowser, args);
  };
  chainContracts.executeEvmRawSteps = async (...args) => {
    counts.executeEvmRawSteps += 1;
    if (typeof orig.rawSteps === 'function') return orig.rawSteps.apply(chainContracts, args);
    return { txHash: '' };
  };
  chainContracts.sendEvmContractCall = async (...args) => {
    counts.sendEvmContractCall += 1;
    throw new Error('legacy sendEvmContractCall must not be used by the DApp signing path');
  };
  chainContracts.requestNearMpcChainSignature = async (...args) => {
    counts.mpcSignature += 1;
    return orig.mpc.apply(chainContracts, args);
  };
  chainContracts.signAndSendNearActionsBatch = async (...args) => {
    counts.nearBatch += 1;
    return orig.nearBatch.apply(chainContracts, args);
  };
  const restore = () => {
    dappBrowser.handleDAppRpcRequest = orig.handle;
    chainContracts.executeEvmRawSteps = orig.rawSteps;
    chainContracts.sendEvmContractCall = orig.contractCall;
    chainContracts.requestNearMpcChainSignature = orig.mpc;
    chainContracts.signAndSendNearActionsBatch = orig.nearBatch;
  };
  return { counts, restore };
}

function sendBridgeMessage(listeners, payload) {
  const handler = listeners.bridgeMessage;
  assert.equal(typeof handler, 'function', 'bridgeMessage listener must be bound on launch');
  handler(payload);
}

test('DApp 签名闸门：授权来源 personal_sign 走 WalletConnect 路径且旧直签入口 0 调用', async () => {
  await withMockedStorage({}, async () => {
    await withDappHarness(async ({ domMap, listeners, responses, opened }) => {
      state.initState();
      state.lang = 'en';
      const keys = await cryptoEngine.deriveAllChainKeysAsync(TEST_MNEMONIC);
      const wallet = state.normalizeWalletRecord({
        id: 'w_dapp_gate',
        mnemonic: TEST_MNEMONIC,
        nearNamedAccount: 'alice.near',
        nearAddress: keys.nearAddress,
        nearPublicKey: keys.nearPublicKey,
        nearPrivateKey: keys.nearPrivateKey,
        nearPrivateSeedHex: keys.nearPrivateSeedHex,
        solAddress: SOL_ADDRESS,
        mpcEvmAddress: LOCAL_EVM_ADDRESS,
        evmAddress: LOCAL_EVM_ADDRESS,
        evmPrivateKey: LOCAL_EVM_KEY,
        biometricEnabled: false
      });
      state.wallets = [wallet];
      state.activeWalletId = wallet.id;

      const { counts, restore } = installLegacySignerSpies();
      try {
        // 1) 打开收录来源：自动授权 EVM + Solana，注入脚本带地址
        await uiController.launchDAppUrl('https://app.uniswap.org');
        assert.equal(opened.length, 1, 'native browser must open the catalog DApp');
        assert.ok(opened[0].injectedScript.includes(LOCAL_EVM_ADDRESS), 'authorized origin receives EVM address');

        // 2) 只读请求仍走旧模块（降权上下文），返回已授权地址
        sendBridgeMessage(listeners, {
          nativeOrigin: 'https://app.uniswap.org',
          nativeUrl: 'https://app.uniswap.org/',
          payload: JSON.stringify({ id: 'read-1', namespace: 'evm', method: 'eth_accounts', params: [] })
        });
        await waitFor(() => responses.some((r) => r.id === 'read-1'), 'eth_accounts response');
        const readRes = responses.find((r) => r.id === 'read-1');
        assert.deepEqual(JSON.parse(readRes.resultJson), [LOCAL_EVM_ADDRESS]);
        assert.ok(counts.handleDappRequest >= 1, 'read-only request must still be handled by dapp-browser');

        // 3) 签名请求：先出审批弹窗，确认后经 WC 路径（Chains wc-signer）签名
        const beforeHandle = counts.handleDappRequest;
        const beforeRawSteps = counts.executeEvmRawSteps;
        const beforeMpc = counts.mpcSignature;
        sendBridgeMessage(listeners, {
          nativeOrigin: 'https://app.uniswap.org',
          nativeUrl: 'https://app.uniswap.org/',
          payload: JSON.stringify({
            id: 'sign-1',
            namespace: 'evm',
            method: 'personal_sign',
            origin: 'https://evil.example',
            params: ['0x68656c6c6f', LOCAL_EVM_ADDRESS]
          })
        });
        await waitFor(() => domMap.get('sheet-dapp-approve').classList.contains('open'), 'DApp approval sheet');
        uiController.confirmDAppApproval();
        await waitFor(() => responses.some((r) => r.id === 'sign-1'), 'personal_sign response');

        const signRes = responses.find((r) => r.id === 'sign-1');
        assert.equal(signRes.errorJson, undefined, `signing must succeed, got ${signRes.errorJson}`);
        const signature = JSON.parse(signRes.resultJson);
        assert.match(signature, /^0x[0-9a-f]{130}$/i, 'must return a real 65-byte EVM signature');
        assert.equal(
          ethers.verifyMessage(ethers.getBytes('0x68656c6c6f'), signature).toLowerCase(),
          LOCAL_EVM_ADDRESS.toLowerCase(),
          'signature must recover to the active wallet address'
        );

        assert.equal(counts.handleDappRequest, beforeHandle, 'signing request must never reach legacy dapp-browser handler');
        assert.equal(counts.executeEvmRawSteps, beforeRawSteps, 'signing must not use legacy raw-step executor');
        assert.equal(counts.mpcSignature, beforeMpc, 'local-key wallet must not call MPC signer');
        assert.equal(counts.sendEvmContractCall, 0, 'no legacy contract-call path for personal_sign');

        // 4) 未授权来源：本地 4100，且不产生任何签名
        sendBridgeMessage(listeners, {
          nativeOrigin: 'https://evil.example',
          nativeUrl: 'https://evil.example/app',
          payload: JSON.stringify({
            id: 'sign-evil',
            namespace: 'evm',
            method: 'personal_sign',
            origin: 'https://app.uniswap.org',
            params: ['0x68656c6c6f', LOCAL_EVM_ADDRESS]
          })
        });
        await waitFor(() => {
          assert.equal(
            domMap.get('sheet-dapp-approve').classList.contains('open'),
            false,
            'unauthorized signing request must not open an approval prompt'
          );
          return responses.some((r) => r.id === 'sign-evil');
        }, 'unauthorized response');
        const evilRes = responses.find((r) => r.id === 'sign-evil');
        assert.equal(JSON.parse(evilRes.errorJson).code, 4100, 'unconnected origin must be rejected with 4100');
        assert.equal(evilRes.resultJson, undefined, 'unauthorized request must not return a signature');
        assert.equal(counts.handleDappRequest, beforeHandle, 'unauthorized request must not reach legacy handler');
        assert.equal(counts.executeEvmRawSteps, beforeRawSteps, 'unauthorized request must not execute');

        // 5) 已连接来源但命名空间未授权（Solana 未连接）：同样 4100
        await uiController.launchDAppUrl('https://untrusted.example/app');
        sendBridgeMessage(listeners, {
          nativeOrigin: 'https://untrusted.example',
          nativeUrl: 'https://untrusted.example/app',
          payload: JSON.stringify({
            id: 'sign-sol',
            namespace: 'solana',
            method: 'signMessage',
            params: [{ messageBase64: 'aGVsbG8=' }]
          })
        });
        await waitFor(() => {
          assert.equal(
            domMap.get('sheet-dapp-approve').classList.contains('open'),
            false,
            'unapproved namespace must not open an approval prompt'
          );
          return responses.some((r) => r.id === 'sign-sol');
        }, 'unconnected namespace response');
        const solRes = responses.find((r) => r.id === 'sign-sol');
        assert.equal(JSON.parse(solRes.errorJson).code, 4100, 'unapproved namespace must be rejected');
        assert.equal(solRes.resultJson, undefined);
      } finally {
        restore();
      }
    });
  });
});

test('DApp 签名闸门：NEAR 消息签名同样经 WalletConnect 路径，返回真实 NEP-413 签名', async () => {
  await withMockedStorage({}, async () => {
    await withDappHarness(async ({ domMap, listeners, responses }) => {
      state.initState();
      state.lang = 'en';
      const keys = await cryptoEngine.deriveAllChainKeysAsync(TEST_MNEMONIC);
      const wallet = state.normalizeWalletRecord({
        id: 'w_dapp_near',
        mnemonic: TEST_MNEMONIC,
        nearNamedAccount: 'alice.near',
        nearAddress: keys.nearAddress,
        nearPublicKey: keys.nearPublicKey,
        nearPrivateKey: keys.nearPrivateKey,
        nearPrivateSeedHex: keys.nearPrivateSeedHex,
        solAddress: keys.solAddress,
        mpcEvmAddress: keys.mpcEvmAddress,
        evmAddress: keys.mpcEvmAddress,
        biometricEnabled: false
      });
      state.wallets = [wallet];
      state.activeWalletId = wallet.id;

      const { counts, restore } = installLegacySignerSpies();
      try {
        await uiController.launchDAppUrl('https://app.uniswap.org');
        const beforeHandle = counts.handleDappRequest;
        const nonce = Buffer.from('11'.repeat(32), 'hex').toString('base64');
        sendBridgeMessage(listeners, {
          nativeOrigin: 'https://app.uniswap.org',
          nativeUrl: 'https://app.uniswap.org/',
          payload: JSON.stringify({
            id: 'near-sign-1',
            namespace: 'near',
            method: 'signMessage',
            params: [{ message: 'Sign in to Nexus', recipient: 'app.uniswap.org', nonce }]
          })
        });
        await waitFor(() => domMap.get('sheet-dapp-approve').classList.contains('open'), 'NEAR approval sheet');
        uiController.confirmDAppApproval();
        await waitFor(() => responses.some((r) => r.id === 'near-sign-1'), 'NEAR signMessage response');

        const res = responses.find((r) => r.id === 'near-sign-1');
        assert.equal(res.errorJson, undefined, `NEAR signing must succeed, got ${res.errorJson}`);
        const signed = JSON.parse(res.resultJson);
        assert.equal(signed.accountId, 'alice.near');
        assert.ok(String(signed.publicKey || '').startsWith('ed25519:'), 'must return the NEAR public key');
        const sigBytes = Buffer.from(String(signed.signature || ''), 'base64');
        assert.equal(sigBytes.length, 64, 'NEP-413 signature must be 64 bytes');
        assert.equal(counts.handleDappRequest, beforeHandle, 'NEAR signing must not reach legacy dapp-browser handler');
        assert.equal(counts.nearBatch, 0, 'near_signMessage must not use the transaction batch signer');
      } finally {
        restore();
      }
    });
  });
});
