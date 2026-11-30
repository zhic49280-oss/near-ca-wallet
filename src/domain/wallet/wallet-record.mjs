// Domain 层 · 钱包记录的公开字段 / 秘密字段拆分
// 依赖规则：本目录不得依赖 UI / Infra（见 .dependency-cruiser.cjs）。
//
// 目标：NearCAState / UI 只持有 public 字段；助记词与各链私钥只进入加密 vault。
// 未知字段默认放在 public；但名字像秘密的字段（Mnemonic/PrivateKey/SeedHex/Secret）一律进 secret，
// 避免以后新增字段时忘记登记而泄漏。

import { findSecretLeaks, isSecretKey } from './secret-scan.mjs';

export const SECRET_FIELDS = Object.freeze([
  'mnemonic',
  'prlMnemonic',
  'btcMnemonic',
  'legacyEvmMnemonic',
  'legacySolMnemonic',
  'nearPrivateKey',
  'nearPrivateSeedHex',
  'evmPrivateKey',
  'solPrivateSeedHex',
  'privateKeyHex',
  'tweakedPrivateKeyHex',
  'btcPrivateKeyHex',
  'btcTweakedPrivateKeyHex'
]);

const SECRET_FIELD_SET = new Set(SECRET_FIELDS);

/**
 * 字段是否秘密：先用登记表精确匹配，再用 secret-scan 的键名归一化匹配，
 * 这样 EVM_PRIVATE_KEY / sol_private_key / near-private-seed-hex 等变体也会 fail-closed。
 */
export function isSecretField(name) {
  const key = String(name || '');
  if (!key) return false;
  if (SECRET_FIELD_SET.has(key)) return true;
  return isSecretKey(key);
}

export class WalletRecordError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'WalletRecordError';
    this.code = code;
  }
}

/** 校验一个对象不含秘密字段；用于 public 状态的防线。 */
export function assertNoSecretFields(record, label = 'wallet') {
  if (!record || typeof record !== 'object') return true;
  for (const key of Object.keys(record)) {
    if (isSecretField(key)) {
      throw new WalletRecordError('WALLET_PUBLIC_SECRET_LEAK', `${label} contains secret field: ${key}`);
    }
  }
  return true;
}

/** 深度版本：public state 里任何层级的 secret 字段都算泄漏。错误只带路径，不带值。 */
export function assertNoSecretFieldsDeep(value, label = 'wallet state', seen = new WeakSet(), path = '') {
  if (!value || typeof value !== 'object') return true;
  if (seen.has(value)) return true;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      assertNoSecretFieldsDeep(value[index], label, seen, `${path}[${index}]`);
    }
    return true;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (isSecretField(key)) {
      throw new WalletRecordError('WALLET_PUBLIC_SECRET_LEAK', `${label} contains secret field: ${childPath}`);
    }
    if (child && typeof child === 'object') {
      assertNoSecretFieldsDeep(child, label, seen, childPath);
    }
  }
  return true;
}

/**
 * 把一个旧钱包记录拆成 public / secret。
 * 不修改入参，返回新对象。
 */
export function splitWalletRecord(record) {
  const source = record && typeof record === 'object' ? record : {};
  const publicRecord = {};
  const secretRecord = {};
  for (const key of Object.keys(source)) {
    if (isSecretField(key)) {
      if (source[key] !== undefined) secretRecord[key] = source[key];
    } else {
      publicRecord[key] = source[key];
    }
  }
  return { publicRecord, secretRecord };
}

/** 合并 public / secret；public 里若混入秘密字段直接拒绝，避免“假拆分”。 */
export function mergeWalletRecord(publicRecord, secretRecord) {
  assertNoSecretFields(publicRecord, 'public wallet record');
  const out = { ...(publicRecord || {}) };
  for (const key of Object.keys(secretRecord || {})) {
    if (!isSecretField(key)) {
      throw new WalletRecordError('WALLET_SECRET_FIELD_UNKNOWN', `secret record contains non-secret field: ${key}`);
    }
    if (secretRecord[key] !== undefined) out[key] = secretRecord[key];
  }
  return out;
}

/**
 * 拆分整个 state：{ wallets, activeWalletId, ... }。
 * secretPayload 只包含 id + 秘密字段，适合放进 Vault 加密。
 */
export function splitWalletState(legacyState) {
  const source = legacyState && typeof legacyState === 'object' ? legacyState : {};
  const wallets = Array.isArray(source.wallets) ? source.wallets : [];
  const publicWallets = [];
  const secretWallets = [];

  for (const wallet of wallets) {
    const { publicRecord, secretRecord } = splitWalletRecord(wallet);
    assertNoSecretFields(publicRecord, 'public wallet record');
    publicWallets.push(publicRecord);
    secretWallets.push({ id: publicRecord.id, ...secretRecord });
  }

  const publicState = { ...source, wallets: publicWallets };
  assertNoSecretFieldsDeep(publicState, 'public wallet state');
  // 键名深扫挡不住“藏在字符串里的 secret”（二次 stringify 的缓存/日志字段），再扫一遍值；
  // 同时开启键名扫描：公开状态里任何 secret 变体键都不允许（fail-closed，不依赖大小写敏感匹配）。
  const embeddedLeaks = findSecretLeaks(publicState);
  if (embeddedLeaks.length > 0) {
    throw new WalletRecordError(
      'WALLET_PUBLIC_SECRET_LEAK',
      `public wallet state embeds secret values at: ${embeddedLeaks.join(', ')}`
    );
  }
  return {
    publicState,
    secretPayload: { v: 1, wallets: secretWallets }
  };
}

/** 把 Vault 里的 secret 合回 public state；secret 孤儿/重复会被拒绝。 */
export function mergeWalletState(publicState, secretPayload) {
  const source = publicState && typeof publicState === 'object' ? publicState : {};
  const publicWallets = Array.isArray(source.wallets) ? source.wallets : [];
  const secretWallets = Array.isArray(secretPayload && secretPayload.wallets) ? secretPayload.wallets : [];
  const byId = new Map();

  for (const secret of secretWallets) {
    const id = secret && secret.id !== undefined && secret.id !== null ? String(secret.id) : '';
    if (byId.has(id)) {
      throw new WalletRecordError('WALLET_SECRET_DUPLICATED', `duplicated secret wallet id: ${id}`);
    }
    byId.set(id, secret);
  }

  const merged = publicWallets.map((wallet) => {
    const id = wallet && wallet.id !== undefined && wallet.id !== null ? String(wallet.id) : '';
    const secret = byId.get(id);
    if (!secret) {
      throw new WalletRecordError('WALLET_SECRET_MISSING', `secret wallet missing for id: ${id}`);
    }
    byId.delete(id);
    const { id: _secretId, ...secretFields } = secret;
    return mergeWalletRecord(wallet, secretFields);
  });

  if (byId.size > 0) {
    throw new WalletRecordError('WALLET_SECRET_ORPHANED', `secret wallet has no public record: ${Array.from(byId.keys()).join(',')}`);
  }

  return { ...source, wallets: merged };
}

/**
 * 纯函数迁移计划：读取旧 localStorage 的 JSON，产出 public state + secret payload。
 * 不做任何存储写入；真正的切换由应用层编排。
 */
export function planLegacyWalletMigration(legacyInput) {
  let parsed = legacyInput;
  if (typeof legacyInput === 'string') {
    try {
      parsed = JSON.parse(legacyInput);
    } catch (_) {
      throw new WalletRecordError('WALLET_LEGACY_JSON_INVALID', 'legacy wallet storage is not valid JSON');
    }
  }

  const state = Array.isArray(parsed)
    ? { wallets: parsed, activeWalletId: parsed[0] && parsed[0].id ? parsed[0].id : null }
    : (parsed && typeof parsed === 'object' ? parsed : { wallets: [] });

  if (!Array.isArray(state.wallets)) {
    throw new WalletRecordError('WALLET_LEGACY_SHAPE_INVALID', 'legacy wallet state must contain a wallets array');
  }

  const { publicState, secretPayload } = splitWalletState(state);
  return {
    publicState,
    secretPayload,
    activeWalletId: publicState.activeWalletId || null,
    walletCount: publicState.wallets.length
  };
}
