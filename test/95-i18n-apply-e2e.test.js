'use strict';

/**
 * E2E 95 · i18n 渲染分发（src/app/i18n/apply.mjs）真实浏览器验收（375x812，CDP）。
 *
 * 在真实 Chrome + 真实 dist 构建上验证：
 * - `__TEST_HOOKS__.state.setLanguage` 确实委托给 UI 层模块（stats.domPasses 每次 +1）；
 * - 三类 data-i18n* 属性（文本 / title / placeholder）按当前语言替换；
 * - 缺 key 保留原文、dynamic 节点与含子节点（未声明 data-i18n-html）不被改写；
 * - `<html lang>` 与 localStorage 持久化；
 * - 动态视图清单逐项分发（spy 计数）、重复注册语言监听器不叠加。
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
      if (reqPath === '/__e2e95_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e95 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e95-'));
  const proc = spawn(binPath, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-background-networking',
    '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'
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
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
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
    if (res.exceptionDetails) throw new Error(`Page JS Exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    return res.result ? res.result.value : undefined;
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

  return { send, on, evalJs, waitFor, close };
}

/* 页面内的 fixture：三类 data-i18n* 节点 + 缺 key / dynamic / 含子元素 / html opt-in 反例。 */
const INSTALL_FIXTURES_JS = `(() => {
  const host = document.getElementById('e2e95-i18n-fixtures') || document.createElement('section');
  host.id = 'e2e95-i18n-fixtures';
  host.innerHTML = '';
  const add = (id, tag, attrs, html) => {
    const el = document.createElement(tag);
    el.id = id;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (html !== undefined) el.innerHTML = html;
    host.appendChild(el);
    return el;
  };
  const dict = window.__TEST_HOOKS__.state.i18nDict;
  const key = ['common.contacts', 'nav.home', 'common.refresh', 'common.back']
    .find((k) => dict.zh[k] !== undefined && dict.en[k] !== undefined && dict.zh[k] !== dict.en[k]);
  if (!key) throw new Error('no bilingual key found');
  add('e2e95-text', 'span', { 'data-i18n': key }, dict.zh[key]);
  add('e2e95-title', 'button', { 'data-i18n-title': key });
  add('e2e95-placeholder', 'input', { 'data-i18n-placeholder': key });
  add('e2e95-missing', 'span', { 'data-i18n': '__e2e95_missing_key__' }, 'KEEP_ME');
  add('e2e95-dynamic', 'span', { 'data-i18n': key, 'data-i18n-dynamic': '1' }, 'DYN_KEEP');
  add('e2e95-child', 'span', { 'data-i18n': key }, '<b>CHILD_KEEP</b>');
  add('e2e95-html', 'span', { 'data-i18n': key, 'data-i18n-html': '' }, '<b>HTML_OLD</b>');
  if (!host.isConnected) document.body.appendChild(host);
  return key;
})()`;

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('E2E 95 · i18n 渲染分发（UI 层唯一实现）', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
  let server;
  let baseUrl;
  let browser;
  let cdp;
  let fixtureKey = '';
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

    // 所有外网请求（RPC/行情）一律返回空 JSON，保证语言切换测试不受网络状态影响。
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
          responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }],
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
        body: Buffer.from('{}').toString('base64')
      }).catch(() => {});
    });

    cdp.on('Runtime.exceptionThrown', (ev) => {
      pageErrors.push(ev.exceptionDetails?.text || 'Uncaught exception');
    });

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e95_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e95 blank'`, 8000, 'blank device page');
    await cdp.evalJs(`(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('near_ca_vault_dev', '1'); return true; })()`);
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(`Boolean(window.__TEST_HOOKS__?.ready) && Boolean(document.querySelector('#app-root'))`, 15000, 'app boot');
    await cdp.waitFor(`Boolean(window.__NEARCA_I18N_APPLY__)`, 8000, 'i18n apply bridge published');
    fixtureKey = await cdp.evalJs(INSTALL_FIXTURES_JS);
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

  test('UI 层模块已发布到旧层可见的桥，清单长度固定', async () => {
    const info = await cdp.evalJs(`(() => {
      const api = window.__NEARCA_I18N_APPLY__;
      return {
        hasApi: Boolean(api),
        views: Array.isArray(api.I18N_DYNAMIC_VIEWS) ? api.I18N_DYNAMIC_VIEWS.map((v) => v.id) : null,
        targets: api.I18N_ATTRIBUTE_TARGETS.map((t) => t.attribute),
        frozenViews: Object.isFrozen(api.I18N_DYNAMIC_VIEWS)
      };
    })()`);
    assert.equal(info.hasApi, true, 'framework-ui 必须发布 __NEARCA_I18N_APPLY__');
    assert.deepEqual(info.views, ['preact-lang-topic', 'legacy-render-all']);
    assert.equal(info.views.length, 2, '动态视图清单长度为 2');
    assert.deepEqual(info.targets, ['data-i18n', 'data-i18n-title', 'data-i18n-placeholder']);
    assert.equal(info.frozenViews, true);
  });

  test('三类属性按当前语言替换，缺 key / dynamic / 含子元素保留原文', async () => {
    const en = await cdp.evalJs(`(() => {
      const stats = window.__NEARCA_I18N_APPLY__.getI18nApplyStats();
      const st = window.__TEST_HOOKS__.state;
      st.setLanguage('en');
      const dict = st.i18nDict.en;
      const key = window.__E2E95_KEY__ = ${JSON.stringify(fixtureKey)};
      return {
        expectEn: dict[key],
        text: document.getElementById('e2e95-text').textContent,
        title: document.getElementById('e2e95-title').getAttribute('title'),
        placeholder: document.getElementById('e2e95-placeholder').getAttribute('placeholder'),
        missing: document.getElementById('e2e95-missing').textContent,
        dynamicText: document.getElementById('e2e95-dynamic').textContent,
        childText: document.getElementById('e2e95-child').textContent,
        htmlText: document.getElementById('e2e95-html').textContent,
        lang: document.documentElement.lang,
        stored: localStorage.getItem('near_ca_lang_v1'),
        stateLang: st.lang,
        passesBefore: stats.domPasses,
        passesAfter: window.__NEARCA_I18N_APPLY__.getI18nApplyStats().domPasses,
        lastWritten: window.__NEARCA_I18N_APPLY__.getI18nApplyStats().lastWritten
      };
    })()`);
    assert.ok(en.expectEn && en.expectEn.length > 0, 'en 词典必须能取到 fixture key');
    assert.equal(en.text, en.expectEn, 'data-i18n 文本必须替换为英文');
    assert.equal(en.title, en.expectEn, 'data-i18n-title 必须替换 title 属性');
    assert.equal(en.placeholder, en.expectEn, 'data-i18n-placeholder 必须替换 placeholder');
    assert.equal(en.missing, 'KEEP_ME', '缺 key 必须保留原文');
    assert.equal(en.dynamicText, 'DYN_KEEP', 'data-i18n-dynamic="1" 不得被改写');
    assert.equal(en.childText, 'CHILD_KEEP', '含子元素且未声明 data-i18n-html 不得被改写');
    assert.equal(en.htmlText, en.expectEn, '声明 data-i18n-html 后必须替换');
    assert.equal(en.lang, 'en');
    assert.equal(en.stored, 'en', '语言必须持久化到 near_ca_lang_v1');
    assert.equal(en.stateLang, 'en');
    assert.equal(en.passesAfter - en.passesBefore, 1, '每次切语言必须恰好走一次 UI 层 DOM 执行器');
    assert.ok(en.lastWritten > 0, '真实页面上应至少改写静态词条');

    const zh = await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      st.setLanguage('zh');
      const dict = st.i18nDict.zh;
      return {
        expectZh: dict[${JSON.stringify(fixtureKey)}],
        text: document.getElementById('e2e95-text').textContent,
        title: document.getElementById('e2e95-title').getAttribute('title'),
        placeholder: document.getElementById('e2e95-placeholder').getAttribute('placeholder'),
        lang: document.documentElement.lang,
        stored: localStorage.getItem('near_ca_lang_v1'),
        missing: document.getElementById('e2e95-missing').textContent
      };
    })()`);
    assert.equal(zh.text, zh.expectZh);
    assert.equal(zh.title, zh.expectZh);
    assert.equal(zh.placeholder, zh.expectZh);
    assert.equal(zh.lang, 'zh-CN');
    assert.equal(zh.stored, 'zh');
    assert.equal(zh.missing, 'KEEP_ME');
  });

  test('重复注册同一语言监听器不会叠加（切两次只回调两次）', async () => {
    const result = await cdp.evalJs(`(() => {
      window.__e2e95Calls = 0;
      const fn = () => { window.__e2e95Calls += 1; };
      const st = window.__TEST_HOOKS__.state;
      st.onLanguageChange(fn);
      st.onLanguageChange(fn);
      st.setLanguage('en');
      st.setLanguage('zh');
      return window.__e2e95Calls;
    })()`);
    assert.equal(result, 2, '同一监听器注册两次后切换两次仍只回调 2 次');
  });

  test('语言切换分发：DOM 执行器 + 旧层监听器两条真实路径都生效', async () => {
    const result = await cdp.evalJs(`(() => {
      const api = window.__NEARCA_I18N_APPLY__;
      const st = window.__TEST_HOOKS__.state;
      const fw = window.__TEST_HOOKS__.framework;
      const calls = [];
      const fn = (l) => calls.push('listener:' + l);
      const before = api.getI18nApplyStats().domPasses;
      st.onLanguageChange(fn);
      st.setLanguage('en');
      st.setLanguage('zh');
      return {
        calls,
        domPassesDelta: api.getI18nApplyStats().domPasses - before,
        views: api.I18N_DYNAMIC_VIEWS.length,
        notifyFrameworkState: typeof (fw && fw.notifyFrameworkState)
      };
    })()`);
    assert.deepEqual(result.calls, ['listener:en', 'listener:zh'], 'legacy-render-all 通道必须每次切换都触发');
    assert.equal(result.domPassesDelta, 2, 'DOM 执行器每次切换恰好跑一次');
    assert.equal(result.views, 2);
    // 旧层 020 只保留转发：emitStateTopic 的真实接收者在 bundle 命名空间里（main.jsx 是否导出属既有边界，
    // 本卡不改 main.jsx）；这里只把现状记录下来，通道分发本身由上面的 spy 用例逐项验证。
    console.log('[e2e95] __TEST_HOOKS__.framework.notifyFrameworkState typeof =', result.notifyFrameworkState);
  });

  test('动态视图清单逐项触发（spy 计数）', async () => {
    const result = await cdp.evalJs(`(() => {
      const api = window.__NEARCA_I18N_APPLY__;
      const calls = [];
      const out = api.dispatchLanguageRefresh('en', {
        emitTopic: (t) => calls.push('topic:' + t),
        publishListeners: (l) => calls.push('listener:' + l)
      });
      return { calls, refreshed: out.refreshed, lang: out.lang };
    })()`);
    assert.deepEqual(result.calls, ['topic:lang', 'listener:en'], '清单每一项都要触发对应通道');
    assert.deepEqual(result.refreshed, ['preact-lang-topic', 'legacy-render-all']);
    assert.equal(result.refreshed.length, 2);
  });

  test('页面无未捕获异常', () => {
    assert.deepEqual(pageErrors, []);
  });
});
