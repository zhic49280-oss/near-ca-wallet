'use strict';

/**
 * E2E 96 · 限价下单表单由 Preact 独占 + 双清红线 + 终态订单本地拦截（真实 Chrome 375x812，CDP）。
 *
 * 覆盖红线（AGENTS §4 / §1）：
 * 1. **表单 Preact 独占**：币种按钮的内容（图标 + 符号 + ▾）、金额、目标价、预计获得、拆档开关
 *    全部由 `LimitOrderFormPanel.applyLimitFormPanel` 落笔；旧分片 151 里最后两处
 *    `innerHTML`（币种按钮）已删除 —— 整个 `#swap-limit-panel` 子树在打开/输入/偏移/翻转/刷新/切页
 *    全流程中 **innerHTML 写入 0 次**。
 * 2. **双清红线**：输入金额与委托价后切回「闪兑」（关闭限价面板）→ State 与 DOM 同时清空；
 *    再次打开限价面板金额与委托价仍为空（不会被实时参考价或上一次草稿复活），币对偏好保留。
 * 3. **终态订单不可撤**：剩余量 > 0 但状态已是终态（cancelled）的挂单，按钮照常渲染（零跳动），
 *    点击后 **零 RPC 请求**、零签名、无 cancelling 态，只给「已结束」提示。
 *    同一计数器的正向对照：点「刷新」必须让 RPC 计数增加（证明拦截不是计数器没工作）。
 * 4. 375px 零水平溢出（布局未变：宿主 id/class 与子节点结构保持不变）。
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

// 两条挂单：一条终态（status=cancelled 但剩余量 > 0 → 按钮仍在，点击必须被本地拦截），
// 一条正常在挂（用于证明列表本身是活的）。
const ACTIVE_ORDERS = [
  {
    order_id: 'order-terminal-e2e',
    sell_token: 'token.rhealab.near',
    buy_token: 'otoken.rhealab.near',
    original_amount: units(2),
    remain_amount: units(1),
    unclaimed_amount: '0',
    bought_amount: '0',
    status: 'cancelled',
    point: 0,
    pool_id: ''
  },
  {
    order_id: 'order-live-e2e',
    sell_token: 'token.rhealab.near',
    buy_token: 'otoken.rhealab.near',
    original_amount: units(4),
    remain_amount: units(3),
    unclaimed_amount: '0',
    bought_amount: units(1),
    status: 'open',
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
      if (reqPath === '/__e2e96_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e96 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e96-'));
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
      el.blur();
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

test.describe('E2E 96 · 限价表单 Preact 独占 / 双清 / 终态拦截', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  const pageErrors = [];
  // 页面外（Node 侧）的 RPC 计数：与应用内部实现无关，点击前后差值即真实网络请求数。
  let rpcCount = 0;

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
      rpcCount += 1;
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
          else if (params.method_name === 'list_history_orders') payload = [];
          bodyObj = {
            jsonrpc: '2.0',
            id: rpcReq.id || 1,
            result: {
              result: Array.from(Buffer.from(JSON.stringify(payload))),
              logs: [],
              block_height: 1,
              block_hash: 'E2E96'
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e96_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e96 blank'`, 8000, 'blank device page');
    await cdp.evalJs(`(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('near_ca_vault_dev', '1'); return true; })()`);
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(`Boolean(window.__TEST_HOOKS__?.ready) && Boolean(document.querySelector('#app-root'))`, 12000, 'app boot');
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

  test('E2E 96: 表单读面零 innerHTML / 关面板重开金额与价格为空 / 终态单撤单零请求', async () => {
    // 1. 真实导入助记词 → 兑换页 → 限价面板
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E Limit96');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="swap"]');
    await cdp.waitFor(`!document.getElementById('view-swap')?.classList.contains('hidden')`, 5000, 'swap view visible');
    await cdp.clickReal('#swap-mode-limit-btn');
    await cdp.waitFor(`(() => {
      const panel = document.getElementById('swap-limit-panel');
      return Boolean(panel && !panel.classList.contains('hidden'));
    })()`, 6000, 'limit panel visible');

    // 2. innerHTML 监视器：整个限价面板子树内任何 innerHTML 写入都会记账（应为 0）
    await cdp.evalJs(`(() => {
      window.__e2e96Html = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) {
          try {
            const inside = this.id === 'swap-limit-panel' || (this.closest && this.closest('#swap-limit-panel'));
            if (inside) window.__e2e96Html.push(String(v).slice(0, 40));
          } catch (_) {}
          return desc.set.call(this, v);
        }
      });
      return true;
    })()`);

    // 3. 币种按钮由 Preact 渲染：图标 + 符号 + ▾ 三段子节点（结构与旧 innerHTML 一致，零布局变化）
    const tokenButtons = await cdp.evalJs(`(() => {
      const read = (id) => {
        const btn = document.getElementById(id);
        if (!btn) return null;
        return {
          children: btn.children.length,
          text: btn.textContent.replace(/\\s+/g, ' ').trim(),
          hasIcon: Boolean(btn.querySelector('span')),
          height: Math.round(btn.getBoundingClientRect().height),
          width: Math.round(btn.getBoundingClientRect().width)
        };
      };
      return { sell: read('limit-sell-token-btn'), buy: read('limit-buy-token-btn') };
    })()`);
    assert.ok(tokenButtons.sell && tokenButtons.buy, 'both limit token buttons exist');
    assert.equal(tokenButtons.sell.children, 3, 'sell token button has icon + symbol + caret (Preact)');
    assert.match(tokenButtons.sell.text, /▾/, 'sell token button carries the caret');
    assert.ok(tokenButtons.sell.text.replace('▾', '').trim().length > 0, 'sell token button shows a real symbol');
    assert.equal(tokenButtons.buy.children, 3, 'buy token button has icon + symbol + caret (Preact)');
    assert.ok(tokenButtons.sell.height >= 24, `sell token button keeps its 24px icon row (${tokenButtons.sell.height})`);

    // 3b. 点币种按钮必须真的打开选择器并渲染可点行（回归：曾把 openLimitTokenPicker 绑到 limit 特性 → undefined，点击无任何反应）
    await cdp.clickReal('#limit-sell-token-btn');
    await cdp.waitFor(`(() => {
      const list = document.getElementById('token-picker-list');
      return Boolean(list && list.children.length > 0);
    })()`, 6000, 'limit token picker renders rows');
    const pickerState = await cdp.evalJs(`(() => ({
      rows: (document.getElementById('token-picker-list') || { children: [] }).children.length,
      side: window.__TEST_HOOKS__.state.limit.pickerSide
    }))()`);
    assert.ok(pickerState.rows > 0, `limit token picker must render rows (got ${pickerState.rows})`);
    assert.equal(pickerState.side, 'from', 'limit picker must open for the sell side');
    await cdp.evalJs(`(() => { window.closeAllSheets && window.closeAllSheets(); return true; })()`);

    // 4. 金额 / 委托价的值同步归 Preact：改 State 后重新渲染，输入框必须跟随（旧层已不再直写 value）
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      st.limit.chain = 'near';
      st.limit.amountIn = '5';
      st.limit.targetRate = '2';
      window.__TEST_HOOKS__.ui.renderLimitOrderView();
      return true;
    })()`);
    await cdp.waitFor(`(() => {
      const a = document.getElementById('limit-amount-in');
      const r = document.getElementById('limit-target-rate');
      return Boolean(a && r && a.value === '5' && r.value === '2');
    })()`, 3000, 'Preact syncs amount + target price into the inputs');

    // 5. 真实输入 + 偏移胶囊 + 价格方向翻转 + 刷新：全程零 innerHTML
    await cdp.typeReal('#limit-amount-in', '1.5');
    await cdp.waitFor(`window.__TEST_HOOKS__.state.limit.amountIn === '1.5'`, 2000, 'typing updates state.amountIn');
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.limit.liveMarketRate = 2; window.__TEST_HOOKS__.ui.renderLimitOrderView(); return true; })()`);
    await cdp.clickReal('#limit-offset-pills [data-offset-idx="1"]');
    await cdp.clickReal('#limit-rate-flip-btn');
    await cdp.clickReal('#btn-refresh-limit-orders');
    await cdp.waitFor(`(() => !document.getElementById('btn-refresh-limit-orders')?.disabled)()`, 8000, 'refresh button restored');

    const htmlAfterActions = await cdp.evalJs('(() => ({ writes: window.__e2e96Html.length, sample: window.__e2e96Html.slice(0, 3) }))()');
    assert.equal(htmlAfterActions.writes, 0, `limit panel must never be written with innerHTML: ${htmlAfterActions.sample.join(' | ')}`);

    // 6. 双清红线：输入金额 + 委托价 → 关闭限价面板（切回闪兑）→ State 与 DOM 同时清空
    // （先把价格方向复位成正向，避免第 5 步的翻转把委托价按 1/rate 存）
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.limit.priceInverted = false; window.__TEST_HOOKS__.ui.renderLimitOrderView(); return true; })()`);
    await cdp.typeReal('#limit-amount-in', '3');
    await cdp.typeReal('#limit-target-rate', '7');
    await cdp.waitFor(`(() => {
      const st = window.__TEST_HOOKS__.state;
      return st.limit.amountIn === '3' && st.limit.targetRate === '7';
    })()`, 2000, 'draft typed into state');
    const pairBefore = await cdp.evalJs(`(() => ({ sell: window.__TEST_HOOKS__.state.limit.sellContract, buy: window.__TEST_HOOKS__.state.limit.buyContract }))()`);

    await cdp.clickReal('#swap-mode-market-btn');
    await cdp.waitFor(`document.getElementById('swap-limit-panel').classList.contains('hidden')`, 3000, 'limit panel closed');
    const clearedOnClose = await cdp.evalJs(`(() => ({
      amountState: window.__TEST_HOOKS__.state.limit.amountIn,
      rateState: window.__TEST_HOOKS__.state.limit.targetRate,
      amountDom: document.getElementById('limit-amount-in').value,
      rateDom: document.getElementById('limit-target-rate').value
    }))()`);
    assert.equal(clearedOnClose.amountState, '', 'closing the panel clears state.amountIn');
    assert.equal(clearedOnClose.rateState, '', 'closing the panel clears state.targetRate');
    assert.equal(clearedOnClose.amountDom, '', 'closing the panel clears the amount input');
    assert.equal(clearedOnClose.rateDom, '', 'closing the panel clears the target price input');

    // 7. 重新打开：金额与委托价仍为空（不被实时参考价或上一次草稿复活），币对偏好保留
    await cdp.clickReal('#swap-mode-limit-btn');
    await cdp.waitFor(`!document.getElementById('swap-limit-panel').classList.contains('hidden')`, 4000, 'limit panel reopened');
    const reopen = await cdp.evalJs(`(() => ({
      amount: document.getElementById('limit-amount-in').value,
      rate: document.getElementById('limit-target-rate').value,
      amountState: window.__TEST_HOOKS__.state.limit.amountIn,
      rateState: window.__TEST_HOOKS__.state.limit.targetRate,
      sell: window.__TEST_HOOKS__.state.limit.sellContract,
      buy: window.__TEST_HOOKS__.state.limit.buyContract
    }))()`);
    assert.equal(reopen.amount, '', 'reopening keeps the amount empty');
    assert.equal(reopen.rate, '', 'reopening keeps the target price empty');
    assert.equal(reopen.amountState, '', 'state.amountIn stays empty after reopen');
    assert.equal(reopen.rateState, '', 'state.targetRate stays empty after reopen');
    assert.equal(reopen.sell, pairBefore.sell, 'pair preference (sell) is preserved across close/open');
    assert.equal(reopen.buy, pairBefore.buy, 'pair preference (buy) is preserved across close/open');

    // 后台行情/挂单同步落地后仍必须为空（证明不是「还没跑完」的假绿）
    await new Promise((r) => setTimeout(r, 450));
    const settled = await cdp.evalJs(`(() => ({
      amount: document.getElementById('limit-amount-in').value,
      rate: document.getElementById('limit-target-rate').value,
      liveMarketRate: window.__TEST_HOOKS__.state.limit.liveMarketRate
    }))()`);
    assert.equal(settled.amount, '', 'amount stays empty after background sync settles');
    assert.equal(settled.rate, '', `target price stays empty after background sync settles (live rate: ${settled.liveMarketRate})`);

    // 8. 终态订单不可撤：按钮照常渲染（零布局跳动），点击零 RPC、零签名、只提示已结束
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      st.limit.ordersTab = 'active';
      st.limit.ordersActive = ${JSON.stringify(ACTIVE_ORDERS)};
      st.limit.cancellingOrderId = '';
      window.__TEST_HOOKS__.ui.renderLimitOrderView();
      return true;
    })()`);
    await cdp.waitFor(`Boolean(document.querySelector('#limit-orders-list [data-action="cancel-limit-order"][data-order-id="order-terminal-e2e"]'))`, 4000, 'terminal order row rendered with its cancel button');
    const cardsBefore = await cdp.evalJs(`document.querySelectorAll('#limit-orders-list .limit-order-card-item').length`);
    assert.equal(cardsBefore, 2, 'both injected orders are rendered');

    const rpcBeforeBlocked = rpcCount;
    await cdp.clickReal('#limit-orders-list [data-action="cancel-limit-order"][data-order-id="order-terminal-e2e"]');
    await new Promise((r) => setTimeout(r, 400));
    const blocked = await cdp.evalJs(`(() => ({
      toast: (document.getElementById('toast') || {}).textContent || '',
      cancelling: window.__TEST_HOOKS__.state.limit.cancellingOrderId,
      cards: document.querySelectorAll('#limit-orders-list .limit-order-card-item').length,
      cancelStillMounted: Boolean(document.querySelector('#limit-orders-list [data-action="cancel-limit-order"][data-order-id="order-terminal-e2e"]')),
      previewOpened: Boolean(document.querySelector('[data-testid="tx-preview-modal"]'))
    }))()`);
    assert.equal(rpcCount, rpcBeforeBlocked, `terminal order cancel must not hit the network (${rpcBeforeBlocked} -> ${rpcCount})`);
    assert.equal(blocked.previewOpened, false, 'terminal order cancel never opens the tx confirmation sheet');
    assert.match(blocked.toast, /已结束|无法撤销/, `terminal order cancel shows the closed-order toast (got "${blocked.toast}")`);
    assert.equal(blocked.cancelling, '', 'blocked cancel never enters the cancelling state');
    assert.equal(blocked.cards, 2, 'blocked click keeps the rows mounted (zero layout jump)');
    assert.equal(blocked.cancelStillMounted, true, 'blocked click keeps the button (availability is data-driven)');

    // 9. 正向对照：同一计数器在点「刷新」时必须增长（证明第 8 步的 0 请求不是计数器失灵）
    const rpcBeforeRefresh = rpcCount;
    await cdp.clickReal('#btn-refresh-limit-orders');
    await cdp.waitFor(`(() => !document.getElementById('btn-refresh-limit-orders')?.disabled)()`, 8000, 'refresh restored after control click');
    assert.ok(rpcCount > rpcBeforeRefresh, `refresh must reach the network (${rpcBeforeRefresh} -> ${rpcCount})`);

    // 10. 375px 零水平溢出（布局未变）
    const overflow = await cdp.evalJs(`(() => {
      const panel = document.getElementById('swap-limit-panel');
      const sellBtn = document.getElementById('limit-sell-token-btn');
      return {
        scroll: panel.scrollWidth,
        client: panel.clientWidth,
        btnScroll: sellBtn.scrollWidth,
        btnClient: sellBtn.clientWidth
      };
    })()`);
    assert.ok(overflow.scroll <= overflow.client + 1, `limit panel must not overflow (${overflow.scroll} > ${overflow.client})`);
    assert.ok(overflow.btnScroll <= overflow.btnClient + 1, `token button must not overflow (${overflow.btnScroll} > ${overflow.btnClient})`);

    const htmlFinal = await cdp.evalJs('window.__e2e96Html.length');
    assert.equal(htmlFinal, 0, 'no innerHTML writes inside the limit panel for the whole flow');

    assert.deepEqual(pageErrors, [], `page must not throw: ${pageErrors.join(' | ')}`);
  });
});
