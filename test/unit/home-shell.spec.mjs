// 真实行为测试：首页 Hero 视图模型 / Preact HomePanel 端口（迁移自 legacy/modules/home-shell.mjs）。
// 调用真实模块与真实 HomePanel.applyHomePanel（DOM 桩只提供节点，不伪造数据）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildHomeHeroVm, createHomeShell } from '../../src/app/store/home-shell.mjs';

function makeEl(id) {
  const classes = new Set();
  return {
    id,
    textContent: '',
    classList: {
      add: (...n) => n.forEach((x) => classes.add(x)),
      remove: (...n) => n.forEach((x) => classes.delete(x)),
      toggle: (n, force) => {
        const on = force === undefined ? !classes.has(n) : Boolean(force);
        if (on) classes.add(n); else classes.delete(n);
        return on;
      },
      contains: (n) => classes.has(n)
    }
  };
}

let nodes;

beforeEach(() => {
  nodes = new Map();
  const el = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeEl(id));
    return nodes.get(id);
  };
  for (const id of ['hero-total-usd', 'hero-near-id', 'btn-hero-register-near', 'header-wc-dot', 'hub-wc-count-badge']) el(id);
  globalThis.document = { getElementById: (id) => nodes.get(id) || null };
});

afterEach(() => {
  delete globalThis.document;
  vi.restoreAllMocks();
});

describe('home-shell · buildHomeHeroVm（纯视图模型，缺值不造假）', () => {
  it('有 .near 名称时不缩短地址、隐藏注册按钮', () => {
    const shorten = vi.fn((a) => `SHORT:${a}`);
    const vm = buildHomeHeroVm(
      { nearNamedAccount: 'alice.near', nearAddress: '0xabc' },
      { shortenAddr: shorten, wcSessions: [{ topic: 'a' }] }
    );
    expect(vm).toEqual({ heroIdText: 'alice.near', registerVisible: false, wcConnected: true, wcCount: 1 });
    expect(shorten).not.toHaveBeenCalled();
  });

  it('无 .near 名称时用 shortenAddr(nearAddress, 10, 8) 并显示注册按钮', () => {
    const calls = [];
    const vm = buildHomeHeroVm(
      { nearNamedAccount: '', nearAddress: '0xdeadbeefcafe' },
      { shortenAddr: (a, head, tail) => { calls.push([a, head, tail]); return '0xdead...cafe'; }, wcSessions: [] }
    );
    expect(vm.heroIdText).toBe('0xdead...cafe');
    expect(vm.registerVisible).toBe(true);
    expect(vm.wcConnected).toBe(false);
    expect(vm.wcCount).toBe(0);
    expect(calls).toEqual([['0xdeadbeefcafe', 10, 8]]);
  });

  it('无钱包返回 null（不产生假地址）', () => {
    expect(buildHomeHeroVm(null)).toBeNull();
    expect(buildHomeHeroVm(undefined)).toBeNull();
  });

  it('wcSessions 非数组按 0 处理', () => {
    expect(buildHomeHeroVm({ nearNamedAccount: 'x.near' }, { wcSessions: null })).toMatchObject({ wcConnected: false, wcCount: 0 });
  });
});

describe('home-shell · createHomeShell 与真实 HomePanel 端口', () => {
  function makeShell(overrides = {}) {
    const deps = {
      getState: () => ({
        getActiveWallet: () => ({ nearNamedAccount: '', nearAddress: '0xfeedface' }),
        wc: { client: { getActiveSessions: () => ({ t1: {}, t2: {} }) } }
      }),
      t: (zh, en) => en || zh,
      shortenAddr: (a, head, tail) => `SHORT(${head}/${tail}):${a}`,
      getActiveWalletWcSessions: null,
      renderUnifiedAssetList: () => { deps.assetRenders = (deps.assetRenders || 0) + 1; },
      copyText: (text, label) => { deps.copied = { text, label }; },
      openNearAccountSheet: () => { deps.openedNearSheet = true; },
      switchTab: (tab) => { deps.switchedTab = tab; },
      ...overrides
    };
    return { shell: createHomeShell(deps), deps };
  }

  it('renderHeaderAndHero 推送真实账户/连接数到 Hero 节点', () => {
    const { shell } = makeShell();
    shell.renderHeaderAndHero();
    expect(nodes.get('hero-near-id').textContent).toBe('SHORT(10/8):0xfeedface');
    expect(nodes.get('btn-hero-register-near').classList.contains('hidden')).toBe(false);
    expect(nodes.get('header-wc-dot').classList.contains('connected')).toBe(true);
    expect(nodes.get('hub-wc-count-badge').textContent).toBe('2');
    expect(nodes.get('hub-wc-count-badge').classList.contains('hidden')).toBe(false);
  });

  it('无注入 WC 访问器时回退读 state.wc.client 会话', () => {
    const { shell } = makeShell({ getActiveWalletWcSessions: null });
    shell.renderHeaderAndHero();
    expect(nodes.get('hub-wc-count-badge').textContent).toBe('2');
  });

  it('无钱包时不写任何 Hero 数据（保持 --）', () => {
    const { shell } = makeShell({ getState: () => ({ getActiveWallet: () => null }) });
    shell.renderHeaderAndHero();
    expect(nodes.get('hero-near-id').textContent).toBe('');
    expect(nodes.get('hero-total-usd').textContent).toBe('');
  });

  it('renderHomePortfolioUsd 只写总额，缺 DOM 时如实返回 false', () => {
    const { shell } = makeShell();
    expect(shell.renderHomePortfolioUsd('$1,234.56')).toBe(true);
    expect(nodes.get('hero-total-usd').textContent).toBe('$1,234.56');
    delete globalThis.document;
    expect(shell.renderHomePortfolioUsd('$9')).toBe(false);
  });

  it('renderWalletView 先刷 Hero 再刷资产列表（顺序固定）', () => {
    const order = [];
    const deps = {
      getState: () => ({ getActiveWallet: () => ({ nearAddress: '0xnear' }), wc: {} }),
      t: (zh, en) => en || zh,
      shortenAddr: (a) => { order.push('hero'); return String(a); },
      renderUnifiedAssetList: () => { order.push('list'); }
    };
    createHomeShell(deps).renderWalletView();
    expect(order).toEqual(['hero', 'list']);
  });

  it('copyActiveNearId 走注入的 copyText 与双语标签；无 copyText 时静默返回', () => {
    const { shell, deps } = makeShell();
    shell.copyActiveNearId();
    expect(deps.copied).toEqual({ text: '0xfeedface', label: 'NEAR Account' });
    const noCopy = makeShell({ copyText: null });
    expect(() => noCopy.shell.copyActiveNearId()).not.toThrow();
  });

  it('jumpToNearDomainManager / focusMpcInspector 走注入端口', () => {
    const { shell, deps } = makeShell();
    shell.jumpToNearDomainManager();
    shell.focusMpcInspector();
    expect(deps.openedNearSheet).toBe(true);
    expect(deps.switchedTab).toBe('hub');
  });

  it('未注入宿主时显式报错，不静默返回假值', () => {
    const shell = createHomeShell(null);
    expect(() => shell.renderWalletView()).toThrow('HOME_SHELL_HOST_MISSING');
    expect(() => shell.renderHeaderAndHero()).toThrow('HOME_SHELL_HOST_MISSING');
  });
});
