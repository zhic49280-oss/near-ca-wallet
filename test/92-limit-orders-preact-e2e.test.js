'use strict';

/**
 * E2E 32 · 限价挂单列表 / 表单读面由 Preact 独占（真实浏览器 375x812，CDP）。
 *
 * 覆盖红线：
 * 1. 订单行数量与 class：`#limit-orders-list` 内每个订单都是 `.limit-order-card-item`，
 *    文档里不存在第二份列表（旧分片不再写 `#limit-orders-list` 的 innerHTML）。
 * 2. 点「刷新」不死锁：按钮期间禁用并显示「刷新中...」，请求结束后必定恢复可用与原文案，
 *    连续并发刷新同样能恢复。
 * 3. 撤单/领取按钮可用性由 `domain/limit/price.mjs` 判定：剩余量为 0 的挂单没有撤单按钮、
 *    有未领取金额才有领取按钮；在途请求只让按钮 disabled（节点常驻，不跳动）；历史页两个按钮都没有。
 * 4. 进度百分比、状态胶囊文案来自 Domain（50.0% / 100.0% / 25.0%，已撤单）。
 * 5. 表单读面（Gas/押金/最低额/提交按钮）由 Preact 渲染：内容存在且旧分片一次 textContent 都没写。
 * 6. 375px 下挂单卡片零水平溢出（布局未变）。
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

// RHEA / oRHEA 都是 18 位小数（src/chains/near/limit-orders.mjs NEAR_LIMIT_TOKEN_META）。
const UNIT = 10n ** 18n;
const units = (n) => (BigInt(n) * UNIT).toString();

const ACTIVE_ORDERS = [
  {
    order_id: 'order-partial',
    sell_token: 'token.rhealab.near',
    buy_token: 'otoken.rhealab.near',
    original_amount: units(2),
    remain_amount: units(1),
    unclaimed_amount: '0',
    bought_amount: units(1),
    point: 0,
    pool_id: ''
  },
  {
    order_id: 'order-filled',
    sell_token: 'token.rhealab.near',
    buy_token: 'otoken.rhealab.near',
    original_amount: units(1),
    remain_amount: '0',
    unclaimed_amount: units(1),
    bought_amount: units(1),
    point: 0,
    pool_id: ''
  },
  {
    order_id: 'order-open',
    sell_token: 'token.rhealab.near',
    buy_token: 'otoken.rhealab.near',
    original_amount: units(4),
    remain_amount: units(3),
    unclaimed_amount: '0',
    bought_amount: units(1),
    point: 0,
    pool_id: ''
  }
];

const HISTORY_ORDERS = [
  {
    order_id: 'order-done',
    sell_token: 'token.rhealab.near',
    buy_token: 'otoken.rhealab.near',
    original_amount: units(1),
    remain_amount: '0',
    unclaimed_amount: '0',
    bought_amount: units(1),
    status: 'cancelled',
    point: 0,
    pool_id: ''
  }
];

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
      if (reqPath === '/__e2e32_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e32 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e32-'));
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
      throw new Error(`Page JS Exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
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

test.describe('E2E 32 · 限价挂单列表与表单读面 Preact 独占', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  const pageErrors = [];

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

      let bodyObj = {};
      let rpcReq = null;
      try { rpcReq = JSON.parse(request.postData || 'null'); } catch (_) {}
      if (rpcReq && rpcReq.method === 'query' && rpcReq.params) {
        const params = rpcReq.params;
        if (params.request_type === 'call_function') {
          let payload = {};
          if (params.method_name === 'list_active_orders') payload = ACTIVE_ORDERS;
          else if (params.method_name === 'list_history_orders') payload = HISTORY_ORDERS;
          bodyObj = {
            jsonrpc: '2.0',
            id: rpcReq.id || 1,
            result: {
              result: Array.from(Buffer.from(JSON.stringify(payload))),
              logs: [],
              block_height: 1,
              block_hash: 'E2E32'
            }
          };
        } else if (params.request_type === 'view_account') {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: { amount: '0', locked: '0', storage_usage: 0 } };
        } else if (params.request_type === 'view_access_key_list') {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: { keys: [] } };
        } else {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: {} };
        }
      } else if (request.postData && request.postData.includes('"jsonrpc"')) {
        bodyObj = { jsonrpc: '2.0', id: 1, result: {} };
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e32_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e32 blank'`, 8000, 'blank device page');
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

  test('E2E 32: 挂单行/进度/撤单可用性走 Domain，刷新不死锁，旧分片不插第二份列表', async () => {
    // 1. 真实导入助记词
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E Limit32');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    // 2. 进兑换页 → 切到限价单面板
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="swap"]');
    await cdp.waitFor(`!document.getElementById('view-swap')?.classList.contains('hidden')`, 5000, 'swap view visible');
    await cdp.clickReal('#swap-mode-limit-btn');
    await cdp.waitFor(`(() => {
      const panel = document.getElementById('swap-limit-panel');
      const list = document.getElementById('limit-orders-list');
      return Boolean(panel && !panel.classList.contains('hidden') && list);
    })()`, 6000, 'limit panel visible');

    // 3. 记录旧分片是否还会写列表容器/表单读面的内容（应为零）
    await cdp.evalJs(`(() => {
      window.__e2e32HtmlWrites = [];
      window.__e2e32TextWrites = [];
      const list = document.getElementById('limit-orders-list');
      const descHtml = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(list, 'innerHTML', {
        configurable: true,
        get() { return descHtml.get.call(this); },
        set(v) { window.__e2e32HtmlWrites.push(String(v).slice(0, 40)); descHtml.set.call(this, v); }
      });
      const gas = document.getElementById('limit-meta-gas');
      if (gas) {
        const descText = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
        Object.defineProperty(gas, 'textContent', {
          configurable: true,
          get() { return descText.get.call(this); },
          set(v) { window.__e2e32TextWrites.push(String(v).slice(0, 40)); descText.set.call(this, v); }
        });
      }
      return true;
    })()`);

    // 4. 真实状态 → 三个挂单（RPC mock 与状态保持一致，后台刷新不会改变行数）
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      st.limit.chain = 'near';
      st.limit.ordersTab = 'active';
      st.limit.ordersActive = ${JSON.stringify(ACTIVE_ORDERS)};
      st.limit.ordersHistory = ${JSON.stringify(HISTORY_ORDERS)};
      st.limit.cancellingOrderId = '';
      st.limit.claimingOrderId = '';
      window.__TEST_HOOKS__.ui.renderLimitOrderView();
      return true;
    })()`);
    await cdp.waitFor(`document.querySelectorAll('#limit-orders-list .limit-order-card-item').length === 3`, 5000, 'three order cards');

    const snap = await cdp.evalJs(`(() => {
      const list = document.getElementById('limit-orders-list');
      const cards = Array.from(list.querySelectorAll('.limit-order-card-item'));
      const pick = (card, sel) => card.querySelector(sel);
      return {
        inList: cards.length,
        docTotal: document.querySelectorAll('.limit-order-card-item').length,
        listChildren: list.children.length,
        hasViewMarker: Boolean(list.querySelector('[data-limit-orders-view="near"]')),
        rows: cards.map((card) => {
          const cancel = pick(card, '[data-action="cancel-limit-order"]');
          const claim = pick(card, '[data-action="claim-limit-order"]');
          const fill = pick(card, '.limit-progress-fill');
          return {
            orderId: (cancel || claim || {}).getAttribute ? (cancel || claim).getAttribute('data-order-id') : '',
            fill: fill ? fill.style.width : '',
            cancel: Boolean(cancel),
            cancelDisabled: cancel ? Boolean(cancel.disabled) : null,
            claim: Boolean(claim),
            claimDisabled: claim ? Boolean(claim.disabled) : null,
            text: card.textContent.replace(/\\s+/g, ' ').trim()
          };
        })
      };
    })()`);

    // 订单行数量/class/唯一性（旧分片不再插第二份列表）
    assert.equal(snap.inList, 3, 'three order cards inside #limit-orders-list');
    assert.equal(snap.docTotal, 3, 'document must contain exactly the same cards (no second legacy list)');
    assert.equal(snap.listChildren, 1, '#limit-orders-list holds exactly one Preact wrapper');
    assert.equal(snap.hasViewMarker, true, 'list wrapper carries the Preact owner marker');

    const byId = new Map(snap.rows.map((r) => [r.orderId, r]));
    // 进度来自 Domain computeLimitOrderProgress（浏览器把 50.0% 序列化为 50%）
    assert.equal(parseFloat(byId.get('order-partial').fill), 50, 'partial order progress 50.0%');
    assert.equal(parseFloat(byId.get('order-filled').fill), 100, 'filled order progress 100.0%');
    assert.equal(parseFloat(byId.get('order-open').fill), 25, 'open order progress 25.0%');
    assert.match(byId.get('order-partial').text, /进度: 50\.0% \(1 \/ 2\)/, 'progress line text keeps 1 decimal');

    // 撤单/领取可用性来自 Domain
    assert.equal(byId.get('order-partial').cancel, true, 'remaining > 0 keeps the cancel button');
    assert.equal(byId.get('order-partial').claim, false, 'no unclaimed amount means no claim button');
    assert.equal(byId.get('order-filled').cancel, false, 'fully filled order has no cancel button');
    assert.equal(byId.get('order-filled').claim, true, 'unclaimed amount exposes the claim button');
    assert.equal(byId.get('order-open').cancel, true, 'partially filled order can be cancelled');

    // 5. 在途请求只让按钮 disabled（节点常驻，零布局跳动）
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.limit.cancellingOrderId = 'order-partial'; window.__TEST_HOOKS__.ui.renderLimitOrderView(); return true; })()`);
    await cdp.waitFor(`(() => {
      const list = document.getElementById('limit-orders-list');
      const btn = list.querySelector('[data-action="cancel-limit-order"][data-order-id="order-partial"]');
      return Boolean(btn && btn.disabled);
    })()`, 3000, 'in-flight cancel disabled');
    const inFlight = await cdp.evalJs(`(() => {
      const list = document.getElementById('limit-orders-list');
      const btn = list.querySelector('[data-action="cancel-limit-order"][data-order-id="order-partial"]');
      return { count: list.querySelectorAll('.limit-order-card-item').length, label: btn.textContent.trim() };
    })()`);
    assert.equal(inFlight.count, 3, 'in-flight state keeps all cards mounted');
    assert.equal(inFlight.label, '撤单中...', 'in-flight cancel button shows progress label');
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.limit.cancellingOrderId = ''; window.__TEST_HOOKS__.ui.renderLimitOrderView(); return true; })()`);

    // 6. 历史页：无操作按钮 + 状态胶囊文案来自 Domain
    await cdp.clickReal('#limit-tab-history');
    await cdp.waitFor(`document.querySelectorAll('#limit-orders-list .limit-order-card-item').length === 1`, 4000, 'history card');
    const history = await cdp.evalJs(`(() => {
      const list = document.getElementById('limit-orders-list');
      const card = list.querySelector('.limit-order-card-item');
      return {
        cancel: Boolean(list.querySelector('[data-action="cancel-limit-order"]')),
        claim: Boolean(list.querySelector('[data-action="claim-limit-order"]')),
        text: card.textContent.replace(/\\s+/g, ' ').trim(),
        historyTabActive: document.getElementById('limit-tab-history').classList.contains('active'),
        activeTabActive: document.getElementById('limit-tab-active').classList.contains('active')
      };
    })()`);
    assert.equal(history.cancel, false, 'history rows never show cancel');
    assert.equal(history.claim, false, 'history rows never show claim');
    assert.equal(history.historyTabActive, true, 'history pill active state rendered by Preact');
    assert.equal(history.activeTabActive, false, 'active pill deactivated');

    // 6b. EVM(CowSwap) 分支：状态胶囊文案与历史页撤单可用性同样来自 Domain。
    // 用独立的临时容器渲染同一组件（同步 render），避免与后台挂单轮询抢同一个列表节点。
    const evm = await cdp.evalJs(`(() => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      window.__TEST_HOOKS__.framework.mountLimitOrdersPanel(host, {
        chain: 'base',
        isHistory: true,
        items: [
          { uid: 'cow-cancelled', sellToken: '0xaaa', buyToken: '0xbbb', sellAmount: '2000000000000000000', executedSellAmount: '2000000000000000000', buyAmount: '1000000000000000000', status: 'cancelled' },
          { uid: 'cow-open', sellToken: '0xaaa', buyToken: '0xbbb', sellAmount: '2000000000000000000', executedSellAmount: '0', buyAmount: '1000000000000000000', status: 'open' }
        ],
        tokenList: [],
        isEn: false
      });
      const out = {
        texts: Array.from(host.querySelectorAll('.limit-order-card-item')).map((c) => c.textContent.replace(/\\s+/g, ' ').trim()),
        badges: host.querySelectorAll('.badge.badge-emerald.mono').length,
        cancel: host.querySelectorAll('[data-action="cancel-limit-order"]').length,
        claims: host.querySelectorAll('[data-action="claim-limit-order"]').length
      };
      host.remove();
      return out;
    })()`);
    assert.equal(evm.texts.length, 2, 'evm history rows rendered');
    assert.match(evm.texts[0], /已撤单/, 'cancelled status label comes from Domain formatting');
    assert.match(evm.texts[1], /挂单中/, 'still-open order keeps the Domain "open" label even on the history page');
    assert.equal(evm.badges, 2, 'evm rate pills keep badge badge-emerald mono classes');
    assert.equal(evm.cancel, 0, 'history rows never expose cancel on evm either');
    assert.equal(evm.claims, 0, 'history rows never expose claim');

    // 7. 刷新按钮不死锁（含并发刷新）
    await cdp.clickReal('#limit-tab-active');
    await cdp.waitFor(`document.querySelectorAll('#limit-orders-list .limit-order-card-item').length === 3`, 4000, 'active cards back');
    // 刷新按钮不死锁：点击瞬间必须禁用并显示 loading，请求结束后恢复（含并发刷新）
    const clickedState = await cdp.evalJs(`(() => {
      const btn = document.getElementById('btn-refresh-limit-orders');
      btn.click();
      return { disabled: btn.disabled, text: btn.textContent.trim() };
    })()`);
    assert.equal(clickedState.disabled, true, 'refresh button disables immediately');
    assert.equal(clickedState.text, '刷新中...', 'refresh button shows loading label');
    await cdp.waitFor(`(() => {
      const btn = document.getElementById('btn-refresh-limit-orders');
      return Boolean(btn && !btn.disabled && btn.textContent.trim() === '刷新');
    })()`, 8000, 'refresh button restored (no deadlock)');

    await cdp.evalJs(`(() => {
      window.__TEST_HOOKS__.ui.refreshLimitOrdersAsync(true);
      window.__TEST_HOOKS__.ui.refreshLimitOrdersAsync(true);
      return true;
    })()`);
    await cdp.waitFor(`(() => {
      const btn = document.getElementById('btn-refresh-limit-orders');
      return Boolean(btn && !btn.disabled && btn.textContent.trim() === '刷新');
    })()`, 10000, 'concurrent refresh restores the button');

    const afterRefresh = await cdp.evalJs(`(() => ({
      inList: document.querySelectorAll('#limit-orders-list .limit-order-card-item').length,
      docTotal: document.querySelectorAll('.limit-order-card-item').length,
      htmlWrites: window.__e2e32HtmlWrites.length,
      gasText: (document.getElementById('limit-meta-gas') || {}).textContent || '',
      gasTextWrites: window.__e2e32TextWrites.length,
      submitText: (document.getElementById('btn-execute-limit') || {}).textContent || '',
      deposit: (document.getElementById('limit-meta-deposit') || {}).textContent || ''
    }))()`);
    assert.equal(afterRefresh.inList, 3, 'list survives refresh with the same rows');
    assert.equal(afterRefresh.docTotal, 3, 'still exactly one list after refresh');
    assert.equal(afterRefresh.htmlWrites, 0, 'legacy shard never wrote HTML into #limit-orders-list');
    // 表单读面由 Preact 渲染，旧分片一次 textContent 都没写
    assert.equal(afterRefresh.gasText, '~0.005 NEAR', 'gas readout rendered from view model');
    assert.equal(afterRefresh.gasTextWrites, 0, 'legacy shard never wrote #limit-meta-gas textContent');
    assert.match(afterRefresh.submitText.trim(), /请输入数量与目标价|提交限价单|余额不足/, 'submit label comes from Domain state');
    assert.ok(afterRefresh.deposit.length > 0 && afterRefresh.deposit !== '--', 'deposit readout filled');

    // 8. 375px 零水平溢出（布局未变）
    const overflow = await cdp.evalJs(`(() => {
      const card = document.getElementById('limit-orders-card');
      const list = document.getElementById('limit-orders-list');
      return {
        cardScroll: card.scrollWidth,
        cardClient: card.clientWidth,
        listScroll: list.scrollWidth,
        listClient: list.clientWidth
      };
    })()`);
    assert.ok(overflow.cardScroll <= overflow.cardClient + 1, `limit card must not overflow (${overflow.cardScroll} > ${overflow.cardClient})`);
    assert.ok(overflow.listScroll <= overflow.listClient + 1, `limit list must not overflow (${overflow.listScroll} > ${overflow.listClient})`);

    assert.deepEqual(pageErrors, [], `page must not throw: ${pageErrors.join(' | ')}`);
  });
});
