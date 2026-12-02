/**
 * NearCAState 的语言渲染接线与启动装配（唯一实现，README 见 docs/FEATURES_SPEC.md）。
 *
 * 分工：
 * - 语言：归一化、`<html lang>`、`data-i18n*` 扫描与动态视图清单的实现在 `src/app/i18n/apply.mjs`，
 *   本模块只按迁移前的时序串起来（状态赋值 → 持久化 → DOM 扫描 → lang topic + 监听器）。
 * - 启动：钱包/联系人/自选/行情缓存逐项加载，钱包加载失败按 Domain 会话分类落地（不吞错）。
 * - 钱包会话判定：直接 import `src/domain/wallet/session.mjs`（与浏览器 `NearCAExecution.walletSession`
 *   是同一份实现），不再经宿主全局兜底。
 *
 * 宿主能力（state / safeStorageSet / 存储键 / 广播 / 词典 / 监听器数组）由调用方注入；本模块不读
 * localStorage、不碰 DOM 之外的状态存储。
 */
import {
  applyI18nLanguage,
  dispatchLanguageRefresh,
  publishLanguageListeners,
  subscribeLanguageListener,
  normalizeLang
} from '../i18n/apply.mjs';
import * as walletSession from '../../domain/wallet/session.mjs';

let _host = null;

/** 注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindStateShellHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  return _host;
}

function host() {
  if (!_host) throw new Error('STATE_SHELL_HOST_MISSING');
  return _host;
}

/**
 * 钱包会话 Domain 能力；缺成员返回 null（调用方 fail-closed，不静默降级成假结果）。
 *
 * 迁移期端口：宿主（`src/app/legacy/surface/state.mjs`）可注入 `getWalletSession()`，每次调用实时取浏览器
 * Domain 门面（`NearCAExecution.walletSession`，与 `session.mjs` 是同一份实现）；取不到时用本模块 import 的 ESM。
 * 本模块自身不读宿主上的 NearCA* 全局（门禁脚本按字面量统计，注释里也不要写点号形式）。
 */
function resolveWalletSession() {
  const getter = _host && _host.getWalletSession;
  if (typeof getter === 'function') {
    try {
      const injected = getter();
      if (injected) return injected;
    } catch (_) {}
  }
  return walletSession;
}

export function walletSessionFn(name) {
  const session = resolveWalletSession();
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
