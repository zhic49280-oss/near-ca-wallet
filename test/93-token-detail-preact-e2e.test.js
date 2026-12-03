'use strict';

/**
 * E2E 93 · 代币详情弹窗由 Preact 独占渲染（真实 Chrome 375x812，CDP）。
 *
 * 覆盖红线：
 * 1. 详情页各动态区域（图标/标题/链胶囊/余额/USD/收款地址行/分链明细/赚币/最近交易/价格栏）
 *    只有一棵 Preact 子树，旧分片 `060/061-token-detail` 零 innerHTML 写入（不双渲染、不重复插入）；
 *    重复调用 `renderTokenDetailSheet()` 不会长出第二份行。
 * 2. 像素基线不变：余额 26px/800、USD 13.5px、交易行宽 = 列表宽、行内字号 13px/11px、
 *    方向圆标 28×28、链胶囊 min-height 34px、375px 视口零水平溢出。
 * 3. 数值全部来自 Domain/旧层推来的视图模型：余额 `formatBal(150,6)`、USD `formatUsd(150*0.42)`、
 *    价格 `formatTokenPrice(0.42)`、交易数额走 `resolveTxDisplayParts`，未知值只显示 `--`。
 * 4. 切英文后文案跟随 `applyLanguage()`：价格栏 `PRL Live Price`、链胶囊 `All Networks`、
 *    交易状态 `Confirmed`，行数不变且仍然零 innerHTML 写入。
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
      if (reqPath === '/__e2e93_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e93 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e93-'));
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
const PRL_TOTAL = 150; // 100 PRL 原生 + 50 PRL（NEAR NEP-141）

test.describe('E2E 93 · 代币详情弹窗 Preact 独占渲染', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  const pageErrors = [];
  let walletAddress = '';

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
      // 链上历史/行情一律回空：详情页只展示本地已知活动，数值断言因此是确定的。
      // 行情端点固定返回 PRL 0.42，避免后台行情刷新把注入价格清空造成断言竞态。
      let bodyObj = { txns: [], txs: [], items: [], data: [] };
      if (url.includes('1click.chaindefuser.com') && url.includes('/v0/tokens')) {
        bodyObj = [
          { assetId: 'nep141:prl.omft.near', symbol: 'PRL', blockchain: 'near', decimals: 8, price: PRL_PRICE }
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e93_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e93 blank'`, 8000, 'blank device page');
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

  test('E2E 93: 详情页由 Preact 独占渲染（结构/像素基线/零 innerHTML/语言跟随）', async () => {
    // 1. 真实 onboarding：导入助记词建钱包
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E TokenDetail93');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    // 2. 注入真实数据来源：多链余额 + 本地活动 + 行情价（未接通的部分保持 --，不造假）
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      const w = st.getActiveWallet();
      w.nativeBalances = Object.assign({}, w.nativeBalances || {}, { near: 12.5, prl: 100, sol: 3.2 });
      w.nearNep141Balances = Object.assign({}, w.nearNep141Balances || {}, {
        'prl.omft.near': { raw: '5000000000', formatted: 50 }
      });
      st.liveTokens = [{ symbol: 'PRL', blockchain: 'near', price: ${PRL_PRICE} }];
      st.setLanguage('zh');
      window.__TEST_HOOKS__.ui.recordWalletActivity(w, {
        type: 'swap', symbol: 'PRL', toSymbol: 'USDC', chain: 'near',
        amount: 25, txHash: 'E2E93LocalSwap000000000000000001', title: 'PRL ➔ USDC'
      });
      window.__TEST_HOOKS__.ui.recordWalletActivity(w, {
        type: 'send', symbol: 'PRL', chain: 'prl',
        amount: 1, txHash: 'E2E93LocalSend000000000000000001', title: '至 prl1qweb'
      });
      (window.__TEST_HOOKS__.ui.renderAll ? window.__TEST_HOOKS__.ui.renderAll() : window.__TEST_HOOKS__.ui.renderTokenDetailSheet());
      return true;
    })()`);

    // 3. 记录详情弹窗内所有节点的 innerHTML 写入：旧分片若自建 DOM 必然先写 innerHTML，0 次即 Preact 独占
    await cdp.evalJs(`(() => {
      const host = document.getElementById('sheet-token-detail');
      window.__e2e93HtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      const nodes = [host, ...host.querySelectorAll('*')];
      for (const el of nodes) {
        Object.defineProperty(el, 'innerHTML', {
          configurable: true,
          get() { return desc.get.call(this); },
          set(v) {
            window.__e2e93HtmlWrites.push((this.id || this.className || this.tagName || '?').toString().slice(0, 40));
            desc.set.call(this, v);
          }
        });
      }
      return nodes.length;
    })()`);

    // 4. 真实点击首页 PRL 资产行打开详情
    await cdp.waitFor(`Boolean(document.querySelector('#home-unified-asset-list [data-action="open-token-detail"][data-symbol="PRL"]'))`, 6000, 'PRL asset row');
    await cdp.clickReal('#home-unified-asset-list [data-action="open-token-detail"][data-symbol="PRL"]');
    await cdp.waitFor(`document.getElementById('sheet-token-detail')?.classList.contains('open')`, 3000, 'detail sheet open');
    await cdp.waitFor(`(document.getElementById('token-detail-balance')?.textContent || '') !== '0'`, 4000, 'balance written by panel');
    await cdp.waitFor(`document.querySelectorAll('#token-detail-history-list .tx-compact-row').length === 2`, 6000, 'local activity rows');
    // 后台刷新可能用被拦截成空响应的 RPC 覆盖余额/行情；这里在快照前再推一次真实数据，
    // 断言的是「面板把旧层推来的数值原样落到 DOM」，而不是刷新竞态。
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      const w = st.getActiveWallet();
      w.nativeBalances = Object.assign({}, w.nativeBalances || {}, { near: 12.5, prl: 100, sol: 3.2 });
      w.nearNep141Balances = Object.assign({}, w.nearNep141Balances || {}, {
        'prl.omft.near': { raw: '5000000000', formatted: 50 }
      });
      st.liveTokens = [{ symbol: 'PRL', blockchain: 'near', price: ${PRL_PRICE} }];
      window.__TEST_HOOKS__.ui.renderTokenDetailSheet();
      return true;
    })()`);
    await cdp.waitFor(`(document.getElementById('token-detail-balance')?.textContent || '') === '150'`, 4000, 'balance 150');
    await cdp.waitFor(`(document.getElementById('token-detail-usd')?.textContent || '') === '$63.00'`, 4000, 'usd 63');
    await cdp.waitFor(`(document.getElementById('token-detail-price-val')?.textContent || '') === '$0.4200'`, 4000, 'price from formatter');
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      window.__e2e93WalletAddress = String(w.address || '');
      return true;
    })()`);
    walletAddress = await cdp.evalJs(`window.__e2e93WalletAddress`);

    const snapshot = await cdp.evalJs(`(() => {
      const byId = (id) => document.getElementById(id);
      const px = (el, prop) => (el ? getComputedStyle(el)[prop] : '');
      const extra = (el, prop) => (el ? el.style[prop] : '');
      const chains = byId('token-detail-chains');
      const pills = Array.from(chains.querySelectorAll('button.filter-pill'));
      const listEl = byId('token-detail-history-list');
      const rows = Array.from(listEl.querySelectorAll('.tx-compact-row'));
      const listRect = listEl.getBoundingClientRect();
      const breakdownRows = Array.from(document.querySelectorAll('#token-detail-breakdown-list .detail-row-item'));
      const balanceEl = byId('token-detail-balance');
      return {
        htmlWrites: (window.__e2e93HtmlWrites || []).length,
        symbol: (byId('token-detail-title')?.textContent || '').trim(),
        balance: (byId('token-detail-balance')?.textContent || '').trim(),
        balanceFontSize: px(balanceEl, 'fontSize'),
        balanceFontWeight: px(balanceEl, 'fontWeight'),
        usd: (byId('token-detail-usd')?.textContent || '').trim(),
        usdFontSize: px(byId('token-detail-usd'), 'fontSize'),
        priceLabel: (byId('token-detail-price-label')?.textContent || '').trim(),
        priceVal: (byId('token-detail-price-val')?.textContent || '').trim(),
        priceValFontSize: px(byId('token-detail-price-val'), 'fontSize'),
        pillCount: pills.length,
        pillTexts: pills.map((p) => p.textContent.trim()),
        pillClasses: pills.map((p) => p.className),
        pillMinHeight: px(pills[0], 'minHeight'),
        pillActiveCount: pills.filter((p) => p.classList.contains('active')).length,
        chainChildTags: Array.from(chains.children).map((c) => c.tagName),
        addrHidden: byId('token-detail-addr-row').classList.contains('hidden'),
        breakdownHidden: byId('token-detail-breakdown-card').classList.contains('hidden'),
        breakdownRows: breakdownRows.length,
        breakdownRowWidths: breakdownRows.map((r) => Number(r.getBoundingClientRect().width.toFixed(2))),
        breakdownCardWidth: Number(byId('token-detail-breakdown-list').getBoundingClientRect().width.toFixed(2)),
        breakdownNameFontSize: px(breakdownRows[0]?.querySelector('.flex-col > span:first-child'), 'fontSize'),
        breakdownSwapButtons: document.querySelectorAll('#token-detail-breakdown-list button[data-action="detail-swap"]').length,
        breakdownSendButtons: document.querySelectorAll('#token-detail-breakdown-list button[data-action="detail-send"]').length,
        earnHidden: byId('token-detail-earn-card').classList.contains('hidden'),
        earnRows: document.querySelectorAll('#token-detail-earn-list .detail-row-item').length,
        historyAllHidden: byId('token-detail-history-all-btn').classList.contains('hidden'),
        historyRows: rows.length,
        historyRowWidths: rows.map((r) => Number(r.getBoundingClientRect().width.toFixed(2))),
        historyListWidth: Number(listRect.width.toFixed(2)),
        historyRowPadding: px(rows[0], 'padding'),
        historyRowRadius: px(rows[0], 'borderRadius'),
        historyTitleFontSize: px(rows[0]?.querySelector('.flex-col > span:first-child'), 'fontSize'),
        historyTitleFontWeight: px(rows[0]?.querySelector('.flex-col > span:first-child'), 'fontWeight'),
        historySubFontSize: px(rows[0]?.querySelector('.flex-col > span.mono'), 'fontSize'),
        dirCircleWidth: px(rows[0]?.querySelector('.tx-dir-circle'), 'width'),
        dirCircleHeight: px(rows[0]?.querySelector('.tx-dir-circle'), 'height'),
        historyAmounts: rows.map((r) => (Array.from(r.querySelectorAll('span.mono'))[1]?.textContent || '').trim()),
        historyStatuses: rows.map((r) => {
          const statuses = ['已确认', '确认中', '失败', 'Confirmed', 'Pending', 'Failed'];
          return Array.from(r.querySelectorAll('span'))
            .map((s2) => (s2.textContent || '').trim())
            .reverse()
            .find((txt) => statuses.includes(txt)) || '';
        }),
        historyRowHashes: rows.map((r) => r.getAttribute('data-tx-hash')),
        iconChildren: byId('token-detail-icon').children.length,
        iconSvgCount: byId('token-detail-icon').querySelectorAll('svg, img').length,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    })()`);

    // 5. 单一 Preact 子树 + 零 innerHTML 写入
    assert.equal(snapshot.htmlWrites, 0, 'legacy must not write innerHTML anywhere inside #sheet-token-detail');
    assert.equal(snapshot.symbol, 'PRL');
    assert.equal(snapshot.pillCount, 3, 'exactly one pill per chain plus 全部网络 (no duplicate list)');
    assert.deepEqual(snapshot.chainChildTags, ['BUTTON', 'BUTTON', 'BUTTON'], 'chain pills are Preact-rendered buttons');
    assert.equal(snapshot.pillActiveCount, 1, 'exactly one active chain pill');
    assert.equal(snapshot.breakdownRows, 2, 'one breakdown row per chain entry (prl + near)');
    assert.equal(snapshot.breakdownSwapButtons, 2);
    assert.equal(snapshot.breakdownSendButtons, 2);
    assert.equal(snapshot.historyRows, 2, 'only the two local activity rows (on-chain APIs are empty)');
    assert.equal(snapshot.iconChildren, 1, 'token icon is a single Preact subtree');
    assert.ok(snapshot.iconSvgCount >= 1, 'icon renders an svg/img');

    // 6. 数值全部来自 Domain/旧层推来的视图模型
    assert.equal(snapshot.balance, '150', 'balance = formatBal(100 PRL + 50 NEP-141 PRL)');
    assert.equal(snapshot.usd, '$63.00', 'USD = formatUsd(150 * 0.42)');
    assert.equal(snapshot.priceVal, '$0.4200', 'price = formatTokenPrice(0.42)');
    assert.equal(snapshot.priceLabel, 'PRL 实时参考价');
    assert.deepEqual(snapshot.pillTexts.slice(0, 1), ['全部网络']);
    assert.ok(snapshot.pillTexts.includes('PRL · 100'), `PRL chain pill carries the chain balance, got ${JSON.stringify(snapshot.pillTexts)}`);
    assert.ok(snapshot.pillTexts.includes('NEAR · 50'), `NEAR chain pill carries the chain balance, got ${JSON.stringify(snapshot.pillTexts)}`);
    assert.deepEqual(
      snapshot.historyRowHashes.slice().sort(),
      ['E2E93LocalSend000000000000000001', 'E2E93LocalSwap000000000000000001']
    );
    assert.ok(snapshot.historyAmounts.includes('-25 PRL'), `swap-out row keeps the signed amount, got ${JSON.stringify(snapshot.historyAmounts)}`);
    assert.ok(snapshot.historyAmounts.includes('-1 PRL'), `send row keeps the signed amount, got ${JSON.stringify(snapshot.historyAmounts)}`);
    assert.deepEqual(snapshot.historyStatuses, ['已确认', '已确认']);
    assert.equal(snapshot.historyAllHidden, false, 'All > button visible when history exists');

    // 7. 像素基线（迁移前同一批 class/style）
    assert.equal(snapshot.balanceFontSize, '26px');
    assert.equal(snapshot.balanceFontWeight, '800');
    assert.equal(snapshot.usdFontSize, '13.5px');
    assert.equal(snapshot.priceValFontSize, '14px');
    assert.equal(snapshot.pillMinHeight, '34px', '.filter-pill keeps its 34px touch target');
    assert.deepEqual(snapshot.historyRowWidths, [snapshot.historyListWidth, snapshot.historyListWidth], 'row width must equal list width');
    assert.equal(snapshot.historyRowPadding, '9px 10px');
    assert.equal(snapshot.historyRowRadius, '12px');
    assert.equal(snapshot.historyTitleFontSize, '13px');
    assert.equal(snapshot.historyTitleFontWeight, '700');
    assert.equal(snapshot.historySubFontSize, '11px');
    assert.equal(snapshot.dirCircleWidth, '28px');
    assert.equal(snapshot.dirCircleHeight, '28px');
    assert.deepEqual(snapshot.breakdownRowWidths, [snapshot.breakdownCardWidth, snapshot.breakdownCardWidth], 'breakdown row width must equal card width');
    assert.equal(snapshot.breakdownNameFontSize, '12.5px');
    assert.equal(snapshot.horizontalOverflow, 0, '375px viewport must not scroll horizontally');

    // 8. 幂等：重复推送不会长出第二份 DOM（旧层只推 props，Preact diff 更新）
    assert.equal(await cdp.evalJs(`typeof (window.__TEST_HOOKS__ && window.__TEST_HOOKS__.ui && window.__TEST_HOOKS__.ui.renderTokenDetailSheet)`), 'function', 'renderTokenDetailSheet must stay exposed on __TEST_HOOKS__.ui');
    await cdp.evalJs(`(() => { const r = window.__TEST_HOOKS__.ui.renderTokenDetailSheet; r(); r(); r(); return true; })()`);
    const afterRepush = await cdp.evalJs(`(() => ({
      pills: document.querySelectorAll('#token-detail-chains button.filter-pill').length,
      rows: document.querySelectorAll('#token-detail-history-list .tx-compact-row').length,
      breakdown: document.querySelectorAll('#token-detail-breakdown-list .detail-row-item').length,
      htmlWrites: (window.__e2e93HtmlWrites || []).length
    }))()`);
    assert.equal(afterRepush.pills, 3, 're-pushing props must not duplicate chain pills');
    assert.equal(afterRepush.rows, 2, 're-pushing props must not duplicate history rows');
    assert.equal(afterRepush.breakdown, 2, 're-pushing props must not duplicate breakdown rows');
    assert.equal(afterRepush.htmlWrites, 0, 'still zero innerHTML writes after three re-pushes');

    // 9. 单链筛选：真实点击 `PRL` 胶囊 → 收款地址行出现、分链明细隐藏（沿用旧交互）
    await cdp.clickReal('#token-detail-chains button[data-chain="prl"]');
    await cdp.waitFor(`!document.getElementById('token-detail-addr-row').classList.contains('hidden')`, 3000, 'addr row visible on single chain');
    const prlScope = await cdp.evalJs(`(() => ({
      balance: (document.getElementById('token-detail-balance')?.textContent || '').trim(),
      addr: (document.getElementById('token-detail-addr')?.textContent || '').trim(),
      href: document.getElementById('token-detail-explorer-link').getAttribute('href') || '',
      explorerHidden: document.getElementById('token-detail-explorer-link').classList.contains('hidden'),
      breakdownHidden: document.getElementById('token-detail-breakdown-card').classList.contains('hidden'),
      activePill: (document.querySelector('#token-detail-chains button.filter-pill.active')?.textContent || '').trim(),
      htmlWrites: (window.__e2e93HtmlWrites || []).length
    }))()`);
    assert.equal(prlScope.balance, '100', 'single-chain scope shows only that chain balance');
    assert.equal(prlScope.addr, walletAddress);
    assert.ok(prlScope.href.includes('prlscan.com/address/'), `explorer link must point at prlscan, got ${prlScope.href}`);
    assert.equal(prlScope.explorerHidden, false);
    assert.equal(prlScope.breakdownHidden, true, 'breakdown card hides when a single chain is selected');
    assert.equal(prlScope.activePill, 'PRL · 100');
    assert.equal(prlScope.htmlWrites, 0);

    // 10. 切英文：文案跟随 applyLanguage()，行数不变、仍然零 innerHTML 写入
    const rowsBeforeLang = await cdp.evalJs(`document.querySelectorAll('#token-detail-history-list .tx-compact-row').length`);
    assert.equal(rowsBeforeLang, 1, 'PRL scope keeps only the PRL-chain local row');
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.ui.toggleLanguage(); return true; })()`);
    await cdp.waitFor(`(document.getElementById('token-detail-price-label')?.textContent || '').trim() === 'PRL Live Price'`, 4000, 'english price label');
    const enState = await cdp.evalJs(`(() => {
      const pills = Array.from(document.querySelectorAll('#token-detail-chains button.filter-pill'));
      const rows = Array.from(document.querySelectorAll('#token-detail-history-list .tx-compact-row'));
      const statuses = ['已确认', '确认中', '失败', 'Confirmed', 'Pending', 'Failed'];
      const last = (r) => Array.from(r.querySelectorAll('span'))
        .map((s2) => (s2.textContent || '').trim())
        .reverse()
        .find((txt) => statuses.includes(txt)) || '';
      return {
        priceLabel: (document.getElementById('token-detail-price-label')?.textContent || '').trim(),
        pillTexts: pills.map((p) => p.textContent.trim()),
        statuses: rows.map(last),
        rows: rows.length,
        breakdown: document.querySelectorAll('#token-detail-breakdown-list .detail-row-item').length,
        htmlWrites: (window.__e2e93HtmlWrites || []).length
      };
    })()`);
    assert.equal(enState.priceLabel, 'PRL Live Price', 'price label follows the language');
    assert.equal(enState.pillTexts[0], 'All Networks', 'chain pill label follows the language');
    assert.deepEqual(enState.statuses, ['Confirmed'], 'tx status badge follows the language');
    assert.equal(enState.rows, rowsBeforeLang, 'language switch must not duplicate history rows');
    assert.equal(enState.breakdown, 0, 'breakdown card stays hidden on a single-chain scope');
    assert.equal(enState.htmlWrites, 0, 'legacy never wrote innerHTML on the detail sheet');

    const fatal = pageErrors.filter((e) => !/ResizeObserver|favicon|net::ERR/i.test(String(e)));
    assert.deepEqual(fatal, [], `no uncaught page errors, got ${JSON.stringify(fatal)}`);
  });
});
