// Internal topic broadcast and crypto-engine resolver helpers for state-core.
import { legacyHostPort } from './host-ports.mjs';

export const STORAGE_TOPIC_MAP = Object.freeze({
  near_ca_wallets_v1: 'wallet',
  near_ca_wallet_public_v1: 'wallet',
  near_ca_contacts_v1: 'contacts',
  near_ca_fav_tokens_v1: 'balances',
  near_ca_live_tokens_v1: 'balances',
  near_ca_staking_metrics_v3: 'earn',
  near_ca_perp_snapshot_v1: 'perp',
  near_ca_swap_pair_v1: 'swap',
  near_ca_active_swap_order_v1: 'swap'
});

export function hostOf() {
  if (typeof window !== 'undefined' && window) return window;
  if (typeof globalThis !== 'undefined' && globalThis) return globalThis;
  return null;
}

function readHost(name) {
  const host = hostOf();
  return host ? host[name] || null : null;
}

let _topicBridgeWarned = false;
let _topicNotifier = null;
let _defaultTopicNotifier = null;

/** 单测用：注册显式主题通知回调（优先于所有端口与默认通道）；传非函数清除。 */
export function registerTopicNotifier(fn) {
  _topicNotifier = typeof fn === 'function' ? fn : null;
  return _topicNotifier;
}

/** 内部接线：由 useWalletStore.js 注册默认主题通知器，避免循环 import。 */
export function registerDefaultTopicNotifier(fn) {
  _defaultTopicNotifier = typeof fn === 'function' ? fn : null;
  return _defaultTopicNotifier;
}

/**
 * 主题广播：优先显式 `registerTopicNotifier(fn)`，其次 `testHooks.notifyFrameworkState` /
 * `testHooks.topics`，再退到 `useWalletStore.notifyFrameworkState` / `__NEARCA_FRAMEWORK_TOPICS__`。
 * 广播失败绝不影响状态写入（异常一律吞掉）。
 */
export function emitStateTopic(topic = '*') {
  try {
    if (_topicNotifier) return _topicNotifier(topic);
    const hookNotify = legacyHostPort('testHooks.notifyFrameworkState');
    if (typeof hookNotify === 'function') return hookNotify(topic);
    const hookTopics = legacyHostPort('testHooks.topics');
    if (hookTopics && typeof hookTopics.notify === 'function') return hookTopics.notify(topic);
    if (_defaultTopicNotifier) return _defaultTopicNotifier(topic);
    const legacyBridge = readHost('__NEARCA_FRAMEWORK_TOPICS__');
    if (legacyBridge && typeof legacyBridge.notify === 'function') return legacyBridge.notify(topic);
    if (!_topicBridgeWarned) {
      _topicBridgeWarned = true;
      console.warn('[state] topic notify bridge unavailable (topic=' + topic + ')');
    }
  } catch (_) {}
}

let _cryptoEngineResolver = null;

/**
 * 注入唯一的加密引擎解析实现。
 * 幂等；传非函数等于清除注入（退回 `platform.crypto` 端口）。
 */
export function setCryptoEngineResolver(resolver) {
  _cryptoEngineResolver = typeof resolver === 'function' ? resolver : null;
}

export function getCryptoEngine() {
  if (_cryptoEngineResolver) {
    try {
      return _cryptoEngineResolver() || null;
    } catch (_) {
      return null;
    }
  }
  return legacyHostPort('platform.crypto') || null;
}
