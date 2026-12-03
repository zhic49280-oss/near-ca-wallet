'use strict';

/**
 * E2E 96 · 发送 sheet 字段区由 Preact 独占渲染（真实 Chrome 375×812，CDP）。
 *
 * 覆盖红线：
 * 1. 字段区（币种/来源/收款人/数量/可用余额/Gas 提示条/确认按钮）只有 Preact 一个 owner：
 *    迁移前旧分片用 `innerHTML` 拼 `<option>`，本测试给这些容器装 innerHTML setter，交互全程必须 0 次写入；
 *    每个字段 id 在 DOM 里只存在一个节点（不双渲染）。
 * 2. 表单双清：切币种、切来源链、关闭弹窗都必须同时清空 `state.send.amount` 与输入框 value；
 *    切币种不得清掉收款人（与迁移前一致）。
 * 3. 余额前置拦截：金额超过可用余额时确认按钮 disabled，并把「XXX 余额不足 (当前可用: …)」直接显示在按钮上；
 *    点击禁用按钮不触发任何广播/交易预览。
 * 4. 中英跟随：`applyLanguage('en')` 后按钮文案切到英文（含 insufficient/available），切回 zh 复原。
 * 5. 布局未变：字段标签仍是 12px，输入框仍是 .input-field.mono，375px 视口无水平溢出。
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

// 监听 innerHTML 写入的字段区容器：旧实现会在这里拼 <option>/回执/detected-net。
const SEND_FORM_CONTAINERS = [
  '#sheet-send',
  '#sheet-send .sheet-body',
  '#send-asset-select',
  '#send-source-select',
  '#send-detected-net',
  '#send-evm-chain-row',
  '#send-evm-chain-pills',
  '#send-available-bal',
  '#send-gas-fix-banner',
  '#send-gas-fix-text',
  '#send-route-preview',
  '#send-tx-receipt'
];

test.describe('E2E 96 · 发送表单 Preact 独占渲染', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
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
      // 链上 RPC / 行情一律回空，断言只依赖注入的本地余额，不依赖外部网络。
      let bodyObj = { txns: [], txs: [], items: [], data: [] };
      if (request.postData && request.postData.includes('"jsonrpc"')) {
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

  test('E2E 96: 字段区 Preact 独占 / 零 innerHTML / 切币种切链双清 / 余额拦截 / 中英跟随', async () => {
    // 1) 真实 onboarding：导入助记词建钱包
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E Send96');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    // 2) 注入本地余额（NEAR 10 / PRL 100 L1 + 50 NEP-141 两条来源链 / SOL 3），语言固定中文
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      const w = st.getActiveWallet();
      w.nativeBalances = Object.assign({}, w.nativeBalances || {}, { near: 10, prl: 100, sol: 3, eth: 1 });
      w.nearNep141Balances = Object.assign({}, w.nearNep141Balances || {}, {
        'prl.omft.near': { raw: '5000000000', formatted: 50 }
      });
      st.setLanguage('zh');
      window.__TEST_HOOKS__.ui.renderAll();
      return true;
    })()`);

    // 3) 给字段区容器装 innerHTML setter：全程 0 次写入即证明 Preact 独占（旧实现 openSendSheet 会拼 option）
    const watched = await cdp.evalJs(`(() => {
      window.__e2e96HtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      const nodes = ${JSON.stringify(SEND_FORM_CONTAINERS)}
        .map((sel) => document.querySelector(sel))
        .filter(Boolean);
      for (const el of nodes) {
        Object.defineProperty(el, 'innerHTML', {
          configurable: true,
          get() { return desc.get.call(this); },
          set(v) {
            window.__e2e96HtmlWrites.push(String(this.id || this.className || this.tagName || '?').slice(0, 40));
            desc.set.call(this, v);
          }
        });
      }
      return nodes.map((el) => el.id || el.className);
    })()`);
    assert.ok(watched.includes('send-asset-select'), 'asset select host must exist before opening the sheet');

    // 4) 打开发送 sheet：字段 id 各一份 + 选项由 Preact 渲染 + 标签字号未变 + 无水平溢出
    await cdp.clickReal('#view-wallet .quick-action-btn:nth-child(1)');
    await cdp.waitFor(`document.getElementById('sheet-send')?.classList.contains('open')`, 3000, 'send sheet open');
    await cdp.waitFor(`document.getElementById('send-asset-select')?.options.length > 0`, 3000, 'asset options rendered by Preact');

    const form = await cdp.evalJs(`(() => {
      const ids = ['send-asset-select', 'send-source-select', 'send-recipient-input', 'send-amount-input',
        'send-detected-net', 'send-evm-chain-row', 'send-evm-chain-pills', 'send-available-bal',
        'send-gas-fix-banner', 'send-gas-fix-text', 'btn-send-max', 'btn-confirm-send', 'send-route-preview', 'send-tx-receipt'];
      const counts = {};
      ids.forEach((id) => { counts[id] = document.querySelectorAll('#' + id).length; });
      const assetSel = document.getElementById('send-asset-select');
      const srcSel = document.getElementById('send-source-select');
      const labels = Array.from(document.querySelectorAll('#sheet-send .sheet-body span[data-i18n]'))
        .filter((el) => /选择资产|转账数量/.test(el.textContent || ''));
      return {
        counts,
        sheets: document.querySelectorAll('#sheet-send').length,
        bodies: document.querySelectorAll('#sheet-send .sheet-body').length,
        assetOptions: Array.from(assetSel.options).map((o) => o.value),
        assetValue: assetSel.value,
        sourceOptions: Array.from(srcSel.options).map((o) => o.value),
        sourceValue: srcSel.value,
        labelsFontSize: labels.map((el) => getComputedStyle(el).fontSize),
        amountClass: document.getElementById('send-amount-input').className,
        overflow: document.documentElement.scrollWidth > 375
      };
    })()`);
    for (const id of Object.keys(form.counts)) {
      assert.equal(form.counts[id], 1, `#${id} must exist exactly once, got ${form.counts[id]}`);
    }
    assert.equal(form.sheets, 1, 'only one #sheet-send');
    assert.equal(form.bodies, 1, 'only one .sheet-body in the send sheet');
    assert.ok(form.assetOptions.length >= 2, `wallet must expose >= 2 send symbols, got ${JSON.stringify(form.assetOptions)}`);
    assert.equal(form.assetOptions.includes(form.assetValue), true, 'selected symbol must exist in options');
    assert.ok(form.sourceOptions.length > 0 && form.sourceValue.length > 0, 'source select must be populated by Preact');
    assert.deepEqual(form.labelsFontSize, ['12px', '12px'], `field labels must keep 12px, got ${JSON.stringify(form.labelsFontSize)}`);
    assert.equal(form.amountClass, 'input-field mono', 'amount input must keep .input-field.mono');
    assert.equal(form.overflow, false, '375px send sheet must not overflow horizontally');

    // 5) 余额前置拦截：金额 > 可用余额 → 按钮 disabled 且就地带「余额不足 (当前可用: …)」
    await cdp.typeReal('#send-recipient-input', 'alice.near');
    await cdp.typeReal('#send-amount-input', '999999');
    await cdp.waitFor(`(() => {
      const b = document.getElementById('btn-confirm-send');
      return Boolean(b && b.disabled === true && /余额不足 \\(当前可用:/.test(b.textContent || ''));
    })()`, 3000, 'confirm disabled with balance hint');
    const insuff = await cdp.evalJs(`(() => {
      const b = document.getElementById('btn-confirm-send');
      const st = window.__TEST_HOOKS__.state;
      return {
        text: (b.textContent || '').trim(),
        stateAmount: String(st.send.amount ?? ''),
        domAmount: document.getElementById('send-amount-input').value
      };
    })()`);
    assert.match(insuff.text, /余额不足 \(当前可用: /, `insufficient copy must show available, got "${insuff.text}"`);
    assert.equal(insuff.domAmount, '999999', 'typed amount must stay in the input');
    assert.equal(insuff.stateAmount, '999999', 'typed amount must be mirrored into state.send.amount');
    await cdp.clickReal('#btn-confirm-send');
    const afterClick = await cdp.evalJs(`(() => ({
      txFlowOpen: Boolean(document.getElementById('sheet-tx-flow')?.classList.contains('open')),
      confirmDisabled: Boolean(document.getElementById('btn-confirm-send')?.disabled)
    }))()`);
    assert.equal(afterClick.txFlowOpen, false, 'clicking the disabled confirm button must not open the tx preview/flow');
    assert.equal(afterClick.confirmDisabled, true, 'confirm button must stay disabled while balance is insufficient');

    // 6) 切币种：金额（State + DOM）清空，收款人保留；切来源链：金额再次清空
    const nextSymbol = await cdp.evalJs(`(() => {
      const sel = document.getElementById('send-asset-select');
      const next = Array.from(sel.options).map((o) => o.value).find((v) => v !== sel.value) || '';
      if (!next) return '';
      sel.value = next;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return next;
    })()`);
    assert.ok(nextSymbol, 'wallet must expose a second send symbol');
    // Preact 在事件后异步重算按钮态：等金额清空 + 按钮恢复可点击再断言（Zero CLS 语义）
    await cdp.waitFor(`(() => {
      const b = document.getElementById('btn-confirm-send');
      return document.getElementById('send-amount-input').value === '' && Boolean(b) && b.disabled === false;
    })()`, 3000, 'symbol switch cleared amount and re-enabled confirm');
    const switched = await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      return {
        amount: document.getElementById('send-amount-input').value,
        stateAmount: String(st.send.amount ?? ''),
        recipient: document.getElementById('send-recipient-input').value,
        stateRecipient: String(st.send.recipient ?? '')
      };
    })()`);
    assert.equal(switched.amount, '', `switching symbol must clear the amount input, got "${switched.amount}"`);
    assert.equal(switched.stateAmount, '', `switching symbol must clear state.send.amount, got "${switched.stateAmount}"`);
    assert.equal(switched.recipient, 'alice.near', `switching symbol must keep the recipient, got "${switched.recipient}"`);
    assert.equal(switched.stateRecipient, 'alice.near', 'recipient must stay mirrored in state.send.recipient');

    // 选中 PRL（有 L1 + NEAR NEP-141 两条来源链），输入金额后切来源链 → 双清
    await cdp.evalJs(`(() => {
      const sel = document.getElementById('send-asset-select');
      const prl = Array.from(sel.options).map((o) => o.value).find((v) => v === 'PRL') || sel.value;
      sel.value = prl;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await cdp.waitFor(`(document.getElementById('send-asset-select')?.value || '') === 'PRL'`, 3000, 'PRL selected in the Preact select');
    await cdp.typeReal('#send-amount-input', '1');
    const sourceOptionCount = await cdp.evalJs(`document.getElementById('send-source-select').options.length`);
    assert.ok(sourceOptionCount >= 2, `PRL must expose >= 2 source chains, got ${sourceOptionCount}`);
    const sourceSwitched = await cdp.evalJs(`(() => {
      const sel = document.getElementById('send-source-select');
      const next = Array.from(sel.options).map((o) => o.value).find((v) => v !== sel.value) || '';
      if (!next) return false;
      sel.value = next;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    assert.equal(sourceSwitched, true, 'source chain select must expose a second option');
    await cdp.waitFor(`document.getElementById('send-amount-input').value === ''`, 3000, 'source switch cleared amount');
    const afterSourceSwitch = await cdp.evalJs(`(() => ({
      amount: document.getElementById('send-amount-input').value,
      stateAmount: String(window.__TEST_HOOKS__.state.send.amount ?? '')
    }))()`);
    assert.equal(afterSourceSwitch.amount, '', `switching source chain must clear the amount input, got "${afterSourceSwitch.amount}"`);
    assert.equal(afterSourceSwitch.stateAmount, '', `switching source chain must clear state.send.amount, got "${afterSourceSwitch.stateAmount}"`);

    // 7) 切英文：按钮文案跟随（空金额 → Confirm send；余额不足 → balance insufficient (available: …)）
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.setLanguage('en'); return true; })()`);
    await cdp.waitFor(`(document.getElementById('btn-confirm-send')?.textContent || '').trim() === 'Confirm send'`, 3000, 'confirm button follows English');
    await cdp.typeReal('#send-amount-input', '999999');
    await cdp.waitFor(`/balance insufficient \\(available:/.test(document.getElementById('btn-confirm-send')?.textContent || '')`, 3000, 'insufficient copy follows English');
    const enCopy = await cdp.evalJs(`(document.getElementById('btn-confirm-send')?.textContent || '').trim()`);
    assert.match(enCopy, /balance insufficient \(available: /, `English insufficient copy must follow, got "${enCopy}"`);
    await cdp.evalJs(`(() => { window.__TEST_HOOKS__.state.setLanguage('zh'); return true; })()`);
    await cdp.waitFor(`/余额不足 \\(当前可用:/.test(document.getElementById('btn-confirm-send')?.textContent || '')`, 3000, 'confirm button follows Chinese again');

    // 8) 关闭弹窗：金额/收款人 State 与 DOM 双清
    await cdp.clickReal('#sheet-backdrop');
    await cdp.waitFor(`!document.getElementById('sheet-send')?.classList.contains('open')`, 2000, 'send sheet closed');
    const closed = await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      return {
        amount: document.getElementById('send-amount-input')?.value || '',
        recipient: document.getElementById('send-recipient-input')?.value || '',
        stateAmount: String(st.send.amount ?? ''),
        stateRecipient: String(st.send.recipient ?? ''),
        detected: (document.getElementById('send-detected-net')?.textContent || '').trim(),
        evmRowHidden: Boolean(document.getElementById('send-evm-chain-row')?.classList.contains('hidden'))
      };
    })()`);
    assert.equal(closed.amount, '', 'closing must clear the amount input');
    assert.equal(closed.recipient, '', 'closing must clear the recipient input');
    assert.equal(closed.stateAmount, '', 'closing must clear state.send.amount');
    assert.equal(closed.stateRecipient, '', 'closing must clear state.send.recipient');
    assert.equal(closed.detected, '', 'closing must clear the detected-network label');
    assert.equal(closed.evmRowHidden, true, 'closing must hide the EVM chain row');

    // 9) 全程零 innerHTML 写入（旧分片不再自建 DOM）
    const writes = await cdp.evalJs(`window.__e2e96HtmlWrites.slice()`);
    assert.deepEqual(writes, [], `send form hosts must never be written via innerHTML, got ${JSON.stringify(writes)}`);

    // 10) 页面零未捕获异常
    assert.deepEqual(pageErrors, [], `no uncaught page errors expected, got ${JSON.stringify(pageErrors)}`);
  });
});
