'use strict';

/**
 * E2E 39 · DApp 浏览器面板由 Preact 独占渲染（真实 375x812 浏览器 + CDP）。
 *
 * 覆盖红线（对应 235-dapp-browser.part.js 的渲染搬迁）：
 * 1. 地址栏 / 过滤条 / 书签列表 / 连接清单 / 审批弹窗内容全部来自 Preact 面板：真实页面里
 *    `#app-root` 内才有 sheet 与地址栏，`#dapp-catalog-list` 渲染出 `.dapp-catalog-card`，
 *    连接清单渲染出 `.dapp-connected-row`；
 * 2. 旧分片零内容写入：`#dapp-connected-section` / `#dapp-filter-bar` / `#dapp-catalog-list` /
 *    `#dapp-approve-body` 的 `innerHTML` 写入次数恒为 0（不再拼字符串、也不双渲染），
 *    旧兜底类 `.dapp-connected-item` 在 DOM 里不存在；
 * 3. 审批弹窗内容（来源 / 网络 / 方法 / 账户 / 风险横幅 / 摘要 / 确认与拒绝按钮）由面板渲染，
 *    点击面板按钮拒绝后请求以 errorJson 结束且没有任何签名结果；
 * 4. 切语言后面板文案跟随（过滤条 → All），仍是同一棵子树；
 * 5. 375px 无横向溢出、无未捕获页面异常。
 *
 * 签名路径本身由 test/38-dapp-signing-gate.test.js 证明（本文件不碰签名实现）。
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
const CATALOG_ORIGIN = 'https://app.rhea.finance';
const NAMED_ACCOUNT = 'e2e39.near';
const PANEL_HOSTS = ['dapp-connected-section', 'dapp-filter-bar', 'dapp-catalog-list', 'dapp-approve-body'];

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
      if (reqPath === '/__e2e39_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e39 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e39-'));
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

test.describe('E2E 39 · DApp 浏览器面板 Preact 独占渲染', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  const pageErrors = [];

  const panelWritesExpr = `(window.__e2e39HtmlWrites || []).filter((h) => ${JSON.stringify(PANEL_HOSTS)}.includes(h))`;

  test.before(async () => {
    const srv = await startDistServer();
    server = srv.server;
    baseUrl = srv.baseUrl;
    browser = await launchBrowser(browserBin);
    cdp = createCdpClient(browser.pageWsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });

    // 链上/RPC 一律离线应答（本用例只验证 UI 归属，不验证链上数据）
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
      const bodyObj = /fastnear|kitwallet/i.test(url) ? { account_ids: [] } : {};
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e39_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e39 blank'`, 8000, 'blank device page');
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

  test('E2E 39: DApp 浏览器书签/连接/审批全部由 Preact 面板渲染，旧分片零 innerHTML', async () => {
    // 1. 真实 onboarding 建钱包，并补一个 .near 命名账户（免水合，注入脚本可断言）
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E DApp39');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    const walletInfo = await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      w.nearNamedAccount = ${JSON.stringify(NAMED_ACCOUNT)};
      return { evm: String(w.mpcEvmAddress || w.evmAddress || '') };
    })()`);
    assert.match(walletInfo.evm, /^0x[0-9a-fA-F]{40}$/, 'active wallet must expose its EVM address');

    // 2. 原生壳 stub + innerHTML 写入探针（只看 4 个面板挂载点）
    await cdp.evalJs(`(() => {
      const listeners = {};
      window.__e2e39Responses = [];
      window.__e2e39Opened = [];
      window.__e2e39HtmlWrites = [];
      window.Capacitor = window.Capacitor || {};
      window.Capacitor.Plugins = window.Capacitor.Plugins || {};
      window.Capacitor.Plugins.NativeDAppBrowser = {
        addListener: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); return { remove() {} }; },
        openUrl: async (opts) => { window.__e2e39Opened.push(opts); },
        setOverlayVisible: async () => {},
        emitProviderEvent: async () => {},
        sendResponse: async (res) => { window.__e2e39Responses.push(res); }
      };
      window.__e2e39Emit = (ev) => (listeners.bridgeMessage || []).forEach((fn) => fn(ev));
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { window.__e2e39HtmlWrites.push(String(this.id || this.className || this.tagName || '?')); desc.set.call(this, v); }
      });
      return true;
    })()`);

    // 3. Hub → DApp 浏览器：过滤条 + 书签列表由面板渲染
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.waitFor(`Boolean(document.getElementById('hub-dapp-browser-btn'))`, 4000, 'hub dapp entry');
    await cdp.clickReal('#hub-dapp-browser-btn');
    await cdp.waitFor(`document.getElementById('sheet-dapp-browser')?.classList.contains('open')`, 4000, 'dapp sheet open');
    await cdp.waitFor(`document.querySelectorAll('#dapp-catalog-list .dapp-catalog-card').length > 0`, 5000, 'preact catalog cards');

    const catalogState = await cdp.evalJs(`(() => ({
      shellInPreactRoot: Boolean(document.querySelector('#app-root #sheet-dapp-browser #dapp-url-input')),
      filters: Array.from(document.querySelectorAll('#dapp-filter-bar .filter-pill')).map((b) => (b.textContent || '').trim()),
      cards: document.querySelectorAll('#dapp-catalog-list .dapp-catalog-card').length,
      cardActions: Array.from(document.querySelectorAll('#dapp-catalog-list .dapp-catalog-card')).map((b) => b.getAttribute('data-action')),
      legacyItems: document.querySelectorAll('.dapp-connected-item').length,
      connectedHidden: document.getElementById('dapp-connected-section').classList.contains('hidden'),
      writes: ${panelWritesExpr},
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    }))()`);

    assert.equal(catalogState.shellInPreactRoot, true, 'DApp sheet + address bar must live inside the Preact #app-root');
    assert.deepEqual(catalogState.filters, ['全部', 'NEAR', 'EVM', 'Solana'], 'filter pills come from the Preact panel');
    assert.ok(catalogState.cards >= 1, `catalog must render at least one DApp card, got ${catalogState.cards}`);
    assert.ok(catalogState.cardActions.every((a) => a === 'launch-dapp'), 'catalog cards keep their launch action');
    assert.equal(catalogState.legacyItems, 0, 'legacy .dapp-connected-item markup must never appear');
    assert.equal(catalogState.connectedHidden, true, 'no connection yet → connected block stays hidden');
    assert.deepEqual(catalogState.writes, [], `235 must not write innerHTML on panel hosts, got ${JSON.stringify(catalogState.writes)}`);
    assert.equal(catalogState.overflow, 0, 'dapp browser sheet must not overflow 375px');

    // 4. 地址栏打开目录内 DApp：注入脚本只带已授权地址，sheet 关闭
    await cdp.typeReal('#dapp-url-input', CATALOG_ORIGIN);
    await cdp.clickReal('#btn-dapp-open');
    await cdp.waitFor(`(window.__e2e39Opened || []).length === 1`, 5000, 'native browser openUrl called');
    await cdp.waitFor(`!document.getElementById('sheet-dapp-browser')?.classList.contains('open')`, 3000, 'dapp sheet closed after launch');
    const injected = await cdp.evalJs(`String(window.__e2e39Opened[0].injectedScript || '')`);
    const injectedEvm = (injected.match(/"evmAddress":"([^"]*)"/) || [])[1] || '';
    assert.match(injectedEvm, /^0x[0-9a-fA-F]{40}$/, `authorized origin must receive a real EVM address, got "${injectedEvm}"`);
    assert.ok(injected.includes(`"nearAccountId":"${NAMED_ACCOUNT}"`), 'authorized origin receives the hydrated NEAR account');

    // 5. 重开面板：连接清单（书签面板 connected 模式）由 Preact 渲染
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.clickReal('#hub-dapp-browser-btn');
    await cdp.waitFor(`!document.getElementById('dapp-connected-section').classList.contains('hidden')`, 4000, 'connected block visible');
    await cdp.waitFor(`document.querySelectorAll('#dapp-connected-section .dapp-connected-row').length > 0`, 4000, 'preact connected rows');

    const connectedState = await cdp.evalJs(`(() => ({
      rows: document.querySelectorAll('#dapp-connected-section .dapp-connected-row').length,
      host: (document.querySelector('#dapp-connected-section .dapp-connected-row .mono') || {}).textContent || '',
      badges: (document.querySelector('#dapp-connected-section .dapp-connected-row') || {}).textContent || '',
      disconnectAll: Boolean(document.querySelector('#dapp-connected-section [data-action="disconnect-all-dapp-origins"]')),
      legacyItems: document.querySelectorAll('.dapp-connected-item').length,
      writes: ${panelWritesExpr}
    }))()`);
    assert.equal(connectedState.rows, 1, 'exactly one connected origin row (no duplicate render)');
    assert.equal(connectedState.host, 'app.rhea.finance', 'connected row host comes from the panel');
    assert.match(connectedState.badges, /EVM/, 'connected row badges list the authorized namespaces');
    assert.equal(connectedState.disconnectAll, true, 'disconnect-all button rendered by the panel');
    assert.equal(connectedState.legacyItems, 0, 'no legacy connection markup anywhere');
    assert.deepEqual(connectedState.writes, [], `connected list must not touch innerHTML, got ${JSON.stringify(connectedState.writes)}`);

    // 6. 审批弹窗：内容全部由 DAppApprovePanel 渲染（签名路径本身由 test/38 证明）
    await cdp.evalJs(`window.__e2e39Emit({
      nativeOrigin: ${JSON.stringify(CATALOG_ORIGIN)},
      nativeUrl: ${JSON.stringify(CATALOG_ORIGIN + '/')},
      payload: JSON.stringify({
        id: 'e2e39-eth-sign',
        namespace: 'evm',
        method: 'eth_sign',
        origin: ${JSON.stringify(CATALOG_ORIGIN)},
        params: [${JSON.stringify(walletInfo.evm)}, '0x' + 'ab'.repeat(32)]
      })
    }), true`);
    await cdp.waitFor(`document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 5000, 'approve sheet open');
    await cdp.waitFor(`(document.getElementById('dapp-approve-method')?.textContent || '').trim() === 'eth_sign'`, 4000, 'panel renders method');

    const approveState = await cdp.evalJs(`(() => {
      const banner = document.getElementById('dapp-approve-risk-banner');
      const rect = banner ? banner.getBoundingClientRect() : null;
      return {
        origin: (document.getElementById('dapp-approve-origin')?.textContent || '').trim(),
        chain: (document.getElementById('dapp-approve-chain')?.textContent || '').trim(),
        method: (document.getElementById('dapp-approve-method')?.textContent || '').trim(),
        account: (document.getElementById('dapp-approve-account')?.textContent || '').trim(),
        detailLen: (document.getElementById('dapp-approve-detail')?.textContent || '').trim().length,
        bannerVisible: Boolean(rect && rect.width > 0 && rect.height > 0 && (banner.textContent || '').trim().length > 0),
        confirmBtn: Boolean(document.querySelector('#dapp-approve-body #btn-dapp-confirm')),
        rejectBtn: Boolean(document.querySelector('#dapp-approve-body #btn-dapp-reject')),
        writes: ${panelWritesExpr}
      };
    })()`);
    assert.equal(approveState.origin, CATALOG_ORIGIN, 'approval origin text comes from the panel props');
    assert.equal(approveState.method, 'eth_sign', 'approval method text comes from the panel props');
    assert.match(approveState.account, /^0x[0-9a-fA-F]{40}$/, 'approval account is the authorized EVM address');
    assert.ok(approveState.chain.length > 0, 'approval chain label is never blank');
    assert.ok(approveState.detailLen > 0, 'approval summary/detail rendered by the panel');
    assert.equal(approveState.bannerVisible, true, 'high-risk blind-sign banner rendered and visible');
    assert.equal(approveState.confirmBtn, true, 'confirm button is a Preact-rendered panel button');
    assert.equal(approveState.rejectBtn, true, 'reject button is a Preact-rendered panel button');
    assert.deepEqual(approveState.writes, [], `approval body must not touch innerHTML, got ${JSON.stringify(approveState.writes)}`);

    // 7. 面板按钮拒绝 → 请求以 errorJson 结束，且没有任何签名结果
    await cdp.clickReal('#btn-dapp-reject');
    await cdp.waitFor(`!document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 3000, 'approve sheet closed after reject');
    await cdp.waitFor(`window.__e2e39Responses.some((r) => r.id === 'e2e39-eth-sign')`, 4000, 'bridge response for rejected request');
    const rejected = await cdp.evalJs(`window.__e2e39Responses.find((r) => r.id === 'e2e39-eth-sign')`);
    assert.ok(rejected && rejected.errorJson, 'rejected signing request must answer with an error');
    assert.equal(rejected.resultJson, undefined, 'rejected request must never return a signature');

    // 8. 切语言：过滤条 / 连接清单文案随面板重渲染，仍只有一棵子树
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.ui.toggleLanguage(); return true; })()`);
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.clickReal('#hub-dapp-browser-btn');
    await cdp.waitFor(`(document.querySelector('#dapp-filter-bar .filter-pill')?.textContent || '').trim() === 'All'`, 5000, 'english filter pills');

    const enState = await cdp.evalJs(`(() => ({
      filters: Array.from(document.querySelectorAll('#dapp-filter-bar .filter-pill')).map((b) => (b.textContent || '').trim()),
      rows: document.querySelectorAll('#dapp-connected-section .dapp-connected-row').length,
      disconnectAll: ((document.querySelector('#dapp-connected-section [data-action="disconnect-all-dapp-origins"]') || {}).textContent || '').trim(),
      cards: document.querySelectorAll('#dapp-catalog-list .dapp-catalog-card').length,
      writes: ${panelWritesExpr}
    }))()`);
    assert.deepEqual(enState.filters, ['All', 'NEAR', 'EVM', 'Solana'], 'filter labels follow the language');
    assert.equal(enState.rows, 1, 'exactly one connected row after language switch (no duplicate render)');
    assert.equal(enState.disconnectAll, 'Disconnect All', 'connected block copy follows the language');
    assert.ok(enState.cards >= 1, 'catalog re-rendered after the language switch');
    assert.deepEqual(enState.writes, [], `language switch must not touch innerHTML, got ${JSON.stringify(enState.writes)}`);

    const fatal = pageErrors.filter((e) => !/ResizeObserver|favicon|net::ERR|Failed to fetch/i.test(String(e)));
    assert.deepEqual(fatal, [], `no uncaught page errors, got ${JSON.stringify(fatal)}`);
  });
});
