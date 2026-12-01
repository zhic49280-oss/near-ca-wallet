import { h, Fragment, render } from 'preact';
import { useEffect, useLayoutEffect } from 'preact/hooks';

/**
 * 下单表单「派生读面」的 Preact 归属层。
 *
 * 背景：限价表单的静态 markup（输入框、币种按钮、列表卡片壳）已经由 SwapLimitView 的 Preact 渲染，
 * 但它的动态读面（目标价参考、预计获得、Gas/押金/最低额、劣于市价提示、提交按钮文案…）以前由旧分片
 * 逐节点写 `textContent` / `innerHTML` / `className`。本组件把这些节点的**内容与可用性**接管过来：
 *
 * - 宿主节点（id / class / 内联样式）仍由 SwapLimitView 持有，本组件只替换其文本子节点，
 *   因此盒模型、间距、字重等像素属性零变化；
 * - 视图模型由旧分片按 Domain（src/domain/limit/*）计算后一次性推入，UI 不重算任何判定；
 * - 输入框 `.value` 仍由旧分片的表单生命周期（resetFormFields）同步，本组件不接管用户输入，
 *   避免受控/非受控互相覆盖（AGENTS.md §4 表单双清红线）。
 */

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

function textOf(value) {
  return value === null || value === undefined ? '' : String(value);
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

export function LimitOrderFormPanel({ vm = null }) {
  // 每次视图模型变化都同步一次读面文本（Preact 只负责文本子节点）。
  useLayoutEffect(() => {
    if (!vm || typeof document === 'undefined') return;
    for (const [id, pick] of TEXT_READOUTS) {
      const host = document.getElementById(id);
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
      const host = document.getElementById(id);
      if (host) host.classList.toggle('hidden', Boolean(hiddenOf(vm)));
    }
    const warn = document.getElementById('limit-price-warning-banner');
    if (warn) {
      warn.classList.toggle('is-critical', vm.warningTone === 'critical');
      warn.classList.toggle('is-high', vm.warningTone === 'high');
    }
    const submit = document.getElementById('btn-execute-limit');
    if (submit) {
      render(h(Fragment, null, textOf(vm.submitText)), submit);
      submit.disabled = Boolean(vm.submitDisabled);
    }
    syncPillStates(vm);
    syncTabLabels(vm);
  });

  // 卸载时清空本组件写过的读面，避免离开页面后残留旧文案。
  useEffect(() => () => {
    if (typeof document === 'undefined') return;
    for (const [id] of TEXT_READOUTS) {
      const host = document.getElementById(id);
      if (host) {
        try { render(null, host); } catch (_) {}
      }
    }
  }, []);

  return null;
}

export default LimitOrderFormPanel;
