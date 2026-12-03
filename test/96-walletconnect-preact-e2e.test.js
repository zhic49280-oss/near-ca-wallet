'use strict';

/**
 * E2E 96 · WalletConnect 配对/请求审批弹窗由 Preact 独占（真实 Chrome 375x812，CDP）。
 *
 * 覆盖红线：
 * 1. `#wc-request-card` 内只有一棵 Preact 子树：方法标签 / 对端 DApp / 载荷预览 / 高危横幅 / 两个按钮
 *    都由 Preact 渲染，`229/230` 旧分片对该弹窗的 innerHTML 写入 **0 次**；重复 `renderWcCards()`
 *    不会长出第二份节点（每个 id 唯一）。
 * 2. 高危判定：`eth_sign` 盲签 → `#wc-request-risk-banner` 可见 + 卡片 `is-high-risk` + 方法标签 `text-rose`；
 *    `personal_sign` → 横幅 hidden、方法标签 `text-emerald`。
 * 3. 按钮即时反馈：审批在途时两个按钮立即 disabled、主按钮文案 `Signing...`，结束后恢复。
 * 4. 未授权请求（会话未批准该方法）→ DApp 收到 `4100` 且签名端口 0 次调用；授权请求签名端口恰好 1 次。
 * 5. 语言切换（`setLanguage('zh')`）后文案跟随，节点数不变且仍然零 innerHTML 写入。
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
      if (m) { clearTimeout(timer); resolve(m[1]); }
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

const PERSONAL_HEX = `0x${Buffer.from('E2E WC personal sign', 'utf8').toString('hex')}`;

test.describe('E2E 96 · WalletConnect 配对/审批弹窗 Preact 独占渲染与授权红线', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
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

    // 全程离线：SW 与钱包的链上请求一律回空，避免外部网络抖动影响断言。
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
      const url = request.url || '';
      if (url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
        await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
        return;
      }
      let bodyObj = { jsonrpc: '2.0', id: 1, result: {} };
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
    if (process.env.E2E96_DEBUG) {
      cdp.on('Runtime.consoleAPICalled', (ev) => {
        const text = (ev.args || []).map((a) => String(a.value ?? a.description ?? '')).join(' ');
        console.log(`[page:${ev.type}]`, text.slice(0, 300));
      });
    }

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
    if (browser && browser.userDataDir) {
      try { fs.rmSync(browser.userDataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch (_) {}
    }
    if (server) {
      try { server.close(); } catch (_) {}
    }
  });

  test('E2E 96: 请求卡 Preact 独占 + 未授权 4100 且签名端口 0 次调用', async () => {
    // 1. 真实 onboarding：导入助记词建钱包
    await cdp.waitFor(`Boolean(document.querySelector('#onboard-choice-panel [data-i18n="onboard.importBtn"]'))`, 15000, 'onboard choice panel');
    await cdp.clickReal('#onboard-choice-panel [data-i18n="onboard.importBtn"]');
    await cdp.waitFor(`!document.getElementById('onboard-import-panel')?.classList.contains('hidden')`, 3000, 'import panel visible');
    await cdp.typeReal('#onboard-import-phrase', TEST_MNEMONIC);
    await cdp.typeReal('#onboard-import-name', 'E2E WC96');
    await cdp.clickReal('#btn-confirm-import-wallet');
    await cdp.waitFor(`!document.getElementById('view-wallet')?.classList.contains('hidden')`, 8000, 'home view visible');

    // 2. 按需加载 hub-tools（WalletConnect），再注入会话 + 打开弹窗 + 监视签名端口
    await cdp.evalJs(`window.__TEST_HOOKS__.ensureFeature('hub-tools').then(() => true)`);
    await cdp.waitFor(`Boolean(document.getElementById('sheet-walletconnect'))`, 5000, 'wc sheet mounted');
    await cdp.evalJs(`(() => {
      const hooks = window.__TEST_HOOKS__;
      const st = hooks.state;
      window.__wcResponded = [];
      window.__wcSignerCalls = [];
      const w = st.getActiveWallet();
      // 无头浏览器没有可交互的系统生物识别：显式关闭该钱包的生物识别门（AGENTS §9 的无锁屏路径），
      // 真机生物识别不在本卡 E2E 范围；未授权 4100 的断言在裁决层，与此无关。
      w.biometricEnabled = false;
      const nearAccount = String(w.nearNamedAccount || w.nearAddress || '');
      window.__wcNearAccount = nearAccount;
      // 会话只批准 near:mainnet + near_signMessage：授权路径用 NEAR 本地 ed25519 签名（离线可完成），
      // 未授权路径用同会话未批准的 near_signAndSendTransactions 触发 4100。
      const session = {
        topic: 'topic_wc',
        peer: { metadata: { name: 'E2E DApp', url: 'https://dapp.example' } },
        namespaces: { near: { chains: ['near:mainnet'], accounts: ['near:mainnet:' + nearAccount], methods: ['near_signMessage'] } }
      };
      window.__wcSession = session;
      st.wc.client = {
        getActiveSessions: () => ({ topic_wc: session }),
        session: { get: (topic) => (topic === 'topic_wc' ? session : null) },
        respondSessionRequest: async (arg) => { window.__wcResponded.push(arg); },
        disconnectSession: async () => {},
        rejectSession: async () => {}
      };
      // 签名端口监视：包一层真实 NEAR 签名器（通过 __TEST_HOOKS__.ports.wcChains 替换），
      // 只记录调用次数与入参，签名仍由真实 src/chains/near/wc-signer.mjs 产出。
      const origWcChains = hooks.ports.wcChains;
      const nearNs = origWcChains.near;
      hooks.ports.wcChains = {
        ...origWcChains,
        near: {
          ...nearNs,
          signWcNearMessage: async (args) => {
            window.__wcSignerCalls.push({ message: args.message, recipient: args.recipient });
            return nearNs.signWcNearMessage(args);
          }
        }
      };
      hooks.ui.openSheet('sheet-walletconnect');
      st.wc.pendingRequest = {
        id: 77,
        topic: 'topic_wc',
        params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [w.mpcEvmAddress, ${JSON.stringify(PERSONAL_HEX)}] } }
      };
      st.applyLanguage('en');
      hooks.ui.renderAll();
      return true;
    })()`);

    await cdp.waitFor(`document.getElementById('wc-request-method')?.textContent === 'Sign Message'`, 6000, 'request card rendered');

    // 3. 记录该弹窗内所有 innerHTML 写入（含 Preact 新建节点）
    await cdp.evalJs(`(() => {
      window.__e2e96HtmlWrites = [];
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(Element.prototype, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) {
          try {
            if (this.closest && this.closest('#sheet-walletconnect')) {
              window.__e2e96HtmlWrites.push((this.id || this.className || this.tagName || '?').toString().slice(0, 40));
            }
          } catch (_) {}
          desc.set.call(this, v);
        }
      });
      return true;
    })()`);

    // 4. 结构：每个固定 id 只有一个节点，卡片内是一棵 Preact 子树
    const structure = await cdp.evalJs(`(() => {
      const q = (id) => document.querySelectorAll('#' + id).length;
      const card = document.getElementById('wc-request-card');
      return {
        method: q('wc-request-method'),
        dapp: q('wc-request-dapp'),
        payload: q('wc-request-payload'),
        banner: q('wc-request-risk-banner'),
        approve: q('btn-wc-request-approve'),
        reject: q('btn-wc-request-reject'),
        children: card ? card.children.length : -1,
        cardHidden: card ? card.classList.contains('hidden') : null,
        cardHighRisk: card ? card.classList.contains('is-high-risk') : null,
        methodText: document.getElementById('wc-request-method').textContent,
        methodClasses: document.getElementById('wc-request-method').className,
        dappText: document.getElementById('wc-request-dapp').textContent,
        payloadText: document.getElementById('wc-request-payload').textContent,
        bannerHidden: document.getElementById('wc-request-risk-banner').classList.contains('hidden'),
        bannerText: document.getElementById('wc-request-risk-banner').textContent,
        approveText: document.getElementById('btn-wc-request-approve').textContent,
        approveDisabled: document.getElementById('btn-wc-request-approve').disabled,
        rejectText: document.getElementById('btn-wc-request-reject').textContent,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        htmlWrites: window.__e2e96HtmlWrites.length
      };
    })()`);
    assert.equal(structure.method, 1, 'exactly one method node');
    assert.equal(structure.dapp, 1, 'exactly one dapp node');
    assert.equal(structure.payload, 1, 'exactly one payload node');
    assert.equal(structure.banner, 1, 'exactly one risk banner node');
    assert.equal(structure.approve, 1, 'exactly one approve button');
    assert.equal(structure.reject, 1, 'exactly one reject button');
    assert.equal(structure.children, 5, `card must hold method/dapp/banner/payload/buttons = 5 children, got ${structure.children}`);
    assert.equal(structure.cardHidden, false, 'request card visible');
    assert.equal(structure.cardHighRisk, false, 'personal_sign is not high risk');
    assert.equal(structure.methodText, 'Sign Message');
    assert.match(structure.methodClasses, /text-emerald/);
    assert.doesNotMatch(structure.methodClasses, /text-rose/);
    assert.equal(structure.dappText, 'E2E DApp (eip155:1)');
    assert.equal(structure.payloadText, 'E2E WC personal sign');
    assert.equal(structure.bannerHidden, true, 'plain sign has no risk banner');
    assert.equal(structure.approveText, 'Approve');
    assert.equal(structure.approveDisabled, false);
    assert.equal(structure.rejectText, 'Reject');
    assert.equal(structure.horizontalOverflow <= 0, true, `375px must not overflow horizontally: ${structure.horizontalOverflow}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(' | ')}`);

    // 5. 高危：eth_sign 盲签 → 红横幅 + is-high-risk + text-rose
    const highRisk = await cdp.evalJs(`(() => {
      const hooks = window.__TEST_HOOKS__;
      const st = hooks.state;
      st.wc.pendingRequest = {
        id: 78,
        topic: 'topic_wc',
        params: { chainId: 'eip155:1', request: { method: 'eth_sign', params: [st.getActiveWallet().mpcEvmAddress, '0x' + 'ab'.repeat(32)] } }
      };
      hooks.ui.renderAll();
      const card = document.getElementById('wc-request-card');
      return {
        highRisk: card.classList.contains('is-high-risk'),
        bannerHidden: document.getElementById('wc-request-risk-banner').classList.contains('hidden'),
        bannerText: document.getElementById('wc-request-risk-banner').textContent,
        methodText: document.getElementById('wc-request-method').textContent,
        methodClasses: document.getElementById('wc-request-method').className,
        payloadText: document.getElementById('wc-request-payload').textContent
      };
    })()`);
    assert.equal(highRisk.methodText, 'Sign Message');
    assert.equal(highRisk.highRisk, true, 'eth_sign must flag the card as high risk');
    assert.equal(highRisk.bannerHidden, false, 'eth_sign banner must be visible');
    assert.match(highRisk.bannerText, /eth_sign/);
    assert.match(highRisk.bannerText, /High-risk blind sign/);
    assert.match(highRisk.methodClasses, /text-rose/);
    assert.equal(highRisk.payloadText, `Raw Digest: 0x${'ab'.repeat(32)}`);

    // 6. 在途按钮反馈 + 授权路径：点「批准」→ 两按钮立即禁用、主按钮 Signing...，随后真实签名回给 DApp
    await cdp.evalJs(`(() => {
      const hooks = window.__TEST_HOOKS__;
      const st = hooks.state;
      st.wc.pendingRequest = {
        id: 79,
        topic: 'topic_wc',
        params: {
          chainId: 'near:mainnet',
          request: { method: 'near_signMessage', params: [{ message: 'Sign in to E2E96', recipient: 'e2e96.near' }] }
        }
      };
      hooks.ui.renderAll();
      window.__e2e96ReleaseKeys = null;
      const cc = hooks.ports.contracts;
      // 派生私钥自愈在离线无余额环境会走网络；本卡只测弹窗渲染与授权红线，
      // 这里用「立即返回 wallet」的桩代替自愈（自愈本身有专项测试），签名仍走真实 NEAR 签名器。
      window.__e2e96OrigEnsure = cc.ensureWalletSigningKeysAsync;
      cc.ensureWalletSigningKeysAsync = (wallet) => {
        if (!window.__e2e96ReleaseKeys) {
          return new Promise((resolve) => {
            window.__e2e96ReleaseKeys = () => resolve(wallet);
          });
        }
        return Promise.resolve(wallet);
      };
      return true;
    })()`);
    await cdp.waitFor(`document.getElementById('wc-request-method')?.textContent === 'Sign NEAR Message'`, 4000, 'near signMessage card rendered');
    await cdp.clickReal('#btn-wc-request-approve');
    await cdp.waitFor(`document.getElementById('btn-wc-request-approve')?.disabled === true`, 4000, 'approve button disabled in flight');
    const inFlight = await cdp.evalJs(`(() => ({
      approveDisabled: document.getElementById('btn-wc-request-approve').disabled,
      rejectDisabled: document.getElementById('btn-wc-request-reject').disabled,
      approveText: document.getElementById('btn-wc-request-approve').textContent,
      signerCalls: window.__wcSignerCalls.length,
      responded: window.__wcResponded.length
    }))()`);
    assert.equal(inFlight.approveDisabled, true, 'approve disabled while signing');
    assert.equal(inFlight.rejectDisabled, true, 'reject disabled while signing');
    assert.equal(inFlight.approveText, 'Signing...');
    assert.equal(inFlight.signerCalls, 0, 'no signature before the auth/key step resolves');
    assert.equal(inFlight.responded, 0);

    await cdp.evalJs(`(() => { if (window.__e2e96ReleaseKeys) window.__e2e96ReleaseKeys(); return true; })()`);
    await cdp.waitFor(`window.__wcResponded.length === 1`, 10000, 'authorized signature returned to DApp').catch(async (err) => {
      const diag = await cdp.evalJs(`(() => ({
        pending: Boolean(window.__TEST_HOOKS__.state.wc.pendingRequest),
        responded: window.__wcResponded,
        signerCalls: window.__wcSignerCalls,
        toast: document.getElementById('toast') ? document.getElementById('toast').textContent : '',
        approveText: document.getElementById('btn-wc-request-approve').textContent,
        nearSeed: Boolean(window.__TEST_HOOKS__.state.getActiveWallet().nearPrivateSeedHex),
        nearAccount: window.__wcNearAccount
      }))()`);
      throw new Error(`${err.message} :: ${JSON.stringify(diag)}`);
    });
    const signed = await cdp.evalJs(`(() => ({
      result: window.__wcResponded[0].response.result,
      error: window.__wcResponded[0].response.error || null,
      signerCalls: window.__wcSignerCalls.length,
      signerArgs: window.__wcSignerCalls[0] || null,
      cardHidden: document.getElementById('wc-request-card').classList.contains('hidden'),
      approveButtons: document.querySelectorAll('#btn-wc-request-approve').length
    }))()`);
    assert.equal(signed.error, null, 'authorized request must not return an error');
    assert.equal(typeof signed.result, 'object', `NEAR signMessage result must be an object: ${JSON.stringify(signed.result)}`);
    assert.match(String(signed.result.signature || ''), /^[A-Za-z0-9+/]{86}==$/, `signature must be base64 ed25519: ${signed.result.signature}`);
    assert.equal(signed.signerCalls, 1, 'authorized request signs exactly once');
    assert.equal(signed.signerArgs.message, 'Sign in to E2E96', 'signer receives the DApp message verbatim');
    assert.equal(signed.signerArgs.recipient, 'e2e96.near');
    assert.equal(signed.cardHidden, true, 'request card hides after the queue shifts');
    assert.equal(signed.approveButtons, 0, 'no stale request button left in the DOM');

    // 在途状态不得粘住：下一条请求进来时两个按钮必须恢复可用与原文案
    await cdp.evalJs(`(() => {
      const hooks = window.__TEST_HOOKS__;
      const st = hooks.state;
      st.wc.pendingRequest = {
        id: 79,
        topic: 'topic_wc',
        params: {
          chainId: 'near:mainnet',
          request: { method: 'near_signMessage', params: [{ message: 'second sign-in', recipient: 'e2e96.near' }] }
        }
      };
      hooks.ui.renderAll();
      return true;
    })()`);
    await cdp.waitFor(`document.getElementById('btn-wc-request-approve')?.disabled === false`, 4000, 'approve button re-enabled for next request');
    const rearmed = await cdp.evalJs(`(() => ({
      approveText: document.getElementById('btn-wc-request-approve').textContent,
      rejectDisabled: document.getElementById('btn-wc-request-reject').disabled,
      cardHidden: document.getElementById('wc-request-card').classList.contains('hidden')
    }))()`);
    assert.equal(rearmed.approveText, 'Approve', 'stale Signing... text must not stick');
    assert.equal(rearmed.rejectDisabled, false);
    assert.equal(rearmed.cardHidden, false);

    // 7. 未授权方法：会话只批准了 near_signMessage，near_signAndSendTransactions → 4100 且签名端口 0 次新增调用
    await cdp.evalJs(`(() => {
      const hooks = window.__TEST_HOOKS__;
      const st = hooks.state;
      st.wc.pendingRequest = {
        id: 80,
        topic: 'topic_wc',
        params: {
          chainId: 'near:mainnet',
          request: { method: 'near_signAndSendTransactions', params: [{ transactions: [{ receiverId: 'evil.near', actions: [] }] }] }
        }
      };
      hooks.ui.renderAll();
      return true;
    })()`);
    await cdp.waitFor(`document.getElementById('wc-request-method')?.textContent === 'Send NEAR Transactions'`, 4000, 'unauthorized method card rendered');
    await cdp.clickReal('#btn-wc-request-approve');
    await cdp.waitFor(`window.__wcResponded.length === 2`, 6000, 'unauthorized rejection returned to DApp');
    const unauthorized = await cdp.evalJs(`(() => ({
      error: window.__wcResponded[1].response.error,
      signerCalls: window.__wcSignerCalls.length,
      htmlWrites: window.__e2e96HtmlWrites.length
    }))()`);
    assert.equal(unauthorized.error.code, 4100, `unauthorized method must be rejected with 4100: ${JSON.stringify(unauthorized.error)}`);
    assert.equal(unauthorized.signerCalls, 1, 'unauthorized request must not reach the signer port (still 1 authorized call)');

    // 8. 语言切换：中文文案跟随、节点不重复、仍然零 innerHTML 写入
    const zhView = await cdp.evalJs(`(() => {
      const hooks = window.__TEST_HOOKS__;
      const st = hooks.state;
      st.wc.pendingRequest = {
        id: 81,
        topic: 'topic_wc',
        params: { chainId: 'eip155:1', request: { method: 'eth_sign', params: [st.getActiveWallet().mpcEvmAddress, '0x' + 'cd'.repeat(32)] } }
      };
      hooks.ui.renderAll();
      st.applyLanguage('zh');
      return true;
    })()`);
    assert.equal(zhView, true);
    await cdp.waitFor(`document.getElementById('wc-request-method')?.textContent === '消息签名'`, 5000, 'chinese method label');
    const zhStructure = await cdp.evalJs(`(() => {
      const q = (id) => document.querySelectorAll('#' + id).length;
      return {
        method: q('wc-request-method'),
        payload: q('wc-request-payload'),
        banner: q('wc-request-risk-banner'),
        approve: q('btn-wc-request-approve'),
        methodText: document.getElementById('wc-request-method').textContent,
        payloadText: document.getElementById('wc-request-payload').textContent,
        bannerText: document.getElementById('wc-request-risk-banner').textContent,
        approveText: document.getElementById('btn-wc-request-approve').textContent,
        rejectText: document.getElementById('btn-wc-request-reject').textContent,
        htmlWrites: window.__e2e96HtmlWrites.length
      };
    })()`);
    assert.equal(zhStructure.method, 1);
    assert.equal(zhStructure.payload, 1);
    assert.equal(zhStructure.banner, 1);
    assert.equal(zhStructure.approve, 1);
    assert.equal(zhStructure.methodText, '消息签名');
    assert.match(zhStructure.payloadText, /^原始摘要: 0x/);
    assert.match(zhStructure.bannerText, /高危盲签/);
    assert.equal(zhStructure.approveText, '批准');
    assert.equal(zhStructure.rejectText, '拒绝');
    assert.equal(zhStructure.htmlWrites, 0, `旧分片对该弹窗的 innerHTML 写入必须为 0，实际: ${JSON.stringify(zhStructure)}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(' | ')}`);
  });
});
