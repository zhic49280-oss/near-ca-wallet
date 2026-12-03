'use strict';

/**
 * E2E 34 · NEAR 账户与访问密钥面板由 Preact 独占渲染（真实浏览器 375x812，CDP）。
 *
 * 覆盖红线：
 * 1. 密钥列表行结构/class 与像素基线不变（ios-glass-card、padding 10px 12px、行宽=列表宽、字号），
 *    `#near-keys-list` 只有一棵 Preact 子树，旧分片零 innerHTML 写入（不双渲染）。
 * 2. 权限 badge 文案全部来自 Domain（nearKeyPermissionLabel）：「完全权限密钥」/「应用授权密钥」，
 *    当前钱包在用的那把显示「当前使用」且没有删除按钮。
 * 3. 账户摘要/状态徽标/引导卡/注册卡/换钥卡显隐由面板按 Domain 视图模型写入：
 *    `#near-keys-account-id`、`#near-acct-balance-val`、`#near-acct-status-badge`（text + class）。
 * 4. 点击删除按钮 → 打开共享确认弹窗（Domain 文案 + 「高危操作：删除访问密钥」标题），取消后关闭。
 * 5. 防误操作红线：删自己 / 删最后一把 full-access 在任何 RPC 之前被本地拒绝，并有用户可见 toast；
 *    断言期间 view_access_key_list 请求数不增加（证明没打到链上）。
 * 6. 切语言后密钥行文案跟随（面板订阅 state.lang），仍只有一份列表。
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
      if (reqPath === '/__e2e34_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e34 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e34-'));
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

/* 链上密钥 fixture：当前钱包密钥（FunctionCall，在用）+ 一把可删应用密钥 + 唯一一把 full-access。 */
const OTHER_APP_KEY = 'ed25519:AppKeyB11111111111111111111111111111111';
const LAST_FULL_KEY = 'ed25519:FullKeyC1111111111111111111111111111111';
const NEAR_BALANCE_AMOUNT = 2.5;

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('E2E 34 · NEAR 密钥面板 Preact 独占渲染', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  const pageErrors = [];
  let walletNearAccount = '';
  let walletNearKey = '';
  let keyListQueries = 0;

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
        if (rpcReq.method === 'query' && params.request_type === 'view_access_key_list') {
          keyListQueries += 1;
          bodyObj = {
            jsonrpc: '2.0',
            id: rpcReq.id || 1,
            result: {
              keys: [
                { public_key: walletNearKey, access_key: { permission: 'FunctionCall', nonce: 7 } },
                { public_key: OTHER_APP_KEY, access_key: { permission: 'FunctionCall', nonce: 1 } },
                { public_key: LAST_FULL_KEY, access_key: { permission: 'FullAccess', nonce: 3 } }
              ]
            }
          };
        } else if (rpcReq.method === 'query' && params.request_type === 'view_account') {
          bodyObj = {
            jsonrpc: '2.0',
            id: rpcReq.id || 1,
            result: { amount: String(Math.round(NEAR_BALANCE_AMOUNT * 1e24)), locked: '0', storage_usage: 1000 }
          };
        } else if (rpcReq.method === 'query' && params.request_type === 'view_access_key') {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: { permission: 'FunctionCall', nonce: 1 } };
        } else if (rpcReq.method === 'query' && params.request_type === 'call_function') {
          bodyObj = { jsonrpc: '2.0', id: rpcReq.id || 1, result: { result: [], logs: [] } };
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e34_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e34 blank'`, 8000, 'blank device page');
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

  test('E2E 34: NEAR 密钥页由 Preact 独占渲染（行/徽标/账户摘要/删除弹窗/本地拒绝）', async () => {
    // 1. 真实 onboarding：导入助记词建钱包，读出派生出的 NEAR 账户与公钥（RPC fixture 用真值标出「在用密钥」）
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E NearKeys34');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    const walletInfo = await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      return { account: String(w.nearAddress || ''), pub: String(w.nearPublicKey || '') };
    })()`);
    assert.match(walletInfo.account, /^[0-9a-f]{64}$/, 'wallet must have an implicit NEAR account id');
    assert.match(walletInfo.pub, /^ed25519:[1-9A-HJ-NP-Za-km-z]+$/, 'wallet must expose its ed25519 public key');
    walletNearAccount = walletInfo.account;
    walletNearKey = walletInfo.pub;

    // 2. 加载 Hub 工具分包并等待 #near-keys-list 挂载后记录 innerHTML 写入：0 次即证明只有 Preact 写 DOM
    await cdp.evalJs(`window.__TEST_HOOKS__.ensureFeature('hub-tools').then(() => true)`);
    await cdp.waitFor(`Boolean(document.getElementById('near-keys-list'))`, 5000, 'near-keys-list mounted');
    await cdp.evalJs(`(() => {
      const host = document.getElementById('near-keys-list');
      window.__e2e34HtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(host, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { window.__e2e34HtmlWrites.push(String(v).slice(0, 40)); desc.set.call(this, v); }
      });
      return true;
    })()`);

    // 3. Hub → NEAR 账户与密钥（真实点击入口 → 180 编排 → 真实 RPC 拦截 → Domain 整形 → Preact 渲染）
    await cdp.clickReal('.bottom-nav .nav-item[data-tab="hub"]');
    await cdp.waitFor(`Boolean(document.querySelector('.hub-menu-row [data-i18n="hub.nearAcctMenuTitle"]'))`, 6000, 'hub near entry');
    await cdp.evalJs(`document.querySelector('.hub-menu-row [data-i18n="hub.nearAcctMenuTitle"]').closest('.hub-menu-row').click(), true`);
    await cdp.waitFor(`document.getElementById('sheet-near-account')?.classList.contains('open')`, 4000, 'near account sheet open');
    await cdp.waitFor(`document.querySelectorAll('#near-keys-list .ios-glass-card').length === 3`, 12000, 'three key rows rendered');
    // 账户摘要/徽标由面板 effect 落笔，等它写完再快照（与旧分片同步写入等价，useLayoutEffect 不产生中间帧）
    await cdp.waitFor(`(document.getElementById('near-acct-status-badge')?.textContent || '') === '已激活标准账户'`, 4000, 'account chrome written by panel');

    const snapshot = await cdp.evalJs(`(() => {
      const list = document.getElementById('near-keys-list');
      const rows = Array.from(list.querySelectorAll('.ios-glass-card'));
      const listRect = list.getBoundingClientRect();
      return {
        childCount: list.children.length,
        rowsTotal: document.querySelectorAll('#near-keys-list .ios-glass-card').length,
        htmlWrites: (window.__e2e34HtmlWrites || []).length,
        rowClass: rows[0] ? rows[0].className : '',
        rowPadding: rows[0] ? getComputedStyle(rows[0]).padding : '',
        rowWidths: rows.map((r) => Number(r.getBoundingClientRect().width.toFixed(2))),
        listWidth: Number(listRect.width.toFixed(2)),
        badges: rows.map((r) => (r.querySelector('.badge') || {}).textContent || ''),
        badgeClasses: rows.map((r) => (r.querySelector('.badge') || {}).className || ''),
        currentFlags: rows.map((r) => Boolean(r.querySelector('.ca-badge'))),
        deleteKeys: Array.from(document.querySelectorAll('#near-keys-list button[data-action="delete-near-key"]')).map((b) => b.getAttribute('data-pk')),
        keyLabels: rows.map((r) => (r.querySelector('.mono') || {}).textContent || ''),
        accountId: (document.getElementById('near-keys-account-id') || {}).textContent || '',
        balance: (document.getElementById('near-acct-balance-val') || {}).textContent || '',
        badge: (document.getElementById('near-acct-status-badge') || {}).textContent || '',
        badgeClass: (document.getElementById('near-acct-status-badge') || {}).className || '',
        guideHidden: document.getElementById('near-acct-unactivated-guide').classList.contains('hidden'),
        registerHidden: document.getElementById('hub-near-domain-card').classList.contains('hidden'),
        rotateHidden: document.getElementById('near-keys-rotate-card').classList.contains('hidden'),
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    })()`);

    // 行结构 / 像素基线 / 单一子树
    assert.equal(snapshot.childCount, 1, '#near-keys-list must hold exactly one Preact subtree');
    assert.equal(snapshot.rowsTotal, 3, 'exactly three key rows (no second copy from legacy)');
    assert.equal(snapshot.htmlWrites, 0, 'legacy must not write #near-keys-list.innerHTML anymore');
    assert.ok(snapshot.rowClass.includes('ios-glass-card'), `row class baseline drifted: ${snapshot.rowClass}`);
    assert.ok(snapshot.rowClass.includes('flex') && snapshot.rowClass.includes('justify-between'), 'row layout classes unchanged');
    assert.equal(snapshot.rowPadding, '10px 12px', 'row padding must stay 10px 12px');
    assert.deepEqual(snapshot.rowWidths, [snapshot.listWidth, snapshot.listWidth, snapshot.listWidth], 'row width must equal list width');
    assert.equal(snapshot.horizontalOverflow, 0, '375px viewport must not scroll horizontally');

    // 权限 badge 文案来自 Domain + 当前密钥标记 + 可删按钮只有一把（可删的应用密钥）
    assert.deepEqual(snapshot.badges, ['应用授权密钥', '应用授权密钥', '完全权限密钥'], 'permission labels must come from Domain');
    assert.deepEqual(snapshot.badgeClasses, ['badge badge-cyan', 'badge badge-cyan', 'badge badge-emerald'], 'badge tone unchanged');
    assert.deepEqual(snapshot.currentFlags, [true, false, false], 'only the wallet key is marked in use');
    assert.deepEqual(snapshot.deleteKeys, [OTHER_APP_KEY], 'delete button only on deletable app key (never on current / last full-access)');
    assert.equal(snapshot.keyLabels[0], `${walletNearKey.slice(0, 14)}...${walletNearKey.slice(-8)}`, 'public key shortened 14/8');

    // 账户摘要 / 状态徽标 / 卡片显隐全部由面板写入
    assert.equal(snapshot.accountId, `${walletNearAccount.slice(0, 12)}...${walletNearAccount.slice(-8)}`, 'account id shortened 12/8');
    assert.equal(snapshot.badge, '已激活标准账户', 'status badge copy from Domain');
    assert.equal(snapshot.badgeClass, 'badge badge-emerald', 'status badge class from Domain');
    assert.equal(snapshot.guideHidden, true, 'activated account hides the funding guide');
    assert.equal(snapshot.registerHidden, false, 'standard (unnamed) account keeps the .near registration card');
    assert.equal(snapshot.rotateHidden, false, 'activated account shows the rotate card');

    // 4. 余额文案走 Domain 格式化（未知余额显示 --，绝不用 0 冒充）；这里注入真实数值后重推 summary
    await cdp.evalJs(`(() => {
      const w = window.__TEST_HOOKS__.state.getActiveWallet();
      w.nativeBalances = Object.assign({}, w.nativeBalances || {}, { near: ${NEAR_BALANCE_AMOUNT} });
      window.__TEST_HOOKS__.ui.renderNearAccountSummary(w);
      return true;
    })()`);
    await cdp.waitFor(`(document.getElementById('near-acct-balance-val')?.textContent || '') === '${NEAR_BALANCE_AMOUNT} NEAR'`, 3000, 'balance text from domain');

    // 5. 点击删除 → 共享确认弹窗使用 Domain 文案；取消后关闭，全程不触发链上请求
    const queriesBeforeDialog = keyListQueries;
    await cdp.evalJs(`document.querySelector('#near-keys-list button[data-action="delete-near-key"]').click(), true`);
    await cdp.waitFor(`document.getElementById('sheet-confirm-dialog')?.classList.contains('open')`, 3000, 'confirm dialog open');
    const dialog = await cdp.evalJs(`(() => ({
      title: (document.getElementById('confirm-dialog-title') || {}).textContent || '',
      message: (document.getElementById('confirm-dialog-message') || {}).textContent || '',
      ok: (document.getElementById('btn-confirm-dialog-ok') || {}).textContent || '',
      okBackground: getComputedStyle(document.getElementById('btn-confirm-dialog-ok')).backgroundImage
    }))()`);
    const shortOtherKey = `${OTHER_APP_KEY.slice(0, 10)}...${OTHER_APP_KEY.slice(-8)}`;
    assert.equal(dialog.title, '高危操作：删除访问密钥', 'dialog title unchanged');
    assert.equal(dialog.message, `确认永久删除 NEAR 访问密钥 ${shortOtherKey}？删除后该密钥将立即失效且不可恢复。`, 'dialog copy must come from Domain');
    assert.equal(dialog.ok, '确认删除', 'dialog confirm label unchanged');
    assert.match(dialog.okBackground, /gradient/, 'danger action keeps the red gradient');
    assert.equal(keyListQueries, queriesBeforeDialog, 'opening the confirm dialog must not hit RPC');

    await cdp.clickReal('#btn-confirm-dialog-cancel');
    await cdp.waitFor(`!document.getElementById('sheet-confirm-dialog').classList.contains('open')`, 3000, 'confirm dialog closed');

    // 6. 红线：删自己 → 本地拒绝 + toast，且没有任何 RPC
    const queriesBeforeSelf = keyListQueries;
    await cdp.evalJs(`window.__TEST_HOOKS__.ui.deleteNearAccessKeyFromSheet(${JSON.stringify(walletNearKey)}), true`);
    await cdp.waitFor(`/不能删除当前钱包正在使用的密钥/.test(document.getElementById('toast-host')?.textContent || '')`, 3000, 'self-delete blocked toast');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(keyListQueries, queriesBeforeSelf, 'blocking a self-delete must happen before any RPC');
    const selfState = await cdp.evalJs(`(() => ({
      dialogOpen: document.getElementById('sheet-confirm-dialog').classList.contains('open'),
      rows: document.querySelectorAll('#near-keys-list .ios-glass-card').length,
      deleteButtons: document.querySelectorAll('#near-keys-list button[data-action="delete-near-key"]').length
    }))()`);
    assert.equal(selfState.dialogOpen, false, 'blocked delete must not even open the confirm dialog');
    assert.equal(selfState.rows, 3, 'rows untouched after a blocked delete');
    assert.equal(selfState.deleteButtons, 1, 'no duplicate list after a blocked delete');

    // 7. 红线：删最后一把 full-access → 本地拒绝 + toast，且没有任何 RPC
    const queriesBeforeLastFull = keyListQueries;
    await cdp.evalJs(`window.__TEST_HOOKS__.ui.deleteNearAccessKeyFromSheet(${JSON.stringify(LAST_FULL_KEY)}), true`);
    await cdp.waitFor(`/必须至少保留一把完全权限密钥/.test(document.getElementById('toast-host')?.textContent || '')`, 3000, 'last full-access blocked toast');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(keyListQueries, queriesBeforeLastFull, 'blocking the last full-access key must happen before any RPC');

    // 8. 切语言：行内文案跟随（面板订阅 state.lang），仍只有一份列表
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.ui.toggleLanguage(); return true; })()`);
    await cdp.waitFor(`(document.querySelectorAll('#near-keys-list .ios-glass-card')[2]?.querySelector('.badge')?.textContent || '') === 'Full Key'`, 4000, 'english badges');
    const enState = await cdp.evalJs(`(() => {
      const list = document.getElementById('near-keys-list');
      const rows = Array.from(list.querySelectorAll('.ios-glass-card'));
      return {
        badges: rows.map((r) => (r.querySelector('.badge') || {}).textContent || ''),
        deleteLabel: (document.querySelector('#near-keys-list button[data-action="delete-near-key"]') || {}).textContent || '',
        badge: (document.getElementById('near-acct-status-badge') || {}).textContent || '',
        listChildren: list.children.length,
        rows: rows.length,
        htmlWrites: (window.__e2e34HtmlWrites || []).length
      };
    })()`);
    assert.deepEqual(enState.badges, ['App Key', 'App Key', 'Full Key'], 'permission labels follow the language');
    assert.equal(enState.deleteLabel, 'Delete', 'delete label follows the language');
    assert.equal(enState.badge, 'Active Account', 'status badge follows the language (domain + live t)');
    assert.equal(enState.listChildren, 1, 'panel keeps a single root node');
    assert.equal(enState.rows, 3, 'exactly three rows after language switch (no duplicate render)');
    assert.equal(enState.htmlWrites, 0, 'legacy never wrote innerHTML on the keys list');

    const fatal = pageErrors.filter((e) => !/ResizeObserver|favicon|net::ERR/i.test(String(e)));
    assert.deepEqual(fatal, [], `no uncaught page errors, got ${JSON.stringify(fatal)}`);
  });
});
