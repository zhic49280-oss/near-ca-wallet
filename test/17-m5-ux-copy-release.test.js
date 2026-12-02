'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  state
} = require('./helpers.js');

test('M5.1: cache version parity across shipped entry points', () => {
  const swText = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  const indexText = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  const onboardText = fs.readFileSync(path.join(ROOT_DIR, 'src/app/views/AppShellViews.jsx'), 'utf8');
  const coreText = fs.readFileSync(path.join(ROOT_DIR, 'src/app/store/legacy-core.mjs'), 'utf8');
  const wcText = fs.readFileSync(path.join(ROOT_DIR, 'src/app/legacy/surface/wc.mjs'), 'utf8');

  const swCacheMatch = swText.match(/const\s+CACHE_NAME\s*=\s*'nexus-wallet-v([^']+)'/);
  assert.ok(swCacheMatch, 'sw.js should define CACHE_NAME');
  const ver = swCacheMatch[1];

  const extractVersions = (txt, label) => {
    const matches = [...txt.matchAll(/\?v=([0-9.]+)/g)].map((m) => m[1]);
    assert.ok(matches.length > 0, `${label} should contain ?v= params`);
    for (const m of matches) {
      assert.equal(m, ver, `${label} ?v=${m} should match sw.js CACHE_NAME v${ver}`);
    }
  };

  extractVersions(swText, 'sw.js');
  extractVersions(indexText, 'index.html');
  extractVersions(onboardText, 'AppShellViews.jsx');
  extractVersions(coreText, 'store/legacy-core.mjs');
  extractVersions(wcText, 'surface/wc.mjs');
});

// INVARIANT(B)：style.css 在 Node 无渲染引擎可执行；扫描即目标（布局/触控/零 CLS 不变量）。
test('M5.2: style.css has pan-y chart touch-action, badge-rose & 375px narrow-screen rules', () => {
  const css = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
  assert.match(css, /\.perp-chart-svg\s*\{[^}]*touch-action:\s*pan-y;/s);
  assert.match(css, /\.badge-rose\s*\{[^}]*color:\s*#fb7185;/s);
  assert.match(css, /\.perp-ob-hcol\s*\{[^}]*white-space:\s*nowrap;/s);
  assert.match(css, /@media\s*\(max-width:\s*390px\)/);
});

test('M5.3: i18nDict has TP/SL modal keys in zh and en and zero raw developer jargon', () => {
  const dict = state.i18nDict;
  assert.ok(dict && dict.zh && dict.en, 'i18nDict should have zh and en');

  const requiredKeys = ['perp.tpslPairLabel', 'perp.tpInputPlaceholder', 'perp.slInputPlaceholder'];
  for (const k of requiredKeys) {
    assert.ok(typeof dict.zh[k] === 'string' && dict.zh[k].length > 0, `zh missing ${k}`);
    assert.ok(typeof dict.en[k] === 'string' && dict.en[k].length > 0, `en missing ${k}`);
  }

  const jargonRegex = /\b(HTTP|RPC|WebView|CORS|NEP-141|AddKey|DeleteKey|Implicit|VaultRelayer|Bridge2|1Click|DCL|CoW API|Ref Finance|Telemetry|HRP|Borsh|EIP-712)\b|系统内核/i;
  for (const lang of ['zh', 'en']) {
    for (const [k, val] of Object.entries(dict[lang])) {
      assert.ok(!jargonRegex.test(String(val)), `i18nDict.${lang}['${k}'] contains developer jargon: ${val}`);
    }
  }
});

test('M5.4: lifecycle surface has no zombie hub-mpc references', () => {
  const lifecycleText = fs.readFileSync(path.join(ROOT_DIR, 'src/app/legacy/surface/lifecycle.mjs'), 'utf8');
  assert.ok(!/recomputeHubMpcAddress|copyHubMpcAddress|executeHubMpcSign|hub-mpc-/i.test(lifecycleText));
});
