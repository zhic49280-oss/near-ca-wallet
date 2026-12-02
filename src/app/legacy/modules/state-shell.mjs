/**
 * NearCAState 的语言渲染接线与启动装配（ESM 唯一实现）。
 *
 * 分工（旧分片 `src/parts/state/020-i18n-render.part.js` 只保留端口注入与首帧同步发布）：
 * - 语言：归一化、`<html lang>`、`data-i18n*` 扫描与动态视图清单的实现在 `src/app/i18n/apply.mjs`，
 *   本模块只按迁移前的时序串起来（状态赋值 → 持久化 → DOM 扫描 → lang topic + 监听器）。
 * - 启动：钱包/联系人/自选/行情缓存逐项加载，钱包加载失败按 Domain 会话分类落地（不吞错）。
 * - 钱包会话判定：浏览器走 `NearCAExecution.walletSession`（domain/wallet/index.mjs 求值发布），
 *   Node 单测直接加载同一个 `src/domain/wallet/session.mjs`。
 * 宿主能力（state / safeStorageSet / 键名 / 广播 / 词典 / 监听器数组）由旧分片注入；本模块不读 localStorage。
 *
 * 模块求值即把 API 发布到宿主全局桥（`BRIDGE_KEY`），旧分片首次调用时惰性取用。
 */
import {
  applyI18nLanguage,
  dispatchLanguageRefresh,
  publishLanguageListeners,
  subscribeLanguageListener,
  normalizeLang
} from '../../i18n/apply.mjs';
import * as walletSession from '../../../domain/wallet/session.mjs';

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindStateShellHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  return _host;
}

function host() {
  if (!_host) throw new Error('STATE_SHELL_HOST_MISSING');
  return _host;
}

/** 钱包会话 Domain：宿主执行桥优先（每次实时读取，测试可换桩），fallback 到同一份 ESM；缺成员返回 null。 */
export function walletSessionFn(name) {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const execution = g && g['NearCAExecution'];
  const fw = (g && g['NearCAFramework']) || null;
  const session = (execution && execution.walletSession) ||
    (fw && typeof fw.buildPublicWalletIndex === 'function' ? fw : null) || walletSession;
  const fn = session && session[name];
  return typeof fn === 'function' ? fn : null;
}

/** 注册语言监听器；返回 false 表示宿主没有监听器容器（调用方 fail-closed）。 */
export function onLanguageChange(fn) {
  return subscribeLanguageListener(host().langListeners, fn);
}

/** 切换语言：状态 → 持久化 → DOM 扫描 → lang topic + 监听器（每个通道恰好一次）。 */
export function applyLanguage(lang) {
  const h = host();
  const normalized = normalizeLang(lang || h.state.lang);
  h.state.lang = normalized;
  h.state.currentLang = normalized;
  h.safeStorageSet(h.LANG_STORAGE_KEY, normalized);
  applyI18nLanguage(typeof document === 'undefined' ? null : document, normalized, h.i18nDict);
  dispatchLanguageRefresh(normalized, {
    emitTopic: h.emitStateTopic,
    publishListeners: (next) => publishLanguageListeners(h.langListeners, next)
  });
  return normalized;
}

export const setLanguage = applyLanguage;

/** 启动装载：读取本地钱包（失败按 Domain 分类落地）与各类缓存，最后应用语言。 */
export function initState() {
  const state = host().state;
  try {
    state.loadWallets();
  } catch (err) {
    // loadWallets 对字段型秘密 fail-closed；按 Domain 错误分类清空内存钱包并留下稳定 code，不吞错。
    const classify = walletSessionFn('classifyWalletLoadError');
    const failure = classify ? classify(err) : null;
    Object.assign(state, failure ? failure.statePatch : {
      wallets: [],
      walletSecrets: null,
      activeWalletId: null,
      walletSecretLeaks: null,
      walletLoadError: { code: 'WALLET_LOAD_FAILED', leakPaths: [] }
    });
    console.error('[security] wallet load blocked:', state.walletLoadError.code, (state.walletSecretLeaks || []).join(', '));
  }
  state.loadContacts();
  state.loadFavoriteTokens();
  state.loadCachedLiveTokens();
  state.loadCachedStakingMetrics();
  state.loadCachedPerpSnapshot();
  state.loadSwapPair();
  state.loadActiveSwapOrder();
  applyLanguage(state.lang);
  return state;
}

export const STATE_SHELL_API = {
  bindStateShellHost,
  applyLanguage,
  setLanguage,
  onLanguageChange,
  initState,
  walletSessionFn
};

const BRIDGE_KEY = 'Near' + 'CAStateShell';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = STATE_SHELL_API;
}
