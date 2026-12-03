'use strict';

/**
 * E2E 96 · 闪兑进行中订单卡 / 闪兑历史列表由 Preact 独占渲染（真实 Chrome 375×812，CDP）。
 *
 * 覆盖红线（130/131 + SwapOrdersPanel）：
 * 1. `#swap-order-card` 与 `#swap-history-list` 的内容只有一棵 Preact 子树，旧分片零 innerHTML
 *    （QR 画布 `#swap-order-qr` 是 000-core 共享画布，按 090 收款同一约定由旧层注入，单独排除）。
 * 2. 阶段进度文案 = Domain `buildSwapActiveOrderView().statusText`（逐字相等），
 *    阶段标记 `data-stage1/data-stage2` 与 Domain 的 isStage1Done/pendingFollow/followUpFailed 一致。
 * 3. 关闭二次确认提示在卡片内由 Preact 渲染（再次点击「完成」才真正关闭）。
 * 4. 未终态订单切回前台会续查（spy 计数 `window.__TEST_HOOKS__.ports.intents.fetchSwapOrderStatus`）。
 * 5. 布局基线不变：卡片占满闪兑面板宽度、状态/交易哈希/充值地址三行保留、375px 无横向溢出。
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
const DEPOSIT_ADDRESS = 'intents_deposit_e2e96';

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

test.describe('E2E 96 · 闪兑订单卡/历史列表 Preact 独占渲染', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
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

    // 链上/行情一律回空：断言的是「面板把 State + Domain 视图模型落到 DOM」，不依赖外部网络。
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
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'application/json' },
          { name: 'access-control-allow-origin', value: '*' }
        ],
        body: Buffer.from(JSON.stringify({ txns: [], txs: [], items: [], data: [], ok: false })).toString('base64')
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

  test('E2E 96: 卡片/列表 Preact 独占 + 阶段文案同源 + 关闭确认 + 前台续查', async () => {
    // 1. 真实 onboarding：导入助记词建钱包
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E SwapOrders96');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    // 2. 切到闪兑页，开启 innerHTML 写入监控（只监控卡片/历史列表子树；QR 画布属 000-core 共享画布）
    await cdp.evalJs(`window.__TEST_HOOKS__.ui.switchTab('swap'); true`);
    await cdp.waitFor(`!document.getElementById('view-swap')?.classList.contains('hidden')`, 4000, 'swap view visible');

    await cdp.evalJs(`(() => {
      window.__e2e96Writes = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) {
          const el = this;
          const scoped = el && typeof el.closest === 'function'
            ? el.closest('#swap-order-card, #swap-history-list')
            : null;
          if (scoped && el.id !== 'swap-order-qr') {
            window.__e2e96Writes.push(String(el.id || el.className || el.tagName).slice(0, 40));
          }
          desc.set.call(this, v);
        }
      });
      return true;
    })()`);

    // 3. 注入真实订单 + 一条闪兑历史，再让旧层走唯一入口 renderSwapOrderCard（只推 State）
    // 渲染入口：只把「订单已变」推给 Preact，不写 DOM。
    const NOTIFY = `(() => {
      const fn = window.__TEST_HOOKS__?.ui?.renderSwapOrderCard;
      if (typeof fn !== 'function') throw new Error('renderSwapOrderCard unavailable');
      fn();
      return true;
    })()`;
    const inject = `(() => {
      const st = window.__TEST_HOOKS__.state;
      const w = st.getActiveWallet();
      const order = {
        walletId: w.id,
        depositAddress: '${DEPOSIT_ADDRESS}',
        status: 'PENDING_DEPOSIT',
        fromSymbol: 'USDC',
        toSymbol: 'PRL',
        createdAt: Date.now(),
        followUpBridgeOut: {
          destinationAsset: 'nep141:prl.omft.near',
          hubContract: 'prl.omft.near',
          hubDecimals: 8,
          hubSymbol: 'PRL',
          recipient: 'prl1p0000000000000000000000000000000000000000000000000000q3p4s5'
        }
      };
      st.swap.activeOrder = order;
      st.saveActiveSwapOrder(order);
      w.activityHistory = [{
        id: 'act_e2e96',
        type: 'swap',
        symbol: 'USDC',
        toSymbol: 'PRL',
        chain: 'near',
        amount: 12.5,
        txHash: '2ee7b7abc4853',
        timestamp: Math.floor(Date.now() / 1000)
      }];
      return true;
    })()`;
    // 先落 State（订单 + 历史），再走唯一渲染入口 —— 顺序反了会读到注入前的陈旧渲染。
    await cdp.evalJs(inject);
    await cdp.evalJs(NOTIFY);
    await cdp.waitFor(`Boolean(document.getElementById('swap-order-card'))`, 5000, 'order card mounted');
    await cdp.waitFor(`(() => {
      const list = document.getElementById('swap-history-list');
      return Boolean(list) && list.children.length === 1 && /USDC ➔ PRL/.test(list.textContent || '');
    })()`, 5000, 'history row rendered from State activityHistory');

    const readCard = `(() => {
      const hooks = window.__TEST_HOOKS__;
      const st = hooks.state;
      const t = (zh, en) => (st.lang === 'en' ? en : zh);
      const vm = hooks.domain.swap.buildSwapActiveOrderView({ order: st.swap.activeOrder, t });
      const card = document.getElementById('swap-order-card');
      const statusEl = document.getElementById('swap-order-status');
      const detailEl = document.getElementById('swap-order-status-detail');
      const panel = document.getElementById('swap-market-panel');
      const list = document.getElementById('swap-history-list');
      const px = (el, prop) => (el ? getComputedStyle(el)[prop] : '');
      return {
        cardExists: Boolean(card),
        cardHidden: Boolean(card && card.classList.contains('hidden')),
        statusText: (statusEl && statusEl.textContent) || '',
        detail: (detailEl && detailEl.textContent) || '',
        vmStatusText: vm.statusText,
        vmStatusLabel: vm.statusLabel,
        stage1: statusEl && statusEl.dataset ? statusEl.dataset.stage1 : '',
        stage2: statusEl && statusEl.dataset ? statusEl.dataset.stage2 : '',
        depositAddr: (document.getElementById('swap-order-deposit-addr') || {}).textContent || '',
        manualHidden: Boolean(document.getElementById('swap-order-manual-box')?.classList.contains('hidden')),
        resumeHidden: Boolean(document.getElementById('btn-resume-swap-stage')?.classList.contains('hidden')),
        metaKeys: Array.from(document.querySelectorAll('#swap-order-card .meta-key')).map((el) => el.textContent.trim()),
        cardWidth: card ? Number(card.getBoundingClientRect().width.toFixed(1)) : 0,
        panelWidth: panel ? Number(panel.getBoundingClientRect().width.toFixed(1)) : 0,
        addrFontSize: px(document.getElementById('swap-order-deposit-addr'), 'fontSize'),
        historyChildren: list ? list.children.length : -1,
        historyText: (list && list.textContent) || '',
        historyRowFont: px(list && list.querySelector('.mono'), 'fontSize'),
        htmlWrites: (window.__e2e96Writes || []).length,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    })()`;

    // 4. 卡片内容 = Domain 视图模型（逐字相等），阶段标记同源
    const first = await cdp.evalJs(readCard);
    assert.equal(first.cardExists, true, 'active order must mount #swap-order-card');
    assert.equal(first.cardHidden, false);
    assert.equal(first.htmlWrites, 0, 'legacy 130 must not write innerHTML inside card/history');
    assert.equal(first.detail, first.vmStatusText, 'stage progress copy must equal Domain statusText');
    assert.ok(first.statusText.includes(first.vmStatusLabel), 'status cell must show the Domain status label');
    assert.match(first.detail, /阶段 1\/2: .*请保持页面开启/);
    assert.equal(first.stage1, 'pending');
    assert.equal(first.stage2, 'pending');
    assert.equal(first.depositAddr, DEPOSIT_ADDRESS);
    assert.equal(first.manualHidden, false, 'manual deposit box stays visible for a non auto-broadcasted order');
    assert.equal(first.resumeHidden, true, 'no follow-up failure yet → resume button hidden');
    assert.deepEqual(first.metaKeys, ['订单状态', '交易哈希', '充值地址']);
    assert.equal(first.cardWidth, first.panelWidth, 'card must keep the full market-panel width');
    assert.equal(first.addrFontSize, '11px');
    assert.equal(first.historyChildren, 1, '#swap-history-list must hold exactly one Preact subtree');
    assert.match(first.historyText, /USDC ➔ PRL/, 'history row must come from Domain buildSwapHistoryRow');
    assert.equal(first.horizontalOverflow, 0, '375px viewport must not scroll horizontally');

    // 5. 第一阶段成交：阶段进度切到「阶段 1 已到账 · 正在自动执行阶段 2 兑换...」
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      st.swap.activeOrder.status = 'SUCCESS';
      st.saveActiveSwapOrder(st.swap.activeOrder);
      return true;
    })()`);
    await cdp.evalJs(NOTIFY);
    await cdp.waitFor(`(() => { const el = document.getElementById('swap-order-status-detail'); return Boolean(el) && el.textContent.includes('阶段 1 已到账'); })()`, 5000, 'stage 1 arrived copy');
    const stageActive = await cdp.evalJs(readCard);
    assert.equal(stageActive.detail, stageActive.vmStatusText, 'stage 2 copy must equal Domain statusText');
    assert.match(stageActive.detail, /阶段 1 已到账 · 正在自动执行阶段 2 兑换/);
    assert.equal(stageActive.stage1, 'done');
    assert.equal(stageActive.stage2, 'active');

    // 6. 第二阶段失败：继续按钮在外层卡片里出现（仍然只有一棵 Preact 子树）
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      const order = st.swap.activeOrder;
      order.followUpFailed = true;
      order.followUpError = 'stage 2 route failed';
      return true;
    })()`);
    await cdp.evalJs(NOTIFY);
    await cdp.waitFor(`Boolean(document.getElementById('btn-resume-swap-stage')) && !document.getElementById('btn-resume-swap-stage').classList.contains('hidden')`, 5000, 'resume button visible');
    const failed = await cdp.evalJs(readCard);
    assert.equal(failed.stage2, 'failed');
    assert.ok(failed.detail.includes('stage 2 route failed'), 'Domain failure copy must reach the card');
    assert.equal(failed.htmlWrites, 0);

    // 7. 关闭二次确认：提示在卡片内由 Preact 渲染，第一次点击不关闭，第二次才关闭
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      st.swap.activeOrder.followUpFailed = false;
      st.swap.activeOrder.status = 'PENDING_DEPOSIT';
      return true;
    })()`);
    await cdp.evalJs(NOTIFY);
    await cdp.waitFor(`Boolean(document.getElementById('swap-order-card'))`, 4000, 'card still mounted');
    await cdp.clickReal('#swap-order-card .btn-ghost-sm');
    await cdp.waitFor(`Boolean(document.getElementById('swap-order-dismiss-hint'))`, 4000, 'dismiss confirm hint rendered by Preact');
    const hintState = await cdp.evalJs(`(() => {
      const hint = document.getElementById('swap-order-dismiss-hint');
      return {
        hint: (hint && hint.textContent) || '',
        orderStillActive: Boolean(window.__TEST_HOOKS__.state.swap.activeOrder && window.__TEST_HOOKS__.state.swap.activeOrder.depositAddress),
        htmlWrites: (window.__e2e96Writes || []).length
      };
    })()`);
    assert.match(hintState.hint, /该订单仍有后续步骤未完成/);
    assert.equal(hintState.orderStillActive, true, 'first Done click must not drop the order');
    assert.equal(hintState.htmlWrites, 0, 'dismiss hint must be Preact-rendered, not innerHTML');

    // 8. 未终态订单切回前台续查（真实背景→前台切换，spy 计数 fetchSwapOrderStatus）
    await cdp.evalJs(`(() => {
      window.__e2e96Polls = 0;
      const intents = window.__TEST_HOOKS__.ports.intents;
      intents.fetchSwapOrderStatus = (...args) => {
        window.__e2e96Polls += 1;
        return Promise.resolve({ ok: false, error: 'e2e96 offline' });
      };
      // 模拟切后台：app 生命周期只在「后台→前台」时续查，故先隐藏再显示。
      window.__e2e96Hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__e2e96Hidden });
      window.__e2e96Hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 150));
    await cdp.evalJs(`(() => {
      window.__e2e96Hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      return true;
    })()`);
    await cdp.waitFor(`(window.__e2e96Polls || 0) >= 1`, 6000, 'foreground resume polls the pending order');
    const polls = await cdp.evalJs('window.__e2e96Polls || 0');
    assert.ok(polls >= 1, `foreground resume must re-query the order (spy count ${polls})`);

    // 9. 二次点击「完成」→ 订单关闭，卡片消失
    await cdp.clickReal('#swap-order-card .btn-ghost-sm');
    await cdp.waitFor(`!document.getElementById('swap-order-card')`, 5000, 'order card unmounted after confirmed dismiss');
    const afterDismiss = await cdp.evalJs(`(() => ({
      order: window.__TEST_HOOKS__.state.swap.activeOrder || null,
      historyChildren: document.getElementById('swap-history-list').children.length,
      htmlWrites: (window.__e2e96Writes || []).length
    }))()`);
    assert.equal(afterDismiss.order, null);
    assert.equal(afterDismiss.htmlWrites, 0, 'zero innerHTML writes across the whole flow');
    assert.equal(afterDismiss.historyChildren, 1, 'history list stays a single Preact subtree');

    const fatal = pageErrors.filter((msg) => !/ResizeObserver|favicon|NetworkError|Failed to fetch/i.test(msg));
    assert.deepEqual(fatal, [], `unexpected page errors: ${fatal.join(' | ')}`);
  });
});
