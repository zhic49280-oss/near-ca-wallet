'use strict';

const vm = require('vm');
const { test, assert, fs, path, ROOT_DIR } = require('./helpers.js');

function loadJsxModule(relPath, cache = new Map()) {
  const absPath = path.resolve(ROOT_DIR, relPath);
  if (cache.has(absPath)) return cache.get(absPath);

  const esbuild = require('esbuild');
  const preact = require('preact');
  const src = fs.readFileSync(absPath, 'utf8');
  const out = esbuild.transformSync(src, {
    loader: 'jsx',
    jsxFactory: 'h',
    jsxFragment: 'Fragment',
    format: 'cjs'
  });
  const mod = { exports: {} };
  cache.set(absPath, mod.exports);

  const hooksStub = {
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useRef: (init) => ({ current: init }),
    useCallback: (fn) => fn
  };
  const fn = vm.runInNewContext(
    `(function(require, module, exports) {\n${out.code}\n})`,
    { console, Date, Number, String, Boolean, Array, Object, Set, Map, Math, URL }
  );
  fn((id) => {
    if (id === 'preact') return preact;
    if (id === 'preact/hooks') return hooksStub;
    if (id.startsWith('./') || id.startsWith('../')) {
      const targetAbs = path.resolve(path.dirname(absPath), id);
      const targetRel = path.relative(ROOT_DIR, targetAbs);
      return loadJsxModule(targetRel, cache);
    }
    throw new Error(`Unexpected import "${id}" in ${relPath}`);
  }, mod, mod.exports);

  cache.set(absPath, mod.exports);
  return mod.exports;
}

function collectText(vnode) {
  if (vnode === null || vnode === undefined || typeof vnode === 'boolean') return '';
  if (typeof vnode === 'string' || typeof vnode === 'number') return String(vnode);
  if (Array.isArray(vnode)) return vnode.map(collectText).join('');
  if (typeof vnode === 'object') {
    if (typeof vnode.type === 'function') {
      return collectText(vnode.type(vnode.props || {}));
    }
    const children = vnode.props && vnode.props.children;
    return collectText(children);
  }
  return '';
}

function findElements(vnode, predicate, acc = []) {
  if (!vnode || typeof vnode !== 'object') return acc;
  if (Array.isArray(vnode)) {
    for (const child of vnode) findElements(child, predicate, acc);
    return acc;
  }
  if (typeof vnode.type === 'function') {
    return findElements(vnode.type(vnode.props || {}), predicate, acc);
  }
  if (predicate(vnode)) acc.push(vnode);
  const children = vnode.props && vnode.props.children;
  if (children !== undefined) findElements(children, predicate, acc);
  return acc;
}

test('FW-3.1: TokenHistoryPanel renders loading, empty, partial, and merged history rows', () => {
  const { h } = require('preact');
  const { TokenHistoryPanel } = loadJsxModule('src/app/components/TokenHistoryPanel.jsx');
  assert.equal(typeof TokenHistoryPanel, 'function');

  const loadingText = collectText(h(TokenHistoryPanel, { items: [], loading: true, isEn: true }));
  assert.ok(loadingText.includes('Loading on-chain activity'));

  const emptyZh = collectText(h(TokenHistoryPanel, { items: [], loading: false, isEn: false }));
  assert.ok(emptyZh.includes('暂无该代币链上变动记录'));

  const partialEn = collectText(h(TokenHistoryPanel, {
    items: [{ id: '1', type: 'swap', symbol: 'NEAR', toSymbol: 'USDC', amount: 2.5, chain: 'near', timestamp: Math.floor(Date.now() / 1000) - 120, txHash: '0xabc' }],
    symKey: 'NEAR',
    partialUnavailable: true,
    isEn: true,
    getChainMeta: () => ({ shortName: 'NEAR' })
  }));
  assert.ok(partialEn.includes('Swap NEAR ➔ USDC'));
  assert.ok(partialEn.includes('-2.5 NEAR'));
  assert.ok(partialEn.includes('2m ago · NEAR'));
  assert.ok(partialEn.includes('Confirmed'));
  assert.ok(partialEn.includes('temporarily unavailable'));

  let clicked = null;
  const vnode = h(TokenHistoryPanel, {
    items: [{ id: '2', type: 'receive', symbol: 'SOL', amount: 1.25, chain: 'sol', txHash: 'sig123' }],
    symKey: 'SOL',
    isEn: true,
    onOpenTxDetail: (it, idx) => { clicked = { it, idx }; }
  });
  const btns = findElements(vnode, (n) => n.type === 'button' && n.props && n.props['data-action'] === 'open-tx-detail');
  assert.equal(btns.length, 1);
  assert.equal(btns[0].props['data-tx-source'], 'token');
  assert.equal(btns[0].props['data-tx-hash'], 'sig123');
  btns[0].props.onClick();
  assert.equal(clicked.idx, 0);
  assert.equal(clicked.it.txHash, 'sig123');
});

test('FW-3.2: ContactsPanel renders empty, copy/delete, and picker modes', () => {
  const { h } = require('preact');
  const { ContactsPanel } = loadJsxModule('src/app/components/ContactsPanel.jsx');
  assert.equal(typeof ContactsPanel, 'function');

  assert.ok(collectText(h(ContactsPanel, { contacts: [], isEn: true })).includes('No saved contacts'));
  assert.ok(collectText(h(ContactsPanel, { contacts: [], isEn: false })).includes('暂无保存地址'));

  const sampleContacts = [
    { id: 'c1', name: 'Alice', address: '0x1234567890abcdef1234567890abcdef12345678', network: 'evm' }
  ];

  const normalVnode = h(ContactsPanel, { contacts: sampleContacts, pickerTarget: null, isEn: true });
  const copyBtns = findElements(normalVnode, (n) => n.type === 'button' && n.props && n.props['data-action'] === 'copy-text');
  const delBtns = findElements(normalVnode, (n) => n.type === 'button' && n.props && n.props['data-action'] === 'delete-contact');
  assert.equal(copyBtns.length, 1);
  assert.equal(copyBtns[0].props['data-val'], sampleContacts[0].address);
  assert.equal(delBtns.length, 1);
  assert.equal(delBtns[0].props['data-id'], 'c1');
  assert.ok(collectText(normalVnode).includes('EVM'));

  const pickerVnode = h(ContactsPanel, { contacts: sampleContacts, pickerTarget: 'send', isEn: false });
  const pickBtns = findElements(pickerVnode, (n) => n.type === 'button' && n.props && n.props['data-action'] === 'pick-contact');
  assert.equal(pickBtns.length, 1);
  assert.equal(pickBtns[0].props['data-addr'], sampleContacts[0].address);
  assert.ok(collectText(pickBtns[0]).includes('选用'));
});

test('FW-3.3: HubToolsPanels exports NearKeysPanel, SolRentPanel, NearStoragePanel with zero jargon', () => {
  const { h } = require('preact');
  const { NearKeysPanel, SolRentPanel, NearStoragePanel } = loadJsxModule('src/app/components/HubToolsPanels.jsx');
  assert.equal(typeof NearKeysPanel, 'function');
  assert.equal(typeof SolRentPanel, 'function');
  assert.equal(typeof NearStoragePanel, 'function');

  // Check zero developer jargon in HubToolsPanels.jsx source
  const hubSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/app/components/HubToolsPanels.jsx'), 'utf8');
  for (const jargon of ['FullAccess', 'AddKey', 'DeleteKey', 'NEP-141', 'Implicit', 'RPC', 'HTTP']) {
    assert.equal(hubSrc.includes(jargon), false, `HubToolsPanels.jsx must not contain developer jargon "${jargon}"`);
  }

  // NearKeysPanel
  assert.ok(collectText(h(NearKeysPanel, { loading: true, isEn: true })).includes('Loading account keys'));
  assert.ok(collectText(h(NearKeysPanel, { unactivated: true, isEn: true })).includes('not yet activated'));
  const keysVnode = h(NearKeysPanel, {
    keys: [
      { publicKey: 'ed25519:CurrentKey111111111111111111111', isFull: true, isCurrent: true, canDelete: false },
      { publicKey: 'ed25519:OtherAppKey2222222222222222222', isFull: false, isCurrent: false, canDelete: true }
    ],
    busyKey: 'ed25519:OtherAppKey2222222222222222222',
    isEn: true
  });
  const delKeyBtns = findElements(keysVnode, (n) => n.type === 'button' && n.props && n.props['data-action'] === 'delete-near-key');
  assert.equal(delKeyBtns.length, 1);
  assert.equal(delKeyBtns[0].props.disabled, true);
  assert.ok(collectText(keysVnode).includes('Full Key'));
  assert.ok(collectText(keysVnode).includes('In Use'));

  // SolRentPanel
  const solVnode = h(SolRentPanel, {
    accounts: [
      { ataAddress: 'ata_1', symbol: 'BONK', isEmpty: true, isDust: false, uiAmount: 0, usdValue: null, rentSol: 0.002039 }
    ],
    selectedAtas: ['ata_1'],
    isEn: true
  });
  const solChecks = findElements(solVnode, (n) => n.type === 'input' && n.props && n.props['data-action'] === 'toggle-sol-rent');
  assert.equal(solChecks.length, 1);
  assert.equal(solChecks[0].props.checked, true);
  assert.ok(collectText(solVnode).includes('+0.0020 SOL'));

  // NearStoragePanel
  const storageVnode = h(NearStoragePanel, {
    accounts: [
      { contractId: 'wrap.near', symbol: 'wNEAR', isEmpty: true, uiAmount: 0, depositNear: 0.00125 },
      { contractId: 'usdt.tether-token.near', symbol: 'USDt', isEmpty: false, uiAmount: 10, depositNear: 0.00125 }
    ],
    selectedContracts: ['wrap.near'],
    isEn: false
  });
  const storageChecks = findElements(storageVnode, (n) => n.type === 'input' && n.props && n.props['data-action'] === 'toggle-near-storage');
  assert.equal(storageChecks.length, 2);
  assert.equal(storageChecks[0].props.checked, true);
  assert.equal(storageChecks[0].props.disabled, false);
  assert.equal(storageChecks[1].props.checked, false);
  assert.equal(storageChecks[1].props.disabled, true);
});

test('FW-3.4: ui-controller part integrations exist, preserve fallback, and stay under 60KB', () => {
  const checks = [
    // 代币详情弹窗的渲染已整体迁入 Preact（components/TokenDetailPanel.jsx）：
    // 061 不再按节点调 fw.mount*，而是把视图模型推到独立全局桥，由面板唯一次写入。
    ['061-token-detail-ui.part.js', '__NEARCA_TOKEN_DETAIL_SHEET__'],
    ['220-contacts.part.js', 'fw.mountContactsPanel'],
    // 180 的编排已迁入 src/app/legacy/modules/near-keys.mjs，面板挂载断言随之指向新宿主，口径不变。
    ['../../app/legacy/modules/near-keys.mjs', 'fw.mountNearKeysPanel'],
    ['200-solana-rent.part.js', 'fw.mountSolRentPanel'],
    ['210-near-storage.part.js', 'fw.mountNearStoragePanel']
  ];
  for (const [file, token] of checks) {
    const fullPath = path.join(ROOT_DIR, 'src/parts/ui-controller', file);
    const stat = fs.statSync(fullPath);
    assert.ok(stat.size <= 60 * 1024, `${file} (${stat.size} bytes) must stay <= 60KB`);
    const src = fs.readFileSync(fullPath, 'utf8');
    assert.ok(src.includes(token), `${file} must wire ${token}`);
  }
});

test('FW-3.5: Sol rent scan disables #btn-execute-sol-rent during scan and on failure & prioritizes working Solana RPC', async () => {
  const { createSolRentController } = require('../src/domain/tools/tools-ui-controller.mjs');
  const execCalls = [];
  const refreshCalls = [];
  const summaries = [];
  const ctrl = createSolRentController({
    getState: () => ({ getActiveWallet: () => ({ id: 'w1', solAddress: 'SolAddr111111111111111111111111111111111111' }) }),
    getContracts: () => ({
      scanSolanaReclaimableAccounts: async () => {
        assert.equal(execCalls[0]?.disabled, true, 'exec button must be disabled while scanning');
        throw new Error('RPC offline');
      }
    }),
    getChains: () => ({ selectReclaimAccounts: () => null, defaultRentSelection: () => [] }),
    t: (zh) => zh,
    setSummaryText: (txt) => summaries.push(txt),
    setRefreshBusy: (busy, label) => refreshCalls.push({ busy, label }),
    setExecBusy: (disabled, label) => execCalls.push({ disabled, label })
  });
  const ok = await ctrl.scan();
  assert.equal(ok, false);
  assert.equal(execCalls[execCalls.length - 1].disabled, true);
  assert.equal(execCalls[execCalls.length - 1].label, '暂不可回收');
  assert.equal(summaries[summaries.length - 1], '--');
  assert.equal(refreshCalls[refreshCalls.length - 1].busy, false);

  const cfgSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/chain-contracts/000-config-evm-chains.part.js'), 'utf8');
  assert.ok(cfgSrc.includes("const SOLANA_RPC_ENDPOINTS = ['https://api.mainnet-beta.solana.com'"), 'SOLANA_RPC_ENDPOINTS must prioritize working api.mainnet-beta.solana.com');
});
