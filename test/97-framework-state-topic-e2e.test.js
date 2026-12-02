'use strict';

/**
 * E2E 97 · 状态主题桥 notifyFrameworkState 真实浏览器验收（375x812，CDP + 真实 dist）。
 *
 * 修复的根因：vite 以 IIFE 打包 framework-ui 时，产物末尾把 `NearCAFramework` 重新赋值为
 * 「命名导出集合」，覆盖 main.jsx 手写的命名空间字面量。只要 main.jsx 没有 export 某成员，
 * 浏览器里 `window.NearCAFramework.<成员>` 就恒为 undefined —— 旧层 emitStateTopic 的
 * `typeof` 守卫因此一直是静默 no-op，Preact 订阅者收不到任何状态主题。
 *
 * 本文件断言（全部真实 Chrome + 真实 dist 构建）：
 * 1) `NearCAFramework.notifyFrameworkState` 是函数，且与独立桥 `__NEARCA_FRAMEWORK_TOPICS__.notify` 同源；
 * 2) 只发 `lang` 主题（不调 setLanguage / 不调 renderAll）即可让 Preact 托管的节点重绘（MutationObserver spy）；
 * 3) 真实 setLanguage 切换语言时，主题分发计数确实增长（不再静默掉落），Preact 视图跟随；
 * 4) 独立桥被摘掉时回落到命名导出（spy 断言），恢复后重新优先走独立桥。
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
      // 同源空白页：不加载任何应用脚本，用于先清空设备存储再进应用。
      if (reqPath === '/__e2e97_blank.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end('<!DOCTYPE html><html><head><meta charset="utf-8" /><title>e2e97 blank</title></head><body></body></html>');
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-e2e97-'));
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

const browserBin = findBrowserBin();
const hasDist = fs.existsSync(path.join(DIST_DIR, 'index.html'));
const hasWebSocket = typeof WebSocket !== 'undefined';

test.describe('E2E 97 · 状态主题桥 notifyFrameworkState', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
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

    // 外网请求（RPC/行情）统一返回空 JSON，避免网络状态影响切语言断言。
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

    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e97_blank.html` });
    await cdp.waitFor(`document.readyState === 'complete' && document.title === 'e2e97 blank'`, 8000, 'blank device page');
    await cdp.evalJs(`(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('near_ca_vault_dev', '1'); return true; })()`);
    await cdp.send('Page.navigate', { url: baseUrl });
    await cdp.waitFor(
      `Boolean(window.NearCAState) && Boolean(window.__NEARCA_I18N_APPLY__) && Boolean(document.getElementById('app-lock-title'))`,
      15000,
      'app boot (state + i18n apply + preact shell)'
    );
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

  test('命名导出接线：nearCAFramework.notifyFrameworkState 可用且与独立桥同源', async () => {
    const info = await cdp.evalJs(`(() => {
      const fw = window.NearCAFramework;
      const bridge = window.__NEARCA_FRAMEWORK_TOPICS__;
      return {
        fwType: typeof (fw && fw.notifyFrameworkState),
        bridgeType: typeof (bridge && bridge.notify),
        sameFunction: Boolean(fw && bridge && fw.notifyFrameworkState === bridge.notify),
        bridgeKeys: bridge ? Object.keys(bridge).sort() : []
      };
    })()`);
    // 修复前这里恒为 'undefined'：IIFE 命名空间被导出集合覆盖，而 main.jsx 没有 export 该函数。
    assert.equal(info.fwType, 'function', 'window.NearCAFramework.notifyFrameworkState 必须是函数');
    assert.equal(info.bridgeType, 'function', '独立桥 __NEARCA_FRAMEWORK_TOPICS__.notify 必须存在');
    assert.equal(info.sameFunction, true, '命名导出与独立桥必须指向同一个实现');
    assert.deepEqual(info.bridgeKeys, ['getStats', 'notify']);
  });

  test('只发 lang 主题（不调 setLanguage / renderAll）：Preact 托管的节点真实重绘', async () => {
    const result = await cdp.evalJs(`(async () => {
      const st = window.NearCAState;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      st.setLanguage('zh');
      await sleep(120);

      const node = document.getElementById('app-lock-title');
      const appRoot = document.getElementById('app-root');
      const apply = window.__NEARCA_I18N_APPLY__;
      const mutations = [];
      const observer = new MutationObserver((records) => {
        for (const rec of records) mutations.push(rec.type);
      });
      observer.observe(node, { childList: true, characterData: true, subtree: true });

      const events = [];
      const onTopic = (e) => events.push((e.detail && e.detail.topics) || []);
      window.addEventListener('nexus:state-updated', onTopic);

      const before = {
        text: node.textContent,
        zhDict: st.i18nDict.zh['lock.title'],
        lang: st.lang,
        htmlLang: document.documentElement.lang,
        domPasses: apply.getI18nApplyStats().domPasses,
        inAppRoot: Boolean(appRoot && appRoot.contains(node))
      };
      st.lang = 'en';                    // 只改状态，不调 setLanguage（因此 renderAll 不会被触发）
      st.emitStateTopic('lang');         // 只走主题通道
      const statsDuring = window.__NEARCA_FRAMEWORK_TOPICS__.getStats();
      await sleep(150);

      window.removeEventListener('nexus:state-updated', onTopic);
      observer.disconnect();
      return {
        before,
        after: {
          text: node.textContent,
          enDict: st.i18nDict.en['lock.title'],
          htmlLang: document.documentElement.lang,
          domPasses: apply.getI18nApplyStats().domPasses,
          mutations: mutations.slice(),
          events
        },
        stats: statsDuring
      };
    })()`);

    assert.equal(result.before.inAppRoot, true, '探针节点必须由 Preact 渲染在 #app-root 内');
    assert.equal(result.before.text, result.before.zhDict, '基线应为中文词条');
    assert.equal(result.after.text, result.after.enDict, '只发主题也必须让 Preact 重绘为英文词条');
    assert.notEqual(result.before.text, result.after.text);
    assert.equal(result.after.htmlLang, result.before.htmlLang, '旧 DOM 执行器不得被触发（<html lang> 不变）');
    assert.equal(result.after.domPasses, result.before.domPasses, 'data-i18n 扫描次数不变 → 重绘来自 Preact 主题订阅');
    assert.ok(result.after.mutations.length > 0, 'MutationObserver 必须观察到 Preact 写回（spy 证据）');
    assert.ok(result.after.events.length > 0, '主题总线必须收到 nexus:state-updated');
    assert.ok(result.after.events.some((topics) => Array.isArray(topics) && topics.includes('lang')));
    assert.ok((result.stats.topics.lang || 0) > 0, '主题分发计数必须 > 0');
  });

  test('真实 setLanguage：语言主题分发计数增长，Preact 视图跟随', async () => {
    const result = await cdp.evalJs(`(async () => {
      const st = window.NearCAState;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const node = document.getElementById('app-lock-title');
      const bridge = window.__NEARCA_FRAMEWORK_TOPICS__;
      st.setLanguage('zh');
      await sleep(120);
      const zhText = node.textContent;
      const before = bridge.getStats();
      const events = [];
      const onTopic = (e) => events.push((e.detail && e.detail.topics) || []);
      window.addEventListener('nexus:state-updated', onTopic);
      st.setLanguage('en');
      await sleep(150);
      window.removeEventListener('nexus:state-updated', onTopic);
      const after = bridge.getStats();
      return {
        zhText,
        enText: node.textContent,
        zhDict: st.i18nDict.zh['lock.title'],
        enDict: st.i18nDict.en['lock.title'],
        langDelta: (after.topics.lang || 0) - (before.topics.lang || 0),
        dispatchedDelta: after.dispatched - before.dispatched,
        events,
        htmlLang: document.documentElement.lang,
        stateLang: st.lang,
        stored: localStorage.getItem('near_ca_lang_v1')
      };
    })()`);

    assert.equal(result.zhText, result.zhDict);
    assert.equal(result.enText, result.enDict, '切到英文后 Preact 视图必须显示英文词条');
    assert.ok(result.langDelta >= 1, 'lang 主题必须真实分发给 Preact 订阅者（修复前恒为 0）');
    assert.ok(result.dispatchedDelta >= 1, '主题桥分发计数必须增长');
    assert.ok(result.events.some((topics) => Array.isArray(topics) && topics.includes('lang')));
    assert.equal(result.htmlLang, 'en');
    assert.equal(result.stateLang, 'en');
    assert.equal(result.stored, 'en');
  });

  test('命名导出优先、独立桥次之（spy 断言）：任一缺失都能真实分发，且每条主题只分发一次', async () => {
    const result = await cdp.evalJs(`(() => {
      const st = window.NearCAState;
      const fw = window.NearCAFramework;
      const savedBridge = window.__NEARCA_FRAMEWORK_TOPICS__;
      const originalNotify = fw.notifyFrameworkState;
      const calls = [];
      const baseline = savedBridge.getStats().dispatched;
      fw.notifyFrameworkState = function spy(topic) {
        calls.push(topic);
        return originalNotify(topic);
      };
      try {
        delete window.__NEARCA_FRAMEWORK_TOPICS__;
        st.emitStateTopic('wallet');
        const duringDelete = calls.slice();
        const afterWallet = savedBridge.getStats().dispatched;
        window.__NEARCA_FRAMEWORK_TOPICS__ = savedBridge;
        st.emitStateTopic('swap');
        const afterSwap = savedBridge.getStats().dispatched;
        const fwAfterRestore = calls.slice();
        // 命名导出缺失时必须回落到独立主题桥（P2 修复的另一半）
        fw.notifyFrameworkState = undefined;
        const beforeTopicsOnly = savedBridge.getStats().dispatched;
        st.emitStateTopic('perp');
        const topicsOnlyDelta = savedBridge.getStats().dispatched - beforeTopicsOnly;
        return {
          duringDelete,
          fwAfterRestore,
          topicsOnlyDelta,
          topicsOnlyCalls: calls.slice(),
          walletDelta: afterWallet - baseline,
          swapDelta: afterSwap - afterWallet,
          bridgeWired: window.__NEARCA_FRAMEWORK_TOPICS__ === savedBridge
        };
      } finally {
        fw.notifyFrameworkState = originalNotify;
        window.__NEARCA_FRAMEWORK_TOPICS__ = savedBridge;
      }
    })()`);

    assert.deepEqual(result.duringDelete, ['wallet'], '命名导出是主路径：桥缺失时仍由 main.jsx 的 export 分发');
    assert.deepEqual(result.fwAfterRestore, ['wallet', 'swap'], '命名导出优先：桥恢复后仍走命名导出，不得重复分发');
    assert.equal(result.walletDelta, 1, '回落路径也必须真实分发一次');
    assert.equal(result.swapDelta, 1, '恢复桥后每条主题恰好分发一次');
    assert.deepEqual(result.topicsOnlyCalls, ['wallet', 'swap'], '命名导出缺失时不得再调用它（改走独立桥）');
    assert.equal(result.topicsOnlyDelta, 1, '命名导出缺失时必须回落到独立主题桥并真实分发一次');
    assert.equal(result.bridgeWired, true);
  });
});
