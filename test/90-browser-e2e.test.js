'use strict';

/**
 * Real-Browser Headless Chrome/Edge E2E Suite (375x812 Mobile Viewport, CDP)
 * Included in `npm test` (`node --test test/*.test.js`).
 * Exercises real UI clicks, real DOM input events, real Preact rendering,
 * real scrolling/layout, and upstream 429/500 fault injection.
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
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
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
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function startDistServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      // 测试专用同源空白页：不加载任何应用脚本，因此没有定时器/在途请求能把状态写回 storage。
      if (reqPath === '/__e2e_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e clean device</title></head><body></body></html>');
        return;
      }
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const full = path.resolve(DIST_DIR, rel);
      if (!full.startsWith(DIST_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function buildMockPerpMetaAndAssetCtxs() {
  const names = [
    'BTC', 'ETH', 'SOL', 'HYPE', 'DOGE', 'PEPE', 'WIF', 'SUI', 'NEAR', 'AVAX',
    'LINK', 'ARB', 'OP', 'APT', 'SEI', 'TIA', 'INJ', 'RNDR', 'FET', 'TAO',
    'TON', 'XRP', 'ADA', 'DOT', 'ATOM', 'LTC', 'BCH', 'UNI', 'AAVE', 'MKR',
    'CRV', 'LDO', 'ENA', 'PENDLE', 'JUP', 'PYTH', 'BONK', 'ORDI', 'RUNE', 'STX',
    'FIL', 'ICP', 'KAS', 'TRX'
  ];
  const universe = names.map((name, i) => ({
    name,
    szDecimals: i < 2 ? 4 : 2,
    maxLeverage: i < 3 ? 50 : 20,
    onlyIsolated: false
  }));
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

async function launchBrowser(binPath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e-'));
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
    const timer = setTimeout(() => reject(new Error('Timed out waiting for browser DevTools WS URL')), 10000);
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
  if (!pageTarget || !pageTarget.webSocketDebuggerUrl) {
    throw new Error('No page target found in DevTools');
  }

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
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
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

  async function waitFor(predicateJs, timeoutMs = 4000, label = 'condition') {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await evalJs(predicateJs)) return;
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error(`Timed out waiting for ${label} (${timeoutMs}ms)`);
  }

  function close() {
    try { ws.close(); } catch (_) {}
  }

  return { send, on, evalJs, clickReal, typeReal, waitFor, close };
}

/** 导航期间的求值会因执行上下文销毁短暂抛错，这里重试而不是直接失败。 */
async function waitForEval(cdp, predicateJs, timeoutMs, label) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeoutMs) {
    try {
      if (await cdp.evalJs(predicateJs)) return;
      lastError = null;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Timed out waiting for ${label} (${timeoutMs}ms)${lastError ? `: ${lastError.message}` : ''}`);
}

/**
 * 轮询等待 toast 文案包含指定片段；超时把“真实看到的最后一条 toast”带进报错，
 * 便于区分“根本没弹 / 弹的是另一条校验（顺序错）”。
 */
async function waitForToastText(cdp, needle, timeoutMs, label) {
  const start = Date.now();
  let lastSeen = '';
  while (Date.now() - start < timeoutMs) {
    lastSeen = (await cdp.evalJs(`(document.getElementById('toast')?.textContent || '').trim()`)) || '';
    if (lastSeen.includes(needle)) return lastSeen;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Timed out waiting for ${label} (${timeoutMs}ms); last toast: "${lastSeen}"`);
}

/**
 * 把浏览器恢复成真正的“干净设备”，再启动应用。
 *
 * 为什么不能只 `localStorage.clear()` 后 reload：
 * 清空那一刻旧的应用文档还活着，未完成的余额刷新结束后会调用 `saveWallets()`；
 * 上一页已经初始化过 vault（E2E 19），于是 saveWallets 走 vault 分支，把
 * `near_ca_vault_v1` / `near_ca_vault_meta_v1` / `near_ca_wallet_public_v1`
 * 重新写回 localStorage。下一次 reload 看到“vault 已存在 + 有钱包”，直接进首页，
 * onboarding 永远不会出现 —— 这正是 E2E 20 在 E2E 19 之后偶发超时的原因。
 *
 * 因此：先导航到同源空白页（旧文档销毁，定时器与在途请求一并结束），
 * 再清 localStorage/sessionStorage 与 IndexedDB 密钥库（web vault 的 master key），
 * 确认无残留后才带 dev 开关启动应用。
 */
async function resetToCleanDevice(cdp, baseUrl) {
  await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e_blank.html` });
  await waitForEval(cdp, `document.readyState === 'complete' && !(window.__TEST_HOOKS__ && window.__TEST_HOOKS__.state) && document.title === 'e2e clean device'`, 8000, 'same-origin blank device page');

  const storageLeft = await cdp.evalJs(`(() => {
    localStorage.clear();
    sessionStorage.clear();
    return localStorage.length + sessionStorage.length;
  })()`);
  assert.equal(storageLeft, 0, 'clean device: localStorage/sessionStorage must be empty');

  const idb = await cdp.evalJs(`(async () => {
    const listed = indexedDB.databases ? (await indexedDB.databases()).map((d) => d && d.name).filter(Boolean) : [];
    const targets = Array.from(new Set(['near_ca_vault', ...listed]));
    const results = [];
    for (const name of targets) {
      results.push(await new Promise((resolve) => {
        let req;
        try { req = indexedDB.deleteDatabase(name); } catch (err) { resolve({ name, ok: false, error: String(err) }); return; }
        req.onsuccess = () => resolve({ name, ok: true });
        req.onerror = () => resolve({ name, ok: false, error: String(req.error) });
        req.onblocked = () => resolve({ name, ok: false, blocked: true });
      }));
    }
    return { results };
  })()`);
  assert.ok(idb.results.every((r) => r.ok), `clean device: IndexedDB delete must succeed (${JSON.stringify(idb.results)})`);

  // 删除是异步的，轮询确认 near_ca_vault 确实不在了，避免“清了但其实还在”。
  await waitForEval(cdp, `(async () => {
    const names = indexedDB.databases ? (await indexedDB.databases()).map((d) => d && d.name) : [];
    return !names.includes('near_ca_vault');
  })()`, 3000, 'near_ca_vault IndexedDB removed');

  const keysLeft = await cdp.evalJs(`(() => { const keys = []; for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i)); return keys; })()`);
  assert.deepEqual(keysLeft, [], 'clean device: no vault/migration/plaintext keys may remain');

  await cdp.evalJs(`localStorage.setItem('near_ca_vault_dev', '1')`);
  await cdp.send('Page.navigate', { url: baseUrl });
  await waitForEval(cdp, `Boolean(window.__TEST_HOOKS__ && window.__TEST_HOOKS__.state) && Boolean(document.querySelector('#app-root'))`, 10000, 'app boot on clean device');
}

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('Real-Browser 375px Preact E2E Suite (10 Real-Click Journeys)', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  let injectFaults = false;
  let perpOrderAttempts = 0;
  let sendRpcAttempts = 0;
  const pageErrors = [];
  const consoleErrors = [];

  test.before(async () => {
    const srv = await startDistServer();
    server = srv.server;
    baseUrl = srv.baseUrl;
    browser = await launchBrowser(browserBin);
    cdp = createCdpClient(browser.pageWsUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 375,
      height: 812,
      deviceScaleFactor: 2,
      mobile: true
    });

    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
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
      if (injectFaults) {
        const status = url.includes('1click') ? 429 : 500;
        const b64Err = Buffer.from(JSON.stringify({ error: 'Upstream overloaded' })).toString('base64');
        await cdp.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: status,
          responseHeaders: [
            { name: 'content-type', value: 'application/json' },
            { name: 'access-control-allow-origin', value: '*' }
          ],
          body: b64Err
        }).catch(() => {});
        return;
      }

      let bodyObj = {};
      if (url.includes('api.hyperliquid.xyz/exchange')) {
        perpOrderAttempts += 1;
        bodyObj = { status: 'err', response: 'Blocked by E2E guard' };
      } else if (/broadcast_tx|send_tx|eth_sendRawTransaction|sendTransaction/i.test(request.postData || '')) {
        sendRpcAttempts += 1;
        bodyObj = { error: 'Blocked by E2E send guard' };
      } else if (url.includes('api.hyperliquid.xyz/info')) {
        let parsed = {};
        try { parsed = JSON.parse(request.postData || '{}'); } catch (_) {}
        if (parsed.type === 'metaAndAssetCtxs') bodyObj = mockMeta;
        else if (parsed.type === 'perpDexs') bodyObj = [null];
        else if (parsed.type === 'l2Book') bodyObj = buildMockL2Book(parsed.coin || 'BTC');
        else if (parsed.type === 'candleSnapshot') bodyObj = [];
        else if (parsed.type === 'clearinghouseState') bodyObj = { marginSummary: { accountValue: '100', totalMarginUsed: '0' }, withdrawable: '100', assetPositions: [] };
        else if (parsed.type === 'openOrders' || parsed.type === 'userFills') bodyObj = [];
      } else if (url.includes('1click.chaindefuser.com/v0/quote')) {
        bodyObj = {
          quote: {
            amountIn: '1000000000000000000000000',
            amountInFormatted: '1',
            amountInUsd: '5.20',
            amountOut: '5180000',
            amountOutFormatted: '5.18',
            amountOutUsd: '5.18',
            depositAddress: 'e2e-deposit.near'
          },
          depositAddress: 'e2e-deposit.near'
        };
      } else if (url.includes('1click.chaindefuser.com/v0/tokens')) {
        bodyObj = [
          { assetId: 'nep141:wrap.near', symbol: 'NEAR', decimals: 24, price: 5.2, blockchain: 'near' },
          { assetId: '1cs_v1:eth:erc20:0x85f17cf997934a597031b2e18a9ab6ebd4b9f6a4', symbol: 'NEAR', decimals: 24, price: 5.2, blockchain: 'eth' },
          { assetId: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1', symbol: 'USDC', decimals: 6, price: 1.0, blockchain: 'near' }
        ];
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
      const b64 = Buffer.from(JSON.stringify(bodyObj)).toString('base64');
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'application/json' },
          { name: 'access-control-allow-origin', value: '*' }
        ],
        body: b64
      }).catch(() => {});
    });

    cdp.on('Runtime.exceptionThrown', (ev) => {
      pageErrors.push(ev.exceptionDetails?.text || 'Uncaught exception');
    });
    cdp.on('Runtime.consoleAPICalled', (ev) => {
      if (ev.type === 'error') {
        const txt = (ev.args || []).map((a) => a.value || a.description || '').join(' ');
        if (!txt.includes('WebSocket') && !txt.includes('429') && !txt.includes('500')) {
          consoleErrors.push(txt);
        }
      }
    });

    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(`Boolean(document.querySelector('#app-root') && document.querySelector('#app-root').children.length > 0)`, 5000, '#app-root mount');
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

  test('E2E 1: Real onboarding Create & Import mnemonic flows persist derived multi-chain addresses without PIN modal', async () => {
    // 1a. Verify Create Wallet onboarding path
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.createBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-create-panel')?.classList.contains('hidden')`, 2000, 'create panel visible');
    const seedCount = await cdp.evalJs(`document.querySelectorAll('#onboard-seed-grid .seed-word').length`);
    assert.equal(seedCount, 12, 'Create Wallet must render 12 backup seed words');
    await cdp.typeReal('#onboard-create-name', 'Created E2E Wallet');
    await cdp.clickReal('#btn-confirm-create-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 5000, 'home view visible after create');

    const createdPersisted = await cdp.evalJs(`(() => {
      const raw = localStorage.getItem('near_ca_wallets_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed?.wallets) ? parsed.wallets : (Array.isArray(parsed) ? parsed : []);
      const w = arr[0] || null;
      return w ? {
        count: arr.length,
        name: w.name,
        near: w.nearAddress || '',
        evm: w.evmAddress || '',
        sol: w.solAddress || '',
        btc: w.btcAddress || ''
      } : null;
    })()`);
    assert.ok(createdPersisted && createdPersisted.count === 1, 'Created wallet must persist in localStorage');
    assert.match(createdPersisted.near, /^[0-9a-f]{64}$/i, 'Created wallet must have valid derived NEAR address');
    assert.match(createdPersisted.evm, /^0x[0-9a-f]{40}$/i, 'Created wallet must have valid derived EVM address');
    assert.ok(createdPersisted.sol.length >= 32, 'Created wallet must have valid derived Solana address');
    assert.match(createdPersisted.btc, /^bc1/i, 'Created wallet must have valid derived BTC address');

    // 1b. Reset storage and verify Import Mnemonic onboarding path with deterministic TEST_MNEMONIC
    await cdp.evalJs(`localStorage.clear();`);
    await cdp.send('Page.reload');
    await cdp.waitFor(`!document.getElementById('view-onboarding')?.classList.contains('hidden') && Boolean(document.querySelector('#onboard-choice-panel [data-i18n="onboard.importBtn"]'))`, 5000, 'onboarding reloaded');

    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 2000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'Real E2E Wallet');
    await cdp.clickReal('#btn-confirm-import-wallet');

    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 5000, 'home view visible after import');
    const importedPersisted = await cdp.evalJs(`(() => {
      const raw = localStorage.getItem('near_ca_wallets_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed?.wallets) ? parsed.wallets : (Array.isArray(parsed) ? parsed : []);
      const w = arr[0] || null;
      return w ? {
        count: arr.length,
        name: w.name,
        near: w.nearAddress || '',
        evm: w.evmAddress || '',
        sol: w.solAddress || '',
        btc: w.btcAddress || ''
      } : null;
    })()`);
    assert.ok(importedPersisted && importedPersisted.count === 1 && importedPersisted.name === 'Real E2E Wallet', 'Imported wallet must persist in localStorage');
    assert.match(importedPersisted.near, /^[0-9a-f]{64}$/i, 'Imported wallet must have valid NEAR address');
    assert.match(importedPersisted.evm, /^0x[0-9a-f]{40}$/i, 'Imported wallet must have valid EVM address');
    assert.ok(importedPersisted.sol.length >= 32, 'Imported wallet must have valid Solana address');
    assert.match(importedPersisted.btc, /^bc1/i, 'Imported wallet must have valid BTC address');

    const hasPinModal = await cdp.evalJs(`Boolean(document.getElementById('nexus-pin-modal'))`);
    assert.equal(hasPinModal, false, 'In-app PIN modal must NOT exist');
    const fits = await cdp.evalJs(`document.documentElement.scrollWidth <= 375`);
    assert.equal(fits, true, '375px initial Home must not overflow');
    await cdp.waitFor(`document.getElementById('btn-home-refresh')?.disabled === false`, 6000, 'initial balance sync settled after import');
  });

  test('E2E 2: Home asset click opens Token Detail with symbol/balance, Receive sheet shows valid address', async () => {
    await cdp.waitFor(`document.querySelectorAll('#home-unified-asset-list [data-action="open-token-detail"]').length > 0`, 3000, 'home assets rendered');
    await cdp.clickReal('#home-unified-asset-list [data-action="open-token-detail"]');
    await cdp.waitFor(`document.getElementById('sheet-token-detail')?.classList.contains('open')`, 2000, 'token detail sheet open');
    const detailContent = await cdp.evalJs(`({
      title: (document.getElementById('token-detail-title')?.textContent || '').trim(),
      balance: (document.getElementById('token-detail-balance')?.textContent || '').trim()
    })`);
    assert.ok(detailContent.title.length > 0 && detailContent.title !== '--', `Token detail must show symbol/title, got "${detailContent.title}"`);
    assert.ok(detailContent.balance.length > 0, 'Token detail must show balance');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-token-detail')?.classList.contains('open')`, 2000, 'token detail sheet closed');

    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(2)');
    await cdp.waitFor(`document.getElementById('sheet-receive')?.classList.contains('open')`, 2000, 'receive sheet open');
    const receiveAddr = await cdp.evalJs(`(document.getElementById('receive-addr-value')?.textContent || '').trim()`);
    assert.ok(receiveAddr.length > 10 && receiveAddr !== '--', `Receive sheet must show valid address, got "${receiveAddr}"`);
    assert.match(receiveAddr, /^[0-9a-f]{64}$|\.near$|^0x[0-9a-f]{40}$|^bc1/i, `Receive address must be valid chain address, got "${receiveAddr}"`);

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-receive')?.classList.contains('open')`, 2000, 'receive sheet closed');
  });

  test('E2E 3: Send sheet blocks insufficient balance with positive toast copy and dual-clears form on close', async () => {
    const rpcBefore = sendRpcAttempts;
    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet open');
    await cdp.typeReal('#send-recipient-input', 'alice.near');
    await cdp.typeReal('#send-amount-input', '999999');
    // 余额不足：确认按钮直接置灰并就地显示「余额不足 (当前可用: …)」，点击不再发请求
    // （旧实现是点击后弹 toast；拦截提前到按钮态，断言强度不变）。
    await cdp.waitFor(`(() => {
      const b = document.getElementById('btn-confirm-send');
      return Boolean(b && b.disabled === true && /余额不足 \\(当前可用:/.test(b.textContent || ''));
    })()`, 3000, 'send confirm disabled with balance hint');
    await cdp.clickReal('#btn-confirm-send');

    const toastCheck = await cdp.evalJs(`(() => {
      const txt = (document.getElementById('btn-confirm-send')?.textContent || '').trim();
      return { txt, hasJargon: /\\b(RPC|HTTP 4|WebView|CORS)\\b/i.test(txt) };
    })()`);
    assert.match(toastCheck.txt, /余额不足 \(当前可用: /, `Send button must positively report insufficient balance, got "${toastCheck.txt}"`);
    assert.equal(toastCheck.hasJargon, false, `Send insufficient-balance copy must not leak jargon: ${toastCheck.txt}`);
    assert.equal(sendRpcAttempts, rpcBefore, 'Insufficient-balance send must be blocked before any RPC broadcast');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed');

    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet reopened');
    const cleared = await cdp.evalJs(`(() => {
      const rec = document.getElementById('send-recipient-input');
      const amt = document.getElementById('send-amount-input');
      return Boolean(rec && amt && rec.value === '' && amt.value === '' && window.__TEST_HOOKS__.state.send.recipient === '' && window.__TEST_HOOKS__.state.send.amount === '');
    })()`);
    assert.equal(cleared, true, 'Closing Send sheet must dual-clear State and DOM inputs');
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed again');
  });

  test('E2E 4: Swap quotes via mocked 1Click, guards insufficient balance, flip clears input, Limit/Market toggle cleanly', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="swap"]');
    await cdp.waitFor(`!document.getElementById('view-swap')?.classList.contains('hidden')`, 2000, 'swap tab visible');

    await cdp.clickReal('#swap-from-token-btn');
    await cdp.waitFor(`document.getElementById('sheet-token-picker')?.classList.contains('open')`, 2000, 'token picker open');
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-token-picker')?.classList.contains('open')`, 2000, 'token picker closed');

    await cdp.typeReal('#swap-amount-in', '1');
    await cdp.waitFor(`(() => {
      const v = parseFloat(document.getElementById('swap-amount-out')?.value || '');
      return Number.isFinite(v) && v > 0;
    })()`, 4000, '#swap-amount-out populated with mocked 1Click quote');
    const quotedOut = await cdp.evalJs(`parseFloat(document.getElementById('swap-amount-out')?.value || '0')`);
    assert.ok(quotedOut > 0, `Expected positive mocked swap quote in #swap-amount-out, got ${quotedOut}`);

    const swapBtnState = await cdp.evalJs(`({
      disabled: Boolean(document.getElementById('btn-execute-swap')?.disabled),
      text: (document.getElementById('btn-execute-swap')?.textContent || '').trim()
    })`);
    assert.equal(swapBtnState.disabled, true, 'Swap execute button must be disabled when balance is 0');
    assert.match(swapBtnState.text, /余额不足|insufficient/i, `Swap execute button must guard insufficient balance, got "${swapBtnState.text}"`);

    await cdp.clickReal('#swap-market-panel .swap-flip-btn');
    const flipCleared = await cdp.evalJs(`document.getElementById('swap-amount-in').value === '' && document.getElementById('swap-amount-out').value === '' && window.__TEST_HOOKS__.state.swap.amountIn === ''`);
    assert.equal(flipCleared, true, 'Swap flip must clear amountIn, amountOut, and state');

    await cdp.clickReal('#swap-mode-limit-btn');
    await cdp.waitFor(`!document.getElementById('swap-limit-panel')?.classList.contains('hidden')`, 2000, 'limit panel visible');
    await cdp.clickReal('#swap-mode-market-btn');
    await cdp.waitFor(`!document.getElementById('swap-market-panel')?.classList.contains('hidden')`, 2000, 'market panel visible');
  });

  test('E2E 5: Perps list scroll -> click bottom market -> trade detail starts at top (y=0) -> back restores scroll', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 30`, 4000, 'perp overview rows >= 30');

    await cdp.evalJs(`(() => {
      const items = document.querySelectorAll('#perp-overview-list .perp-overview-row');
      items[items.length - 1].scrollIntoView({ block: 'center' });
      if ((window.scrollY || 0) === 0) window.scrollTo(0, 1200);
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 80));
    const scrolledY = await cdp.evalJs(`window.scrollY || document.documentElement.scrollTop || 0`);
    assert.ok(scrolledY > 200, `Expected scrolledY > 200 after scrolling to bottom market, got ${scrolledY}`);

    await cdp.evalJs(`(() => {
      const items = document.querySelectorAll('#perp-overview-list .perp-overview-row');
      items[items.length - 1].click();
      return true;
    })()`);
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'perp trade panel visible');
    await new Promise((r) => setTimeout(r, 80));

    const detailScrollY = await cdp.evalJs(`window.scrollY || document.documentElement.scrollTop || 0`);
    assert.equal(detailScrollY, 0, `Perp trade detail MUST start at top (scrollY === 0), got ${detailScrollY}`);

    await cdp.clickReal('#btn-perp-back');
    await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 2000, 'perp overview panel restored');
    await new Promise((r) => setTimeout(r, 120));

    const restoredScrollY = await cdp.evalJs(`window.scrollY || document.documentElement.scrollTop || 0`);
    assert.ok(restoredScrollY > 150, `Expected overview scrollY > 150 restored on back, got ${restoredScrollY}`);
  });

  test('E2E 6: Perps trade declarative active classes, dual unit toggle, and negative TP guard', async () => {
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'perp trade panel visible');

    await cdp.clickReal('#perp-interval-pills [data-iv="1h"]');
    await cdp.clickReal('#perp-mode-cross');
    await new Promise((r) => setTimeout(r, 80));
    const activeOk = await cdp.evalJs(`Boolean(document.querySelector('#perp-interval-pills [data-iv="1h"]')?.classList.contains('active') && document.getElementById('perp-mode-cross')?.classList.contains('active'))`);
    assert.equal(activeOk, true, 'PerpsView declarative active classes must update on interval/margin click');

    const unitBefore = await cdp.evalJs(`document.getElementById('btn-perp-input-unit')?.textContent?.trim()`);
    await cdp.clickReal('#btn-perp-input-unit');
    const unitAfter = await cdp.evalJs(`document.getElementById('btn-perp-input-unit')?.textContent?.trim()`);
    assert.notEqual(unitBefore, unitAfter, 'Clicking input unit toggle must switch between USDC and Coin');
    // Toggle back to USDC margin mode so '10' means 10 USDC (within $100 mock withdrawable)
    await cdp.clickReal('#btn-perp-input-unit');

    const attemptsBefore = perpOrderAttempts;
    await cdp.typeReal('#perp-margin-input', '10');
    await cdp.typeReal('#perp-tp-input', '-5');
    await cdp.waitFor(`document.getElementById('btn-perp-submit-long')?.disabled === false`, 2000, '#btn-perp-submit-long enabled after margin input');
    const submitEnabled = await cdp.evalJs(`document.getElementById('btn-perp-submit-long')?.disabled === false`);
    assert.equal(submitEnabled, true, '#btn-perp-submit-long must be enabled before submitting negative TP');
    await cdp.clickReal('#btn-perp-submit-long');
    await cdp.waitFor(`(document.getElementById('toast')?.textContent || '').trim().length > 0`, 2000, 'negative TP rejection toast');
    const tpToast = await cdp.evalJs(`(document.getElementById('toast')?.textContent || '').trim()`);
    assert.match(tpToast, /止盈价必须为大于 0|Take profit price must be.*greater than 0/i, `Negative TP must show rejection toast, got "${tpToast}"`);
    assert.equal(perpOrderAttempts, attemptsBefore, 'Negative TP must be blocked locally before any exchange API call');

    await cdp.clickReal('#btn-perp-back');
  });

  test('E2E 6b: Earn tab opens staking pools and clicking pool card opens #sheet-earn-stake cleanly', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'home view visible');

    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(4)');
    await cdp.waitFor(`!document.getElementById('view-earn')?.classList.contains('hidden')`, 2000, 'earn view visible');
    await cdp.waitFor(`document.querySelectorAll('#staking-pools-list .staking-pool-card[data-action="select-staking-pool"]').length > 0`, 3000, 'staking pool cards rendered');

    await cdp.clickReal('#staking-pools-list .staking-pool-card[data-action="select-staking-pool"]');
    await cdp.waitFor(`document.getElementById('sheet-earn-stake')?.classList.contains('open')`, 2000, 'earn stake sheet open');
    const stakeTitle = await cdp.evalJs(`(document.querySelector('#sheet-earn-stake .sheet-title')?.textContent || '').trim()`);
    assert.ok(stakeTitle.length > 0, 'Earn stake sheet must display a non-empty title');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-earn-stake')?.classList.contains('open')`, 2000, 'earn stake sheet closed');
    const lockLeaked = await cdp.evalJs(`document.body.classList.contains('sheet-open') || document.documentElement.classList.contains('sheet-open')`);
    assert.equal(lockLeaked, false, 'Closing Earn stake sheet must clear scroll lock');
  });

  test('E2E 7: Hub tool sheets (DApp browser, WalletConnect, Contacts) open & close without scroll lock leak', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.waitFor(`!document.getElementById('view-hub')?.classList.contains('hidden')`, 2000, 'hub view visible');

    for (const [triggerSel, sheetId] of [
      ['#hub-dapp-browser-btn', 'sheet-dapp-browser'],
      ['#view-hub [data-i18n="hub.wcTitle"]', 'sheet-walletconnect'],
      ['#view-hub [data-i18n="hub.contactsTitle"]', 'sheet-contacts']
    ]) {
      await cdp.evalJs(`document.querySelector(${JSON.stringify(triggerSel)})?.closest('button')?.click()`);
      await cdp.waitFor(`document.getElementById(${JSON.stringify(sheetId)})?.classList.contains('open')`, 2000, `${sheetId} open`);
      await cdp.clickReal('#sheet-backdrop');
      await cdp.waitFor(`!document.getElementById(${JSON.stringify(sheetId)})?.classList.contains('open')`, 2000, `${sheetId} closed`);
    }
    const lockLeaked = await cdp.evalJs(`document.body.classList.contains('sheet-open') || document.documentElement.classList.contains('sheet-open')`);
    assert.equal(lockLeaked, false, 'Closing all sheets must clear scroll lock');
  });

  test('E2E 7b: Deep Mining Pro sheet opens with real telemetry host, no console errors, closes without scroll-lock leak', async () => {
    const beforeErrors = { page: pageErrors.length, console: consoleErrors.length };
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.waitFor(`!document.getElementById('view-hub')?.classList.contains('hidden')`, 2000, 'hub view visible');

    await cdp.evalJs(`document.querySelector('#view-hub [data-i18n="hub.miningMenuTitle"]')?.closest('button')?.click()`);
    await cdp.waitFor(`document.getElementById('sheet-mining-pro')?.classList.contains('open')`, 3000, 'mining sheet open');

    const title = await cdp.evalJs(`(document.querySelector('#sheet-mining-pro .sheet-title')?.textContent || '').trim()`);
    assert.ok(title.length > 0, 'Mining sheet must display a non-empty title');

    // 迁移后网络遥测改由 Chains/Domain 组装：KPI 必须由 Preact 面板真实挂载（不是空白/未定义）
    await cdp.waitFor(`document.querySelectorAll('#mining-network-bar *').length > 0`, 4000, 'mining network bar rendered');
    await cdp.waitFor(`Boolean(document.getElementById('mining-kpi-30m') && document.getElementById('mining-kpi-30m').textContent.trim())`, 4000, 'mining KPI filled');

    const kpi = await cdp.evalJs(`(() => ({
      h30m: (document.getElementById('mining-kpi-30m')?.textContent || '').trim(),
      unpaid: (document.getElementById('mining-kpi-unpaid')?.textContent || '').trim(),
      threshold: (document.getElementById('mining-threshold-label')?.textContent || '').trim(),
      navText: (document.getElementById('mining-network-bar')?.textContent || '').trim()
    }))()`);
    assert.ok(kpi.h30m.length > 0, '30m hashrate KPI must render a value or --');
    assert.ok(kpi.unpaid.length > 0, 'unpaid KPI must render a value or --');
    assert.ok(kpi.threshold.length > 0, 'threshold label must render a value or --');
    assert.ok(kpi.navText.length > 0, 'network bar must render real telemetry rows');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-mining-pro')?.classList.contains('open')`, 2000, 'mining sheet closed');
    const lockLeaked = await cdp.evalJs(`document.body.classList.contains('sheet-open') || document.documentElement.classList.contains('sheet-open')`);
    assert.equal(lockLeaked, false, 'Closing mining sheet must clear scroll lock');

    assert.equal(pageErrors.length, beforeErrors.page, `mining sheet raised page errors: ${pageErrors.slice(beforeErrors.page).join(' | ')}`);
    assert.equal(consoleErrors.length, beforeErrors.console, `mining sheet raised console errors: ${consoleErrors.slice(beforeErrors.console).join(' | ')}`);
  });

  test('E2E 8: Real header language button toggles zh <-> en with zero developer jargon', async () => {
    await cdp.clickReal('#header-lang-btn');
    await new Promise((r) => setTimeout(r, 100));
    const enCheck = await cdp.evalJs(`(() => {
      const navTexts = Array.from(document.querySelectorAll('.bottom-nav .nav-item')).map(el => el.textContent.trim()).join('|');
      const bodyText = document.body.innerText || '';
      return { navTexts, hasJargon: /\\b(WebView|CORS|HTTP 403|HTTP 429|RPC Error)\\b/i.test(bodyText) };
    })()`);
    assert.ok(/Swap|Wallet/i.test(enCheck.navTexts), `Expected English nav labels, got ${enCheck.navTexts}`);
    assert.equal(enCheck.hasJargon, false, 'Rendered English UI must contain zero developer jargon');

    await cdp.clickReal('#header-lang-btn');
    await new Promise((r) => setTimeout(r, 100));
    const zhNav = await cdp.evalJs(`Array.from(document.querySelectorAll('.bottom-nav .nav-item')).map(el => el.textContent.trim()).join('|')`);
    assert.ok(/闪兑|资产/.test(zhNav), `Expected Chinese nav labels, got ${zhNav}`);
  });

  test('E2E 9: Upstream HTTP 429/500 fault injection recovers cleanly without stuck loading button', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'home view visible');

    injectFaults = true;
    try {
      await cdp.clickReal('#btn-home-refresh');
      await cdp.waitFor(`document.getElementById('btn-home-refresh')?.disabled === false`, 6000, 'refresh button re-enabled after 429/500');
    } finally {
      injectFaults = false;
    }
    const recovery = await cdp.evalJs(`({
      btnDisabled: Boolean(document.getElementById('btn-home-refresh')?.disabled),
      btnText: (document.getElementById('btn-home-refresh')?.textContent || '').trim(),
      homeVisible: !document.getElementById('view-wallet')?.classList.contains('hidden'),
      toastTxt: (document.getElementById('toast')?.textContent || '').trim()
    })`);
    assert.equal(recovery.btnDisabled, false, 'Refresh button must be re-enabled after 429/500');
    assert.match(recovery.btnText, /刷新|Refresh/i, `Refresh button text must recover, got "${recovery.btnText}"`);
    assert.equal(recovery.homeVisible, true, 'Home view must remain visible after 429/500 fault');
    assert.equal(/\b(HTTP 500|HTTP 429|TypeError|ECONNREFUSED)\b/i.test(recovery.toastTxt), false, `Fault toast must be sanitized: ${recovery.toastTxt}`);
  });

  test('E2E 10: SendFeeSummaryPanel VDOM survives closeAllSheets() and re-renders fee preview on reopen', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'home view visible for P1-4');

    const crossAddr = '0x2222222222222222222222222222222222222222';
    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet open 1st time');
    await cdp.typeReal('#send-recipient-input', crossAddr);
    await cdp.typeReal('#send-amount-input', '1');
    await cdp.waitFor(`(() => {
      const el = document.getElementById('send-route-preview');
      return Boolean(el && !el.classList.contains('hidden') && (el.textContent || '').trim().length > 0);
    })()`, 3000, '#send-route-preview rendered 1st time');
    const firstPreview = await cdp.evalJs(`(document.getElementById('send-route-preview')?.textContent || '').trim()`);
    assert.match(firstPreview, /NEAR.*➔/i, `1st preview must render route label, got "${firstPreview}"`);
    assert.match(firstPreview, /0\.25%/, `1st preview must render fee %, got "${firstPreview}"`);

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed after 1st preview');

    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet reopened');
    // Populate both recipient and amount before dispatching a single input event so
    // SendFeeSummaryPanel diffs directly with visible=true instead of resetting via visible=false.
    await cdp.evalJs(`(() => {
      const recipientEl = document.getElementById('send-recipient-input');
      const amountEl = document.getElementById('send-amount-input');
      if (!recipientEl || !amountEl) throw new Error('Missing send inputs on reopen');
      recipientEl.focus();
      recipientEl.value = ${JSON.stringify(crossAddr)};
      amountEl.value = '1';
      recipientEl.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.waitFor(`(() => {
      const el = document.getElementById('send-route-preview');
      return Boolean(el && !el.classList.contains('hidden') && (el.textContent || '').trim().length > 0);
    })()`, 3000, '#send-route-preview rendered after closeAllSheets');
    const secondPreview = await cdp.evalJs(`(document.getElementById('send-route-preview')?.textContent || '').trim()`);
    assert.match(secondPreview, /NEAR.*➔/i, `Reopened preview must still render route label, got "${secondPreview}"`);
    assert.match(secondPreview, /0\.25%/, `Reopened preview must still render fee %, got "${secondPreview}"`);

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed after P1-4');
  });

  test('E2E 11: DApp browser ERC-20 unlimited approval risk banner & eth_sign blind-sign second confirm', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.waitFor(`!document.getElementById('view-hub')?.classList.contains('hidden')`, 2000, 'hub view visible for DApp test');

    await cdp.evalJs(`(() => {
      const listeners = {};
      window.__e2eDAppResponses = [];
      window.__e2eEmitDAppBridge = (ev) => {
        (listeners.bridgeMessage || []).forEach((fn) => fn(ev));
      };
      window.Capacitor = window.Capacitor || {};
      window.Capacitor.Plugins = window.Capacitor.Plugins || {};
      window.Capacitor.Plugins.NativeDAppBrowser = {
        addListener: (name, fn) => {
          listeners[name] = listeners[name] || [];
          listeners[name].push(fn);
          return { remove: () => {} };
        },
        openUrl: async () => {},
        setOverlayVisible: async () => {},
        emitProviderEvent: async () => {},
        sendResponse: async (res) => { window.__e2eDAppResponses.push(res); }
      };
    })()`);

    await cdp.evalJs(`document.querySelector('#hub-dapp-browser-btn')?.closest('button')?.click()`);
    await cdp.waitFor(`document.getElementById('sheet-dapp-browser')?.classList.contains('open')`, 2000, 'dapp browser sheet open');
    await cdp.typeReal('#dapp-url-input', 'https://near.com');
    await cdp.clickReal('#btn-dapp-open');
    await cdp.waitFor(`!document.getElementById('sheet-dapp-browser')?.classList.contains('open')`, 2000, 'dapp browser sheet closed on launch');

    const spender = '0x2222222222222222222222222222222222222222';
    const approveCalldata = '0x095ea7b3' + '2222222222222222222222222222222222222222'.padStart(64, '0') + 'f'.repeat(64);
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      w.nativeBalances = w.nativeBalances || {};
      window.__e2ePrevEthBal = w.nativeBalances.eth;
      w.nativeBalances.eth = 1.0;
      window.__e2eEmitDAppBridge({
        id: 'e2e-approve-1',
        namespace: 'evm',
        method: 'eth_sendTransaction',
        origin: 'https://near.com',
        params: [{
          from: w.mpcEvmAddress || w.evmAddress,
          to: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
          value: '0x0',
          data: ${JSON.stringify(approveCalldata)}
        }]
      });
    })()`);

    await cdp.waitFor(`document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 3000, 'dapp approve sheet open for ERC-20 approve');
    const approveUi = await cdp.evalJs(`(() => {
      const banner = document.getElementById('dapp-approve-risk-banner');
      const detail = document.getElementById('dapp-approve-detail');
      const rect = banner ? banner.getBoundingClientRect() : null;
      return {
        bannerVisible: Boolean(banner && rect && rect.width > 0 && rect.height > 0),
        bannerText: (banner?.textContent || '').trim(),
        detailText: (detail?.textContent || '').trim()
      };
    })()`);
    assert.equal(approveUi.bannerVisible, true, '#dapp-approve-risk-banner must be visible for unlimited ERC-20 approve');
    assert.ok(approveUi.bannerText.length > 0, 'Risk banner must have non-empty warning text');
    assert.ok(approveUi.detailText.includes(spender), `Detail must include decoded spender ${spender}, got "${approveUi.detailText}"`);
    assert.match(approveUi.detailText, /Unlimited Approval|无限授权/i, `Detail must indicate unlimited approval, got "${approveUi.detailText}"`);

    await cdp.clickReal('#btn-dapp-reject');
    await cdp.waitFor(`!document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 2000, 'dapp approve sheet closed after reject');
    await cdp.waitFor(`window.__e2eDAppResponses.some((r) => r.id === 'e2e-approve-1')`, 2000, 'approve reject response sent');
    const approveResp = await cdp.evalJs(`window.__e2eDAppResponses.find((r) => r.id === 'e2e-approve-1')`);
    assert.ok(approveResp && approveResp.errorJson && !approveResp.resultJson, 'Rejected ERC-20 approve must return errorJson and no resultJson');

    const digest = '0x' + 'ab'.repeat(32);
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      window.__e2eEmitDAppBridge({
        id: 'e2e-eth-sign-1',
        namespace: 'evm',
        method: 'eth_sign',
        origin: 'https://near.com',
        params: [w.mpcEvmAddress || w.evmAddress, ${JSON.stringify(digest)}]
      });
    })()`);

    await cdp.waitFor(`document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 3000, 'dapp approve sheet open for eth_sign');
    const blindBannerVisible = await cdp.evalJs(`(() => {
      const banner = document.getElementById('dapp-approve-risk-banner');
      const rect = banner ? banner.getBoundingClientRect() : null;
      return Boolean(banner && rect && rect.width > 0 && rect.height > 0 && (banner.textContent || '').trim().length > 0);
    })()`);
    assert.equal(blindBannerVisible, true, '#dapp-approve-risk-banner must be visible for eth_sign');

    await cdp.clickReal('#btn-dapp-confirm');
    await cdp.waitFor(`document.getElementById('sheet-confirm-dialog')?.classList.contains('open')`, 2000, 'second confirm danger dialog open for eth_sign');
    await cdp.clickReal('#btn-confirm-dialog-cancel');
    await cdp.waitFor(`!document.getElementById('sheet-confirm-dialog')?.classList.contains('open')`, 2000, 'second confirm dialog closed after cancel');
    await cdp.waitFor(`!document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 2000, 'dapp approve sheet closed after blind sign cancel');
    await cdp.waitFor(`window.__e2eDAppResponses.some((r) => r.id === 'e2e-eth-sign-1')`, 2000, 'eth_sign reject response sent');
    const blindResp = await cdp.evalJs(`window.__e2eDAppResponses.find((r) => r.id === 'e2e-eth-sign-1')`);
    assert.ok(blindResp && blindResp.errorJson && !blindResp.resultJson, 'Cancelled eth_sign must reject with errorJson and never sign');
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      if (w && w.nativeBalances) w.nativeBalances.eth = window.__e2ePrevEthBal;
    })()`);
  });

  test('E2E 12: All tabs (wallet, swap, perp, earn, hub) fit 375px viewport with zero uncaught page or console errors', async () => {
    for (const tab of ['wallet', 'swap', 'perp', 'hub']) {
      await cdp.clickReal(`.bottom-nav .nav-item[data-tab="${tab}"]`);
      await new Promise((r) => setTimeout(r, 100));
      const fits = await cdp.evalJs(`document.documentElement.scrollWidth <= 375`);
      assert.equal(fits, true, `Tab ${tab} must fit 375px width without horizontal overflow`);
    }
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(4)');
    await cdp.waitFor(`!document.getElementById('view-earn')?.classList.contains('hidden')`, 2000, 'earn view visible in width check');
    const earnFits = await cdp.evalJs(`document.documentElement.scrollWidth <= 375`);
    assert.equal(earnFits, true, 'Tab earn must fit 375px width without horizontal overflow');

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
  });

  test('E2E 13: Limit orders real click #btn-refresh-limit-orders with concurrent silent refresh recovers enabled state (no deadlock)', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="swap"]');
    await cdp.clickReal('#swap-mode-limit-btn');
    await cdp.waitFor(`!document.getElementById('swap-limit-panel')?.classList.contains('hidden')`, 2000, 'limit panel visible');
    await cdp.waitFor(`Boolean(document.getElementById('btn-refresh-limit-orders'))`, 2000, 'limit refresh button present');

    // Inject a 150ms delay on window.fetch for limit order RPC calls so user click (first) & silent refresh (second) overlap
    await cdp.evalJs(`(() => {
      window.__e2eOrigFetchForLimit = window.fetch;
      window.fetch = async (url, opts) => {
        const u = String(url || '');
        if (u.includes('near.org') || u.includes('jup.ag') || u.includes('cow.fi')) {
          await new Promise((r) => setTimeout(r, 150));
        }
        return window.__e2eOrigFetchForLimit(url, opts);
      };
    })()`);

    // Real user click FIRST (showFeedback=true, smaller reqSeq), then concurrent silent refresh (showFeedback=false, larger reqSeq)
    await cdp.clickReal('#btn-refresh-limit-orders');
    await cdp.evalJs(`window.__TEST_HOOKS__.ui.refreshLimitOrdersAsync(false)`);
    await cdp.waitFor(`(() => {
      const btn = document.getElementById('btn-refresh-limit-orders');
      return Boolean(btn && !btn.disabled && !/刷新中|Refreshing/i.test(btn.textContent || ''));
    })()`, 5000, 'limit refresh button recovered enabled state after concurrent refresh');

    const btnState = await cdp.evalJs(`(() => {
      const btn = document.getElementById('btn-refresh-limit-orders');
      return { disabled: Boolean(btn && btn.disabled), text: (btn && btn.textContent || '').trim() };
    })()`);
    assert.equal(btnState.disabled, false, '#btn-refresh-limit-orders must not deadlock disabled');
    assert.ok(btnState.text.length > 0 && !/刷新中|Refreshing/i.test(btnState.text), `Button text must restore, got "${btnState.text}"`);

    // Verify a second real click also works cleanly
    await cdp.clickReal('#btn-refresh-limit-orders');
    await cdp.waitFor(`!document.getElementById('btn-refresh-limit-orders')?.disabled`, 5000, 'second click recovers');

    await cdp.evalJs(`(() => {
      if (window.__e2eOrigFetchForLimit) {
        window.fetch = window.__e2eOrigFetchForLimit;
        delete window.__e2eOrigFetchForLimit;
      }
    })()`);
    await cdp.clickReal('#swap-mode-market-btn');
  });

  test('E2E 14: Perps K-line real touchstart/touchend tap on candle shows crosshair/detail immediately with zero horizontal overflow', async () => {
    await cdp.evalJs(`(() => {
      window.__e2eOrigFetchForCandles = window.fetch;
      window.fetch = async (url, opts) => {
        if (String(url || '').includes('hyperliquid.xyz/info') && opts && opts.body) {
          try {
            const parsed = JSON.parse(opts.body);
            if (parsed && parsed.type === 'candleSnapshot') {
              const now = Date.now();
              const candles = Array.from({ length: 30 }, (_, i) => {
                const base = 95000 + (i % 5) * 40;
                return { t: now - (30 - i) * 900000, o: String(base), h: String(base + 120), l: String(base - 80), c: String(base + 60), v: String(120 + i) };
              });
              return new Response(JSON.stringify(candles), { status: 200, headers: { 'content-type': 'application/json' } });
            }
          } catch (_) {}
        }
        return window.__e2eOrigFetchForCandles(url, opts);
      };
    })()`);
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 10`, 4000, 'perp overview rows loaded');
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`(() => {
      const el = document.getElementById('perp-chart-svg');
      return Boolean(el && el.querySelector('canvas.perp-chart-canvas') && Number(el.dataset.candleCount || 0) >= 10);
    })()`, 4000, 'perp candles rendered');

    const chartRect = await cdp.evalJs(`(() => {
      const el = document.getElementById('perp-chart-svg');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`);
    assert.ok(chartRect && chartRect.width > 100 && chartRect.height > 80, 'Perp chart container must have valid bounding box');

    // Swallow synthetic click on #perp-chart-svg in capture phase (simulating iOS WKWebView) so only onTouchEnd direct tap can succeed
    await cdp.evalJs(`(() => {
      const el = document.getElementById('perp-chart-svg');
      window.__e2eSwallowChartClick = (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      if (el) el.addEventListener('click', window.__e2eSwallowChartClick, true);
    })()`);

    const tapX = Math.round(chartRect.left + chartRect.width * 0.5);
    const tapY = Math.round(chartRect.top + chartRect.height * 0.5);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: tapX, y: tapY, id: 1 }]
    });
    await new Promise((r) => setTimeout(r, 40));
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: []
    });

    await cdp.waitFor(`(() => {
      const host = document.getElementById('perp-chart-svg');
      const det = document.getElementById('perp-candle-detail');
      const chVisible = Boolean(host && host.querySelector('canvas.perp-chart-canvas') && host.dataset.selectedIdx !== undefined && host.dataset.selectedIdx !== '');
      const hasOhlc = Boolean(det && !det.classList.contains('hidden') && det.classList.contains('is-inspecting') && /开盘|Open|95,?000/i.test(det.textContent || ''));
      return chVisible && hasOhlc;
    })()`, 3000, 'crosshair and OHLC detail visible after real touch tap');

    // Tapping outside the K-line chart immediately closes the candle detail HUD & crosshair
    await cdp.clickReal('#perp-mark-px');
    await cdp.waitFor(`(() => {
      const host = document.getElementById('perp-chart-svg');
      const det = document.getElementById('perp-candle-detail');
      return Boolean(det && det.classList.contains('hidden') && !det.classList.contains('is-inspecting') && host && (host.dataset.selectedIdx || '') === '');
    })()`, 2000, 'tapping outside K-line chart closes detail HUD immediately');

    const noOverflow = await cdp.evalJs(`document.documentElement.scrollWidth <= 375`);
    assert.equal(noOverflow, true, 'Perps K-line view must have zero horizontal overflow after touch tap');
    await cdp.evalJs(`(() => {
      const el = document.getElementById('perp-chart-svg');
      if (el && window.__e2eSwallowChartClick) {
        el.removeEventListener('click', window.__e2eSwallowChartClick, true);
        delete window.__e2eSwallowChartClick;
      }
      if (window.__e2eOrigFetchForCandles) {
        window.fetch = window.__e2eOrigFetchForCandles;
        delete window.__e2eOrigFetchForCandles;
      }
    })()`);
    await cdp.clickReal('#btn-perp-back');
  });

  test('E2E 15: Multi-wallet manager delete-wallet real click triggers confirm dialog and removes wallet cleanly', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'home view visible for E2E 15');

    await cdp.clickReal('#header-account-pill');
    await cdp.waitFor(`document.getElementById('sheet-wallets')?.classList.contains('open')`, 2000, 'wallet switcher open');
    const initialDeleteCount = await cdp.evalJs(`document.querySelectorAll('#wallets-switcher-list [data-action="delete-wallet"]').length`);
    assert.equal(initialDeleteCount, 0, 'Single wallet must not show delete button');

    await cdp.clickReal('#sheet-wallets [data-i18n="sheet.walletsCreateBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-create-panel')?.classList.contains('hidden')`, 2000, 'additional wallet create panel visible');
    await cdp.typeReal('#onboard-create-name', 'Temp Wallet 2');
    await cdp.clickReal('#btn-confirm-create-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 5000, 'returned to wallet view after creating 2nd wallet');
    await cdp.waitFor(`document.getElementById('btn-home-refresh')?.disabled === false`, 6000, '2nd wallet balance sync settled');

    await cdp.clickReal('#header-account-pill');
    await cdp.waitFor(`document.getElementById('sheet-wallets')?.classList.contains('open')`, 2000, 'wallet switcher reopened with 2 wallets');
    const tempWalletId = await cdp.evalJs(`(() => {
      const raw = localStorage.getItem('near_ca_wallets_v1');
      const parsed = JSON.parse(raw || '{}');
      const arr = Array.isArray(parsed?.wallets) ? parsed.wallets : (Array.isArray(parsed) ? parsed : []);
      const found = arr.find((w) => w && w.name === 'Temp Wallet 2');
      return found ? found.id : '';
    })()`);
    assert.ok(tempWalletId, 'Temp Wallet 2 must be persisted before deletion');

    await cdp.clickReal(`#wallets-switcher-list [data-action="delete-wallet"][data-wallet-id="${tempWalletId}"]`);
    await cdp.waitFor(`document.getElementById('sheet-confirm-dialog')?.classList.contains('open')`, 2000, 'delete wallet confirm dialog open');
    const confirmMeta = await cdp.evalJs(`(() => {
      const msg = (document.getElementById('confirm-dialog-message')?.textContent || '').trim();
      const cancelBtn = document.getElementById('btn-confirm-dialog-cancel');
      const cs = cancelBtn ? getComputedStyle(cancelBtn) : null;
      const rect = cancelBtn ? cancelBtn.getBoundingClientRect() : null;
      return {
        msg,
        hasGhostClass: Boolean(cancelBtn && cancelBtn.classList.contains('btn-ghost')),
        width: rect ? rect.width : 0,
        height: rect ? rect.height : 0,
        bg: cs ? cs.backgroundColor : '',
        borderTopWidth: cs ? cs.borderTopWidth : '',
        color: cs ? cs.color : ''
      };
    })()`);
    assert.ok(confirmMeta.msg.includes('Temp Wallet 2'), `Confirm dialog must name target wallet, got "${confirmMeta.msg}"`);
    assert.equal(confirmMeta.hasGhostClass, true, 'Confirm dialog cancel button must use .btn-ghost');
    assert.ok(confirmMeta.width > 40 && confirmMeta.height > 25, `.btn-ghost must have non-zero dimensions (${confirmMeta.width}x${confirmMeta.height})`);
    assert.notEqual(confirmMeta.bg, 'rgba(0, 0, 0, 0)', '.btn-ghost must have dark-theme translucent background');
    assert.equal(confirmMeta.borderTopWidth, '1px', '.btn-ghost must have 1px border');
    assert.notEqual(confirmMeta.color, 'rgb(0, 0, 0)', '.btn-ghost text color must not fallback to black');

    await cdp.clickReal('#btn-confirm-dialog-ok');
    await cdp.waitFor(`!document.getElementById('sheet-confirm-dialog')?.classList.contains('open')`, 2000, 'delete confirm dialog closed');
    await cdp.waitFor(`document.querySelectorAll('#wallets-switcher-list [data-action="delete-wallet"]').length === 0`, 3000, 'delete button removed when 1 wallet remains');

    const remainingWallets = await cdp.evalJs(`(() => {
      const raw = localStorage.getItem('near_ca_wallets_v1');
      const parsed = JSON.parse(raw || '{}');
      const arr = Array.isArray(parsed?.wallets) ? parsed.wallets : (Array.isArray(parsed) ? parsed : []);
      return arr.map((w) => w.name);
    })()`);
    assert.deepEqual(remainingWallets, ['Real E2E Wallet'], 'Only Real E2E Wallet must remain after deleting Temp Wallet 2');

    await cdp.waitFor(`document.getElementById('btn-home-refresh')?.disabled === false`, 6000, 'active wallet restored balance sync settled');
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-wallets')?.classList.contains('open')`, 2000, 'wallet switcher closed');
  });

  test('E2E 16: Receive sheet #receive-addr-value handles QTC error then clean EVM/NEAR display and copy without -- pollution', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'home view visible for E2E 16');

    await cdp.evalJs(`(() => {
      window.__e2eCopiedTexts = [];
      try {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (txt) => { window.__e2eCopiedTexts.push(String(txt)); }
          }
        });
      } catch (_) {}
    })()`);

    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(2)');
    await cdp.waitFor(`document.getElementById('sheet-receive')?.classList.contains('open')`, 2000, 'receive sheet open for E2E 16');

    // Trigger QTC fetch failure via fault injection
    injectFaults = true;
    try {
      await cdp.clickReal('#receive-network-pills [data-action="select-receive-network"][data-net="qtc"]');
      await cdp.waitFor(`document.getElementById('receive-addr-value')?.dataset?.error === '1' && Boolean(document.querySelector('#receive-addr-value button[data-net="qtc"]'))`, 4000, 'QTC error state & retry button rendered');
    } finally {
      injectFaults = false;
    }

    // Click Retry button inside #receive-addr-value and verify clean QTC deposit address without --
    await cdp.clickReal('#receive-addr-value button[data-net="qtc"]');
    await cdp.waitFor(`(document.getElementById('receive-addr-value')?.textContent || '').trim() === 'e2e-deposit.near'`, 4000, 'QTC retry resolved clean depositAddress');
    const qtcRecovered = await cdp.evalJs(`(() => {
      const el = document.getElementById('receive-addr-value');
      return {
        text: (el?.textContent || '').trim(),
        err: el?.dataset?.error || '',
        loading: el?.dataset?.loading || ''
      };
    })()`);
    assert.equal(qtcRecovered.text, 'e2e-deposit.near');
    assert.equal(qtcRecovered.err, '');
    assert.equal(qtcRecovered.loading, '');

    // Switch to EVM and verify clean address display + clipboard copy (no -- concatenation or stale retry button)
    await cdp.clickReal('#receive-network-pills [data-action="select-receive-network"][data-net="evm"]');
    await cdp.waitFor(`/^0x[0-9a-f]{40}$/i.test((document.getElementById('receive-addr-value')?.textContent || '').trim())`, 2000, 'clean EVM receive address displayed');
    const evmReceiveState = await cdp.evalJs(`(() => {
      const el = document.getElementById('receive-addr-value');
      return {
        text: (el?.textContent || '').trim(),
        err: el?.dataset?.error || '',
        loading: el?.dataset?.loading || '',
        hasButton: Boolean(el && el.querySelector('button'))
      };
    })()`);
    assert.match(evmReceiveState.text, /^0x[0-9a-f]{40}$/i, `EVM receive address must be clean, got "${evmReceiveState.text}"`);
    assert.equal(evmReceiveState.text.includes('--'), false, 'EVM receive address must not have -- concatenation');
    assert.equal(evmReceiveState.err, '');
    assert.equal(evmReceiveState.loading, '');
    assert.equal(evmReceiveState.hasButton, false, 'Stale QTC retry button must be cleared on chain switch');

    await cdp.clickReal('#sheet-receive [data-i18n="sheet.receiveCopyBtn"]');
    await cdp.waitFor(`window.__e2eCopiedTexts.length >= 1`, 2000, 'EVM address copied');
    const copiedEvm = await cdp.evalJs(`window.__e2eCopiedTexts[window.__e2eCopiedTexts.length - 1]`);
    assert.equal(copiedEvm, evmReceiveState.text, 'Copied EVM address must exactly match displayed clean address');

    // Switch back to NEAR and verify clean display + copy
    await cdp.clickReal('#receive-network-pills [data-action="select-receive-network"][data-net="near"]');
    await cdp.waitFor(`/^[0-9a-f]{64}$|\\.near$/i.test((document.getElementById('receive-addr-value')?.textContent || '').trim())`, 2000, 'clean NEAR receive address displayed');
    const nearAddr = await cdp.evalJs(`(document.getElementById('receive-addr-value')?.textContent || '').trim()`);
    assert.equal(nearAddr.includes('--'), false, 'NEAR receive address must not have -- concatenation');
    await cdp.clickReal('#sheet-receive [data-i18n="sheet.receiveCopyBtn"]');
    await cdp.waitFor(`window.__e2eCopiedTexts.length >= 2`, 2000, 'NEAR address copied');
    const copiedNear = await cdp.evalJs(`window.__e2eCopiedTexts[window.__e2eCopiedTexts.length - 1]`);
    assert.equal(copiedNear, nearAddr, 'Copied NEAR address must match displayed clean address');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-receive')?.classList.contains('open')`, 2000, 'receive sheet closed');
  });

  test('E2E 17: Dark-theme CSS primitives (StatusBadge & EmptyState with spinner) render with real dark styles and non-zero sizes', async () => {
    // 1) StatusBadge via Send cross-chain preview
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet open for StatusBadge check');
    await cdp.typeReal('#send-recipient-input', '0x2222222222222222222222222222222222222222');
    await cdp.typeReal('#send-amount-input', '1');
    await cdp.waitFor(`Boolean(document.querySelector('#send-route-preview span.rounded-full'))`, 3000, 'StatusBadge rendered inside #send-route-preview');
    const badgeMetrics = await cdp.evalJs(`(() => {
      const el = document.querySelector('#send-route-preview span.rounded-full');
      const rect = el ? el.getBoundingClientRect() : null;
      const cs = el ? getComputedStyle(el) : null;
      return {
        width: rect ? rect.width : 0,
        height: rect ? rect.height : 0,
        bg: cs ? cs.backgroundColor : '',
        color: cs ? cs.color : '',
        radius: cs ? parseFloat(cs.borderTopLeftRadius || '0') : 0,
        whiteSpace: cs ? cs.whiteSpace : '',
        borderWidth: cs ? cs.borderTopWidth : ''
      };
    })()`);
    assert.ok(badgeMetrics.width > 20 && badgeMetrics.height > 12, `StatusBadge must have non-zero size (${badgeMetrics.width}x${badgeMetrics.height})`);
    assert.notEqual(badgeMetrics.bg, 'rgba(0, 0, 0, 0)', 'StatusBadge must have dark-theme background');
    assert.notEqual(badgeMetrics.color, 'rgb(0, 0, 0)', 'StatusBadge must have light text color');
    assert.ok(badgeMetrics.radius >= 100, `StatusBadge must be pill-rounded, got ${badgeMetrics.radius}`);
    assert.equal(badgeMetrics.whiteSpace, 'nowrap', 'StatusBadge must prevent line wrapping');
    assert.equal(badgeMetrics.borderWidth, '1px', 'StatusBadge must have 1px border');
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed');

    // 2) EmptyState via WalletConnect sheet + EmptyState loading spinner CSS check
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.waitFor(`!document.getElementById('view-hub')?.classList.contains('hidden')`, 2000, 'hub view visible for EmptyState check');
    await cdp.evalJs(`document.querySelector('#view-hub [data-i18n="hub.wcTitle"]')?.closest('button')?.click()`);
    await cdp.waitFor(`document.getElementById('sheet-walletconnect')?.classList.contains('open')`, 2000, 'walletconnect sheet open');
    await cdp.waitFor(`Boolean(document.querySelector('#wc-sessions-list .text-slate-200'))`, 2000, 'EmptyState rendered inside #wc-sessions-list');
    const emptyMetrics = await cdp.evalJs(`(() => {
      const wrap = document.querySelector('#wc-sessions-list > div');
      const title = document.querySelector('#wc-sessions-list .text-slate-200');
      const rect = wrap ? wrap.getBoundingClientRect() : null;
      const wCs = wrap ? getComputedStyle(wrap) : null;
      const tCs = title ? getComputedStyle(title) : null;
      // Probe EmptyState loading spinner class styling against loaded style.css
      const probe = document.createElement('span');
      probe.className = 'inline-block w-4 h-4 mb-2 rounded-full border-2 border-slate-500 border-t-emerald-400 animate-spin';
      wrap.appendChild(probe);
      const pRect = probe.getBoundingClientRect();
      const pCs = getComputedStyle(probe);
      const spinnerInfo = {
        width: pRect.width,
        height: pRect.height,
        borderTopColor: pCs.borderTopColor,
        borderLeftColor: pCs.borderLeftColor,
        radius: parseFloat(pCs.borderTopLeftRadius || '0'),
        animName: pCs.animationName
      };
      probe.remove();
      return {
        width: rect ? rect.width : 0,
        height: rect ? rect.height : 0,
        wrapColor: wCs ? wCs.color : '',
        titleColor: tCs ? tCs.color : '',
        textAlign: wCs ? wCs.textAlign : '',
        spinnerInfo
      };
    })()`);
    assert.ok(emptyMetrics.width > 100 && emptyMetrics.height > 30, `EmptyState must have non-zero size (${emptyMetrics.width}x${emptyMetrics.height})`);
    assert.equal(emptyMetrics.textAlign, 'center');
    assert.notEqual(emptyMetrics.wrapColor, 'rgb(0, 0, 0)', 'EmptyState muted text must be light slate');
    assert.notEqual(emptyMetrics.titleColor, 'rgb(0, 0, 0)', 'EmptyState title text must be light slate');
    assert.equal(emptyMetrics.spinnerInfo.width, 16, 'EmptyState spinner .w-4 must be 16px wide');
    assert.equal(emptyMetrics.spinnerInfo.height, 16, 'EmptyState spinner .h-4 must be 16px tall');
    assert.ok(emptyMetrics.spinnerInfo.radius >= 100, 'EmptyState spinner .rounded-full must be circular');
    assert.notEqual(emptyMetrics.spinnerInfo.borderTopColor, 'rgb(0, 0, 0)', 'EmptyState spinner top border must be emerald accent');
    assert.equal(emptyMetrics.spinnerInfo.animName, 'ptr-spin', 'EmptyState spinner .animate-spin must bind ptr-spin animation');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-walletconnect')?.classList.contains('open')`, 2000, 'walletconnect sheet closed');
  });

  test('E2E 18: Token detail/Perps scroll reset & restore + openSheet switching releases pending DApp approval', async () => {
    // 1) Token detail scroll reset on open & 2nd-level back restore
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'home view visible for E2E 18');
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      w.activityHistory = Array.from({ length: 8 }, (_, i) => ({
        id: 'e2e_tx_' + i,
        type: 'send',
        symbol: 'NEAR',
        chain: 'near',
        amount: 0.1 + i * 0.01,
        txHash: 'e2e_hash_' + i,
        status: 'SUCCESS',
        timestamp: Date.now() - i * 60000
      }));
    })()`);

    await cdp.clickReal('#home-unified-asset-list [data-action="open-token-detail"]');
    await cdp.waitFor(`document.getElementById('sheet-token-detail')?.classList.contains('open')`, 2000, 'token detail open');
    await cdp.waitFor(`!document.getElementById('token-detail-history-all-btn')?.classList.contains('hidden')`, 2000, 'history all button visible');
    const detailInitialTop = await cdp.evalJs(`document.querySelector('#sheet-token-detail .sheet-body').scrollTop`);
    assert.equal(detailInitialTop, 0, 'Token detail must open at scrollTop === 0');

    const scrolledDetail = await cdp.evalJs(`(() => {
      const body = document.querySelector('#sheet-token-detail .sheet-body');
      body.scrollTop = 140;
      return body.scrollTop;
    })()`);
    assert.ok(scrolledDetail > 0, `Expected scrollable token detail body, got scrollTop=${scrolledDetail}`);

    await cdp.clickReal('#token-detail-history-all-btn');
    await cdp.waitFor(`document.getElementById('sheet-tx-history')?.classList.contains('open')`, 2000, 'tx history sheet open');
    const historyTop = await cdp.evalJs(`document.querySelector('#sheet-tx-history .sheet-body').scrollTop`);
    assert.equal(historyTop, 0, 'Secondary tx history sheet must open at scrollTop === 0');

    await cdp.clickReal('#sheet-tx-history [data-i18n="common.back"]');
    await cdp.waitFor(`document.getElementById('sheet-token-detail')?.classList.contains('open')`, 2000, 'returned to token detail');
    await new Promise((r) => setTimeout(r, 60));
    const restoredDetailTop = await cdp.evalJs(`document.querySelector('#sheet-token-detail .sheet-body').scrollTop`);
    assert.ok(restoredDetailTop >= 100, `Back from history must restore token detail scrollTop, got ${restoredDetailTop}`);

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-token-detail')?.classList.contains('open')`, 2000, 'token detail closed');
    await cdp.clickReal('#home-unified-asset-list [data-action="open-token-detail"]');
    await cdp.waitFor(`document.getElementById('sheet-token-detail')?.classList.contains('open')`, 2000, 'token detail reopened');
    const reopenedTop = await cdp.evalJs(`document.querySelector('#sheet-token-detail .sheet-body').scrollTop`);
    assert.equal(reopenedTop, 0, 'Freshly reopened token detail must reset scrollTop to 0');
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-token-detail')?.classList.contains('open')`, 2000, 'token detail closed again');

    // 2) Perps market switch resets trade scroll to 0 & back restores overview scroll=0
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 10`, 3000, 'perp overview rows visible');
    await cdp.evalJs(`window.scrollTo(0, 0)`);
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'perp trade open');
    await cdp.evalJs(`window.scrollTo(0, 380)`);
    await cdp.clickReal('#perp-coin-btn');
    await cdp.waitFor(`document.getElementById('sheet-perp-markets')?.classList.contains('open')`, 2000, 'perp markets sheet open');
    await cdp.clickReal('#perp-market-list [data-action="select-perp-market"]:nth-child(2)');
    await cdp.waitFor(`!document.getElementById('sheet-perp-markets')?.classList.contains('open')`, 2000, 'perp markets sheet closed');
    await new Promise((r) => setTimeout(r, 80));
    const afterSelectY = await cdp.evalJs(`window.scrollY || document.documentElement.scrollTop || 0`);
    assert.equal(afterSelectY, 0, `selectPerpMarket must reset trade scroll to 0, got ${afterSelectY}`);

    await cdp.evalJs(`window.scrollTo(0, 320)`);
    await cdp.clickReal('#btn-perp-back');
    await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 2000, 'perp overview restored');
    await new Promise((r) => setTimeout(r, 80));
    const restoredOverviewY = await cdp.evalJs(`window.scrollY || document.documentElement.scrollTop || 0`);
    assert.equal(restoredOverviewY, 0, `backToPerpOverview must restore 0px overview scroll, got ${restoredOverviewY}`);

    // 3) openSheet switching while #sheet-dapp-approve is open rejects & releases bridge approval queue
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.evalJs(`(() => {
      window.__e2eDAppResponses = [];
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      if (w) {
        w.nativeBalances = w.nativeBalances || {};
        window.__e2ePrevEthBal18 = w.nativeBalances.eth;
        w.nativeBalances.eth = 1.0;
      }
    })()`);
    await cdp.evalJs(`document.querySelector('#hub-dapp-browser-btn')?.closest('button')?.click()`);
    await cdp.waitFor(`document.getElementById('sheet-dapp-browser')?.classList.contains('open')`, 2000, 'dapp sheet open');
    await cdp.typeReal('#dapp-url-input', 'https://near.com');
    await cdp.clickReal('#btn-dapp-open');
    await cdp.waitFor(`!document.getElementById('sheet-dapp-browser')?.classList.contains('open')`, 2000, 'dapp sheet closed');
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      window.__e2eEmitDAppBridge({
        id: 'e2e-switch-release-1',
        namespace: 'evm',
        method: 'eth_sendTransaction',
        origin: 'https://near.com',
        params: [{ from: w.mpcEvmAddress || w.evmAddress, to: '0x2222222222222222222222222222222222222222', value: '0x0', data: '0x' }]
      });
    })()`);
    await cdp.waitFor(`document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 3000, 'dapp approve open');

    // Switch sheet via real click on #header-account-pill (opens #sheet-wallets via openSheet)
    await cdp.clickReal('#header-account-pill');
    await cdp.waitFor(`document.getElementById('sheet-wallets')?.classList.contains('open') && !document.getElementById('sheet-dapp-approve')?.classList.contains('open')`, 2000, 'wallet sheet replaced dapp approve');
    await cdp.waitFor(`window.__e2eDAppResponses.some((r) => r.id === 'e2e-switch-release-1')`, 2000, 'pending DApp approval released with rejection');
    const releasedResp = await cdp.evalJs(`window.__e2eDAppResponses.find((r) => r.id === 'e2e-switch-release-1')`);
    assert.ok(releasedResp && releasedResp.errorJson && !releasedResp.resultJson, 'Switching away from #sheet-dapp-approve must reject & release bridge');
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      if (w && w.nativeBalances) w.nativeBalances.eth = window.__e2ePrevEthBal18;
    })()`);
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-wallets')?.classList.contains('open')`, 2000, 'wallet sheet closed');
  });

  test('E2E 19: vault dev migration encrypts legacy wallets, survives reload, and leaves no plaintext', async () => {
    const before = await cdp.evalJs(`(() => {
      const raw = localStorage.getItem('near_ca_wallets_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed?.wallets) ? parsed.wallets : (Array.isArray(parsed) ? parsed : []);
      const w = list[0] || null;
      return w ? { address: w.nearAddress || w.address || '', name: w.name || '' } : null;
    })()`);
    assert.ok(before && before.address, 'E2E 19 requires an existing legacy wallet');

    await cdp.evalJs(`localStorage.setItem('near_ca_vault_dev', '1')`);
    await cdp.send('Page.reload');
    await cdp.waitFor(`Boolean(localStorage.getItem('near_ca_vault_v1'))`, 10000, 'vault created after legacy migration');
    await cdp.waitFor(`window.__TEST_HOOKS__ && window.__TEST_HOOKS__.state && window.__TEST_HOOKS__.state.vaultInitialized === true`, 10000, 'vault runtime initialized');
    await cdp.waitFor(`!document.documentElement.classList.contains('nexus-locked')`, 8000, 'vault dev unlock');

    const migrated = await cdp.evalJs(`(() => {
      const vault = localStorage.getItem('near_ca_vault_v1');
      const publicRaw = localStorage.getItem('near_ca_wallet_public_v1');
      const legacy = localStorage.getItem('near_ca_wallets_v1');
      const publicState = publicRaw ? JSON.parse(publicRaw) : null;
      const w = publicState && publicState.wallets && publicState.wallets[0];
      return {
        hasVault: !!vault,
        hasPublic: !!publicRaw,
        hasLegacy: !!legacy,
        address: w ? (w.nearAddress || w.address || '') : '',
        hasMnemonicInPublic: !!(w && w.mnemonic)
      };
    })()`);
    assert.equal(migrated.hasVault, true, 'vault must be created');
    assert.equal(migrated.hasPublic, true, 'public wallet state must be written');
    assert.equal(migrated.hasLegacy, false, 'legacy plaintext must be removed after confirm');
    assert.equal(migrated.hasMnemonicInPublic, false, 'public state must not contain mnemonic');
    assert.equal(migrated.address, before.address, 'public address must survive migration');

    const unlockedSecret = await cdp.evalJs(`Boolean(window.__TEST_HOOKS__.state.getActiveWallet() && window.__TEST_HOOKS__.state.getActiveWallet().mnemonic)`);
    assert.equal(unlockedSecret, true, 'unlocked state should merge secrets for signing');

    await cdp.send('Page.reload');
    await cdp.waitFor(`Boolean(document.querySelector('#app-root')?.children.length)`, 8000, 'app remounted after vault reload');
    await cdp.waitFor(`window.__TEST_HOOKS__ && window.__TEST_HOOKS__.state && window.__TEST_HOOKS__.state.vaultInitialized === true`, 10000, 'vault runtime initialized after reload');
    await cdp.waitFor(`!document.documentElement.classList.contains('nexus-locked')`, 8000, 'vault auto unlock after reload');
    const afterReload = await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      return {
        address: w ? (w.nearAddress || w.address || '') : '',
        hasMnemonic: !!(w && w.mnemonic),
        hasLegacy: !!localStorage.getItem('near_ca_wallets_v1')
      };
    })()`);
    assert.equal(afterReload.address, before.address, 'address must survive vault reload');
    assert.equal(afterReload.hasMnemonic, true, 'vault must unlock after reload');
    assert.equal(afterReload.hasLegacy, false, 'plaintext must stay deleted after reload');

    await cdp.evalJs(`localStorage.removeItem('near_ca_vault_dev')`);
  });

  test('E2E 20: new-user onboarding creates a vault (no plaintext), reload keeps public-only + unlocks secrets', async () => {
    // 干净设备 + 显式 web vault 降级开关（模拟 native vault 可用时的同一路径）
    // 仅清 localStorage 会与上一页在途的 saveWallets() 竞态，见 resetToCleanDevice() 注释。
    await resetToCleanDevice(cdp, baseUrl);
    await cdp.waitFor(`!document.getElementById('view-onboarding')?.classList.contains('hidden') && Boolean(document.querySelector('#onboard-choice-panel [data-i18n="onboard.importBtn"]'))`, 6000, 'fresh onboarding on clean device');

    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 2000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'Vault Onboard Wallet');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home visible after vault onboarding');
    await cdp.waitFor(`Boolean(localStorage.getItem('near_ca_vault_v1'))`, 8000, 'vault created by onboarding');
    await cdp.waitFor(`window.__TEST_HOOKS__ && window.__TEST_HOOKS__.state && window.__TEST_HOOKS__.state.vaultInitialized === true`, 8000, 'vault initialized after onboarding');

    const created = await cdp.evalJs(`(() => {
      const vault = localStorage.getItem('near_ca_vault_v1');
      const publicRaw = localStorage.getItem('near_ca_wallet_public_v1');
      const publicState = publicRaw ? JSON.parse(publicRaw) : null;
      const w = publicState && publicState.wallets && publicState.wallets[0];
      let mnemonicAnywhere = false;
      for (let i = 0; i < localStorage.length; i += 1) {
        const val = localStorage.getItem(localStorage.key(i));
        if (val && val.indexOf('abandon abandon') !== -1) mnemonicAnywhere = true;
      }
      return {
        hasVault: !!vault,
        hasPublic: !!publicRaw,
        hasLegacy: !!localStorage.getItem('near_ca_wallets_v1'),
        walletCount: publicState && Array.isArray(publicState.wallets) ? publicState.wallets.length : 0,
        name: w ? (w.name || '') : '',
        address: w ? (w.nearAddress || w.address || '') : '',
        hasMnemonicInPublic: !!(w && w.mnemonic),
        mnemonicAnywhere,
        hasSecretInLiveState: !!(window.__TEST_HOOKS__.state.getActiveWallet() && window.__TEST_HOOKS__.state.getActiveWallet().mnemonic)
      };
    })()`);
    assert.equal(created.hasVault, true, 'onboarding must create the vault');
    assert.equal(created.hasPublic, true, 'public wallet state must be written');
    assert.equal(created.hasLegacy, false, 'onboarding must not leave plaintext near_ca_wallets_v1');
    assert.equal(created.walletCount, 1, 'public state must contain the imported wallet');
    assert.equal(created.name, 'Vault Onboard Wallet', 'imported wallet name must persist in public state');
    assert.match(created.address, /^[0-9a-f]{64}$/i, 'public state must keep the derived NEAR address');
    assert.equal(created.hasMnemonicInPublic, false, 'public state must not contain the mnemonic');
    assert.equal(created.mnemonicAnywhere, false, 'no localStorage value may contain the mnemonic');
    assert.equal(created.hasSecretInLiveState, true, 'unlocked session merges secrets for signing');

    // 重载：只读 public，锁定后解锁再合并 secret
    await cdp.send('Page.reload');
    await cdp.waitFor(`window.__TEST_HOOKS__ && window.__TEST_HOOKS__.state && window.__TEST_HOOKS__.state.vaultInitialized === true`, 10000, 'vault initialized after reload');
    await cdp.waitFor(`!document.documentElement.classList.contains('nexus-locked')`, 10000, 'vault auto unlock after reload');
    const afterReload = await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      return {
        address: w ? (w.nearAddress || w.address || '') : '',
        hasMnemonic: !!(w && w.mnemonic),
        hasLegacy: !!localStorage.getItem('near_ca_wallets_v1')
      };
    })()`);
    assert.equal(afterReload.address, created.address, 'address must survive vault reload');
    assert.equal(afterReload.hasMnemonic, true, 'vault unlock must restore the mnemonic for signing');
    assert.equal(afterReload.hasLegacy, false, 'plaintext must stay absent after reload');

    await cdp.evalJs(`localStorage.removeItem('near_ca_vault_dev')`);
  });

  test('E2E 21: EVM transfer bridge is exposed on the real bundle namespace with real guards', async () => {
    const shape = await cdp.evalJs(`(() => {
      const fw = (window.__TEST_HOOKS__ && window.__TEST_HOOKS__.domain && window.__TEST_HOOKS__.domain.send) || {};
      return {
        transfer: typeof fw.executeEvmTransferOnChain,
        contractCall: typeof fw.executeEvmContractCallOnChain,
        steps: typeof fw.executeEvmStepsOnChain,
        capability: typeof fw.createEvmSignerCapability,
        callAdapter: typeof fw.createEvmCallAdapter,
        mapError: typeof fw.mapEvmSendError,
        legacySender: typeof fw.createLegacyEvmSender,
        nearNative: typeof fw.sendNearNativeTransfer,
        dispatch: typeof fw.dispatchSendOnChain
      };
    })()`);
    assert.equal(shape.transfer, 'function', 'legacy IIFE namespace must expose executeEvmTransferOnChain');
    assert.equal(shape.contractCall, 'function', 'EVM 通用发送用例必须在真实 bundle namespace 上（Swap/Staking/WC/DApp/Earn 共用）');
    assert.equal(shape.steps, 'function', 'EVM 批量步骤用例必须在真实 bundle namespace 上');
    assert.equal(shape.capability, 'function', 'Chains 边界的不透明签名能力工厂必须暴露给旧层桥接');
    assert.equal(shape.callAdapter, 'function', 'Chains 边界的发送适配器工厂必须暴露给旧层桥接');
    assert.equal(shape.mapError, 'function', 'EVM 错误文案映射必须在真实 bundle namespace 上');
    assert.equal(shape.legacySender, 'function', '桥接缺失时的显式旧实现必须可用');
    assert.equal(shape.nearNative, 'function', 'NEAR native delegate must also be on the namespace');
    assert.equal(shape.dispatch, 'function', 'send dispatch must stay on the namespace');

    const guards = await cdp.evalJs(`(async () => {
      const fw = window.__TEST_HOOKS__.domain.send;
      const out = {};
      // Domain 只接受注入的 ChainAdapter：缺适配器必须显式拒绝；适配器工厂缺 ethers/signer 同样拒绝。
      try { await fw.executeEvmTransferOnChain({}); } catch (e) { out.transferNoAdapter = e && e.code; }
      try {
        await fw.executeEvmTransferOnChain({
          adapter: { sendTransfer() {}, fromAddress: '0x3535353535353535353535353535353535353535' },
          toAddress: '0x3535353535353535353535353535353535353535',
          amountRaw: '1'
        });
      } catch (e) { out.transferBadAdapter = e && e.code; }
      try { await fw.executeEvmContractCallOnChain({}); } catch (e) { out.callNoAdapter = e && e.code; }
      try { await fw.executeEvmContractCallOnChain({ adapter: {} }); } catch (e) { out.callBadAdapter = e && e.code; }
      try { fw.createEvmCallAdapter({}); } catch (e) { out.adapterNoEthers = e && e.code; }
      try { fw.createEvmCallAdapter({ ethers: { Interface: function () {} }, capability: {} }); } catch (e) { out.adapterNoSigner = e && e.code; }
      return out;
    })()`);
    assert.equal(guards.transferNoAdapter, 'EVM_SIGNER_REQUIRED', '转账用例缺注入适配器时必须拒绝，不能伪造交易');
    assert.equal(guards.transferBadAdapter, 'EVM_SIGNER_REQUIRED', '适配器端口不完整时不得伪造签名');
    assert.equal(guards.callNoAdapter, 'EVM_SIGNER_REQUIRED', '通用发送缺注入适配器时必须拒绝，不能伪造交易');
    assert.equal(guards.callBadAdapter, 'EVM_SIGNER_REQUIRED', '通用发送缺适配器端口时不得伪造签名');
    assert.equal(guards.adapterNoEthers, 'EVM_ETHERS_REQUIRED', '适配器工厂缺 ethers 时必须拒绝');
    assert.equal(guards.adapterNoSigner, 'EVM_SIGNER_REQUIRED', '适配器工厂缺 signer capability 时不得伪造签名');
  });

  test('E2E 22: Pearl/Bitcoin transfer bridge + pure builders are on the real bundle namespace', async () => {
    const shape = await cdp.evalJs(`(() => {
      const fw = (window.__TEST_HOOKS__ && window.__TEST_HOOKS__.domain && window.__TEST_HOOKS__.domain.send) || {};
      return {
        pearlExecute: typeof fw.executePearlTransferOnChain,
        btcExecute: typeof fw.executeBitcoinTransferOnChain,
        pearlSpk: typeof fw.pearlScriptPubKey,
        pearlBuild: typeof fw.buildPearlTaprootTx,
        btcSpk: typeof fw.bitcoinScriptPubKey,
        btcBuild: typeof fw.buildBitcoinTaprootTx
      };
    })()`);
    assert.equal(shape.pearlExecute, 'function', 'Pearl transfer use-case must be exposed');
    assert.equal(shape.btcExecute, 'function', 'Bitcoin transfer use-case must be exposed');
    assert.equal(shape.pearlSpk, 'function', 'legacy delegate needs pearlScriptPubKey on the namespace');
    assert.equal(shape.pearlBuild, 'function', 'legacy delegate needs buildPearlTaprootTx on the namespace');
    assert.equal(shape.btcSpk, 'function', 'legacy delegate needs bitcoinScriptPubKey on the namespace');
    assert.equal(shape.btcBuild, 'function', 'legacy delegate needs buildBitcoinTaprootTx on the namespace');

    const guards = await cdp.evalJs(`(async () => {
      const fw = window.__TEST_HOOKS__.domain.send;
      const out = {};
      try { await fw.executePearlTransferOnChain({}); } catch (e) { out.pearlNoFrom = e && e.code; }
      try { await fw.executeBitcoinTransferOnChain({}); } catch (e) { out.btcNoFrom = e && e.code; }
      try { fw.buildPearlTaprootTx({}); } catch (e) { out.pearlNoCrypto = e && e.code; }
      return out;
    })()`);
    assert.equal(guards.pearlNoFrom, 'PEARL_FROM_REQUIRED', 'Pearl must reject before any network call');
    assert.equal(guards.btcNoFrom, 'BTC_FROM_REQUIRED', 'Bitcoin must reject before any network call');
    assert.equal(guards.pearlNoCrypto, 'PEARL_CRYPTO_REQUIRED', 'builders must refuse without real crypto deps');
  });

  test('E2E 23: Solana transfer bridge is exposed on the bundle namespace with real guards', async () => {
    const shape = await cdp.evalJs(`(() => {
      const fw = (window.__TEST_HOOKS__ && window.__TEST_HOOKS__.domain && window.__TEST_HOOKS__.domain.send) || {};
      return {
        native: typeof fw.executeSolanaNativeTransferOnChain,
        spl: typeof fw.executeSolanaSplTransferOnChain
      };
    })()`);
    assert.equal(shape.native, 'function', 'legacy IIFE namespace must expose executeSolanaNativeTransferOnChain');
    assert.equal(shape.spl, 'function', 'legacy IIFE namespace must expose executeSolanaSplTransferOnChain');

    const guards = await cdp.evalJs(`(async () => {
      const fw = window.__TEST_HOOKS__.domain.send;
      const out = {};
      try { await fw.executeSolanaNativeTransferOnChain({}); } catch (e) { out.noWallet = e && e.code; }
      try {
        await fw.executeSolanaNativeTransferOnChain({
          wallet: { solAddress: '11111111111111111111111111111111' },
          toAddress: '11111111111111111111111111111111',
          amountSol: 0.01
        });
      } catch (e) { out.noRpc = e && e.code; }
      return out;
    })()`);
    assert.equal(guards.noWallet, 'SOLANA_WALLET_REQUIRED', 'missing wallet must be rejected, not faked');
    assert.equal(guards.noRpc, 'SOLANA_RPC_REQUIRED', 'without injected RPC it must refuse instead of inventing a tx');
  });

  test('E2E 24: swap 执行序列/订单状态 Domain 在真实 bundle 上，且顺序/重放/终态判定生效', async () => {
    const out = await cdp.evalJs(`(() => {
      const fw = (window.__TEST_HOOKS__ && window.__TEST_HOOKS__.domain && window.__TEST_HOOKS__.domain.swapExec) || {};
      try {
      const res = {
        plan: typeof fw.planSwapExecSequence,
        journal: typeof fw.createSwapExecJournal,
        sweep: typeof fw.planStageSweep,
        poll: typeof fw.decideSwapOrderPolling,
        advance: typeof fw.advanceSwapOrderStatus
      };
      const plan = fw.planSwapExecSequence({
        quote: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'ORIGIN_DEX' }, { type: 'BRIDGE_IN' }, { type: 'NEAR_SWAP' }] }
      });
      res.keys = plan.stages.map((s) => s.key).join(',');
      const j = fw.createSwapExecJournal({ stages: ['origin_deposit', 'bridge_in'] });
      j.mark(0, 'active');
      j.mark(0, 'done');
      try { j.mark(0, 'active'); res.replay = 'no-throw'; } catch (e) { res.replay = e && e.code; }
      const sweep = fw.planStageSweep({ preRaw: '1000', postRaw: '1150', expectedRaw: '200' });
      res.sweepSend = sweep.sendRaw;
      res.sweepRetained = sweep.retainedRaw;
      res.pollTerminal = fw.decideSwapOrderPolling({ depositAddress: '0xabc', status: 'SUCCESS' }).poll;
      res.pollInflight = fw.decideSwapOrderPolling({ depositAddress: '0xabc', status: 'PENDING_DEPOSIT' }).poll;
      try { fw.advanceSwapOrderStatus({ status: 'SUCCESS', event: 'deposit_detected' }); res.illegal = 'no-throw'; } catch (e) { res.illegal = e && e.code; }
      return res;
      } catch (err) { return { pageError: String((err && err.stack) || err) }; }
    })()`);
    assert.equal(out.plan, 'function', '旧分片桥接必须能在 bundle 上取到 planSwapExecSequence');
    assert.equal(out.journal, 'function', '旧分片桥接必须能在 bundle 上取到 createSwapExecJournal');
    assert.equal(out.sweep, 'function', '旧分片桥接必须能在 bundle 上取到 planStageSweep');
    assert.equal(out.poll, 'function', '旧分片桥接必须能在 bundle 上取到 decideSwapOrderPolling');
    assert.equal(out.advance, 'function', '订单状态机必须暴露给出后续续跑分片');
    assert.equal(out.keys, 'origin_dex,bridge_in,near_swap', '阶段顺序必须来自 Domain 计划');
    assert.equal(out.replay, 'SWAP_STAGE_REPLAY', '已完成阶段重放必须被拒绝');
    assert.equal(out.sweepSend, '150', '增量 150 小于预期 200 时只发送 150');
    assert.equal(out.sweepRetained, '50', '留存 50 不得进入下一段');
    assert.equal(out.pollTerminal, false, '终态订单停止轮询');
    assert.equal(out.pollInflight, true, '在途订单继续轮询');
    assert.equal(out.illegal, 'SWAP_ORDER_ILLEGAL_TRANSITION', '终态不可回退到发送中');
  });

  test('E2E 25: Perps 首页合约列表由 Preact 独占渲染（class/列头/数量/筛选/自选/进详情），旧分片不再重复插入列表 DOM', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`!document.getElementById('view-perp')?.classList.contains('hidden')`, 2000, 'perp view visible');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 30`, 4000, 'perp overview rows loaded');

    // 1) 列表容器唯一：旧分片没有在旁边再插一份列表 DOM
    const containers = await cdp.evalJs(`document.querySelectorAll('#perp-overview-list').length`);
    assert.equal(containers, 1, `#perp-overview-list must exist exactly once, got ${containers}`);

    // 2) 行结构与 class：单层 wrapper + 每行 class/role/tabindex/data-* 一一对应
    const shape = await cdp.evalJs(`(() => {
      const list = document.getElementById('perp-overview-list');
      const rows = Array.from(list.querySelectorAll('.perp-overview-row'));
      const wrappers = Array.from(list.children);
      const coins = rows.map((r) => r.getAttribute('data-coin'));
      const first = rows[0];
      const badRows = rows.filter((r) => {
        const star = r.querySelector('.perp-fav-btn');
        return !(r.getAttribute('role') === 'button'
          && r.getAttribute('tabindex') === '0'
          && r.getAttribute('data-action') === 'open-perp-trade'
          && r.getAttribute('data-coin')
          && r.querySelectorAll('.perp-chg-pill').length === 1
          && r.querySelectorAll('.ca-badge').length === 1
          && star && star.getAttribute('data-action') === 'toggle-perp-fav' && star.getAttribute('data-stop') === '1'
          && /★|☆/.test(star.textContent || ''));
      }).length;
      return {
        rowCount: rows.length,
        wrapperCount: wrappers.length,
        wrapperClass: wrappers[0] ? wrappers[0].className : '',
        uniqueCoins: new Set(coins).size,
        badRows,
        firstPair: (first.textContent || '').trim().slice(0, 0),
        firstBadge: first.querySelector('.ca-badge')?.textContent || '',
        firstStar: first.querySelector('.perp-fav-btn')?.textContent || '',
        firstPill: first.querySelector('.perp-chg-pill')?.className || '',
        nestedLists: list.querySelectorAll('#perp-overview-list').length
      };
    })()`);
    assert.ok(shape.rowCount >= 30, `Perps list must render all mock markets, got ${shape.rowCount}`);
    assert.equal(shape.wrapperCount, 1, `Preact list must render a single wrapper node, got ${shape.wrapperCount} (duplicate insert?)`);
    assert.equal(shape.wrapperClass, 'flex flex-col gap-2', `wrapper class must stay unchanged, got "${shape.wrapperClass}"`);
    assert.equal(shape.uniqueCoins, shape.rowCount, 'Perps list must not contain duplicated coins (double render)');
    assert.equal(shape.badRows, 0, 'every Perps row must keep role/tabindex/data-action/star/badge/chg-pill markup');
    assert.match(shape.firstBadge, /^\d+x$/, `leverage badge must stay "<n>x", got "${shape.firstBadge}"`);
    assert.match(shape.firstPill, /perp-chg-pill\s+(up|down|flat)\s+mono$/, `change pill classes must stay unchanged, got "${shape.firstPill}"`);
    assert.match(shape.firstStar, /^[★☆]$/, `favorite star glyph must stay ★/☆, got "${shape.firstStar}"`);
    assert.equal(shape.nestedLists, 0, 'no nested/duplicated #perp-overview-list must be injected inside the list');

    // 3) 列头文案（Preact 渲染，未改动）
    const header = await cdp.evalJs(`(() => {
      const hdr = document.querySelector('#perp-overview-panel .perp-mkt-col-hdr');
      if (!hdr) return null;
      return {
        vol: (hdr.querySelector('[data-sort="vol"]')?.textContent || '').trim(),
        px: (hdr.querySelector('[data-sort="px"]')?.textContent || '').trim(),
        chg: (hdr.querySelector('[data-sort="chg"]')?.textContent || '').trim(),
        indVol: (document.getElementById('perp-sort-ind-vol')?.textContent || '').trim(),
        cats: Array.from(document.querySelectorAll('#perp-overview-cats .filter-pill')).map((b) => b.textContent.trim())
      };
    })()`);
    assert.ok(header, '.perp-mkt-col-hdr must still be rendered');
    assert.match(header.vol, /合约 \/ 成交额/, `vol header copy must stay 合约 / 成交额, got "${header.vol}"`);
    assert.match(header.px, /最新价/, `price header copy must stay 最新价, got "${header.px}"`);
    assert.match(header.chg, /24h 涨跌/, `change header copy must stay 24h 涨跌, got "${header.chg}"`);
    assert.match(header.indVol, /[↓↑⇅]/, `sort indicator must exist, got "${header.indVol}"`);
    assert.equal(header.cats.length, 4, `4 category pills must stay, got ${header.cats.length}`);
    assert.match(header.cats[0], /^⭐ 自选 \(\d+\)$/, `favorites pill must keep "⭐ 自选 (n)", got "${header.cats[0]}"`);

    // 4) 自选筛选：切到 favorites 只剩自选币，且数量与 star 一致
    const favCoins = await cdp.evalJs(`JSON.parse(localStorage.getItem('near_ca_perp_favorites_v1') || 'null') || window.__TEST_HOOKS__.state.perp.favoriteCoins`);
    const visibleCoins = await cdp.evalJs(`Array.from(document.querySelectorAll('#perp-overview-list .perp-overview-row')).map((r) => r.getAttribute('data-coin'))`);
    const expectedFavRows = favCoins.filter((c) => visibleCoins.includes(c)).length;
    assert.ok(expectedFavRows > 0, `need watchlist coins present in mock markets, got ${JSON.stringify(favCoins)}`);
    await cdp.clickReal('#perp-overview-cats [data-cat="favorites"]');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length === ${expectedFavRows}`, 3000, 'favorites filter applied');
    const favState = await cdp.evalJs(`(() => {
      const rows = Array.from(document.querySelectorAll('#perp-overview-list .perp-overview-row'));
      return {
        coins: rows.map((r) => r.getAttribute('data-coin')),
        stars: rows.map((r) => (r.querySelector('.perp-fav-btn')?.textContent || '').trim()),
        activeCat: document.querySelector('#perp-overview-cats [data-cat="favorites"]')?.classList.contains('active')
      };
    })()`);
    assert.equal(favState.activeCat, true, 'favorites pill must become active after click');
    assert.ok(favState.coins.every((c) => favCoins.includes(c)), `favorites filter must only show watchlist coins, got ${favState.coins.join(',')}`);
    assert.ok(favState.stars.every((s) => s === '★'), `all rows in favorites filter must be starred, got ${favState.stars.join('')}`);

    // 5) 搜索过滤：输入 BTC 只剩一条，清空后恢复
    await cdp.clickReal('#perp-overview-cats [data-cat="crypto"]');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 30`, 3000, 'crypto filter restored');
    await cdp.typeReal('#perp-overview-search', 'BTC');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length === 1`, 3000, 'search filter applied');
    const searched = await cdp.evalJs(`document.querySelector('#perp-overview-list .perp-overview-row')?.getAttribute('data-coin')`);
    assert.equal(searched, 'BTC', `search "BTC" must leave only BTC row, got ${searched}`);
    await cdp.clickReal('#perp-overview-search-clear');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 30`, 3000, 'search cleared');

    // 6) 自选切换：点星即刻反映（Preact 单源），数量/持久化同步
    const before = await cdp.evalJs(`(() => {
      const api = window.__TEST_HOOKS__ && window.__TEST_HOOKS__.framework && window.__TEST_HOOKS__.framework.perpFavorites;
      const rows = Array.from(document.querySelectorAll('#perp-overview-list .perp-overview-row'));
      const target = rows.find((r) => !/★/.test(r.querySelector('.perp-fav-btn')?.textContent || ''));
      return {
        coin: target ? target.getAttribute('data-coin') : null,
        favCount: api ? api.read().length : -1,
        apiType: typeof api
      };
    })()`);
    assert.equal(before.apiType, 'object', `old shard must delegate favorites to the Preact/Domain store, got ${before.apiType}`);
    assert.ok(before.coin, `need an unstarred coin to toggle: ${JSON.stringify(before)}`);
    await cdp.evalJs(`(() => {
      const row = document.querySelector('#perp-overview-list .perp-overview-row[data-coin="${before.coin}"]');
      row.querySelector('.perp-fav-btn').click();
      return true;
    })()`);
    await cdp.waitFor(`(() => {
      const row = document.querySelector('#perp-overview-list .perp-overview-row[data-coin="${before.coin}"]');
      if (!row) return false;
      const star = (row.querySelector('.perp-fav-btn')?.textContent || '').trim();
      const list = window.__TEST_HOOKS__.framework.perpFavorites.read();
      const pill = (document.querySelector('#perp-overview-cats [data-cat="favorites"]')?.textContent || '').trim();
      return star === '★' && list.includes('${before.coin}') && pill.endsWith('(' + list.length + ')');
    })()`, 3000, 'favorite toggle reflects in Preact list, store and pill count');
    const afterFav = await cdp.evalJs(`(() => ({
      stored: JSON.parse(localStorage.getItem('near_ca_perp_favorites_v1') || '[]')
    }))()`);
    assert.ok(afterFav.stored.includes(before.coin), `toggle must persist to localStorage, got ${JSON.stringify(afterFav.stored)}`);

    // 还原自选，避免影响后续用例
    await cdp.evalJs(`(() => {
      const row = document.querySelector('#perp-overview-list .perp-overview-row[data-coin="${before.coin}"]');
      if (row && /★/.test(row.querySelector('.perp-fav-btn')?.textContent || '')) row.querySelector('.perp-fav-btn').click();
      return true;
    })()`);
    await cdp.waitFor(`(window.__TEST_HOOKS__.framework.perpFavorites.read() || []).length === ${before.favCount}`, 3000, 'watchlist restored');

    // 7) 点击行进入 trade 详情（行为不变）
    const entry = await cdp.evalJs(`document.querySelectorAll('#perp-overview-list .perp-overview-row')[0].getAttribute('data-coin')`);
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'perp trade panel visible after row click');
    const trade = await cdp.evalJs(`(() => ({
      coin: window.__TEST_HOOKS__.state.perp.selectedCoin,
      title: (document.getElementById('perp-coin-name')?.textContent || '').trim(),
      overviewHidden: document.getElementById('perp-overview-panel')?.classList.contains('hidden')
    }))()`);
    assert.equal(trade.coin, entry, `row click must select that market, expected ${entry}, got ${trade.coin}`);
    assert.ok(trade.title.includes(entry), `trade header must show ${entry}, got "${trade.title}"`);
    assert.equal(trade.overviewHidden, true, 'overview panel must be hidden in trade view');

    // 8) 市场弹窗走 Preact：不得出现旧分片的 perp-mkt-row 兜底 HTML
    await cdp.clickReal('#perp-coin-btn');
    await cdp.waitFor(`document.getElementById('sheet-perp-markets')?.classList.contains('open')`, 2000, 'markets sheet open');
    await cdp.waitFor(`document.querySelectorAll('#perp-market-list .perp-market-item').length > 0`, 3000, 'markets sheet rows rendered by Preact');
    const sheet = await cdp.evalJs(`(() => ({
      containers: document.querySelectorAll('#perp-market-list').length,
      preactRows: document.querySelectorAll('#perp-market-list .perp-market-item').length,
      legacyRows: document.querySelectorAll('#perp-market-list .perp-mkt-row').length,
      wrappers: document.getElementById('perp-market-list') ? document.getElementById('perp-market-list').children.length : -1
    }))()`);
    assert.equal(sheet.containers, 1, '#perp-market-list must exist exactly once');
    assert.equal(sheet.legacyRows, 0, `old shard must not inject legacy .perp-mkt-row markup, got ${sheet.legacyRows}`);
    assert.equal(sheet.wrappers, 1, `markets sheet must render a single Preact wrapper, got ${sheet.wrappers}`);
    assert.ok(sheet.preactRows > 0, 'markets sheet list must be rendered by the Preact panel');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-perp-markets')?.classList.contains('open')`, 2000, 'markets sheet closed');
    await cdp.clickReal('#btn-perp-back');
    await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 2000, 'back to overview');

    // 9) 全程无未捕获异常 / 控制台错误
    assert.deepEqual(pageErrors, [], `Perps UI must not throw, got ${JSON.stringify(pageErrors)}`);
    assert.deepEqual(consoleErrors, [], `Perps UI must not log console errors, got ${JSON.stringify(consoleErrors)}`);
  });

  test('E2E 26: Perps 盘口档位/持仓卡片由 Preact 独占渲染（8 档结构、点档回填价格、卡片行结构、旧分片零第二份 DOM）', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`!document.getElementById('view-perp')?.classList.contains('hidden')`, 2000, 'perp view visible for E2E 26');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length >= 30`, 4000, 'perp overview rows loaded for E2E 26');
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'trade panel visible for E2E 26');
    await cdp.waitFor(`document.querySelectorAll('#perp-ob-bids > .perp-ob-row').length === 8 && document.querySelectorAll('#perp-ob-asks > .perp-ob-row').length === 8`, 5000, '8 orderbook slots per side');

    // 1) 容器结构：直接子节点就是 8 个 button（无 wrapper / 无第二份 / 旧 _obPool move-DOM 池已删除）
    const sides = await cdp.evalJs(`(() => {
      const read = (id) => {
        const el = document.getElementById(id);
        const kids = Array.from(el.children);
        return {
          id,
          children: el.childElementCount,
          nonButton: kids.filter((k) => k.tagName !== 'BUTTON').length,
          legacyPool: Object.prototype.hasOwnProperty.call(el, '_obPool'),
          rowClasses: kids.map((k) => k.className),
          actions: kids.map((k) => k.getAttribute('data-action')),
          px: kids.map((k) => k.getAttribute('data-px')),
          tags: kids.map((k) => Array.from(k.children).map((c) => c.tagName + '.' + c.className).join('|')),
          scales: kids.map((k) => (k.firstElementChild ? k.firstElementChild.style.transform : '')),
          pxText: kids.map((k) => { const s = k.querySelector('.perp-ob-px'); return s ? s.textContent : ''; }),
          szText: kids.map((k) => { const s = k.querySelector('.perp-ob-sz'); return s ? s.textContent : ''; }),
          hidden: kids.filter((k) => k.style.display === 'none').length
        };
      };
      return {
        containers: document.querySelectorAll('#perp-ob-bids').length + document.querySelectorAll('#perp-ob-asks').length,
        cols: document.querySelectorAll('#view-perp .perp-ob-col').length,
        rowsTotal: document.querySelectorAll('.perp-ob-row').length,
        fillActions: document.querySelectorAll('[data-action="fill-perp-ob-px"]').length,
        bidSummary: (document.getElementById('perp-ob-bid-summary') || {}).textContent || '',
        askSummary: (document.getElementById('perp-ob-ask-summary') || {}).textContent || '',
        mid: (document.getElementById('perp-ob-mid-badge') || {}).textContent || '',
        szHdr: (document.getElementById('perp-ob-bid-sz-hdr') || {}).textContent || '',
        bidBar: document.getElementById('perp-ob-bid-bar') ? document.getElementById('perp-ob-bid-bar').style.transform : '',
        bids: read('perp-ob-bids'),
        asks: read('perp-ob-asks')
      };
    })()`);

    assert.equal(sides.containers, 2, `#perp-ob-bids/#perp-ob-asks must exist exactly once each, got ${sides.containers}`);
    assert.equal(sides.cols, 2, `trade view must keep exactly 2 .perp-ob-col, got ${sides.cols}`);
    assert.equal(sides.rowsTotal, 16, `Preact must render exactly 8+8 orderbook rows (no second copy), got ${sides.rowsTotal}`);
    assert.equal(sides.fillActions, 16, `exactly 16 fill-perp-ob-px rows expected, got ${sides.fillActions}`);

    for (const s of [sides.bids, sides.asks]) {
      const side = s.id === 'perp-ob-asks' ? 'ask' : 'bid';
      assert.equal(s.children, 8, `${s.id} must hold exactly 8 direct row children, got ${s.children}`);
      assert.equal(s.nonButton, 0, `${s.id} must not gain a wrapper element (breaks .perp-ob-col 2px gap), got ${s.nonButton} extra`);
      assert.equal(s.legacyPool, false, `${s.id} must not carry the legacy _obPool marker (old shard pool deleted)`);
      assert.equal(s.hidden, 0, `${s.id} must show all 8 filled slots, got ${s.hidden} hidden`);
      assert.deepEqual(
        Array.from(new Set(s.rowClasses)),
        [`perp-ob-row ${side}`],
        `${s.id} row classes must stay "perp-ob-row ${side}", got ${JSON.stringify(Array.from(new Set(s.rowClasses)))}`
      );
      assert.deepEqual(
        Array.from(new Set(s.actions)),
        ['fill-perp-ob-px'],
        `${s.id} rows must keep data-action=fill-perp-ob-px`
      );
      assert.deepEqual(
        Array.from(new Set(s.tags)),
        ['DIV.perp-ob-row-depth|SPAN.perp-ob-px|SPAN.perp-ob-sz'],
        `${s.id} row inner structure must stay depth+px+sz, got ${JSON.stringify(Array.from(new Set(s.tags)))}`
      );
      const prices = s.px.map((v) => Number(v));
      assert.equal(prices.every((v) => Number.isFinite(v) && v > 0), true, `${s.id} every row must carry a numeric data-px, got ${JSON.stringify(s.px)}`);
      assert.equal(
        prices.every((v, i) => i === 0 || prices[i - 1] > v),
        true,
        `${s.id} rows must stay sorted best-first (descending price), got ${JSON.stringify(prices)}`
      );
      assert.equal(
        s.scales.every((v) => /^scaleX\(\d(\.\d+)?\)$/.test(v)),
        true,
        `${s.id} depth bars must stay scaleX(<ratio>), got ${JSON.stringify(s.scales)}`
      );
      assert.equal(s.scales.every((v) => v === 'scaleX(1)'), true, `${s.id} equal-size mock book must fill every depth bar 100%, got ${JSON.stringify(s.scales)}`);
      assert.equal(
        new Set(s.pxText).size,
        8,
        `${s.id} price labels must be formatted per level (no duplicate/blank), got ${JSON.stringify(s.pxText)}`
      );
      assert.equal(s.pxText.every((v) => v.trim().length > 0), true, `${s.id} price labels must not be blank`);
      assert.equal(s.szText.every((v) => /^\d+\.\d{2,5}$/.test(v)), true, `${s.id} size labels must stay decimal-formatted, got ${JSON.stringify(s.szText)}`);
    }
    assert.equal(sides.bids.pxText[0], '94,999.9', `best bid label must keep thousands grouping, got "${sides.bids.pxText[0]}"`);
    assert.equal(sides.asks.pxText[0], '95,000.8', `top ask label must keep thousands grouping, got "${sides.asks.pxText[0]}"`);
    assert.equal(sides.bids.szText[0], '10.5000', `bid size must keep szDecimals=4 formatting, got "${sides.bids.szText[0]}"`);
    assert.equal(sides.asks.szText[0], '9.8000', `ask size must keep szDecimals=4 formatting, got "${sides.asks.szText[0]}"`);
    assert.match(sides.bidSummary, /^B \d{1,3}%$/, `bid summary copy must stay "B n%", got "${sides.bidSummary}"`);
    assert.match(sides.askSummary, /^\d{1,3}% S$/, `ask summary copy must stay "n% S", got "${sides.askSummary}"`);
    assert.match(sides.mid, /^\$95,000$/, `mid badge must keep "$markPx" copy, got "${sides.mid}"`);
    assert.match(sides.szHdr, /^数量 \(BTC\)$/, `size header must keep "数量 (BTC)", got "${sides.szHdr}"`);
    assert.match(sides.bidBar, /^scaleX\(0?\.?\d+\)$/, `bid power bar must stay scaleX(), got "${sides.bidBar}"`);
    const bidBarRatio = Number(sides.bidBar.replace(/[^\d.]/g, ''));
    const bidPctNum = Number((sides.bidSummary.match(/\d+/) || [0])[0]);
    assert.ok(Math.abs(bidBarRatio - Math.min(0.95, Math.max(0.05, bidPctNum / 100))) <= 0.006, `bid power bar ratio must follow the Domain bid ratio (${bidPctNum}%), got "${sides.bidBar}"`);

    // 1b) 像素级几何：8 行 × 22px 高 + 7 × 2px 间距 = 190px（多包一层 wrapper 会把 gap 吃掉）
    const geo = await cdp.evalJs(`(() => {
      const el = document.getElementById('perp-ob-bids');
      const rows = Array.from(el.children);
      const box = el.getBoundingClientRect();
      const first = rows[0].getBoundingClientRect();
      const second = rows[1].getBoundingClientRect();
      return {
        containerH: Math.round(box.height),
        containerW: Math.round(box.width),
        rowH: Math.round(first.height),
        rowW: Math.round(first.width),
        gap: Math.round(second.top - first.top - first.height)
      };
    })()`);
    assert.equal(geo.rowH, 22, `each book row must stay 22px tall, got ${geo.rowH}`);
    assert.equal(geo.gap, 2, `rows must keep the .perp-ob-col 2px gap (no extra wrapper), got ${geo.gap}`);
    assert.equal(geo.containerH, 190, `8 slots must keep 190px column height (zero CLS), got ${geo.containerH}`);
    assert.equal(geo.rowW, geo.containerW, `rows must stay full-width (${geo.containerW}px), got ${geo.rowW}`);

    // 2) 点档回填价格：点第 3 档买盘 → 委托价输入框 = 该档 data-px，且订单类型切成限价
    const targetPx = await cdp.evalJs(`document.querySelectorAll('#perp-ob-bids > .perp-ob-row')[2].getAttribute('data-px')`);
    await cdp.clickReal('#perp-ob-bids > .perp-ob-row:nth-child(3)');
    await cdp.waitFor(`(() => {
      const inp = document.getElementById('perp-limit-price-input');
      return Boolean(inp) && inp.value === ${JSON.stringify(targetPx)};
    })()`, 3000, 'limit price filled from orderbook click');
    const filled = await cdp.evalJs(`(() => ({
      orderType: window.__TEST_HOOKS__.state.perp.orderType,
      limitPriceInput: window.__TEST_HOOKS__.state.perp.limitPriceInput,
      value: document.getElementById('perp-limit-price-input').value,
      limitActive: document.getElementById('perp-type-limit').classList.contains('active'),
      inputDisabled: document.getElementById('perp-limit-price-input').disabled,
      rowsTotal: document.querySelectorAll('.perp-ob-row').length
    }))()`);
    assert.equal(filled.orderType, 'limit', `clicking a book row must switch order type to limit, got ${filled.orderType}`);
    assert.equal(filled.limitPriceInput, targetPx, `state limitPriceInput must equal clicked level ${targetPx}, got ${filled.limitPriceInput}`);
    assert.equal(filled.value, targetPx, `#perp-limit-price-input must show ${targetPx}, got ${filled.value}`);
    assert.equal(filled.limitActive, true, 'limit order-type pill must become active after book click');
    assert.equal(filled.inputDisabled, false, 'limit price input must be editable in limit mode');
    assert.equal(filled.rowsTotal, 16, `re-render after click must not duplicate orderbook rows, got ${filled.rowsTotal}`);

    // 3) 持仓面板：行结构 / 文案 / class / 操作按钮（账户数据 → 卡片映射在 Preact 内）
    await cdp.evalJs(`(() => {
      window.__TEST_HOOKS__.state.perp.account = {
        accountValue: 1000,
        availableMargin: 800,
        positions: [{
          coin: 'BTC', szi: '0.5', absSize: 0.5, isLong: true, leverageValue: 10, leverageType: 'isolated',
          unrealizedPnl: 12.5, entryPx: 94000, liquidationPx: 85000, marginUsed: 470,
          cumFunding: -0.35, returnOnEquity: 0.0266
        }],
        openOrders: [{
          coin: 'BTC', oid: 424242, side: 'B', orderType: 'Limit', limitPx: '94250.0', sz: '0.2', isTrigger: false
        }],
        fills: [{ coin: 'BTC', tid: 909090, side: 'B', sz: '0.2', px: '94100.0', closedPnl: 3.25, fee: 0.0123, time: 1795400000000 }]
      };
      window.__TEST_HOOKS__.ui.setPerpBottomTab('positions');
      return true;
    })()`);
    await cdp.waitFor(`document.querySelectorAll('#perp-bottom-list .perp-pos-card').length === 1`, 3000, 'positions card rendered by Preact');

    const posPanel = await cdp.evalJs(`(() => {
      const list = document.getElementById('perp-bottom-list');
      const card = list.querySelector('.perp-pos-card');
      const cells = Array.from(card.querySelectorAll('.perp-pos-metrics-grid > div'));
      const actions = Array.from(card.querySelectorAll('.mini-action-btn'));
      return {
        wrappers: list.childElementCount,
        wrapperClass: list.firstElementChild ? list.firstElementChild.className : '',
        cards: list.querySelectorAll('.perp-pos-card').length,
        cardChildren: card.children.length,
        cardClass: card.className,
        pair: card.querySelector('strong').textContent,
        badge: card.querySelector('.ca-badge').textContent,
        badgeClass: card.querySelector('.ca-badge').className,
        pill: card.querySelector('.perp-dex-pill').textContent,
        pnl: card.querySelector('.perp-pos-pnl-val').textContent,
        metaKeys: cells.map((c) => (c.querySelector('.meta-key') || {}).textContent || ''),
        metaVals: cells.map((c) => (c.lastElementChild || {}).textContent || ''),
        sizes: card.querySelector('.perp-pos-pnl-row') ? card.querySelectorAll('.perp-pos-pnl-row > div').length : -1,
        tpsl: (card.querySelector('.perp-pos-tpsl-summary') || {}).textContent || '',
        actions: actions.map((b) => b.getAttribute('data-action')),
        actionTexts: actions.map((b) => b.textContent),
        tabPositions: (document.getElementById('perp-tab-positions') || {}).textContent || '',
        tabOrders: (document.getElementById('perp-tab-orders') || {}).textContent || '',
        batchHidden: document.getElementById('btn-perp-batch-action').classList.contains('hidden'),
        batchText: document.getElementById('btn-perp-batch-action').textContent
      };
    })()`);
    assert.equal(posPanel.cards, 1, `one position must render exactly one card, got ${posPanel.cards}`);
    assert.equal(posPanel.wrappers, 1, `bottom list must render a single Preact wrapper, got ${posPanel.wrappers}`);
    assert.equal(posPanel.wrapperClass, 'flex flex-col gap-2', `bottom list wrapper class must stay unchanged, got "${posPanel.wrapperClass}"`);
    assert.equal(posPanel.cardClass, 'perp-pos-card', `position card class must stay perp-pos-card, got "${posPanel.cardClass}"`);
    assert.equal(posPanel.cardChildren, 5, `position card must keep 5 structural sections, got ${posPanel.cardChildren}`);
    assert.equal(posPanel.pair, 'BTC-USDC', `pair label must stay "BTC-USDC", got "${posPanel.pair}"`);
    assert.equal(posPanel.badge, '做多 10x', `direction/leverage badge must stay "做多 10x", got "${posPanel.badge}"`);
    assert.match(posPanel.badgeClass, /ca-badge badge-emerald/, `long badge classes must stay ca-badge badge-emerald, got "${posPanel.badgeClass}"`);
    assert.equal(posPanel.pill, '逐仓', `margin mode pill must stay 逐仓, got "${posPanel.pill}"`);
    assert.equal(posPanel.pnl, '+$12.50', `unrealized PnL must stay "+$12.50", got "${posPanel.pnl}"`);
    assert.equal(posPanel.sizes, 2, `PnL row must keep 2 cells, got ${posPanel.sizes}`);
    assert.deepEqual(
      posPanel.metaKeys,
      ['持仓数量', '保证金 (USDC)', '资金费用', '开仓均价', '标记价格', '预估强平价'],
      `metric labels must stay identical, got ${JSON.stringify(posPanel.metaKeys)}`
    );
    assert.deepEqual(
      posPanel.metaVals,
      ['0.5', '$470.00', '-$0.35', '$94,000', '$95,000', '$85,000'],
      `metric values must stay identical (markPx merged from live market), got ${JSON.stringify(posPanel.metaVals)}`
    );
    assert.equal(posPanel.tpsl, '止盈/止损: 未设置', `TP/SL summary copy must stay unchanged, got "${posPanel.tpsl}"`);
    assert.deepEqual(
      posPanel.actions,
      ['reverse-perp-pos', 'open-perp-pos-tpsl', 'close-perp-pos'],
      `position actions must keep reverse/tpsl/close order, got ${JSON.stringify(posPanel.actions)}`
    );
    assert.deepEqual(
      posPanel.actionTexts,
      ['反手', '止盈/止损', '市价平仓'],
      `position action copy must stay unchanged, got ${JSON.stringify(posPanel.actionTexts)}`
    );
    assert.equal(posPanel.tabPositions, '当前持仓 (1)', `positions tab must show count, got "${posPanel.tabPositions}"`);
    assert.equal(posPanel.tabOrders, '当前委托 (1)', `orders tab must show count, got "${posPanel.tabOrders}"`);
    assert.equal(posPanel.batchHidden, false, 'batch action button must be visible when positions exist');
    assert.equal(posPanel.batchText, '一键全平', `batch button copy must stay 一键全平, got "${posPanel.batchText}"`);

    // 4) 委托 tab：卡片结构走同一 Preact 组件（限价委托标签 + 撤单按钮）
    await cdp.evalJs(`window.__TEST_HOOKS__.ui.setPerpBottomTab('orders')`);
    await cdp.waitFor(`document.querySelectorAll('#perp-bottom-list .perp-pos-card').length === 1 && document.querySelectorAll('#perp-bottom-list [data-action="cancel-perp-order"]').length === 1`, 3000, 'orders card rendered by Preact');
    const ordPanel = await cdp.evalJs(`(() => {
      const card = document.querySelector('#perp-bottom-list .perp-pos-card');
      return {
        cards: document.querySelectorAll('#perp-bottom-list .perp-pos-card').length,
        pair: card.querySelector('strong').textContent,
        badge: card.querySelector('.ca-badge').textContent,
        pill: card.querySelector('.perp-dex-pill').textContent,
        oid: card.querySelector('[data-action="cancel-perp-order"]').getAttribute('data-oid'),
        cancelText: card.querySelector('[data-action="cancel-perp-order"]').textContent,
        batchText: document.getElementById('btn-perp-batch-action').textContent,
        batchHidden: document.getElementById('btn-perp-batch-action').classList.contains('hidden')
      };
    })()`);
    assert.equal(ordPanel.cards, 1, `one open order must render exactly one card, got ${ordPanel.cards}`);
    assert.equal(ordPanel.pair, 'BTC-USDC', `order pair label must stay "BTC-USDC", got "${ordPanel.pair}"`);
    assert.equal(ordPanel.badge, '买入', `order side badge must stay 买入, got "${ordPanel.badge}"`);
    assert.equal(ordPanel.pill, '限价委托', `order type pill must stay 限价委托, got "${ordPanel.pill}"`);
    assert.equal(ordPanel.oid, '424242', `cancel button must keep data-oid, got "${ordPanel.oid}"`);
    assert.equal(ordPanel.cancelText, '撤单', `cancel copy must stay 撤单, got "${ordPanel.cancelText}"`);
    assert.equal(ordPanel.batchHidden, false, 'batch cancel button must be visible when open orders exist');
    assert.equal(ordPanel.batchText, '全部撤单', `batch copy must stay 全部撤单, got "${ordPanel.batchText}"`);

    // 5) 空态：账户为 null 时列表只剩单行空态文案，不再由旧分片塞 innerHTML
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.perp.account = null; window.__TEST_HOOKS__.ui.setPerpBottomTab('positions'); return true; })()`);
    await cdp.waitFor(`document.querySelectorAll('#perp-bottom-list .perp-pos-card').length === 0`, 3000, 'positions cleared');
    const emptyPanel = await cdp.evalJs(`(() => {
      const list = document.getElementById('perp-bottom-list');
      return {
        cards: list.querySelectorAll('.perp-pos-card').length,
        wrappers: list.childElementCount,
        text: (list.textContent || '').trim()
      };
    })()`);
    assert.equal(emptyPanel.cards, 0, 'no position cards may remain without an account');
    assert.equal(emptyPanel.wrappers, 1, `empty state must keep a single Preact node, got ${emptyPanel.wrappers}`);
    assert.equal(emptyPanel.text, '--', `no-account state must keep the "--" placeholder text, got "${emptyPanel.text}"`);

    // 6) 零 CLS 槽位：空盘口 / 3 档盘口都必须渲染 8 个槽位（空槽 display:none）
    const emptySlots = await cdp.evalJs(`(() => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      window.__TEST_HOOKS__.framework.mountPerpOrderbookSide(el, { side: 'bid', orderbook: null });
      const out = { children: el.childElementCount, hidden: Array.from(el.children).filter((c) => c.style.display === 'none').length };
      el.remove();
      return out;
    })()`);
    assert.equal(emptySlots.children, 8, `empty orderbook must keep 8 slots (zero CLS), got ${emptySlots.children}`);
    assert.equal(emptySlots.hidden, 8, `empty orderbook slots must all be hidden, got ${emptySlots.hidden}`);

    const shortSlots = await cdp.evalJs(`(() => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      window.__TEST_HOOKS__.framework.mountPerpOrderbookSide(el, {
        side: 'bid',
        orderbook: { bids: [{ px: 100, sz: 2 }, { px: 99, sz: 1 }, { px: 98, sz: 3 }], asks: [] }
      });
      const out = {
        children: el.childElementCount,
        visible: Array.from(el.children).filter((c) => c.style.display !== 'none').length,
        hidden: Array.from(el.children).filter((c) => c.style.display === 'none').length,
        firstPx: el.children[0].getAttribute('data-px'),
        firstSz: el.querySelector('.perp-ob-sz').textContent,
        scales: Array.from(el.children).slice(0, 3).map((c) => c.firstElementChild.style.transform)
      };
      el.remove();
      return out;
    })()`);
    assert.equal(shortSlots.children, 8, `short book must still occupy 8 slots, got ${shortSlots.children}`);
    assert.equal(shortSlots.visible, 3, `short book must show exactly 3 filled slots, got ${shortSlots.visible}`);
    assert.equal(shortSlots.hidden, 5, `short book must hide the remaining 5 slots, got ${shortSlots.hidden}`);
    assert.equal(shortSlots.firstPx, '100', `first filled slot must keep data-px, got "${shortSlots.firstPx}"`);
    assert.equal(shortSlots.firstSz, '2.000', `short book size formatting must stay szDecimals fallback (3), got "${shortSlots.firstSz}"`);
    assert.deepEqual(shortSlots.scales, ['scaleX(0.667)', 'scaleX(0.333)', 'scaleX(1)'], `depth bar must stay sz/maxSz (min 6%), got ${JSON.stringify(shortSlots.scales)}`);

    // 7) 全程无未捕获异常 / 控制台错误
    assert.deepEqual(pageErrors, [], `Perps orderbook/positions must not throw, got ${JSON.stringify(pageErrors)}`);
    assert.deepEqual(consoleErrors, [], `Perps orderbook/positions must not log console errors, got ${JSON.stringify(consoleErrors)}`);
  });

  test('E2E 27: 合约市场 sheet 行数量/class、点行进交易、单位切换、TP-SL 非法值本地拒绝、资金费率面板字段', async () => {
    // 前置：上一张卡（E2E 26）结束在交易页，这里先回到 Perps 概览，避免测试间状态耦合
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`!document.getElementById('view-perp')?.classList.contains('hidden')`, 2000, 'perp view visible for E2E 27');
    const backBtn27 = await cdp.evalJs(`!!document.querySelector('#btn-perp-back') && !document.getElementById('perp-trade-panel')?.classList.contains('hidden')`);
    if (backBtn27) { await cdp.clickReal('#btn-perp-back'); await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 2000, 'back to perp overview for E2E 27'); }
    await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 3000, 'perp overview visible for E2E 27');
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length > 0`, 3000, 'perp overview rows ready for E2E 27');
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'perp trade panel visible for E2E 27');

    // 1) 市场 sheet：行数量 = state 里的真实合约数（Preact 单源），class/data 属性逐行一一对应
    await cdp.clickReal('#perp-coin-btn');
    await cdp.waitFor(`document.getElementById('sheet-perp-markets')?.classList.contains('open')`, 2000, 'markets sheet open');
    await cdp.waitFor(`document.querySelectorAll('#perp-market-list .perp-market-item').length >= 40`, 3000, 'markets sheet rows rendered');
    // 价格以美元符号开头用 fromCharCode(36) 构造，避免模板字符串里的 $ 转义歧义。
    const sheetShape = await cdp.evalJs(`(() => {
      const list = document.getElementById('perp-market-list');
      const rows = Array.from(list.querySelectorAll('.perp-market-item'));
      const markets = (window.__TEST_HOOKS__.state.perp.markets || []).map((m) => m.name);
      const USD = String.fromCharCode(36);
      const fails = { role: 0, tabindex: 0, action: 0, coin: 0, badge: 0, starAction: 0, starStop: 0, starGlyph: 0, price: 0 };
      rows.forEach((r) => {
        const star = r.querySelector('button.btn-ghost-sm');
        const pxEl = r.lastElementChild ? r.lastElementChild.querySelector('strong') : null;
        const px = ((pxEl && pxEl.textContent) || '').trim();
        if (r.getAttribute('role') !== 'button') fails.role += 1;
        if (r.getAttribute('tabindex') !== '0') fails.tabindex += 1;
        if (r.getAttribute('data-action') !== 'select-perp-market') fails.action += 1;
        if (!r.getAttribute('data-coin')) fails.coin += 1;
        if (r.querySelectorAll('.ca-badge').length !== 1) fails.badge += 1;
        if (!star || star.getAttribute('data-action') !== 'toggle-perp-fav') fails.starAction += 1;
        if (!star || star.getAttribute('data-stop') !== '1') fails.starStop += 1;
        const glyph = ((star && star.textContent) || '').trim();
        if (glyph !== '★' && glyph !== '☆') fails.starGlyph += 1;
        if (px.charAt(0) !== USD && px !== '--') fails.price += 1;
      });
      return {
        fails,
        wrappers: list.children.length,
        wrapperClass: list.children[0] ? list.children[0].className : '',
        rowCount: rows.length,
        marketCount: markets.length,
        uniqueCoins: new Set(rows.map((r) => r.getAttribute('data-coin'))).size,
        bad: Object.keys(fails).reduce((n, k) => n + fails[k], 0),
        hasVolText: (rows[0].textContent || '').includes('24h量'),
        legacyRows: list.querySelectorAll('.perp-mkt-row').length
      };
    })()`);
    assert.equal(sheetShape.wrappers, 1, `markets sheet must render a single Preact wrapper, got ${sheetShape.wrappers}`);
    assert.equal(sheetShape.wrapperClass, 'flex flex-col gap-1', `sheet wrapper class must stay unchanged, got "${sheetShape.wrapperClass}"`);
    assert.equal(sheetShape.rowCount, sheetShape.marketCount, `sheet rows must equal real market count (${sheetShape.marketCount}), got ${sheetShape.rowCount}`);
    assert.equal(sheetShape.uniqueCoins, sheetShape.rowCount, 'sheet rows must not duplicate coins (double render)');
    assert.equal(sheetShape.bad, 0, `every .perp-market-item must keep role/tabindex/data-action/star/leverage-badge/price markup, fails: ${JSON.stringify(sheetShape.fails)}`);
    assert.equal(sheetShape.hasVolText, true, 'sheet rows must keep the "24h量 $x" volume line');
    assert.equal(sheetShape.legacyRows, 0, 'old shard must not inject legacy .perp-mkt-row markup');

    // 2) 点行进入交易页：sheet 关闭 + 头部币对跟随 + 概览页隐藏
    await cdp.clickReal('#perp-market-list .perp-market-item[data-coin="ETH"]');
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'trade panel visible after sheet row click');
    const enteredTrade = await cdp.evalJs(`(() => ({
      coin: window.__TEST_HOOKS__.state.perp.selectedCoin,
      title: (document.getElementById('perp-coin-name')?.textContent || '').trim(),
      sheetOpen: document.getElementById('sheet-perp-markets')?.classList.contains('open'),
      overviewHidden: document.getElementById('perp-overview-panel')?.classList.contains('hidden')
    }))()`);
    assert.equal(enteredTrade.coin, 'ETH', `sheet row click must select ETH, got ${enteredTrade.coin}`);
    assert.ok(enteredTrade.title.includes('ETH'), `trade header must follow sheet row, got "${enteredTrade.title}"`);
    assert.equal(enteredTrade.sheetOpen, false, 'markets sheet must close after selecting a market');
    assert.equal(enteredTrade.overviewHidden, true, 'overview panel must be hidden in trade view');

    // 3) 单位切换：USDC ▾ <-> <base> ▾，保证金输入框 placeholder 同步（币/张）
    const unitBefore = await cdp.evalJs(`(document.getElementById('btn-perp-input-unit')?.textContent || '').trim()`);
    assert.match(unitBefore, /USDC ▾/, `unit toggle must start on USDC, got "${unitBefore}"`);
    await cdp.clickReal('#btn-perp-input-unit');
    await cdp.waitFor(`(document.getElementById('btn-perp-input-unit')?.textContent || '').includes('ETH')`, 2000, 'unit switched to coin');
    const coinUnit = await cdp.evalJs(`(() => ({
      btn: (document.getElementById('btn-perp-input-unit')?.textContent || '').trim(),
      ph: document.getElementById('perp-margin-input')?.getAttribute('placeholder') || ''
    }))()`);
    assert.match(coinUnit.btn, /^ETH ▾$/, `coin unit toggle must show "ETH ▾", got "${coinUnit.btn}"`);
    assert.match(coinUnit.ph, /ETH/, `coin unit placeholder must mention ETH, got "${coinUnit.ph}"`);
    await cdp.clickReal('#btn-perp-input-unit');
    await cdp.waitFor(`(document.getElementById('btn-perp-input-unit')?.textContent || '').includes('USDC')`, 2000, 'unit switched back to USDC');

    // 4) 资金费率面板：右侧盘口顶部 1h 费率 + 结算倒计时字段（Domain 计算）
    const funding = await cdp.evalJs(`(() => {
      const row = document.querySelector('#perp-trade-panel .perp-ob-funding-row');
      const el = document.getElementById('perp-ob-funding-countdown');
      return {
        hasRow: Boolean(row),
        label: (row?.querySelector('.meta-key')?.textContent || '').trim(),
        text: (el?.textContent || '').trim(),
        cls: el?.getAttribute('class') || ''
      };
    })()`);
    assert.equal(funding.hasRow, true, '.perp-ob-funding-row must stay in the orderbook header');
    assert.match(funding.label, /资金费率/, `funding row label must stay 资金费率(1h)/倒计时, got "${funding.label}"`);
    assert.match(funding.text, /^-?\d+\.\d+% \/ (?:\d{1,2}:\d{2}(?::\d{2})?|--)$/, `funding countdown must render "rate / countdown", got "${funding.text}"`);
    assert.equal(funding.cls, 'mono', `funding countdown class must stay mono, got "${funding.cls}"`);

    // 5) TP-SL 非法值本地拒绝：不弹假执行、不打交易所 API
    const attemptsBefore = perpOrderAttempts;
    await cdp.typeReal('#perp-margin-input', '10');
    await cdp.waitFor(`document.getElementById('btn-perp-submit-long')?.disabled === false`, 2000, '#btn-perp-submit-long enabled after margin input');
    await cdp.typeReal('#perp-tp-input', '-5');
    await cdp.clickReal('#btn-perp-submit-long');
    const tpToast = await waitForToastText(cdp, '止盈价必须为大于 0', 2000, 'invalid TP rejection toast');
    assert.doesNotMatch(tpToast, /保证金不足|请输入限价价格|最低名义/, `invalid TP/SL must be reported before margin/limit block reasons, got "${tpToast}"`);
    assert.equal(perpOrderAttempts, attemptsBefore, 'invalid TP must be rejected locally before any exchange API call');

    // 顺序回归：可用保证金不足（依赖账户数据）不得抢在非法 TP（纯输入语法错误）之前上报。
    // 先补齐限价价格，让“保证金不足”成为唯一并存的阻断原因（否则只是缺少限价）。
    await cdp.typeReal('#perp-limit-price-input', '3400');
    await cdp.typeReal('#perp-margin-input', '999999');
    await cdp.clickReal('#btn-perp-submit-long');
    const tpToastNoMargin = await waitForToastText(cdp, '止盈价必须为大于 0', 2000, 'invalid TP rejection wins over insufficient margin');
    assert.doesNotMatch(tpToastNoMargin, /保证金不足/, `TP syntax error must win over margin_insufficient, got "${tpToastNoMargin}"`);
    assert.equal(perpOrderAttempts, attemptsBefore, 'invalid TP with insufficient margin must still be rejected locally');

    // 保证金校验本身不得被弱化：TP/SL 合法时，余额不足必须本地拒绝且零请求
    await cdp.evalJs(`(() => {
      const tp = document.getElementById('perp-tp-input');
      tp.value = '';
      tp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await cdp.clickReal('#btn-perp-submit-long');
    const marginToast = await waitForToastText(cdp, '保证金不足', 2000, 'insufficient margin rejected locally');
    assert.match(marginToast, /保证金不足/, `margin check must stay enforced, got "${marginToast}"`);
    assert.equal(perpOrderAttempts, attemptsBefore, 'insufficient margin must be rejected locally before any exchange API call');
    await cdp.typeReal('#perp-margin-input', '10');

    await cdp.typeReal('#perp-sl-input', '0');
    await cdp.clickReal('#btn-perp-submit-long');
    const slToast = await waitForToastText(cdp, '止损价必须为大于 0', 2000, 'invalid SL rejection toast');
    assert.doesNotMatch(slToast, /保证金不足|请输入限价价格|最低名义/, `invalid SL must be reported before margin/limit block reasons, got "${slToast}"`);
    assert.equal(perpOrderAttempts, attemptsBefore, 'invalid SL must be rejected locally before any exchange API call');

    await cdp.clickReal('#btn-perp-back');
    await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 2000, 'back to perp overview');
  });

  test('E2E 29: 发送 sheet 由 Preact 独占渲染（字段 id 基线、切币种清空金额、余额不足本地拦截、关闭重开无残留、零第二份表单）', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'wallet view visible for E2E 29');
    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 3000, 'send sheet open for E2E 29');

    // 1) 字段 id 集合与迁移前基线一致，且每个 id 只存在一个节点（旧分片不再插第二份表单）
    const baselineIds = [
      'sheet-send', 'send-asset-select', 'send-source-select', 'send-recipient-input',
      'send-detected-net', 'send-evm-chain-row', 'send-evm-chain-pills', 'send-amount-input',
      'send-available-bal', 'send-gas-fix-banner', 'send-gas-fix-text', 'btn-send-gas-fix',
      'btn-send-max', 'send-route-preview', 'send-tx-receipt', 'btn-confirm-send'
    ];
    const structure = await cdp.evalJs(`(() => {
      const ids = ${JSON.stringify(baselineIds)};
      const counts = {};
      ids.forEach((id) => { counts[id] = document.querySelectorAll('#' + id).length; });
      const slots = ['send-detected-net', 'send-evm-chain-pills', 'send-available-bal', 'send-gas-fix-text', 'send-tx-receipt'];
      const fw = (window.__TEST_HOOKS__ && window.__TEST_HOOKS__.framework) || {};
      const canCheck = typeof fw.isPanelSlotRegistered === 'function';
      return {
        counts,
        sheets: document.querySelectorAll('#sheet-send').length,
        bodies: document.querySelectorAll('#sheet-send .sheet-body').length,
        amountInputs: document.querySelectorAll('#send-amount-input').length,
        sourceSelects: document.querySelectorAll('#send-source-select').length,
        forms: document.querySelectorAll('#sheet-send form').length,
        unregistered: canCheck ? slots.filter((id) => !fw.isPanelSlotRegistered(id)) : ['isPanelSlotRegistered missing'],
        sourceOptions: Array.from(document.getElementById('send-source-select')?.options || []).map((o) => o.value),
        sourceValue: document.getElementById('send-source-select')?.value || '',
        availableBal: (document.getElementById('send-available-bal')?.textContent || '').trim()
      };
    })()`);
    for (const id of baselineIds) {
      assert.equal(structure.counts[id], 1, `#${id} must exist exactly once after the Preact migration, got ${structure.counts[id]}`);
    }
    assert.equal(structure.sheets, 1, `only one #sheet-send may exist, got ${structure.sheets}`);
    assert.equal(structure.bodies, 1, `send sheet must keep a single .sheet-body, got ${structure.bodies}`);
    assert.equal(structure.amountInputs, 1, `only one #send-amount-input may exist, got ${structure.amountInputs}`);
    assert.equal(structure.sourceSelects, 1, `only one #send-source-select may exist, got ${structure.sourceSelects}`);
    assert.equal(structure.forms, 0, 'send sheet must not gain a duplicated <form> wrapper');
    assert.deepEqual(structure.unregistered, [], `send panels must be Preact PanelSlots, unregistered: ${structure.unregistered.join(',')}`);
    assert.ok(structure.sourceOptions.length > 0 && structure.sourceValue.length > 0, 'source select must still be populated synchronously by the shard');
    assert.ok(structure.availableBal.length > 0, `可用余额 must be rendered by SendAvailableBalPanel, got "${structure.availableBal}"`);

    // 2) 0x 收款人：EVM 目标网络 pill 行由 Preact 渲染（10 条、无 wrapper、单一 active），识别文案带 EVM
    await cdp.typeReal('#send-recipient-input', '0x2222222222222222222222222222222222222222');
    await cdp.waitFor(`document.querySelectorAll('#send-evm-chain-pills > button.filter-pill').length === 10`, 3000, 'EVM chain pills rendered for E2E 29');
    const pills = await cdp.evalJs(`(() => {
      const row = document.getElementById('send-evm-chain-row');
      const host = document.getElementById('send-evm-chain-pills');
      const btns = Array.from(host.children);
      const label = document.getElementById('send-detected-net');
      const span = label ? label.querySelector('span') : null;
      return {
        rowHidden: row ? row.classList.contains('hidden') : true,
        children: host.childElementCount,
        nonButton: btns.filter((b) => b.tagName !== 'BUTTON').length,
        actions: Array.from(new Set(btns.map((b) => b.getAttribute('data-action')))),
        chains: btns.map((b) => b.getAttribute('data-chain')),
        classes: Array.from(new Set(btns.map((b) => b.className))),
        active: btns.filter((b) => b.classList.contains('active')).length,
        labelText: (label?.textContent || '').trim(),
        labelColor: span ? span.style.color : ''
      };
    })()`);
    assert.equal(pills.rowHidden, false, 'target EVM network row must be visible for an 0x recipient');
    assert.equal(pills.children, 10, `EVM pills must be exactly 10 direct children (no wrapper/second copy), got ${pills.children}`);
    assert.equal(pills.nonButton, 0, `EVM pills must be direct <button> children, got ${pills.nonButton} non-button`);
    assert.deepEqual(pills.actions, ['set-send-evm-chain'], `pills must keep data-action=set-send-evm-chain, got ${JSON.stringify(pills.actions)}`);
    assert.equal(new Set(pills.chains).size, 10, `pill data-chain keys must stay unique, got ${JSON.stringify(pills.chains)}`);
    assert.equal(pills.active, 1, `exactly one EVM pill may be active, got ${pills.active}`);
    assert.equal(pills.classes.every((c) => c === 'filter-pill' || c === 'filter-pill ' || c === 'filter-pill active'), true, `pill class must stay "filter-pill[ active]", got ${JSON.stringify(pills.classes)}`);
    assert.match(pills.labelText, /\(EVM\)$/, `detected-network label must end with (EVM), got "${pills.labelText}"`);
    assert.equal(pills.labelColor, 'var(--cyan-glow)', `detected-network label must keep cyan tone, got "${pills.labelColor}"`);

    // 3) 余额不足：本地拦截（先校验余额再发请求）——按钮置灰并把「余额不足 (当前可用: …)」就地展示，
    //    点击禁用按钮不产生任何广播（旧 toast 路径已由 Preact 按钮态取代，断言强度不变）。
    const rpcBefore29 = sendRpcAttempts;
    await cdp.typeReal('#send-amount-input', '999999');
    await cdp.waitFor(`(() => {
      const b = document.getElementById('btn-confirm-send');
      return Boolean(b && b.disabled === true && /余额不足 \\(当前可用:/.test(b.textContent || ''));
    })()`, 3000, 'send confirm disabled with balance hint for E2E 29');
    const insufToast = await cdp.evalJs(`(document.getElementById('btn-confirm-send')?.textContent || '').trim()`);
    assert.match(insufToast, /余额不足 \(当前可用: /, `insufficient-balance copy must stay positive and show available, got "${insufToast}"`);
    await cdp.clickReal('#btn-confirm-send');
    assert.equal(sendRpcAttempts, rpcBefore29, 'insufficient-balance send must be blocked locally before any broadcast');

    // 4) 切币种：金额（DOM）清空、收款人保留（与迁移前一致）、state 金额不得被持久化
    const switched = await cdp.evalJs(`(() => {
      const sel = document.getElementById('send-asset-select');
      const options = Array.from(sel.options).map((o) => o.value);
      const current = sel.value;
      const next = options.find((v) => v !== current) || '';
      const amt = document.getElementById('send-amount-input');
      const rec = document.getElementById('send-recipient-input');
      if (!next) return { ok: false, options, current, next: '', amount: amt.value, recipient: rec.value };
      // 真实交互：点开下拉时焦点已离开金额输入框（旧分片的清空逻辑按 activeElement 保护正在输入的框）
      amt.blur();
      sel.focus();
      sel.value = next;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        ok: true, options, current, next,
        amount: amt.value,
        amountValue: amt.value,
        recipient: rec.value,
        stateAmount: String(window.__TEST_HOOKS__.state.send.amount ?? ''),
        stateRecipient: String(window.__TEST_HOOKS__.state.send.recipient ?? '')
      };
    })()`);
    assert.equal(switched.ok, true, `wallet must expose >= 2 send symbols to test the asset switch, got ${JSON.stringify(switched.options)}`);
    assert.equal(switched.amount, '', `switching asset must clear the amount input (double-clear red line), got "${switched.amount}"`);
    assert.equal(switched.stateAmount, '', `switching asset must not leave a persisted amount in state, got "${switched.stateAmount}"`);
    assert.equal(switched.recipient, '0x2222222222222222222222222222222222222222', `recipient must be preserved across asset switch, got "${switched.recipient}"`);

    // 5) 关闭 → 重开：DOM 与 state 双清、回执/识别文案无残留、pills 不累积（旧分片零第二份 DOM）
    await cdp.clickReal('#send-amount-input');
    await cdp.typeReal('#send-amount-input', '1');
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed for E2E 29');
    const closedState = await cdp.evalJs(`(() => ({
      amount: document.getElementById('send-amount-input')?.value || '',
      recipient: document.getElementById('send-recipient-input')?.value || '',
      stateAmount: String(window.__TEST_HOOKS__.state.send.amount ?? ''),
      stateRecipient: String(window.__TEST_HOOKS__.state.send.recipient ?? ''),
      receiptHidden: Boolean(document.getElementById('send-tx-receipt')?.classList.contains('hidden')),
      receiptText: (document.getElementById('send-tx-receipt')?.textContent || '').trim(),
      detected: (document.getElementById('send-detected-net')?.textContent || '').trim(),
      evmRowHidden: Boolean(document.getElementById('send-evm-chain-row')?.classList.contains('hidden'))
    }))()`);
    assert.equal(closedState.amount, '', 'closing send sheet must clear the amount input');
    assert.equal(closedState.recipient, '', 'closing send sheet must clear the recipient input');
    assert.equal(closedState.stateAmount, '', 'closing send sheet must clear state.send.amount');
    assert.equal(closedState.stateRecipient, '', 'closing send sheet must clear state.send.recipient');
    assert.equal(closedState.receiptHidden, true, 'receipt must stay hidden after close');
    assert.equal(closedState.detected, '', `detected-network label must be cleared on close, got "${closedState.detected}"`);
    assert.equal(closedState.evmRowHidden, true, 'EVM chain row must be hidden after close');

    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet reopened for E2E 29');
    const reopened = await cdp.evalJs(`(() => ({
      amount: document.getElementById('send-amount-input')?.value || '',
      recipient: document.getElementById('send-recipient-input')?.value || '',
      receipt: (document.getElementById('send-tx-receipt')?.textContent || '').trim(),
      detected: (document.getElementById('send-detected-net')?.textContent || '').trim(),
      pills: document.querySelectorAll('#send-evm-chain-pills > button').length,
      evmRowHidden: Boolean(document.getElementById('send-evm-chain-row')?.classList.contains('hidden')),
      sheets: document.querySelectorAll('#sheet-send').length,
      bodies: document.querySelectorAll('#sheet-send .sheet-body').length,
      amountInputs: document.querySelectorAll('#send-amount-input').length,
      receiptNodes: document.querySelectorAll('#send-tx-receipt').length
    }))()`);
    assert.equal(reopened.amount, '', `reopened sheet must not restore a stale amount, got "${reopened.amount}"`);
    assert.equal(reopened.recipient, '', `reopened sheet must not restore a stale recipient, got "${reopened.recipient}"`);
    assert.equal(reopened.receipt, '', `reopened sheet must not restore a stale receipt, got "${reopened.receipt}"`);
    assert.equal(reopened.detected, '', `reopened sheet must not restore a stale detected-network label, got "${reopened.detected}"`);
    assert.equal(reopened.pills <= 10, true, `EVM pills must never accumulate across open/close cycles, got ${reopened.pills}`);
    assert.equal(reopened.evmRowHidden, true, 'EVM chain row must stay hidden right after reopen');
    assert.equal(reopened.sheets, 1, 'reopening must not duplicate #sheet-send');
    assert.equal(reopened.bodies, 1, 'reopening must not duplicate .sheet-body');
    assert.equal(reopened.amountInputs, 1, 'reopening must not duplicate #send-amount-input');
    assert.equal(reopened.receiptNodes, 1, 'reopening must not duplicate #send-tx-receipt');

    // 6) 回执面板结构（不进链，直接推视图模型）：meta 行 + 查看详情/区块浏览器/完成 与迁移前一致
    const receipt = await cdp.evalJs(`(async () => {
      const fw = window.__TEST_HOOKS__.framework;
      fw.setPanelProps('send-tx-receipt', {
        visible: true,
        rows: [
          { key: 'status', value: '✅ 已发出', mono: false, tone: 'emerald' },
          { key: 'amount', value: '1.000000 NEAR', mono: true, tone: '' },
          { key: 'recipient', value: '0x2222…2222', mono: true, tone: '' },
          { key: 'txHash', value: 'abc123…def456', mono: true, tone: 'emerald' }
        ],
        labels: { status: '状态', amount: '数量', recipient: '收款地址', txHash: '交易哈希' },
        explorerUrl: 'https://explorer.near.org/transactions/abc'
      });
      await new Promise((r) => setTimeout(r, 80));
      const host = document.getElementById('send-tx-receipt');
      const rows = Array.from(host.querySelectorAll('.meta-row'));
      const link = host.querySelector('a.btn-ghost-sm');
      const detail = document.getElementById('btn-send-receipt-detail');
      const done = document.getElementById('btn-send-receipt-done');
      const snap = {
        rows: rows.length,
        keys: rows.map((r) => (r.querySelector('.meta-key')?.textContent || '').trim()),
        vals: rows.map((r) => (r.querySelector('.meta-val')?.textContent || '').trim()),
        valClasses: Array.from(new Set(rows.map((r) => r.querySelector('.meta-val')?.className || ''))),
        emeraldVals: host.querySelectorAll('.meta-val.text-emerald').length,
        detailText: (detail?.textContent || '').trim(),
        doneText: (done?.textContent || '').trim(),
        linkHref: link ? link.getAttribute('href') : '',
        linkTarget: link ? link.getAttribute('target') : '',
        linkRel: link ? link.getAttribute('rel') : '',
        actionRow: host.querySelectorAll('.flex.items-center.gap-2').length,
        hostText: (host.textContent || '').trim()
      };
      fw.setPanelProps('send-tx-receipt', { visible: false });
      await new Promise((r) => setTimeout(r, 80));
      snap.clearedRows = document.getElementById('send-tx-receipt').querySelectorAll('.meta-row').length;
      snap.clearedText = (document.getElementById('send-tx-receipt').textContent || '').trim();
      return snap;
    })()`);
    assert.equal(receipt.rows, 4, `receipt must render 4 meta rows, got ${receipt.rows}`);
    assert.deepEqual(receipt.keys, ['状态', '数量', '收款地址', '交易哈希'], `receipt labels must match the pre-migration copy, got ${JSON.stringify(receipt.keys)}`);
    assert.deepEqual(receipt.vals, ['✅ 已发出', '1.000000 NEAR', '0x2222…2222', 'abc123…def456'], `receipt values must keep their formatting, got ${JSON.stringify(receipt.vals)}`);
    assert.equal(receipt.emeraldVals, 2, `status + txHash rows must keep text-emerald, got ${receipt.emeraldVals}`);
    assert.equal(receipt.valClasses.every((c) => c === 'meta-val' || c === 'meta-val mono' || c === 'meta-val text-emerald' || c === 'meta-val mono text-emerald'), true, `meta-val class must stay "meta-val[ mono][ text-*]", got ${JSON.stringify(receipt.valClasses)}`);
    assert.equal(receipt.detailText, '查看详情', `receipt detail button copy must not change, got "${receipt.detailText}"`);
    assert.equal(receipt.doneText, '完成', `receipt done button copy must not change, got "${receipt.doneText}"`);
    assert.equal(receipt.linkHref, 'https://explorer.near.org/transactions/abc', 'explorer link must keep the Domain-resolved url');
    assert.equal(receipt.linkTarget, '_blank', 'explorer link must stay target=_blank');
    assert.equal(receipt.linkRel, 'noopener noreferrer', 'explorer link must keep rel=noopener noreferrer');
    assert.equal(receipt.actionRow, 1, `receipt must keep a single action row, got ${receipt.actionRow}`);
    assert.equal(receipt.clearedRows, 0, 'clearing receipt props must remove every meta row');
    assert.equal(receipt.clearedText, '', `cleared receipt must be empty, got "${receipt.clearedText}"`);

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed after E2E 29');
  });

  // 缺陷复现卡：切币种不清 orderType（遗留 limit + 空限价）＋切币种不清 TP/SL，
  // 以及任何被 evaluatePerpOrderState 拦住的下单在 error 为空时静默 return（零反馈）。
  test('E2E 30: 切币种必须回到市价并双清金额/限价/TP-SL；被校验阻断的下单必须有 toast 且零交易所请求', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`!document.getElementById('view-perp')?.classList.contains('hidden')`, 2000, 'perp view visible for E2E 30');
    // 上一张卡（E2E 27）停在概览；若仍在交易页则先返回，保证从概览点行进入。
    if (await cdp.evalJs(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`)) {
      await cdp.clickReal('#btn-perp-back');
      await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 2000, 'back to perp overview for E2E 30');
    }
    await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length > 0`, 4000, 'perp overview rows ready for E2E 30');
    await cdp.clickReal('#perp-overview-list .perp-overview-row');
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'perp trade panel visible for E2E 30');

    const startCoin30 = await cdp.evalJs(`window.__TEST_HOOKS__.state.perp.selectedCoin`);
    const markPx30 = await cdp.evalJs(`Number((window.__TEST_HOOKS__.state.perp.markets || []).find((m) => m.name === window.__TEST_HOOKS__.state.perp.selectedCoin)?.markPx || 0)`);
    assert.ok(markPx30 > 0, `perp mark price must be real before ticket input, got ${markPx30}`);

    // 1) 缺陷现场第一步：把票面切到限价
    await cdp.clickReal('#perp-type-limit');
    await cdp.waitFor(`window.__TEST_HOOKS__.state.perp.orderType === 'limit'`, 2000, 'orderType switched to limit');
    await cdp.typeReal('#perp-margin-input', '15');
    await cdp.typeReal('#perp-tp-input', (markPx30 * 1.2).toFixed(2));
    await cdp.typeReal('#perp-sl-input', (markPx30 * 0.8).toFixed(2));
    const filled30 = await cdp.evalJs(`(() => ({
      orderType: window.__TEST_HOOKS__.state.perp.orderType,
      margin: (document.getElementById('perp-margin-input')?.value || ''),
      tp: (document.getElementById('perp-tp-input')?.value || ''),
      sl: (document.getElementById('perp-sl-input')?.value || '')
    }))()`);
    assert.equal(filled30.orderType, 'limit', 'ticket must be in limit mode before switching coin');
    assert.ok(filled30.margin && filled30.tp && filled30.sl, `form must hold real user input before switching coin, got ${JSON.stringify(filled30)}`);

    // 2) 真实点切换币种：头部币对 -> 市场 sheet -> 另一个币
    const targetCoin30 = startCoin30 === 'SOL' ? 'ETH' : 'SOL';
    await cdp.clickReal('#perp-coin-btn');
    await cdp.waitFor(`document.getElementById('sheet-perp-markets')?.classList.contains('open')`, 2000, 'markets sheet open for E2E 30');
    await cdp.waitFor(`document.querySelectorAll('#perp-market-list .perp-market-item').length >= 40`, 3000, 'markets sheet rows ready for E2E 30');
    await cdp.clickReal(`#perp-market-list .perp-market-item[data-coin="${targetCoin30}"]`);
    await cdp.waitFor(`window.__TEST_HOOKS__.state.perp.selectedCoin === ${JSON.stringify(targetCoin30)}`, 3000, `coin switched to ${targetCoin30}`);
    await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 2000, 'trade panel visible after coin switch');

    // 3) 双清断言：orderType 回市价 + 金额/限价/TP/SL 的 state 与 DOM 全空
    const afterSwitch30 = await cdp.evalJs(`(() => {
      const p = window.__TEST_HOOKS__.state.perp;
      const domVal = (id) => { const el = document.getElementById(id); return el ? String(el.value) : null; };
      return {
        coin: p.selectedCoin,
        orderType: p.orderType,
        tif: p.tif,
        state: { marginInput: p.marginInput, limitPriceInput: p.limitPriceInput, tpInput: p.tpInput, slInput: p.slInput, reduceOnly: Boolean(p.reduceOnly) },
        dom: { marginInput: domVal('perp-margin-input'), limitPriceInput: domVal('perp-limit-price-input'), tpInput: domVal('perp-tp-input'), slInput: domVal('perp-sl-input') }
      };
    })()`);
    assert.equal(afterSwitch30.coin, targetCoin30, `coin must switch to ${targetCoin30}, got ${afterSwitch30.coin}`);
    assert.equal(afterSwitch30.orderType, 'market', `切币种后 orderType 必须回到默认市价，实际 "${afterSwitch30.orderType}"（旧缺陷会遗留 limit + 空价格并静默拦截）`);
    assert.equal(afterSwitch30.tif, 'Ioc', `切币种后 tif 必须回到 Ioc，实际 "${afterSwitch30.tif}"`);
    for (const key of ['marginInput', 'limitPriceInput', 'tpInput', 'slInput']) {
      assert.equal(afterSwitch30.state[key], '', `切币种后 state.perp.${key} 必须清空，实际 "${afterSwitch30.state[key]}"`);
      assert.equal(afterSwitch30.dom[key], '', `切币种后 DOM #perp-${key === 'limitPriceInput' ? 'limit-price-input' : key === 'marginInput' ? 'margin-input' : key === 'tpInput' ? 'tp-input' : 'sl-input'} 必须清空，实际 "${afterSwitch30.dom[key]}"`);
    }
    assert.equal(afterSwitch30.state.reduceOnly, false, '切币种后只减仓勾选必须复位');

    // 4) 静默吞错复现 A：新票面（市价 + 空金额）点买入 —— 必须给出明确原因，且零交易所请求
    const attemptsBefore30 = perpOrderAttempts;
    await cdp.clickReal('#btn-perp-submit-long');
    await waitForEval(cdp, `/请输入开仓金额或数量|Enter an order amount or size/i.test(document.getElementById('toast')?.textContent || '')`, 2500, 'blocked submit (empty amount) must surface an explicit toast, never silent');
    const emptyAmountToast30 = await cdp.evalJs(`(document.getElementById('toast')?.textContent || '').trim()`);
    assert.match(emptyAmountToast30, /请输入开仓金额或数量|Enter an order amount or size/i, `empty-amount block must explain itself, got "${emptyAmountToast30}"`);
    assert.doesNotMatch(emptyAmountToast30, /\b(RPC|HTTP 4\d\d|TypeError|undefined|NaN)\b/i, `block toast must stay user-facing, got "${emptyAmountToast30}"`);
    assert.equal(perpOrderAttempts, attemptsBefore30, 'blocked submit (empty amount) must not reach the exchange API');

    // 5) 静默吞错复现 B：限价模式 + 空限价（原 limit_price_required 静默 return 的唯一现场）
    await cdp.clickReal('#perp-type-limit');
    await cdp.waitFor(`window.__TEST_HOOKS__.state.perp.orderType === 'limit'`, 2000, 'limit mode for limit_price_required repro');
    await cdp.typeReal('#perp-margin-input', '15');
    await cdp.typeReal('#perp-limit-price-input', '');
    await cdp.waitFor(`window.__TEST_HOOKS__.state.perp.limitPriceInput === ''`, 2000, 'limit price cleared for limit_price_required repro');
    await cdp.clickReal('#btn-perp-submit-long');
    await waitForEval(cdp, `/限价价格|limit price/i.test(document.getElementById('toast')?.textContent || '')`, 2500, 'limit_price_required must surface an explicit toast, never silent');
    const limitToast30 = await cdp.evalJs(`(document.getElementById('toast')?.textContent || '').trim()`);
    assert.match(limitToast30, /限价价格|limit price/i, `missing limit price must be reported to the user, got "${limitToast30}"`);
    assert.equal(perpOrderAttempts, attemptsBefore30, 'missing limit price must be rejected locally before any exchange API call');

    // 6) 同币种内不得误清：TP/SL 输入后触发一次重绘（单位切换，不换币），值必须原样保留
    await cdp.clickReal('#perp-type-market');
    await cdp.waitFor(`window.__TEST_HOOKS__.state.perp.orderType === 'market'`, 2000, 'back to market mode');
    const markPx30b = await cdp.evalJs(`Number((window.__TEST_HOOKS__.state.perp.markets || []).find((m) => m.name === window.__TEST_HOOKS__.state.perp.selectedCoin)?.markPx || 0)`);
    const tpKeep30 = (markPx30b * 1.15).toFixed(2);
    const slKeep30 = (markPx30b * 0.85).toFixed(2);
    await cdp.typeReal('#perp-tp-input', tpKeep30);
    await cdp.typeReal('#perp-sl-input', slKeep30);
    await cdp.clickReal('#btn-perp-input-unit');
    await cdp.waitFor(`(document.getElementById('btn-perp-input-unit')?.textContent || '').includes('${targetCoin30}')`, 2000, 'unit toggled to coin unit for E2E 30');
    const kept30 = await cdp.evalJs(`(() => ({
      coin: window.__TEST_HOOKS__.state.perp.selectedCoin,
      orderType: window.__TEST_HOOKS__.state.perp.orderType,
      tp: (document.getElementById('perp-tp-input')?.value || ''),
      sl: (document.getElementById('perp-sl-input')?.value || ''),
      stateTp: window.__TEST_HOOKS__.state.perp.tpInput,
      stateSl: window.__TEST_HOOKS__.state.perp.slInput
    }))()`);
    assert.equal(kept30.coin, targetCoin30, 're-render inside the same coin must not switch coin');
    assert.equal(kept30.orderType, 'market', 're-render inside the same coin must not change orderType');
    assert.equal(kept30.tp, tpKeep30, `same-coin re-render must keep TP input, got "${kept30.tp}"`);
    assert.equal(kept30.sl, slKeep30, `same-coin re-render must keep SL input, got "${kept30.sl}"`);
    assert.equal(kept30.stateTp, tpKeep30, `same-coin re-render must keep state.perp.tpInput, got "${kept30.stateTp}"`);
    assert.equal(kept30.stateSl, slKeep30, `same-coin re-render must keep state.perp.slInput, got "${kept30.stateSl}"`);
    await cdp.clickReal('#btn-perp-input-unit');
    await cdp.waitFor(`(document.getElementById('btn-perp-input-unit')?.textContent || '').includes('USDC')`, 2000, 'unit toggled back to USDC');

    assert.equal(perpOrderAttempts, attemptsBefore30, 'no blocked interaction may ever reach the exchange API');
    await cdp.clickReal('#btn-perp-back');
    await cdp.waitFor(`!document.getElementById('perp-overview-panel')?.classList.contains('hidden')`, 2000, 'back to perp overview after E2E 30');
  });

  // Earn 页三块 DOM（池列表 / 持仓区 / 质押 sheet 的锁仓档位与回执）已由 Preact 组件独占渲染，
  // 旧分片 170 只推视图模型。本卡锁住：行数/class/APY 列存在、点卡片开 sheet、缺 APY 仍为 `--`、零第二份 DOM。
  test('E2E 31: Earn 池列表/持仓区由 Preact 独占渲染（行数与 class、APY 列、缺值为 --、零第二份 DOM）', async () => {
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="wallet"]');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 2000, 'home view visible for E2E 31');
    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(4)');
    await cdp.waitFor(`!document.getElementById('view-earn')?.classList.contains('hidden')`, 2000, 'earn view visible for E2E 31');
    await cdp.waitFor(`document.querySelectorAll('#staking-pools-list .staking-pool-card').length > 0`, 4000, 'earn pool cards rendered for E2E 31');

    // 1) 单容器 / 单列表 wrapper / 卡片 id 唯一：旧分片若仍直写 innerHTML，会出现两份卡片或第二个 wrapper
    const structure31 = await cdp.evalJs(`(() => {
      const list = document.getElementById('staking-pools-list');
      const cards = Array.from(document.querySelectorAll('.staking-pool-card'));
      const ids = cards.map((el) => el.getAttribute('data-pool-id') || '');
      return {
        listCount: document.querySelectorAll('#staking-pools-list').length,
        posListCount: document.querySelectorAll('#earn-my-positions-list').length,
        wrappers: list ? list.querySelectorAll(':scope > .flex.flex-col.gap-2').length : -1,
        cardsInList: list ? list.querySelectorAll('.staking-pool-card').length : -1,
        cardsTotal: cards.length,
        uniqueIds: new Set(ids).size,
        blankIds: ids.filter((id) => !id).length,
        apyColumns: cards.filter((el) => {
          const col = el.querySelector(':scope > .flex.flex-col:last-child');
          return Boolean(col && col.querySelector('span.text-emerald'));
        }).length,
        slotRegistered: Boolean(window.__TEST_HOOKS__ && window.__TEST_HOOKS__.framework && window.__TEST_HOOKS__.framework.isPanelSlotRegistered && window.__TEST_HOOKS__.framework.isPanelSlotRegistered('staking-pools-list'))
      };
    })()`);
    assert.equal(structure31.listCount, 1, 'Earn 池列表容器必须唯一（同 id 只允许一个节点）');
    assert.equal(structure31.posListCount, 1, 'Earn 持仓列表容器必须唯一');
    assert.equal(structure31.slotRegistered, true, 'staking-pools-list 必须是已注册的 Preact PanelSlot');
    assert.equal(structure31.wrappers, 1, `池列表只允许一个 Preact 列表 wrapper，实际 ${structure31.wrappers}`);
    assert.ok(structure31.cardsInList > 0, '池行必须在 #staking-pools-list 内渲染');
    assert.equal(structure31.cardsTotal, structure31.cardsInList, `卡片数量必须与列表内一致（旧分片不得插第二份），实际 ${structure31.cardsTotal} vs ${structure31.cardsInList}`);
    assert.equal(structure31.uniqueIds, structure31.cardsTotal, '池行 data-pool-id 必须唯一（重复即第二份 DOM）');
    assert.equal(structure31.blankIds, 0, '每行都必须带真实 data-pool-id');
    assert.equal(structure31.apyColumns, structure31.cardsTotal, '每行都必须有 APY 列');

    // 2) APY 列结构 + 缺值红线：静态池 apy 为 null（E2E 上游被拦），必须显示 `--`，绝不回退到 0.00%
    const apy31 = await cdp.evalJs(`(() => {
      const cells = Array.from(document.querySelectorAll('#staking-pools-list .staking-pool-card')).map((el) => {
        const col = el.querySelector(':scope > .flex.flex-col:last-child');
        const apyEl = col ? col.querySelector('span.text-emerald') : null;
        const cs = apyEl ? getComputedStyle(apyEl) : null;
        return {
          text: apyEl ? apyEl.textContent.trim() : null,
          fontSize: cs ? cs.fontSize : '',
          fontWeight: cs ? cs.fontWeight : '',
          color: cs ? cs.color : ''
        };
      });
      return { count: cells.length, cells };
    })()`);
    assert.ok(apy31.count > 0, 'APY 列断言至少需要一行池卡片');
    for (const cell of apy31.cells) {
      assert.ok(cell.text !== null, '每行必须有 APY 文本节点');
      assert.match(cell.text, /^(--|\d+(\.\d+)?%|ASR (估算|Est\.) ~\d+\.\d+%|(\d+)%~(\d+)%( 兑换)?)$/, `APY 列只能是百分比或 --，实际 "${cell.text}"`);
      assert.doesNotMatch(cell.text, /^(0|0\.00)%$/, `缺 APY 时不得回退成 0%%，实际 "${cell.text}"`);
      assert.equal(cell.fontSize, '14px', `APY 列字号必须保持 14px，实际 ${cell.fontSize}`);
      assert.equal(cell.fontWeight, '800', `APY 列字重必须保持 800，实际 ${cell.fontWeight}`);
      assert.notEqual(cell.color, 'rgb(0, 0, 0)', 'APY 列必须沿用 emerald 强调色，不允许掉成默认黑色');
    }
    assert.ok(apy31.cells.some((cell) => cell.text === '--'), '未拿到实时 APY 的池必须显示 --（零假数据红线）');

    // 3) 真实点行 → 质押 sheet：标题/APY/输入框都只有一份
    const pickedPool31 = await cdp.evalJs(`(() => {
      const el = document.querySelector('#staking-pools-list .staking-pool-card');
      const id = el ? el.getAttribute('data-pool-id') : '';
      const pool = (window.__TEST_HOOKS__.state.staking.pools || []).find((p) => p && p.id === id);
      return { id, name: pool ? String(pool.name || '') : '' };
    })()`);
    assert.ok(pickedPool31.id, 'E2E 31 需要至少一个可点池行');
    await cdp.clickReal(`#staking-pools-list .staking-pool-card[data-pool-id="${pickedPool31.id}"]`);
    await cdp.waitFor(`document.getElementById('sheet-earn-stake')?.classList.contains('open')`, 3000, 'earn stake sheet open for E2E 31');

    const sheet31 = await cdp.evalJs(`(() => {
      const sheet = document.getElementById('sheet-earn-stake');
      const titleEl = sheet ? sheet.querySelector('#earn-selected-title') : null;
      return {
        titleCount: sheet ? sheet.querySelectorAll('#earn-selected-title').length : -1,
        title: titleEl ? String(titleEl.textContent || '').trim() : '',
        apyText: String(document.getElementById('earn-live-apy')?.textContent || '').trim(),
        rateText: String(document.getElementById('earn-live-rate')?.textContent || '').trim(),
        amountInputs: sheet ? sheet.querySelectorAll('#earn-amount-in').length : -1,
        selectedPoolId: window.__TEST_HOOKS__.state.staking.selectedPoolId
      };
    })()`);
    assert.equal(sheet31.selectedPoolId, pickedPool31.id, '点行必须把选中池写回 state');
    assert.equal(sheet31.titleCount, 1, '质押 sheet 标题节点必须唯一');
    assert.ok(sheet31.title.includes(pickedPool31.name), `质押 sheet 标题必须包含池名 "${pickedPool31.name}"，实际 "${sheet31.title}"`);
    assert.ok(sheet31.title.includes('➔'), `质押 sheet 标题必须沿用 "name (in ➔ out)" 口径，实际 "${sheet31.title}"`);
    assert.match(sheet31.apyText, /^(--|\d+(\.\d+)?%)$/, `sheet 实时年化只能是百分比或 --，实际 "${sheet31.apyText}"`);
    assert.match(sheet31.rateText, /^(--|1\s.+\s=\s\d+\.\d{4}\s.+)$/, `兑换比例只能是 -- 或 x.xxxx 口径，实际 "${sheet31.rateText}"`);
    assert.equal(sheet31.amountInputs, 1, '质押金额输入框必须唯一（旧分片不得再插第二份表单）');

    // 4) 持仓区：可见性与行数一致，且不存在两份渲染
    const positions31 = await cdp.evalJs(`(() => {
      const list = document.getElementById('earn-my-positions-list');
      const card = document.getElementById('earn-my-positions-card');
      const rows = list ? list.querySelectorAll(':scope > .flex.flex-col.gap-2 > div').length : -1;
      const wrappers = list ? list.querySelectorAll(':scope > .flex.flex-col.gap-2').length : -1;
      return {
        rows,
        wrappers,
        hidden: Boolean(card && card.classList.contains('hidden')),
        listCount: document.querySelectorAll('#earn-my-positions-list').length
      };
    })()`);
    assert.equal(positions31.listCount, 1, '持仓列表容器必须唯一');
    assert.ok(positions31.wrappers <= 1, `持仓列表最多一个 Preact wrapper，实际 ${positions31.wrappers}`);
    assert.equal(positions31.hidden, positions31.rows === 0, `持仓卡片可见性必须与行数一致（rows=${positions31.rows}, hidden=${positions31.hidden}）`);
    assert.ok(positions31.rows >= 0, '持仓行数必须可读');

    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-earn-stake')?.classList.contains('open')`, 2000, 'earn stake sheet closed after E2E 31');
    const lockLeaked31 = await cdp.evalJs(`document.body.classList.contains('sheet-open') || document.documentElement.classList.contains('sheet-open')`);
    assert.equal(lockLeaked31, false, '关闭质押 sheet 必须清除滚动锁');
  });

  test('E2E 36: Perps 盘口 8 槽 Preact 单源：行高 22px、点档回填、零 innerHTML、数据刷新前后 rect 不变', async () => {
    const errBase = pageErrors.length;
    const conBase = consoleErrors.length;

    // 0) 自洽导航：不依赖前序用例停留在哪一页
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="perp"]');
    await cdp.waitFor(`!document.getElementById('view-perp')?.classList.contains('hidden')`, 3000, 'perp view visible for E2E 36');
    const tradeHidden36 = await cdp.evalJs(`document.getElementById('perp-trade-panel')?.classList.contains('hidden') !== false`);
    if (tradeHidden36) {
      await cdp.waitFor(`document.querySelectorAll('#perp-overview-list .perp-overview-row').length > 0`, 5000, 'overview rows ready for E2E 36');
      await cdp.clickReal('#perp-overview-list .perp-overview-row');
      await cdp.waitFor(`!document.getElementById('perp-trade-panel')?.classList.contains('hidden')`, 3000, 'trade panel visible for E2E 36');
    }
    await cdp.waitFor(`document.querySelectorAll('#perp-ob-bids > .perp-ob-row').length === 8 && document.querySelectorAll('#perp-ob-asks > .perp-ob-row').length === 8`, 5000, '8 orderbook slots per side for E2E 36');

    // 0b) 首页行文案回归守卫：pair / 24h 成交额由分片下发的视图模型拼装，不得退化成裸币名或 '--'
    const row36 = await cdp.evalJs(`(() => {
      const row = document.querySelector('#perp-overview-list .perp-overview-row');
      return row ? { text: String(row.textContent || '').trim(), coin: row.getAttribute('data-coin') } : null;
    })()`);
    assert.ok(row36, 'overview rows must exist for the copy guard');
    assert.match(row36.text, /-USDC/, `overview pair copy must stay "BASE-USDC", got "${String(row36.text).slice(0, 80)}"`);
    assert.match(row36.text, /24h量 \$/, `overview volume copy must stay "24h量 $x", got "${String(row36.text).slice(0, 80)}"`);

    // 1) 几何基线：每行 22px、间距 2px、8 槽列高 22*8 + 2*7 = 190px（零 CLS 的前提）
    const geo36 = await cdp.evalJs(`(() => {
      const read = (id) => {
        const el = document.getElementById(id);
        const rows = Array.from(el.children);
        const box = el.getBoundingClientRect();
        const first = rows[0].getBoundingClientRect();
        const second = rows[1].getBoundingClientRect();
        return {
          count: rows.length,
          rowH: Math.round(first.height),
          rowW: Math.round(first.width),
          containerH: Math.round(box.height),
          containerW: Math.round(box.width),
          gap: Math.round(second.top - first.top - first.height),
          tag: rows.map((r) => r.tagName + '|' + r.getAttribute('data-action')).join(','),
          kids: Array.from(new Set(rows.map((r) => Array.from(r.children).map((c) => c.tagName).join('+'))))
        };
      };
      return { bids: read('perp-ob-bids'), asks: read('perp-ob-asks') };
    })()`);
    for (const [side, s] of Object.entries(geo36)) {
      assert.equal(s.count, 8, `${side} side must keep exactly 8 slots, got ${s.count}`);
      assert.equal(s.rowH, 22, `${side} row height must stay 22px, got ${s.rowH}`);
      assert.equal(s.gap, 2, `${side} row gap must stay 2px, got ${s.gap}`);
      assert.equal(s.containerH, 190, `${side} column height must stay 190px (8*22 + 7*2), got ${s.containerH}`);
      assert.equal(s.rowW, s.containerW, `${side} rows must stay full-width (${s.containerW}px), got ${s.rowW}`);
      assert.equal(s.tag, Array(8).fill('BUTTON|fill-perp-ob-px').join(','), `${side} slots must stay clickable buttons, got ${s.tag}`);
      assert.deepEqual(s.kids, ['DIV+SPAN+SPAN'], `${side} row structure must stay depth+price+size, got ${JSON.stringify(s.kids)}`);
    }

    // 2) innerHTML 监听：盘口相关节点在数据刷新期间必须 0 次写入（旧分片不得双渲染）
    const watched36 = await cdp.evalJs(`(() => {
      window.__e2e36ObHtml = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      const ids = ['perp-ob-bids', 'perp-ob-asks', 'perp-ob-mid-badge', 'perp-ob-mid-sub', 'perp-ob-bid-summary', 'perp-ob-ask-summary', 'perp-ob-bid-bar', 'perp-ob-ask-bar', 'perp-ob-bid-sz-hdr', 'perp-ob-power-wrap'];
      const found = [];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        found.push(id);
        Object.defineProperty(el, 'innerHTML', {
          configurable: true,
          get() { return desc.get.call(this); },
          set(v) { window.__e2e36ObHtml.push(id); desc.set.call(this, v); }
        });
      }
      return found;
    })()`);
    assert.ok(watched36.includes('perp-ob-bids') && watched36.includes('perp-ob-asks'), `orderbook containers must exist, got ${JSON.stringify(watched36)}`);

    // 3) 真实数据刷新：同一 eval 内「快照 → 换一份 8 档盘口 → 走 162 的 renderPerpOrderbook → 再快照」，
    //    避免后台轮询竞态；断言数据确实变了（数量/占比文案变化）但所有 rect 逐项不变。
    const refresh36 = await cdp.evalJs(`(() => {
      const rectOf = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
      };
      const snap = () => {
        const rows = (id) => Array.from(document.getElementById(id).children).map(rectOf);
        return {
          bids: rows('perp-ob-bids'),
          asks: rows('perp-ob-asks'),
          bidCol: rectOf(document.getElementById('perp-ob-bids')),
          askCol: rectOf(document.getElementById('perp-ob-asks')),
          mid: rectOf(document.querySelector('.perp-ob-mid-wrap'))
        };
      };
      const text = (sel) => String((document.querySelector(sel) || {}).textContent || '').trim();
      const before = snap();
      const beforeSz = text('#perp-ob-bids .perp-ob-row .perp-ob-sz');
      const beforeSum = text('#perp-ob-bid-summary');
      window.__TEST_HOOKS__.state.perp.orderbook = {
        bids: Array.from({ length: 8 }, (_, i) => ({ px: 94000 - i * 4, sz: 4 + i * 1.5, n: 1 })),
        asks: Array.from({ length: 8 }, (_, i) => ({ px: 94100 + i * 4, sz: 9 - i * 0.5, n: 1 })),
        bidRatioPct: 72
      };
      window.__TEST_HOOKS__.ui.renderPerpOrderbook();
      const after = snap();
      return {
        before,
        after,
        beforeSz,
        afterSz: text('#perp-ob-bids .perp-ob-row .perp-ob-sz'),
        beforeSum,
        afterSum: text('#perp-ob-bid-summary'),
        afterPx: text('#perp-ob-bids .perp-ob-row .perp-ob-px'),
        rows: document.querySelectorAll('.perp-ob-row').length
      };
    })()`);
    assert.notEqual(refresh36.afterSz, refresh36.beforeSz, `new sizes must actually render, got "${refresh36.afterSz}"`);
    assert.equal(refresh36.afterSz, '4.0000', `bid sizes must follow szDecimals=4, got "${refresh36.afterSz}"`);
    assert.equal(refresh36.afterPx, '94,000', `best bid label must be re-rendered from new data, got "${refresh36.afterPx}"`);
    assert.equal(refresh36.afterSum, 'B 72%', `bid ratio copy must follow the new bidRatioPct, got "${refresh36.afterSum}"`);
    assert.deepEqual(refresh36.after, refresh36.before, `orderbook must not shift on data refresh (zero CLS), before=${JSON.stringify(refresh36.before)} after=${JSON.stringify(refresh36.after)}`);
    assert.equal(refresh36.rows, 16, `data refresh must not duplicate orderbook rows, got ${refresh36.rows}`);

    // 4) 第二次刷新（档量分布相反、深度条满格）：容器/档位 rect 仍逐项不变
    const refresh36b = await cdp.evalJs(`(() => {
      const rectOf = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
      };
      const snap = () => ({
        bids: Array.from(document.getElementById('perp-ob-bids').children).map(rectOf),
        asks: Array.from(document.getElementById('perp-ob-asks').children).map(rectOf),
        bidCol: rectOf(document.getElementById('perp-ob-bids')),
        askCol: rectOf(document.getElementById('perp-ob-asks'))
      });
      const before = snap();
      window.__TEST_HOOKS__.state.perp.orderbook = {
        bids: Array.from({ length: 8 }, (_, i) => ({ px: 93500 - i * 2, sz: i === 0 ? 30 : 1, n: 1 })),
        asks: Array.from({ length: 8 }, (_, i) => ({ px: 93600 + i * 2, sz: 1, n: 1 })),
        bidRatioPct: 33
      };
      window.__TEST_HOOKS__.ui.renderPerpOrderbook();
      const scales = Array.from(document.querySelectorAll('#perp-ob-bids > .perp-ob-row > .perp-ob-row-depth')).map((d) => d.style.transform);
      return { before, after: snap(), scales, summary: String(document.getElementById('perp-ob-bid-summary').textContent || '') };
    })()`);
    assert.equal(refresh36b.summary, 'B 33%', `second refresh must apply the new ratio, got "${refresh36b.summary}"`);
    assert.equal(refresh36b.scales[0], 'scaleX(1)', `max-size level must fill the depth bar, got "${refresh36b.scales[0]}"`);
    assert.deepEqual(refresh36b.after, refresh36b.before, `repeated refresh must stay pixel-stable, before=${JSON.stringify(refresh36b.before)} after=${JSON.stringify(refresh36b.after)}`);

    // 5) 刷新期间盘口节点零 innerHTML 写入（Preact 独占；行数恒为 8+8）
    const htmlWrites36 = await cdp.evalJs(`window.__e2e36ObHtml.slice()`);
    assert.deepEqual(htmlWrites36, [], `orderbook nodes must never be written via innerHTML, got ${JSON.stringify(htmlWrites36)}`);

    // 5b) 档位变少时仍是固定 8 个槽位（空槽 display:none 占位，DOM 不缩水/不重建）
    const short36 = await cdp.evalJs(`(() => {
      window.__TEST_HOOKS__.state.perp.orderbook = {
        bids: [{ px: 93000, sz: 2 }, { px: 92990, sz: 1 }, { px: 92980, sz: 3 }],
        asks: [{ px: 93100, sz: 2 }, { px: 93110, sz: 1 }]
      };
      window.__TEST_HOOKS__.ui.renderPerpOrderbook();
      const read = (id) => {
        const kids = Array.from(document.getElementById(id).children);
        return {
          children: kids.length,
          visible: kids.filter((k) => k.style.display !== 'none').length,
          hidden: kids.filter((k) => k.style.display === 'none').length,
          tags: Array.from(new Set(kids.map((k) => k.tagName)))
        };
      };
      return { bids: read('perp-ob-bids'), asks: read('perp-ob-asks'), htmlWrites: window.__e2e36ObHtml.length };
    })()`);
    assert.equal(short36.bids.children, 8, `short bid book must still occupy 8 slots, got ${short36.bids.children}`);
    assert.equal(short36.asks.children, 8, `short ask book must still occupy 8 slots, got ${short36.asks.children}`);
    assert.equal(short36.bids.visible, 3, `3-level bid book must show 3 filled slots, got ${short36.bids.visible}`);
    assert.equal(short36.asks.visible, 2, `2-level ask book must show 2 filled slots, got ${short36.asks.visible}`);
    assert.equal(short36.bids.hidden, 5, `3-level bid book must hide the other 5 slots, got ${short36.bids.hidden}`);
    assert.equal(short36.asks.hidden, 6, `2-level ask book must hide the other 6 slots, got ${short36.asks.hidden}`);
    assert.deepEqual(short36.bids.tags, ['BUTTON'], `hidden bid slots must stay buttons, got ${JSON.stringify(short36.bids.tags)}`);
    assert.equal(short36.htmlWrites, 0, `short book re-render must not write innerHTML, got ${short36.htmlWrites}`);

    // 6) 点档回填：点第 3 档买盘 → 委托价 = data-px，票面切换限价，行数不增殖
    const targetPx36 = await cdp.evalJs(`document.querySelectorAll('#perp-ob-bids > .perp-ob-row')[2].getAttribute('data-px')`);
    await cdp.clickReal('#perp-ob-bids > .perp-ob-row:nth-child(3)');
    await cdp.waitFor(`(() => {
      const inp = document.getElementById('perp-limit-price-input');
      return Boolean(inp) && inp.value === ${JSON.stringify(targetPx36)};
    })()`, 3000, 'limit price filled from orderbook click (E2E 36)');
    const filled36 = await cdp.evalJs(`(() => ({
      orderType: window.__TEST_HOOKS__.state.perp.orderType,
      limitPriceInput: window.__TEST_HOOKS__.state.perp.limitPriceInput,
      value: document.getElementById('perp-limit-price-input').value,
      rows: document.querySelectorAll('.perp-ob-row').length,
      htmlWrites: window.__e2e36ObHtml.length
    }))()`);
    assert.equal(filled36.orderType, 'limit', `clicking a book row must switch to limit order, got ${filled36.orderType}`);
    assert.equal(filled36.limitPriceInput, targetPx36, `state limitPriceInput must equal clicked level ${targetPx36}, got ${filled36.limitPriceInput}`);
    assert.equal(filled36.value, targetPx36, `price input must show ${targetPx36}, got ${filled36.value}`);
    assert.equal(filled36.rows, 16, `click re-render must not duplicate rows, got ${filled36.rows}`);
    assert.equal(filled36.htmlWrites, 0, `click re-render must not write innerHTML, got ${filled36.htmlWrites}`);

    // 7) 还原回测夹具的 8 档盘口，避免污染后续用例；全程零未捕获异常/控制台错误
    await cdp.evalJs(`(() => {
      const base = 95000;
      window.__TEST_HOOKS__.state.perp.orderbook = {
        bids: Array.from({ length: 8 }, (_, i) => ({ px: Number((base - (i + 1) * 0.1).toFixed(2)), sz: 10.5, n: 2 })),
        asks: Array.from({ length: 8 }, (_, i) => ({ px: Number((base + (i + 1) * 0.1).toFixed(2)), sz: 9.8, n: 2 }))
      };
      window.__TEST_HOOKS__.ui.renderPerpOrderbook();
      return true;
    })()`);
    await cdp.waitFor(`document.querySelectorAll('#perp-ob-bids > .perp-ob-row').length === 8`, 3000, 'orderbook restored after E2E 36');

    assert.deepEqual(pageErrors.slice(errBase), [], `E2E 36 must not throw, got ${JSON.stringify(pageErrors.slice(errBase))}`);
    assert.deepEqual(consoleErrors.slice(conBase), [], `E2E 36 must not log console errors, got ${JSON.stringify(consoleErrors.slice(conBase))}`);
  });
});
