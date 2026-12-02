import { h, render } from 'preact';
import { useLang, setPanelProps, isPanelSlotRegistered } from '../store/useWalletStore.js';
import { hasRealDocument } from './realDom.js';
import {
  TokenDetailIconPanel,
  TokenDetailChainsPanel,
  TokenDetailEarnPanel
} from './RemainingIslandsPanels.jsx';

/**
 * 代币详情弹窗（`#sheet-token-detail`）视图唯一实现。
 *
 * 数据链路：旧分片 `060/061-token-detail` 只做「取钱包 → 聚合组 → 格式化」并把视图模型推进来
 * （`applyTokenDetailSheet`），组件不重算余额、USD、价格、链分组、池匹配与历史合并 ——
 * 数值与文案一律来自 Domain/旧层已算好的结果，UI 只负责长什么样。
 *
 * 外壳说明：`#token-detail-icon/title/chains/balance/usd/addr-row/addr/explorer-link/
 * breakdown-card/earn-card/earn-list/history-all-btn/price-label/price-val` 与两个 PanelSlot
 * （`token-detail-breakdown-list`、`token-detail-history-list`）由 sheet 外壳
 * （`src/app/sheets/CoreSheets.jsx`）持有，本轮不在改动白名单；本模块是该批固定节点的**唯一写入者**
 * （`main.jsx` 同样不在白名单，无法新增 `mountTokenDetailSheet`，故用独立全局键发布，
 * 与 `NearStoragePanel` / `__NEARCA_PREACT_PERP_TICKET__` 同一约定）。
 *
 * 红线：不写 `innerHTML`（列表一律 Preact 渲染 / PanelSlot props），因此切语言、刷新余额
 * 只会 diff 更新，不会出现第二份 DOM；静态文案走 `t(zh, en)`，随 `applyLanguage()` 的 `lang` topic 重绘。
 */
export const TOKEN_DETAIL_SHEET_KEY = '__NEARCA_TOKEN_DETAIL_SHEET__';

/** 外壳固定节点（id 必须与 `CoreSheets.jsx` 保持一致，本卡不得改外壳）。 */
const NODE = Object.freeze({
  icon: 'token-detail-icon',
  title: 'token-detail-title',
  chains: 'token-detail-chains',
  balance: 'token-detail-balance',
  usd: 'token-detail-usd',
  addrRow: 'token-detail-addr-row',
  addr: 'token-detail-addr',
  explorer: 'token-detail-explorer-link',
  breakdownCard: 'token-detail-breakdown-card',
  earnCard: 'token-detail-earn-card',
  earnList: 'token-detail-earn-list',
  historyAll: 'token-detail-history-all-btn',
  priceLabel: 'token-detail-price-label',
  priceVal: 'token-detail-price-val'
});

const SLOT = Object.freeze({
  breakdown: 'token-detail-breakdown-list',
  history: 'token-detail-history-list'
});

function node(key) {
  if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return null;
  return document.getElementById(NODE[key]);
}

let _warnedMissingSlot = false;

/** PanelSlot 已在 App 树中注册时按 id 推 props（唯一写入者），否则保持原样（Node / 无外壳环境）。 */
function pushSlotProps(slotId, props) {
  if (!slotId) return false;
  if (!isPanelSlotRegistered(slotId)) {
    if (!_warnedMissingSlot) {
      _warnedMissingSlot = true;
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[token-detail] PanelSlot 尚未注册，跳过 props 推送:', slotId);
      }
    }
    return false;
  }
  setPanelProps(slotId, props || {});
  return true;
}

/**
 * 纯文字节点：用于固定 id 的叶子文本。走 Preact 渲染，语言切换由 `useLang()` 驱动，
 * 不依赖旧分片再次推送（`applyLanguage()` → `lang` topic）。
 */
function SheetLabel({ zh, en }) {
  const { isEn } = useLang();
  return isEn ? en : zh;
}

/** 链胶囊：`全部网络` 文案必须随语言切换，其余胶囊（如 `NEAR · 12.5`）是链名 + 数值，与语言无关。 */
function ChainsHost({ items = [], activeChain = 'all', onSelectChain }) {
  const { t } = useLang();
  const mapped = (Array.isArray(items) ? items : []).map((item) => (
    item && item.chain === 'all'
      ? { chain: 'all', label: t('全部网络', 'All Networks') }
      : item
  ));
  if (mapped.length === 0) return null;
  return h(TokenDetailChainsPanel, { items: mapped, activeChain, onSelectChain });
}

/** 底部实时参考价标签：`SYMBOL 实时参考价` / `SYMBOL Live Price`。 */
function PriceLabelHost({ symbol = '' }) {
  const { t } = useLang();
  return `${symbol} ${t('实时参考价', 'Live Price')}`;
}

/**
 * 把视图模型落到代币详情弹窗外壳的固定节点（唯一写入者）。
 *
 * @param {object} vm
 * @param {string} vm.symbol                     代币符号（标题/价格标签/图标）
 * @param {object} vm.icon                       { symbol, blockchain, showChainBadge }
 * @param {object} vm.chains                     { items:[{chain,label}], activeChain, onSelectChain }
 * @param {string} vm.balanceText                余额文案（Domain 已格式化，未知为 '--'）
 * @param {string} vm.usdText                    USD 估值文案（未知为 '--'）
 * @param {boolean} vm.addrVisible               单链筛选时显示收款地址行
 * @param {string} vm.addrText                   收款地址（未知为 '--'）
 * @param {string} vm.explorerHref               区块浏览器地址链接（无效时为 '#'）
 * @param {boolean} vm.explorerVisible           是否存在有效浏览器链接
 * @param {boolean} vm.breakdownVisible          `全部网络` 下展示分链余额
 * @param {object} vm.breakdown                  TokenBreakdownPanel props
 * @param {boolean} vm.earnVisible               是否匹配到赚币池
 * @param {object} vm.earn                       TokenDetailEarnPanel props
 * @param {boolean} vm.historyAllVisible         是否有历史记录可查看全部
 * @param {object} vm.history                    TokenHistoryPanel props
 * @param {string} vm.priceText                  实时参考价文案（未知为 '--'）
 * @returns {boolean} 是否已落笔（无 DOM 环境返回 false）
 */
export function applyTokenDetailSheet(vm = {}) {
  const view = vm || {};
  if (!hasRealDocument()) return false;

  const iconEl = node('icon');
  if (iconEl) render(h(TokenDetailIconPanel, view.icon || {}), iconEl);

  const titleEl = node('title');
  if (titleEl) render(h(SheetLabel, { zh: String(view.symbol || ''), en: String(view.symbol || '') }), titleEl);

  const chainsEl = node('chains');
  if (chainsEl) render(h(ChainsHost, view.chains || { items: [] }), chainsEl);

  const balanceEl = node('balance');
  if (balanceEl) render(String(view.balanceText === undefined || view.balanceText === null ? '--' : view.balanceText), balanceEl);

  const usdEl = node('usd');
  if (usdEl) render(String(view.usdText === undefined || view.usdText === null ? '--' : view.usdText), usdEl);

  const addrRowEl = node('addrRow');
  if (addrRowEl) addrRowEl.classList.toggle('hidden', !view.addrVisible);

  const addrEl = node('addr');
  if (addrEl) render(String(view.addrText || '--'), addrEl);

  const explorerEl = node('explorer');
  if (explorerEl) {
    explorerEl.href = view.explorerVisible && view.explorerHref ? view.explorerHref : '#';
    explorerEl.classList.toggle('hidden', !view.explorerVisible);
  }

  const breakdownCardEl = node('breakdownCard');
  if (breakdownCardEl) breakdownCardEl.classList.toggle('hidden', !view.breakdownVisible);
  pushSlotProps(SLOT.breakdown, view.breakdown || { entries: [], symbol: view.symbol || '' });

  const earnCardEl = node('earnCard');
  if (earnCardEl) earnCardEl.classList.toggle('hidden', !view.earnVisible);
  const earnListEl = node('earnList');
  if (earnListEl) render(h(TokenDetailEarnPanel, view.earn || { pools: [] }), earnListEl);

  const historyAllEl = node('historyAll');
  if (historyAllEl) historyAllEl.classList.toggle('hidden', !view.historyAllVisible);
  pushSlotProps(SLOT.history, view.history || { items: [], symKey: '' });

  const priceLabelEl = node('priceLabel');
  if (priceLabelEl) render(h(PriceLabelHost, { symbol: String(view.symbol || '') }), priceLabelEl);

  const priceValEl = node('priceVal');
  if (priceValEl) render(String(view.priceText || '--'), priceValEl);

  return true;
}

// 旧分片（经典脚本）无法 import ES 模块，只能通过独立全局键取到本模块的落笔入口。
// 因为 bundle 顶层 IIFE 会把窗口上的框架对象覆盖成命名导出集合，这里不复用框架对象。
if (typeof globalThis !== 'undefined') {
  globalThis[TOKEN_DETAIL_SHEET_KEY] = {
    apply: applyTokenDetailSheet,
    nodes: NODE,
    slots: SLOT
  };
}

export default applyTokenDetailSheet;
