'use strict';

/**
 * E2E 28 · 合约 K 线容器/十字线信息栏的 Preact 独占渲染（真实浏览器 375x812，CDP）。
 *
 * 覆盖红线：
 * 1. `#perp-chart-svg` 里只有一个 `canvas.perp-chart-canvas`（旧分片不再插入第二份图表容器/SVG 副本），
 *    且容器尺寸非零并与其定位父容器 `.perp-chart-canvas-wrap` 完全同框（布局零变化）。
 * 2. 画布真的画出了像素（Preact 只给容器，命令式落笔没有丢）。
 * 3. 真实触摸点蜡烛 → 十字线信息栏由 Preact 渲染（10 行、dock 方向、data-selected-idx）。
 * 4. 375px 下零水平溢出；切换周期后仍然只有一个画布容器。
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
      if (reqPath === '/__e2e28_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e28 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e28-'));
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

function mockCandles(count = 40) {
  const now = Date.now();
  return Array.from({ length: count }, (_, i) => {
    const base = 95000 + (i % 7) * 55;
    return {
      t: now - (count - i) * 900000,
      o: String(base),
      h: String(base + 130),
      l: String(base - 90),
      c: String(base + (i % 2 === 0 ? 70 : -45)),
      v: String(110 + i * 3)
    };
  });
}

function buildMockPerpMetaAndAssetCtxs() {
  const names = ['BTC', 'ETH', 'SOL', 'HYPE', 'DOGE', 'PEPE', 'WIF', 'SUI', 'NEAR', 'AVAX',
    'LINK', 'ARB', 'OP', 'APT', 'SEI', 'TIA', 'INJ', 'RNDR', 'FET', 'TAO'];
  const universe = names.map((name, i) => ({ name, szDecimals: i < 2 ? 4 : 2, maxLeverage: i < 3 ? 50 : 20, onlyIsolated: false }));
  const ctxs = names.map((_, i) => {
    const px = i === 0 ? 95000 : i === 1 ? 3400 : Math.max(0.5, 120 - i * 2.1);
    return {
      funding: '0.0000125',
      openInterest: String(100000 + i * 1000),
      prevDayPx: String((px * 0.98).toFixed(4)),
      dayNtlVlm: String(50000000 - i * 800000),
      premium: '0.0001',
      oraclePx: String(px),
      markPx: String(px),
      midPx: String(px)
    };
  });
  return [{ universe }, ctxs];
}

function buildMockL2Book(coin) {
  const base = coin === 'BTC' ? 95000 : 10;
  return {
    coin,
    time: Date.now(),
    levels: [
      Array.from({ length: 8 }, (_, i) => ({ px: String((base - (i + 1) * 0.1).toFixed(2)), sz: '10.5', n: 2 })),
      Array.from({ length: 8 }, (_, i) => ({ px: String((base + (i + 1) * 0.1).toFixed(2)), sz: '9.8', n: 2 }))
    ]
  };
}

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('E2E 28 · Preact 独占 K 线容器与十字线信息栏', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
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
    const mockMeta = buildMockPerpMetaAndAssetCtxs();
    const candles = mockCandles(40);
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
        else if (parsed.type === 'l2Book') bodyObj = buildMockL2Book(parsed.coin || 'BTC');
        else if (parsed.type === 'candleSnapshot') bodyObj = candles;
        else if (parsed.type === 'clearinghouseState') bodyObj = { marginSummary: { accountValue: '100', totalMarginUsed: '0' }, withdrawable: '100', assetPositions: [] };
        else if (parsed.type === 'openOrders' || parsed.type === 'userFills') bodyObj = [];
      } else if (request.postData && request.postData.includes('"jsonrpc"')) {
        let rpcReq = {};
        try { rpcReq = JSON.parse(request.postData || '{}'); } catch (_) {}
        if (rpcReq.method === 'query' && rpcReq.params?.request_type === 'view_account') {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: { amount: '0', locked: '0', storage_usage: 0 } };
        } else if (rpcReq.method === 'query' && rpcReq.params?.request_type === 'view_access_key_list') {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: { keys: [] } };
        } else {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: {} };
        }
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

    // 干净设备：先落到同源空白页清空存储，再带 dev 开关启动（避免旧 vault 把 onboarding 顶掉）。
    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e28_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e28 blank'`, 8000, 'blank device page');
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

  test('E2E 28: K 线容器/HUD 由 Preact 独占渲染，点蜡烛出十字线，零水平溢出且无第二份容器', async () => {
    // 1. 导入助记词建钱包（真实 onboarding 点击）
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E Chart28');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    // 2. 进合约交易页（行情列表 → 点第一行）
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 10`, 8000, 'perp overview rows');

    // 记录 #perp-chart-svg 上的 innerHTML 写入：旧分片「自建画布容器」必然先写 innerHTML（'' 或 SVG 字符串），
    // 一次都不出现即证明容器只可能来自 Preact 渲染。
    await cdp.evalJs(`(() => {
      const host = document.getElementById('perp-chart-svg');
      window.__e2e28HtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(host, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { window.__e2e28HtmlWrites.push(String(v).slice(0, 40)); desc.set.call(this, v); }
      });
      return true;
    })()`);

    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`(() => {
      const el = document.getElementById('perp-chart-svg');
      return Boolean(el && el.querySelector('canvas.perp-chart-canvas') && Number(el.dataset.candleCount || 0) >= 10);
    })()`, 8000, 'perp candles rendered');

    // 3. 容器唯一：Preact 渲染的 canvas 是 #perp-chart-svg 的唯一子节点（旧分片不再插第二份容器/SVG）
    const container = await cdp.evalJs(`(() => {
      const host = document.getElementById('perp-chart-svg');
      if (!host) return { error: 'missing host' };
      const wrap = document.querySelector('.perp-chart-canvas-wrap');
      const cv = host.querySelector('canvas.perp-chart-canvas');
      const hostRect = host.getBoundingClientRect();
      const wrapRect = wrap ? wrap.getBoundingClientRect() : null;
      return {
        childCount: host.children.length,
        canvasCount: host.querySelectorAll('canvas').length,
        canvasClassCount: host.querySelectorAll('canvas.perp-chart-canvas').length,
        svgCount: host.querySelectorAll('svg').length,
        wrapCanvasCount: document.querySelectorAll('.perp-chart-canvas-wrap canvas.perp-chart-canvas').length,
        absoluteCanvasCount: document.querySelectorAll('canvas.perp-chart-canvas').length,
        hostW: hostRect.width,
        hostH: hostRect.height,
        wrapW: wrapRect ? wrapRect.width : 0,
        wrapH: wrapRect ? wrapRect.height : 0,
        canvasStyle: cv ? cv.getAttribute('style') : '',
        canvasCssW: cv ? cv.getBoundingClientRect().width : 0,
        canvasCssH: cv ? cv.getBoundingClientRect().height : 0,
        bitmapW: cv ? cv.width : 0,
        bitmapH: cv ? cv.height : 0
      };
    })()`);
    assert.equal(container.error, undefined, 'chart host must exist');
    assert.equal(container.childCount, 1, `#perp-chart-svg must hold exactly one chart child (got ${container.childCount})`);
    assert.equal(container.canvasCount, 1, 'exactly one canvas in the chart host');
    assert.equal(container.canvasClassCount, 1, 'exactly one .perp-chart-canvas in the chart host');
    assert.equal(container.svgCount, 0, 'no legacy SVG chart copy inside the canvas-mode host');
    assert.equal(container.wrapCanvasCount, 1, 'exactly one chart canvas inside .perp-chart-canvas-wrap');
    assert.equal(container.absoluteCanvasCount, 1, 'document must contain exactly one .perp-chart-canvas');
    assert.ok(container.hostW > 100 && container.hostH > 60, `chart host must have non-zero size (${container.hostW}x${container.hostH})`);
    // 布局零变化：容器与其定位父容器完全同框（360:216 比例来自 style.css，未被 Preact 改写）
    assert.ok(Math.abs(container.hostW - container.wrapW) <= 1, `chart width must match wrapper (${container.hostW} vs ${container.wrapW})`);
    assert.ok(Math.abs(container.hostH - container.wrapH) <= 1, `chart height must match wrapper (${container.hostH} vs ${container.wrapH})`);
    assert.ok(Math.abs(container.hostW / container.hostH - 360 / 216) < 0.02, 'chart keeps 360:216 aspect ratio');
    assert.ok(Math.abs(container.canvasCssW - container.hostW) <= 1 && Math.abs(container.canvasCssH - container.hostH) <= 1,
      'Preact-rendered canvas must fill the host exactly (100%x100%)');
    assert.equal(container.canvasStyle, 'width: 100%; height: 100%; display: block;', 'canvas inline style must stay identical');
    assert.ok(container.bitmapW >= 240 && container.bitmapH >= 120, 'canvas must have a DPR-scaled bitmap backing store');

    // 4. 命令式落笔真的画进 Preact 容器：抽样统计非透明像素
    const painted = await cdp.evalJs(`(() => {
      const cv = document.querySelector('#perp-chart-svg canvas.perp-chart-canvas');
      if (!cv) return { error: 'missing canvas' };
      const ctx = cv.getContext('2d');
      const w = Math.min(cv.width, 600);
      const h = Math.min(cv.height, 400);
      const data = ctx.getImageData(0, 0, w, h).data;
      let opaque = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) opaque += 1;
      return { opaque, sampled: w * h };
    })()`);
    assert.equal(painted.error, undefined, 'chart canvas must be readable');
    assert.ok(painted.opaque > 500, `chart canvas must contain real candles/grid pixels (opaque=${painted.opaque})`);

    // 5. 真实触摸点蜡烛 → 十字线画布状态 + Preact HUD 详情
    const chartRect = await cdp.evalJs(`(() => {
      const r = document.getElementById('perp-chart-svg').getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`);
    const tapX = Math.round(chartRect.left + chartRect.width * 0.5);
    const tapY = Math.round(chartRect.top + chartRect.height * 0.5);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tapX, y: tapY, id: 1 }] });
    await new Promise((r) => setTimeout(r, 40));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await cdp.waitFor(`(() => {
      const host = document.getElementById('perp-chart-svg');
      const det = document.getElementById('perp-candle-detail');
      return Boolean(host && host.dataset.selectedIdx !== '' && det && !det.classList.contains('hidden') && det.classList.contains('is-inspecting'));
    })()`, 4000, 'crosshair + HUD visible after touch tap');

    const hud = await cdp.evalJs(`(() => {
      const det = document.getElementById('perp-candle-detail');
      const el = det.querySelector('.perp-okx-hud-float');
      const host = document.getElementById('perp-chart-svg');
      return {
        hasFloat: Boolean(el),
        dockClass: el ? el.className : '',
        rows: det.querySelectorAll('.perp-okx-hud-row').length,
        labels: Array.from(det.querySelectorAll('.perp-okx-hud-lbl')).map((n) => n.textContent.trim()),
        values: Array.from(det.querySelectorAll('.perp-okx-hud-val')).map((n) => n.textContent.trim()),
        selectedIdx: host.dataset.selectedIdx,
        candleCount: host.dataset.candleCount,
        // HUD 是绝对定位浮层，不应撑开布局：父容器尺寸必须与画布区一致
        detRectW: det.getBoundingClientRect().width,
        hostRectW: host.getBoundingClientRect().width
      };
    })()`);
    assert.equal(hud.hasFloat, true, 'Preact must render .perp-okx-hud-float inside #perp-candle-detail');
    assert.match(hud.dockClass, /perp-okx-hud-float is-dock-(left|right)/, 'HUD keeps its dock class contract');
    assert.equal(hud.rows, 10, 'HUD must keep the 10 OKX rows');
    assert.deepEqual(hud.labels, ['时间', '开盘', '最高', '最低', '收盘', '涨跌额', '涨跌幅', '振幅', '成交量', '成交额'], 'HUD label order unchanged');
    assert.ok(hud.values.every((v) => v.length > 0), 'HUD values must be filled (no empty cells)');
    assert.ok(hud.selectedIdx !== '', 'canvas dataset must record the inspected candle index');
    assert.ok(Number(hud.candleCount) >= 10, 'canvas dataset must record the visible candle count');
    assert.ok(Math.abs(hud.detRectW - hud.hostRectW) <= 1, 'HUD wrapper must overlay the chart without changing layout');

    // 6. 375px 零水平溢出
    const noOverflow = await cdp.evalJs(`document.documentElement.scrollWidth <= 375`);
    assert.equal(noOverflow, true, 'Perps chart view must have zero horizontal overflow');

    // 7. 换周期（强制重绘 + Preact 重渲染）后仍只有一个画布容器，且画布继续有像素
    const pills = await cdp.evalJs(`document.querySelectorAll('#perp-interval-pills [data-iv]').length`);
    assert.ok(pills >= 3, 'interval pills must exist');
    await cdp.clickReal('#perp-interval-pills [data-iv]');
    await cdp.waitFor(`(() => {
      const host = document.getElementById('perp-chart-svg');
      return Boolean(host && host.querySelectorAll('canvas.perp-chart-canvas').length === 1 && Number(host.dataset.candleCount || 0) >= 10);
    })()`, 6000, 'chart re-rendered after interval switch');
    const afterSwitch = await cdp.evalJs(`(() => {
      const host = document.getElementById('perp-chart-svg');
      return {
        children: host.children.length,
        canvases: document.querySelectorAll('canvas.perp-chart-canvas').length,
        svgs: host.querySelectorAll('svg').length,
        selectedCleared: (host.dataset.selectedIdx || '') === ''
      };
    })()`);
    assert.equal(afterSwitch.children, 1, 'still exactly one chart child after interval switch');
    assert.equal(afterSwitch.canvases, 1, 'still exactly one chart canvas after interval switch');
    assert.equal(afterSwitch.svgs, 0, 'no SVG chart copy appears after interval switch');
    assert.equal(afterSwitch.selectedCleared, true, 'crosshair selection resets with the interval (no cross-coin leftovers)');

    const htmlWrites = await cdp.evalJs(`window.__e2e28HtmlWrites || []`);
    assert.deepEqual(htmlWrites, [], `legacy shard must not write #perp-chart-svg innerHTML (got ${JSON.stringify(htmlWrites)})`);

    assert.deepEqual(pageErrors, [], `no uncaught page errors: ${pageErrors.join(' | ')}`);

    // 清理：回到行情页
    await cdp.clickReal('#btn-perp-back');
  });
});
