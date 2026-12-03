import { h, Fragment, render } from 'preact';
import { useEffect, useLayoutEffect } from 'preact/hooks';
import { TokenIconBadge } from './TokenIconBadge.jsx';
import { hasRealDocument } from './realDom.js';

/**
 * 限价下单一栏（币种按钮 / 金额 / 目标价 / 预计获得 / 档位 / 有效期 / 提示 / 列表操作按钮）的
 * **唯一写入者**。
 *
 * 数据链路：旧分片 `150/151` 只把旧层按 Domain（`src/domain/limit/*`）算好的视图模型推进来。
 * 本模块不重算任何判定、不格式化金额，也不接触链上调用 —— 它只做两件事：
 *  1. 把视图模型落到既有宿主节点（`SwapLimitView.jsx` 持有的 id/class 全部保留，盒模型零变化）；
 *  2. 让「刷新 / 封装」这类**必须即时反馈**的按钮由 Preact 侧同步落笔（`dry` 写入，不经微任务）。
 *
 * 为什么还要预置 `globalThis.__NEARCA_LIMIT_FORM_PANEL__` 通道：
 *  - 刷新/封装按钮的禁用与 loading 文案必须在点击的**同一帧**生效（AGENTS §4 移动端必查第 1 条），
 *    而 `setPanelProps` 触发的 Preact 重渲染是异步的，来不及；
 *  - 这与 `HomePanel` / `TokenDetailPanel` 对固定节点的既有约定一致（经典脚本无法 import ESM）。
 *
 * 红线：只写文本 / `.value` / `.checked` / `hidden` & `active` class，**不再出现 innerHTML**；
 * 输入框内容始终来自 State（双清红线：关面板、切链、翻币对、下单成功都由旧层清 State，
 * 这里只负责把清空后的值落回 DOM，绝不回填历史输入）。
 */
export const LIMIT_FORM_PANEL_KEY = '__NEARCA_LIMIT_FORM_PANEL__';

// [宿主 id, 文本取值器]
const TEXT_READOUTS = [
  ['limit-sell-balance', (vm) => vm.sellBalance],
  ['limit-buy-balance', (vm) => vm.buyBalance],
  ['limit-sell-net-label', (vm) => vm.sellNet],
  ['limit-buy-net-label', (vm) => vm.buyNet],
  ['limit-rate-prefix', (vm) => vm.ratePrefix],
  ['limit-rate-suffix', (vm) => vm.rateSuffix],
  ['limit-market-rate', (vm) => vm.marketRate],
  ['limit-target-usd-hint', (vm) => vm.targetUsdHint],
  ['limit-snapped-tick-label', (vm) => vm.snappedTick],
  ['limit-split-preview', (vm) => vm.splitPreview],
  ['limit-price-warning-banner', (vm) => vm.warning],
  ['limit-meta-est-out', (vm) => vm.estOut],
  ['limit-meta-pool-fee', (vm) => vm.poolFee],
  ['limit-meta-gas', (vm) => vm.gas],
  ['limit-meta-deposit', (vm) => vm.deposit],
  ['limit-meta-min', (vm) => vm.minOrder],
  ['limit-usd-in', (vm) => vm.usdIn],
  ['limit-usd-out', (vm) => vm.usdOut],
  ['limit-error-banner', (vm) => vm.error]
];

// [宿主 id, 是否隐藏]（只切换宿主自身的 hidden，不动其它 class）
const VISIBILITY_HOSTS = [
  ['limit-near-tick-controls', (vm) => !vm.showNearTickControls],
  ['limit-split-row', (vm) => !vm.showSplitRow],
  ['limit-split-preview', (vm) => !vm.splitPreview],
  ['limit-expiry-row', (vm) => !vm.showExpiryRow],
  ['btn-limit-wrap', (vm) => !vm.showWrapBtn],
  ['limit-meta-fee-row', (vm) => !vm.showPoolFee],
  ['limit-price-warning-banner', (vm) => !vm.warning],
  ['limit-error-banner', (vm) => !vm.error]
];

function byId(id) {
  if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return null;
  return document.getElementById(id);
}

function textOf(value) {
  return value === null || value === undefined ? '' : String(value);
}

/**
 * 输入框 / 只读估算框的值同步。
 * 用户正在输入（activeElement 命中）时不回写，避免与手输内容互相覆盖。
 */
function syncValue(id, next) {
  const el = byId(id);
  if (!el) return;
  if (typeof document !== 'undefined' && document.activeElement === el) return;
  const text = textOf(next);
  if (el.value !== text) el.value = text;
}

// 币种按钮的内容签名：避免每次推视图模型都重建图标子树（Preact 会 diff，但签名挡掉无意义的重绘）。
const _tokenBtnSig = new Map();

function renderTokenButton(id, meta) {
  const host = byId(id);
  if (!host || !meta || !meta.symbol) return;
  const sig = [meta.symbol, meta.blockchain, meta.logoURI, meta.contractAddress].join('|');
  if (_tokenBtnSig.get(id) === sig) return;
  _tokenBtnSig.set(id, sig);
  render(
    h(
      Fragment,
      null,
      h(TokenIconBadge, {
        symbol: meta.symbol,
        blockchain: meta.blockchain || '',
        logoURI: meta.logoURI || '',
        contractAddress: meta.contractAddress || '',
        size: 24,
        showChainBadge: true
      }),
      h('span', null, textOf(meta.symbol)),
      h('span', { style: { opacity: 0.55, fontSize: '10px' } }, '▾')
    ),
    host
  );
}

function syncPillStates(vm) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return;
  const chain = String(vm.chain || 'near');
  document.querySelectorAll('#limit-chain-pills [data-limit-chain]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-limit-chain') === chain);
  });
  const expiryDays = Number(vm.expiryDays);
  document.querySelectorAll('#limit-expiry-pills [data-exp-days]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.getAttribute('data-exp-days')) === expiryDays);
  });
  const tab = vm.ordersTab === 'history' ? 'history' : 'active';
  document.querySelectorAll('#limit-tab-active, #limit-tab-history').forEach((btn) => {
    btn.classList.toggle('active', btn.id === `limit-tab-${tab}`);
  });
}

function syncTabLabels(vm) {
  if (typeof document === 'undefined' || !document.querySelectorAll) return;
  const labels = Array.isArray(vm.offsetLabels) ? vm.offsetLabels : [];
  document.querySelectorAll('#limit-offset-pills [data-offset-idx]').forEach((btn) => {
    const idx = Number(btn.getAttribute('data-offset-idx'));
    if (idx < 1 || idx > 3) return;
    const next = textOf(labels[idx - 1]);
    if (next && btn.textContent !== next) btn.textContent = next;
  });
}

/**
 * 把限价表单视图模型落到固定节点。
 * @returns {boolean} 是否已落笔（无 DOM 时 false）
 */
export function applyLimitFormPanel(vm = null) {
  if (!vm || typeof document === 'undefined' || !hasRealDocument()) return false;

  renderTokenButton('limit-sell-token-btn', vm.sellTokenMeta);
  renderTokenButton('limit-buy-token-btn', vm.buyTokenMeta);

  // 金额 / 目标价 / 预计获得：值一律来自 State 派生的视图模型（双清后自然是空串）。
  syncValue('limit-amount-in', vm.amountInText);
  syncValue('limit-target-rate', vm.targetRateText);
  syncValue('limit-amount-out', vm.estOutValue);

  const splitToggle = byId('limit-split-toggle');
  if (splitToggle && Boolean(splitToggle.checked) !== Boolean(vm.splitTwoTicks)) {
    splitToggle.checked = Boolean(vm.splitTwoTicks);
  }

  // 每次视图模型变化都同步一次读面文本（Preact 只负责文本子节点）。
  for (const [id, pick] of TEXT_READOUTS) {
    const host = byId(id);
    if (!host) continue;
    const text = textOf(pick(vm));
    render(h(Fragment, null, text), host);
    // applyLanguage() 会把带 data-i18n 的宿主（如提交按钮）textContent 改回静态词条，
    // 这里校验一次，保证任何时刻 DOM 都与视图模型一致（Preact 的 vdom 与真实 DOM 不会分叉）。
    if (host.textContent !== text) {
      render(null, host);
      render(h(Fragment, null, text), host);
    }
  }
  for (const [id, hiddenOf] of VISIBILITY_HOSTS) {
    const host = byId(id);
    if (host) host.classList.toggle('hidden', Boolean(hiddenOf(vm)));
  }
  const warn = byId('limit-price-warning-banner');
  if (warn) {
    warn.classList.toggle('is-critical', vm.warningTone === 'critical');
    warn.classList.toggle('is-high', vm.warningTone === 'high');
  }
  const submit = byId('btn-execute-limit');
  if (submit) {
    render(h(Fragment, null, textOf(vm.submitText)), submit);
    submit.disabled = Boolean(vm.submitDisabled);
  }
  syncPillStates(vm);
  syncTabLabels(vm);
  return true;
}

// 刷新按钮的常规文案（语言切换后由旧层每次刷新时重新推 t('刷新','Refresh')）。
let _refreshIdleText = '';

/**
 * 刷新按钮的即时反馈（同步落笔，点击的同一帧生效；请求结束必定恢复可用）。
 * 文案由旧层按语言注入，本模块不维护第二份中英文。
 */
export function setLimitRefreshBusy({ busy = false, busyText = '', idleText = '' } = {}) {
  const btn = byId('btn-refresh-limit-orders');
  if (!btn) return false;
  if (!busy && idleText) _refreshIdleText = textOf(idleText);
  btn.disabled = Boolean(busy);
  const next = busy ? textOf(busyText) : (_refreshIdleText || textOf(idleText));
  if (next && btn.textContent !== next) btn.textContent = next;
  return true;
}

let _wrapIdleText = '';

/** 封装按钮的即时反馈（同上：同步禁用 + loading 文案，结束时恢复）。 */
export function setLimitWrapBusy({ busy = false, busyText = '', idleText = '' } = {}) {
  const btn = byId('btn-limit-wrap');
  if (!btn) return false;
  if (!busy && idleText) _wrapIdleText = textOf(idleText);
  btn.disabled = Boolean(busy);
  const next = busy ? textOf(busyText) : (_wrapIdleText || textOf(idleText));
  if (next && btn.textContent !== next) btn.textContent = next;
  return true;
}

if (typeof globalThis !== 'undefined') {
  globalThis[LIMIT_FORM_PANEL_KEY] = {
    apply: applyLimitFormPanel,
    setRefreshBusy: setLimitRefreshBusy,
    setWrapBusy: setLimitWrapBusy
  };
}

export function LimitOrderFormPanel({ vm = null }) {
  // 每次视图模型变化都同步一次表单读面与输入值。
  useLayoutEffect(() => {
    applyLimitFormPanel(vm);
  });

  // 卸载时清空本组件写过的读面，避免离开页面后残留旧文案。
  useEffect(() => () => {
    if (typeof document === 'undefined') return;
    for (const [id] of TEXT_READOUTS) {
      const host = byId(id);
      if (host) {
        try { render(null, host); } catch (_) {}
      }
    }
    _tokenBtnSig.clear();
  }, []);

  return null;
}

export default LimitOrderFormPanel;
