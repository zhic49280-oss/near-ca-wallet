'use strict';

const vm = require('vm');
const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  TEST_MNEMONIC,
  chainContracts,
  nearIntents,
  state,
  uiController,
  withMockedStorage
} = require('./helpers');

function walkFiles(dir, ext, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, ext, acc);
    else if (entry.isFile() && full.endsWith(ext)) acc.push(full);
  }
  return acc;
}

test('D1B-01 & D1B-02: __nexusOnBridgeResponse parses JSON primitives/objects safely & parseHexBigInt("0x") === 0n', async () => {
  const src = fs.readFileSync(path.join(ROOT_DIR, 'src/dapp-browser.js'), 'utf8');

  // Extract __nexusOnBridgeResponse from source and test runtime behavior
  const bridgeMatch = src.match(/window\.__nexusOnBridgeResponse = function \(id, result, error\) \{[\s\S]*?\n  \};/);
  // 前提守卫（不是覆盖断言）：该 handler 只挂在 window 上、不是导出函数，只能取出后在 vm 里跑真实行为。
  // 真正的断言是下面的 callBridge 行为断言；parseHexBigInt 分支已迁到
  // test/unit/walletconnect-ports-flow.spec.mjs，直接 import 真实 domain 模块断言。
  if (!bridgeMatch) {
    throw new Error('无法从 src/dapp-browser.js 提取 __nexusOnBridgeResponse，桥接行为测试前提缺失');
  }


  const pending = {};
  const win = {};
  const ctx = vm.createContext({ window: win, _pending: pending, Error, JSON });
  vm.runInContext(bridgeMatch[0], ctx);

  const callBridge = (result, error) => new Promise((resolve, reject) => {
    const id = 'req_1';
    pending[id] = { resolve, reject };
    win.__nexusOnBridgeResponse(id, result, error);
  });

  assert.equal(await callBridge('"0x1"'), '0x1');
  assert.equal(await callBridge('true'), true);
  assert.equal(await callBridge('null'), null);
  assert.deepEqual(await callBridge('{"chainId":"0x1","ok":true}'), { chainId: '0x1', ok: true });
  assert.equal(await callBridge('raw-non-json-string'), 'raw-non-json-string');
  await assert.rejects(
    () => callBridge(undefined, '{"code":4001,"message":"User rejected"}'),
    (err) => err && err.code === 4001 && err.message === 'User rejected'
  );

});

test('D1A-01/02/03: Stage-2 balance sync, fail-closed follow-up swap & EVM approval allowance re-check', async () => {
  await withMockedStorage({}, async () => {
    state.initState();
    const w = state.normalizeWalletRecord({
      id: 'w_d1a_followup',
      mnemonic: TEST_MNEMONIC,
      nearNamedAccount: 'alice.near',
      evmAddress: '0x1111111111111111111111111111111111111111',
      mpcEvmAddress: '0x1111111111111111111111111111111111111111',
      solAddress: 'So11111111111111111111111111111111111111112'
    });
    state.wallets = [w];
    state.activeWalletId = w.id;
    state.lang = 'en';

    const prevDoc = globalThis.document;
    const prevEthers = globalThis.ethers;
    const orig = {
      syncCompat: state.syncWalletCompatBalances,
      ensureKeys: chainContracts.ensureWalletSigningKeysAsync,
      fetchSol: chainContracts.fetchSolanaNativeAndSplBalances,
      fetchEvm: chainContracts.fetchEvmNativeAndErc20Balance,
      estGas: chainContracts.estimateDestDexGasAsync,
      quoteSol: chainContracts.quoteSolanaJupiterSwap,
      execSol: chainContracts.executeSolanaJupiterSwap,
      quoteEvm: chainContracts.quoteEvmDexSwap,
      execEvm: chainContracts.executeEvmDexSwap
    };

    let syncCalls = 0;
    let solCalls = 0;
    let evmCalls = 0;
    globalThis.document = {
      hidden: false,
      documentElement: { lang: 'en' },
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: () => null,
      querySelectorAll: () => [],
      querySelector: () => null
    };
    globalThis.ethers = {};
    state.syncWalletCompatBalances = (wallet) => {
      syncCalls += 1;
      if (typeof orig.syncCompat === 'function') return orig.syncCompat(wallet);
    };
    chainContracts.ensureWalletSigningKeysAsync = async () => {};
    chainContracts.estimateDestDexGasAsync = async () => null;
    chainContracts.quoteSolanaJupiterSwap = async () => { solCalls += 1; return { outAmount: '1' }; };
    chainContracts.executeSolanaJupiterSwap = async () => { solCalls += 1; return { txHash: 'sol_tx' }; };
    chainContracts.quoteEvmDexSwap = async () => { evmCalls += 1; return { ok: true, routeData: {} }; };
    chainContracts.executeEvmDexSwap = async () => { evmCalls += 1; return { txHash: '0xevm' }; };

    try {
      // 1) SOL follow-up swap syncs wallet compat balances when executing with positive arrival
      chainContracts.fetchSolanaNativeAndSplBalances = async () => ({ nativeLamports: '500000000', ataMints: { MintX: true } });
      state.swap.activeOrder = {
        walletId: w.id,
        depositAddress: 'dep_d1a_sync',
        status: 'SUCCESS',
        followUpExecuted: false,
        followUpSolDexSwap: {
          outputMint: 'MintX',
          toSymbol: 'X',
          preSolLamports: '0',
          expectedSolRaw: '500000000',
          gasReserveMode: 'extra',
          reserveSol: 0.01
        }
      };
      await uiController.resumeActiveSwapFollowUp();
      assert.ok(syncCalls >= 1, '131 follow-up must sync wallet compat balances');
      assert.equal(w.nativeBalances.sol, 0.5);
      assert.equal(solCalls, 2);

      // 2) SOL follow-up swap must fail closed when delta <= 0 && expected <= 0 (no quote/exec calls)
      solCalls = 0;
      chainContracts.fetchSolanaNativeAndSplBalances = async () => ({ nativeLamports: '0', ataMints: {} });
      state.swap.activeOrder = {
        walletId: w.id,
        depositAddress: 'dep_d1a_sol_unknown',
        status: 'SUCCESS',
        followUpExecuted: false,
        followUpSolDexSwap: {
          outputMint: 'MintX',
          toSymbol: 'X',
          preSolLamports: null,
          expectedSolRaw: ''
        }
      };
      await uiController.resumeActiveSwapFollowUp();
      assert.equal(solCalls, 0, 'SOL follow-up swap must fail closed when delta <= 0 && expected <= 0');
      assert.equal(state.swap.activeOrder.followUpFailed, true);
      assert.equal(state.swap.activeOrder.followUpExecuted, false);

      // 3) EVM follow-up swap must fail closed when delta <= 0 && expected <= 0 (no quote/exec calls)
      evmCalls = 0;
      chainContracts.fetchEvmNativeAndErc20Balance = async () => ({ nativeRaw: '0' });
      state.swap.activeOrder = {
        walletId: w.id,
        depositAddress: 'dep_d1a_evm_unknown',
        status: 'SUCCESS',
        followUpExecuted: false,
        followUpEvmDexSwap: {
          chainKey: 'base',
          destToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
          toSymbol: 'USDC',
          preNativeWei: null,
          expectedInRaw: ''
        }
      };
      await uiController.resumeActiveSwapFollowUp();
      assert.equal(evmCalls, 0, 'EVM follow-up swap must fail closed when delta <= 0 && expected <= 0');
      assert.equal(state.swap.activeOrder.followUpFailed, true);
      assert.equal(state.swap.activeOrder.followUpExecuted, false);
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
      if (prevEthers === undefined) delete globalThis.ethers;
      else globalThis.ethers = prevEthers;
      state.syncWalletCompatBalances = orig.syncCompat;
      chainContracts.ensureWalletSigningKeysAsync = orig.ensureKeys;
      chainContracts.fetchSolanaNativeAndSplBalances = orig.fetchSol;
      chainContracts.fetchEvmNativeAndErc20Balance = orig.fetchEvm;
      chainContracts.estimateDestDexGasAsync = orig.estGas;
      chainContracts.quoteSolanaJupiterSwap = orig.quoteSol;
      chainContracts.executeSolanaJupiterSwap = orig.execSol;
      chainContracts.quoteEvmDexSwap = orig.quoteEvm;
      chainContracts.executeEvmDexSwap = orig.execEvm;
    }
  });

  // 迁移后 ERC-20 授权复核（Chains 读 allowance + Domain 授权未生效显式报错）的运行时行为
  // 由真实调用测试覆盖，见 test/unit/evm-call.spec.mjs
  // 「授权后 allowance 仍不足 → EVM_APPROVAL_NOT_EFFECTIVE 且不发主调用」。
});

test('D2-01/02: Zero kebab-case SVG presentation attributes across src/app/**/*.jsx', () => {
  const jsxFiles = walkFiles(path.join(ROOT_DIR, 'src/app'), '.jsx');
  assert.ok(jsxFiles.length > 0, 'Expected JSX files under src/app');
  const kebabAttrs = [
    'stop-color=',
    'stop-opacity=',
    'stroke-width=',
    'stroke-linecap=',
    'stroke-linejoin=',
    'fill-opacity=',
    'fill-rule=',
    'clip-rule=',
    'text-anchor='
  ];
  for (const file of jsxFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT_DIR, file);
    for (const attr of kebabAttrs) {
      assert.equal(content.includes(attr), false, `${rel} must not contain kebab-case SVG attribute ${attr}`);
    }
  }
});

test('D3-01..04: No dead api.kitwallet.app calls and OpenOcean disabled by default', () => {
  // F4：src/parts 已删除，改为扫描当前全部源码层（app/domain/chains/infra + 经典脚本）。
  const srcFiles = [
    ...walkFiles(path.join(ROOT_DIR, 'src/app'), '.jsx'),
    ...walkFiles(path.join(ROOT_DIR, 'src/app'), '.js'),
    ...walkFiles(path.join(ROOT_DIR, 'src/app'), '.mjs'),
    ...walkFiles(path.join(ROOT_DIR, 'src/domain'), '.mjs'),
    ...walkFiles(path.join(ROOT_DIR, 'src/chains'), '.mjs'),
    ...walkFiles(path.join(ROOT_DIR, 'src/infra'), '.mjs'),
    path.join(ROOT_DIR, 'src/dapp-browser.js')
  ];
  assert.ok(srcFiles.length > 0, 'expected source files to scan');
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      content.includes('api.kitwallet.app'),
      false,
      `${path.relative(ROOT_DIR, file)} must not reference dead api.kitwallet.app`
    );
  }

  // 链配置已迁入 Chains 注册表（src/chains/evm/registry.mjs，旧分片只留 lazy 代理）：
  // 直接读真实数据断言 OpenOcean 默认关闭，不再靠读源码文本找 "openOcean: null"。
  const registry = require('../src/chains/evm/registry.mjs');
  const entries = Object.entries(registry.EVM_CHAINS);
  assert.ok(entries.length > 0, 'EVM chain registry must expose chain configs');
  for (const [key, cfg] of entries) {
    assert.ok(
      cfg.openOcean === null || cfg.openOcean === undefined,
      `OpenOcean must be disabled by default (null) for ${key}, got: ${String(cfg.openOcean)}`
    );
  }
});

// 不变量：style.css 在 Node 无渲染引擎可执行，扫描即目标（#app-root 撑满 + 键盘焦点环）。
test('Wave 3 Live-Fix: #app-root width rule and keyboard-only nav focus ring in style.css', () => {
  const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'style.css'), 'utf8');
  assert.match(cssSrc, /#app-root\s*\{[^}]*width:\s*100%/, 'style.css must define #app-root width: 100%');
  assert.ok(cssSrc.includes('.nav-item:focus:not(:focus-visible)'), 'style.css must suppress non-keyboard nav focus ring');
});
