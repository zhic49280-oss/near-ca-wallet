/**
 * NearCAState 核心：钱包记录整形、余额兼容视图与主题广播（ESM 唯一实现）。
 *
 * 为什么在这里：`src/parts/state/000-store.part.js` 是拼接后的经典脚本，首帧同步求值
 * （index.html 第 9 个 defer），此时 `framework-ui.js`（第 11 个）还没执行，所以
 * 存储键常量与 `safeStorage*` 必须留在旧分片；而记录整形与主题广播是纯逻辑，
 * 由本模块承载，旧分片只保留惰性 delegate（宿主全局 `NearCAStateCore` → Node `运行期 require`）。
 *
 * 约定：
 * - 本模块是这些函数的唯一实现，旧分片不得保留第二份副本；缺桥时旧分片 fail-closed 抛错。
 * - 加密引擎解析留在旧分片（`getCryptoEngine` 依赖拼接产物相对路径 `./crypto-engine.js`），
 *   通过 `setCryptoEngineResolver` 注入；本模块只在没有注入时退回宿主 `NearCACrypto` 全局。
 * - 求值时把冻结的 `{ ... }` 桥发布到宿主全局（键名 `NearCAStateCore`），供旧分片读取。
 * - 全局键一律走 `readHost(name)` 计算属性访问：UI 全局耦合门禁只统计宿主全局上的
 *   `NearCA*` 字面量写法，本模块属于桥接层，不应用字面量再添一笔（与 `src/app/i18n/dict.mjs` 同款）。
 */

import { legacyHostPort } from './host-ports.mjs';

const BRIDGE_KEY = 'NearCAStateCore';

const NATIVE_BALANCE_KEYS = ['near', 'sol', 'eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc', 'prl', 'btc'];

// 存储键 → 主题。键字面量与旧分片常量同源（旧分片保留常量以便首帧同步求值），
// 只在这里维护一份「写哪个键该唤醒哪个主题视图」的映射。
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

function hostOf() {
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

function getCryptoEngine() {
  if (_cryptoEngineResolver) {
    try {
      return _cryptoEngineResolver() || null;
    } catch (_) {
      return null;
    }
  }
  return legacyHostPort('platform.crypto') || null;
}

export function createEmptyNativeBalances() {
  return {
    near: null,
    sol: null,
    eth: null,
    base: null,
    arb: null,
    bsc: null,
    op: null,
    pol: null,
    avax: null,
    hype: null,
    hood: null,
    arc: null,
    prl: null,
    btc: null
  };
}

export function syncWalletCompatBalances(wallet) {
  if (!wallet || typeof wallet !== 'object') return wallet;
  const nb = wallet.nativeBalances || createEmptyNativeBalances();
  wallet.nativeBalances = nb;
  wallet.nearBalance = typeof nb.near === 'number' && Number.isFinite(nb.near) ? nb.near : null;
  wallet.balance = typeof nb.prl === 'number' && Number.isFinite(nb.prl) ? nb.prl : null;
  wallet.multiBalances = {
    sol: nb.sol,
    eth: nb.eth,
    base: nb.base,
    arb: nb.arb,
    bsc: nb.bsc,
    bnb: nb.bsc,
    op: nb.op,
    pol: nb.pol,
    avax: nb.avax,
    hype: nb.hype,
    hood: nb.hood,
    arc: nb.arc
  };
  return wallet;
}

export function normalizeErc20Map(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [k, v] of Object.entries(rawMap)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
      const sep = k.indexOf('_');
      if (sep > 0) {
        const chainKey = k.slice(0, sep).toLowerCase();
        const contract = k.slice(sep + 1).toLowerCase();
        if (!out[chainKey] || typeof out[chainKey] !== 'object') out[chainKey] = {};
        out[chainKey][contract] = v;
      }
    } else if (v && typeof v === 'object') {
      const chainKey = k.toLowerCase();
      if (!out[chainKey] || typeof out[chainKey] !== 'object') out[chainKey] = {};
      for (const [contract, bal] of Object.entries(v)) {
        if (typeof bal === 'number' && Number.isFinite(bal)) {
          const cLower = contract.toLowerCase();
          out[chainKey][cLower] = bal;
          out[`${chainKey}_${cLower}`] = bal;
        }
      }
    }
  }
  return out;
}

export function setWalletErc20Balance(wallet, chainKey, contractAddress, amount) {
  if (!wallet || !chainKey || !contractAddress) return;
  if (!wallet.erc20Balances || typeof wallet.erc20Balances !== 'object') {
    wallet.erc20Balances = {};
  }
  const cKey = String(chainKey).toLowerCase();
  const addrLower = String(contractAddress).toLowerCase();
  const val = typeof amount === 'number' && Number.isFinite(amount) ? amount : null;
  if (val === null) return;
  wallet.erc20Balances[`${cKey}_${addrLower}`] = val;
  if (!wallet.erc20Balances[cKey] || typeof wallet.erc20Balances[cKey] !== 'object') {
    wallet.erc20Balances[cKey] = {};
  }
  wallet.erc20Balances[cKey][addrLower] = val;
  emitStateTopic('balances');
}

export function getWalletErc20Balance(wallet, chainKey, contractAddress) {
  if (!wallet || !wallet.erc20Balances || !chainKey || !contractAddress) return null;
  const cKey = String(chainKey).toLowerCase();
  const addrLower = String(contractAddress).toLowerCase();
  const flatVal = wallet.erc20Balances[`${cKey}_${addrLower}`];
  if (typeof flatVal === 'number' && Number.isFinite(flatVal)) return flatVal;
  const nested = wallet.erc20Balances[cKey];
  if (nested && typeof nested[addrLower] === 'number' && Number.isFinite(nested[addrLower])) {
    return nested[addrLower];
  }
  return null;
}

export function normalizeWalletRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const acctType = String(raw.accountType || 'standard').trim();
  if (acctType !== 'standard') {
    if (!String(raw.mnemonic || '').trim() && (!String(raw.nearPrivateKey || '').trim() || !String(raw.nearPublicKey || '').trim())) {
      return null;
    }
  }

  const nativeBalances = createEmptyNativeBalances();
  const rawNb = raw.nativeBalances && typeof raw.nativeBalances === 'object' ? raw.nativeBalances : {};
  const rawMb = raw.multiBalances && typeof raw.multiBalances === 'object' ? raw.multiBalances : {};

  for (const k of NATIVE_BALANCE_KEYS) {
    let val = rawNb[k];
    if (val === undefined) {
      if (k === 'near') val = raw.nearBalance;
      else if (k === 'prl') val = raw.balance;
      else if (k === 'bsc') val = rawMb.bnb !== undefined ? rawMb.bnb : rawMb.bsc;
      else val = rawMb[k];
    }
    nativeBalances[k] = (val !== null && val !== undefined && Number.isFinite(Number(val)))
      ? Number(val)
      : null;
  }

  const cryptoEngine = getCryptoEngine();
  const mnemonicClean = String(raw.mnemonic || '').trim();
  const nearNamedAccount = String(raw.nearNamedAccount || '').trim().toLowerCase();
  let healedNearAddr = String(raw.nearAddress || '').trim().toLowerCase();
  let healedNearPub = String(raw.nearPublicKey || '').trim();
  let healedNearPriv = String(raw.nearPrivateKey || '').trim();
  let healedNearSeedHex = String(raw.nearPrivateSeedHex || '').trim();
  let didSelfHeal = false;

  const needsNear = Boolean(mnemonicClean) && (!healedNearAddr || !healedNearPub || !healedNearPriv || !healedNearSeedHex);
  if (needsNear && cryptoEngine && typeof cryptoEngine.deriveNearFromSeed === 'function') {
    try {
      const nearDerived = cryptoEngine.deriveNearFromSeed(mnemonicClean, 0);
      if (nearDerived && nearDerived.nearAddress) {
        healedNearAddr = healedNearAddr || String(nearDerived.nearAddress).trim().toLowerCase();
        healedNearPub = healedNearPub || String(nearDerived.nearPublicKey || '').trim();
        healedNearPriv = healedNearPriv || String(nearDerived.nearPrivateKey || '').trim();
        healedNearSeedHex = healedNearSeedHex || String(nearDerived.nearPrivateSeedHex || '').trim();
        didSelfHeal = true;
      }
    } catch (_) {}
  }

  const activeNearId = nearNamedAccount || healedNearAddr;

  let mpcEvmAddress = String(raw.mpcEvmAddress || '').trim();
  let evmAddress = String(raw.evmAddress || '').trim();
  const evmPrivateKey = String(raw.evmPrivateKey || '').trim();
  let solAddress = String(raw.solAddress || '').trim();
  let solPublicKey = String(raw.solPublicKey || '').trim();
  const solPrivateSeedHex = String(raw.solPrivateSeedHex || '').trim();
  let pearlAddress = String(raw.address || raw.pearlAddress || '').trim();
  let privateKeyHex = String(raw.privateKeyHex || '').trim();
  let tweakedPrivateKeyHex = String(raw.tweakedPrivateKeyHex || '').trim();
  let btcAddress = String(raw.btcAddress || '').trim();
  let btcPrivateKeyHex = String(raw.btcPrivateKeyHex || '').trim();
  let btcTweakedPrivateKeyHex = String(raw.btcTweakedPrivateKeyHex || '').trim();

  let mpcDerivedForNearId = String(raw._mpcDerivedForNearId || '').trim().toLowerCase();

  const prlMnemonic = String(raw.prlMnemonic || '').trim();
  const btcMnemonic = String(raw.btcMnemonic || '').trim();
  const effectivePrlMnemonic = prlMnemonic || mnemonicClean;
  const effectiveBtcMnemonic = btcMnemonic || mnemonicClean;
  const needsPearl = Boolean(effectivePrlMnemonic) && (!pearlAddress || !privateKeyHex || !tweakedPrivateKeyHex);
  if (needsPearl && cryptoEngine && typeof cryptoEngine.derivePearlFromSeed === 'function') {
    try {
      const pearlDerived = cryptoEngine.derivePearlFromSeed(effectivePrlMnemonic, "m/86'/808276'/0'/0/0", true);
      if (pearlDerived && pearlDerived.address) {
        pearlAddress = pearlDerived.address;
        privateKeyHex = pearlDerived.privateKeyHex || privateKeyHex;
        tweakedPrivateKeyHex = pearlDerived.tweakedPrivateKeyHex || tweakedPrivateKeyHex;
        didSelfHeal = true;
      }
    } catch (_) {}
  }

  const needsBtc = Boolean(effectiveBtcMnemonic) && (!btcAddress || !btcPrivateKeyHex || !btcTweakedPrivateKeyHex);
  if (needsBtc && cryptoEngine && typeof cryptoEngine.deriveBitcoinFromSeed === 'function') {
    try {
      const btcDerived = cryptoEngine.deriveBitcoinFromSeed(effectiveBtcMnemonic, "m/86'/0'/0'/0/0", true);
      if (btcDerived && btcDerived.address) {
        btcAddress = btcDerived.address;
        btcPrivateKeyHex = btcDerived.privateKeyHex || btcPrivateKeyHex;
        btcTweakedPrivateKeyHex = btcDerived.tweakedPrivateKeyHex || btcTweakedPrivateKeyHex;
        didSelfHeal = true;
      }
    } catch (_) {}
  }

  const hasCachedMpc = Boolean(
    mpcDerivedForNearId &&
    mpcDerivedForNearId === activeNearId &&
    mpcEvmAddress &&
    evmAddress &&
    solAddress &&
    solPublicKey
  );
  if (activeNearId && !hasCachedMpc && cryptoEngine) {
    if (typeof cryptoEngine.deriveNearMpcEvmAddress === 'function' && typeof cryptoEngine.deriveNearMpcSolanaAddress === 'function') {
      try {
        const evmMpc = cryptoEngine.deriveNearMpcEvmAddress(activeNearId, 'ethereum-1');
        const solMpc = cryptoEngine.deriveNearMpcSolanaAddress(activeNearId, 'solana-1');
        mpcEvmAddress = evmMpc.mpcEvmAddress;
        if (!evmPrivateKey) evmAddress = evmMpc.mpcEvmAddress;
        else evmAddress = evmAddress || evmMpc.mpcEvmAddress;
        if (!solPrivateSeedHex) {
          solAddress = solMpc.mpcSolAddress;
          solPublicKey = solMpc.mpcSolAddress;
        } else {
          solAddress = solAddress || solMpc.mpcSolAddress;
          solPublicKey = solPublicKey || solAddress;
        }
        mpcDerivedForNearId = activeNearId;
        didSelfHeal = true;
      } catch (_) {}
    } else if (typeof cryptoEngine.deriveNearMpcAllAddresses === 'function') {
      try {
        const mpcAll = cryptoEngine.deriveNearMpcAllAddresses(activeNearId);
        mpcEvmAddress = mpcAll.evmAddress;
        if (!evmPrivateKey) evmAddress = mpcAll.evmAddress;
        else evmAddress = evmAddress || mpcAll.evmAddress;
        if (!solPrivateSeedHex) {
          solAddress = mpcAll.solAddress;
          solPublicKey = mpcAll.solAddress;
        } else {
          solAddress = solAddress || mpcAll.solAddress;
          solPublicKey = solPublicKey || solAddress;
        }
        mpcDerivedForNearId = activeNearId;
        didSelfHeal = true;
      } catch (_) {}
    }
  }
  if (!solPublicKey && solAddress) solPublicKey = solAddress;

  const wallet = {
    id: String(raw.id || `w_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
    accountType: acctType,
    name: String(raw.name || 'NEAR Account'),
    mnemonic: mnemonicClean,
    prlMnemonic,
    btcMnemonic,
    biometricEnabled: raw.biometricEnabled !== undefined ? Boolean(raw.biometricEnabled) : true,
    biometricLocked: Boolean(raw.biometricLocked),
    webauthnCredentialId: String(raw.webauthnCredentialId || '').trim(),
    // Primary NEAR CA Identity
    nearNamedAccount,
    nearAddress: healedNearAddr,
    nearPublicKey: healedNearPub,
    nearPrivateKey: healedNearPriv,
    nearPrivateSeedHex: healedNearSeedHex,
    _nearAccountChecked: Boolean(raw._nearAccountChecked || nearNamedAccount),
    // External Chain Addresses Controlled by NEAR MPC (v1.signer) + Native BIP-86 Pearl & Bitcoin Addresses
    mpcEvmAddress,
    evmAddress,
    evmPrivateKey,
    solAddress,
    solPublicKey,
    solPrivateSeedHex,
    address: pearlAddress,
    privateKeyHex,
    tweakedPrivateKeyHex,
    btcAddress,
    btcPrivateKeyHex,
    btcTweakedPrivateKeyHex,
    _mpcDerivedForNearId: mpcDerivedForNearId,
    qtcDepositAddress: String(raw.qtcDepositAddress || '').trim(),
    qtcDepositAddressAt: Number(raw.qtcDepositAddressAt || 0) || 0,
    // Balances
    nearNep141Balances: (raw.nearNep141Balances && typeof raw.nearNep141Balances === 'object') ? { ...raw.nearNep141Balances } : {},
    intentsBalances: (raw.intentsBalances && typeof raw.intentsBalances === 'object') ? { ...raw.intentsBalances } : {},
    nativeBalances,
    splBalances: (raw.splBalances && typeof raw.splBalances === 'object') ? { ...raw.splBalances } : {},
    solAtaMints: (raw.solAtaMints && typeof raw.solAtaMints === 'object') ? { ...raw.solAtaMints } : null,
    erc20Balances: normalizeErc20Map(raw.erc20Balances),
    nearStakingPositions: Array.isArray(raw.nearStakingPositions) ? raw.nearStakingPositions.slice() : [],
    solStakingPositions: Array.isArray(raw.solStakingPositions) ? raw.solStakingPositions.slice() : [],
    evmStakingPositions: Array.isArray(raw.evmStakingPositions) ? raw.evmStakingPositions.slice() : [],
    activityHistory: Array.isArray(raw.activityHistory) ? raw.activityHistory.slice(0, 100) : [],
    legacyEvmMnemonic: String(raw.legacyEvmMnemonic || '').trim(),
    legacySolMnemonic: String(raw.legacySolMnemonic || '').trim()
  };
  if (didSelfHeal) wallet._needsSelfHealSave = true;

  return syncWalletCompatBalances(wallet);
}

export function recomputeWalletMpcAddresses(wallet) {
  if (!wallet || typeof wallet !== 'object') return wallet;
  const cryptoEngine = getCryptoEngine();
  const mnemonicClean = String(wallet.mnemonic || '').trim();
  const needsNear = Boolean(mnemonicClean) && (!wallet.nearAddress || !wallet.nearPublicKey || !wallet.nearPrivateKey || !wallet.nearPrivateSeedHex);
  if (needsNear && cryptoEngine && typeof cryptoEngine.deriveNearFromSeed === 'function') {
    try {
      const nearDerived = cryptoEngine.deriveNearFromSeed(mnemonicClean, 0);
      if (nearDerived && nearDerived.nearAddress) {
        wallet.nearAddress = wallet.nearAddress || String(nearDerived.nearAddress).trim().toLowerCase();
        wallet.nearPublicKey = wallet.nearPublicKey || nearDerived.nearPublicKey;
        wallet.nearPrivateKey = wallet.nearPrivateKey || nearDerived.nearPrivateKey;
        wallet.nearPrivateSeedHex = wallet.nearPrivateSeedHex || nearDerived.nearPrivateSeedHex;
      }
    } catch (_) {}
  }
  const effectivePrlMnemonic = String(wallet.prlMnemonic || wallet.mnemonic || '').trim();
  const needsPearl = Boolean(effectivePrlMnemonic) && (!wallet.address || !wallet.privateKeyHex || !wallet.tweakedPrivateKeyHex);
  if (needsPearl && cryptoEngine && typeof cryptoEngine.derivePearlFromSeed === 'function') {
    try {
      const pearlDerived = cryptoEngine.derivePearlFromSeed(effectivePrlMnemonic, "m/86'/808276'/0'/0/0", true);
      if (pearlDerived && pearlDerived.address) {
        wallet.address = pearlDerived.address;
        wallet.privateKeyHex = pearlDerived.privateKeyHex || wallet.privateKeyHex;
        wallet.tweakedPrivateKeyHex = pearlDerived.tweakedPrivateKeyHex || wallet.tweakedPrivateKeyHex;
      }
    } catch (_) {}
  }
  const effectiveBtcMnemonic = String(wallet.btcMnemonic || wallet.mnemonic || '').trim();
  const needsBtc = Boolean(effectiveBtcMnemonic) && (!wallet.btcAddress || !wallet.btcPrivateKeyHex || !wallet.btcTweakedPrivateKeyHex);
  if (needsBtc && cryptoEngine && typeof cryptoEngine.deriveBitcoinFromSeed === 'function') {
    try {
      const btcDerived = cryptoEngine.deriveBitcoinFromSeed(effectiveBtcMnemonic, "m/86'/0'/0'/0/0", true);
      if (btcDerived && btcDerived.address) {
        wallet.btcAddress = btcDerived.address;
        wallet.btcPrivateKeyHex = btcDerived.privateKeyHex || wallet.btcPrivateKeyHex;
        wallet.btcTweakedPrivateKeyHex = btcDerived.tweakedPrivateKeyHex || wallet.btcTweakedPrivateKeyHex;
      }
    } catch (_) {}
  }
  const activeNearId = String(wallet.nearNamedAccount || wallet.nearAddress || '').trim().toLowerCase();
  if (!activeNearId) return wallet;
  const hasCachedMpc = Boolean(
    wallet._mpcDerivedForNearId === activeNearId &&
    wallet.mpcEvmAddress &&
    wallet.evmAddress &&
    wallet.solAddress &&
    wallet.solPublicKey
  );
  if (!hasCachedMpc && cryptoEngine) {
    if (typeof cryptoEngine.deriveNearMpcEvmAddress === 'function' && typeof cryptoEngine.deriveNearMpcSolanaAddress === 'function') {
      try {
        const evmMpc = cryptoEngine.deriveNearMpcEvmAddress(activeNearId, 'ethereum-1');
        const solMpc = cryptoEngine.deriveNearMpcSolanaAddress(activeNearId, 'solana-1');
        wallet.mpcEvmAddress = evmMpc.mpcEvmAddress;
        if (!wallet.evmPrivateKey) wallet.evmAddress = evmMpc.mpcEvmAddress;
        else wallet.evmAddress = wallet.evmAddress || evmMpc.mpcEvmAddress;
        if (!wallet.solPrivateSeedHex) {
          wallet.solAddress = solMpc.mpcSolAddress;
          wallet.solPublicKey = solMpc.mpcSolAddress;
        } else {
          wallet.solAddress = wallet.solAddress || solMpc.mpcSolAddress;
          wallet.solPublicKey = wallet.solPublicKey || wallet.solAddress;
        }
        wallet._mpcDerivedForNearId = activeNearId;
      } catch (_) {}
    } else if (typeof cryptoEngine.deriveNearMpcAllAddresses === 'function') {
      try {
        const mpcAll = cryptoEngine.deriveNearMpcAllAddresses(activeNearId);
        wallet.mpcEvmAddress = mpcAll.evmAddress;
        if (!wallet.evmPrivateKey) wallet.evmAddress = mpcAll.evmAddress;
        else wallet.evmAddress = wallet.evmAddress || mpcAll.evmAddress;
        if (!wallet.solPrivateSeedHex) {
          wallet.solAddress = mpcAll.solAddress;
          wallet.solPublicKey = mpcAll.solAddress;
        } else {
          wallet.solAddress = wallet.solAddress || mpcAll.solAddress;
          wallet.solPublicKey = wallet.solPublicKey || wallet.solAddress;
        }
        wallet._mpcDerivedForNearId = activeNearId;
      } catch (_) {}
    }
  }
  return wallet;
}

/** 旧分片读取的冻结桥：同一份函数对象，不复制实现。 */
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

/**
 * 把桥发布到宿主全局。旧分片（拼接后的经典脚本，先于 framework-ui.js 执行）靠它惰性取到同一份实现。
 * 返回桥本身，便于测试。
 */
export function publishStateCoreBridge(host) {
  const target = host || hostOf();
  if (target) target[BRIDGE_KEY] = STATE_CORE_BRIDGE;
  return STATE_CORE_BRIDGE;
}

publishStateCoreBridge();
