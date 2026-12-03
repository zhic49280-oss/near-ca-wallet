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

// INVARIANT(B)：安全顺序门禁——用户确认弹窗必须先于生物识别；生物识别宿主在 Node 不存在，扫描即目标。
test('M4.1: 180-near-keys reorders confirmWithUserIfSupported BEFORE verifySecurityAuthAsync & removes zombie hub-mpc-*', () => {
  // 编排已迁入 src/app/store/near-keys.mjs（180 分片只剩宿主注入与同名转发），断言口径不变。
  const src180 = readPart('src/app/store/near-keys.mjs');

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
    'src/app/store/near-keys.mjs',
    'src/app/store/hub-wiring.mjs',
    'src/domain/wallet/wc-core.mjs',
    'src/domain/wallet/wc-flow.mjs',
    'src/app/sheets/ToolsAndChainSheets.jsx',
    'src/app/sheets/MiningProSheet.jsx',
    'src/app/sheets/WalletAccountSheets.jsx',
    'src/app/sheets/ChainUtilitySheets.jsx',
    'src/app/sheets/DAppAndWcSheets.jsx',
    'src/app/sheets/PerpToolsSheets.jsx',
    'src/app/sheets/EarnStakeSheet.jsx'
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

test('M4.3: TP/SL 弹窗 i18n 键位不重复 colContractVol 且使用专用占位键', () => {
  const html080 = readPart('src/app/sheets/ToolsAndChainSheets.jsx');

  // TP/SL modal fixes（2026-12：弹窗内容搬进 Preact 组件 PerpTpSlSheetPanel，断言随之指向新宿主，口径不变）
  const tpslPanelSrc = readPart('src/app/components/PerpTradePanel.jsx');
  assert.equal(html080.includes('data-i18n="perp.colContractVol"'), false, 'TP/SL modal must not reuse perp.colContractVol');
  assert.equal(tpslPanelSrc.includes('data-i18n="perp.colContractVol"'), false, 'TP/SL panel must not reuse perp.colContractVol');
  // 不变量（i18n 键位覆盖）：TP/SL 面板必须使用 perp.tpslPairLabel / tp/slInputPlaceholder 键。
  assert.ok(tpslPanelSrc.includes('data-i18n="perp.tpslPairLabel"'), 'TP/SL modal must use perp.tpslPairLabel');
  assert.ok(tpslPanelSrc.includes('data-i18n-placeholder="perp.tpInputPlaceholder"'), 'TP input must use perp.tpInputPlaceholder');
  assert.ok(tpslPanelSrc.includes('data-i18n-placeholder="perp.slInputPlaceholder"'), 'SL input must use perp.slInputPlaceholder');


});

test('M4.4: Mining controller 深度查询结束后恢复按钮状态并给出原生 App 提示', async () => {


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

test('M4.5: WalletConnect 错误文案由 Preact 文案层统一实现（旧层不再自带文案）', () => {
  // 流程编排已下沉 src/domain/wallet/wc-flow.mjs（旧 230 只剩 surface 端口注入）。
  const src230 = readPart('src/domain/wallet/wc-flow.mjs');
  assert.equal(src230.includes('toUserFriendlyError('), false, '旧层不再自带错误文案实现');

  const { describeWcError } = require('../src/app/components/WalletConnectPanelText.jsx');
  // 真实调用：超时/配对过期必须映射成用户可读的中英文案，而不是把原始报错抛给用户。
  const timeoutZh = describeWcError(new Error('WebSocket relayer timeout'), 'zh');
  assert.match(timeoutZh, /网络|超时/, 'timeout must map to a user-facing network hint');
  const expiredEn = describeWcError(new Error('pairing expired'), 'en');
  assert.match(expiredEn, /expired|Refresh/i, 'expired pairing must map to a refresh hint');
  const unknown = describeWcError(new Error('boom'), 'zh', '签名失败', 'Sign failed');
  assert.equal(unknown, '签名失败', 'unknown error must fall back to the provided copy, never the raw error');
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
