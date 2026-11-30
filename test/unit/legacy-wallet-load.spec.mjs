// 真实行为测试：生成后的 src/state.js 在浏览器 legacy 读取路径（loadWallets）的 secret 处理。
// 红线：字段型秘密（mnemonic / 各链私钥）绝不能经 normalizeWalletRecord 装配进 NearCAState；
// 无法安全拆进 vault 的旧记录必须走带 code 的显式失败路径，且旧明文保持原样供重试。
import { beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import * as walletRecordDomain from '../../src/domain/wallet/wallet-record.mjs';
import * as secretScanDomain from '../../src/domain/wallet/secret-scan.mjs';

const require = createRequire(import.meta.url);

// 与浏览器 script 顺序一致（state.js 依赖这些全局模块）
require('../../src/crypto-engine.js');
require('../../src/token-registry.js');
require('../../src/near-intents.js');
require('../../src/chain-contracts.js');
require('../../src/limit-orders.js');
require('../../src/hyperliquid-perps.js');
require('../../src/mining-pro.js');
const state = require('../../src/state.js');

const MNEMONIC_12 = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const EVM_KEY_HEX = `0x${'ab'.repeat(32)}`;
const LEGACY_KEY = 'pearl_user_wallets_v4';
const PRIMARY_KEY = 'near_ca_wallets_v1';
const PUBLIC_KEY = 'near_ca_wallet_public_v1';
const VAULT_KEY = 'near_ca_vault_v1';

globalThis.NearCAFramework = Object.assign(
  {},
  globalThis.NearCAFramework || {},
  walletRecordDomain,
  secretScanDomain
);
if (typeof globalThis.window !== 'undefined') globalThis.window.NearCAFramework = globalThis.NearCAFramework;

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(String(key), String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

function jsonState(wallets, activeWalletId) {
  return JSON.stringify({ wallets, activeWalletId });
}

beforeEach(() => {
  globalThis.localStorage = createMemoryStorage();
  state.wallets = [];
  state.activeWalletId = null;
  state.walletSecretLeaks = null;
  state.walletLoadError = null;
  state.vaultInitialized = false;
  state.vault = null;
});

describe('state.loadWallets：legacy 明文记录里的字段型秘密 fail-closed', () => {
  it('mnemonic / evmPrivateKey 记录被拒绝，且任何 secret 值都不进入 state', () => {
    const raw = jsonState([{ id: 'legacy_w1', name: 'Legacy', mnemonic: MNEMONIC_12, evmPrivateKey: EVM_KEY_HEX }], 'legacy_w1');
    globalThis.localStorage.setItem(LEGACY_KEY, raw);

    let error = null;
    try {
      state.loadWallets();
    } catch (err) {
      error = err;
    }

    expect(error).toBeTruthy();
    expect(error.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(error.leakPaths).toEqual(['wallets[0].mnemonic', 'wallets[0].evmPrivateKey']);
    expect(error.message).toContain('wallets[0].mnemonic');
    expect(error.message).not.toContain('abandon');
    expect(error.message).not.toContain(EVM_KEY_HEX);

    expect(state.wallets).toEqual([]);
    expect(state.walletLoadError).toBeNull();
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks, error.leakPaths])).not.toContain('abandon');
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks, error.leakPaths])).not.toContain(EVM_KEY_HEX);

    // 旧明文不能被删除/改写，下一次 vault 迁移失败重试还要用它
    expect(globalThis.localStorage.getItem(LEGACY_KEY)).toBe(raw);
    expect(globalThis.localStorage.getItem(PRIMARY_KEY)).toBeNull();
  });

  it('initState 捕获带 code 的失败但不吞掉：walletLoadError 可见，boot 不崩', () => {
    globalThis.localStorage.setItem(LEGACY_KEY, jsonState([{ id: 'w1', mnemonic: MNEMONIC_12 }], 'w1'));

    expect(() => state.initState()).not.toThrow();
    expect(state.wallets).toEqual([]);
    expect(state.walletLoadError).toEqual({
      code: 'WALLET_LEGACY_SECRETS_BLOCKED',
      leakPaths: ['wallets[0].mnemonic']
    });
    expect(JSON.stringify(state.walletLoadError)).not.toContain('abandon');
  });

  it('干净（public-only）旧记录照常装配，且 state 里没有任何 secret 键', () => {
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState([{ id: 'clean_w1', name: 'Clean', accountType: 'standard', nearAddress: 'alice.near', nativeBalances: { near: 2.5 } }], 'clean_w1')
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(wallets[0].id).toBe('clean_w1');
    expect(wallets[0].nearAddress).toBe('alice.near');
    expect(wallets[0].nativeBalances.near).toBe(2.5);
    expect(wallets[0].mnemonic).toBeUndefined();
    expect(state.walletSecretLeaks).toBeNull();
    expect(state.walletLoadError).toBeNull();
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);

    // 迁移后的 public 记录同样不含 secret 键
    const persisted = JSON.parse(globalThis.localStorage.getItem(PRIMARY_KEY));
    expect(persisted.wallets[0].mnemonic).toBeUndefined();
    expect(secretScanDomain.findSecretLeaks(persisted)).toEqual([]);
  });

  it('只有字符串值里残留 secret（非字段）时清空后继续装配，只记录路径', () => {
    const embedded = JSON.stringify({ mnemonic: MNEMONIC_12 });
    globalThis.localStorage.setItem(
      LEGACY_KEY,
      jsonState([{ id: 'str_w1', name: 'Str', accountType: 'standard', nearAddress: 'bob.near', backupMeta: embedded }], 'str_w1')
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(wallets[0].id).toBe('str_w1');
    expect(state.walletSecretLeaks).toEqual(['wallets[0].backupMeta']);
    expect(JSON.stringify(wallets)).not.toContain('abandon');
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
  });

  it('vault public 状态里出现 EVM_PRIVATE_KEY 变体时归入 secret，不进入 state', () => {
    state.vaultInitialized = true;
    globalThis.localStorage.setItem(VAULT_KEY, '{"v":1}');
    globalThis.localStorage.setItem(
      PUBLIC_KEY,
      jsonState([{ id: 'pub_w1', nearAddress: 'carol.near', EVM_PRIVATE_KEY: 'marker-evm' }], 'pub_w1')
    );

    const wallets = state.loadWallets();

    expect(wallets).toHaveLength(1);
    expect(wallets[0].id).toBe('pub_w1');
    expect(wallets[0].EVM_PRIVATE_KEY).toBeUndefined();
    expect(secretScanDomain.findSecretLeaks(state.wallets)).toEqual([]);
    expect(JSON.stringify([state.wallets, state.walletSecretLeaks])).not.toContain('marker-evm');
  });
});
