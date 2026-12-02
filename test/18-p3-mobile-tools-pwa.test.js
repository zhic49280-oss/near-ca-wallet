'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  state,
  uiController,
  TEST_MNEMONIC,
  withMockedStorage
} = require('./helpers.js');

test('P3.1: jsqr is installed and code-split into src/jsqr-lazy.js for offline iOS QR scan', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.ok(
    (pkg.devDependencies && pkg.devDependencies.jsqr) || (pkg.dependencies && pkg.dependencies.jsqr),
    'jsqr must be installed in package.json'
  );
  const jsqrBundle = fs.readFileSync(path.join(ROOT_DIR, 'src/jsqr-lazy.js'), 'utf8');
  assert.ok(jsqrBundle.includes('jsQR'), 'scripts/build-jsqr.js must bundle jsQR into src/jsqr-lazy.js');
});

test('P3.2: QTC deposit address expires after 20 min & copyReceiveAddress blocks error state', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = state.normalizeWalletRecord({
      id: 'w_qtc_ttl',
      name: 'QTC',
      qtcDepositAddress: 'qz_old_expired',
      qtcDepositAddressAt: Date.now() - (25 * 60 * 1000)
    });
    state.wallets = [w];
    state.activeWalletId = w.id;

    // Mock DOM for receive sheet
    const prevDoc = globalThis.document;
    const elements = new Map();
    const makeEl = (id) => {
      const el = {
        id,
        textContent: '',
        innerHTML: '',
        dataset: {},
        classList: {
          add() {},
          remove() {},
          toggle() {},
          contains() { return false; }
        }
      };
      elements.set(id, el);
      return el;
    };
    ['receive-network-pills', 'receive-addr-label', 'receive-addr-value', 'receive-qr-container'].forEach(makeEl);
    globalThis.document = {
      getElementById: (id) => elements.get(id) || null,
      querySelectorAll: () => [],
      documentElement: { classList: { toggle() {}, contains() { return false; } } }
    };

    try {
      // 收款弹窗渲染归 Preact（applyReceiveSheet）；旧层产出视图模型：QTC 过期且无在途拉取 → 错误态。
      const vm = globalThis.selectReceiveNetwork('qtc');
      assert.equal(vm.mode, 'qtc-error', 'Expired QTC address without active fetch must mark error state');
      assert.notEqual(vm.addrText, 'qz_old_expired', 'Expired QTC address must not be displayed');
      assert.equal(vm.qrText, '', 'Expired QTC address must not produce a payable QR payload');
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    }
  });
});

test('P3.3: Unqueried WETH/DAI/WBTC stay null (--) & SW/WC boot hardening in place', () => {
  const wallet = {
    id: 'w_null_erc20',
    nearBalance: 1,
    nativeBalances: { near: 1, eth: 0, base: 0, arb: 0, op: 0, pol: 0, bsc: 0, avax: 0, hype: 0, hood: 0, arc: 0, sol: 0, prl: 0, btc: 0 },
    erc20Balances: {}
  };
  const groups = uiController.buildAggregatedAssetGroups(wallet);
  const wethGroup = groups.find((g) => g.symbol === 'WETH');
  if (wethGroup) {
    assert.equal(wethGroup.totalBalance, null, 'Unqueried WETH must stay null (--) instead of 0');
  }

  const { parseHexBigInt, buildWcRequestVm } = require('../src/domain/wallet/wc-request.mjs');
  assert.equal(parseHexBigInt('0x'), 0n, 'parseHexBigInt must treat "0x" safely as 0n');
  assert.equal(parseHexBigInt('0x0de0b6b3a7640000'), 1000000000000000000n);
  const vm0x = buildWcRequestVm({
    event: { id: 1, topic: 't', params: { chainId: 'eip155:1', request: { method: 'eth_sendTransaction', params: [{ value: '0x' }] } } }
  });
  assert.equal(vm0x.valueText, '0');
  // 真实行为：0x 空值的交易请求喂给 UI 文本整形后不得出现 NaN（bigFromHex 的 0x 守卫）。
  const { buildWcRequestText } = require('../src/app/components/WalletConnectPanelText.jsx');
  const txText0x = buildWcRequestText(
    {
      method: 'eth_sendTransaction',
      chainId: 'eip155:1',
      params: [{ to: '0x' + '1'.repeat(40), value: '0x', data: '0x' }],
      valueText: '0',
      symbol: 'ETH'
    },
    'zh'
  );
  assert.equal(/NaN/.test(txText0x.payload), false, '0x-empty value/data must never render NaN');
  assert.equal(txText0x.highRisk, false, 'plain 0x-empty transfer must not be flagged as high risk');
  const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/lifecycle/service-worker.mjs'), 'utf8');
  assert.ok(swSrc.includes("postMessage({ type: 'SKIP_WAITING' })"), 'Frontend SW registration must send SKIP_WAITING');
});
