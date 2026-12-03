/**
 * 钱包 / 联系人 / 自选 / 行情缓存 与 Perp K 线缓存的持久化装配（UI 层唯一实现）。
 */
import { createWalletPublishHandlers } from './state-publish-wallets.mjs';
import { createCachePublishHandlers } from './state-publish-cache.mjs';
import { createPerpsPublishHandlers } from './state-publish-perps.mjs';

export const STATE_PUBLISH_BRIDGE_KEY = '__NEARCA_STATE_PUBLISH__';

/**
 * 装配持久化 API。返回对象的方法直接挂到 `NearCAState` 上，键名与迁移前一一对应。
 */
export function createStatePublish(ports = {}) {
  const state = ports.state;
  if (!state || typeof state !== 'object') throw new Error('STATE_PUBLISH_STATE_REQUIRED');
  const keys = ports.keys || {};
  const storage = typeof ports.storage === 'function' ? ports.storage : () => null;
  const localStore = typeof ports.localStore === 'function' ? ports.localStore : () => null;
  const persistJsonKey = typeof ports.persistJsonKey === 'function' ? ports.persistJsonKey : () => false;
  const safe = ports.safeStorage || {};
  const safeGet = typeof safe.get === 'function' ? safe.get : () => null;
  const safeSet = typeof safe.set === 'function' ? safe.set : () => false;
  const emitStateTopic = typeof ports.emitStateTopic === 'function' ? ports.emitStateTopic : () => {};
  const walletFn = typeof ports.walletSessionFn === 'function' ? ports.walletSessionFn : () => null;
  const getWalletDomain = typeof ports.getWalletDomain === 'function' ? ports.getWalletDomain : () => null;
  const normalizeWalletRecord = typeof ports.normalizeWalletRecord === 'function' ? ports.normalizeWalletRecord : () => null;
  const t = typeof ports.t === 'function' ? ports.t : (zh) => zh;
  const tokenRegistry = typeof ports.tokenRegistry === 'function' ? ports.tokenRegistry : () => null;
  const getContracts = typeof ports.getContracts === 'function' ? ports.getContracts : () => null;
  const getIntents = typeof ports.getIntents === 'function' ? ports.getIntents : () => null;
  const getActiveWallet = typeof ports.getActiveWallet === 'function' ? ports.getActiveWallet : () => null;

  const walletHandlers = createWalletPublishHandlers({
    state, keys, storage, localStore, persistJsonKey, walletFn, getWalletDomain, normalizeWalletRecord
  });
  const cacheHandlers = createCachePublishHandlers({
    state, keys, storage, localStore, persistJsonKey, emitStateTopic, t, tokenRegistry, getContracts, getIntents
  });
  const perpsHandlers = createPerpsPublishHandlers({
    state, keys, safeGet, safeSet, getActiveWallet, getContracts
  });

  return {
    ...walletHandlers,
    ...cacheHandlers,
    ...perpsHandlers
  };
}

const statePublish = Object.freeze({ createStatePublish });
if (typeof globalThis !== 'undefined') {
  globalThis[STATE_PUBLISH_BRIDGE_KEY] = statePublish;
}
export default statePublish;
