// 真实行为测试：src/domain/wallet/boot-plan 的启动序列 / 标志推导 / 绑定与深链闸门（表驱动 + 已知答案）。
import { describe, expect, it } from 'vitest';
import {
  BOOT_STEP_NAMES,
  BOOT_ABORT_REASONS,
  SERVICE_WORKER_MODES,
  nextBootAction,
  runBootPlan,
  planBootFlags,
  planServiceWorkerMode,
  planDeepLinkBinding,
  planForegroundResumeBinding,
  planDelegatedBinding,
  planIncomingAppUrl,
  planPendingDeepLinkFlush,
  planResumeWork,
  classifyLoadErrorNotice
} from '../../src/domain/wallet/boot-plan.mjs';

const START_STEPS = [
  'vault_bootstrap', 'state_init', 'load_error_toast', 'perp_prefs', 'delegated_events',
  'pull_to_refresh', 'security_lifecycle', 'foreground_resume', 'lang_bind', 'render'
];

describe('启动序列：顺序与条件（表驱动）', () => {
  const cases = [
    {
      name: '最小标志（无 vault / 无网络 / 无 SW）',
      flags: {},
      expected: [...START_STEPS, 'auto_sync']
    },
    {
      name: '未初始化钱包 → 清锁 + 联网 + SW 注册',
      flags: { clearLock: true, allowNetwork: true, serviceWorker: 'register' },
      expected: [...START_STEPS, 'clear_lock', 'network_refresh', 'perp_prefetch', 'auto_sync', 'service_worker_register']
    },
    {
      name: 'vault 已解锁 + 有钱包 → 合回 secret + 联网',
      flags: { applySecrets: true, clearLock: true, allowNetwork: true, serviceWorker: 'register' },
      expected: [...START_STEPS, 'apply_secrets', 'clear_lock', 'network_refresh', 'perp_prefetch', 'auto_sync', 'service_worker_register']
    },
    {
      name: '需要上锁 → engage_lock（clearLock 同时为真也不清锁）',
      flags: { engageLock: true, clearLock: true },
      expected: [...START_STEPS, 'engage_lock', 'auto_sync']
    },
    {
      name: '在途订单可轮询 → 渲染订单卡 + 轮询',
      flags: { hasActiveOrder: true, pollOrder: true },
      expected: [...START_STEPS, 'swap_order_card', 'swap_order_polling', 'auto_sync']
    },
    {
      name: '在途订单已终态 → 只渲染订单卡，不轮询',
      flags: { hasActiveOrder: true, pollOrder: false },
      expected: [...START_STEPS, 'swap_order_card', 'auto_sync']
    },
    {
      name: 'WC 会话存在 → 延迟接 relayer；localhost → 注销 SW',
      flags: { hasWcSessions: true, serviceWorker: 'unregister' },
      expected: [...START_STEPS, 'auto_sync', 'wc_connect', 'service_worker_unregister']
    },
    {
      name: '已经绑定过语言监听 → 跳过 lang_bind',
      flags: { langRenderBound: true },
      expected: [...START_STEPS.filter((step) => step !== 'lang_bind'), 'auto_sync']
    }
  ];

  for (const { name, flags, expected } of cases) {
    it(name, () => {
      expect(runBootPlan(flags)).toEqual({ steps: expected, abort: false, reason: BOOT_ABORT_REASONS.COMPLETE });
    });
  }

  it('步骤表本身保持既有顺序（与旧 bootstrapApp 逐行对应）', () => {
    expect(BOOT_STEP_NAMES).toEqual([
      ...START_STEPS, 'apply_secrets', 'engage_lock', 'clear_lock', 'network_refresh', 'perp_prefetch',
      'swap_order_card', 'swap_order_polling', 'auto_sync', 'wc_connect',
      'service_worker_register', 'service_worker_unregister'
    ]);
  });

  it('nextBootAction 逐步推进到 complete，且 never 重复执行同一步', () => {
    const flags = { applySecrets: true, clearLock: true, allowNetwork: true, hasActiveOrder: true, pollOrder: true, hasWcSessions: true, serviceWorker: 'register' };
    const done = [];
    const seen = [];
    for (;;) {
      const action = nextBootAction({ done, flags });
      if (action.step === null) {
        expect(action).toEqual({ step: null, done: true, abort: false, reason: BOOT_ABORT_REASONS.COMPLETE });
        break;
      }
      seen.push(action.step);
      done.push(action.step);
    }
    expect(seen).toEqual(runBootPlan(flags).steps);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('显式中止 / 非法进度 → abort 且不再给步骤', () => {
    expect(nextBootAction({ done: [], flags: { abort: true } })).toEqual({
      step: null, done: true, abort: true, reason: BOOT_ABORT_REASONS.ABORTED
    });
    const invalid = { step: null, done: true, abort: true, reason: BOOT_ABORT_REASONS.INVALID_STATE };
    expect(nextBootAction(null)).toEqual(invalid);
    expect(nextBootAction({ done: 'nope', flags: {} })).toEqual(invalid);
    expect(nextBootAction({ done: [1], flags: {} })).toEqual(invalid);
    expect(nextBootAction({ done: [], flags: null })).toEqual(invalid);
    expect(runBootPlan(null)).toEqual({ steps: [], abort: true, reason: BOOT_ABORT_REASONS.INVALID_STATE });
  });
});

describe('启动标志推导：secret / 锁 / 联网 / 订单', () => {
  const base = { vaultInitialized: true, vaultAvailable: true, vaultUnlocked: true, hasActiveWallet: true, lockRequired: false };

  it('vault 已解锁 → 合回 secret + 允许联网 + 清锁', () => {
    expect(planBootFlags({ ...base, activeOrder: null })).toEqual({
      serviceWorker: SERVICE_WORKER_MODES.SKIP, hasWcSessions: false,
      applySecrets: true, engageLock: false, clearLock: true, allowNetwork: true, hasActiveOrder: false, pollOrder: false
    });
  });

  it('锁定中且需要锁 → 不合 secret、上锁、不联网', () => {
    expect(planBootFlags({ ...base, vaultUnlocked: false, lockRequired: true, activeOrder: null })).toMatchObject({
      applySecrets: false, engageLock: true, clearLock: false, allowNetwork: false
    });
  });

  it('没有钱包 → 清锁（clearLock=true，不 engage）', () => {
    expect(planBootFlags({ ...base, hasActiveWallet: false, lockRequired: false, activeOrder: null })).toMatchObject({
      applySecrets: false, engageLock: false, clearLock: true, allowNetwork: false
    });
  });

  it('SW 模式与 WC 会话原样透传', () => {
    expect(planBootFlags({ ...base, activeOrder: null, hasServiceWorker: true, protocol: 'https:', hostname: 'app.example', hasWcSessions: true })).toMatchObject({
      serviceWorker: SERVICE_WORKER_MODES.REGISTER, hasWcSessions: true
    });
  });

  it('在途订单：PENDING → 需要轮询；终态 SUCCESS → 不轮询；缺地址 → 不轮询', () => {
    expect(planBootFlags({ ...base, activeOrder: { depositAddress: '0x1', status: 'PENDING' } })).toMatchObject({ hasActiveOrder: true, pollOrder: true });
    expect(planBootFlags({ ...base, activeOrder: { depositAddress: '0x1', status: 'SUCCESS', followUpFailed: false } })).toMatchObject({ hasActiveOrder: true, pollOrder: false });
    expect(planBootFlags({ ...base, activeOrder: { depositAddress: '', status: 'PENDING' } })).toMatchObject({ hasActiveOrder: false, pollOrder: false });
  });

  it('终态但后续交付未完成 → 仍要轮询', () => {
    expect(planBootFlags({ ...base, activeOrder: { depositAddress: '0x1', status: 'SUCCESS', pendingFollowUp: true } })).toMatchObject({ pollOrder: true });
    expect(planBootFlags({ ...base, activeOrder: { depositAddress: '0x1', status: 'SUCCESS', pendingFollowUp: true, followUpFailed: true } })).toMatchObject({ pollOrder: false });
  });

  it('非法输入 → 全部 false + 上锁（lifecycle 的 fail-closed 约定）', () => {
    const deny = {
      serviceWorker: SERVICE_WORKER_MODES.SKIP, hasWcSessions: false,
      applySecrets: false, engageLock: false, clearLock: false, allowNetwork: false, hasActiveOrder: false, pollOrder: false
    };
    expect(planBootFlags(null)).toEqual(deny);
    // 类型不对时 lifecycle.decideBootSecretAccess 一律拒绝并上锁（宁可锁住，也不在状态不明时合回 secret）。
    expect(planBootFlags({ vaultInitialized: 'yes', vaultAvailable: true, vaultUnlocked: true, hasActiveWallet: true, lockRequired: false })).toEqual({ ...deny, engageLock: true });
  });
});

describe('Service Worker 模式（表驱动）', () => {
  const cases = [
    { input: { hasServiceWorker: false, protocol: 'https:', hostname: 'app.example' }, mode: 'skip', reason: 'no_service_worker' },
    { input: { hasServiceWorker: true, protocol: 'file:', hostname: '' }, mode: 'skip', reason: 'unsupported_protocol' },
    { input: { hasServiceWorker: true, protocol: 'capacitor:', hostname: 'localhost' }, mode: 'skip', reason: 'unsupported_protocol' },
    { input: { hasServiceWorker: true, protocol: 'http:', hostname: 'localhost' }, mode: 'unregister', reason: 'local_dev' },
    { input: { hasServiceWorker: true, protocol: 'http:', hostname: '127.0.0.1' }, mode: 'unregister', reason: 'local_dev' },
    { input: { hasServiceWorker: true, protocol: 'https:', hostname: 'app.nexus.example' }, mode: 'register', reason: 'ok' },
    { input: { hasServiceWorker: 'yes', protocol: 'https:', hostname: 'x' }, mode: 'skip', reason: BOOT_ABORT_REASONS.INVALID_STATE },
    { input: null, mode: 'skip', reason: BOOT_ABORT_REASONS.INVALID_STATE }
  ];

  for (const { input, mode, reason } of cases) {
    it(`${JSON.stringify(input)} → ${mode}`, () => {
      expect(planServiceWorkerMode(input)).toEqual({ mode, reason });
    });
  }
});

describe('监听绑定闸门（表驱动）', () => {
  const deepLinkCases = [
    { input: { bound: false, hasWindow: true, hasCapApp: true }, bind: true, reason: 'ok' },
    { input: { bound: true, hasWindow: true, hasCapApp: true }, bind: false, reason: 'already_bound' },
    { input: { bound: false, hasWindow: false, hasCapApp: true }, bind: false, reason: 'no_window' },
    { input: { bound: false, hasWindow: true, hasCapApp: false }, bind: false, reason: 'no_native_app_plugin' },
    { input: { bound: false, hasWindow: 'true', hasCapApp: true }, bind: false, reason: BOOT_ABORT_REASONS.INVALID_STATE }
  ];
  for (const { input, bind, reason } of deepLinkCases) {
    it(`深链 ${JSON.stringify(input)} → bind=${bind}`, () => {
      expect(planDeepLinkBinding(input)).toEqual({ bind, reason });
    });
  }

  const resumeCases = [
    { input: { bound: false, lockStateBound: false, hasWindow: true }, proceed: true, bindListeners: true, reason: 'ok' },
    { input: { bound: false, lockStateBound: true, hasWindow: true }, proceed: true, bindListeners: false, reason: 'security_owns_lifecycle' },
    { input: { bound: true, lockStateBound: false, hasWindow: true }, proceed: false, bindListeners: false, reason: 'already_bound' },
    { input: { bound: false, lockStateBound: false, hasWindow: false }, proceed: true, bindListeners: false, reason: 'no_window' },
    { input: null, proceed: false, bindListeners: false, reason: BOOT_ABORT_REASONS.INVALID_STATE }
  ];
  for (const { input, proceed, bindListeners, reason } of resumeCases) {
    it(`前后台恢复 ${JSON.stringify(input)} → proceed=${proceed}`, () => {
      expect(planForegroundResumeBinding(input)).toEqual({ proceed, bindListeners, reason });
    });
  }

  const delegatedCases = [
    { input: { bound: false, hasDocument: true }, bind: true, reason: 'ok' },
    { input: { bound: true, hasDocument: true }, bind: false, reason: 'already_bound' },
    { input: { bound: false, hasDocument: false }, bind: false, reason: 'no_document' },
    { input: {}, bind: false, reason: BOOT_ABORT_REASONS.INVALID_STATE }
  ];
  for (const { input, bind, reason } of delegatedCases) {
    it(`委托事件 ${JSON.stringify(input)} → bind=${bind}`, () => {
      expect(planDelegatedBinding(input)).toEqual({ bind, reason });
    });
  }
});

describe('深链排队与放行', () => {
  const cases = [
    { input: { hasUrl: true, hasWcUri: true, locked: false, hasActiveWallet: true }, action: 'dispatch' },
    { input: { hasUrl: true, hasWcUri: true, locked: true, hasActiveWallet: true }, action: 'queue' },
    { input: { hasUrl: true, hasWcUri: true, locked: false, hasActiveWallet: false }, action: 'queue' },
    { input: { hasUrl: true, hasWcUri: false, locked: false, hasActiveWallet: true }, action: 'ignore' },
    { input: { hasUrl: false, hasWcUri: true, locked: false, hasActiveWallet: true }, action: 'ignore' },
    { input: null, action: 'ignore' }
  ];
  for (const { input, action } of cases) {
    it(`${JSON.stringify(input)} → ${action}`, () => {
      expect(planIncomingAppUrl(input).action).toBe(action);
    });
  }

  it('排队放行：没排队 / 锁屏 / 无钱包都不放行', () => {
    expect(planPendingDeepLinkFlush({ hasPending: true, locked: false, hasActiveWallet: true })).toEqual({ flush: true, reason: 'ok' });
    expect(planPendingDeepLinkFlush({ hasPending: false, locked: false, hasActiveWallet: true }).flush).toBe(false);
    expect(planPendingDeepLinkFlush({ hasPending: true, locked: true, hasActiveWallet: true }).flush).toBe(false);
    expect(planPendingDeepLinkFlush({ hasPending: true, locked: false, hasActiveWallet: false }).flush).toBe(false);
    expect(planPendingDeepLinkFlush(null).flush).toBe(false);
  });
});

describe('前台恢复工作清单（表驱动）', () => {
  const base = { pollOrder: false, hasWcClient: false, wcSheetOpen: false, immediateBalanceSync: true, skipPerpAccountRefresh: false };

  const cases = [
    { name: '钱包页仅同步余额', input: { ...base, activeTab: 'wallet' }, steps: ['perp_oneclick_polling', 'wc_flush_deeplink', 'balance_sync'] },
    { name: '不立即同步余额', input: { ...base, activeTab: 'wallet', immediateBalanceSync: false }, steps: ['perp_oneclick_polling', 'wc_flush_deeplink'] },
    { name: '合约交易页：行情 + 盘口 + 账户 + 公测轮询', input: { ...base, activeTab: 'perp', perpSubView: 'trade' }, steps: ['perp_live_feed', 'perp_orderbook', 'perp_account', 'perp_oneclick_polling', 'wc_flush_deeplink', 'balance_sync'] },
    { name: '合约总览页：只刷账户', input: { ...base, activeTab: 'perp', perpSubView: 'overview' }, steps: ['perp_account', 'perp_oneclick_polling', 'wc_flush_deeplink', 'balance_sync'] },
    { name: '合约页跳过账户刷新', input: { ...base, activeTab: 'perp', perpSubView: 'trade', skipPerpAccountRefresh: true }, steps: ['perp_live_feed', 'perp_orderbook', 'perp_oneclick_polling', 'wc_flush_deeplink', 'balance_sync'] },
    { name: '限价单页刷新订单列表', input: { ...base, activeTab: 'swap', swapPanelMode: 'limit' }, steps: ['limit_orders', 'perp_oneclick_polling', 'wc_flush_deeplink', 'balance_sync'] },
    { name: '闪兑市价页不刷限价列表', input: { ...base, activeTab: 'swap', swapPanelMode: 'market' }, steps: ['perp_oneclick_polling', 'wc_flush_deeplink', 'balance_sync'] },
    { name: '在途订单可轮询 → 插在 tab 动作之后', input: { ...base, activeTab: 'swap', swapPanelMode: 'limit', pollOrder: true }, steps: ['limit_orders', 'swap_order_refresh', 'perp_oneclick_polling', 'wc_flush_deeplink', 'balance_sync'] },
    { name: 'WC 会话或面板打开 → 重连 relayer', input: { ...base, activeTab: 'wallet', hasWcClient: true }, steps: ['perp_oneclick_polling', 'wc_relay', 'wc_flush_deeplink', 'balance_sync'] },
    { name: 'WC 面板打开但无 client 也要重连', input: { ...base, activeTab: 'wallet', wcSheetOpen: true }, steps: ['perp_oneclick_polling', 'wc_relay', 'wc_flush_deeplink', 'balance_sync'] }
  ];

  for (const { name, input, steps } of cases) {
    it(name, () => {
      expect(planResumeWork(input)).toEqual({ steps, reason: 'ok' });
    });
  }

  it('非法输入 → 保守清单（不清空任何东西，仍走一次 flush/同步）', () => {
    expect(planResumeWork(null).steps).toEqual(['perp_oneclick_polling', 'wc_flush_deeplink']);
  });
});

describe('启动错误文案分类', () => {
  it('已知 code → 稳定分类；其余 → null', () => {
    expect(classifyLoadErrorNotice({ code: 'WALLET_LEGACY_SECRETS_BLOCKED' })).toBe('legacy_secrets');
    expect(classifyLoadErrorNotice({ code: 'WALLET_SECRET_SCAN_INCOMPLETE' })).toBe('scan_incomplete');
    expect(classifyLoadErrorNotice({ code: 'WALLET_SECRET_SCAN_UNAVAILABLE' })).toBe('scan_incomplete');
    expect(classifyLoadErrorNotice({ code: 'WALLET_LOAD_FAILED' })).toBeNull();
    expect(classifyLoadErrorNotice(null)).toBeNull();
  });
});
