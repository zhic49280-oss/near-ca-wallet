// state/000-store（492 行）下沉 src/app/store/state-core.mjs 的真实行为测试（Node，无浏览器）。
//
// 覆盖：
// 1) 导出键集合与迁移前逐项相等（真实对象比对：加载拼接产物 src/state.js 后读 Object.keys）；
// 2) 钱包整形函数输入/输出与迁移前逐例相等（空记录全量形状、MPC 地址重算两支、ERC-20 同步、原生余额结构）；
// 3) 旧分片只做惰性 delegate：宿主桥缺失成员时 fail-closed 抛错，不留第二份实现；
// 4) emitStateTopic 三路降级：NearCAFramework → NearCAStateTopics.notify（含旧键别名）→ 只 warn 一次；
// 5) STORAGE_TOPIC_MAP 写键唤醒主题（真实 saveFavoriteTokens 写盘 + 桥 spy）。
//
// 前置：先 npm run build（本测试读生成产物 src/state.js，与旧分片拼接结果一致）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as stateCore from '../../src/app/store/state-core.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.resolve(HERE, '../../src/app-bundle.js');

/** 迁移前 src/state.js 的导出键（75 项，逐字冻结；键集合只允许在此同步，不允许悄悄增删）。 */
const EXPECTED_STATE_EXPORT_KEYS = [
  'CONTACTS_STORAGE_KEY', 'DEFAULT_FAVORITE_TOKEN_IDS', 'FAV_TOKENS_STORAGE_KEY', 'LEGACY_WALLETS_STORAGE_KEY',
  'LIVE_TOKENS_STORAGE_KEY', 'PERP_CANDLES_STORAGE_KEY', 'PERP_SNAPSHOT_STORAGE_KEY', 'STAKING_METRICS_STORAGE_KEY',
  'WALLETS_STORAGE_KEY', 'activeTab', 'activeWalletId', 'applyLanguage', 'applyVaultSecrets', 'clearSavedSwapOrder',
  'contacts', 'createEmptyNativeBalances', 'currentLang', 'dynamicSolTokens', 'emitStateTopic', 'expandedSymbol',
  'favoriteTokenIds', 'flushPerpCandleDisk', 'getActiveWallet', 'getCachedPerpCandles', 'getWalletErc20Balance',
  'i18nDict', 'initState', 'lang', 'limit', 'liveTokens', 'loadActiveSwapOrder', 'loadCachedLiveTokens',
  'loadCachedPerpSnapshot', 'loadCachedStakingMetrics', 'loadContacts', 'loadFavoriteTokens', 'loadSwapPair',
  'loadWallets', 'mergePerpCandles', 'mining', 'normalizeWalletRecord', 'onLanguageChange', 'pendingMnemonic', 'perp',
  'pricesUpdatedAt', 'putCachedPerpCandles', 'receive', 'recomputeWalletMpcAddresses', 'saveActiveSwapOrder',
  'saveCachedLiveTokens', 'saveCachedPerpSnapshot', 'saveCachedStakingMetrics', 'saveContacts', 'saveFavoriteTokens',
  'saveSwapPair', 'saveWallets', 'saveWalletsDebounced', 'send', 'setLanguage', 'setWalletErc20Balance',
  'showDustAssets', 'staking', 'stripVaultSecrets', 'swap', 'syncWalletCompatBalances', 't', 'toggleFavoriteTokenId',
  'txModal', 'vault', 'vaultInitialized', 'walletLoadError', 'walletSecretLeaks', 'walletSecrets', 'wallets', 'wc'
];

const NATIVE_KEYS = ['near', 'sol', 'eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc', 'prl', 'btc'];

function loadFreshState() {
  const resolved = require.resolve(STATE_PATH);
  // 重新求值产物会重新发布 NearCAStateCore / NearCACrypto / NearCAFramework：
  // 用例注入的宿主桩必须在 require 之后装回（state 分片按调用期解析这些全局）。
  const coreBefore = globalThis.NearCAStateCore;
  const cryptoBefore = globalThis.NearCACrypto;
  const frameworkBefore = globalThis.NearCAFramework;
  delete require.cache[resolved];
  const st = require(STATE_PATH).state;
  if (coreBefore) globalThis.NearCAStateCore = coreBefore;
  if (cryptoBefore) globalThis.NearCACrypto = cryptoBefore;
  if (frameworkBefore) globalThis.NearCAFramework = frameworkBefore; else delete globalThis.NearCAFramework;
  return st;
}

function fakeEngine() {
  return {
    calls: { near: 0, pearl: 0, btc: 0, mpcPair: 0, mpcAll: 0 },
    deriveNearFromSeed(mnemonic, idx) {
      this.calls.near += 1;
      return { nearAddress: `near-${mnemonic.slice(0, 5)}`, nearPublicKey: `pub-${idx}`, nearPrivateKey: `priv-${idx}`, nearPrivateSeedHex: `seed-${idx}` };
    },
    derivePearlFromSeed(mnemonic) {
      this.calls.pearl += 1;
      return { address: `prl-${mnemonic.length}`, privateKeyHex: 'prlpk', tweakedPrivateKeyHex: 'prltweak' };
    },
    deriveBitcoinFromSeed(mnemonic) {
      this.calls.btc += 1;
      return { address: `btc-${mnemonic.length}`, privateKeyHex: 'btcpk', tweakedPrivateKeyHex: 'btctweak' };
    },
    deriveNearMpcEvmAddress(nearId, chain) {
      this.calls.mpcPair += 1;
      return { mpcEvmAddress: `0xmpc-${nearId}-${chain}` };
    },
    deriveNearMpcSolanaAddress(nearId, chain) {
      this.calls.mpcPair += 1;
      return { mpcSolAddress: `solmpc-${nearId}-${chain}` };
    }
  };
}

function allOnlyEngine() {
  const base = fakeEngine();
  return Object.assign(base, {
    calls: base.calls,
    deriveNearMpcAllAddresses(nearId) {
      base.calls.mpcAll += 1;
      return { evmAddress: `0xall-${nearId}`, solAddress: `solall-${nearId}` };
    },
    deriveNearMpcEvmAddress: undefined,
    deriveNearMpcSolanaAddress: undefined
  });
}

const withIdMasked = (record) => Object.assign({}, record, { id: record.id.replace(/^w_\d+_[a-z0-9]+$/, 'w_<generated>') });

afterEach(() => {
  // 每个用例后恢复真实宿主桥（fail-closed 用例会临时替换 globalThis.NearCAStateCore）。
  globalThis.NearCAStateCore = stateCore.STATE_CORE_BRIDGE;
  delete globalThis.NearCACrypto;
  delete globalThis.NearCAFramework;
  delete globalThis.NearCAStateTopics;
  delete globalThis.__NEARCA_FRAMEWORK_TOPICS__;
  delete globalThis.localStorage;
});

describe('state/000-store 下沉 · 导出面与单一实现', () => {
  it('导出键集合与迁移前逐项相等（75 项，真实对象比对）', () => {
    const state = loadFreshState();
    // 000-core 求值会同步挂上转发版 toUserFriendlyError（浏览器同款动态键），冻结快照只含 state 分片自身导出键。
    const keys = Object.keys(state).filter((k) => k !== 'toUserFriendlyError').sort();
    expect(keys).toEqual(EXPECTED_STATE_EXPORT_KEYS);
    expect(typeof state.toUserFriendlyError).toBe('function');
  });

  it('状态核心桥发布的就是 state-core.mjs 的同一份函数对象（不复制实现）', () => {
    const state = loadFreshState();
    const bridge = globalThis.NearCAStateCore;
    expect(bridge).toBe(stateCore.STATE_CORE_BRIDGE);
    expect(bridge.normalizeWalletRecord).toBe(stateCore.normalizeWalletRecord);
    expect(bridge.recomputeWalletMpcAddresses).toBe(stateCore.recomputeWalletMpcAddresses);
    expect(bridge.emitStateTopic).toBe(stateCore.emitStateTopic);
    // 旧分片导出的是薄 delegate：调用后落到同一份实现，输出与核心一致。
    expect(state.createEmptyNativeBalances()).toEqual(stateCore.createEmptyNativeBalances());
    expect(state.syncWalletCompatBalances({ nativeBalances: { near: 1, prl: 2, bsc: 3 } }))
      .toEqual(stateCore.syncWalletCompatBalances({ nativeBalances: { near: 1, prl: 2, bsc: 3 } }));
  });

  it('宿主桥缺成员时数据函数 fail-closed 抛错，不回退到旧分片内置副本', () => {
    globalThis.NearCAStateCore = { KEY: 'NearCAStateCore', setCryptoEngineResolver: () => {} };
    const state = loadFreshState();
    expect(() => state.createEmptyNativeBalances()).toThrow(TypeError);
    expect(() => state.normalizeWalletRecord({ name: 'x' })).toThrow(TypeError);
    expect(() => state.syncWalletCompatBalances({})).toThrow(TypeError);
  });

  it('核心缺桥时广播不抛错（绝不打断状态写入），但必须带主题名告警一次', () => {
    globalThis.NearCAStateCore = { KEY: 'NearCAStateCore', setCryptoEngineResolver: () => {} };
    const state = loadFreshState();
    const warns = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warns.push(args.map(String).join(' '));
    try {
      expect(() => {
        state.emitStateTopic('lang');
        state.emitStateTopic('balances');
      }).not.toThrow();
    } finally {
      console.warn = originalWarn;
    }
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('lang');
    expect(warns[0]).toMatch(/unavailable/);
  });
});

describe('state/000-store 下沉 · 钱包整形逐例等价', () => {
  it('createEmptyNativeBalances 返回 14 个原生链键、全 null、顺序不变', () => {
    const state = loadFreshState();
    expect(Object.keys(state.createEmptyNativeBalances())).toEqual(NATIVE_KEYS);
    expect(Object.values(state.createEmptyNativeBalances()).every((v) => v === null)).toBe(true);
  });

  it('normalizeWalletRecord(null) → null；空对象得到完整默认记录（迁移前逐字段形状）', () => {
    const state = loadFreshState();
    expect(state.normalizeWalletRecord(null)).toBeNull();
    expect(state.normalizeWalletRecord('not-an-object')).toBeNull();
    expect(withIdMasked(state.normalizeWalletRecord({}))).toEqual({
      id: 'w_<generated>',
      accountType: 'standard',
      name: 'NEAR Account',
      mnemonic: '',
      prlMnemonic: '',
      btcMnemonic: '',
      biometricEnabled: true,
      biometricLocked: false,
      webauthnCredentialId: '',
      nearNamedAccount: '',
      nearAddress: '',
      nearPublicKey: '',
      nearPrivateKey: '',
      nearPrivateSeedHex: '',
      _nearAccountChecked: false,
      mpcEvmAddress: '',
      evmAddress: '',
      evmPrivateKey: '',
      solAddress: '',
      solPublicKey: '',
      solPrivateSeedHex: '',
      address: '',
      privateKeyHex: '',
      tweakedPrivateKeyHex: '',
      btcAddress: '',
      btcPrivateKeyHex: '',
      btcTweakedPrivateKeyHex: '',
      _mpcDerivedForNearId: '',
      qtcDepositAddress: '',
      qtcDepositAddressAt: 0,
      nearNep141Balances: {},
      intentsBalances: {},
      nativeBalances: Object.fromEntries(NATIVE_KEYS.map((k) => [k, null])),
      splBalances: {},
      solAtaMints: null,
      erc20Balances: {},
      nearStakingPositions: [],
      solStakingPositions: [],
      evmStakingPositions: [],
      activityHistory: [],
      legacyEvmMnemonic: '',
      legacySolMnemonic: '',
      nearBalance: null,
      balance: null,
      multiBalances: {
        sol: null, eth: null, base: null, arb: null, bsc: null, bnb: null,
        op: null, pol: null, avax: null, hype: null, hood: null, arc: null
      }
    });
  });

  it('非 standard 账户缺助记词且缺完整 NEAR 密钥对 → null；补齐后保留', () => {
    const state = loadFreshState();
    expect(state.normalizeWalletRecord({ accountType: 'mpc' })).toBeNull();
    expect(state.normalizeWalletRecord({ accountType: 'mpc', nearPrivateKey: 'pk' })).toBeNull();
    const kept = state.normalizeWalletRecord({ accountType: 'MPC', nearPrivateKey: ' pk ', nearPublicKey: ' pub ' });
    expect(kept.accountType).toBe('MPC');
    expect(kept.nearPrivateKey).toBe('pk');
    expect(kept.nearPublicKey).toBe('pub');
  });

  it('原生余额整形：字符串/数字混合转 number，非法与缺失落地为 null，bnb 别名回填 bsc', () => {
    const state = loadFreshState();
    const rec = state.normalizeWalletRecord({
      nativeBalances: { near: '12.5', eth: 'bad', prl: 0, bsc: null },
      multiBalances: { sol: 3, bnb: 7, hype: 1.5, arc: '2' }
    });
    // bsc 显式为 null 时按「显式值优先」保留 null（只有键缺失才回填 multiBalances.bnb）
    expect(rec.nativeBalances).toEqual({
      near: 12.5, sol: 3, eth: null, base: null, arb: null, bsc: null,
      op: null, pol: null, avax: null, hype: 1.5, hood: null, arc: 2, prl: 0, btc: null
    });
    expect(rec.nearBalance).toBe(12.5);
    expect(rec.balance).toBe(0);
    expect(rec.multiBalances.bnb).toBeNull();
    expect(rec.multiBalances.arc).toBe(2);

    const bscFromBnb = state.normalizeWalletRecord({ multiBalances: { bnb: 7 } });
    expect(bscFromBnb.nativeBalances.bsc).toBe(7);
    expect(bscFromBnb.multiBalances.bnb).toBe(7);
  });

  it('ERC-20 余额归一：扁平 链_合约 与嵌套表双向展开，非有限数丢弃', () => {
    const state = loadFreshState();
    const rec = state.normalizeWalletRecord({
      erc20Balances: { 'eth_0xAbC': 1.5, SOL: { So111: 2.25, bad: 'x' }, junk: 'nope' }
    });
    expect(rec.erc20Balances).toEqual({
      'eth_0xAbC': 1.5,
      eth: { '0xabc': 1.5 },
      sol: { so111: 2.25 },
      sol_so111: 2.25
    });
    expect(stateCore.normalizeErc20Map(null)).toEqual({});
  });

  it('活动记录只留最近 100 条，余额表做浅拷贝（改原对象不污染钱包）', () => {
    const state = loadFreshState();
    const raw = {
      activityHistory: Array.from({ length: 150 }, (_, i) => ({ i })),
      nearNep141Balances: { 'wrap.near': '1' },
      splBalances: { So111: 1 },
      solAtaMints: { 'mint-1': true },
      nearStakingPositions: [{ a: 1 }]
    };
    const rec = state.normalizeWalletRecord(raw);
    expect(rec.activityHistory).toHaveLength(100);
    expect(rec.activityHistory[99]).toEqual({ i: 99 });
    expect(rec.nearNep141Balances).toEqual({ 'wrap.near': '1' });
    expect(rec.nearNep141Balances).not.toBe(raw.nearNep141Balances);
    expect(rec.nearStakingPositions).not.toBe(raw.nearStakingPositions);
    expect(rec.qtcDepositAddressAt).toBe(0);
  });

  it('MPC 地址重算（双函数支）：无本地 EVM/SOL 私钥时用 MPC 地址，助记词自愈并标记保存', () => {
    const engine = fakeEngine();
    globalThis.NearCACrypto = engine;
    const state = loadFreshState();
    const rec = state.normalizeWalletRecord({ accountType: 'standard', mnemonic: 'candy maple', nearNamedAccount: 'Alice.NEAR' });
    expect(rec.nearNamedAccount).toBe('alice.near');
    expect(rec.nearAddress).toBe('near-candy');
    expect(rec.nearPublicKey).toBe('pub-0');
    expect(rec.mpcEvmAddress).toBe('0xmpc-alice.near-ethereum-1');
    expect(rec.evmAddress).toBe('0xmpc-alice.near-ethereum-1');
    expect(rec.solAddress).toBe('solmpc-alice.near-solana-1');
    expect(rec.solPublicKey).toBe('solmpc-alice.near-solana-1');
    expect(rec._mpcDerivedForNearId).toBe('alice.near');
    expect(rec.address).toBe('prl-11');
    expect(rec.btcAddress).toBe('btc-11');
    expect(rec._needsSelfHealSave).toBe(true);
    expect(engine.calls).toEqual({ near: 1, pearl: 1, btc: 1, mpcPair: 2, mpcAll: 0 });
  });

  it('MPC 地址重算（仅 deriveNearMpcAllAddresses 支）：同样落地，改用合并函数', () => {
    const engine = allOnlyEngine();
    globalThis.NearCACrypto = engine;
    const state = loadFreshState();
    const rec = state.normalizeWalletRecord({ mnemonic: 'candy maple', nearNamedAccount: 'alice.near' });
    expect(rec.mpcEvmAddress).toBe('0xall-alice.near');
    expect(rec.evmAddress).toBe('0xall-alice.near');
    expect(rec.solAddress).toBe('solall-alice.near');
    expect(engine.calls.mpcAll).toBe(1);
    expect(engine.calls.mpcPair).toBe(0);
  });

  it('已有本地 EVM/SOL 私钥时保留自有地址，只补 mpcEvmAddress', () => {
    globalThis.NearCACrypto = fakeEngine();
    const state = loadFreshState();
    const rec = state.normalizeWalletRecord({
      mnemonic: 'candy maple', nearNamedAccount: 'bob.near',
      evmAddress: '0xmine', evmPrivateKey: 'pk', solAddress: 'solmine', solPrivateSeedHex: 'seedhex'
    });
    expect(rec.evmAddress).toBe('0xmine');
    expect(rec.mpcEvmAddress).toBe('0xmpc-bob.near-ethereum-1');
    expect(rec.solAddress).toBe('solmine');
    expect(rec.solPublicKey).toBe('solmine');
  });

  it('recomputeWalletMpcAddresses：缓存命中不重算；无身份标识时原样返回', () => {
    const engine = fakeEngine();
    globalThis.NearCACrypto = engine;
    const state = loadFreshState();

    const cached = state.recomputeWalletMpcAddresses({
      nearAddress: 'alice.near', nearPublicKey: 'p', nearPrivateKey: 'k', nearPrivateSeedHex: 's',
      mnemonic: 'candy maple',
      _mpcDerivedForNearId: 'alice.near',
      mpcEvmAddress: '0xcached', evmAddress: '0xcached', solAddress: 'solcached', solPublicKey: 'solcached'
    });
    expect(cached.mpcEvmAddress).toBe('0xcached');
    expect(engine.calls.mpcPair).toBe(0);

    const identityless = { nearAddress: '', nearPublicKey: 'p', nearPrivateKey: 'k', nearPrivateSeedHex: 's', mnemonic: '' };
    const same = state.recomputeWalletMpcAddresses(identityless);
    expect(same).toBe(identityless);
    expect(same.mpcEvmAddress).toBeUndefined();
  });

  it('recomputeWalletMpcAddresses：solPublicKey 缺失时回填 solAddress（自有 SOL 私钥分支）', () => {
    globalThis.NearCACrypto = fakeEngine();
    const state = loadFreshState();
    const wallet = state.recomputeWalletMpcAddresses({
      nearAddress: 'dave.near', nearPublicKey: 'p', nearPrivateKey: 'k', nearPrivateSeedHex: 's',
      solAddress: 'solmine', solPrivateSeedHex: 's', solPublicKey: '', mnemonic: ''
    });
    expect(wallet.solAddress).toBe('solmine');
    expect(wallet.solPublicKey).toBe('solmine');
  });

  it('加密引擎解析仍走旧分片注入（宿主缺 NearCACrypto 时 require 拼接产物 crypto-engine.js）', () => {
    delete globalThis.NearCACrypto;
    const state = loadFreshState();
    const rec = state.normalizeWalletRecord({ mnemonic: 'candy maple' });
    // 真实 BIP39 派生：NEAR 隐式地址为 64 位小写 hex，且派生结果标记需要回写。
    expect(rec.nearAddress).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.nearPublicKey.startsWith('ed25519:')).toBe(true);
    expect(rec._needsSelfHealSave).toBe(true);
  });
});

describe('state/000-store 下沉 · 余额兼容视图与 ERC-20 读写', () => {
  it('syncWalletCompatBalances：null/非对象原样返回；nearBalance/balance/bnb 别名按有限数派生', () => {
    const state = loadFreshState();
    expect(state.syncWalletCompatBalances(null)).toBeNull();
    const wallet = { nativeBalances: { near: 1.25, prl: 0, sol: 'x', bsc: 2 } };
    expect(state.syncWalletCompatBalances(wallet)).toBe(wallet);
    expect(wallet.nearBalance).toBe(1.25);
    expect(wallet.balance).toBe(0);
    expect(wallet.multiBalances.bnb).toBe(2);
    expect(wallet.multiBalances.sol).toBe('x');

    const noNative = state.syncWalletCompatBalances({});
    expect(Object.keys(noNative.nativeBalances)).toEqual(NATIVE_KEYS);
    expect(noNative.nearBalance).toBeNull();
  });

  it('setWalletErc20Balance 扁平+嵌套双写；NaN/Infinity 拒绝；getWalletErc20Balance 大小写无关', () => {
    const state = loadFreshState();
    const wallet = { erc20Balances: {} };
    state.setWalletErc20Balance(wallet, 'ETH', '0xCC', 3.5);
    expect(wallet.erc20Balances).toEqual({ eth_0xcc: 3.5, eth: { '0xcc': 3.5 } });
    state.setWalletErc20Balance(wallet, 'eth', '0xCC', Number.NaN);
    state.setWalletErc20Balance(wallet, 'eth', '0xCC', Number.POSITIVE_INFINITY);
    expect(wallet.erc20Balances.eth_0xcc).toBe(3.5);
    expect(state.getWalletErc20Balance(wallet, 'eth', '0xcc')).toBe(3.5);
    expect(state.getWalletErc20Balance(wallet, 'ETH', '0xCC')).toBe(3.5);
    expect(state.getWalletErc20Balance(wallet, 'eth', '0xdead')).toBeNull();
    expect(state.getWalletErc20Balance({ erc20Balances: { eth: { '0xdd': 9 } } }, 'ETH', '0xDD')).toBe(9);
    expect(state.getWalletErc20Balance(null, 'eth', '0xcc')).toBeNull();
    expect(state.getWalletErc20Balance(wallet, '', '0xcc')).toBeNull();
  });
});

describe('state/000-store 下沉 · emitStateTopic 三路降级（P2）', () => {
  /** 拿一份全新的核心实例：warn-once 标记是模块级状态，必须独立验证（重置模块注册表后重导入）。 */
  async function freshCoreInstance() {
    vi.resetModules();
    return import('../../src/app/store/state-core.mjs');
  }

  it('有 NearCAFramework.notifyFrameworkState 时优先走它（即使主题桥也在）', () => {
    const seen = [];
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(`fw:${topic}`) };
    globalThis.NearCAStateTopics = { notify: (topic) => seen.push(`topics:${topic}`) };
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(`legacy:${topic}`) };
    stateCore.emitStateTopic('wallet');
    expect(seen).toEqual(['fw:wallet']);
  });

  it('只有 NearCAStateTopics.notify 时走主题桥；旧键 __NEARCA_FRAMEWORK_TOPICS__ 作为别名同样可用', () => {
    const seen = [];
    globalThis.NearCAStateTopics = { notify: (topic) => seen.push(`topics:${topic}`) };
    stateCore.emitStateTopic('earn');
    expect(seen).toEqual(['topics:earn']);

    delete globalThis.NearCAStateTopics;
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(`legacy:${topic}`) };
    stateCore.emitStateTopic('swap');
    expect(seen).toEqual(['topics:earn', 'legacy:swap']);
  });

  it('NearCAFramework 存在但缺 notifyFrameworkState 时降到主题桥（不再静默丢弃）', () => {
    const seen = [];
    globalThis.NearCAFramework = { somethingElse: true };
    globalThis.NearCAStateTopics = { notify: (topic) => seen.push(topic) };
    stateCore.emitStateTopic('perp');
    expect(seen).toEqual(['perp']);
  });

  it('两路都缺失：只 warn 一次且带主题名，后续调用静默', async () => {
    const mod = await freshCoreInstance();
    const warns = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warns.push(args.map(String).join(' '));
    try {
      expect(() => {
        mod.emitStateTopic('limit');
        mod.emitStateTopic('limit');
        mod.emitStateTopic('receive');
      }).not.toThrow();
    } finally {
      console.warn = originalWarn;
    }
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('limit');
    expect(warns[0]).toMatch(/bridge|notify/i);
  });

  it('主题桥抛错时被吞掉，不影响状态写入', async () => {
    const mod = await freshCoreInstance();
    globalThis.NearCAStateTopics = { notify: () => { throw new Error('boom'); } };
    expect(() => mod.emitStateTopic('wallet')).not.toThrow();
    globalThis.NearCAFramework = { notifyFrameworkState: () => { throw new Error('boom'); } };
    expect(() => mod.emitStateTopic('wallet')).not.toThrow();
  });

  it('旧分片 state.emitStateTopic 是同一份实现：写入穿透到宿主桥', () => {
    const seen = [];
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(topic) };
    const state = loadFreshState();
    state.emitStateTopic('receive');
    state.emitStateTopic('limit');
    expect(seen).toEqual(['receive', 'limit']);
  });

  it('setWalletErc20Balance 写入后广播 balances 主题', () => {
    const seen = [];
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(topic) };
    const state = loadFreshState();
    state.setWalletErc20Balance({ erc20Balances: {} }, 'eth', '0xcc', 1);
    expect(seen).toEqual(['balances']);
  });
});

describe('state/000-store 下沉 · STORAGE_TOPIC_MAP 写键唤醒主题', () => {
  function installLocalStorage() {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); }
    };
    return store;
  }

  it('映射表内容与迁移前逐项相等（9 条）', () => {
    expect(stateCore.STORAGE_TOPIC_MAP).toEqual({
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
    expect(Object.isFrozen(stateCore.STORAGE_TOPIC_MAP)).toBe(true);
  });

  it('saveFavoriteTokens 真实写盘并广播 balances 主题', () => {
    const store = installLocalStorage();
    const seen = [];
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(topic) };
    const state = loadFreshState();
    state.saveFavoriteTokens();
    expect(store.has('near_ca_fav_tokens_v1')).toBe(true);
    expect(seen).toEqual(['balances']);
  });

  it('未映射键（K 线缓存）写盘不广播任何主题', () => {
    const store = installLocalStorage();
    const seen = [];
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(topic) };
    const state = loadFreshState();
    expect(state.putCachedPerpCandles('BTC', '15m', [{ t: 1, o: 2, h: 3, l: 4, c: 5 }])).not.toBeNull();
    expect(store.has('near_ca_perp_candles_v1')).toBe(true);
    expect(seen).toEqual([]);
  });
});
