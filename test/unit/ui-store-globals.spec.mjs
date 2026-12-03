// UI 侧读取收口的真实行为测试。
//
// 背景：将 `src/app/{components,views,sheets}` 的读取收口到：
//   - 状态：`src/app/store/useWalletStore.js` 的 `resolveWalletState()`（经框架桥 core-host getState）；
//   - 「浏览器里状态是否就绪」：`isBrowserStateActive()`（11 处 isEn 分支共用的判定）；
//   - 代币注册表：框架桥 `getTokens()`（组件不再 import infra、不再直接读取全局）；
//   - 交易详情弹窗：`src/app/store/tx-detail-actions.mjs` 接线点（组合根注册单例），
//     取代全局 UI 调法，同时消掉「组件 ↔ surface/wallet」的循环依赖。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  isBrowserStateActive,
  resolveWalletState,
  useI18n,
  useLang,
  useWalletState
} from '../../src/app/store/useWalletStore.js';
import {
  clearTxDetailOpener,
  getTxDetailOpener,
  openTxDetailSheet,
  registerTxDetailOpener
} from '../../src/app/store/tx-detail-actions.mjs';
import { getTokens, setCoreHostPorts } from '../../src/app/store/core-host.mjs';
import { clearLegacyHostPorts, registerLegacyHostPorts } from '../../src/app/store/host-ports.mjs';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.mjs';

const GLOBAL_KEYS = ['state', 'window'];

function snapshotGlobals() {
  const saved = new Map();
  for (const key of GLOBAL_KEYS) {
    saved.set(key, key in globalThis ? { had: true, value: globalThis[key] } : { had: false });
  }
  return saved;
}

function restoreGlobals(saved) {
  for (const [key, entry] of saved) {
    if (entry.had) globalThis[key] = entry.value;
    else delete globalThis[key];
  }
}

let savedGlobals = null;

beforeEach(() => {
  savedGlobals = snapshotGlobals();
  for (const key of GLOBAL_KEYS) delete globalThis[key];
  setCoreHostPorts(null);
  clearLegacyHostPorts();
  clearTxDetailOpener();
});

afterEach(() => {
  restoreGlobals(savedGlobals);
  setCoreHostPorts(null);
  clearLegacyHostPorts();
  clearTxDetailOpener();
});

describe('UI 状态读取收口（useWalletStore 经框架桥）', () => {
  it('无状态宿主时返回 null（Node / 尚未启动的页面）', () => {
    expect(resolveWalletState()).toBe(null);
  });

  it('宿主发布的 state 对象按引用取回（不复制、不兜底造对象）', () => {
    const fakeState = { lang: 'en', t: (zh, en) => en, wallets: [] };
    setCoreHostPorts({ state: fakeState });
    expect(resolveWalletState()).toBe(fakeState);

    // 广播/主题以外的写入不能被快照化：改字段后立刻可见
    fakeState.lang = 'zh';
    expect(resolveWalletState().lang).toBe('zh');
  });

  it('旧别名 `state` 与 `platform.state` 端口仍在框架桥的解析顺序里', () => {
    const aliased = { lang: 'zh' };
    globalThis.state = aliased;
    expect(resolveWalletState()).toBe(aliased);

    delete globalThis.state;
    const ported = { lang: 'en' };
    registerLegacyHostPorts({ 'platform.state': ported });
    expect(resolveWalletState()).toBe(ported);
  });

  it('useWalletState / useLang / useI18n 仍是同一套导出（组件订阅入口未变）', () => {
    expect(typeof useWalletState).toBe('function');
    expect(typeof useLang).toBe('function');
    expect(typeof useI18n).toBe('function');
  });
});

describe('isBrowserStateActive：11 处 isEn 分支共用的浏览器判定', () => {
  it('Node/SSR（没有 window）恒为 false —— 组件继续用显式 isEn prop', () => {
    globalThis.state = { lang: 'en' };
    expect(isBrowserStateActive()).toBe(false);
  });

  it('浏览器（window === globalThis）且状态已发布 → true', () => {
    globalThis.state = { lang: 'en' };
    globalThis.window = globalThis;
    expect(isBrowserStateActive()).toBe(true);
  });

  it('有 window 但没有状态桥 → false（迁移前是同一个短路）', () => {
    globalThis.window = globalThis;
    expect(isBrowserStateActive()).toBe(false);
  });
});

describe('代币注册表：组件改走框架桥，不依赖宿主全局也不直接 import infra', () => {
  it('无全局注册表时 getTokens() 返回 null，组件按旧逻辑回落到 {}', () => {
    expect(getTokens()).toBe(null);
  });

  it('注册表本体（桥背后的数据源）能解析链元信息与图标', () => {
    const meta = TOKEN_REGISTRY.getChainMeta('near');
    expect(meta && meta.key).toBe('near');
    expect(meta.shortName).toBe('NEAR');

    const resolved = TOKEN_REGISTRY.resolveTokenIcon({ symbol: 'NEAR', blockchain: 'near' });
    expect(typeof resolved).toBe('object');
    expect(Boolean(resolved.primaryUrl || resolved.fallbackUrl || resolved.isPearlSvg)).toBe(true);
    expect(TOKEN_REGISTRY.resolveTokenIcon({ symbol: 'PRL', blockchain: 'near' }).isPearlSvg).toBe(true);
    expect(TOKEN_REGISTRY.getAllCoreTokens().length).toBeGreaterThan(0);
  });

  it('宿主注入注册表后 getTokens() 返回同一引用（桥不复制）', () => {
    setCoreHostPorts({ tokens: TOKEN_REGISTRY });
    expect(getTokens()).toBe(TOKEN_REGISTRY);

    setCoreHostPorts(null);
    registerLegacyHostPorts({ 'platform.tokens': TOKEN_REGISTRY });
    expect(getTokens()).toBe(TOKEN_REGISTRY);
  });
});

describe('交易详情弹窗接线点（tx-detail-actions.mjs）', () => {
  it('未注册时调用是 no-op：返回 undefined，不抛错', () => {
    expect(getTxDetailOpener()).toBe(null);
    expect(openTxDetailSheet({ id: 'tx1' })).toBeUndefined();
  });

  it('注册后按引用透传，含默认回退 sheet id 与显式 backSheetId', () => {
    const calls = [];
    const opener = (item, back) => { calls.push([item, back]); return 'opened'; };
    expect(registerTxDetailOpener(opener)).toBe(opener);
    expect(getTxDetailOpener()).toBe(opener);
    expect(openTxDetailSheet({ id: 'tx1' })).toBe('opened');
    expect(openTxDetailSheet({ id: 'tx2' }, 'sheet-other')).toBe('opened');
    expect(calls).toEqual([[{ id: 'tx1' }, 'sheet-token-detail'], [{ id: 'tx2' }, 'sheet-other']]);
  });

  it('传非函数等于清除注册（不留下半残状态）', () => {
    registerTxDetailOpener(() => 'x');
    registerTxDetailOpener('not-a-function');
    expect(getTxDetailOpener()).toBe(null);
    expect(openTxDetailSheet({ id: 'tx1' })).toBeUndefined();
  });
});

describe('组合根接线：main.jsx 把 wallet-host 的同一份实现注册给面板', () => {
  it('import main.jsx 之后，接线点持有 wallet-host.openTxDetailSheet 的同一引用', async () => {
    const surface = await import('../../src/app/store/wallet-host.mjs');
    await import('../../src/app/main.jsx');
    expect(typeof surface.openTxDetailSheet).toBe('function');
    expect(getTxDetailOpener()).toBe(surface.openTxDetailSheet);
  });
});

describe('组件模块：不依赖旧全局即可直接加载（具名 import 生效）', () => {
  it('TokenIconBadge 可直接加载', async () => {
    const mod = await import('../../src/app/components/TokenIconBadge.jsx');
    expect(typeof mod.TokenIconBadge).toBe('function');
  });

  it('SwapHistoryPanel 可直接加载，不反向 import surface', async () => {
    const mod = await import('../../src/app/components/SwapHistoryPanel.jsx');
    expect(typeof mod.SwapHistoryPanel).toBe('function');
  });
});
