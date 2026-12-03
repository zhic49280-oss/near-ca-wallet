'use strict';

/**
 * E2E 94 · 首页 / 资产列表 / 换币选择器 / 收款弹窗四页由 Preact 独占渲染（真实 Chrome 375×812，CDP）。
 *
 * 覆盖红线：
 * 1. 四页的 DOM 只有一棵 Preact 子树，旧分片 `050/070/090/140` 零 innerHTML 写入（不双渲染）；
 *    重复推送视图模型不会长出第二份行。
 * 2. 像素基线不变：资产卡片行宽 = 列表宽、`.asset-symbol` 14.5px/700、`.asset-price` 11px、
 *    `.asset-total-amt` 14.5px/700、`.asset-total-usd` 11.5px、`.asset-sub-row` 9px 10px / 12px、
 *    `.asset-sub-name` 12px/600、`.asset-sub-bal` 12.5px/700、`.hero-balance` 34px/800、
 *    `.hero-id-value` 12.5px/700、`.filter-pill` min-height 34px、375px 视口零水平溢出。
 * 3. 数值全部来自 Domain 推来的视图模型：PRL = 100(PRL L1) + 50(NEAR NEP-141) = 150 → `$63.00`、
 *    NEAR `$20.00`、SOL `$300.00`、BONK `$0.02` 折叠进小额抽屉、Hero `$383.02`（含小额）。
 * 4. 换币（140）收敛双清红线：带金额与旧报价切币后，金额输入与 quote 必须同时清空。
 * 5. 切英文后文案跟随 `applyLanguage()`：小额抽屉 `Small Balances`、链胶囊 `All Networks`。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function findBrowserBin() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null;
}

function startDistServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (reqPath === '/__e2e94_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e94 blank</title></head><body></body></html>');
        return;
      }
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const full = path.resolve(DIST_DIR, rel);
      if (!full.startsWith(DIST_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchBrowser(binPath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e94-'));
  const proc = spawn(binPath, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-background-networking',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for DevTools WS URL')), 10000);
    const onData = (chunk) => {
      const m = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Browser exited early with code ${code}`));
    });
  });

  const baseHttp = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
  const targets = await (await fetch(`${baseHttp}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  if (!pageTarget || !pageTarget.webSocketDebuggerUrl) throw new Error('No page target found in DevTools');
  return { proc, userDataDir, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params || {});
    }
  });

  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error(e.message || 'CDP WebSocket error')), { once: true });
  });

  async function send(method, params = {}) {
    await ready;
    const id = nextId++;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
    });
  }

  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
  }

  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      const detail = res.exceptionDetails.exception && res.exceptionDetails.exception.description
        ? res.exceptionDetails.exception.description
        : (res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
      throw new Error(`Page JS Exception: ${detail}`);
    }
    return res.result ? res.result.value : undefined;
  }

  async function clickReal(selector) {
    const ok = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'MISSING';
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return 'HIDDEN';
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.click();
      return 'OK';
    })()`);
    assert.equal(ok, 'OK', `clickReal(${selector}) failed: ${ok}`);
  }

  async function typeReal(selector, value) {
    const ok = await evalJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'MISSING';
      el.focus();
      el.value = ${JSON.stringify(String(value))};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'OK';
    })()`);
    assert.equal(ok, 'OK', `typeReal(${selector}) failed: ${ok}`);
  }

  async function waitFor(predicateJs, timeoutMs = 5000, label = 'condition') {
    const start = Date.now();
    let lastError = null;
    while (Date.now() - start < timeoutMs) {
      try {
        if (await evalJs(predicateJs)) return;
        lastError = null;
      } catch (err) {
        lastError = err;
      }
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error(`Timed out waiting for ${label} (${timeoutMs}ms)${lastError ? `: ${lastError.message}` : ''}`);
  }

  function close() {
    try { ws.close(); } catch (_) {}
  }

  return { send, on, evalJs, clickReal, typeReal, waitFor, close };
}

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

const PRL_PRICE = 0.42;
const NEAR_PRICE = 2;
const SOL_PRICE = 100;
const BONK_PRICE = 0.00002;
const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
// 100 PRL(L1) + 50 PRL(NEAR NEP-141) = 150 → $63.00；NEAR 10 → $20.00；SOL 3 → $300.00；BONK 1000 → $0.02（小额）
const EXPECTED_HERO_USD = '$383.02';

const PAGE_CONTAINERS = [
  '#home-unified-asset-list',
  '#hero-total-usd',
  '#hero-near-id',
  '#token-picker-list',
  '#token-picker-chains',
  '#token-picker-favorites',
  '#token-picker-more-chains',
  '#receive-network-pills',
  '#receive-addr-label',
  '#receive-addr-value'
];

test.describe('E2E 94 · 首页/资产列表/换币/收款四页 Preact 独占渲染', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  const pageErrors = [];
  let walletAddress = '';
  let walletEvmAddress = '';

  test.before(async () => {
    const srv = await startDistServer();
    server = srv.server;
    baseUrl = srv.baseUrl;
    browser = await launchBrowser(browserBin);
    cdp = createCdpClient(browser.pageWsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });

    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
      const url = request.url || '';
      if (url.startsWith(baseUrl)) {
        await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
        return;
      }
      if (request.method === 'OPTIONS') {
        await cdp.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 204,
          responseHeaders: [
            { name: 'access-control-allow-origin', value: '*' },
            { name: 'access-control-allow-methods', value: 'GET, POST, OPTIONS' },
            { name: 'access-control-allow-headers', value: '*' }
          ],
          body: ''
        }).catch(() => {});
        return;
      }
      // 链上余额与行情一律回空/固定：断言的是「面板把旧层推来的数值原样落到 DOM」，不依赖外部网络。
      // 行情固定成与注入一致的四枚代币，避免后台行情刷新把价格清空造成竞态。
      let bodyObj = { txns: [], txs: [], items: [], data: [] };
      if (url.includes('1click.chaindefuser.com') && url.includes('/v0/tokens')) {
        bodyObj = [
          { assetId: 'nep141:wrap.near', symbol: 'NEAR', blockchain: 'near', decimals: 24, price: NEAR_PRICE },
          { assetId: 'nep141:prl.omft.near', symbol: 'PRL', blockchain: 'near', decimals: 8, price: PRL_PRICE },
          { assetId: 'nep141:sol.omft.near', symbol: 'SOL', blockchain: 'sol', decimals: 9, price: SOL_PRICE },
          { assetId: `sol:${BONK_MINT}`, symbol: 'BONK', blockchain: 'sol', decimals: 5, price: BONK_PRICE }
        ];
      } else if (request.postData && request.postData.includes('"jsonrpc"')) {
        let rpcReq = {};
        try { rpcReq = JSON.parse(request.postData || '{}'); } catch (_) {}
        bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: {} };
      }
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'application/json' },
          { name: 'access-control-allow-origin', value: '*' }
        ],
        body: Buffer.from(JSON.stringify(bodyObj)).toString('base64')
      }).catch(() => {});
    });

    cdp.on('Runtime.exceptionThrown', (ev) => {
      pageErrors.push(ev.exceptionDetails?.text || 'Uncaught exception');
    });

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e94_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e94 blank'`, 8000, 'blank device page');
    await cdp.evalJs(`(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('near_ca_vault_dev', '1'); return true; })()`);
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(`Boolean(window.__TEST_HOOKS__ && window.__TEST_HOOKS__.state) && Boolean(document.querySelector('#app-root'))`, 12000, 'app boot');
    await cdp.waitFor(`Boolean(document.querySelector('#onboard-choice-panel [data-i18n="onboard.importBtn"]'))`, 12000, 'onboarding ready');
  });

  test.after(() => {
    if (cdp) cdp.close();
    if (browser && browser.proc) {
      try { browser.proc.kill('SIGKILL'); } catch (_) {}
    }
    if (server) {
      try { server.close(); } catch (_) {}
    }
    if (browser && browser.userDataDir) {
      try { fs.rmSync(browser.userDataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch (_) {}
    }
  });

  test('E2E 94: 四页 Preact 独占（结构/像素基线/零 innerHTML/换币双清/语言跟随）', async () => {
    // 1. 真实 onboarding：导入助记词建钱包
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E Pages94');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    const ids = await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      return { near: String(w.nearAddress || ''), evm: String(w.evmAddress || w.mpcEvmAddress || '') };
    })()`);
    walletAddress = ids.near;
    walletEvmAddress = ids.evm;
    assert.match(walletAddress, /^[0-9a-f]{64}$/);

    // 2. 记录四页容器的 innerHTML 写入：旧分片若自建 DOM 必然先写 innerHTML，0 次即 Preact 独占
    const watched = await cdp.evalJs(`(() => {
      window.__e2e94HtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      const nodes = ${JSON.stringify(PAGE_CONTAINERS)}
        .map((sel) => document.querySelector(sel))
        .filter(Boolean);
      for (const el of nodes) {
        Object.defineProperty(el, 'innerHTML', {
          configurable: true,
          get() { return desc.get.call(this); },
          set(v) {
            window.__e2e94HtmlWrites.push((this.id || this.className || this.tagName || '?').toString().slice(0, 40));
            desc.set.call(this, v);
          }
        });
      }
      return nodes.map((el) => el.id);
    })()`);
    assert.ok(watched.includes('home-unified-asset-list'), 'home list container must exist');
    assert.ok(watched.includes('token-picker-list'), 'picker list container must exist');
    assert.ok(watched.includes('receive-network-pills'), 'receive pills container must exist');

    // 3. 注入真实数据源（余额 + 行情价）后重推一次，避免后台同步竞态覆盖
    const pushData = `(() => {
      const st = window.__TEST_HOOKS__.state;
      const w = st.getActiveWallet();
      w.nativeBalances = Object.assign({}, w.nativeBalances || {}, { near: 10, prl: 100, sol: 3 });
      w.nearNep141Balances = Object.assign({}, w.nearNep141Balances || {}, {
        'prl.omft.near': { raw: '5000000000', formatted: 50 }
      });
      w.splBalances = Object.assign({}, w.splBalances || {}, { '${BONK_MINT}': 1000 });
      st.liveTokens = [
        { symbol: 'NEAR', blockchain: 'near', price: ${NEAR_PRICE} },
        { symbol: 'PRL', blockchain: 'near', price: ${PRL_PRICE} },
        { symbol: 'SOL', blockchain: 'sol', price: ${SOL_PRICE} },
        { symbol: 'BONK', blockchain: 'sol', contractAddress: '${BONK_MINT}', price: ${BONK_PRICE} }
      ];
      st.setLanguage('zh');
      window.__TEST_HOOKS__.ui.renderAll();
      return true;
    })()`;
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.showDustAssets = false; return true; })()`);
    await cdp.evalJs(pushData);
    await cdp.waitFor(`(document.getElementById('hero-total-usd')?.textContent || '') === '${EXPECTED_HERO_USD}'`, 6000, 'hero portfolio usd');

    // 4. 首页：Preact 单子树 + 像素基线 + 数值
    const home = await cdp.evalJs(`(() => {
      const list = document.getElementById('home-unified-asset-list');
      const cards = Array.from(list.querySelectorAll('.asset-group-card'));
      const listRect = list.getBoundingClientRect();
      const bySym = {};
      for (const c of cards) {
        const sym = (c.querySelector('.asset-symbol') || {}).textContent || '';
        bySym[sym.trim()] = {
          amt: (c.querySelector('.asset-total-amt') || {}).textContent || '',
          usd: (c.querySelector('.asset-total-usd') || {}).textContent || '',
          price: (c.querySelector('.asset-price') || {}).textContent || '',
          width: Number(c.getBoundingClientRect().width.toFixed(2)),
          rowWidth: Number(c.querySelector('.asset-parent-row').getBoundingClientRect().width.toFixed(2))
        };
      }
      const first = cards[0];
      const px = (el, prop) => (el ? getComputedStyle(el)[prop] : '');
      return {
        listChildren: list.children.length,
        cardCount: cards.length,
        listWidth: Number(listRect.width.toFixed(2)),
        cardWidths: cards.map((c) => Number(c.getBoundingClientRect().width.toFixed(2))),
        bySym,
        symbolFontSize: px(first && first.querySelector('.asset-symbol'), 'fontSize'),
        symbolFontWeight: px(first && first.querySelector('.asset-symbol'), 'fontWeight'),
        priceFontSize: px(first && first.querySelector('.asset-price'), 'fontSize'),
        amtFontSize: px(first && first.querySelector('.asset-total-amt'), 'fontSize'),
        usdFontSize: px(first && first.querySelector('.asset-total-usd'), 'fontSize'),
        rowPadding: px(first && first.querySelector('.asset-parent-row'), 'padding'),
        dustToggle: (document.querySelector('#home-unified-asset-list .dust-drawer-toggle') || {}).textContent || '',
        dustCards: document.querySelectorAll('#home-unified-asset-list .dust-drawer-list .asset-group-card').length,
        netMiniPills: document.querySelectorAll('#home-unified-asset-list .net-mini-pill').length,
        heroUsd: (document.getElementById('hero-total-usd') || {}).textContent || '',
        heroUsdFontSize: px(document.getElementById('hero-total-usd'), 'fontSize'),
        heroUsdWeight: px(document.getElementById('hero-total-usd'), 'fontWeight'),
        heroId: (document.getElementById('hero-near-id') || {}).textContent || '',
        heroIdFontSize: px(document.getElementById('hero-near-id'), 'fontSize'),
        registerHidden: document.getElementById('btn-hero-register-near').classList.contains('hidden'),
        htmlWrites: (window.__e2e94HtmlWrites || []).length,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    })()`);

    assert.equal(home.listChildren, 1, '#home-unified-asset-list must hold exactly one Preact root');
    assert.equal(home.htmlWrites, 0, 'legacy 050/070 must not write innerHTML');
    assert.ok(home.cardCount >= 4, `expected aggregated cards, got ${home.cardCount}`);
    assert.deepEqual(home.cardWidths, home.cardWidths.map(() => home.listWidth), 'asset card width must equal list width');
    assert.equal(home.bySym.PRL.amt, '150', 'PRL = 100 L1 + 50 NEP-141');
    assert.equal(home.bySym.PRL.usd, '$63.00', 'PRL USD = 150 * 0.42');
    assert.equal(home.bySym.PRL.price, '$0.4200', 'price formatting from formatTokenPrice');
    assert.equal(home.bySym.NEAR.usd, '$20.00');
    assert.equal(home.bySym.SOL.usd, '$300.00');
    assert.equal(home.heroUsd, EXPECTED_HERO_USD, 'hero portfolio USD includes the dust drawer balance');
    assert.equal(home.heroId, `${walletAddress.slice(0, 10)}...${walletAddress.slice(-8)}`, 'hero near id shortened 10/8');
    assert.equal(home.registerHidden, false, 'implicit account keeps the .near register button');
    assert.equal(home.netMiniPills, 0, 'home list must not render chain mini pills');
    assert.match(home.dustToggle, /小额资产 \(1 · < \$0\.05\)/);
    assert.equal(home.dustCards, 0, 'collapsed dust drawer hides the BONK card');

    assert.equal(home.symbolFontSize, '14.5px');
    assert.equal(home.symbolFontWeight, '700');
    assert.equal(home.priceFontSize, '11px');
    assert.equal(home.amtFontSize, '14.5px');
    assert.equal(home.usdFontSize, '11.5px');
    assert.equal(home.rowPadding, '12px 14px');
    assert.equal(home.heroUsdFontSize, '34px');
    assert.equal(home.heroUsdWeight, '800');
    assert.equal(home.heroIdFontSize, '12.5px');
    assert.equal(home.horizontalOverflow, 0, '375px viewport must not scroll horizontally');

    // 5. 小额抽屉展开：真实点击 → Preact diff 只增 BONK 卡片
    // （后台行情刷新可能清空 liveTokens；重推一次真实数据源，避免把断言建立在竞态上）
    await cdp.evalJs(pushData);
    await cdp.waitFor(`(document.getElementById('hero-total-usd')?.textContent || '') === '${EXPECTED_HERO_USD}'`, 6000, 'hero usd before dust test');
    const dustBefore = await cdp.evalJs(`(() => ({
      showDust: window.__TEST_HOOKS__.state.showDustAssets,
      expanded: document.querySelector('#home-unified-asset-list .dust-drawer-toggle').getAttribute('aria-expanded')
    }))()`);
    assert.equal(dustBefore.showDust, false);
    assert.equal(dustBefore.expanded, 'false');

    await cdp.clickReal('#home-unified-asset-list .dust-drawer-toggle');
    await cdp.waitFor(`document.querySelectorAll('#home-unified-asset-list .dust-drawer-list .asset-group-card').length === 1`, 4000, 'dust drawer expanded');
    const dustToggled = await cdp.evalJs(`(() => ({
      showDust: window.__TEST_HOOKS__.state.showDustAssets,
      expanded: document.querySelector('#home-unified-asset-list .dust-drawer-toggle').getAttribute('aria-expanded'),
      listChildren: document.getElementById('home-unified-asset-list').children.length
    }))()`);
    assert.equal(dustToggled.showDust, true, 'real click must flip showDustAssets');
    assert.equal(dustToggled.expanded, 'true');
    assert.equal(dustToggled.listChildren, 1, 'dust drawer keeps a single Preact root');
    const dustState = await cdp.evalJs(`(() => ({
      cards: document.querySelectorAll('#home-unified-asset-list .asset-group-card').length,
      dustCards: document.querySelectorAll('#home-unified-asset-list .dust-drawer-list .asset-group-card').length,
      labels: Array.from(document.querySelectorAll('#home-unified-asset-list .dust-drawer-list .asset-symbol')).map((s) => s.textContent.trim()),
      expanded: document.querySelector('#home-unified-asset-list .dust-drawer-toggle').getAttribute('aria-expanded'),
      htmlWrites: (window.__e2e94HtmlWrites || []).length
    }))()`);
    assert.equal(dustState.dustCards, 1);
    assert.deepEqual(dustState.labels, ['BONK']);
    assert.equal(dustState.expanded, 'true');
    assert.equal(dustState.htmlWrites, 0);

    // 6. 换币弹窗（140）：Preact 行/胶囊、搜索过滤、切币清金额与旧报价
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="swap"]');
    await cdp.waitFor(`!document.getElementById('view-swap')?.classList.contains('hidden')`, 5000, 'swap view visible');
    await cdp.waitFor(`Boolean(document.getElementById('swap-from-token-btn')?.textContent.trim())`, 6000, 'from token button filled');
    await cdp.clickReal('#swap-from-token-btn');
    await cdp.waitFor(`document.getElementById('sheet-token-picker')?.classList.contains('open')`, 3000, 'picker sheet open');
    await cdp.waitFor(`document.querySelectorAll('#token-picker-list .asset-sub-row').length > 0`, 6000, 'picker rows rendered');

    const picker = await cdp.evalJs(`(() => {
      const list = document.getElementById('token-picker-list');
      const rows = Array.from(list.querySelectorAll('.asset-sub-row'));
      const pills = Array.from(document.querySelectorAll('#token-picker-chains button.filter-pill'));
      const listRect = list.getBoundingClientRect();
      const first = rows[0];
      const px = (el, prop) => (el ? getComputedStyle(el)[prop] : '');
      return {
        listChildren: list.children.length,
        rowCount: rows.length,
        listWidth: Number(listRect.width.toFixed(2)),
        rowWidths: rows.slice(0, 3).map((r) => Number(r.getBoundingClientRect().width.toFixed(2))),
        rowPadding: px(first, 'padding'),
        rowRadius: px(first, 'borderRadius'),
        nameFontSize: px(first && first.querySelector('.asset-sub-name'), 'fontSize'),
        nameFontWeight: px(first && first.querySelector('.asset-sub-name'), 'fontWeight'),
        balFontSize: px(first && first.querySelector('.asset-sub-bal'), 'fontSize'),
        tagFontSize: px(first && first.querySelector('.asset-sub-tag'), 'fontSize'),
        pillCount: pills.length,
        pillTexts: pills.map((p) => p.textContent.trim()),
        pillMinHeight: px(pills[0], 'minHeight'),
        pillChildTags: Array.from(document.getElementById('token-picker-chains').children).map((c) => c.tagName),
        favHidden: document.getElementById('token-picker-favorites').classList.contains('hidden'),
        favTexts: Array.from(document.querySelectorAll('#token-picker-favorites button.filter-pill')).map((p2) => (p2.textContent || '').trim()),
        moreHidden: document.getElementById('token-picker-more-chains').classList.contains('hidden'),
        symbols: Array.from(new Set(rows.map((r) => ((r.querySelector('.asset-sub-name') || {}).textContent || '').split(' · ')[0]))),
        htmlWrites: (window.__e2e94HtmlWrites || []).length
      };
    })()`);

    assert.equal(picker.listChildren, 1, '#token-picker-list must hold exactly one Preact root');
    assert.equal(picker.htmlWrites, 0, 'legacy 140 must not write innerHTML');
    assert.ok(picker.rowCount > 10, `expected the full picker catalog, got ${picker.rowCount}`);
    assert.deepEqual(picker.rowWidths, picker.rowWidths.map(() => picker.listWidth), 'picker row width must equal list width');
    assert.equal(picker.rowPadding, '9px 10px');
    assert.equal(picker.rowRadius, '12px');
    assert.equal(picker.nameFontSize, '12px');
    assert.equal(picker.nameFontWeight, '600');
    assert.equal(picker.balFontSize, '12.5px');
    assert.equal(picker.tagFontSize, '10px');
    assert.ok(picker.pillTexts[0] === '全部网络', `first chain pill must be 全部网络, got ${JSON.stringify(picker.pillTexts)}`);
    for (const c of ['NEAR', 'SOL', 'ETH', 'ARC']) {
      assert.ok(picker.pillTexts.includes(c), `pinned chain pill ${c} missing: ${JSON.stringify(picker.pillTexts)}`);
    }
    assert.equal(picker.pillMinHeight, '34px');
    assert.ok(picker.pillChildTags.every((t) => t === 'BUTTON'), 'chain pills are Preact buttons');
    assert.equal(picker.favHidden, false, 'default favorites keep the favorites bar visible');
    assert.ok(picker.favTexts.includes('NEAR'), `favorites bar must list the default NEAR favorite, got ${JSON.stringify(picker.favTexts)}`);
    assert.equal(picker.moreHidden, true);

    // 搜索过滤：真实输入 → 只留 USDC 行
    await cdp.typeReal('#token-picker-search', 'usdc');
    await cdp.waitFor(`(() => {
      const rows = Array.from(document.querySelectorAll('#token-picker-list .asset-sub-row'));
      return rows.length > 0 && rows.every((r) => ((r.querySelector('.asset-sub-name') || {}).textContent || '').toUpperCase().includes('USDC'));
    })()`, 5000, 'usdc filtered rows');
    const searchState = await cdp.evalJs(`(() => ({
      rows: document.querySelectorAll('#token-picker-list .asset-sub-row').length,
      htmlWrites: (window.__e2e94HtmlWrites || []).length
    }))()`);
    assert.ok(searchState.rows >= 2, 'USDC exists on multiple chains');
    assert.equal(searchState.htmlWrites, 0);

    // 换币双清：先制造金额 + 旧报价，再真实点击选中另一个代币
    const beforeSwap = await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      const input = document.getElementById('swap-amount-in');
      input.value = '5';
      st.swap.amountIn = '5';
      st.swap.quoteData = { amountOut: '1.23', route: 'near' };
      st.swap.amountOut = '1.23';
      st.swap._isMaxSweep = true;
      const rows = Array.from(document.querySelectorAll('#token-picker-list .asset-sub-row'));
      const target = rows.find((r) => r.getAttribute('data-asset-id') && r.getAttribute('data-asset-id') !== st.swap.toAssetId)
        || rows[0];
      window.__e2e94PickedAssetId = target.getAttribute('data-asset-id');
      target.click();
      return true;
    })()`);
    assert.equal(beforeSwap, true);
    await cdp.waitFor(`!document.getElementById('sheet-token-picker')?.classList.contains('open')`, 4000, 'picker closed after select');
    const afterSelect = await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      return {
        fromAssetId: st.swap.fromAssetId,
        amountIn: st.swap.amountIn,
        domAmount: document.getElementById('swap-amount-in').value,
        quoteData: st.swap.quoteData,
        amountOut: st.swap.amountOut,
        isMaxSweep: st.swap._isMaxSweep,
        picked: window.__e2e94PickedAssetId,
        htmlWrites: (window.__e2e94HtmlWrites || []).length
      };
    })()`);
    assert.equal(afterSelect.fromAssetId, afterSelect.picked, 'picked token becomes the swap source');
    assert.equal(afterSelect.amountIn, '', 'switching token must clear state amountIn');
    assert.equal(afterSelect.domAmount, '', 'switching token must clear the amount input');
    assert.equal(afterSelect.quoteData, null, 'switching token must drop the stale quote');
    assert.equal(afterSelect.amountOut, '');
    assert.equal(afterSelect.isMaxSweep, false);
    assert.equal(afterSelect.htmlWrites, 0);

    // 7. 收款弹窗（090）：Preact 胶囊 + 地址文本 + 二维码画布 + 切网
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 5000, 'home view back');
    await cdp.evalJs(`(() => { document.querySelectorAll('.hero-actions-grid .quick-action-btn')[1].click(); return true; })()`);
    await cdp.waitFor(`document.getElementById('sheet-receive')?.classList.contains('open')`, 4000, 'receive sheet open');
    await cdp.waitFor(`(document.getElementById('receive-addr-value')?.textContent || '') === '${walletAddress}'`, 5000, 'receive address rendered by panel');
    // 二维码由 qrcode.min.js 懒加载后异步绘制：先等画布出现再断言像素/结构，避免读得太早。
    await cdp.waitFor(`Boolean(document.querySelector('#receive-qr-container canvas, #receive-qr-container img'))`, 6000, 'receive QR drawn');

    const receive = await cdp.evalJs(`(() => {
      const pillsHost = document.getElementById('receive-network-pills');
      const pills = Array.from(pillsHost.querySelectorAll('button.filter-pill'));
      const px = (el, prop) => (el ? getComputedStyle(el)[prop] : '');
      return {
        pillsChildren: pillsHost.children.length,
        pillCount: pills.length,
        pillTexts: pills.map((p) => p.textContent.trim()),
        activePill: (pillsHost.querySelector('button.filter-pill.active') || {}).textContent || '',
        pillMinHeight: px(pills[0], 'minHeight'),
        label: (document.getElementById('receive-addr-label').textContent || '').trim(),
        addr: (document.getElementById('receive-addr-value').textContent || '').trim(),
        addrFontSize: px(document.getElementById('receive-addr-value'), 'fontSize'),
        qrElement: document.querySelectorAll('#receive-qr-container canvas, #receive-qr-container img').length,
        htmlWrites: (window.__e2e94HtmlWrites || []).length
      };
    })()`);
    assert.equal(receive.pillsChildren, 1, '#receive-network-pills must hold exactly one Preact root');
    assert.equal(receive.htmlWrites, 0, 'legacy 090 must not write innerHTML');
    assert.equal(receive.pillCount, 6, 'six receive networks');
    assert.deepEqual(receive.pillTexts, ['NEAR (.near)', 'EVM (ETH / Base / ARB / OP / POL / BSC / Arc)', 'Solana (SOL)', 'Bitcoin (BTC 主网)', 'Pearl (PRL 主网)', 'QTC (Quantus 跨链收款)']);
    assert.equal(receive.activePill.trim(), 'NEAR (.near)');
    assert.equal(receive.pillMinHeight, '34px');
    assert.equal(receive.label, 'NEAR (.near)');
    assert.equal(receive.addr, walletAddress);
    assert.equal(receive.addrFontSize, '11.5px');
    assert.ok(receive.qrElement >= 1, 'receive QR canvas must be drawn');

    // 切到 EVM：地址文本随面板重推更新，仍是单一 Preact 子树
    await cdp.clickReal('#receive-network-pills button[data-net="evm"]');
    await cdp.waitFor(`(document.getElementById('receive-addr-label').textContent || '').startsWith('EVM')`, 4000, 'evm label');
    const evmState = await cdp.evalJs(`(() => ({
      label: (document.getElementById('receive-addr-label').textContent || '').trim(),
      addr: (document.getElementById('receive-addr-value').textContent || '').trim(),
      pillsChildren: document.getElementById('receive-network-pills').children.length,
      htmlWrites: (window.__e2e94HtmlWrites || []).length
    }))()`);
    assert.match(evmState.label, /^EVM/);
    assert.equal(evmState.addr.toLowerCase(), walletEvmAddress.toLowerCase());
    assert.equal(evmState.pillsChildren, 1);
    assert.equal(evmState.htmlWrites, 0);

    // 8. 切英文：小额抽屉 + 换币链胶囊 + 收款网络标签跟随语言
    await cdp.evalJs(pushData);
    await cdp.waitFor(`(document.getElementById('hero-total-usd')?.textContent || '') === '${EXPECTED_HERO_USD}'`, 6000, 'hero usd before language test');
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.ui.toggleLanguage(); return true; })()`);
    await cdp.waitFor(`/Small Balances/.test(document.getElementById('home-unified-asset-list')?.textContent || '')`, 5000, 'english dust label');
    const enHome = await cdp.evalJs(`(() => ({
      dust: (document.querySelector('#home-unified-asset-list .dust-drawer-toggle') || {}).textContent || '',
      cards: document.querySelectorAll('#home-unified-asset-list .asset-group-card').length,
      dustCards: document.querySelectorAll('#home-unified-asset-list .dust-drawer-list .asset-group-card').length,
      heroUsd: (document.getElementById('hero-total-usd') || {}).textContent || '',
      htmlWrites: (window.__e2e94HtmlWrites || []).length
    }))()`);
    assert.match(enHome.dust, /Small Balances \(1 · < \$0\.05\)/);
    assert.equal(enHome.dustCards, 1, 'language switch must not fold/unfold the dust drawer');
    assert.equal(enHome.heroUsd, EXPECTED_HERO_USD);
    assert.equal(enHome.htmlWrites, 0);

    await cdp.clickReal('#receive-network-pills button[data-net="near"]');
    await cdp.waitFor(`(document.getElementById('receive-addr-value')?.textContent || '') === '${walletAddress}'`, 4000, 'near address again');

    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.ui.closeAllSheets(); return true; })()`);
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="swap"]');
    await cdp.waitFor(`!document.getElementById('view-swap')?.classList.contains('hidden')`, 5000, 'swap view again');
    await cdp.clickReal('#swap-from-token-btn');
    await cdp.waitFor(`document.getElementById('sheet-token-picker')?.classList.contains('open')`, 4000, 'picker open again');
    await cdp.waitFor(`document.querySelectorAll('#token-picker-chains button.filter-pill').length > 1`, 5000, 'chain pills');
    const enPicker = await cdp.evalJs(`(() => {
      const pills = Array.from(document.querySelectorAll('#token-picker-chains button.filter-pill'));
      return {
        texts: pills.map((p) => p.textContent.trim()),
        rows: document.querySelectorAll('#token-picker-list .asset-sub-row').length,
        listChildren: document.getElementById('token-picker-list').children.length,
        htmlWrites: (window.__e2e94HtmlWrites || []).length
      };
    })()`);
    assert.equal(enPicker.texts[0], 'All', 'chain pill label follows the language (全部网络 → All，与迁移前一致)');
    assert.equal(enPicker.listChildren, 1, 'no duplicate picker list after language switch');
    assert.ok(enPicker.rows > 10, 'picker keeps its rows after language switch');
    assert.equal(enPicker.htmlWrites, 0);

    // 幂等：重复推视图模型不长第二份 DOM
    await cdp.evalJs(`(() => { const r = window.__TEST_HOOKS__.ui.renderTokenPickerList; r(); r(); return true; })()`);
    const afterRepush = await cdp.evalJs(`(() => ({
      listChildren: document.getElementById('token-picker-list').children.length,
      rows: document.querySelectorAll('#token-picker-list .asset-sub-row').length,
      htmlWrites: (window.__e2e94HtmlWrites || []).length
    }))()`);
    assert.equal(afterRepush.listChildren, 1);
    assert.equal(afterRepush.rows, enPicker.rows);
    assert.equal(afterRepush.htmlWrites, 0);

    const fatal = pageErrors.filter((e) => !/ResizeObserver|favicon|net::ERR/i.test(String(e)));
    assert.deepEqual(fatal, [], `no uncaught page errors, got ${JSON.stringify(fatal)}`);
  });
});
