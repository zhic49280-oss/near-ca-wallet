/**
 * NearCAState 核心：钱包记录整形、余额兼容视图与主题广播（ESM 唯一实现）。
 */
import {
  STORAGE_TOPIC_MAP,
  hostOf,
  registerTopicNotifier,
  registerDefaultTopicNotifier,
  emitStateTopic,
  setCryptoEngineResolver
} from './state-core-topics.mjs';
import {
  createEmptyNativeBalances,
  syncWalletCompatBalances,
  normalizeErc20Map,
  setWalletErc20Balance,
  getWalletErc20Balance
} from './state-core-balances.mjs';
import {
  normalizeWalletRecord,
  recomputeWalletMpcAddresses
} from './state-core-wallets.mjs';

const BRIDGE_KEY = 'NearCAStateCore';

export {
  STORAGE_TOPIC_MAP,
  registerTopicNotifier,
  registerDefaultTopicNotifier,
  emitStateTopic,
  setCryptoEngineResolver,
  createEmptyNativeBalances,
  syncWalletCompatBalances,
  normalizeErc20Map,
  setWalletErc20Balance,
  getWalletErc20Balance,
  normalizeWalletRecord,
  recomputeWalletMpcAddresses
};

export const STATE_CORE_BRIDGE = Object.freeze({
  KEY: BRIDGE_KEY,
  STORAGE_TOPIC_MAP,
  emitStateTopic,
  setCryptoEngineResolver,
  createEmptyNativeBalances,
  syncWalletCompatBalances,
  normalizeErc20Map,
  setWalletErc20Balance,
  getWalletErc20Balance,
  normalizeWalletRecord,
  recomputeWalletMpcAddresses
});

export function publishStateCoreBridge(host) {
  const target = host || hostOf();
  if (target) target[BRIDGE_KEY] = STATE_CORE_BRIDGE;
  return STATE_CORE_BRIDGE;
}

publishStateCoreBridge();
