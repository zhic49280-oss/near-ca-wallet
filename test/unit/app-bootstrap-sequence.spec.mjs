// 真实行为测试：启动清单与启动驱动循环（spy 记录真实执行顺序）。
// 断言对象是 src/domain/wallet/app-bootstrap.mjs 与 boot-plan.mjs 的真实函数，不是源码文本。
import { describe, expect, it, vi } from 'vitest';
import {
  BOOT_ACTION_BY_STEP, BOOT_ACTION_NAMES, BOOT_STEP_ORDER,
  planBootStep, bootRegisterGaps, runBootSequence
} from '../../src/domain/wallet/app-bootstrap.mjs';
import { BOOT_STEP_NAMES, runBootPlan } from '../../src/domain/wallet/boot-plan.mjs';

const fullFlags = {
  clearLock: true, allowNetwork: true, hasActiveOrder: true, pollOrder: true,
  hasWcSessions: true, serviceWorker: 'register'
};

describe('步骤清单（步骤 ↔ 动作名）', () => {
  it('顺序与 boot-plan 的 BOOT_STEPS 完全一致', () => {
    expect(BOOT_STEP_ORDER).toEqual(BOOT_STEP_NAMES);
  });

  it('每一步都有动作名，且没有多余动作名（无孤儿）', () => {
    expect(Object.keys(BOOT_ACTION_BY_STEP)).toEqual(BOOT_STEP_NAMES);
    expect(new Set(BOOT_ACTION_NAMES).size).toBe(BOOT_ACTION_NAMES.length);
  });

  it('bootRegisterGaps：缺实现按清单顺序全部报出，齐全时为空', () => {
    const full = Object.fromEntries(BOOT_ACTION_NAMES.map((name) => [name, () => {}]));
    expect(bootRegisterGaps(full)).toEqual([]);
    const partial = { ...full };
    delete partial.initState;
    delete partial.registerServiceWorker;
    expect(bootRegisterGaps(partial)).toEqual(['initState', 'registerServiceWorker']);
    expect(bootRegisterGaps(null)).toEqual(BOOT_ACTION_NAMES);
  });

  it('planBootStep 在 boot-plan 判定上附带动作名', () => {
    expect(planBootStep({ done: [], flags: {} })).toEqual({
      step: 'vault_bootstrap', done: false, abort: false, reason: 'ok',
      action: 'ensureWalletVault', unknown: false
    });
    expect(planBootStep({ done: [], flags: null })).toMatchObject({ step: null, done: true, abort: true, action: null });
  });
});

describe('runBootSequence（spy 记录真实执行顺序）', () => {
  it('执行顺序 === boot-plan 推导顺序，每步恰好一次', async () => {
    const seen = [];
    const actions = Object.fromEntries(BOOT_ACTION_NAMES.map((name) => [name, vi.fn(() => { seen.push(name); })]));
    const result = await runBootSequence({ flags: fullFlags, actions });
    expect(result.steps).toEqual(runBootPlan(fullFlags).steps);
    expect(result.steps).toEqual([
      'vault_bootstrap', 'state_init', 'load_error_toast', 'perp_prefs', 'delegated_events',
      'pull_to_refresh', 'security_lifecycle', 'foreground_resume', 'lang_bind', 'render',
      'clear_lock', 'network_refresh', 'perp_prefetch', 'swap_order_card', 'swap_order_polling',
      'auto_sync', 'wc_connect', 'service_worker_register'
    ]);
    expect(seen).toEqual(result.steps.map((step) => BOOT_ACTION_BY_STEP[step]));
    for (const name of new Set(seen)) expect(actions[name]).toHaveBeenCalledTimes(1);
  });

  it('异步执行器（vault）resolve 之前不推进下一步', async () => {
    const order = [];
    let release;
    const actions = Object.fromEntries(BOOT_ACTION_NAMES.map((name) => [name, () => { order.push(name); }]));
    actions.ensureWalletVault = () => new Promise((resolve) => { order.push('vault_start'); release = () => { order.push('vault_done'); resolve(); }; });
    const run = runBootSequence({ flags: { langRenderBound: true }, actions });
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(['vault_start']);
    release();
    await run;
    expect(order.slice(0, 3)).toEqual(['vault_start', 'vault_done', 'initState']);
  });

  it('flagsAfterStep 只在 render 之后替换标志，随后补跑联网/订单步骤', async () => {
    const seen = [];
    const flagsAfter = vi.fn((step) => (step === 'render' ? { allowNetwork: true, hasActiveOrder: true, pollOrder: true } : null));
    const actions = Object.fromEntries(BOOT_ACTION_NAMES.map((name) => [name, () => { seen.push(name); }]));
    const result = await runBootSequence({ flags: {}, actions, flagsAfterStep: flagsAfter });
    expect(result.steps).toEqual(runBootPlan({}).steps.slice(0, 10).concat([
      'network_refresh', 'perp_prefetch', 'swap_order_card', 'swap_order_polling', 'auto_sync'
    ]));
    expect(flagsAfter.mock.calls.some(([step]) => step === 'network_refresh')).toBe(true);
    expect(seen).toContain('refreshAllBalances');
  });

  it('未知动作名 → 告警后继续，不抛错也不执行', async () => {
    const warn = vi.fn();
    const actions = Object.fromEntries(BOOT_ACTION_NAMES.map((name) => [name, vi.fn()]));
    delete actions.initState;
    const result = await runBootSequence({ flags: {}, actions, warn });
    expect(warn).toHaveBeenCalledWith('[boot] unknown boot step skipped:', 'state_init', 'initState');
    expect(result.steps).toContain('state_init');
    expect(result.steps).toContain('render');
  });

  it('plan 返回 abort 时立即停止，后续动作一次都不执行', async () => {
    const actions = Object.fromEntries(BOOT_ACTION_NAMES.map((name) => [name, vi.fn()]));
    const plan = vi.fn(({ done }) => (done.length >= 2
      ? { step: null, done: true, abort: true, reason: 'aborted' }
      : { step: BOOT_STEP_NAMES[done.length], done: false, abort: false, action: BOOT_ACTION_BY_STEP[BOOT_STEP_NAMES[done.length]] }));
    const result = await runBootSequence({ plan, flags: {}, actions });
    expect(result.steps).toEqual(BOOT_STEP_NAMES.slice(0, 2));
    expect(actions.ensureWalletVault).toHaveBeenCalledTimes(1);
    expect(actions.initState).toHaveBeenCalledTimes(1);
    expect(actions.loadPerpIntervalPrefs).not.toHaveBeenCalled();
  });

  it('缺 plan → 立即中止（fail-closed）', async () => {
    const result = await runBootSequence({ plan: null, flags: {}, actions: {} });
    expect(result).toEqual({ steps: [], done: [], abort: true, reason: 'no_plan' });
  });
});
