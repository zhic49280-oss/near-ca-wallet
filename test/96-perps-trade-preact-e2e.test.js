'use strict';

/**
 * E2E · 永续交易面板的 Preact 独占渲染与红线行为（真实 Chrome 375×812，CDP）。
 *
 * 覆盖：
 * 1. `#perp-trade-panel` / `#sheet-perp-tpsl` 的 innerHTML 写入 0 次（渲染只来自 Preact）；
 *    票面关键节点各只有一份（没有旧分片的第二份 DOM）。
 * 2. 关键尺寸用 computed style 钉住（按钮高、元信息格高、票面列宽、尺寸区高度），避免迁移改变布局。
 * 3. 切币清空金额（AGENTS §4 表单双清）。
 * 4. 金额不足/未填时点下单：本地拦截给出可见原因，且不产生任何 /exchange 请求。
 * 5. 切英文后票面与 TP/SL 弹窗文案跟随，切回中文复原。
 * 6. 持仓 TP/SL 弹窗：合约/强平价文本与输入草稿都由 state 驱动，旧层不再写这两个节点或 input.value。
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
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null;
}

function startDistServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (reqPath === '/__e2e_trade_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e trade blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e-trade-'));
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
    const timer = setTimeout(() => reject(new Error('Timed out waiting for DevTools WS URL')), 15000);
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
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  }
  function on(method, fn) {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
  }
  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception && (res.exceptionDetails.exception.description || res.exceptionDetails.exception.value);
      throw new Error(`Page JS Exception: ${desc || res.exceptionDetails.text}`);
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
  async function waitFor(predicateJs, timeoutMs = 6000, label = 'condition') {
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
  function close() { try { ws.close(); } catch (_) {} }
  return { send, on, evalJs, clickReal, typeReal, waitFor, close };
}

function buildMockPerpMetaAndAssetCtxs() {
  const names = ['BTC', 'ETH', 'SOL', 'HYPE', 'DOGE', 'PEPE', 'WIF', 'SUI', 'NEAR', 'AVAX'];
  const universe = names.map((name, i) => ({ name, szDecimals: 4, maxLeverage: i < 3 ? 50 : 20, onlyIsolated: false }));
  const ctxs = names.map((_, i) => {
    const px = i === 0 ? 95000 : i === 1 ? 3400 : Math.max(0.5, 120 - i * 2.1);
    return {
      funding: '0.0000125',
      openInterest: '100000',
      prevDayPx: String((px * 0.98).toFixed(4)),
      dayNtlVlm: '50000000',
      premium: '0.0001',
      oraclePx: String(px),
      markPx: String(px),
      midPx: String(px)
    };
  });
  return [{ universe }, ctxs];
}

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('E2E · Preact 独占永续交易面板', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  const pageErrors = [];
  const exchangeRequests = [];

  test.before(async () => {
    const srv = await startDistServer();
    server = srv.server;
    baseUrl = srv.baseUrl;
    browser = await launchBrowser(browserBin);
    cdp = createCdpClient(browser.pageWsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });

    cdp.on('Network.requestWillBeSent', (ev) => {
      const url = (ev.request && ev.request.url) || '';
      if (url.includes('/exchange')) exchangeRequests.push(url);
    });

    const mockMeta = buildMockPerpMetaAndAssetCtxs();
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
      if (url.includes('api.hyperliquid.xyz/info')) {
        let parsed = {};
        try { parsed = JSON.parse(request.postData || '{}'); } catch (_) {}
        if (parsed.type === 'metaAndAssetCtxs') bodyObj = mockMeta;
        else if (parsed.type === 'perpDexs') bodyObj = [null];
        else if (parsed.type === 'l2Book') bodyObj = { coin: parsed.coin || 'BTC', time: Date.now(), levels: [[{ px: '94990', sz: '1.5', n: 1 }], [{ px: '95010', sz: '1.2', n: 1 }]] };
        else if (parsed.type === 'candleSnapshot') bodyObj = [];
        else if (parsed.type === 'clearinghouseState') {
          // 背景刷新（4.5s 轮询 / WS 兜底）会重建账户：这里固定返回一个 BTC 持仓，
          // 避免被测断言被后台刷新清空（与真实用户的持仓一致）。
          bodyObj = {
            marginSummary: { accountValue: '100', totalMarginUsed: '10' },
            withdrawable: '90',
            assetPositions: [{
              type: 'oneWay',
              position: {
                coin: 'BTC',
                szi: '0.1',
                entryPx: '94000',
                positionValue: '9500',
                unrealizedPnl: '10',
                liquidationPx: '88000',
                marginUsed: '475',
                leverage: { type: 'isolated', value: 20 }
              }
            }]
          };
        }
        else if (parsed.type === 'openOrders' || parsed.type === 'userFills') bodyObj = [];
      } else {
        let rpc = {};
        try { rpc = JSON.parse(request.postData || '{}'); } catch (_) {}
        bodyObj = { jsonrpc: '2.0', id: rpc.id || 1, result: {} };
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e_trade_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e trade blank'`, 10000, 'blank device page');
    await cdp.evalJs(`(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('near_ca_vault_dev', '1'); return true; })()`);
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(`Boolean(window.NearCAState) && Boolean(document.querySelector('#app-root'))`, 15000, 'app boot');
    await cdp.waitFor(`Boolean(document.querySelector('#onboard-choice-panel [data-i18n="onboard.importBtn"]'))`, 12000, 'onboarding ready');

    // 原型级 innerHTML 探针：只记录落在票面/TP-SL 弹窗子树内的写入（含容器自身），
    // 进入交易页前就装好，任何时机的旧层重建 DOM 都会留痕。
    await cdp.evalJs(`(() => {
      window.__e2eTradeHtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) {
          const host = this;
          // 只盯「票面列」与「TP/SL 弹窗」：图表 canvas/SVG 与币种图标本来就是 Preact 内部按需写 innerHTML 的挂载点。
          const inTicket = Boolean(host && typeof host.closest === 'function' && host.closest('.perp-okx-ticket-col'));
          const inTpslSheet = Boolean(host && typeof host.closest === 'function' && host.closest('#sheet-perp-tpsl'));
          const hit = inTicket || inTpslSheet || (host && (host.id === 'sheet-perp-tpsl' || host.id === 'perp-trade-panel'));
          if (hit) window.__e2eTradeHtmlWrites.push(String((host && host.id) || 'inner') + ':' + String(v).slice(0, 40));
          desc.set.call(this, v);
        }
      });
      return true;
    })()`);

    await cdp.waitFor(`Boolean(document.querySelector('#onboard-choice-panel [data-i18n="onboard.importBtn"]'))`, 10000, 'onboarding choice panel');
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 5000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E Trade');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 12000, 'home view visible');
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 3`, 12000, 'perp overview rows');
  });

  test.after(() => {
    if (cdp) cdp.close();
    if (browser && browser.proc) { try { browser.proc.kill('SIGKILL'); } catch (_) {} }
    if (server) { try { server.close(); } catch (_) {} }
    if (browser && browser.userDataDir) { try { fs.rmSync(browser.userDataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch (_) {} }
  });

  test('面板由 Preact 独占：innerHTML 零写入、关键节点唯一、尺寸不变', async () => {
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`Boolean(document.getElementById('perp-margin-input'))`, 10000, 'ticket mounted');

    // 触发多种重绘路径：切币、切语言、刷新行情
    await cdp.evalJs(`(() => { window.selectPerpMarket && window.selectPerpMarket('ETH'); return true; })()`);
    await cdp.waitFor(`(window.getState ? window.getState() : window.NearCAState).perp.selectedCoin === 'ETH'`, 6000, 'coin switched');
    await cdp.evalJs(`(() => { (window.NearCAState.setLanguage || window.NearCAState.applyLanguage).call(window.NearCAState, 'en'); return true; })()`);
    await new Promise((r) => setTimeout(r, 300));
    await cdp.evalJs(`(() => { (window.NearCAState.setLanguage || window.NearCAState.applyLanguage).call(window.NearCAState, 'zh'); return true; })()`);
    await cdp.evalJs(`(() => { window.refreshPerpDataAsync && window.refreshPerpDataAsync(true); return true; })()`);
    await new Promise((r) => setTimeout(r, 500));

    const writes = await cdp.evalJs(`window.__e2eTradeHtmlWrites || []`);
    assert.deepEqual(writes, [], `票面/TP-SL 弹窗容器不应被旧分片写 innerHTML，实际：${JSON.stringify(writes)}`);

    const uniqueness = await cdp.evalJs(`(() => ({
      marginInputs: document.querySelectorAll('#perp-trade-panel #perp-margin-input').length,
      longButtons: document.querySelectorAll('#perp-trade-panel #btn-perp-submit-long').length,
      tpslPair: document.querySelectorAll('#sheet-perp-tpsl #perp-tpsl-sheet-pair').length,
      tpslSave: document.querySelectorAll('#sheet-perp-tpsl #btn-perp-tpsl-save').length,
      tradeRows: document.querySelectorAll('#perp-trade-panel').length
    }))()`);
    assert.deepEqual(uniqueness, { marginInputs: 1, longButtons: 1, tpslPair: 1, tpslSave: 1, tradeRows: 1 });

    // 关键尺寸（迁移前基线）：按钮 44px 高、元信息格 30px、按钮区 94px、票面列 169.28px 宽。
    const box = await cdp.evalJs(`(() => {
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { h: Math.round(r.height * 100) / 100, w: Math.round(r.width * 100) / 100, br: cs.borderRadius, fs: cs.fontSize };
      };
      return {
        longBtn: rect('#btn-perp-submit-long'),
        metaCell: rect('.perp-okx-meta-cell'),
        dualActions: rect('.perp-okx-dual-actions'),
        ticketCol: rect('.perp-okx-ticket-col')
      };
    })()`);
    assert.equal(box.longBtn.h, 44, '双色下单按钮高度');
    assert.equal(box.longBtn.br, '999px', '按钮圆角');
    assert.equal(box.metaCell.h, 30, '名义/数量/强平/手续费格高度');
    assert.equal(box.dualActions.h, 94, '下单按钮区高度');
    assert.equal(box.ticketCol.w, 169.28, '375px 下票面列宽');
    assert.equal(box.ticketCol.fs, '14px');
  });

  test('切币清空金额；金额不足点击只本地拦截且不发 /exchange', async () => {
    await cdp.typeReal('#perp-margin-input', '250');
    const before = await cdp.evalJs(`({
      dom: document.getElementById('perp-margin-input').value,
      state: (window.getState ? window.getState() : window.NearCAState).perp.marginInput
    })`);
    assert.deepEqual(before, { dom: '250', state: '250' });

    await cdp.evalJs(`(() => { window.selectPerpMarket('BTC'); return true; })()`);
    await cdp.waitFor(`(window.getState ? window.getState() : window.NearCAState).perp.selectedCoin === 'BTC'`, 6000, 'back to BTC');
    const after = await cdp.evalJs(`({
      dom: document.getElementById('perp-margin-input').value,
      state: (window.getState ? window.getState() : window.NearCAState).perp.marginInput
    })`);
    assert.deepEqual(after, { dom: '', state: '' }, '切币必须同时清空 state 与 DOM 金额');

    const exchangeBefore = exchangeRequests.length;
    await cdp.evalJs(`(() => {
      const st = window.getState ? window.getState() : window.NearCAState;
      st.perp.account = Object.assign({}, st.perp.account, { availableMargin: 0 });
      st.perp.marginInput = '';
      return true;
    })()`);
    await cdp.clickReal('#btn-perp-submit-long');
    await cdp.waitFor(`(() => {
      const el = document.getElementById('toast');
      return Boolean(el && el.classList.contains('show') && (el.textContent || '').trim().length > 0);
    })()`, 5000, 'blocked toast');
    const blocked = await cdp.evalJs(`(() => {
      const st = window.getState ? window.getState() : window.NearCAState;
      const node = document.getElementById('toast');
      const btn = document.getElementById('btn-perp-submit-long');
      return { toast: ((node && node.textContent) || '').trim(), submitting: Boolean(st.perp.submitting), btnText: btn.textContent };
    })()`);
    assert.match(blocked.toast, /请输入开仓金额或数量|Enter an order amount or size/);
    assert.equal(blocked.submitting, false, '被本地拦截时不得进入提交态');
    assert.equal(exchangeRequests.length, exchangeBefore, '本地拦截不得发任何 /exchange 请求');
  });

  test('切英文后票面与 TP/SL 弹窗文案跟随；持仓 TP/SL 由 state 驱动', async () => {
    await cdp.evalJs(`(() => {
      const st = window.getState ? window.getState() : window.NearCAState;
      st.perp.account = Object.assign({}, st.perp.account, {
        positions: [{ coin: 'BTC', szi: '0.1', isLong: true, entryPx: 94000, liquidationPx: 88000, leverageValue: 20, tpTriggerPx: '98000', slTriggerPx: '90000' }],
        openOrders: []
      });
      st.emitStateTopic && st.emitStateTopic('perp');
      window.openPerpPositionTpSlSheet && window.openPerpPositionTpSlSheet('BTC');
      return true;
    })()`);
    await cdp.waitFor(`document.getElementById('sheet-perp-tpsl')?.classList.contains('open')`, 6000, 'tpsl sheet open');
    await cdp.waitFor(`document.getElementById('perp-tpsl-sheet-pair').textContent !== '--'
      && document.getElementById('perp-tpsl-sheet-liq').textContent !== '--'`, 6000, 'tpsl header rendered from state');
    const zh = await cdp.evalJs(`(() => ({
      pair: document.getElementById('perp-tpsl-sheet-pair').textContent,
      liq: document.getElementById('perp-tpsl-sheet-liq').textContent,
      tp: document.getElementById('perp-pos-tp-input').value,
      sl: document.getElementById('perp-pos-sl-input').value,
      saveBtn: document.getElementById('btn-perp-tpsl-save').textContent
    }))()`);
    assert.equal(zh.pair, 'BTC-USDC · 多 20x');
    assert.equal(zh.liq, '$88,000', '强平价按既有 formatPerpPx 口径渲染');
    assert.equal(zh.tp, '98000', '草稿由 state 渲染进输入框');
    assert.equal(zh.sl, '90000');
    assert.equal(zh.saveBtn, '确认提交止盈止损');

    // 输入走 state（不再由旧层写 input.value）
    await cdp.typeReal('#perp-pos-tp-input', '99000');
    await cdp.waitFor(`(window.getState ? window.getState() : window.NearCAState).perp.tpDraft === '99000'`, 4000, 'draft in state');
    const afterType = await cdp.evalJs(`({
      dom: document.getElementById('perp-pos-tp-input').value,
      draft: (window.getState ? window.getState() : window.NearCAState).perp.tpDraft
    })`);
    assert.deepEqual(afterType, { dom: '99000', draft: '99000' });

    await cdp.evalJs(`(() => { (window.NearCAState.setLanguage || window.NearCAState.applyLanguage).call(window.NearCAState, 'en'); return true; })()`);
    await cdp.waitFor(`document.getElementById('btn-perp-tpsl-save').textContent.includes('Save')`, 5000, 'en save label');
    const en = await cdp.evalJs(`(() => ({
      pair: document.getElementById('perp-tpsl-sheet-pair').textContent,
      saveBtn: document.getElementById('btn-perp-tpsl-save').textContent,
      longBtn: document.getElementById('btn-perp-submit-long').textContent,
      sizeLabel: document.getElementById('perp-meta-size-label').textContent,
      tpLabel: document.querySelector('#sheet-perp-tpsl [data-i18n="perp.tpPlaceholder"]').textContent
    }))()`);
    assert.equal(en.pair, 'BTC-USDC · Long 20x');
    assert.equal(en.saveBtn, 'Save TP / SL');
    assert.equal(en.longBtn, 'Buy Long');
    assert.equal(en.sizeLabel, 'Size');
    assert.equal(en.tpLabel, 'Take Profit px');
    assert.equal(exchangeRequests.length, 0, '打开/编辑 TP/SL 不得触发交易所请求');

    await cdp.evalJs(`(() => { (window.NearCAState.setLanguage || window.NearCAState.applyLanguage).call(window.NearCAState, 'zh'); window.closeAllSheets && window.closeAllSheets(); return true; })()`);
    await cdp.waitFor(`document.getElementById('btn-perp-submit-long').textContent.includes('做多')`, 5000, 'zh restored');
    const closed = await cdp.evalJs(`({ open: document.getElementById('sheet-perp-tpsl').classList.contains('open') })`);
    assert.equal(closed.open, false, '关闭弹窗后不再显示');

    // 关闭后再打开：草稿必须回到仓位真实值，不残留上一次未提交的输入（AGENTS §4 表单生命周期）
    await cdp.evalJs(`(() => { window.openPerpPositionTpSlSheet && window.openPerpPositionTpSlSheet('BTC'); return true; })()`);
    await cdp.waitFor(`document.getElementById('sheet-perp-tpsl')?.classList.contains('open')`, 6000, 'tpsl sheet reopened');
    const reopened = await cdp.evalJs(`({
      pair: document.getElementById('perp-tpsl-sheet-pair').textContent,
      tp: document.getElementById('perp-pos-tp-input').value,
      draft: (window.getState ? window.getState() : window.NearCAState).perp.tpDraft
    })`);
    assert.deepEqual(reopened, { pair: 'BTC-USDC · 多 20x', tp: '98000', draft: '98000' }, '重新打开必须按仓位刷新草稿，不残留 99000');
  });

  test('全程零未捕获异常', () => {
    assert.deepEqual(pageErrors, []);
  });
});
