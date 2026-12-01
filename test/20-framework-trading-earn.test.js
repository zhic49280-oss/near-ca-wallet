'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR
} = require('./helpers.js');

test('FW-2.1: LimitOrdersPanel.jsx exists, exports LimitOrdersPanel, uses TokenIconBadge, and has zero jargon/dangerouslySetInnerHTML', () => {
  const filePath = path.join(ROOT_DIR, 'src/app/components/LimitOrdersPanel.jsx');
  const src = fs.readFileSync(filePath, 'utf8');

  assert.ok(src.includes('export function LimitOrdersPanel'), 'LimitOrdersPanel must be exported');
  assert.ok(src.includes("useWalletState(['limit', 'lang'])"), 'LimitOrdersPanel must subscribe to limit & lang topics');
  assert.ok(src.includes('<TokenIconBadge'), 'LimitOrdersPanel must render TokenIconBadge');
  assert.equal(src.includes('dangerouslySetInnerHTML'), false, 'LimitOrdersPanel must not use dangerouslySetInnerHTML');

  // Preserve CSS classes and data-action attributes
  assert.ok(src.includes('limit-order-card-item'));
  assert.ok(src.includes('limit-progress-track'));
  assert.ok(src.includes('limit-progress-fill'));
  assert.ok(src.includes('data-action="cancel-limit-order"'));
  assert.ok(src.includes('data-action="claim-limit-order"'));

  // Zero developer jargon in UI
  for (const jargon of ['DCL', 'CoW API', 'VaultRelayer', 'HTTP']) {
    assert.equal(src.includes(jargon), false, `LimitOrdersPanel must not expose developer jargon: ${jargon}`);
  }
});

test('FW-2.2: EarnPoolsPanel.jsx exists, exports EarnPoolsPanel, enforces zero fake APY, and supports lockup notice badges', () => {
  const filePath = path.join(ROOT_DIR, 'src/app/components/EarnPoolsPanel.jsx');
  const src = fs.readFileSync(filePath, 'utf8');

  assert.ok(src.includes('export function EarnPoolsPanel'), 'EarnPoolsPanel must be exported');
  assert.ok(src.includes("useWalletState(['earn', 'lang'])"), 'EarnPoolsPanel must subscribe to earn & lang topics');
  assert.ok(src.includes('<TokenIconBadge'), 'EarnPoolsPanel must render TokenIconBadge');
  assert.equal(src.includes('dangerouslySetInnerHTML'), false, 'EarnPoolsPanel must not use dangerouslySetInnerHTML');

  // Zero fake APY: unavailable APY falls back to '--'
  assert.ok(src.includes("return '--'"), 'Unavailable APY must fall back to --');
  // Lockup notice badges (15~181 天 / 15–181 days)
  assert.ok(src.includes('15~181 天') && src.includes('15–181 days'), 'EarnPoolsPanel must include bilingual lockup notice badge');
  // Preserve CSS classes and data-action attributes
  assert.ok(src.includes('staking-pool-card'));
  assert.ok(src.includes('data-action="select-staking-pool"'));
});

test('FW-2.3: 151-limit-orders-ui and 170-earn wire their Preact panels without a second DOM copy', () => {
  const limitSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/151-limit-orders-ui.part.js'), 'utf8');
  const coreSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/150-limit-orders-core.part.js'), 'utf8');
  const earnSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/170-earn.part.js'), 'utf8');

  // 限价挂单列表/表单读面：旧分片只推视图模型给 #limit-orders-list 的 Preact 岛
  assert.ok(coreSrc.includes("setPanelProps('limit-orders-list',"), '150-limit-orders-core must push props to the limit-orders-list slot');
  assert.ok(limitSrc.includes('pushLimitPanelProps('), '151-limit-orders-ui must delegate list rendering to the framework bridge');
  assert.equal(limitSrc.includes('setHtmlIfChanged(listEl,'), false, '151-limit-orders-ui must not keep a second HTML list copy');

  assert.ok(earnSrc.includes('fw.mountEarnPoolsPanel(listEl,'), '170-earn must wire fw.mountEarnPoolsPanel');
  assert.ok(earnSrc.includes('setHtmlIfChanged(listEl,'), '170-earn must preserve innerHTML fallback for Node tests');
});

test('FW-2.4: TokenIconBadge.jsx uses camelCase SVG presentation attributes (D2-01/02)', () => {
  const badgeSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/components/TokenIconBadge.jsx'), 'utf8');
  for (const camel of ['stopColor', 'stopOpacity', 'strokeWidth', 'fillOpacity', 'fillRule', 'clipRule', 'textAnchor']) {
    assert.ok(badgeSrc.includes(camel), `TokenIconBadge.jsx must use camelCase SVG attribute: ${camel}`);
  }
  for (const kebab of ['stop-color', 'stop-opacity', 'stroke-width', 'fill-opacity', 'fill-rule', 'clip-rule', 'text-anchor']) {
    assert.equal(badgeSrc.includes(kebab), false, `TokenIconBadge.jsx must not use kebab-case SVG attribute: ${kebab}`);
  }
});

test('FW-2.5: refreshLimitOrdersAsync clears ordersLoading before renderLimitOrdersList and re-renders on error', () => {
  const limitSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/151-limit-orders-ui.part.js'), 'utf8');
  const fnIdx = limitSrc.indexOf('async function refreshLimitOrdersAsync');
  const nextFnIdx = limitSrc.indexOf('function renderLimitOrdersList', fnIdx);
  assert.ok(fnIdx !== -1 && nextFnIdx !== -1, 'refreshLimitOrdersAsync and renderLimitOrdersList must exist');
  const fnBody = limitSrc.slice(fnIdx, nextFnIdx);
  const clearIdx = fnBody.indexOf('st.limit.ordersLoading = false;');
  const renderIdx = fnBody.indexOf('renderLimitOrdersList();', clearIdx);
  assert.ok(clearIdx !== -1 && renderIdx > clearIdx, 'refreshLimitOrdersAsync must clear ordersLoading before calling renderLimitOrdersList');
  assert.ok(fnBody.includes('if (wasLoading) renderLimitOrdersList();'), 'refreshLimitOrdersAsync finally block must re-render if still loading');
});
