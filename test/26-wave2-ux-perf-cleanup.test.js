'use strict';

const { test, assert, fs, path, ROOT_DIR, cryptoEngine, chainContracts, state, TEST_MNEMONIC } = require('./helpers');

test('Item 11-15: toUserFriendlyError mappings, jargon sanitization, and unified confirm dialog + send receipt', () => {
  const prevLang = state.lang;
  try {
    state.setLanguage('zh');
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('HTTP 400 Bad Request'), '兜底', 'Fallback'),
      '请求参数有误，请检查输入后重试'
    );
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('insufficient lamports for rent'), '兜底', 'Fallback'),
      'SOL 余额不足以支付网络手续费或账户租金，请充值后重试'
    );
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('Transaction simulation failed: custom program error: 0x1'), '兜底', 'Fallback'),
      '交易预校验失败，请检查余额或交易参数后重试'
    );
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('TransactionExpiredBlockheightExceededError'), '兜底', 'Fallback'),
      '交易已超时过期，请重试'
    );
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('gas estimation failed'), '兜底', 'Fallback'),
      '网络手续费估算失败，请检查余额或稍后重试'
    );
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('execution reverted'), '兜底', 'Fallback'),
      '合约执行失败，请检查交易参数或稍后重试'
    );
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('Unexpected Borsh deserialization failure'), '操作失败兜底', 'Fallback'),
      '操作失败兜底'
    );

    state.setLanguage('en');
    assert.equal(
      chainContracts.toUserFriendlyError(new Error('HTTP 400 Bad Request'), '兜底', 'Fallback'),
      'Invalid request parameters. Please check your input and retry.'
    );

    // Item 15: unified confirm dialog & send receipt exist
    const coreSheets = fs.readFileSync(path.join(ROOT_DIR, 'src/app/sheets/CoreSheets.jsx'), 'utf8');
    assert.ok(coreSheets.includes('id="sheet-confirm-dialog"'));
    assert.ok(coreSheets.includes('id="send-tx-receipt"'));
    const perpHtml = fs.readFileSync(path.join(ROOT_DIR, 'src/app/views/PerpsView.jsx'), 'utf8');
    assert.ok(perpHtml.includes('id="perp-ob-bid-sz-hdr" data-i18n="perp.obSizeHdr"'));
  } finally {
    state.setLanguage(prevLang || 'zh');
  }
});

test('Item 16-19: Perp chart MA cache & overlay scrub, allMids throttle, visibility poll, CSS & sheet-handle drag', () => {
  // 均线缓存/十字线布局与 SVG 十字线增量更新已下沉 Domain（src/domain/perps/chart*.mjs）：校验真实行为。
  const chartDomain = require('../src/domain/perps/index.mjs');
  const rows = [
    { t: 1, o: 1, h: 2, l: 1, c: 1, v: 1 },
    { t: 2, o: 1, h: 2, l: 1, c: 2, v: 1 }
  ];
  const makeSvgPart = () => ({ attrs: {}, textContent: '', setAttribute(k, v) { this.attrs[k] = v; } });
  const chParts = {
    v: makeSvgPart(),
    h: makeSvgPart(),
    dot: makeSvgPart(),
    'xpill-bg': makeSvgPart(),
    'xpill-txt': makeSvgPart(),
    'ypill-bg': makeSvgPart(),
    'ypill-txt': makeSvgPart()
  };
  const chGroup = {
    style: { display: 'none' },
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelector: (sel) => {
      const m = /\[data-ch="([^"]+)"\]/.exec(sel);
      return m ? chParts[m[1]] || null : null;
    }
  };
  const svgHost = {
    innerHTML: '<svg data-keep="1"></svg>',
    querySelector: (sel) => (sel === '#perp-chart-crosshair' ? chGroup : null)
  };
  const chartCtrl = chartDomain.createPerpChartController({
    getState: () => ({ perp: { chartVisibleCount: 48, chartOffsetFromEnd: 0, chartInterval: '15m' } })
  });
  assert.equal(chartCtrl.updateCrosshairOverlay(svgHost, rows, 1), true);
  assert.equal(chGroup.style.display, '');
  assert.equal(chParts['ypill-txt'].textContent, '2.0000');
  assert.equal(svgHost.innerHTML, '<svg data-keep="1"></svg>', 'crosshair overlay update must mutate attributes in-place without rebuilding innerHTML');
  assert.equal(chartCtrl.updateCrosshairOverlay(svgHost, rows, null), true);
  assert.equal(chGroup.style.display, 'none');
  const maFirst = chartDomain.computePerpMaCached(rows);
  const maSecond = chartDomain.computePerpMaCached(rows);
  assert.equal(maFirst, maSecond, 'MA cache must reuse the same object while the list key is unchanged');
  assert.deepEqual(maFirst.ma5, [1, 1.5]);
  assert.deepEqual(maFirst.ma20, [1, 1.5]);
  const layout = chartDomain.buildPerpCrosshairLayout({ candles: rows, visibleCount: 48, offsetFromEnd: 0, selectedIdx: 1 });
  assert.equal(layout.visible, true);
  assert.equal(layout.vLine.y1, 18);
  assert.equal(layout.vLine.y2, 196);
  assert.ok(layout.vLine.x1 > 6 && layout.vLine.x1 < 354, 'crosshair X must land inside the plot area');
  assert.equal(layout.priceText, '2.0000');

  const { createPerpLiveController } = require('../src/domain/perps/index.mjs');
  let markPx = 60000;
  let notifies = 0;
  let evals = 0;
  let obRenders = 0;
  const ctrl = createPerpLiveController({
    getState: () => ({ activeTab: 'perp', perp: { subView: 'trade', selectedCoin: 'BTC', marginInput: '100', side: 'long', orderType: 'market', inputUnit: 'margin', leverage: 5 } }),
    getHyperliquid: () => ({}),
    formatPx: (v) => String(v),
    getMarket: () => ({ name: 'BTC', markPx }),
    notify: () => { notifies += 1; },
    renderOrderbook: () => { obRenders += 1; },
    evaluateOrder: () => { evals += 1; }
  });
  ctrl.scheduleMidsRender();
  assert.equal(notifies, 1);
  assert.equal(obRenders, 1);
  assert.equal(evals, 1);
  ctrl.scheduleMidsRender();
  assert.equal(notifies, 1, 'rapid duplicate mids ticks within 150ms must throttle instead of re-evaluating synchronously');
  ctrl.stop();

  // 020 的面板手柄手势已迁入 src/app/legacy/modules/navigation.mjs（分片只剩薄桥），断言口径不变。
  const navSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/legacy/modules/navigation.mjs'), 'utf8');
  assert.ok(navSrc.includes('bindSheetHandleDrag'));

  const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
  assert.ok(cssSrc.includes('#view-wallet.ptr-pulling'));
  const appHeaderBlock = cssSrc.slice(cssSrc.indexOf('.app-header {'), cssSrc.indexOf('.header-account-pill {'));
  const bottomNavBlock = cssSrc.slice(cssSrc.indexOf('.bottom-nav {'), cssSrc.indexOf('.nav-item {'));
  assert.ok(appHeaderBlock.includes('linear-gradient(') && !appHeaderBlock.includes('backdrop-filter'));
  assert.ok(bottomNavBlock.includes('linear-gradient(') && !bottomNavBlock.includes('backdrop-filter'));
  assert.ok(!cssSrc.includes('.hub-menu-group {\n  margin-bottom: 14px;\n  border-radius: 16px;\n  background: rgba(20, 26, 40, 0.72);\n  border: 1px solid rgba(255, 255, 255, 0.08);\n  overflow: hidden;\n  backdrop-filter:'));
});

test('Item 24-26: Preact topics, MPC hot path skips legacy Pearl/BTC, ToastBanner wired & sync-assets skips jsqr-lazy', () => {
  const earnPanelSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/components/EarnPoolsPanel.jsx'), 'utf8');
  assert.ok(earnPanelSrc.includes("useWalletState(['earn', 'lang'])"));

  const storeHookSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/store/useWalletStore.js'), 'utf8');
  assert.ok(!storeHookSrc.includes('onLanguageChange'));

  const mpcDefault = cryptoEngine.deriveNearMpcAllAddresses('alice.near');
  assert.ok(mpcDefault.evmAddress && mpcDefault.solAddress);
  assert.equal(mpcDefault.pearlAddress, undefined, 'Hot path must skip legacy Pearl MPC derivation');
  assert.equal(mpcDefault.btcAddress, undefined, 'Hot path must skip legacy BTC MPC derivation');

  const mpcLegacy = cryptoEngine.deriveNearMpcAllAddresses('alice.near', { includeLegacy: true });
  assert.ok(mpcLegacy.pearlAddress && mpcLegacy.btcAddress);

  const syncSrc = fs.readFileSync(path.join(ROOT_DIR, 'scripts/sync-assets.js'), 'utf8');
  assert.ok(syncSrc.includes("rel !== 'src/jsqr-lazy.js'"));
});
