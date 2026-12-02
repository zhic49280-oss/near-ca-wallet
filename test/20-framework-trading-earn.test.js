'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR
} = require('./helpers.js');

// 只保留安全/合规不变量：
// - 组件不得写入原始 HTML（XSS 面）；
// - 终端用户界面不得出现开发者术语（AGENTS §4）。
// 渲染结构由 test/*-preact-e2e.test.js 在真实 Chrome 里断言真实 DOM；
// 列表状态/进度、APY 口径与锁仓档位文案由 test/unit/limit-orders-list.spec.mjs、
// test/unit/earn-ui-view.spec.mjs、test/unit/earn-pools.spec.mjs 真实调用覆盖。

test('FW-2.1: LimitOrdersPanel 不注入原始 HTML，且不向用户暴露开发者术语', () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'src/app/components/LimitOrdersPanel.jsx'), 'utf8');

  assert.equal(src.includes('dangerouslySetInnerHTML'), false, 'LimitOrdersPanel must not use dangerouslySetInnerHTML');
  for (const jargon of ['DCL', 'CoW API', 'VaultRelayer', 'HTTP']) {
    assert.equal(src.includes(jargon), false, `LimitOrdersPanel must not expose developer jargon: ${jargon}`);
  }
});

test('FW-2.2: EarnPoolsPanel 不注入原始 HTML', () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'src/app/components/EarnPoolsPanel.jsx'), 'utf8');

  assert.equal(src.includes('dangerouslySetInnerHTML'), false, 'EarnPoolsPanel must not use dangerouslySetInnerHTML');
});
