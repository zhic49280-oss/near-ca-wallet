// Domain · 钱包生命周期纯判定（前台恢复 / 启动解锁 / 轮询 / 重载 / vault 引导 / 钱包切换 / SW 重载）。
// 全部真实调用 + 已知答案；重点：输入不完整必须 fail-closed（不恢复、不轮询、要重新验证）。
import { describe, expect, it, vi } from 'vitest';
import {
  RESUME_BLOCK_REASONS,
  VAULT_BOOT_ACTIONS,
  WALLET_SWITCH_CLEANUP,
  bootstrapWalletVault,
  decideBootSecretAccess,
  decideForegroundResume,
  decideVaultBootstrap,
  decideVaultInitialization,
  planWalletSwitchCleanup,
  shouldDeferServiceWorkerReload,
  shouldPollSwapOrder
} from '../../src/domain/wallet/lifecycle.mjs';

describe('decideForegroundResume：后台/锁定/验证中/无钱包都不恢复', () => {
  const ok = {
    hidden: false,
    capBackgrounded: false,
    locked: false,
    authenticating: false,
    hasActiveWallet: true
  };

  it('全部就绪才恢复', () => {
    expect(decideForegroundResume(ok)).toEqual({ resume: true, requireReverify: false, reason: RESUME_BLOCK_REASONS.OK });
  });

  it('已知答案表：每个阻断原因', () => {
    expect(decideForegroundResume({ ...ok, hidden: true })).toMatchObject({ resume: false, reason: 'background' });
    expect(decideForegroundResume({ ...ok, capBackgrounded: true })).toMatchObject({ resume: false, reason: 'background' });
    expect(decideForegroundResume({ ...ok, locked: true })).toMatchObject({
      resume: false,
      requireReverify: true,
      reason: 'locked'
    });
    expect(decideForegroundResume({ ...ok, authenticating: true })).toMatchObject({ resume: false, reason: 'authenticating' });
    expect(decideForegroundResume({ ...ok, hasActiveWallet: false })).toMatchObject({ resume: false, reason: 'no_wallet' });
  });

  it('输入不完整 → 不恢复且要求重新验证（fail-closed，不是默认允许）', () => {
    for (const bad of [null, {}, { ...ok, locked: undefined }, { ...ok, hasActiveWallet: 1 }, { ...ok, hidden: 'no' }]) {
      const res = decideForegroundResume(bad);
      expect(res.resume).toBe(false);
      expect(res.requireReverify).toBe(true);
      expect(res.reason).toBe(RESUME_BLOCK_REASONS.INVALID_STATE);
    }
  });

  it('后台停留超过锁定阈值 → 不恢复并要求重新验证', () => {
    expect(decideForegroundResume({ ...ok, backgroundedMs: 61_000, lockTimeoutMs: 60_000 })).toMatchObject({
      resume: false,
      requireReverify: true,
      reason: 'reverify_required'
    });
    expect(decideForegroundResume({ ...ok, backgroundedMs: 5_000, lockTimeoutMs: 60_000 }).resume).toBe(true);
    // 阈值为 0 / 缺失 → 不做超时判断（不伪造锁定）
    expect(decideForegroundResume({ ...ok, backgroundedMs: 99_000, lockTimeoutMs: 0 }).resume).toBe(true);
  });
});

describe('decideBootSecretAccess：启动解封 secret 与上锁', () => {
  const base = {
    vaultInitialized: true,
    vaultAvailable: true,
    vaultUnlocked: true,
    hasActiveWallet: true,
    lockRequired: true
  };

  it('vault 已解锁 → 合回 secret 且允许网络同步', () => {
    expect(decideBootSecretAccess(base)).toEqual({
      applySecrets: true,
      engageLock: false,
      clearLock: true,
      allowNetwork: true,
      reason: RESUME_BLOCK_REASONS.OK
    });
  });

  it('vault 锁定且需要锁 → 上锁并禁止网络同步，绝不解封', () => {
    const res = decideBootSecretAccess({ ...base, vaultUnlocked: false });
    expect(res.applySecrets).toBe(false);
    expect(res.engageLock).toBe(true);
    expect(res.allowNetwork).toBe(false);
    expect(res.reason).toBe('locked');
  });

  it('vault runtime 缺失 + 需要锁 → 同样上锁（不能因为没有 runtime 就放行）', () => {
    const res = decideBootSecretAccess({ ...base, vaultAvailable: false });
    expect(res).toMatchObject({ applySecrets: false, engageLock: true, allowNetwork: false });
  });

  it('没有钱包 → 清锁且不同步', () => {
    expect(decideBootSecretAccess({ ...base, hasActiveWallet: false })).toMatchObject({
      applySecrets: false,
      engageLock: false,
      clearLock: true,
      allowNetwork: false
    });
  });

  it('输入不完整 → 上锁 + 禁止网络（fail-closed）', () => {
    for (const bad of [null, {}, { ...base, vaultUnlocked: 'true' }]) {
      expect(decideBootSecretAccess(bad)).toMatchObject({ applySecrets: false, engageLock: true, allowNetwork: false });
    }
  });
});

describe('shouldPollSwapOrder：订单轮询启停', () => {
  it('没有充值地址 → 不轮询', () => {
    expect(shouldPollSwapOrder({ depositAddress: '  ', status: 'PENDING' })).toEqual({ poll: false, reason: 'no_deposit_address' });
    expect(shouldPollSwapOrder(null).poll).toBe(false);
  });

  it('终态且无后续 → 停；有未完成后续 → 继续', () => {
    expect(shouldPollSwapOrder({ depositAddress: '0xabc', status: 'success' })).toEqual({ poll: false, reason: 'terminal' });
    expect(shouldPollSwapOrder({ depositAddress: '0xabc', status: 'SUCCESS', pendingFollowUp: true })).toMatchObject({
      poll: true,
      reason: 'pending_follow_up'
    });
    expect(
      shouldPollSwapOrder({ depositAddress: '0xabc', status: 'SUCCESS', pendingFollowUp: true, followUpFailed: true })
    ).toMatchObject({ poll: false, reason: 'terminal' });
  });

  it('状态缺失按未终态继续查（宁可多查一次，也不假装成功）', () => {
    expect(shouldPollSwapOrder({ depositAddress: '0xabc' })).toMatchObject({ poll: true, reason: 'in_flight' });
  });

  it('pendingFollowUp 类型不对 → 不轮询（fail-closed）', () => {
    expect(shouldPollSwapOrder({ depositAddress: '0xabc', status: 'PENDING', pendingFollowUp: 'yes' })).toEqual({
      poll: false,
      reason: RESUME_BLOCK_REASONS.INVALID_STATE
    });
  });
});

describe('shouldDeferServiceWorkerReload：有在途/敏感状态必须推迟重载', () => {
  const idle = {
    onboarding: false,
    pendingSeed: false,
    locked: false,
    authenticating: false,
    sheetOpen: false,
    swapExecuting: false,
    perpSubmitting: false
  };

  it('空闲才立刻重载', () => {
    expect(shouldDeferServiceWorkerReload(idle)).toEqual({ defer: false, reason: RESUME_BLOCK_REASONS.OK });
  });

  it('任一敏感状态 → 推迟，并带回原因', () => {
    for (const key of Object.keys(idle)) {
      expect(shouldDeferServiceWorkerReload({ ...idle, [key]: true })).toEqual({ defer: true, reason: key });
    }
  });

  it('字段缺失 → 推迟（fail-closed）', () => {
    expect(shouldDeferServiceWorkerReload({ ...idle, locked: undefined })).toEqual({
      defer: true,
      reason: RESUME_BLOCK_REASONS.INVALID_STATE
    });
    expect(shouldDeferServiceWorkerReload(null).defer).toBe(true);
  });
});

describe('decideVaultBootstrap / decideVaultInitialization：vault 建库编排判定', () => {
  it('无原生插件且未开 dev → 不建 vault（浏览器旧明文路径不变）', () => {
    expect(decideVaultBootstrap({ hasNativePlugin: false, devEnabled: false })).toMatchObject({
      enabled: false,
      reason: 'vault_unavailable'
    });
    expect(decideVaultBootstrap({ hasNativePlugin: true, devEnabled: false }).enabled).toBe(true);
    expect(decideVaultBootstrap({ hasNativePlugin: false, devEnabled: true }).enabled).toBe(true);
    expect(decideVaultBootstrap({}).enabled).toBe(false);
    expect(decideVaultBootstrap(null).enabled).toBe(false);
  });

  it('已初始化的 vault 即使内存钱包还没加载也不能重跑初始化（E2E 19 回归点）', () => {
    expect(decideVaultInitialization({ runtimeInitialized: true, hasLegacyBlob: false, walletCount: 0 })).toEqual({
      action: VAULT_BOOT_ACTIONS.ALREADY_INITIALIZED,
      reason: 'already_initialized'
    });
  });

  it('旧明文优先迁移，其次按内存钱包初始化，都没有则不动', () => {
    expect(decideVaultInitialization({ runtimeInitialized: false, hasLegacyBlob: true, walletCount: 3 }).action).toBe(
      VAULT_BOOT_ACTIONS.MIGRATE_LEGACY
    );
    expect(decideVaultInitialization({ runtimeInitialized: false, hasLegacyBlob: false, walletCount: 1 }).action).toBe(
      VAULT_BOOT_ACTIONS.INITIALIZE_FROM_STATE
    );
    expect(decideVaultInitialization({ runtimeInitialized: false, hasLegacyBlob: false, walletCount: 0 })).toEqual({
      action: VAULT_BOOT_ACTIONS.NONE,
      reason: 'nothing_to_initialize'
    });
    expect(decideVaultInitialization({}).action).toBe(VAULT_BOOT_ACTIONS.NONE);
  });
});

describe('bootstrapWalletVault：真实编排（注入假 infra）', () => {
  function makeInfra({ initialized = false, legacy = null, migrateResult = { migrated: true }, runtimeThrows = false, nativePlugin = { name: 'fake' } } = {}) {
    const calls = { migrate: 0, confirm: 0, initialize: 0, createRuntime: 0 };
    const storage = {
      getItem: (key) => (legacy && key === 'near_ca_wallets_v1' ? legacy : null)
    };
    const runtime = {
      isInitialized: () => initialized,
      migrateFromLegacy: async () => {
        calls.migrate += 1;
        return migrateResult;
      },
      confirm: () => {
        calls.confirm += 1;
      },
      initializeFromState: async (payload) => {
        calls.initialize += 1;
        calls.initializePayload = payload;
        return true;
      }
    };
    const infra = {
      createLocalStorageAdapter: () => storage,
      getNativeVaultPlugin: () => nativePlugin,
      createVaultRuntime: () => {
        calls.createRuntime += 1;
        if (runtimeThrows) throw Object.assign(new Error('runtime down'), { code: 'VAULT_RUNTIME_FAILED' });
        return runtime;
      }
    };
    return { infra, calls };
  }

  it('缺 infra / 拆分能力 → skipped，不创建 runtime', async () => {
    const res = await bootstrapWalletVault({});
    expect(res).toEqual({ status: 'skipped', reason: 'infra_unavailable' });
    const { infra, calls } = makeInfra();
    expect((await bootstrapWalletVault({ infra, state: {}, devEnabled: true })).status).toBe('skipped');
    expect(calls.createRuntime).toBe(0);
  });

  it('vault 已初始化 → ready，且不清空 walletInitialized（重载后依旧可用）', async () => {
    const { infra } = makeInfra({ initialized: true });
    const state = { wallets: [], activeWalletId: null, vault: null, vaultInitialized: false };
    const res = await bootstrapWalletVault({ infra, state, splitWalletState: (x) => x, devEnabled: true });
    expect(res).toEqual({ status: 'ready', reason: 'already_initialized' });
    expect(state.vaultInitialized).toBe(true);
    expect(state.vault).toBeTruthy();
  });

  it('旧明文存在 → 迁移 + confirm，迁移成功才置 vaultInitialized', async () => {
    const { infra, calls } = makeInfra({ legacy: '{"wallets":[]}' });
    const state = { wallets: [], activeWalletId: null };
    const res = await bootstrapWalletVault({ infra, state, splitWalletState: (x) => x, devEnabled: true });
    expect(res).toEqual({ status: 'migrated', reason: 'legacy_blob' });
    expect(calls.migrate).toBe(1);
    expect(calls.confirm).toBe(1);
    expect(state.vaultInitialized).toBe(true);
  });

  it('迁移未成功 → 不 confirm、不置 initialized（不假装迁移完成）', async () => {
    const { infra, calls } = makeInfra({ legacy: '{"wallets":[]}', migrateResult: { migrated: false } });
    const state = { wallets: [] };
    const res = await bootstrapWalletVault({ infra, state, splitWalletState: (x) => x, devEnabled: true });
    expect(res).toEqual({ status: 'ready', reason: 'migration_failed' });
    expect(calls.confirm).toBe(0);
    expect(state.vaultInitialized).toBe(false);
  });

  it('新用户有内存钱包 → 用当前状态初始化 vault', async () => {
    const { infra, calls } = makeInfra();
    const state = { wallets: [{ id: 'w1' }], activeWalletId: 'w1' };
    const res = await bootstrapWalletVault({ infra, state, splitWalletState: (x) => x, devEnabled: true });
    expect(res).toEqual({ status: 'initialized', reason: 'wallets_present' });
    expect(calls.initialize).toBe(1);
    expect(calls.initializePayload).toEqual({ wallets: [{ id: 'w1' }], activeWalletId: 'w1' });
    expect(state.vaultInitialized).toBe(true);
  });

  it('dev 开关关闭且无插件 → skipped', async () => {
    const { infra, calls } = makeInfra({ nativePlugin: null });
    const state = { wallets: [{ id: 'w1' }] };
    const res = await bootstrapWalletVault({ infra, state, splitWalletState: (x) => x, devEnabled: false });
    expect(res).toEqual({ status: 'skipped', reason: 'vault_unavailable' });
    expect(calls.createRuntime).toBe(0);
  });

  it('runtime 创建失败 → failed 且 vaultInitialized 保持 false（不静默）', async () => {
    const { infra } = makeInfra({ runtimeThrows: true });
    const state = { wallets: [{ id: 'w1' }], vaultInitialized: true };
    const res = await bootstrapWalletVault({ infra, state, splitWalletState: (x) => x, devEnabled: true });
    expect(res).toEqual({ status: 'failed', reason: 'VAULT_RUNTIME_FAILED' });
    expect(state.vaultInitialized).toBe(false);
  });
});

describe('planWalletSwitchCleanup：钱包切换清理清单', () => {
  it('同一钱包 / 都没有钱包 → 不清理也不阻塞', () => {
    expect(planWalletSwitchCleanup({ previousWalletId: 'w1', nextWalletId: 'w1', hasVault: false, vaultUnlocked: false })).toEqual({
      switched: false,
      requireReverify: false,
      blockResume: false,
      reloadSecrets: false,
      clearSecret: false,
      clear: [],
      reason: RESUME_BLOCK_REASONS.OK
    });
    expect(planWalletSwitchCleanup({ previousWalletId: '', nextWalletId: '', hasVault: false, vaultUnlocked: false })).toMatchObject({
      switched: false,
      blockResume: false
    });
  });

  it('真的切换 → 清理清单齐全；vault 锁定时阻塞恢复并要求重新验证', () => {
    const locked = planWalletSwitchCleanup({ previousWalletId: 'w1', nextWalletId: 'w2', hasVault: true, vaultUnlocked: false });
    expect(locked.switched).toBe(true);
    expect(locked.clear).toEqual([...WALLET_SWITCH_CLEANUP]);
    expect(locked.requireReverify).toBe(true);
    expect(locked.blockResume).toBe(true);
    expect(locked.reason).toBe('reverify_required');
    const unlocked = planWalletSwitchCleanup({ previousWalletId: 'w1', nextWalletId: 'w2', hasVault: true, vaultUnlocked: true });
    expect(unlocked).toMatchObject({ switched: true, requireReverify: false, blockResume: false, reason: 'switched' });
  });

  it('id / vault 状态不完整 → 视为不明来源：阻塞恢复（fail-closed）', () => {
    expect(planWalletSwitchCleanup({ previousWalletId: undefined, nextWalletId: 'w2', hasVault: true, vaultUnlocked: true })).toMatchObject({
      switched: true,
      requireReverify: true,
      blockResume: true,
      reason: RESUME_BLOCK_REASONS.INVALID_STATE
    });
    expect(planWalletSwitchCleanup({ previousWalletId: 'w1', nextWalletId: 'w2', hasVault: 'yes', vaultUnlocked: true })).toMatchObject({
      blockResume: true,
      clear: [...WALLET_SWITCH_CLEANUP]
    });
    expect(planWalletSwitchCleanup(null).blockResume).toBe(true);
  });
});

describe('接线约定：Domain 判定不依赖 i18n / DOM', () => {
  it('判定返回值只含稳定 code/reason，不含中文文案', () => {
    const samples = [
      decideForegroundResume({}),
      decideBootSecretAccess({}),
      shouldPollSwapOrder({}),
      shouldDeferServiceWorkerReload({}),
      decideVaultBootstrap({}),
      planWalletSwitchCleanup({})
    ];
    for (const sample of samples) {
      expect(JSON.stringify(sample)).not.toMatch(/[\u4e00-\u9fa5]/);
    }
    expect(vi.isMockFunction(decideForegroundResume)).toBe(false);
  });
});
