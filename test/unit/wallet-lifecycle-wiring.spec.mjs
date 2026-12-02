// 接线测试：security-host -> lifecycle.mjs 的前台恢复闸门必须真的调用 Domain（lifecycle.mjs）。
// 做法：通过 vi.spyOn 监听 src/domain/wallet/lifecycle.mjs，用 installLifecyclePorts / registerLegacyHostPorts 接线，
// 用真实的「后台 → 前台」可见性事件驱动，断言是否继续跑网络/DOM 工作完全由 Domain 判定决定。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WC_SHEET_ID = 'sheet-walletconnect';

async function loadHarness(over = {}, { missingDomain = false } = {}) {
  vi.resetModules();
  if (missingDomain) {
    vi.doMock('../../src/domain/wallet/lifecycle.mjs', async (importOriginal) => {
      const actual = await importOriginal();
      return {
        ...actual,
        decideForegroundResume: undefined,
        planWalletSwitchCleanup: undefined,
        shouldPollSwapOrder: undefined
      };
    });
  } else {
    vi.doUnmock('../../src/domain/wallet/lifecycle.mjs');
  }
  const lifecycleDomain = await import('../../src/domain/wallet/lifecycle.mjs');
  const { state } = await import('../../src/app/store/state-surface.mjs');
  const { clearLegacyHostPorts, registerLegacyHostPorts } = await import('../../src/app/store/host-ports.mjs');
  const lifecycle = await import('../../src/app/store/lifecycle.mjs');
  const securityHost = await import('../../src/app/store/security-host.mjs');

  clearLegacyHostPorts();
  registerLegacyHostPorts({
    handleForegroundResume: lifecycle.handleForegroundResume,
    isAppInBackground: lifecycle.isAppInBackground,
    setCapAppBackgrounded: lifecycle.setCapAppBackgrounded,
    isAppLocked: securityHost.isAppLocked
  });
  lifecycle.installLifecyclePorts({
    isAppLocked: securityHost.isAppLocked,
    getAppLockState: () => securityHost._appLockState,
    refreshActiveSwapOrderStatus: async () => {},
    reconnectWcRelayerIfNeeded: async () => {},
    refreshPerpOrderbookAndCandlesAsync: async () => {},
    refreshPerpDataAsync: async () => {},
    refreshLimitOrdersAsync: async () => {}
  });
  Object.assign(state, {
    lang: 'zh',
    activeTab: 'wallet',
    activeWalletId: 'w1',
    wallets: [{ id: 'w1' }],
    swap: { activeOrder: null },
    perp: {},
    wc: {},
    vault: null,
    vaultInitialized: false,
    ...over
  });
  return { lifecycleDomain, state, securityHost };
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

/** 用真实可见性事件走 security-host → lifecycle 的前台恢复路径。 */
function backgroundThenForeground(securityHost) {
  securityHost.handleAppVisibilityChange(true, Date.now());
  const calls = fakeDocument();
  securityHost.handleAppVisibilityChange(false, Date.now());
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('../../src/domain/wallet/lifecycle.mjs');
});

describe('前台恢复闸门：Domain 判定决定是否继续', () => {
  it('Domain 判定不恢复 → 不轮询、不进入恢复后的 DOM 流程', async () => {
    const { lifecycleDomain, securityHost } = await loadHarness({
      swap: { activeOrder: { depositAddress: '0x1', status: 'PENDING' } }
    });
    const decideForegroundResume = vi.spyOn(lifecycleDomain, 'decideForegroundResume')
      .mockReturnValue({ resume: false, requireReverify: true, reason: 'locked' });
    const shouldPollSwapOrder = vi.spyOn(lifecycleDomain, 'shouldPollSwapOrder')
      .mockReturnValue({ poll: true, reason: 'in_flight' });

    const calls = backgroundThenForeground(securityHost);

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

  it('Domain 判定可以恢复 → 继续执行，并把真实订单字段交给 Domain 轮询判定', async () => {
    const { lifecycleDomain, securityHost } = await loadHarness({
      swap: { activeOrder: { depositAddress: '0xdeposit', status: 'PENDING', followUpFailed: false } }
    });
    vi.spyOn(lifecycleDomain, 'decideForegroundResume')
      .mockReturnValue({ resume: true, requireReverify: false, reason: 'ok' });
    const planWalletSwitchCleanup = vi.spyOn(lifecycleDomain, 'planWalletSwitchCleanup')
      .mockReturnValue({ switched: false, blockResume: false, clear: [], reason: 'ok' });
    const shouldPollSwapOrder = vi.spyOn(lifecycleDomain, 'shouldPollSwapOrder')
      .mockReturnValue({ poll: true, reason: 'in_flight' });

    const calls = backgroundThenForeground(securityHost);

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

  it('钱包上下文切换且 vault 未解锁 → Domain 阻塞恢复，不进入恢复流程', async () => {
    const { lifecycleDomain, securityHost } = await loadHarness();
    vi.spyOn(lifecycleDomain, 'decideForegroundResume')
      .mockReturnValue({ resume: true, requireReverify: false, reason: 'ok' });
    const planWalletSwitchCleanup = vi.spyOn(lifecycleDomain, 'planWalletSwitchCleanup')
      .mockReturnValue({
        switched: true,
        requireReverify: true,
        blockResume: true,
        clear: ['wcPendingDeepLink'],
        reason: 'reverify_required'
      });

    const calls = backgroundThenForeground(securityHost);

    expect(planWalletSwitchCleanup).toHaveBeenCalledTimes(1);
    expect(calls.ids).not.toContain(WC_SHEET_ID);
  });

  it('缺 Domain 生命周期模块 → 不恢复（fail-closed），且不抛异常', async () => {
    const { securityHost } = await loadHarness({}, { missingDomain: true });

    let calls = null;
    expect(() => {
      calls = backgroundThenForeground(securityHost);
    }).not.toThrow();
    expect(calls.ids).not.toContain(WC_SHEET_ID);
  });

  it('停留在后台（document.hidden=true）→ 完全不进入恢复流程', async () => {
    const { lifecycleDomain, securityHost } = await loadHarness();
    const decideForegroundResume = vi.spyOn(lifecycleDomain, 'decideForegroundResume')
      .mockReturnValue({ resume: true, requireReverify: false, reason: 'ok' });

    securityHost.handleAppVisibilityChange(true, Date.now());
    const calls = fakeDocument();
    globalThis.document.hidden = true;
    securityHost.handleAppVisibilityChange(false, Date.now());

    expect(decideForegroundResume).not.toHaveBeenCalled();
    expect(calls.ids).not.toContain(WC_SHEET_ID);
  });
});
