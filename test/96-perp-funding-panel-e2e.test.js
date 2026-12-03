'use strict';

/**
 * E2E 96 · Perps 资金 sheet（`#sheet-perp-funding`）渲染由 Preact 面板独占（真实 Chrome 375×812，CDP）。
 *
 * 覆盖红线：
 * 1. 面板独占：12 个动态文本节点 + 3 个动作按钮的唯一写入者是 `__NEARCA_PERP_FUNDING_PANEL__`
 *    （`src/app/components/PerpFundingPanel.jsx`），外壳静态结构零复制、零 `innerHTML`；
 * 2. 7 个 hidden 判定逐键等于 Domain `resolvePerpFundingSheetView({mode, tab, entriesCount, spotUsd})`；
 * 3. 动态文案随 Domain 数据变化（余额/可提现/净到账/跨链报价/手续费提示），重复推送不长第二份 DOM；
 * 4. 切英文后标题/按钮/手续费提示逐字跟随（成对文案由面板按 `useLang()` 选择）。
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

const EVM_ADDRESS = '0x1111111111111111111111111111111111111111';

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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-perp-funding-e2e-'));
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

const HIDDEN_IDS = {
  modeDeposit: 'perp-mode-deposit',
  modeWithdraw: 'perp-mode-withdraw',
  oneclickPanel: 'perp-funding-panel-oneclick',
  arbitrumPanel: 'perp-funding-panel-arbitrum',
  oneclickEmpty: 'perp-oc-empty-state',
  oneclickForm: 'perp-oc-form',
  spotBanner: 'perp-wd-spot-banner'
};

test.describe('Perps 资金 sheet 渲染 Preact 独占（真实浏览器）', { skip: !browserBin || !hasDist || !hasWebSocket }, () => {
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

  test('E2E 96-1: 面板独占文案/按钮，零 innerHTML，重复推送不长第二份 DOM', async () => {
    await cdp.send('Page.navigate', { url: `${baseUrl}/__e2e_blank.html` });
    await waitForEval(cdp, `document.readyState === 'complete' && !window.__TEST_HOOKS__`, 8000, 'blank device page');
    await cdp.evalJs(`localStorage.setItem('near_ca_vault_dev', '1')`);

    await cdp.send('Page.navigate', { url: baseUrl });
    await waitForEval(cdp, `Boolean(window.__TEST_HOOKS__?.ready)`, 12000, 'app boot hooks');
    await cdp.evalJs(`window.__TEST_HOOKS__.ensureFeature('perps').then(() => true)`);
    await waitForEval(
      cdp,
      `Boolean(window.__TEST_HOOKS__?.ready) && Boolean(window.__TEST_HOOKS__.state)
        && Boolean(window.__TEST_HOOKS__.ports?.hyperliquid) && Boolean(window.__TEST_HOOKS__.ports?.contracts)
        && Boolean(globalThis.__NEARCA_PERP_FUNDING_PANEL__) && Boolean(window.__TEST_HOOKS__.domain?.perps)`,
      20000,
      'app boot with perp funding panel bridge'
    );

    // 注入确定性钱包与资金状态（不触网）：资金 sheet 渲染只读本地 state。
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      st.wallets = [{ id: 'w-perp-funding', name: 'E2E', evmAddress: '${EVM_ADDRESS}', nearAddress: 'p'.repeat(64), solAddress: 'So11111111111111111111111111111111111111112', btcAddress: 'bc1qfundinge2e', erc20Balances: {}, nativeBalances: {} }];
      st.activeWalletId = 'w-perp-funding';
      st.perp = st.perp || {};
      Object.assign(st.perp, { fundingMode: 'deposit', fundingTab: 'oneclick', fundingQuote: null, fundingQuoteError: '', fundingQuoting: false });
      st.perp.account = { spotUsdc: 0, withdrawable: 0 };
      globalThis.__e2eInnerHTMLWrites = 0;
      const owner = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML') ? Element.prototype : HTMLElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(owner, 'innerHTML');
      globalThis.__e2eRestoreInnerHTML = () => Object.defineProperty(owner, 'innerHTML', desc);
      Object.defineProperty(owner, 'innerHTML', {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { globalThis.__e2eInnerHTMLWrites += 1; desc.set.call(this, v); }
      });
      return true;
    })()`);

    await cdp.evalJs(`window.__TEST_HOOKS__.ui.openPerpFundingSheet('deposit')`);
    await waitForEval(cdp, `document.getElementById('sheet-perp-funding')?.classList.contains('open') === true`, 4000, 'perp funding sheet open');

    const snapshot = await cdp.evalJs(`(() => {
      const q = (id) => document.getElementById(id);
      const txt = (id) => (q(id)?.textContent || '').trim();
      const btn = q('btn-perp-oc-deposit');
      const wdBtn = q('btn-perp-withdraw');
      return {
        bridgeApply: typeof (globalThis.__NEARCA_PERP_FUNDING_PANEL__ || {}).apply,
        panelViewHidden: (globalThis.__NEARCA_PERP_FUNDING_PANEL__.view().hidden || null),
        title: txt('perp-funding-sheet-title'),
        titleOwned: q('perp-funding-sheet-title')?.hasAttribute('data-i18n') === false,
        titleChildren: q('perp-funding-sheet-title')?.childNodes.length,
        ocAddr: txt('perp-oc-target-addr'),
        wdAddr: txt('perp-wd-dest-addr'),
        arbUsdc: txt('perp-arb-usdc-avail'),
        wdAvail: txt('perp-wd-avail'),
        spot: txt('perp-wd-spot-amt'),
        ocBtnText: (btn?.textContent || '').trim(),
        ocBtnDisabled: btn?.disabled === true,
        ocBtnChildren: btn?.childNodes.length,
        ocBtnOwned: btn?.hasAttribute('data-i18n') === false,
        wdBtnText: (wdBtn?.textContent || '').trim(),
        wdBtnOwned: wdBtn?.hasAttribute('data-i18n') === false,
        originOptions: q('perp-oc-origin-select')?.querySelectorAll('option').length,
        bodyChildren: q('sheet-perp-funding')?.querySelector('.sheet-body')?.children.length,
        formCount: document.querySelectorAll('#sheet-perp-funding #perp-oc-form').length,
        btnCount: document.querySelectorAll('#sheet-perp-funding #btn-perp-oc-deposit').length,
        innerHTMLWrites: globalThis.__e2eInnerHTMLWrites
      };
    })()`);

    assert.equal(snapshot.bridgeApply, 'function', '面板桥必须由 bundle 发布（PerpFundingPanel.jsx → __NEARCA_PERP_FUNDING_PANEL__）');
    assert.equal(snapshot.title, '合约充值', `标题必须由面板落笔，实际 "${snapshot.title}"`);
    assert.equal(snapshot.titleOwned, true, '标题节点必须被面板接管（移除 shell 的 data-i18n，避免第二写入者）');
    assert.equal(snapshot.titleChildren, 1, '标题节点必须只有一条 Preact 文本子节点');
    assert.equal(snapshot.ocAddr, `0x111111...111111`, `收款地址必须来自钱包 EVM 地址，实际 "${snapshot.ocAddr}"`);
    assert.equal(snapshot.wdAddr, snapshot.ocAddr, '充值/提现两处地址必须同源');
    assert.equal(snapshot.arbUsdc, '--', '未查询到 Arbitrum USDC 余额时必须显示 --（不伪造 0）');
    assert.equal(snapshot.wdAvail, '0.00 USDC', '可提现余额必须来自 state.perp.account.withdrawable');
    assert.equal(snapshot.spot, '0.00 USDC', '现货余额必须来自 state.perp.account.spotUsdc');
    assert.equal(snapshot.originOptions, 0, '无可直充资产时下拉必须为空（entries=0）');
    assert.equal(snapshot.ocBtnText, '暂无可用跨链资产', `按钮文案必须来自 Domain 判定，实际 "${snapshot.ocBtnText}"`);
    assert.equal(snapshot.ocBtnDisabled, true, 'no_asset 必须禁用确认按钮');
    assert.equal(snapshot.ocBtnChildren, 1, '按钮必须只有一条 Preact 文本子节点');
    assert.equal(snapshot.ocBtnOwned, true, '充值按钮必须被面板接管（无 data-i18n）');
    assert.equal(snapshot.wdBtnOwned, true, '提现按钮必须被面板接管（无 data-i18n）');
    assert.equal(snapshot.wdBtnText, '可提现余额不足', '可提现 0 < 最低提现时必须显示 Domain available_below_min 文案');
    assert.deepEqual(Object.keys(snapshot.panelViewHidden).sort(), Object.keys(HIDDEN_IDS).sort(), '面板视图必须包含 7 个 hidden 键');
    assert.equal(snapshot.formCount, 1, '外壳表单不得被复制成第二份');
    assert.equal(snapshot.btnCount, 1, '外壳按钮不得被复制成第二份');
    assert.equal(snapshot.innerHTMLWrites, 0, '资金 sheet 渲染路径必须零 innerHTML 写入');

    // 重复推送同一份视图模型：DOM 不增长、文本不复制。
    const repeat = await cdp.evalJs(`(() => {
      const before = document.getElementById('sheet-perp-funding').querySelector('.sheet-body').children.length;
      window.__TEST_HOOKS__.ui.openPerpFundingSheet('deposit');
      window.__TEST_HOOKS__.ui.setPerpFundingTab('oneclick');
      window.__TEST_HOOKS__.ui.openPerpFundingSheet('deposit');
      const after = document.getElementById('sheet-perp-funding').querySelector('.sheet-body').children.length;
      const bodyCounts = Array.from(document.getElementById('sheet-perp-funding').querySelectorAll('[id]')).map((el) => el.id);
      return {
        before, after,
        dupIds: bodyCounts.filter((id, i) => bodyCounts.indexOf(id) !== i),
        titleChildren: document.getElementById('perp-funding-sheet-title').childNodes.length,
        innerHTMLWrites: globalThis.__e2eInnerHTMLWrites
      };
    })()`);
    assert.equal(repeat.after, repeat.before, '重复推送不得新增外壳子节点');
    assert.deepEqual(repeat.dupIds, [], '资金 sheet 内不得出现重复 id（无第二份渲染）');
    assert.equal(repeat.titleChildren, 1, '重复推送后标题仍是单条 Preact 文本');
    assert.equal(repeat.innerHTMLWrites, 0, '重复推送同样零 innerHTML 写入');
  });

  test('E2E 96-2: 7 个 hidden 判定逐键等于 Domain resolvePerpFundingSheetView', async () => {
    const cases = await cdp.evalJs(`(() => {
      const domain = window.__TEST_HOOKS__.domain.perps;
      const st = window.__TEST_HOOKS__.state;
      const ui = window.__TEST_HOOKS__.ui;
      const out = [];
      const scenarios = [
        { mode: 'deposit', tab: 'oneclick', spotUsd: 0, open: 'deposit' },
        { mode: 'deposit', tab: 'arbitrum', spotUsd: 0, open: 'arbitrum' },
        { mode: 'withdraw', tab: 'oneclick', spotUsd: 0, open: 'withdraw' },
        { mode: 'withdraw', tab: 'arbitrum', spotUsd: 5, open: 'withdraw' }
      ];
      for (const sc of scenarios) {
        Object.assign(st.perp, { fundingMode: sc.mode, fundingTab: sc.tab });
        Object.assign(st.perp.account, { spotUsdc: sc.spotUsd, withdrawable: 0 });
        ui.openPerpFundingSheet(sc.open);
        if (st.perp.fundingTab !== sc.tab) ui.setPerpFundingTab(sc.tab);
        Object.assign(st.perp.account, { spotUsdc: sc.spotUsd, withdrawable: 0 });
        ui.openPerpFundingSheet(sc.open);
        if (st.perp.fundingTab !== sc.tab) ui.setPerpFundingTab(sc.tab);

        const ids = ${JSON.stringify(HIDDEN_IDS)};
        const actual = {};
        for (const key of Object.keys(ids)) {
          actual[key] = document.getElementById(ids[key]).classList.contains('hidden');
        }
        const expected = domain.resolvePerpFundingSheetView({ mode: sc.mode, tab: sc.tab, entriesCount: 0, spotUsd: sc.spotUsd });
        out.push({
          scenario: sc,
          stateMode: st.perp.fundingMode,
          stateTab: st.perp.fundingTab,
          expected: expected.hidden,
          actual,
          tabOneclickActive: document.getElementById('perp-ftab-oneclick').classList.contains('active'),
          tabArbitrumActive: document.getElementById('perp-ftab-arbitrum').classList.contains('active')
        });
      }
      return out;
    })()`);

    assert.equal(cases.length, 4);
    for (const item of cases) {
      assert.deepEqual(item.actual, item.expected, `hidden 必须逐键等于 Domain（场景 ${JSON.stringify(item.scenario)}）`);
      assert.equal(item.tabOneclickActive, item.expected.oneclickPanel === false, 'oneclick tab active 必须与 Domain tab 一致');
      assert.equal(item.tabArbitrumActive, item.expected.arbitrumPanel === false, 'arbitrum tab active 必须与 Domain tab 一致');
    }
    // 具体取值断言（防止两边同时写错还"自洽"）
    assert.equal(cases[0].actual.modeDeposit, false);
    assert.equal(cases[0].actual.modeWithdraw, true);
    assert.equal(cases[0].actual.oneclickEmpty, false);
    assert.equal(cases[0].actual.oneclickForm, true);
    assert.equal(cases[1].actual.arbitrumPanel, false);
    assert.equal(cases[1].actual.oneclickPanel, true);
    assert.equal(cases[2].actual.modeWithdraw, false);
    assert.equal(cases[2].actual.spotBanner, true, 'spotUsdc=0 必须显示「跨链资金已到账」横幅');
    assert.equal(cases[3].actual.spotBanner, false, 'spotUsdc=5 必须隐藏横幅');
  });

  test('E2E 96-3: 净到账/报价/手续费提示随 Domain 数据变化，切英文逐字跟随', async () => {
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      Object.assign(st.perp, { fundingMode: 'withdraw', fundingTab: 'oneclick', fundingQuote: null, fundingQuoteError: '', fundingQuoting: false });
      Object.assign(st.perp.account, { spotUsdc: 3.5, withdrawable: 12.3456 });
      window.__TEST_HOOKS__.ui.openPerpFundingSheet('withdraw');
      const input = document.getElementById('perp-withdraw-amount');
      input.value = '10';
      window.__TEST_HOOKS__.ui.evaluatePerpWithdrawUI();
      return true;
    })()`);

    const withdraw = await cdp.evalJs(`(() => {
      const q = (id) => document.getElementById(id);
      return {
        title: (q('perp-funding-sheet-title').textContent || '').trim(),
        avail: (q('perp-wd-avail').textContent || '').trim(),
        net: (q('perp-wd-net-val').textContent || '').trim(),
        btn: (q('btn-perp-withdraw').textContent || '').trim(),
        btnDisabled: q('btn-perp-withdraw').disabled === true
      };
    })()`);
    assert.equal(withdraw.title, '提现到钱包');
    assert.equal(withdraw.avail, '12.35 USDC', '可提现余额必须按 2 位小数格式化');
    assert.equal(withdraw.net, '9.00 USDC', '净到账必须来自 Domain evaluatePerpWithdraw.netReceive（12.3456 可用 / 10 提取 / 1 费）');
    assert.equal(withdraw.btn, '安全验证并提现');
    assert.equal(withdraw.btnDisabled, false);

    // 余额不足：本地拦截，按钮禁用 + 错误横幅显示（文案含当前可用）
    const insufficient = await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      Object.assign(st.perp.account, { withdrawable: 5, spotUsdc: 0 });
      const input = document.getElementById('perp-withdraw-amount');
      input.value = '8';
      window.__TEST_HOOKS__.ui.evaluatePerpWithdrawUI();
      return {
        net: (document.getElementById('perp-wd-net-val').textContent || '').trim(),
        error: (document.getElementById('perp-wd-error').textContent || '').trim(),
        errorHidden: document.getElementById('perp-wd-error').classList.contains('hidden'),
        btnDisabled: document.getElementById('btn-perp-withdraw').disabled === true
      };
    })()`);
    assert.equal(insufficient.net, '--', '不可提取时净到账必须是 --');
    assert.equal(insufficient.errorHidden, false, '错误横幅必须显示');
    assert.match(insufficient.error, /超出可提现余额/);
    assert.match(insufficient.error, /5\.00 USDC/);
    assert.equal(insufficient.btnDisabled, true);

    // 跨链报价 + 小额手续费提示（Domain computePerpDepositFeeWarning），并用切语言触发整块重绘。
    await cdp.evalJs(`(() => {
      const st = window.__TEST_HOOKS__.state;
      window.__TEST_HOOKS__.ui.openPerpFundingSheet('deposit');
      Object.assign(st.perp, { fundingQuote: { ok: true, amountInUsd: 10, amountOutUsd: 4.2, amountOutFormatted: '4.93' }, fundingQuoteError: '', fundingQuoting: false });
      st.applyLanguage('en');
      return true;
    })()`);

    const quoted = await cdp.evalJs(`(() => {
      const q = (id) => document.getElementById(id);
      return {
        quoteOut: (q('perp-oc-quote-out').textContent || '').trim(),
        quoteClass: q('perp-oc-quote-out').className,
        feeWarn: (q('perp-oc-fee-warn').textContent || '').trim(),
        feeWarnHidden: q('perp-oc-fee-warn').classList.contains('hidden'),
        title: (q('perp-funding-sheet-title').textContent || '').trim(),
        ocBtn: (q('btn-perp-oc-deposit').textContent || '').trim(),
        lang: window.__TEST_HOOKS__.state.lang
      };
    })()`);
    assert.equal(quoted.lang, 'en');
    assert.equal(quoted.quoteOut, '4.93 USDC', '预计到账必须来自 Domain 报价 amountOutFormatted');
    assert.equal(quoted.quoteClass, 'meta-val text-emerald', '有报价时复用既有 meta-val/text-emerald 样式（无新增 class）');
    assert.equal(quoted.feeWarnHidden, false, '小额跨链充值必须显示手续费提示');
    assert.match(quoted.feeWarn, /Small cross-chain deposits/, `切英文后手续费提示必须跟随，实际 "${quoted.feeWarn}"`);
    assert.match(quoted.feeWarn, /58\.0%/, '费率占比必须来自 Domain lossPct');
    assert.equal(quoted.title, 'Deposit Funds', '切英文后标题必须跟随');
    assert.equal(quoted.ocBtn, 'No eligible asset', '切英文后按钮文案必须跟随');

    const zh = await cdp.evalJs(`(() => {
      window.__TEST_HOOKS__.state.applyLanguage('zh');
      const q = (id) => document.getElementById(id);
      return {
        title: (q('perp-funding-sheet-title').textContent || '').trim(),
        feeWarn: (q('perp-oc-fee-warn').textContent || '').trim(),
        ocBtn: (q('btn-perp-oc-deposit').textContent || '').trim(),
        innerHTMLWrites: globalThis.__e2eInnerHTMLWrites
      };
    })()`);
    assert.equal(zh.title, '合约充值');
    assert.match(zh.feeWarn, /小额跨链充值/, '切回中文必须逐字还原');
    assert.equal(zh.ocBtn, '暂无可用跨链资产');
    assert.equal(zh.innerHTMLWrites, 0, '全流程（开 sheet / 反复推送 / 切语言）必须零 innerHTML 写入');
  });
});
