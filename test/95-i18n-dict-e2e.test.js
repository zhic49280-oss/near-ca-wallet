'use strict';

/**
 * E2E 35 · i18n 词典真的来自 src/app/i18n/dict.mjs（真实浏览器 375×812，CDP）。
 *
 * 覆盖红线：
 * 1. 打包后的 app-bundle.js 在浏览器里通过 __TEST_HOOKS__.i18n 暴露字典，且 `__TEST_HOOKS__.state.i18nDict.zh/en`
 *    与它是**同一个对象引用**（没有第二份副本）。
 * 2. `applyLanguage()` 真实的 data-i18n DOM 扫描用的是新模块的词典：中文 ↔ 英文逐字切换。
 * 3. 运行时接口形状不变：`state.t` / `setLanguage` / `i18nDict[lang][key]` 全部可用。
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
      res.writeHead(200, { 'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function launchBrowser(binPath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-i18n-e2e-'));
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
  if (!pageTarget || !pageTarget.webSocketDebuggerUrl) throw new Error('No page target found in DevTools');
  return { proc, userDataDir, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    else resolve(msg.result);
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

  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`Page JS Exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }

  return { send, evalJs, close: () => { try { ws.close(); } catch (_) {} } };
}

/** 导航期间求值会因执行上下文销毁短暂抛错，重试而不是直接失败。 */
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

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('i18n 词典 ESM 桥（真实浏览器）', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;

  test.before(async () => {
    const srv = await startDistServer();
    server = srv.server;
    baseUrl = srv.baseUrl;
    browser = await launchBrowser(browserBin);
    cdp = createCdpClient(browser.pageWsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  });

  test.after(async () => {
    if (cdp) cdp.close();
    if (browser && browser.proc) {
      try { browser.proc.kill(); } catch (_) {}
      try { fs.rmSync(browser.userDataDir, { recursive: true, force: true }); } catch (_) {}
    }
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  test('全局桥 = 新 ESM 模块，applyLanguage 的中英切换逐字生效', async () => {
    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e_blank.html` });
    await waitForEval(cdp, `document.readyState === 'complete' && !window.__TEST_HOOKS__`, 8000, 'blank device page');
    await cdp.evalJs(`localStorage.setItem('near_ca_vault_dev', '1')`);

    await cdp.send('Page.navigate', { url: baseUrl });
    await waitForEval(
      cdp,
      `Boolean(window.__TEST_HOOKS__?.ready) && Boolean(window.__TEST_HOOKS__.state) && Boolean(window.__TEST_HOOKS__.i18n) && Boolean(document.getElementById('app-root'))`,
      15000,
      'app boot with __TEST_HOOKS__.i18n bridge'
    );

    const snapshot = await cdp.evalJs(`(() => {
      const hooks = window.__TEST_HOOKS__ || {};
      const bridge = hooks.i18n || null;
      const st = hooks.state || null;
      const dict = bridge && bridge.dict ? bridge.dict : null;
      return {
        bridgeKeys: bridge ? Object.keys(bridge).sort() : null,
        bridgeKey: bridge ? bridge.KEY : null,
        tType: bridge ? typeof bridge.t : 'missing',
        hasState: Boolean(st),
        stateT: st ? typeof st.t : 'missing',
        setLanguage: st ? typeof st.setLanguage : 'missing',
        sameZh: Boolean(dict && st && st.i18nDict && st.i18nDict.zh === dict.zh),
        sameEn: Boolean(dict && st && st.i18nDict && st.i18nDict.en === dict.en),
        zhKeys: dict ? Object.keys(dict.zh).length : 0,
        enKeys: dict ? Object.keys(dict.en).length : 0,
        zhNav: dict ? dict.zh['nav.wallet'] : null,
        enNav: dict ? dict.en['nav.wallet'] : null,
        frozen: Boolean(dict && Object.isFrozen(dict.zh) && Object.isFrozen(dict.en))
      };
    })()`);

    assert.deepEqual(snapshot.bridgeKeys, ['KEY', 'dict', 'setLang', 't'], '__TEST_HOOKS__.i18n 必须由 dict.mjs 发布且形状固定');
    assert.equal(snapshot.bridgeKey, 'i18n');
    assert.equal(snapshot.tType, 'function', '桥上的 t 必须可用');
    assert.equal(snapshot.stateT, 'function', 'state.t 运行时接口不变');
    assert.equal(snapshot.setLanguage, 'function', 'state.setLanguage 运行时接口不变');
    assert.equal(snapshot.sameZh, true, 'zh 表必须与 ESM 字典是同一引用（没有第二份副本）');
    assert.equal(snapshot.sameEn, true, 'en 表必须与 ESM 字典是同一引用');
    assert.equal(snapshot.zhKeys, 327, '词典 zh 条数必须与迁移前一致');
    assert.equal(snapshot.enKeys, 327, '词典 en 条数必须与迁移前一致');
    assert.equal(snapshot.zhNav, '资产');
    assert.equal(snapshot.enNav, 'Assets');
    assert.equal(snapshot.frozen, true, '词典必须在浏览器里也是冻结单例');

    // 挑一个 DOM 上真实存在、且中英不同的 data-i18n 宿主，验证 applyLanguage 的扫描确实读新词典。
    const target = await cdp.evalJs(`(() => {
      const dict = window.__TEST_HOOKS__.i18n.dict;
      for (const el of Array.from(document.querySelectorAll('[data-i18n]'))) {
        const key = el.getAttribute('data-i18n');
        if (!key) continue;
        if (el.getAttribute('data-i18n-dynamic') === '1') continue;
        if (el.childElementCount > 0 && !el.hasAttribute('data-i18n-html')) continue;
        if (!dict.zh[key] || !dict.en[key] || dict.zh[key] === dict.en[key]) continue;
        return { key, zh: dict.zh[key], en: dict.en[key], text: (el.textContent || '').trim() };
      }
      return null;
    })()`);
    assert.ok(target, '页面上必须至少有一个中英不同的 data-i18n 节点');
    assert.equal(target.text, target.zh, `初始语言必须是词典 zh 文案（key=${target.key}）`);

    await cdp.evalJs(`window.__TEST_HOOKS__.state.applyLanguage('en')`);
    await waitForEval(
      cdp,
      `((document.querySelector('[data-i18n="${target.key}"]') || {}).textContent || '').trim() === ${JSON.stringify(target.en)}`,
      4000,
      `applyLanguage('en') 写入 ${target.key}`
    );
    const enText = await cdp.evalJs(`(document.querySelector('[data-i18n="${target.key}"]') || {}).textContent.trim()`);
    assert.equal(enText, target.en);

    await cdp.evalJs(`window.__TEST_HOOKS__.state.applyLanguage('zh')`);
    await waitForEval(
      cdp,
      `((document.querySelector('[data-i18n="${target.key}"]') || {}).textContent || '').trim() === ${JSON.stringify(target.zh)}`,
      4000,
      `applyLanguage('zh') 写回 ${target.key}`
    );
    const zhText = await cdp.evalJs(`(document.querySelector('[data-i18n="${target.key}"]') || {}).textContent.trim()`);
    assert.equal(zhText, target.zh);
  });
});
