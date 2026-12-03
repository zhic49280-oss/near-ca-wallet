// state/000-store 下沉 src/app/store/state-core.mjs 的真实行为测试（Node，无浏览器）。
//
// 覆盖：
// 1) 导出键集合与迁移前逐项相等（75 项）；
// 2) 钱包整形函数输入/输出与迁移前逐例相等（通过 setCryptoEngineResolver 端口注入引擎，无需全局）；
// 3) state-surface.mjs 缺核心桥时 fail-closed；
// 4) emitStateTopic 三路降级与 warn-once；
// 5) STORAGE_TOPIC_MAP 写键唤醒主题（真实 saveFavoriteTokens 写盘 + registerLegacyHostPorts 端口 spy）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as stateCore from '../../src/app/store/state-core.mjs';
import '../../src/app/store/state-publish.mjs';
import * as stateSurface from '../../src/app/store/state-surface.mjs';
import { clearLegacyHostPorts, registerLegacyHostPorts } from '../../src/app/store/host-ports.mjs';
import { crypto as infraCrypto } from '../../src/infra/crypto/index.mjs';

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

async function loadBrokenStateSurface() {
  vi.resetModules();
  vi.doMock('../../src/app/store/state-core.mjs', () => ({
    STORAGE_TOPIC_MAP: {},
    setCryptoEngineResolver: () => {},
    createEmptyNativeBalances: null,
    normalizeWalletRecord: null,
    syncWalletCompatBalances: null,
    emitStateTopic: null
  }));
  try {
    return await import('../../src/app/store/state-surface.mjs');
  } finally {
    vi.doUnmock('../../src/app/store/state-core.mjs');
  }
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
  stateCore.setCryptoEngineResolver(null);
  stateCore.registerTopicNotifier(null);
  stateCore.registerDefaultTopicNotifier(null);
  clearLegacyHostPorts();
  vi.doUnmock('../../src/app/store/state-core.mjs');
  delete globalThis.localStorage;
});

describe('state/000-store 下沉 · 导出面与单一实现', () => {
  it('导出键集合与迁移前逐项相等（75 项，真实对象比对）', () => {
    const keys = Object.keys(stateSurface.state).filter((k) => k !== 'toUserFriendlyError').sort();
    expect(keys).toEqual(EXPECTED_STATE_EXPORT_KEYS);
  });

  it('状态核心导出与 stateSurface.state 委托的是同一份实现（不复制实现）', () => {
    const bridge = stateCore.STATE_CORE_BRIDGE;
    expect(bridge.normalizeWalletRecord).toBe(stateCore.normalizeWalletRecord);
    expect(bridge.recomputeWalletMpcAddresses).toBe(stateCore.recomputeWalletMpcAddresses);
    expect(bridge.emitStateTopic).toBe(stateCore.emitStateTopic);
    expect(stateSurface.state.createEmptyNativeBalances()).toEqual(stateCore.createEmptyNativeBalances());
    expect(stateSurface.state.syncWalletCompatBalances({ nativeBalances: { near: 1, prl: 2, bsc: 3 } }))
      .toEqual(stateCore.syncWalletCompatBalances({ nativeBalances: { near: 1, prl: 2, bsc: 3 } }));
  });

  it('核心模块缺成员时数据函数 fail-closed 抛错，不静默兜底', async () => {
    const surface = await loadBrokenStateSurface();
    expect(() => surface.state.createEmptyNativeBalances()).toThrow(/state-core unavailable/);
    expect(() => surface.state.normalizeWalletRecord({ name: 'x' })).toThrow(/state-core unavailable/);
    expect(() => surface.state.syncWalletCompatBalances({})).toThrow(/state-core unavailable/);
  });

  it('核心缺成员时广播不抛错（绝不打断状态写入），但必须带主题名告警一次', async () => {
    const surface = await loadBrokenStateSurface();
    const warns = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warns.push(args.map(String).join(' '));
    try {
      expect(() => {
        surface.emitStateTopic('lang');
        surface.emitStateTopic('balances');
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
    expect(Object.keys(stateCore.createEmptyNativeBalances())).toEqual(NATIVE_KEYS);
    expect(Object.values(stateCore.createEmptyNativeBalances()).every((v) => v === null)).toBe(true);
  });

  it('normalizeWalletRecord(null) → null；空对象得到完整默认记录（迁移前逐字段形状）', () => {
    expect(stateCore.normalizeWalletRecord(null)).toBeNull();
    expect(stateCore.normalizeWalletRecord('not-an-object')).toBeNull();
    expect(withIdMasked(stateCore.normalizeWalletRecord({}))).toEqual({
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
    expect(stateCore.normalizeWalletRecord({ accountType: 'mpc' })).toBeNull();
    expect(stateCore.normalizeWalletRecord({ accountType: 'mpc', nearPrivateKey: 'pk' })).toBeNull();
    const kept = stateCore.normalizeWalletRecord({ accountType: 'MPC', nearPrivateKey: ' pk ', nearPublicKey: ' pub ' });
    expect(kept.accountType).toBe('MPC');
    expect(kept.nearPrivateKey).toBe('pk');
    expect(kept.nearPublicKey).toBe('pub');
  });

  it('原生余额整形：字符串/数字混合转 number，非法与缺失落地为 null，bnb 别名回填 bsc', () => {
    const rec = stateCore.normalizeWalletRecord({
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

    const bscFromBnb = stateCore.normalizeWalletRecord({ multiBalances: { bnb: 7 } });
    expect(bscFromBnb.nativeBalances.bsc).toBe(7);
    expect(bscFromBnb.multiBalances.bnb).toBe(7);
  });

  it('ERC-20 余额归一：扁平 链_合约 与嵌套表双向展开，非有限数丢弃', () => {
    const rec = stateCore.normalizeWalletRecord({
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
    const raw = {
      activityHistory: Array.from({ length: 150 }, (_, i) => ({ i })),
      nearNep141Balances: { 'wrap.near': '1' },
      splBalances: { So111: 1 },
      solAtaMints: { 'mint-1': true },
      nearStakingPositions: [{ a: 1 }]
    };
    const rec = stateCore.normalizeWalletRecord(raw);
    expect(rec.activityHistory).toHaveLength(100);
    expect(rec.activityHistory[99]).toEqual({ i: 99 });
    expect(rec.nearNep141Balances).toEqual({ 'wrap.near': '1' });
    expect(rec.nearNep141Balances).not.toBe(raw.nearNep141Balances);
    expect(rec.nearStakingPositions).not.toBe(raw.nearStakingPositions);
    expect(rec.qtcDepositAddressAt).toBe(0);
  });

  it('MPC 地址重算（双函数支）：无本地 EVM/SOL 私钥时用 MPC 地址，助记词自愈并标记保存', () => {
    const engine = fakeEngine();
    stateCore.setCryptoEngineResolver(() => engine);
    const rec = stateCore.normalizeWalletRecord({ accountType: 'standard', mnemonic: 'candy maple', nearNamedAccount: 'Alice.NEAR' });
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
    stateCore.setCryptoEngineResolver(() => engine);
    const rec = stateCore.normalizeWalletRecord({ mnemonic: 'candy maple', nearNamedAccount: 'alice.near' });
    expect(rec.mpcEvmAddress).toBe('0xall-alice.near');
    expect(rec.evmAddress).toBe('0xall-alice.near');
    expect(rec.solAddress).toBe('solall-alice.near');
    expect(engine.calls.mpcAll).toBe(1);
    expect(engine.calls.mpcPair).toBe(0);
  });

  it('已有本地 EVM/SOL 私钥时保留自有地址，只补 mpcEvmAddress', () => {
    const engine = fakeEngine();
    stateCore.setCryptoEngineResolver(() => engine);
    const rec = stateCore.normalizeWalletRecord({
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
    stateCore.setCryptoEngineResolver(() => engine);

    const cached = stateCore.recomputeWalletMpcAddresses({
      nearAddress: 'alice.near', nearPublicKey: 'p', nearPrivateKey: 'k', nearPrivateSeedHex: 's',
      mnemonic: 'candy maple',
      _mpcDerivedForNearId: 'alice.near',
      mpcEvmAddress: '0xcached', evmAddress: '0xcached', solAddress: 'solcached', solPublicKey: 'solcached'
    });
    expect(cached.mpcEvmAddress).toBe('0xcached');
    expect(engine.calls.mpcPair).toBe(0);

    const identityless = { nearAddress: '', nearPublicKey: 'p', nearPrivateKey: 'k', nearPrivateSeedHex: 's', mnemonic: '' };
    const same = stateCore.recomputeWalletMpcAddresses(identityless);
    expect(same).toBe(identityless);
    expect(same.mpcEvmAddress).toBeUndefined();
  });

  it('recomputeWalletMpcAddresses：solPublicKey 缺失时回填 solAddress（自有 SOL 私钥分支）', () => {
    const engine = fakeEngine();
    stateCore.setCryptoEngineResolver(() => engine);
    const wallet = stateCore.recomputeWalletMpcAddresses({
      nearAddress: 'dave.near', nearPublicKey: 'p', nearPrivateKey: 'k', nearPrivateSeedHex: 's',
      solAddress: 'solmine', solPrivateSeedHex: 's', solPublicKey: '', mnemonic: ''
    });
    expect(wallet.solAddress).toBe('solmine');
    expect(wallet.solPublicKey).toBe('solmine');
  });

  it('加密引擎解析经 setCryptoEngineResolver 注入真实 Infra 引擎完成自愈派生', () => {
    stateCore.setCryptoEngineResolver(() => infraCrypto);
    const rec = stateCore.normalizeWalletRecord({ mnemonic: 'candy maple' });
    // 真实 BIP39 派生：NEAR 隐式地址为 64 位小写 hex，且派生结果标记需要回写。
    expect(rec.nearAddress).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.nearPublicKey.startsWith('ed25519:')).toBe(true);
    expect(rec._needsSelfHealSave).toBe(true);
  });
});

describe('state/000-store 下沉 · 余额兼容视图与 ERC-20 读写', () => {
  it('syncWalletCompatBalances：null/非对象原样返回；nearBalance/balance/bnb 别名按有限数派生', () => {
    expect(stateCore.syncWalletCompatBalances(null)).toBeNull();
    const wallet = { nativeBalances: { near: 1.25, prl: 0, sol: 'x', bsc: 2 } };
    expect(stateCore.syncWalletCompatBalances(wallet)).toBe(wallet);
    expect(wallet.nearBalance).toBe(1.25);
    expect(wallet.balance).toBe(0);
    expect(wallet.multiBalances.bnb).toBe(2);
    expect(wallet.multiBalances.sol).toBe('x');

    const noNative = stateCore.syncWalletCompatBalances({});
    expect(Object.keys(noNative.nativeBalances)).toEqual(NATIVE_KEYS);
    expect(noNative.nearBalance).toBeNull();
  });

  it('setWalletErc20Balance 扁平+嵌套双写；NaN/Infinity 拒绝；getWalletErc20Balance 大小写无关', () => {
    const wallet = { erc20Balances: {} };
    stateCore.setWalletErc20Balance(wallet, 'ETH', '0xCC', 3.5);
    expect(wallet.erc20Balances).toEqual({ eth_0xcc: 3.5, eth: { '0xcc': 3.5 } });
    stateCore.setWalletErc20Balance(wallet, 'eth', '0xCC', Number.NaN);
    stateCore.setWalletErc20Balance(wallet, 'eth', '0xCC', Number.POSITIVE_INFINITY);
    expect(wallet.erc20Balances.eth_0xcc).toBe(3.5);
    expect(stateCore.getWalletErc20Balance(wallet, 'eth', '0xcc')).toBe(3.5);
    expect(stateCore.getWalletErc20Balance(wallet, 'ETH', '0xCC')).toBe(3.5);
    expect(stateCore.getWalletErc20Balance(wallet, 'eth', '0xdead')).toBeNull();
    expect(stateCore.getWalletErc20Balance({ erc20Balances: { eth: { '0xdd': 9 } } }, 'ETH', '0xDD')).toBe(9);
    expect(stateCore.getWalletErc20Balance(null, 'eth', '0xcc')).toBeNull();
    expect(stateCore.getWalletErc20Balance(wallet, '', '0xcc')).toBeNull();
  });
});

describe('state/000-store 下沉 · emitStateTopic 三路降级（P2）', () => {
  /** 拿一份全新的核心实例：warn-once 标记是模块级状态，必须独立验证（重置模块注册表后重导入）。 */
  async function freshCoreInstance() {
    vi.resetModules();
    const [core, hostPorts] = await Promise.all([
      import('../../src/app/store/state-core.mjs'),
      import('../../src/app/store/host-ports.mjs')
    ]);
    hostPorts.clearLegacyHostPorts();
    core.registerTopicNotifier(null);
    core.registerDefaultTopicNotifier(null);
    return { core, hostPorts };
  }

  it('有 registerTopicNotifier 与 testHooks.notifyFrameworkState 时优先走它们（即使 testHooks.topics 也在）', () => {
    const seen = [];
    stateCore.registerTopicNotifier((topic) => seen.push(`explicit:${topic}`));
    registerLegacyHostPorts({
      'testHooks.notifyFrameworkState': (topic) => seen.push(`fw:${topic}`),
      'testHooks.topics': { notify: (topic) => seen.push(`topics:${topic}`) }
    });
    stateCore.emitStateTopic('wallet');
    stateCore.registerTopicNotifier(null);
    stateCore.emitStateTopic('wallet');
    expect(seen).toEqual(['explicit:wallet', 'fw:wallet']);
  });

  it('只有 testHooks.topics.notify 时走主题桥；registerDefaultTopicNotifier 作为兜底同样可用', () => {
    const seen = [];
    registerLegacyHostPorts({ 'testHooks.topics': { notify: (topic) => seen.push(`topics:${topic}`) } });
    stateCore.emitStateTopic('earn');
    expect(seen).toEqual(['topics:earn']);

    clearLegacyHostPorts();
    stateCore.registerDefaultTopicNotifier((topic) => seen.push(`default:${topic}`));
    stateCore.emitStateTopic('swap');
    expect(seen).toEqual(['topics:earn', 'default:swap']);
  });

  it('testHooks.notifyFrameworkState 非函数时降到 testHooks.topics.notify（不再静默丢弃）', () => {
    const seen = [];
    registerLegacyHostPorts({
      'testHooks.notifyFrameworkState': { somethingElse: true },
      'testHooks.topics': { notify: (topic) => seen.push(topic) }
    });
    stateCore.emitStateTopic('perp');
    expect(seen).toEqual(['perp']);
  });

  it('两路都缺失：只 warn 一次且带主题名，后续调用静默', async () => {
    const { core: mod } = await freshCoreInstance();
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
    const { core: mod, hostPorts } = await freshCoreInstance();
    hostPorts.registerLegacyHostPorts({ 'testHooks.topics': { notify: () => { throw new Error('boom'); } } });
    expect(() => mod.emitStateTopic('wallet')).not.toThrow();
    mod.registerTopicNotifier(() => { throw new Error('boom'); });
    expect(() => mod.emitStateTopic('wallet')).not.toThrow();
  });

  it('stateSurface.emitStateTopic 是同一份实现：写入穿透到主题桥', () => {
    const seen = [];
    registerLegacyHostPorts({ 'testHooks.topics': { notify: (topic) => seen.push(topic) } });
    stateSurface.emitStateTopic('receive');
    stateSurface.emitStateTopic('limit');
    expect(seen).toEqual(['receive', 'limit']);
  });

  it('setWalletErc20Balance 写入后广播 balances 主题', () => {
    const seen = [];
    stateCore.registerTopicNotifier((topic) => seen.push(topic));
    stateSurface.state.setWalletErc20Balance({ erc20Balances: {} }, 'eth', '0xcc', 1);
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
    registerLegacyHostPorts({ 'testHooks.topics': { notify: (topic) => seen.push(topic) } });
    stateSurface.state.saveFavoriteTokens();
    expect(store.has('near_ca_fav_tokens_v1')).toBe(true);
    expect(seen).toEqual(['balances']);
  });

  it('未映射键（K 线缓存）写盘不广播任何主题', () => {
    const store = installLocalStorage();
    const seen = [];
    registerLegacyHostPorts({ 'testHooks.topics': { notify: (topic) => seen.push(topic) } });
    expect(stateSurface.state.putCachedPerpCandles('BTC', '15m', [{ t: 1, o: 2, h: 3, l: 4, c: 5 }])).not.toBeNull();
    expect(store.has('near_ca_perp_candles_v1')).toBe(true);
    expect(seen).toEqual([]);
  });
});
