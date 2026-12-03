import { h, render } from 'preact';
import { useLang } from '../store/useWalletStore.js';
import { hasRealDocument } from './realDom.js';

/**
 * Perps 资金 sheet（`#sheet-perp-funding`）渲染唯一实现。
 *
 * 分工：旧分片 `164-perps-funding` 只做「Domain 判定 + 中英成对文案 + 跨链报价/轮询/入金编排」，
 * 通过 `globalThis.__NEARCA_PERP_FUNDING_PANEL__.apply(view)` 推送视图模型；本模块负责长什么样：
 * - 12 个动态文本节点（标题/地址/可用余额/报价/手续费提示/三条错误/净到账）用 Preact `render` 落笔，
 *   同值重复推送只 diff 不新增 DOM；
 * - 3 个动作按钮（跨链充值 / Arbitrum 充值 / 提现）由本模块独占 text + disabled；
 * - 7 个 hidden 判定（modeDeposit/modeWithdraw/oneclickPanel/arbitrumPanel/oneclickEmpty/
 *   oneclickForm/spotBanner）直接消费 Domain `resolvePerpFundingSheetView().hidden`，本模块只写 classList；
 * - 2 个 tab 的 `active`。
 *
 * 外壳（`#sheet-perp-funding` 的静态结构）由 `src/app/sheets/ToolsAndChainSheets.jsx` 持有，本卡不改外壳，
 * 因此沿用 `TokenDetailPanel` 的「固定节点唯一写入者」约定。文案一律是中英成对对象 `{zh, en}`，
 * 由 `useLang()` 在渲染时选语言：切语言后旧层 `renderAll()` 重新推同一份视图模型即逐字跟随，
 * `lang` topic 恢复在线时也会自动重绘。
 *
 * 红线：本模块零 `innerHTML`、零 `createElement` 拼串、零新 class / 新 style。
 */

export const PERP_FUNDING_PANEL_KEY = '__NEARCA_PERP_FUNDING_PANEL__';

/** 动态文本节点（同一份文案可写多个节点）。id 必须与 ToolsAndChainSheets 外壳一致。 */
const TEXT_NODES = Object.freeze({
  title: ['perp-funding-sheet-title'],
  shortAddr: ['perp-oc-target-addr', 'perp-wd-dest-addr'],
  arbUsdcText: ['perp-arb-usdc-avail'],
  wdAvailText: ['perp-wd-avail'],
  wdSpotText: ['perp-wd-spot-amt'],
  originAvailText: ['perp-oc-origin-avail'],
  quoteOutText: ['perp-oc-quote-out'],
  feeWarnText: ['perp-oc-fee-warn'],
  wdNetText: ['perp-wd-net-val']
});

/** 所有者接管的节点：外壳上的 `data-i18n` 必须移除，否则 applyLanguage 会写 textContent 抢走 Preact 子树。 */
const OWNED_TEXT_NODES = new Set(['title', 'feeWarnText', 'quoteOutText', 'wdNetText']);

/** 文案为空即隐藏的节点（手续费提示只在 Domain 判定为「费用占比过高」时出现）。 */
const HIDE_WHEN_EMPTY_TEXT_NODES = new Set(['feeWarnText']);

const ERROR_NODES = Object.freeze({
  oc: ['perp-oc-error'],
  arb: ['perp-arb-error'],
  wd: ['perp-wd-error']
});

const BUTTON_NODES = Object.freeze({
  oc: 'btn-perp-oc-deposit',
  arb: 'btn-perp-arb-deposit',
  wd: 'btn-perp-withdraw'
});

/** 7 个 hidden 判定：键名与 Domain `resolvePerpFundingSheetView().hidden` 完全同名。 */
const HIDDEN_NODES = Object.freeze({
  modeDeposit: 'perp-mode-deposit',
  modeWithdraw: 'perp-mode-withdraw',
  oneclickPanel: 'perp-funding-panel-oneclick',
  arbitrumPanel: 'perp-funding-panel-arbitrum',
  oneclickEmpty: 'perp-oc-empty-state',
  oneclickForm: 'perp-oc-form',
  spotBanner: 'perp-wd-spot-banner'
});

const TAB_NODES = Object.freeze({
  oneclick: 'perp-ftab-oneclick',
  arbitrum: 'perp-ftab-arbitrum'
});

const NESTED_KEYS = ['errors', 'buttons', 'hidden'];

function doc() {
  return typeof document !== 'undefined' && document && typeof document.getElementById === 'function' ? document : null;
}

/** `{zh, en}` 成对文案按当前语言取值；纯字符串原样返回；缺失一律空串（绝不伪造文案）。 */
export function pickFundingText(text, isEn) {
  if (text === null || text === undefined) return '';
  if (typeof text === 'string') return text;
  const primary = isEn ? text.en : text.zh;
  const fallback = isEn ? text.zh : text.en;
  return String(primary === undefined || primary === null ? (fallback === undefined || fallback === null ? '' : fallback) : primary);
}

function FundingText({ text }) {
  const { isEn } = useLang();
  return pickFundingText(text, isEn);
}

/** 视图模型浅合并：`errors`/`buttons`/`hidden` 逐键合并，其余字段整体替换。 */
export function mergeFundingView(prev, patch) {
  const base = prev && typeof prev === 'object' ? prev : {};
  const next = Object.assign({}, base);
  for (const key of Object.keys(patch && typeof patch === 'object' ? patch : {})) {
    const value = patch[key];
    if (NESTED_KEYS.includes(key) && value && typeof value === 'object') {
      next[key] = Object.assign({}, base[key] || {}, value);
    } else {
      next[key] = value;
    }
  }
  return next;
}

let _view = { errors: {}, buttons: {}, hidden: {} };

function writeText(targetDoc, key, text) {
  if (text === undefined) return;
  const hasText = Boolean(pickFundingText(text, false) || pickFundingText(text, true));
  for (const id of TEXT_NODES[key]) {
    const el = targetDoc.getElementById(id);
    if (!el) continue;
    if (OWNED_TEXT_NODES.has(key) && typeof el.removeAttribute === 'function') el.removeAttribute('data-i18n');
    render(h(FundingText, { text }), el);
    if (HIDE_WHEN_EMPTY_TEXT_NODES.has(key) && el.classList) el.classList.toggle('hidden', !hasText);
  }
}

function writeError(targetDoc, key, text) {
  const hasText = Boolean(pickFundingText(text, false) || pickFundingText(text, true));
  for (const id of ERROR_NODES[key]) {
    const el = targetDoc.getElementById(id);
    if (!el) continue;
    render(h(FundingText, { text }), el);
    if (el.classList) el.classList.toggle('hidden', !hasText);
  }
}

function writeButton(targetDoc, key, spec) {
  if (!spec || typeof spec !== 'object') return;
  const btn = targetDoc.getElementById(BUTTON_NODES[key]);
  if (!btn) return;
  if (typeof btn.removeAttribute === 'function') btn.removeAttribute('data-i18n');
  btn.disabled = Boolean(spec.disabled);
  render(h(FundingText, { text: spec.text }), btn);
}

function writeHidden(targetDoc, hidden) {
  if (!hidden || typeof hidden !== 'object') return;
  for (const key of Object.keys(HIDDEN_NODES)) {
    if (hidden[key] === undefined) continue;
    const el = targetDoc.getElementById(HIDDEN_NODES[key]);
    if (el && el.classList) el.classList.toggle('hidden', Boolean(hidden[key]));
  }
}

function writeTabs(targetDoc, tab) {
  if (tab !== 'oneclick' && tab !== 'arbitrum') return;
  for (const key of Object.keys(TAB_NODES)) {
    const el = targetDoc.getElementById(TAB_NODES[key]);
    if (el && el.classList) el.classList.toggle('active', tab === key);
  }
}

/**
 * 落笔入口：`view` 的字段全部可选，多次推送按 key 合并（切换 tab / 输入数量只会推变化的按钮与错误）。
 * 无 DOM（Node 单测）时只更新内存视图并返回 false。
 */
export function applyPerpFundingPanel(view) {
  if (!view || typeof view !== 'object') return false;
  _view = mergeFundingView(_view, view);

  const targetDoc = doc();
  if (!targetDoc || !hasRealDocument(targetDoc)) return false;

  writeText(targetDoc, 'title', _view.title);
  writeText(targetDoc, 'shortAddr', _view.shortAddr);
  writeText(targetDoc, 'arbUsdcText', _view.arbUsdcText);
  writeText(targetDoc, 'wdAvailText', _view.wdAvailText);
  writeText(targetDoc, 'wdSpotText', _view.wdSpotText);
  writeText(targetDoc, 'originAvailText', _view.originAvailText);
  writeText(targetDoc, 'quoteOutText', _view.quoteOutText);
  writeText(targetDoc, 'feeWarnText', _view.feeWarnText);
  writeText(targetDoc, 'wdNetText', _view.wdNetText);

  const quoteEl = targetDoc.getElementById(TEXT_NODES.quoteOutText[0]);
  if (quoteEl && _view.quoteOutClassName !== undefined) quoteEl.className = String(_view.quoteOutClassName);

  writeError(targetDoc, 'oc', _view.errors.oc);
  writeError(targetDoc, 'arb', _view.errors.arb);
  writeError(targetDoc, 'wd', _view.errors.wd);

  writeButton(targetDoc, 'oc', _view.buttons.oc);
  writeButton(targetDoc, 'arb', _view.buttons.arb);
  writeButton(targetDoc, 'wd', _view.buttons.wd);

  writeHidden(targetDoc, _view.hidden);
  writeTabs(targetDoc, _view.tab);
  return true;
}

/** 当前内存视图（只读快照，供诊断/测试断言旧层实际推送了什么）。 */
export function getPerpFundingPanelView() {
  return Object.assign({}, _view, {
    errors: Object.assign({}, _view.errors),
    buttons: Object.assign({}, _view.buttons),
    hidden: Object.assign({}, _view.hidden)
  });
}

// 旧分片是经典脚本，无法 import ES 模块：独立全局键是两者唯一的过渡桥（与 TokenDetailPanel 同约定）。
if (typeof globalThis !== 'undefined') {
  globalThis[PERP_FUNDING_PANEL_KEY] = {
    apply: applyPerpFundingPanel,
    view: getPerpFundingPanelView,
    nodes: { text: TEXT_NODES, errors: ERROR_NODES, buttons: BUTTON_NODES, hidden: HIDDEN_NODES, tabs: TAB_NODES }
  };
}

export default applyPerpFundingPanel;
