// state/020 的语言/启动装配下沉为 src/app/store/state-shell.mjs 的真实行为测试。
//
// 覆盖：
// 1) 未注入宿主时 fail-closed（STATE_SHELL_HOST_MISSING），绝不静默返回假语言/假状态；
// 2) applyLanguage：状态赋值 → 持久化 → data-i18n* 扫描 → lang topic + listener 每通道恰好一次；
// 3) initState：按顺序加载钱包/联系人/缓存并应用语言；钱包加载失败按 Domain 分类落地，不吞错；
// 4) walletSessionFn 直接取 Domain ESM（src/domain/wallet/session.mjs），不读旧全局；
// 5) 旧分片在无 require / 无宿主桥的 vm 沙箱里保留最小同步兜底：切语言仍写 lang、仍广播，不抛错。
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { readSurfaceSource } from './surface-source.mjs';
import { fileURLToPath } from 'node:url';

import * as shell from '../../src/app/store/state-shell.mjs';
import { I18N_DICT } from '../../src/app/i18n/dict.mjs';
import * as stateCore from '../../src/app/store/state-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

function fakeI18nDoc() {
  const node = (attrs, text = '') => {
    const map = { ...attrs };
    return {
      textContent: text,
      childElementCount: 0,
      getAttribute: (name) => (Object.prototype.hasOwnProperty.call(map, name) ? map[name] : null),
      hasAttribute: (name) => Object.prototype.hasOwnProperty.call(map, name),
      setAttribute: (name, value) => { map[name] = String(value); }
    };
  };
  const textEl = node({ 'data-i18n': 'nav.wallet' }, '资产');
  return {
    textEl,
    doc: {
      documentElement: { lang: '' },
      querySelectorAll: (selector) => (selector === '[data-i18n]' ? [textEl] : [])
    }
  };
}

function makeHost(overrides = {}) {
  const state = { lang: 'zh', currentLang: 'zh' };
  const written = [];
  const topics = [];
  const listeners = [];
  const host = {
    state,
    i18nDict: { zh: I18N_DICT.zh, en: I18N_DICT.en },
    LANG_STORAGE_KEY: 'near_ca_lang_v1',
    langListeners: listeners,
    safeStorageSet: (key, value) => { written.push([key, value]); return true; },
    emitStateTopic: (topic) => { topics.push(topic); },
    ...overrides
  };
  return { host, state, written, topics, listeners };
}

afterEach(() => {
  shell.bindStateShellHost(null);
  delete globalThis.document;
});

describe('state-shell：未注入宿主时 fail-closed', () => {
  it('applyLanguage / initState / onLanguageChange 抛 STATE_SHELL_HOST_MISSING，而不是返回假值', () => {
    expect(() => shell.applyLanguage('en')).toThrow('STATE_SHELL_HOST_MISSING');
    expect(() => shell.initState()).toThrow('STATE_SHELL_HOST_MISSING');
    expect(() => shell.onLanguageChange(() => {})).toThrow('STATE_SHELL_HOST_MISSING');
  });
});

describe('state-shell：语言切换逐通道分发', () => {
  it('applyLanguage 归一化、写状态/持久化、扫描 data-i18n，topic 与 listener 各一次', () => {
    const { host, state, written, topics, listeners } = makeHost();
    const { doc, textEl } = fakeI18nDoc();
    globalThis.document = doc;
    const listener = vi.fn();
    shell.bindStateShellHost(host);

    expect(shell.onLanguageChange(listener)).toBe(true);
    expect(shell.applyLanguage('en-US')).toBe('en');

    expect(state.lang).toBe('en');
    expect(state.currentLang).toBe('en');
    expect(written).toEqual([['near_ca_lang_v1', 'en']]);
    expect(textEl.textContent).toBe(I18N_DICT.en['nav.wallet']);
    expect(doc.documentElement.lang).toBe('en');
    expect(topics).toEqual(['lang']);
    expect(listener.mock.calls).toEqual([['en']]);
  });

  it('同一监听器重复注册只保留一份，切回中文仍只有一次回调', () => {
    const { host, listeners } = makeHost();
    const listener = vi.fn();
    shell.bindStateShellHost(host);
    expect(shell.onLanguageChange(listener)).toBe(true);
    expect(shell.onLanguageChange(listener)).toBe(false);
    expect(listeners).toHaveLength(1);

    shell.setLanguage('zh-CN');
    expect(listener.mock.calls).toEqual([['zh']]);
  });
});

describe('state-shell：启动装配与错误分类', () => {
  it('initState 依次加载钱包/联系人/自选/缓存，最后应用语言并返回 state', () => {
    const calls = [];
    const state = { lang: 'en', currentLang: 'zh' };
    ['loadWallets', 'loadContacts', 'loadFavoriteTokens', 'loadCachedLiveTokens', 'loadCachedStakingMetrics',
      'loadCachedPerpSnapshot', 'loadSwapPair', 'loadActiveSwapOrder'].forEach((name) => {
      state[name] = () => { calls.push(name); };
    });
    shell.bindStateShellHost(makeHost({ state, safeStorageSet: () => true, emitStateTopic: () => {} }).host);

    expect(shell.initState()).toBe(state);
    expect(calls).toEqual(['loadWallets', 'loadContacts', 'loadFavoriteTokens', 'loadCachedLiveTokens',
      'loadCachedStakingMetrics', 'loadCachedPerpSnapshot', 'loadSwapPair', 'loadActiveSwapOrder']);
    expect(state.lang).toBe('en');
    expect(state.currentLang).toBe('en');
  });

  it('loadWallets 抛错时按 Domain 分类落空钱包并保留稳定 code（不吞错）', () => {
    const state = { lang: 'zh', currentLang: 'zh', wallets: [{ id: 'stale' }], walletSecrets: { leak: 1 } };
    ['loadContacts', 'loadFavoriteTokens', 'loadCachedLiveTokens', 'loadCachedStakingMetrics',
      'loadCachedPerpSnapshot', 'loadSwapPair', 'loadActiveSwapOrder'].forEach((name) => { state[name] = () => {}; });
    state.loadWallets = () => { const err = new Error('blocked'); err.code = 'WALLET_LEGACY_SECRETS_BLOCKED'; err.leakPaths = ['mnemonic']; throw err; };
    const errors = [];
    const originalError = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      shell.bindStateShellHost(makeHost({ state, safeStorageSet: () => true, emitStateTopic: () => {} }).host);
      expect(() => shell.initState()).not.toThrow();
    } finally {
      console.error = originalError;
    }
    expect(state.wallets).toEqual([]);
    expect(state.walletSecrets).toBeNull();
    expect(state.activeWalletId).toBeNull();
    expect(state.walletLoadError.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(state.walletSecretLeaks).toEqual(['mnemonic']);
    expect(errors.some((line) => line.includes('WALLET_LEGACY_SECRETS_BLOCKED'))).toBe(true);
  });
});

describe('state-shell：walletSessionFn 直接取 Domain ESM（不读旧全局）', () => {
  it('classifyWalletLoadError 走 domain/wallet/session.mjs（已知答案：未知 code 归一为 LOAD_FAILED）', () => {
    const classify = shell.walletSessionFn('classifyWalletLoadError');
    expect(typeof classify).toBe('function');
    expect(classify({ code: 'NOPE' }).statePatch.walletLoadError.code).toBe('WALLET_LOAD_FAILED');
    expect(classify({ code: 'WALLET_LEGACY_SECRETS_BLOCKED' }).statePatch.walletLoadError.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(shell.walletSessionFn('doesNotExist')).toBeNull();
  });

  it('注入毒化 NearCAExecution / NearCAFramework 也不影响解析（证明模块自身不读宿主全局）', () => {
    const prevExecution = globalThis.NearCAExecution;
    const prevFramework = globalThis.NearCAFramework;
    globalThis.NearCAExecution = { walletSession: { classifyWalletLoadError: () => ({ statePatch: { poisoned: true } }) } };
    globalThis.NearCAFramework = { buildPublicWalletIndex: () => ({ poisoned: true }) };
    try {
      const classify = shell.walletSessionFn('classifyWalletLoadError');
      expect(classify({ code: 'NOPE' }).statePatch.walletLoadError.code).toBe('WALLET_LOAD_FAILED');
      expect(shell.walletSessionFn('buildPublicWalletIndex')).toBeTypeOf('function');
    } finally {
      if (prevExecution === undefined) delete globalThis.NearCAExecution; else globalThis.NearCAExecution = prevExecution;
      if (prevFramework === undefined) delete globalThis.NearCAFramework; else globalThis.NearCAFramework = prevFramework;
    }
  });

  it('宿主注入的 Domain 门面优先于内置 ESM（迁移期端口；缺成员仍返回 null）', () => {
    const stub = {
      classifyWalletLoadError: () => ({ statePatch: { walletLoadError: { code: 'INJECTED_BY_HOST' } } })
    };
    let reads = 0;
    shell.bindStateShellHost({ getWalletSession: () => { reads += 1; return stub; } });
    const classify = shell.walletSessionFn('classifyWalletLoadError');
    expect(classify({})).toEqual({ statePatch: { walletLoadError: { code: 'INJECTED_BY_HOST' } } });
    expect(shell.walletSessionFn('doesNotExist')).toBeNull();
    expect(reads).toBe(2); // 每次调用实时解析，不在绑定时刻快照
    shell.bindStateShellHost(null);
    expect(shell.walletSessionFn('classifyWalletLoadError')({ code: 'NOPE' }).statePatch.walletLoadError.code).toBe('WALLET_LOAD_FAILED');
  });

  it('getWalletSession 抛错 / 返回 null 时回落内置 ESM（不抛给调用方）', () => {
    shell.bindStateShellHost({ getWalletSession: () => { throw new Error('bridge down'); } });
    expect(shell.walletSessionFn('classifyWalletLoadError')({ code: 'NOPE' }).statePatch.walletLoadError.code).toBe('WALLET_LOAD_FAILED');
    shell.bindStateShellHost({ getWalletSession: () => null });
    expect(typeof shell.walletSessionFn('buildPublicWalletIndex')).toBe('function');
  });
});

describe('旧分片同步兜底：无 require / 无 shell 桥的 vm 沙箱', () => {
  it('setLanguage 仍更新状态、写盘并广播 lang，不抛错', () => {
    // F4：state 三片已并入 src/app/legacy/surface/state.mjs，去掉生成的 import/export 后逐字执行。
    const combined = readSurfaceSource('state');
    const storageMap = new Map();
    const topics = [];
    const sandbox = {
      console, setTimeout, clearTimeout,
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k)
      }
    };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    sandbox.NearCAStateCore = stateCore.STATE_CORE_BRIDGE;
    const prevFramework = globalThis.NearCAFramework;
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => topics.push(topic) };
    try {
      vm.runInNewContext(combined, sandbox);
      const st = sandbox.NearCAState;
      expect(() => st.setLanguage('en')).not.toThrow();
      expect(st.lang).toBe('en');
      expect(st.currentLang).toBe('en');
      expect(storageMap.get('near_ca_lang_v1')).toBe('en');
      expect(topics).toEqual(['lang']);
      expect(() => st.initState()).not.toThrow();
    } finally {
      if (prevFramework === undefined) delete globalThis.NearCAFramework;
      else globalThis.NearCAFramework = prevFramework;
    }
  });
});
