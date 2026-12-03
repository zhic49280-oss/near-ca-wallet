// Domain · 钱包会话纯判定（加载分类 / 写盘许可 / 存储载荷 / public 索引）。
// 全部真实调用 + 已知答案；重点：fail-closed（输入不完整必须拒绝）、secret 不进 public。
import { describe, expect, it } from 'vitest';
import {
  WALLET_LOAD_TOASTS,
  WALLET_SAVE_MODES,
  WALLET_SESSION_ERRORS,
  buildPublicWalletIndex,
  buildWalletStoragePayload,
  checkWalletSecretGuard,
  classifyWalletLoadError,
  compactErc20Balances,
  decideWalletSave,
  planWalletLoad,
  requireWalletSecretGuard,
  shouldPersistAfterLoad
} from '../../src/domain/wallet/session.ts';
import { splitWalletRecord } from '../../src/domain/wallet/wallet-record.ts';
import { findSecretLeaks } from '../../src/domain/wallet/secret-scan.ts';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function guardApi() {
  return {
    assertNoSecretFieldLeaks: () => {},
    findSecretLeaks: () => [],
    scrubSecretLeaks: (v) => v,
    splitWalletRecord: (r) => splitWalletRecord(r)
  };
}

describe('decideWalletSave：vault 模式下任何不确定都必须拒绝写盘', () => {
  it('非对象 / 缺 vaultInitialized 一律拒绝（不给默认允许）', () => {
    expect(decideWalletSave(null)).toEqual({
      allowed: false,
      mode: WALLET_SAVE_MODES.BLOCKED,
      writePublic: false,
      writeSecret: false,
      code: WALLET_SESSION_ERRORS.SAVE_INVALID_SESSION
    });
    expect(decideWalletSave({}).allowed).toBe(false);
    expect(decideWalletSave({ vaultInitialized: 'true' }).allowed).toBe(false);
  });

  it('vault 未初始化 → 只允许写公开投影（public_only），writeSecret 恒为 false', () => {
    const plan = decideWalletSave({ vaultInitialized: false });
    expect(plan).toEqual({
      allowed: true,
      mode: WALLET_SAVE_MODES.PUBLIC_ONLY,
      writePublic: true,
      writeSecret: false,
      code: ''
    });
    // 历史上存在的 legacy_plaintext 模式必须彻底消失（防止任何调用方再按旧名字判断）
    expect(Object.values(WALLET_SAVE_MODES)).not.toContain('legacy_plaintext');
  });

  it('vault 已初始化但 runtime / secret 守卫缺失 → 拒绝，绝不回退明文', () => {
    expect(decideWalletSave({ vaultInitialized: true, vaultAvailable: false }).code).toBe(
      WALLET_SESSION_ERRORS.SAVE_VAULT_UNAVAILABLE
    );
    expect(decideWalletSave({ vaultInitialized: true, vaultAvailable: true, guardAvailable: false }).code).toBe(
      WALLET_SESSION_ERRORS.SAVE_GUARD_UNAVAILABLE
    );
  });

  it('vault 锁定时只写 public，不写 secret；解锁且能力齐备才写 secret', () => {
    const locked = decideWalletSave({ vaultInitialized: true, vaultAvailable: true, guardAvailable: true, vaultUnlocked: false });
    expect(locked).toMatchObject({ allowed: true, mode: WALLET_SAVE_MODES.VAULT, writePublic: true, writeSecret: false });
    const unlocked = decideWalletSave({
      vaultInitialized: true,
      vaultAvailable: true,
      guardAvailable: true,
      vaultUnlocked: true,
      secretWriteAvailable: true
    });
    expect(unlocked.writeSecret).toBe(true);
    // 写 secret 的能力位缺失 → 不写 secret（只写 public，安全方向）
    const noWriter = decideWalletSave({ vaultInitialized: true, vaultAvailable: true, guardAvailable: true, vaultUnlocked: true });
    expect(noWriter.writeSecret).toBe(false);
    expect(noWriter.writePublic).toBe(true);
    // 锁定状态类型不对 → 拒绝
    expect(decideWalletSave({ vaultInitialized: true, vaultAvailable: true, guardAvailable: true, vaultUnlocked: 'yes' }).allowed).toBe(false);
  });
});

describe('planWalletLoad：来源选择与 public 状态拆分', () => {
  const base = {
    vaultInitialized: false,
    hasVaultBlob: false,
    hasPublicBlob: false,
    splitAvailable: true,
    hasPrimaryBlob: false,
    hasLegacyBlob: false
  };

  it('字段缺失 / 非 boolean → 直接拒绝（WALLET_LOAD_PLAN_INVALID）', () => {
    expect(planWalletLoad(null).source).toBe('rejected');
    expect(planWalletLoad({}).code).toBe(WALLET_SESSION_ERRORS.LOAD_PLAN_INVALID);
    expect(planWalletLoad({ ...base, hasPrimaryBlob: 1 }).code).toBe(WALLET_SESSION_ERRORS.LOAD_PLAN_INVALID);
  });

  it('vault public 存在但拆分能力缺失 → 拒绝，不回退原始 JSON', () => {
    const plan = planWalletLoad({ ...base, vaultInitialized: true, hasVaultBlob: true, hasPublicBlob: true, splitAvailable: false });
    expect(plan).toMatchObject({ source: 'rejected', available: false, code: WALLET_SESSION_ERRORS.SCAN_UNAVAILABLE });
  });

  it('已知答案：vault public / 主键 / 旧键 / 空', () => {
    expect(planWalletLoad({ ...base, vaultInitialized: true, hasVaultBlob: true, hasPublicBlob: true })).toMatchObject({
      source: 'vault_public',
      parseLegacy: false,
      migratedFromLegacy: false
    });
    expect(planWalletLoad({ ...base, hasPrimaryBlob: true })).toMatchObject({
      source: 'legacy_primary',
      parseLegacy: true,
      migratedFromLegacy: false
    });
    expect(planWalletLoad({ ...base, hasLegacyBlob: true })).toMatchObject({
      source: 'legacy_fallback',
      parseLegacy: true,
      migratedFromLegacy: true
    });
    expect(planWalletLoad(base)).toMatchObject({ source: 'empty', parseLegacy: false, migratedFromLegacy: false });
  });
});

describe('classifyWalletLoadError：错误码 → 提示类别 + 状态补丁（已知答案）', () => {
  it('字段型秘密被拦截：保留 leakPaths，清空内存钱包', () => {
    const err = Object.assign(new Error('blocked'), {
      code: 'WALLET_LEGACY_SECRETS_BLOCKED',
      leakPaths: ['wallets[0].mnemonic']
    });
    const res = classifyWalletLoadError(err);
    expect(res.code).toBe('WALLET_LEGACY_SECRETS_BLOCKED');
    expect(res.toast).toBe(WALLET_LOAD_TOASTS.LEGACY_SECRETS_BLOCKED);
    expect(res.blocked).toBe(true);
    expect(res.statePatch.wallets).toEqual([]);
    expect(res.statePatch.walletSecrets).toBeNull();
    expect(res.statePatch.activeWalletId).toBeNull();
    expect(res.statePatch.walletSecretLeaks).toEqual(['wallets[0].mnemonic']);
    expect(res.statePatch.walletLoadError).toEqual({ code: 'WALLET_LEGACY_SECRETS_BLOCKED', leakPaths: ['wallets[0].mnemonic'] });
  });

  it('扫描未完成 / 检查器不可用 → 同一个 scan_incomplete 提示类别', () => {
    const incomplete = classifyWalletLoadError(
      Object.assign(new Error('x'), { code: 'WALLET_SECRET_SCAN_INCOMPLETE', leakPaths: [] })
    );
    const unavailable = classifyWalletLoadError(
      Object.assign(new Error('y'), { code: 'WALLET_SECRET_SCAN_UNAVAILABLE', leakPaths: [] })
    );
    expect(incomplete.toast).toBe(WALLET_LOAD_TOASTS.SCAN_INCOMPLETE);
    expect(unavailable.toast).toBe(WALLET_LOAD_TOASTS.SCAN_INCOMPLETE);
    expect(unavailable.statePatch.walletSecretLeaks).toEqual([]);
    expect(unavailable.statePatch.walletLoadError).toEqual({ code: 'WALLET_SECRET_SCAN_UNAVAILABLE', leakPaths: [] });
    // 没有 leakPaths 字段的错误（普通异常）不伪造路径列表
    expect(classifyWalletLoadError(new Error('plain')).statePatch.walletSecretLeaks).toBeNull();
  });

  it('未知 code / 无错误对象 → WALLET_LOAD_FAILED 且仍然 blocked', () => {
    expect(classifyWalletLoadError(Object.assign(new Error('boom'), { code: 'SOMETHING_ELSE' }))).toMatchObject({
      code: 'WALLET_LOAD_FAILED',
      toast: WALLET_LOAD_TOASTS.LOAD_FAILED,
      blocked: true
    });
    const none = classifyWalletLoadError(null);
    expect(none.code).toBe('WALLET_LOAD_FAILED');
    expect(none.blocked).toBe(true);
    expect(none.statePatch.walletSecretLeaks).toBeNull();
  });

  it('分类结果不携带任何 secret 值', () => {
    const err = Object.assign(new Error(`legacy: ${MNEMONIC}`), {
      code: 'WALLET_LEGACY_SECRETS_BLOCKED',
      leakPaths: ['wallets[0].mnemonic'],
      value: MNEMONIC
    });
    const res = classifyWalletLoadError(err);
    expect(JSON.stringify(res)).not.toContain('abandon');
  });
});

describe('buildWalletStoragePayload / compactErc20Balances：落盘载荷整形', () => {
  it('剔除瞬时余额字段并压缩 erc20 余额（键统一小写）', () => {
    const payload = buildWalletStoragePayload({
      wallets: [
        {
          id: 'w1',
          nearAddress: 'a.near',
          multiBalances: { near: 1 },
          nearBalance: 2,
          balance: 3,
          erc20Balances: { ETH: { '0xAbC': 1.5 }, 'base_0xDeF': 2, junk: Number.NaN }
        }
      ],
      activeWalletId: 'w1'
    });
    expect(payload.activeWalletId).toBe('w1');
    expect(payload.wallets[0]).not.toHaveProperty('multiBalances');
    expect(payload.wallets[0]).not.toHaveProperty('nearBalance');
    expect(payload.wallets[0]).not.toHaveProperty('balance');
    expect(payload.wallets[0].erc20Balances).toEqual({ eth: { '0xabc': 1.5 }, base: { '0xdef': 2 } });
    expect(payload.wallets[0].nearAddress).toBe('a.near');
  });

  it('wallets 不是数组 / 压缩函数缺失 → null（调用方必须放弃写盘，不能写空数组覆盖）', () => {
    expect(buildWalletStoragePayload({ wallets: 'nope' })).toBeNull();
    expect(buildWalletStoragePayload({ wallets: [], compactErc20: 'x' })).toBeNull();
    expect(buildWalletStoragePayload()).toBeNull();
  });

  it('compactErc20Balances 对非对象/NaN/Infinity 一律丢弃', () => {
    expect(compactErc20Balances(null)).toEqual({});
    expect(compactErc20Balances('x')).toEqual({});
    expect(compactErc20Balances({ eth: { ok: 1, nan: Number.NaN, inf: Number.POSITIVE_INFINITY } })).toEqual({ eth: { ok: 1 } });
  });
});

describe('buildPublicWalletIndex：渲染前的 public 归一化', () => {
  const normalize = (rec) => (rec ? { ...rec } : null);
  const project = (rec) => splitWalletRecord(rec);

  it('去重 + 补 activeWalletId（缺失时回落到第一个）', () => {
    const index = buildPublicWalletIndex({
      records: [
        { id: 'w1', nearAddress: 'same.near' },
        { id: 'w2', nearAddress: 'SAME.near' },
        { id: 'w3', nearAddress: 'other.near' }
      ],
      requestedActiveId: 'missing',
      normalizeRecord: normalize,
      toPublicRecord: project
    });
    expect(index.wallets.map((w) => w.id)).toEqual(['w1', 'w3']);
    expect(index.activeWalletId).toBe('w1');
    expect(index.selfHealed).toBe(false);
  });

  it('请求的 activeWalletId 存在时保留', () => {
    const index = buildPublicWalletIndex({
      records: [{ id: 'w1', nearAddress: 'a.near' }, { id: 'w2', nearAddress: 'b.near' }],
      requestedActiveId: 'w2',
      normalizeRecord: normalize,
      toPublicRecord: project
    });
    expect(index.activeWalletId).toBe('w2');
  });

  it('secret 字段不会进入 public 索引', () => {
    const index = buildPublicWalletIndex({
      records: [{ id: 'w1', nearAddress: 'a.near', mnemonic: MNEMONIC, evmPrivateKey: `0x${'ab'.repeat(32)}` }],
      requestedActiveId: 'w1',
      normalizeRecord: normalize,
      toPublicRecord: project
    });
    expect(index.wallets).toHaveLength(1);
    expect(index.wallets[0].mnemonic).toBeUndefined();
    expect(index.wallets[0].evmPrivateKey).toBeUndefined();
    expect(findSecretLeaks(index.wallets)).toEqual([]);
    expect(JSON.stringify(index.wallets)).not.toContain('abandon');
  });

  it('身份不明的记录 / normalize 返回 null 一律跳过；自愈标记被消费', () => {
    const index = buildPublicWalletIndex({
      records: [
        { id: '', nearAddress: '' },
        null,
        { id: 'w2', nearAddress: 'b.near', _needsSelfHealSave: true }
      ],
      requestedActiveId: '',
      normalizeRecord: (rec) => (rec ? { ...rec } : null),
      toPublicRecord: project
    });
    expect(index.wallets.map((w) => w.id)).toEqual(['w2']);
    expect(index.wallets[0]._needsSelfHealSave).toBeUndefined();
    expect(index.selfHealed).toBe(true);
    expect(index.activeWalletId).toBe('w2');
  });

  it('投影能力缺失 → 抛 PUBLIC_PROJECTION_UNAVAILABLE（不装配未拆分记录）', () => {
    expect(() => buildPublicWalletIndex({ records: [{ id: 'w1' }], normalizeRecord: normalize })).toThrowError(
      expect.objectContaining({ code: WALLET_SESSION_ERRORS.PUBLIC_PROJECTION_UNAVAILABLE })
    );
    expect(() => buildPublicWalletIndex({ records: [{ id: 'w1' }], toPublicRecord: project })).toThrowError(
      expect.objectContaining({ code: WALLET_SESSION_ERRORS.PUBLIC_PROJECTION_UNAVAILABLE })
    );
  });

  it('records 不是数组 → 空索引（fail-closed，不猜）', () => {
    const index = buildPublicWalletIndex({ records: 'x', normalizeRecord: normalize, toPublicRecord: project });
    expect(index).toEqual({ wallets: [], activeWalletId: null, selfHealed: false });
  });
});

describe('secret 守卫能力位', () => {
  it('四件套齐全才算可用；缺任何一个都 fail-closed', () => {
    expect(checkWalletSecretGuard(guardApi())).toEqual({ available: true, missing: [] });
    expect(checkWalletSecretGuard(null).available).toBe(false);
    const partial = { findSecretLeaks: () => [] };
    const checked = checkWalletSecretGuard(partial);
    expect(checked.available).toBe(false);
    expect(checked.missing).toEqual(['assertNoSecretFieldLeaks', 'scrubSecretLeaks', 'splitWalletRecord']);
    expect(() => requireWalletSecretGuard(partial)).toThrowError(
      expect.objectContaining({ code: WALLET_SESSION_ERRORS.SCAN_UNAVAILABLE, leakPaths: [] })
    );
    expect(requireWalletSecretGuard(guardApi())).toBeTruthy();
  });
});

describe('shouldPersistAfterLoad：迁移/自愈后是否补写', () => {
  it('空钱包列表永不补写（避免抹掉用户数据）', () => {
    expect(shouldPersistAfterLoad({ migratedFromLegacy: true, selfHealed: true, walletCount: 0 })).toBe(false);
    expect(shouldPersistAfterLoad({ migratedFromLegacy: false, selfHealed: false, walletCount: 2 })).toBe(false);
    expect(shouldPersistAfterLoad({ migratedFromLegacy: false, selfHealed: true, walletCount: 1 })).toBe(true);
    expect(shouldPersistAfterLoad({ migratedFromLegacy: true, selfHealed: false, walletCount: 1 })).toBe(true);
    expect(shouldPersistAfterLoad({ migratedFromLegacy: 'yes', selfHealed: true, walletCount: 1 })).toBe(false);
  });
});
