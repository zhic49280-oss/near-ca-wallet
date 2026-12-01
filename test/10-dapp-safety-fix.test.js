'use strict';

const {
  test,
  assert,
  dappBrowser,
  chainContracts,
  cryptoEngine,
  state,
  uiController,
  TEST_MNEMONIC,
  withMockedStorage,
  createMockDomElement
} = require('./helpers.js');

function createTestWallet() {
  return {
    evmAddress: '0x1111111111111111111111111111111111111111',
    evmPrivateKey: '0x0123456789012345678901234567890123456789012345678901234567890123'
  };
}

function buildErc20ApproveData(spenderHex40, amountBig) {
  const cleanSpender = spenderHex40.replace(/^0x/i, '').toLowerCase().padStart(64, '0');
  const amountHex = BigInt(amountBig).toString(16).padStart(64, '0');
  return `0x095ea7b3${cleanSpender}${amountHex}`;
}

function buildSetApprovalForAllData(operatorHex40, approved) {
  const cleanOperator = operatorHex40.replace(/^0x/i, '').toLowerCase().padStart(64, '0');
  const flagHex = (approved ? 1n : 0n).toString(16).padStart(64, '0');
  return `0xa22cb465${cleanOperator}${flagHex}`;
}

test('P1-2: eth_sendTransaction decodes ERC-20 unlimited approve and passes isHighRisk + riskWarning', async () => {
  const spender = '0x2222222222222222222222222222222222222222';
  const maxUint256 = (1n << 256n) - 1n;
  const data = buildErc20ApproveData(spender, maxUint256);

  let capturedApproval = null;
  let executedSteps = false;

  const mockContracts = {
    EVM_CHAINS: chainContracts.EVM_CHAINS,
    fromBaseUnits: chainContracts.fromBaseUnits,
    resolveWalletEvmSender: (w) => w.evmAddress,
    validateSufficientChainBalance: () => {},
    executeEvmRawSteps: async () => {
      executedSteps = true;
      return { txHash: '0xabc123' };
    }
  };

  const txHash = await dappBrowser.handleDAppRpcRequest(
    {
      namespace: 'evm',
      method: 'eth_sendTransaction',
      origin: 'https://app.uniswap.org',
      params: [{
        from: '0x1111111111111111111111111111111111111111',
        to: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
        value: '0x0',
        data
      }]
    },
    {
      wallet: createTestWallet(),
      contracts: mockContracts,
      chainKey: 'ethereum',
      requestApprovalAsync: async (detail) => {
        capturedApproval = detail;
        return true;
      },
      verifyAuthAsync: async () => true
    }
  );

  assert.equal(txHash, '0xabc123');
  assert.equal(executedSteps, true);
  assert.ok(capturedApproval, 'requestApprovalAsync must receive approval detail');
  assert.equal(capturedApproval.isHighRisk, true);
  assert.ok(capturedApproval.riskWarning && capturedApproval.riskWarning.length > 0, 'must include riskWarning');
  assert.ok(capturedApproval.summary.includes(spender), 'summary must show decoded spender');
  assert.ok(
    capturedApproval.summary.includes('Unlimited Approval') || capturedApproval.summary.includes('无限授权'),
    'summary must mark Unlimited Approval'
  );
});

test('P1-2: eth_sendTransaction decodes NFT setApprovalForAll(true) with operator and isHighRisk + riskWarning', async () => {
  const operator = '0x3333333333333333333333333333333333333333';
  const data = buildSetApprovalForAllData(operator, true);

  let capturedApproval = null;
  const mockContracts = {
    EVM_CHAINS: chainContracts.EVM_CHAINS,
    fromBaseUnits: chainContracts.fromBaseUnits,
    resolveWalletEvmSender: (w) => w.evmAddress,
    validateSufficientChainBalance: () => {},
    executeEvmRawSteps: async () => ({ txHash: '0xnft456' })
  };

  const txHash = await dappBrowser.handleDAppRpcRequest(
    {
      namespace: 'evm',
      method: 'eth_sendTransaction',
      origin: 'https://opensea.io',
      params: [{
        to: '0x4444444444444444444444444444444444444444',
        value: '0x0',
        data
      }]
    },
    {
      wallet: createTestWallet(),
      contracts: mockContracts,
      chainKey: 'ethereum',
      requestApprovalAsync: async (detail) => {
        capturedApproval = detail;
        return true;
      },
      verifyAuthAsync: async () => true
    }
  );

  assert.equal(txHash, '0xnft456');
  assert.ok(capturedApproval);
  assert.equal(capturedApproval.isHighRisk, true);
  assert.ok(capturedApproval.riskWarning && capturedApproval.riskWarning.length > 0);
  assert.ok(capturedApproval.summary.includes(operator), 'summary must show operator');
  assert.ok(capturedApproval.summary.includes('Enabled (All)'), 'summary must show Enabled (All)');

  // Also verify revoked setApprovalForAll(false) is not marked high risk
  const revokedDecoded = dappBrowser.decodeEvmApprovalCalldata(buildSetApprovalForAllData(operator, false));
  assert.equal(revokedDecoded.approved, false);
  assert.equal(revokedDecoded.isHighRisk, false);
  assert.equal(revokedDecoded.riskWarning, '');
  assert.ok(revokedDecoded.summaryLines.join('\n').includes('Revoked'));
});

test('P1-3: eth_sign triggers kind=blindSign, isHighRisk=true, requireSecondConfirm=true, riskWarning and does not sign when rejected', async () => {
  const wallet = createTestWallet();
  const digest = '0x' + 'ab'.repeat(32);
  let capturedApproval = null;
  let verifyAuthCalled = false;

  const mockContracts = {
    EVM_CHAINS: chainContracts.EVM_CHAINS,
    resolveWalletEvmSender: (w) => w.evmAddress
  };

  // Test [msg, addr] order as well as rejection
  await assert.rejects(
    async () => {
      await dappBrowser.handleDAppRpcRequest(
        {
          namespace: 'evm',
          method: 'eth_sign',
          origin: 'https://evil-dapp.example',
          params: [digest, wallet.evmAddress]
        },
        {
          wallet,
          contracts: mockContracts,
          chainKey: 'ethereum',
          requestApprovalAsync: async (detail) => {
            capturedApproval = detail;
            return false;
          },
          verifyAuthAsync: async () => {
            verifyAuthCalled = true;
            return true;
          }
        }
      );
    },
    (err) => err && err.code === 4001
  );

  assert.ok(capturedApproval, 'requestApprovalAsync must be called for eth_sign');
  assert.equal(capturedApproval.kind, 'blindSign');
  assert.equal(capturedApproval.isHighRisk, true);
  assert.equal(capturedApproval.requireSecondConfirm, true);
  assert.ok(capturedApproval.riskWarning && capturedApproval.riskWarning.length > 0, 'must include riskWarning');
  assert.ok(capturedApproval.summary.includes(digest), 'must parse [msg, addr] param order');
  assert.equal(verifyAuthCalled, false, 'must not proceed to biometric/signing when user rejects');
});

test('P1-3: eth_sign UI flow passes high-risk banner props and enforces second-confirm guard before signing', async () => {
  await withMockedStorage({}, async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevCap = globalThis.Capacitor;
    const prevFw = globalThis.NearCAFramework;
    const domMap = new Map([
      ['dapp-connected-section', createMockDomElement('dapp-connected-section')],
      ['dapp-catalog-list', createMockDomElement('dapp-catalog-list')],
      ['dapp-filter-bar', createMockDomElement('dapp-filter-bar')],
      ['dapp-approve-body', createMockDomElement('dapp-approve-body')],
      ['sheet-dapp-browser', createMockDomElement('sheet-dapp-browser', { _isSheet: true })],
      ['sheet-dapp-approve', createMockDomElement('sheet-dapp-approve', { _isSheet: true })],
      ['sheet-backdrop', createMockDomElement('sheet-backdrop')]
    ]);
    globalThis.document = {
      documentElement: { lang: 'en', classList: { toggle() {}, add() {}, remove() {}, contains: () => false } },
      body: { classList: { toggle() {}, add() {}, remove() {}, contains: () => false } },
      getElementById: (id) => domMap.get(id) || null,
      querySelectorAll: (sel) => (sel === '.bottom-sheet.open'
        ? Array.from(domMap.values()).filter((el) => el.classList && el.classList.contains('open') && el._isSheet)
        : []),
      querySelector: () => null
    };

    const capturedPanels = [];
    const confirmMessages = [];
    const listeners = {};
    const responses = [];
    globalThis.window = globalThis;
    globalThis.window.confirm = (msg) => { confirmMessages.push(String(msg)); return false; };
    globalThis.NearCAFramework = Object.assign({}, prevFw || {}, {
      mountDAppBookmarksPanel: () => true,
      mountDAppApprovePanel: (_el, props) => { capturedPanels.push(props); return true; }
    });
    globalThis.Capacitor = {
      Plugins: {
        NativeDAppBrowser: {
          addListener: (name, fn) => { listeners[name] = fn; return { remove() {} }; },
          openUrl: async () => {},
          setOverlayVisible: async () => {},
          emitProviderEvent: async () => {},
          sendResponse: async (res) => { responses.push(res); }
        }
      }
    };

    const prevWallets = state.wallets;
    const prevActive = state.activeWalletId;
    try {
      state.initState();
      state.lang = 'en';
      const keys = await cryptoEngine.deriveAllChainKeysAsync(TEST_MNEMONIC);
      const wallet = state.normalizeWalletRecord({
        id: 'w_p1_3',
        mnemonic: TEST_MNEMONIC,
        nearAddress: keys.nearAddress,
        nearPublicKey: keys.nearPublicKey,
        solAddress: keys.solAddress,
        mpcEvmAddress: '0x1111111111111111111111111111111111111111',
        evmAddress: '0x1111111111111111111111111111111111111111',
        biometricEnabled: false
      });
      state.wallets = [wallet];
      state.activeWalletId = wallet.id;

      await uiController.launchDAppUrl('https://app.uniswap.org');
      listeners.bridgeMessage({
        nativeOrigin: 'https://app.uniswap.org',
        nativeUrl: 'https://app.uniswap.org/',
        payload: JSON.stringify({
          id: 'p13-eth-sign',
          namespace: 'evm',
          method: 'eth_sign',
          params: [wallet.evmAddress, '0x' + 'ab'.repeat(32)]
        })
      });

      for (let i = 0; i < 60 && !domMap.get('sheet-dapp-approve').classList.contains('open'); i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.equal(capturedPanels.length, 1, 'DAppApprovePanel must be mounted with approval props');
      assert.equal(capturedPanels[0].isHighRisk, true, 'eth_sign must pass isHighRisk=true');
      assert.ok(capturedPanels[0].riskWarning && capturedPanels[0].riskWarning.length > 0, 'eth_sign must pass riskWarning');

      await uiController.confirmDAppApproval();
      for (let i = 0; i < 60 && !responses.some((r) => r.id === 'p13-eth-sign'); i++) {
        await new Promise((r) => setTimeout(r, 10));
      }

      assert.equal(confirmMessages.length, 1, 'eth_sign must trigger second confirmation dialog');
      assert.match(confirmMessages[0], /eth_sign/i);
      const res = responses.find((r) => r.id === 'p13-eth-sign');
      assert.ok(res && res.errorJson, 'declining second confirmation must reject with error');
      assert.equal(JSON.parse(res.errorJson).code, 4001);
      assert.equal(res.resultJson, undefined);
    } finally {
      state.wallets = prevWallets;
      state.activeWalletId = prevActive;
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
      if (prevCap === undefined) delete globalThis.Capacitor; else globalThis.Capacitor = prevCap;
      if (prevFw === undefined) delete globalThis.NearCAFramework; else globalThis.NearCAFramework = prevFw;
    }
  });
});
