'use strict';

const http = require('http');
const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  miningPro,
  dappBrowser,
  state,
  withMockedStorage
} = require('./helpers.js');

function readPart(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

test('M4.1: 180-near-keys reorders confirmWithUserIfSupported BEFORE verifySecurityAuthAsync & removes zombie hub-mpc-*', () => {
  // 编排已迁入 src/app/legacy/modules/near-keys.mjs（180 分片只剩宿主注入与同名转发），断言口径不变。
  const src180 = readPart('src/app/legacy/modules/near-keys.mjs');

  // Verify zombie hub-mpc-* handlers are removed
  assert.equal(/hub-mpc-evm-address|recomputeHubMpcAddress|copyHubMpcAddress|executeHubMpcSign/.test(src180), false);

  // Verify confirmWithUserIfSupported appears before verifySecurityAuthAsync in bindOrReplacePrlMnemonicUI
  const bindFnStart = src180.indexOf('async function bindOrReplacePrlMnemonicUI()');
  const restoreFnStart = src180.indexOf('async function restoreDefaultPrlAccountUI()');
  const rotateFnStart = src180.indexOf('async function confirmRotateNearAccountKey()');
  assert.ok(bindFnStart !== -1 && restoreFnStart !== -1 && rotateFnStart !== -1);

  const bindBody = src180.slice(bindFnStart, restoreFnStart);
  assert.ok(bindBody.indexOf('showConfirmDialogAsync(') < bindBody.indexOf('verifySecurityAuthAsync('),
    'bindOrReplacePrlMnemonicUI must confirm with user before biometric auth');

  const restoreBody = src180.slice(restoreFnStart, rotateFnStart);
  assert.ok(restoreBody.indexOf('showConfirmDialogAsync(') < restoreBody.indexOf('verifySecurityAuthAsync('),
    'restoreDefaultPrlAccountUI must confirm with user before biometric auth');

  const rotateEnd = src180.indexOf('function openWalletAddressesSheet()', rotateFnStart);
  const rotateBody = src180.slice(rotateFnStart, rotateEnd);
  assert.ok(rotateBody.indexOf('showConfirmDialogAsync(') < rotateBody.indexOf('verifySecurityAuthAsync('),
    'confirmRotateNearAccountKey must confirm with user before biometric auth');
});

test('M4.2: Developer jargon sanitized across NEAR Keys, SOL Rent, NEAR Storage, Mining & WalletConnect parts', () => {
  const filesToCheck = [
    'src/parts/ui-controller/180-near-keys.part.js',
    'src/parts/ui-controller/190-mining.part.js',
    'src/parts/ui-controller/200-solana-rent.part.js',
    'src/parts/ui-controller/210-near-storage.part.js',
    'src/parts/ui-controller/230-walletconnect.part.js',
    'src/parts/chain-contracts/090-near-keys.part.js',
    'src/app/sheets/ToolsAndChainSheets.jsx'
  ];

  for (const rel of filesToCheck) {
    const content = readPart(rel);
    // Check JS user-facing strings (t(...), showToast(...), throw new Error(...)) and HTML/JSX content
    const noComments = content.replace(/\/\/.*$/gm, '');
    if (rel.endsWith('.part.html') || rel.endsWith('.jsx')) {
      assert.equal(/AddKey|DeleteKey|DeleteAccount|NEP-141|WebView|系统内核|CORS/.test(noComments), false, `${rel} must not contain developer jargon`);
    } else {
      assert.equal(/t\([^)]*(AddKey|DeleteKey|DeleteAccount|NEP-141|WebView|系统内核|CORS)/.test(noComments), false, `${rel} t() must not contain developer jargon`);
      assert.equal(/showToast\([^)]*(AddKey|DeleteKey|DeleteAccount|NEP-141|WebView|系统内核|CORS)/.test(noComments), false, `${rel} showToast() must not contain developer jargon`);
    }
  }

  // Verify mining-pro.js validatePearlAddress does not expose HRP or witness jargon
  const invalidRes = miningPro.validatePearlAddress('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
  assert.equal(invalidRes.valid, false);
  assert.equal(/HRP|witness/i.test(invalidRes.error || ''), false, 'validatePearlAddress error must not expose HRP or witness jargon');
});

test('M4.3: ToolsAndChainSheets fixes TP/SL colContractVol & placeholders and adds refresh button IDs', () => {
  const html080 = readPart('src/app/sheets/ToolsAndChainSheets.jsx');

  // TP/SL modal fixes（2026-12：弹窗内容搬进 Preact 组件 PerpTpSlSheetPanel，断言随之指向新宿主，口径不变）
  const tpslPanelSrc = readPart('src/app/components/PerpTradePanel.jsx');
  assert.ok(html080.includes('<PerpTpSlSheetPanel />'), 'TP/SL modal body must be rendered by the Preact panel');
  assert.equal(html080.includes('data-i18n="perp.colContractVol"'), false, 'TP/SL modal must not reuse perp.colContractVol');
  assert.equal(tpslPanelSrc.includes('data-i18n="perp.colContractVol"'), false, 'TP/SL panel must not reuse perp.colContractVol');
  assert.ok(tpslPanelSrc.includes('data-i18n="perp.tpslPairLabel"'), 'TP/SL modal must use perp.tpslPairLabel');
  assert.ok(tpslPanelSrc.includes('data-i18n-placeholder="perp.tpInputPlaceholder"'), 'TP input must use perp.tpInputPlaceholder');
  assert.ok(tpslPanelSrc.includes('data-i18n-placeholder="perp.slInputPlaceholder"'), 'SL input must use perp.slInputPlaceholder');

  // Refresh / action button IDs for loading states
  assert.ok(html080.includes('id="btn-check-near-domain"'));
  assert.ok(html080.includes('id="btn-refresh-near-keys"'));
  assert.ok(html080.includes('id="btn-refresh-sol-rent"'));
  assert.ok(html080.includes('id="btn-refresh-near-storage"'));

  // Corresponding loading state handlers in 180, 200, 210
  assert.ok(readPart('src/app/legacy/modules/near-keys.mjs').includes("$('btn-refresh-near-keys')"));
  assert.ok(readPart('src/app/legacy/modules/near-keys.mjs').includes("$('btn-check-near-domain')"));
  assert.ok(readPart('src/parts/ui-controller/200-solana-rent.part.js').includes("$('btn-refresh-sol-rent')"));
  // NEAR 存储面板的刷新按钮文案/禁用态已由 Preact 面板独占（210 分片只推视图模型，不再直写节点）。
  const nearStoragePanel = readPart('src/app/components/NearStoragePanel.jsx');
  assert.ok(nearStoragePanel.includes("refresh: 'btn-refresh-near-storage'"), 'NearStoragePanel must own #btn-refresh-near-storage');
  assert.ok(nearStoragePanel.includes('refreshEl.disabled = view.refreshDisabled'), 'NearStoragePanel must drive refresh disabled state');
  assert.ok(readPart('src/parts/ui-controller/210-near-storage.part.js').includes('fw.mountNearStoragePanel'), '210 must delegate rendering to the Preact panel');
});

test('M4.4: Mining controller & ToolsAndChainSheets bind #btn-mining-query and check telemetry field names', async () => {
  const html070 = readPart('src/app/sheets/ToolsAndChainSheets.jsx');
  const src190 = readPart('src/parts/ui-controller/190-mining.part.js');

  assert.ok(html070.includes('id="btn-mining-query"'), '070-sheets-tools must have id="btn-mining-query"');
  assert.ok(src190.includes("$('btn-mining-query')"), '190-mining must bind #btn-mining-query for loading/disabled state');

  const { createMiningController } = require('../src/domain/tools/tools-ui-controller.mjs');
  const miningState = { mining: { minerAddress: '', poolKey: 'auto', loading: false, telemetry: null } };
  const busyStates = [];
  const toasts = [];
  const ctrl = createMiningController({
    getState: () => miningState,
    getMining: () => ({
      queryMinerDeepStats: async () => ({ hashrateCurrent: null, unpaidBalancePrl: null, workersOnlineCount: 0, workers: [], payouts: [] })
    }),
    isStaticWeb: () => true,
    readAddressInput: () => 'prl1ptestmineraddress',
    setQueryBusy: (busy, label) => busyStates.push({ busy, label }),
    showToast: (msg) => toasts.push(msg)
  });
  const ok = await ctrl.runDeepQuery();
  assert.equal(ok, true);
  assert.equal(busyStates[0].busy, true);
  assert.equal(busyStates[busyStates.length - 1].busy, false);
  assert.equal(miningState.mining.loading, false);
  assert.ok(toasts.some((m) => m.includes('原生 App') || m.includes('native App')));
});

test('M4.5: WalletConnect 审批在途双按钮禁用 + 错误文案唯一实现在 Preact 文案层', () => {
  // 编排已迁入 src/app/legacy/modules/{wc-core,wc-flow}.mjs；在途标志同源为 wcApproval.{proposal,request}。
  const src229 = readPart('src/app/legacy/modules/wc-core.mjs');
  const src230 = readPart('src/app/legacy/modules/wc-flow.mjs');
  const wcPanel = readPart('src/app/components/WalletConnectPanel.jsx');
  const wcText = readPart('src/app/components/WalletConnectPanelText.jsx');
  assert.ok(src230.includes('if (flags().proposal) return;') && src230.includes('flags().proposal = true'), 'wc-flow must guard approveWcProposal against double submit');
  // 在途状态经视图模型推给 Preact，按钮禁用/loading 由组件渲染（旧层不再直写 DOM）
  assert.ok(src229.includes('approving: Boolean(wcApproval.request)'), 'approving state must be pushed into the view model');
  assert.ok(wcPanel.includes('loading={approving}'), 'proposal approve button loading must be rendered by Preact');
  assert.ok(wcPanel.includes('disabled={approving}'), 'proposal reject button must be disabled while approving');
  assert.ok(wcText.includes('export function describeWcError'), 'error copy must live in the UI text module');
  assert.equal(src230.includes('toUserFriendlyError('), false, 'legacy 分片不再自带错误文案实现');
});

test('M4.6: dapp-browser sanitizeDAppUrl & handleDAppRpcRequest basic validation', async () => {
  assert.equal(dappBrowser.sanitizeDAppUrl('https://app.uniswap.org/swap'), 'https://app.uniswap.org/swap');
  assert.equal(dappBrowser.sanitizeDAppUrl('javascript:alert(1)'), null);
  assert.equal(dappBrowser.sanitizeDAppUrl('http://evil.com'), null);
  assert.equal(dappBrowser.sanitizeDAppUrl('http://localhost:3334/test'), 'http://localhost:3334/test');

  await assert.rejects(
    () => dappBrowser.handleDAppRpcRequest({ method: 'eth_chainId', params: [] }, {}),
    (err) => err && err.code === 4900
  );
});

test('M4.7: server.js exact proxy path matching & SSRF path rejection', async () => {
  const server = require('../server.js');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const httpGet = (reqPath) => new Promise((resolve, reject) => {
    http.get(`${baseUrl}${reqPath}`, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    }).on('error', reject);
  });

  try {
    // Prefix collision must NOT route to proxy
    const prefixRes = await httpGet('/pearl-proxy-other');
    assert.equal(prefixRes.status, 404);

    // Invalid proxy path must return 400
    const badPearl = await httpGet('/pearl-proxy?path=//evil.com/api/v2/test');
    assert.equal(badPearl.status, 400);

    const badKryptex = await httpGet('/kryptex-proxy?path=/etc/passwd');
    assert.equal(badKryptex.status, 400);

    const badNearcom = await httpGet('/nearcom-proxy?path=/api/unknown/test');
    assert.equal(badNearcom.status, 400);

    // Blocked sensitive file must return 403
    const blockedServer = await httpGet('/server.js');
    assert.equal(blockedServer.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
