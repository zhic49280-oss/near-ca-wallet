import { useState, useEffect } from 'preact/hooks';
// 框架桥：活跃状态对象的唯一读取入口（计算属性读宿主，UI 不再直接摸全局）。
import { getState } from './core-host.mjs';
import { legacyHostPort } from './host-ports.mjs';

// i18n 词典的 ESM 唯一副本（src/app/i18n/dict.mjs）在求值时把 { dict, t } 发布到宿主桥，
// 供拼接后的旧分片 010-i18n-dict 惰性读取。这条 import 是词典进入 framework-ui.js 的唯一入口。
import '../i18n/dict.mjs';
// NearCAState 记录整形/余额视图/主题派发的 ESM 唯一副本（src/app/store/state-core.mjs）在求值时
// 把桥发布到宿主全局（键名 NearCAStateCore），同时这里注册默认主题通知器，避免循环 import。
import { registerDefaultTopicNotifier } from './state-core.mjs';
// 钱包/缓存持久化装配的唯一实现（src/app/store/state-publish.mjs）在求值时发布 __NEARCA_STATE_PUBLISH__，
// 供拼接后的旧分片 020-i18n-render 惰性取用；同样是 side-effect import。
import './state-publish.mjs';

const _pendingTopics = new Set();
let _flushScheduled = false;
const _notifyStats = { dispatched: 0, lastTopic: null, topics: Object.create(null) };

function scheduleMicrotask(fn) {
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(fn);
  } else {
    Promise.resolve().then(fn);
  }
}

function flushFrameworkNotifications() {
  _flushScheduled = false;
  if (_pendingTopics.size === 0) return;
  const topics = Array.from(_pendingTopics);
  _pendingTopics.clear();
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      const primaryTopic = topics.length === 1 ? topics[0] : (topics.includes('*') ? '*' : topics[0]);
      window.dispatchEvent(new CustomEvent('nexus:state-updated', {
        detail: { topic: primaryTopic, topics }
      }));
    } catch (_) {}
  }
}

/**
 * 当前活跃钱包状态对象：唯一读取入口是框架桥 `getState()`。
 * 本模块与 Preact 组件都不再直接访问宿主全局；无状态（Node / 未启动）时返回 null。
 */
export function resolveWalletState() {
  return getState() || null;
}

/**
 * 浏览器里状态桥是否已就绪。
 * 等价于迁移前的「存在 window 且状态桥已发布」判定：
 * 浏览器里 window === globalThis，Node/SSR（无 window）恒为 false，组件因此继续用显式 prop。
 */
export function isBrowserStateActive() {
  return typeof window !== 'undefined' && Boolean(resolveWalletState());
}

/**
 * Topic-scoped reactive bridge to the active wallet state for Preact components.
 * Only triggers re-renders when a matching topic (or '*') is notified.
 */
export function useWalletState(topics = ['*']) {
  const getSt = () => resolveWalletState();
  const [, setTick] = useState(0);
  const topicKey = Array.isArray(topics) ? topics.join('|') : String(topics || '*');

  useEffect(() => {
    const st = getSt();
    if (!st) return undefined;
    const topicSet = new Set(topicKey.split('|').filter(Boolean));
    const bump = () => setTick((n) => n + 1);
    const onStateEvt = (e) => {
      const detail = (e && e.detail) || {};
      const evtTopics = Array.isArray(detail.topics) && detail.topics.length > 0
        ? detail.topics
        : [detail.topic || '*'];
      if (topicSet.has('*') || evtTopics.some((tp) => tp === '*' || topicSet.has(tp))) {
        bump();
      }
    };
    const canListen = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
    if (canListen) {
      window.addEventListener('nexus:state-updated', onStateEvt);
    }
    return () => {
      if (canListen && typeof window.removeEventListener === 'function') {
        window.removeEventListener('nexus:state-updated', onStateEvt);
      }
    };
  }, [topicKey]);

  return getSt();
}

/**
 * Coalesces rapid state notifications within the same microtask to prevent render thrashing.
 */
export function notifyFrameworkState(topic = '*') {
  const normalized = String(topic || '*');
  _notifyStats.dispatched += 1;
  _notifyStats.lastTopic = normalized;
  _notifyStats.topics[normalized] = (_notifyStats.topics[normalized] || 0) + 1;
  _pendingTopics.add(normalized);
  if (!_flushScheduled) {
    _flushScheduled = true;
    scheduleMicrotask(flushFrameworkNotifications);
  }
}

if (typeof registerDefaultTopicNotifier === 'function') {
  registerDefaultTopicNotifier(notifyFrameworkState);
}

/**
 * Returns a defensive snapshot of framework topic dispatch stats for diagnostics and E2E verification.
 */
export function getFrameworkNotifyStats() {
  return {
    dispatched: _notifyStats.dispatched,
    lastTopic: _notifyStats.lastTopic,
    topics: { ..._notifyStats.topics }
  };
}

// Publish an independent global topic bridge on module evaluation so legacy state scripts
// reach Preact subscribers even when the Vite IIFE overwrites the global NearCAFramework namespace.
if (typeof globalThis !== 'undefined') {
  globalThis.__NEARCA_FRAMEWORK_TOPICS__ = Object.freeze({
    notify: notifyFrameworkState,
    getStats: getFrameworkNotifyStats
  });
}

/**
 * Reactive language helper hook subscribing to 'lang' updates.
 */
export function useLang() {
  const st = useWalletState(['lang']);
  const lang = st && st.lang === 'en' ? 'en' : 'zh';
  const isEn = lang === 'en';
  const t = (zh, en) => (st && typeof st.t === 'function' ? st.t(zh, en) : (isEn ? en : zh));
  return { lang, isEn, t };
}

/**
 * Reactive i18n dictionary helper hook subscribing to 'lang' updates.
 */
export function useI18n() {
  const { lang, isEn, t } = useLang();
  const tr = (key, fallback = '') => {
    const st = resolveWalletState();
    return (st && st.i18nDict && st.i18nDict[lang] && st.i18nDict[lang][key])
      || (st && st.i18nDict && st.i18nDict.zh && st.i18nDict.zh[key])
      || fallback;
  };
  return { lang, isEn, t, tr };
}

/**
 * Reactive active wallet hook subscribing to 'wallet' and 'balances' updates.
 */
export function useActiveWallet() {
  const st = useWalletState(['wallet', 'balances']);
  if (!st || typeof st.getActiveWallet !== 'function') return null;
  return st.getActiveWallet();
}

const _panelProps = new Map();
const _panelListeners = new Map();
const _registeredSlots = new Set();

/**
 * Registers a declarative PanelSlot ID so imperative mount* callers know it is tree-managed.
 */
export function registerPanelSlot(slotId) {
  if (!slotId) return () => {};
  _registeredSlots.add(slotId);
  return () => {
    _registeredSlots.delete(slotId);
  };
}

/**
 * Returns true when a PanelSlot with the given ID is currently mounted in the single-tree App.
 */
export function isPanelSlotRegistered(slotId) {
  return Boolean(slotId && _registeredSlots.has(slotId));
}

/**
 * Updates props for a specific PanelSlot and synchronously notifies only that slot's subscriber.
 */
export function setPanelProps(slotId, props) {
  const hookSet = legacyHostPort('testHooks.setPanelProps');
  if (typeof hookSet === 'function') hookSet(slotId, props);
  if (!slotId) return;
  const next = props === undefined ? null : props;
  if (next === null) {
    _panelProps.delete(slotId);
  } else {
    _panelProps.set(slotId, next);
  }
  const listeners = _panelListeners.get(slotId);
  if (listeners && listeners.size > 0) {
    listeners.forEach((fn) => {
      try {
        fn(next);
      } catch (_) {}
    });
  }
}

/**
 * Clears props for a specific PanelSlot, reverting it to its empty state.
 */
export function clearPanelProps(slotId) {
  setPanelProps(slotId, null);
}

/**
 * Per-slot reactive hook: registers immediately on render so mountAppRoot() exposes slots synchronously,
 * and subscribes only to updates targeting this specific slotId.
 */
export function usePanelProps(slotId) {
  if (slotId) {
    _registeredSlots.add(slotId);
  }
  const [props, setProps] = useState(() => (slotId && _panelProps.has(slotId) ? _panelProps.get(slotId) : null));

  useEffect(() => {
    if (!slotId) return undefined;
    const unregister = registerPanelSlot(slotId);
    let listeners = _panelListeners.get(slotId);
    if (!listeners) {
      listeners = new Set();
      _panelListeners.set(slotId, listeners);
    }
    const onUpdate = (next) => {
      const normalized = next === undefined ? null : next;
      setProps(() => normalized);
    };
    listeners.add(onUpdate);
    const latest = _panelProps.has(slotId) ? _panelProps.get(slotId) : null;
    setProps((prev) => (prev === latest ? prev : latest));

    return () => {
      listeners.delete(onUpdate);
      if (listeners.size === 0) {
        _panelListeners.delete(slotId);
      }
      unregister();
    };
  }, [slotId]);

  return props ?? null;
}
