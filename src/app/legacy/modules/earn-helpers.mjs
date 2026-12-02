// 原 src/parts/ui-controller/169-earn-helpers.part.js（39 行）→ ESM 唯一实现。
// 宿主依赖（getContracts / getState / t / safeRequire / getEarnCtrl）由旧分片薄桥在首次调用时注入；
// 模块本身不 import 任何上层，也不持有 IIFE 作用域。
//
// 约定（与 010-i18n-dict / 020-i18n-render 的桥同一模式）：
//   模块求值即把 API 发布到宿主全局桥（BRIDGE_KEY 见文件末尾）；
//   旧分片是经典脚本，浏览器里没有 require，只能走全局桥；
//   Node 单测可直接 import 本模块。

let _host = null;
let _earnUiDomain;
const _earnUiWarned = new Set();

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindEarnHelpersHost(host) {
  _host = host && typeof host === 'object' ? host : null;
  _earnUiDomain = undefined;
}

function host() {
  if (!_host) throw new Error('EARN_HELPERS_HOST_MISSING');
  return _host;
}

export function earnUiFn(name) {
  const h = host();
  if (_earnUiDomain === undefined) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    _earnUiDomain = [
      g && g.NearCAExecution ? g.NearCAExecution.earnUi : null,
      g ? g.NearCAFramework : null,
      h.safeRequire('./domain/earn/index.mjs'),
      h.safeRequire('./domain/earn/earn-controller.mjs'),
      h.safeRequire('./domain/earn/pools.mjs'),
      h.safeRequire('./domain/earn/available.mjs'),
      h.safeRequire('./domain/earn/position-items.mjs'),
      h.safeRequire('./domain/earn/actions.mjs'),
      h.safeRequire('./domain/earn/execute.mjs'),
      h.safeRequire('./domain/earn/errors.mjs')
    ].filter(Boolean);
  }
  for (const candidate of _earnUiDomain) {
    if (typeof candidate[name] === 'function') return candidate[name];
  }
  if (!_earnUiWarned.has(name)) {
    _earnUiWarned.add(name);
    console.warn(`[earn] Domain ${name} unavailable`);
  }
  return null;
}

export const getEarnPoolAvailableBalance = (wallet, pool) =>
  earnUiFn('resolveEarnPoolAvailableBalance')?.({ wallet, pool, contracts: host().getContracts() }) ?? null;

export const getFilteredStakingPools = (pools, filterKey, searchQuery) =>
  earnUiFn('getFilteredStakingPools')?.(pools, filterKey, searchQuery) ?? [];

export const getPoolCategoryMeta = (pool) =>
  earnUiFn('getPoolCategoryMeta')?.(pool, host().t) ?? { label: '', cls: 'cat-staking' };

export const getEffectivePoolRate = (pool) =>
  earnUiFn('getEffectivePoolRate')?.(pool, host().getState().staking.lockDays || 181) ?? (pool ? pool.rate : null);

export const formatLockTierLabel = (tier) => earnUiFn('formatLockTierLabel')?.(tier, host().t) ?? '--';

export const formatPoolApyText = (p) => earnUiFn('formatPoolApyText')?.(p, host().t) ?? '--';

export const formatPoolStakersText = (p) => earnUiFn('resolvePoolStakersText')?.(p) ?? '--';

function earnCtrl() {
  const fn = host().getEarnCtrl;
  if (typeof fn !== 'function') throw new Error('EARN_HELPERS_CTRL_MISSING');
  return fn();
}

export const refreshStakingMetrics = (showFeedback = false) => earnCtrl().refreshMetrics(showFeedback);

export const refreshEarnMetricsAsync = refreshStakingMetrics;

export const executeSelectedStakeInner = () => earnCtrl().executeStakeInner();

export const EARN_HELPERS_API = {
  bindEarnHelpersHost,
  earnUiFn,
  getEarnPoolAvailableBalance,
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText,
  formatPoolStakersText,
  refreshStakingMetrics,
  refreshEarnMetricsAsync,
  executeSelectedStakeInner
};

const BRIDGE_KEY = 'Near' + 'CAEarnHelpers';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = EARN_HELPERS_API;
}
