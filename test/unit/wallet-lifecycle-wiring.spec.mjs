// 接线测试：src/parts/ui-controller/240-lifecycle 的前台恢复闸门必须真的调用 Domain（lifecycle.mjs）。
// 做法：把带 spy 的 Domain 门面注入 globalThis.NearCAExecution.walletLifecycle，再加载真实 src/ui-controller.js，
// 用真实的「后台 → 前台」可见性事件驱动，断言是否继续跑网络/DOM 工作完全由 Domain 判定决定。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// 与浏览器 script 顺序一致
require('../../src/app-bundle.js').crypto;
require('../../src/app-bundle.js').tokens;
require('../../src/app-bundle.js').intents;
require('../../src/app-bundle.js').contracts;
require('../../src/app-bundle.js').limitOrders;
require('../../src/app/legacy/modules/mining-pro.mjs');
require('../../src/app/legacy/surface/hyperliquid.mjs');

const UI_PATH = require.resolve('../../src/app-bundle.js');
const WC_SHEET_ID = 'sheet-walletconnect';

function loadUi(walletLifecycle) {
  delete require.cache[UI_PATH];
  // 产物求值会重新发布 NearCAExecution.* 桥，Domain 桩必须在 require 之后再装（模块按调用期解析）。
  const ui = require('../../src/app-bundle.js').ui;
  globalThis.NearCAExecution = Object.assign({}, globalThis.NearCAExecution || {}, { walletLifecycle });
  return ui;
}

function fakeState(over = {}) {
  const st = {
    lang: 'zh',
    activeTab: 'wallet',
    activeWalletId: 'w1',
    wallets: [{ id: 'w1' }],
    swap: { activeOrder: null },
    perp: {},
    wc: {},
    vault: null,
    vaultInitialized: false,
    getActiveWallet() {
      return this.wallets[0] || null;
    },
    ...over
  };
  globalThis.NearCAState = st;
  return st;
}

function fakeDocument() {
  const calls = { ids: [], querySelector: 0 };
  globalThis.document = {
    hidden: false,
    documentElement: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
    addEventListener() {},
    getElementById: (id) => {
      calls.ids.push(id);
      return null;
    },
    querySelector: () => {
      calls.querySelector += 1;
      return null;
    },
    querySelectorAll: () => []
  };
  return calls;
}

/** 用真实可见性事件走 010-security → 240-lifecycle 的前台恢复路径。 */
function backgroundThenForeground(ui) {
  ui.handleAppVisibilityChange(true, Date.now());
  const calls = fakeDocument();
  ui.handleAppVisibilityChange(false, Date.now());
  return calls;
}

beforeEach(() => {
  fakeDocument();
  if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: (k) => store.delete(k),
      get length() {
        return store.size;
      },
      key: (i) => Array.from(store.keys())[i] || null
    };
  }
});

describe('前台恢复闸门：Domain 判定决定是否继续', () => {
  it('Domain 判定不恢复 → 不轮询、不进入恢复后的 DOM 流程', () => {
    const decideForegroundResume = vi.fn(() => ({ resume: false, requireReverify: true, reason: 'locked' }));
    const shouldPollSwapOrder = vi.fn(() => ({ poll: true, reason: 'in_flight' }));
    const ui = loadUi({ decideForegroundResume, shouldPollSwapOrder });
    fakeState({ swap: { activeOrder: { depositAddress: '0x1', status: 'PENDING' } } });

    const calls = backgroundThenForeground(ui);

    expect(decideForegroundResume).toHaveBeenCalledTimes(1);
    expect(decideForegroundResume.mock.calls[0][0]).toMatchObject({
      hidden: false,
      capBackgrounded: false,
      locked: false,
      authenticating: false,
      hasActiveWallet: true
    });
    expect(shouldPollSwapOrder).not.toHaveBeenCalled();
    expect(calls.ids).not.toContain(WC_SHEET_ID);
  });

  it('Domain 判定可以恢复 → 继续执行，并把真实订单字段交给 Domain 轮询判定', () => {
    const decideForegroundResume = vi.fn(() => ({ resume: true, requireReverify: false, reason: 'ok' }));
    const planWalletSwitchCleanup = vi.fn(() => ({ switched: false, blockResume: false, clear: [], reason: 'ok' }));
    const shouldPollSwapOrder = vi.fn(() => ({ poll: true, reason: 'in_flight' }));
    const ui = loadUi({ decideForegroundResume, planWalletSwitchCleanup, shouldPollSwapOrder });
    fakeState({ swap: { activeOrder: { depositAddress: '0xdeposit', status: 'PENDING', followUpFailed: false } } });

    const calls = backgroundThenForeground(ui);

    expect(planWalletSwitchCleanup).toHaveBeenCalledWith({
      previousWalletId: '',
      nextWalletId: 'w1',
      hasVault: false,
      vaultUnlocked: false
    });
    expect(shouldPollSwapOrder).toHaveBeenCalledWith(
      expect.objectContaining({ depositAddress: '0xdeposit', status: 'PENDING', followUpFailed: false })
    );
    // 继续执行后才会读 WC 面板（证明真的走完了恢复流程）
    expect(calls.ids).toContain(WC_SHEET_ID);
  });

  it('钱包上下文切换且 vault 未解锁 → Domain 阻塞恢复，不进入恢复流程', () => {
    const decideForegroundResume = vi.fn(() => ({ resume: true, requireReverify: false, reason: 'ok' }));
    const planWalletSwitchCleanup = vi.fn(() => ({
      switched: true,
      requireReverify: true,
      blockResume: true,
      clear: ['wcPendingDeepLink'],
      reason: 'reverify_required'
    }));
    const ui = loadUi({ decideForegroundResume, planWalletSwitchCleanup });
    fakeState();

    const calls = backgroundThenForeground(ui);

    expect(planWalletSwitchCleanup).toHaveBeenCalledTimes(1);
    expect(calls.ids).not.toContain(WC_SHEET_ID);
  });

  it('缺 Domain 生命周期模块 → 不恢复（fail-closed），且不抛异常', () => {
    const ui = loadUi({});
    fakeState();

    let calls = null;
    expect(() => {
      calls = backgroundThenForeground(ui);
    }).not.toThrow();
    expect(calls.ids).not.toContain(WC_SHEET_ID);
  });

  it('停留在后台（document.hidden=true）→ 完全不进入恢复流程', () => {
    const decideForegroundResume = vi.fn(() => ({ resume: true, requireReverify: false, reason: 'ok' }));
    const ui = loadUi({ decideForegroundResume });
    fakeState();

    ui.handleAppVisibilityChange(true, Date.now());
    const calls = fakeDocument();
    globalThis.document.hidden = true;
    ui.handleAppVisibilityChange(false, Date.now());

    expect(decideForegroundResume).not.toHaveBeenCalled();
    expect(calls.ids).not.toContain(WC_SHEET_ID);
  });
});
