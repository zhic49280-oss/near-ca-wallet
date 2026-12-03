'use strict';

/**
 * E2E 33 · NEAR 存储押金面板（NEP-145）由 Preact 独占渲染（真实浏览器 375x812，CDP）。
 *
 * 覆盖红线：
 * 1. 列表行结构/class 与像素基线不变（label.ios-glass-card、padding 10px 12px、行宽=列表宽、字号/颜色），
 *    勾选框 data-action="toggle-near-storage" 的选中态/禁用态由 Domain 分类决定（空账本可选、持仓禁用）。
 * 2. 汇总（#near-storage-summary）/执行按钮文案/刷新按钮禁用态由 Preact 面板按 Domain 汇总写入：
 *    "可回收: N · 持仓占用: M"、`一键回收存储押金 (+x.xxxxx NEAR)`、`无可回收合约`（缺选择时禁用）。
 * 3. 空态/加载态/错误态文案原样保留（扫描中 / 扫描失败 / 暂无存储押金）。
 * 4. 旧分片零第二份 DOM：`#near-storage-list` 只有一棵 Preact 子树，且全程 0 次 innerHTML 写入
 *    （旧分片不再自建列表；只有命令式落笔才会 innerHTML）。
 * 5. 真实链路：Hub 入口 → openNearStorageReclaimSheet → RPC 扫描（本测试用 Fetch 拦截模拟 NEP-145 返回）
 *    → Domain 分类/汇总 → Preact 渲染；单语言切换后文案跟随语言。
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
      if (reqPath === '/__e2e33_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e33 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e33-'));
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

/* NEP-145 模拟：只有这两个合约有存储押金，其余全部 total=0（Domain 会直接丢弃）。 */
const STORAGE_FIXTURES = {
  'wrap.near': { storageTotalYocto: '1250000000000000000000', ftBalance: '0' },
  'usdt.tether-token.near': { storageTotalYocto: '1250000000000000000000', ftBalance: '10000000' }
};
const STORAGE_EMPTY_NEAR = '0.00125';

function jsonBytes(value) {
  return Array.from(Buffer.from(JSON.stringify(value), 'utf8'));
}

function nearCallFunctionResult(methodName, accountId) {
  const fixture = STORAGE_FIXTURES[accountId];
  if (methodName === 'storage_balance_of') {
    if (!fixture) return { total: '0', available: '0' };
    return { total: fixture.storageTotalYocto, available: '0' };
  }
  if (methodName === 'ft_balance_of') {
    return fixture ? fixture.ftBalance : '0';
  }
  return null;
}

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('E2E 33 · NEAR 存储押金面板 Preact 独占渲染', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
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
      if (request.postData && request.postData.includes('"jsonrpc"')) {
        let rpcReq = {};
        try { rpcReq = JSON.parse(request.postData || '{}'); } catch (_) {}
        const params = rpcReq.params || {};
        if (rpcReq.method === 'query' && params.request_type === 'call_function') {
          bodyObj = {
            jsonrpc: '2.0',
            id: rpcReq.id || 1,
            result: { result: jsonBytes(nearCallFunctionResult(params.method_name, params.account_id)), logs: [] }
          };
        } else if (rpcReq.method === 'query' && params.request_type === 'view_account') {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: { amount: '0', locked: '0', storage_usage: 0 } };
        } else if (rpcReq.method === 'query' && params.request_type === 'view_access_key_list') {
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e33_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e33 blank'`, 8000, 'blank device page');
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

  test('E2E 33: NEAR 存储面板由 Preact 独占渲染（行结构/汇总/空态错误态/零第二份 DOM）', async () => {
    // 1. 真实 onboarding：导入助记词建钱包（nearAddress 由助记词派生，存储扫描因此可用）
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E Storage33');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    // 2. 加载 Hub 工具分包并等待 #near-storage-list 挂载后记录 innerHTML 写入
    await cdp.evalJs(`window.__TEST_HOOKS__.ensureFeature('hub-tools').then(() => true)`);
    await cdp.waitFor(`Boolean(document.getElementById('near-storage-list'))`, 5000, 'near-storage-list mounted');
    await cdp.evalJs(`(() => {
      const host = document.getElementById('near-storage-list');
      window.__e2e33HtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(host, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { window.__e2e33HtmlWrites.push(String(v).slice(0, 40)); desc.set.call(this, v); }
      });
      return true;
    })()`);

    // 3. Hub → NEAR 存储押金回收（真实点击入口，触发 210 的 openNearStorageReclaimSheet + 真实扫描编排）
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.waitFor(`Boolean(document.querySelector('.hub-menu-row [data-i18n="hub.nearStorageTitle"]'))`, 6000, 'hub storage entry');
    await cdp.evalJs(`document.querySelector('.hub-menu-row [data-i18n="hub.nearStorageTitle"]').closest('.hub-menu-row').click(), true`);
    await cdp.waitFor(`document.getElementById('sheet-near-storage')?.classList.contains('open')`, 4000, 'storage sheet open');

    // 4. 扫描由 Fetch 拦截确定性地返回两个合约（一空一有持仓）
    await cdp.waitFor(`document.querySelectorAll('#near-storage-list input[data-action="toggle-near-storage"]').length === 2`, 12000, 'storage rows rendered');
    await cdp.waitFor(`/可回收: 1 · 持仓占用: 1/.test(document.getElementById('near-storage-summary')?.textContent || '')`, 6000, 'summary counted by domain');

    const snapshot = await cdp.evalJs(`(() => {
      const list = document.getElementById('near-storage-list');
      const rows = Array.from(list.querySelectorAll('label.ios-glass-card'));
      const boxes = rows.map((r) => r.querySelector('input[type="checkbox"]'));
      const listRect = list.getBoundingClientRect();
      return {
        childCount: list.children.length,
        rowsTotal: document.querySelectorAll('#near-storage-list label.ios-glass-card').length,
        checkboxTotal: document.querySelectorAll('#near-storage-list input[data-action="toggle-near-storage"]').length,
        htmlWrites: (window.__e2e33HtmlWrites || []).length,
        rowClass: rows[0] ? rows[0].className : '',
        rowPadding: rows[0] ? getComputedStyle(rows[0]).padding : '',
        rowWidths: rows.map((r) => Number(r.getBoundingClientRect().width.toFixed(2))),
        listWidth: Number(listRect.width.toFixed(2)),
        listMaxHeight: getComputedStyle(list).maxHeight,
        listOverflow: getComputedStyle(list).overflowY,
        contracts: boxes.map((b) => b.getAttribute('data-contract')),
        checked: boxes.map((b) => b.checked),
        disabled: boxes.map((b) => b.disabled),
        badges: rows.map((r) => (r.querySelector('.ca-badge') || {}).textContent || ''),
        nearLabels: rows.map((r) => (r.lastElementChild || {}).textContent || ''),
        symFontSize: rows[0] ? getComputedStyle(rows[0].querySelector('.ca-badge').previousElementSibling).fontSize : '',
        balFontSize: rows[0] ? getComputedStyle(rows[0].querySelector('.mono')).fontSize : '',
        summary: (document.getElementById('near-storage-summary') || {}).textContent,
        execText: (document.getElementById('btn-execute-near-storage') || {}).textContent,
        execDisabled: (document.getElementById('btn-execute-near-storage') || {}).disabled,
        refreshText: (document.getElementById('btn-refresh-near-storage') || {}).textContent,
        refreshDisabled: (document.getElementById('btn-refresh-near-storage') || {}).disabled,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    })()`);

    // 行结构/class 与像素基线
    assert.equal(snapshot.childCount, 1, '#near-storage-list must hold exactly one Preact subtree');
    assert.equal(snapshot.rowsTotal, 2, 'exactly two rows (no second copy from legacy)');
    assert.equal(snapshot.checkboxTotal, 2, 'exactly two checkboxes (no second copy from legacy)');
    assert.equal(snapshot.htmlWrites, 0, 'legacy must not write #near-storage-list.innerHTML anymore');
    assert.ok(snapshot.rowClass.includes('ios-glass-card'), `row class baseline drifted: ${snapshot.rowClass}`);
    assert.ok(snapshot.rowClass.includes('flex') && snapshot.rowClass.includes('justify-between'), 'row layout classes unchanged');
    assert.equal(snapshot.rowPadding, '10px 12px', 'row padding must stay 10px 12px');
    assert.deepEqual(snapshot.rowWidths, [snapshot.listWidth, snapshot.listWidth], 'row width must equal list width (zero layout shift)');
    assert.equal(snapshot.listMaxHeight, '290px', 'list keeps maxHeight 290px');
    assert.equal(snapshot.listOverflow, 'auto', 'list keeps overflowY auto');
    assert.equal(snapshot.symFontSize, '12.5px', 'symbol font size unchanged');
    assert.equal(snapshot.balFontSize, '10.5px', 'balance line font size unchanged');
    assert.equal(snapshot.horizontalOverflow, 0, '375px viewport must not scroll horizontally');

    // Domain 排序/分类：空账本在前且默认可回收；有持仓禁用
    assert.deepEqual(snapshot.contracts, ['wrap.near', 'usdt.tether-token.near'], 'domain ordering: reclaimable first');
    assert.deepEqual(snapshot.checked, [true, false], 'empty account selected by default, in-use not selected');
    assert.deepEqual(snapshot.disabled, [false, true], 'in-use row checkbox must be disabled');
    assert.deepEqual(snapshot.badges, ['空账本可回收', '持仓中'], 'badge copy unchanged');
    assert.deepEqual(snapshot.nearLabels, [`+${STORAGE_EMPTY_NEAR} NEAR`, `+${STORAGE_EMPTY_NEAR} NEAR`], 'deposit amounts must be domain-converted NEAR, 5dp');

    // 汇总/执行按钮/刷新按钮文案由 Preact 面板写入
    assert.equal(snapshot.summary, '可回收: 1 · 持仓占用: 1', 'summary text baseline unchanged');
    assert.equal(snapshot.execText, `一键回收存储押金 (+${STORAGE_EMPTY_NEAR} NEAR)`, 'exec button must show selected reclaim total');
    assert.equal(snapshot.execDisabled, false, 'exec button enabled with a selected reclaimable contract');
    assert.equal(snapshot.refreshText, '刷新', 'refresh label restored after scan');
    assert.equal(snapshot.refreshDisabled, false, 'refresh re-enabled after scan');

    // 5. 取消勾选 → 执行按钮立刻变为「无可回收合约」且禁用（真实点击 + legacy 选择态 + Preact 重渲染）
    await cdp.evalJs(`(() => {
      const box = document.querySelector('#near-storage-list input[data-action="toggle-near-storage"]');
      box.click();
      return true;
    })()`);
    await cdp.waitFor(`(document.getElementById('btn-execute-near-storage')?.textContent || '').trim() === '无可回收合约'`, 3000, 'exec label after deselect');
    const afterDeselect = await cdp.evalJs(`(() => ({
      execText: (document.getElementById('btn-execute-near-storage') || {}).textContent,
      execDisabled: (document.getElementById('btn-execute-near-storage') || {}).disabled,
      checked: Array.from(document.querySelectorAll('#near-storage-list input[data-action="toggle-near-storage"]')).map((b) => b.checked)
    }))()`);
    assert.equal(afterDeselect.execDisabled, true, 'exec button disabled when nothing selected');
    assert.deepEqual(afterDeselect.checked, [false, false], 'deselect must clear the row checkbox');

    // 6. 重新勾选 → 恢复带金额的执行文案
    await cdp.evalJs(`(() => {
      document.querySelector('#near-storage-list input[data-action="toggle-near-storage"]').click();
      return true;
    })()`);
    await cdp.waitFor(`(document.getElementById('btn-execute-near-storage')?.textContent || '').includes('NEAR')`, 3000, 'exec label restored');

    // 7. 加载态/错误态/空态文案（面板 props 由框架推入，等价于 210 的三种阶段）
    const pushPanel = (propsJs) => cdp.evalJs(`(() => {
      window.__TEST_HOOKS__.framework.mountNearStoragePanel(document.getElementById('near-storage-list'), ${propsJs});
      return true;
    })()`);

    await pushPanel(`{ accounts: [], selectedContracts: [], loading: true, isEn: false, formatBal: window.__TEST_HOOKS__.ui.formatBal }`);
    await cdp.waitFor(`(document.getElementById('near-storage-list')?.textContent || '').includes('正在扫描')`, 3000, 'loading copy rendered');
    await cdp.waitFor(`(document.getElementById('near-storage-summary')?.textContent || '') === '扫描中...'`, 3000, 'loading summary');
    const loadingState = await cdp.evalJs(`(() => ({
      text: document.getElementById('near-storage-list').textContent.trim(),
      summary: document.getElementById('near-storage-summary').textContent,
      refreshText: document.getElementById('btn-refresh-near-storage').textContent,
      refreshDisabled: document.getElementById('btn-refresh-near-storage').disabled
    }))()`);
    assert.equal(loadingState.text, '正在扫描 NEAR 代币合约存储押金...', 'loading copy unchanged');
    assert.equal(loadingState.summary, '扫描中...', 'summary shows scanning copy');
    assert.equal(loadingState.refreshText, '扫描中...', 'refresh button shows scanning copy');
    assert.equal(loadingState.refreshDisabled, true, 'refresh button disabled while scanning');

    await pushPanel(`{ accounts: [], selectedContracts: [], loading: false, errorMsg: '扫描失败：E2E 注入', isEn: false, formatBal: window.__TEST_HOOKS__.ui.formatBal }`);
    await cdp.waitFor(`/扫描失败/.test(document.getElementById('near-storage-list')?.textContent || '')`, 3000, 'error copy rendered');
    await cdp.waitFor(`(document.getElementById('near-storage-summary')?.textContent || '') === '--'`, 3000, 'error summary');
    const errorState = await cdp.evalJs(`(() => ({
      text: document.getElementById('near-storage-list').textContent.trim(),
      summary: document.getElementById('near-storage-summary').textContent
    }))()`);
    assert.equal(errorState.text, '扫描失败：E2E 注入', 'error copy rendered once');
    assert.equal(errorState.summary, '--', 'summary falls back to -- on scan failure (no fake numbers)');

    await pushPanel(`{ accounts: [], selectedContracts: [], loading: false, isEn: false, formatBal: window.__TEST_HOOKS__.ui.formatBal }`);
    await cdp.waitFor(`/暂无检测到存储押金/.test(document.getElementById('near-storage-list')?.textContent || '')`, 3000, 'empty copy rendered');
    await cdp.waitFor(`/可回收: 0 · 持仓占用: 0/.test(document.getElementById('near-storage-summary')?.textContent || '')`, 3000, 'empty summary');
    const emptyState = await cdp.evalJs(`(() => ({
      text: document.getElementById('near-storage-list').textContent.trim(),
      summary: document.getElementById('near-storage-summary').textContent,
      execText: document.getElementById('btn-execute-near-storage').textContent,
      execDisabled: document.getElementById('btn-execute-near-storage').disabled
    }))()`);
    assert.equal(emptyState.text, '当前 NEAR 账户暂无检测到存储押金记录', 'empty state copy unchanged');
    assert.equal(emptyState.summary, '可回收: 0 · 持仓占用: 0', 'empty summary counts from domain');
    assert.equal(emptyState.execText, '无可回收合约', 'empty exec label');
    assert.equal(emptyState.execDisabled, true, 'empty exec disabled');

    // 8. 语言切换后文案跟随（面板订阅 state.lang；切换时 240 会用真实扫描结果重推面板，因此断言英文 + 真实两行）
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.ui.toggleLanguage(); return true; })()`);
    await cdp.waitFor(`/Reclaimable: 1 · In Use: 1/.test(document.getElementById('near-storage-summary')?.textContent || '')`, 4000, 'english summary');
    await cdp.waitFor(`document.querySelectorAll('#near-storage-list label.ios-glass-card').length === 2`, 4000, 'english rows');
    const enState = await cdp.evalJs(`(() => {
      const list = document.getElementById('near-storage-list');
      const rows = Array.from(list.querySelectorAll('label.ios-glass-card'));
      return {
        summary: document.getElementById('near-storage-summary').textContent,
        exec: document.getElementById('btn-execute-near-storage').textContent,
        refresh: document.getElementById('btn-refresh-near-storage').textContent,
        badges: rows.map((r) => (r.querySelector('.ca-badge') || {}).textContent || ''),
        listChildren: list.children.length,
        htmlWrites: (window.__e2e33HtmlWrites || []).length
      };
    })()`);
    assert.equal(enState.summary, 'Reclaimable: 1 · In Use: 1', 'english summary');
    assert.equal(enState.exec, `Reclaim Storage Deposits (+${STORAGE_EMPTY_NEAR} NEAR)`, 'english exec label');
    assert.equal(enState.refresh, 'Refresh', 'english refresh label');
    assert.deepEqual(enState.badges, ['Empty · Reclaimable', 'In Use'], 'english badge copy');

    // 9. 全程零第二份 DOM + 无未捕获异常
    assert.equal(enState.listChildren, 1, 'panel keeps a single root node');
    assert.equal(enState.htmlWrites, 0, 'legacy never wrote innerHTML on the storage list');
    const afterLangRows = await cdp.evalJs(`document.querySelectorAll('#near-storage-list input[data-action="toggle-near-storage"]').length`);
    assert.equal(afterLangRows, 2, 'exactly two checkboxes after language switch (no duplicate render)');

    const fatal = pageErrors.filter((e) => !/ResizeObserver|favicon|net::ERR/i.test(String(e)));
    assert.deepEqual(fatal, [], `no uncaught page errors, got ${JSON.stringify(fatal)}`);
  });
});
