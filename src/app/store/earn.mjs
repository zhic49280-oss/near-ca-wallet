// UI 层 · Earn 质押/赎回页编排（迁移自 legacy/modules/earn.mjs）。
// 编排/状态机/防重入锁/前置校验/步进器协同全在 src/domain/earn/earn-controller.mjs；本模块只做
// 「Domain 计划 → Preact 面板/DOM 端口」的落笔与交互转发（列表卡片兜底模板只在无框架的 Node 测试里生效）。
// 宿主依赖（State/合约目录/格式化/面板挂载/路由/鉴权）由 src/app/store/earn-wiring.mjs 注入；
// 模块不再向 globalThis 发布桥。169 经 surface 的 getEarnCtrl() 取控制器，名字保持不变。

import { mountPanel } from './mount-panel.mjs';
import { EarnStakeSheetPanel, EarnValidatorsPanel } from '../components/EarnStakeSheetPanel.jsx';
import { legacyHostPort } from './host-ports.mjs';

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindEarnHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _earnCtrl = null;
  return _host;
}

function host() {
  if (!_host) throw new Error('EARN_HOST_MISSING');
  return _host;
}

// —— 宿主端口：与旧 IIFE 同名取值；未绑宿主即抛错（fail-closed） ——
const $ = (id) => host().$(id);
const getState = () => host().getState();
const getContracts = () => host().getContracts();
const getTokens = () => host().getTokens();
const t = (...args) => host().t(...args);
const escapeHtml = (...args) => host().escapeHtml(...args);
const shortenAddr = (...args) => host().shortenAddr(...args);
const formatBal = (...args) => host().formatBal(...args);
const isValidHttpsUrl = (...args) => host().isValidHttpsUrl(...args);
const earnUiFn = (name) => host().earnUiFn(name);
const getPoolIconUrl = (...args) => host().getPoolIconUrl(...args);
const formatPoolTvlDisplay = (...args) => host().formatPoolTvlDisplay(...args);
const formatPoolApyText = (...args) => host().formatPoolApyText(...args);
const formatPoolStakersText = (...args) => host().formatPoolStakersText(...args);
const formatLockTierLabel = (...args) => host().formatLockTierLabel(...args);
const setHtmlIfChanged = (...args) => host().setHtmlIfChanged(...args);
const openSheet = (...args) => host().openSheet(...args);
const showToast = (...args) => host().showToast(...args);
const refreshAllBalancesAsync = (...args) => host().refreshAllBalancesAsync(...args);
const recordWalletActivity = (...args) => host().recordWalletActivity(...args);
const renderTokenDetailSheet = () => host().renderTokenDetailSheet();
const ensureEthersLoaded = () => host().ensureEthersLoaded();
const getTxFlowChainName = (c) => {
  const fn = host().getTxFlowChainName;
  return typeof fn === 'function' ? fn(c) : String(c || '').toUpperCase();
};
const openTxPreviewModalAsync = (cfg) => (typeof host().openTxPreviewModalAsync === 'function' ? host().openTxPreviewModalAsync(cfg) : true);
const verifySecurityAuthAsync = (...args) => host().verifySecurityAuthAsync(...args);
const closeTxFlowModal = () => { if (typeof host().closeTxFlowModal === 'function') host().closeTxFlowModal(); };
const createTxStepperController = (title, steps) => (typeof host().createTxStepperController === 'function' ? host().createTxStepperController(title, steps) : null);

let _earnCtrl = null;
let _earnStakePrevTxt = '';
let _earnRefreshPrevTxt = '';
let _earnActionPrevMap = new WeakMap();


const EARN_PANELS = {
  mountEarnStakeSheetPanel: EarnStakeSheetPanel,
  mountEarnValidatorsPanel: EarnValidatorsPanel
};

function pushEarnPanel(containerEl, mountName, props) {
  const customFw = legacyHostPort('testHooks.earnFramework') || legacyHostPort('testHooks.framework');
  if (customFw && typeof customFw[mountName] === 'function') {
    return Boolean(customFw[mountName](containerEl, props));
  }
  const Panel = EARN_PANELS[mountName];
  if (!Panel) return false;
  // 面板挂载成功才归 Preact；Node/无真实 DOM 时 mountPanel 返回 false，调用方继续走 innerHTML 兜底。
  return Boolean(mountPanel(containerEl, Panel, props));
}

function setEarnText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

const partitionEarnPosition = (position) => earnUiFn('partitionStakingPositionAmounts')?.(position) ?? null;
const resolveEarnUnitRate = (pool) => earnUiFn('resolvePoolUnitRate')?.(pool, getState().staking.lockDays || 181) ?? null;
const getEarnPoolMinStake = (pool) => earnUiFn('resolveEarnPoolMinStake')?.(pool) ?? 0;
const resolveEarnMaxAmount = (pool, available) => earnUiFn('resolveEarnMaxSpend')?.({ pool, available }) ?? { ok: false };
const computeEarnOutputValue = (amount, rate) => earnUiFn('computeEarnOutputAmount')?.({ amount, rate }) ?? null;
const getEarnPoolLockupNotice = (pool) => earnUiFn('buildEarnLockupNotice')?.(pool, t) ?? '';
const buildEarnPositionItems = (wallet) => earnUiFn('buildEarnPositionItems')?.({ wallet, t, formatBal }) ?? [];
const buildEarnPoolView = (pool, wallet) => earnUiFn('buildEarnPoolViewModel')?.({ pool, wallet, contracts: getContracts(), t, formatPoolTvl: formatPoolTvlDisplay, getPoolIconUrl })
  ?? { id: pool?.id || '', apyText: '--', availBalance: null, tvlText: '--', stakersText: '--', catMeta: { label: '', cls: 'cat-staking' }, iconUrl: '' };

function earnPoolCardHtml(pool, view, selected) {
  const tokens = getTokens();
  return `<div class="staking-pool-card ${selected ? 'selected' : ''}" data-action="select-staking-pool" data-pool-id="${escapeHtml(pool.id)}"><div class="flex items-center gap-3">${tokens.renderTokenIconWithBadge({ symbol: pool.outSymbol, blockchain: pool.chain, logoURI: view.iconUrl }, 36, true)}<div class="flex flex-col"><div class="flex items-center gap-1" style="flex-wrap:wrap;"><span style="font-weight:700;color:#fff;">${escapeHtml(pool.name)}</span><span class="pool-cat-badge ${view.catMeta.cls}">${escapeHtml(view.catMeta.label)}</span></div><span style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(pool.inSymbol)} ➔ ${escapeHtml(pool.outSymbol)} · ${escapeHtml(pool.chainLabel)}</span><span style="font-size:10.5px;color:var(--text-muted);margin-top:2px;">🔒 ${escapeHtml(t('总质押', 'TVL'))}: ${escapeHtml(view.tvlText)} · 👥 ${escapeHtml(t('人数', 'Stakers'))}: ${escapeHtml(view.stakersText)}</span></div></div><div class="flex flex-col" style="text-align:right;flex-shrink:0;"><span class="text-emerald" style="font-weight:800;font-size:14px;">${escapeHtml(view.apyText)}</span><span style="font-size:11px;color:var(--text-muted);">${escapeHtml(formatBal(view.availBalance, 4))} ${escapeHtml(pool.inSymbol)}</span></div></div>`;
}

function earnPositionRowHtml(it) {
  const tokens = getTokens();
  return `<div class="flex items-center justify-between gap-2" style="padding:6px 8px;border-radius:10px;background:rgba(255,255,255,0.03);"><div class="flex items-center gap-2">${tokens.renderTokenIconWithBadge({ symbol: it.symbol, blockchain: it.chain }, 28, true)}<div class="flex flex-col"><span class="mono" style="font-weight:700;font-size:12.5px;color:#fff;">${escapeHtml(it.title)}</span><span style="font-size:11px;color:var(--text-secondary);">${escapeHtml(it.subtitle)}</span></div></div><div class="flex items-center gap-2"><span class="mono text-emerald" style="font-weight:700;font-size:12.5px;">${escapeHtml(it.amountText)}</span>${it.actionType && it.actionTarget ? `<button type="button" class="mini-action-btn" style="padding:4px 8px;font-size:11px;" data-action="earn-pos-action" data-type="${escapeHtml(it.actionType)}" data-target="${escapeHtml(it.actionTarget)}">${escapeHtml(it.actionLabel)}</button>` : ''}</div></div>`;
}

export function getEarnCtrl() {
  if (_earnCtrl) return _earnCtrl;
  const createCtrl = earnUiFn('createEarnController');
  if (!createCtrl) throw Object.assign(new Error('Earn controller unavailable'), { code: 'EARN_CONTROLLER_UNAVAILABLE' });
  _earnCtrl = createCtrl({
    getState, getContracts, t, formatBal, shortenAddr, getPoolIconUrl, formatPoolTvl: formatPoolTvlDisplay,
    getTxFlowChainName: (c) => (typeof getTxFlowChainName === 'function' ? getTxFlowChainName(c) : String(c || '').toUpperCase()),
    readSwrSnapshot: () => (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? JSON.parse(localStorage.getItem('near_ca_earn_pools_swr_v1') || 'null') : null),
    writeSwrSnapshot: (snap) => { if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') localStorage.setItem('near_ca_earn_pools_swr_v1', JSON.stringify(snap)); },
    scheduleBgRefresh: (delays) => delays.forEach((ms) => setTimeout(() => refreshAllBalancesAsync(false).catch(() => {}), ms).unref?.()),
    renderEarnView: () => renderEarnView(),
    renderTokenDetailIfOpen: () => { if ($('sheet-token-detail')?.classList?.contains('open')) renderTokenDetailSheet(); },
    openEarnSheet: () => openSheet('sheet-earn-stake'),
    setFilterPillsUi: (filter, q) => {
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('#earn-pool-filters .filter-pill').forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-filter') === filter && !q));
      }
    },
    setSearchInputUi: (v) => { if ($('earn-pool-search')) $('earn-pool-search').value = v; },
    setAmountInputUi: (v) => { if ($('earn-amount-in')) $('earn-amount-in').value = v; },
    readAmountInputUi: () => $('earn-amount-in')?.value || '',
    setEstOutUi: (txt) => setEarnText('earn-est-out', txt),
    setLockupNoticeUi: (msg) => { const el = $('earn-lockup-notice'); if (el) { el.textContent = msg; el.classList.toggle('hidden', !msg); } },
    setReceiptUi: (receipt) => {
      const rec = $('earn-tx-receipt');
      if (!rec) return;
      rec.classList.toggle('hidden', !receipt);
      const mounted = pushEarnPanel(rec, 'mountEarnStakeSheetPanel', { mode: 'receipt', receipt, isEn: getState().lang === 'en', shortenAddr });
      if (!mounted) {
        rec.innerHTML = receipt
          ? `<div class="meta-row"><span class="meta-key">${t('交易哈希', 'Transaction ID')}</span><span class="mono text-emerald">${escapeHtml(shortenAddr(receipt.txHash, 10, 8))}</span></div>${receipt.explorerUrl && isValidHttpsUrl(receipt.explorerUrl) ? `<a href="${escapeHtml(receipt.explorerUrl)}" target="_blank" rel="noopener noreferrer" class="text-cyan" style="font-size:11.5px;">${t('在区块浏览器查看 ↗', 'View on Explorer ↗')}</a>` : ''}`
          : '';
      }
    },
    setStakeBusyUi: (busy, label) => {
      const btn = $('btn-execute-stake');
      if (!btn) return;
      if (busy) { if (!btn.disabled) _earnStakePrevTxt = btn.textContent || ''; btn.disabled = true; btn.textContent = label; }
      else { btn.disabled = false; btn.textContent = _earnStakePrevTxt || label; _earnStakePrevTxt = ''; }
    },
    setRefreshBusyUi: (busy, fallbackLabel) => {
      const btn = $('btn-earn-refresh');
      if (!btn) return;
      if (!btn.dataset) btn.dataset = {};
      if (busy) {
        if (!btn.disabled) {
          const raw = String(btn.textContent || '').trim();
          if (raw && raw !== '刷新中...' && raw !== 'Refreshing...') btn.dataset.baseLabel = raw;
        }
        _earnRefreshPrevTxt = btn.dataset.baseLabel || '';
        btn.disabled = true; btn.textContent = fallbackLabel;
      } else {
        btn.disabled = false;
        btn.textContent = (btn.dataset && btn.dataset.baseLabel) || _earnRefreshPrevTxt || fallbackLabel;
      }
    },
    setActionBusyUi: (busy, { actionType, actionTarget, triggerEl, label } = {}) => {
      const btn = (triggerEl && typeof triggerEl.closest === 'function' ? triggerEl.closest('button') : triggerEl)
        || (typeof document !== 'undefined' ? Array.from(document.querySelectorAll('button[data-action="earn-pos-action"]')).find((el) => el.getAttribute('data-type') === String(actionType) && el.getAttribute('data-target') === String(actionTarget)) || null : null);
      if (!btn) return;
      if (busy) { _earnActionPrevMap.set(btn, btn.textContent || ''); btn.disabled = true; btn.textContent = label; }
      else { btn.disabled = false; btn.textContent = _earnActionPrevMap.get(btn) || ''; }
    },
    openTxPreview: (cfg) => (typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync(cfg) : true),
    verifySecurityAuth: (w, label) => verifySecurityAuthAsync(w, label),
    closeTxFlow: () => { if (typeof closeTxFlowModal === 'function') closeTxFlowModal(); },
    createTxStepper: (title, steps) => (typeof createTxStepperController === 'function' ? createTxStepperController(title, steps) : null),
    ensureEthersLoaded: () => ensureEthersLoaded(),
    recordActivity: (w, rec) => recordWalletActivity(w, rec),
    refreshBalances: (fg) => refreshAllBalancesAsync(fg),
    showToast
  });
  return _earnCtrl;
}

export function renderEarnView() {
  const plan = getEarnCtrl().buildRenderPlan();
  if (!plan) return;
  const st = getState();
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    document.querySelectorAll('#earn-pool-filters .filter-pill').forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-filter') === plan.activeFilter && !plan.searchQuery));
  }
  const searchEl = $('earn-pool-search');
  if (searchEl && searchEl.value !== plan.searchQuery) searchEl.value = plan.searchQuery;

  const myPosCard = $('earn-my-positions-card');
  const myPosList = $('earn-my-positions-list');
  if (myPosCard && myPosList) {
    myPosCard.classList.toggle('hidden', plan.posItems.length === 0);
    setEarnText('earn-my-positions-count', String(plan.posItems.length));
    if (!pushEarnPanel(myPosList, 'mountEarnValidatorsPanel', { items: plan.posItems, isEn: st.lang === 'en' })) {
      setHtmlIfChanged(myPosList, plan.posItems.map(earnPositionRowHtml).join(''));
    }
  }

  // 质押池列表的 Preact 面板挂载与无框架 innerHTML 兜底是旧层端口（170 薄桥里的 renderEarnPoolsList）。
  host().renderPoolsList($('staking-pools-list'), plan, st, buildEarnPoolView);

  const activePool = plan.activePool;
  if (!activePool) return;
  setEarnText('earn-selected-title', `${activePool.name} (${activePool.inSymbol} ➔ ${activePool.outSymbol})`);
  setEarnText('earn-avail-balance', `${formatBal(plan.avail, 5)} ${activePool.inSymbol}`);
  setEarnText('earn-in-symbol', activePool.inSymbol);
  setEarnText('earn-live-apy', formatPoolApyText(activePool));
  setEarnText('earn-tvl-val', formatPoolTvlDisplay(activePool));
  setEarnText('earn-stakers-val', formatPoolStakersText(activePool));

  const lockRow = $('earn-lock-row');
  const lockTiersEl = $('earn-lock-tiers');
  if (lockRow && lockTiersEl) {
    const isLockConvert = Boolean(activePool.isLockConvert);
    lockRow.classList.toggle('hidden', !isLockConvert);
    if (!pushEarnPanel(lockTiersEl, 'mountEarnStakeSheetPanel', { mode: 'lock-tiers', tiers: isLockConvert && Array.isArray(activePool.lockTiers) ? activePool.lockTiers : [], selectedDays: plan.lockDays, isEn: st.lang === 'en', formatLockTierLabel })) {
      lockTiersEl.innerHTML = '';
    }
  }
  setEarnText('earn-live-rate', plan.unitRateText);
  const noticeEl = $('earn-lockup-notice');
  if (noticeEl) { noticeEl.textContent = plan.lockupNotice; noticeEl.classList.toggle('hidden', !plan.lockupNotice); }
  updateEarnEstimatedOut();
}

export function syncEarnPoolsSwr(st, contracts) { return getEarnCtrl().syncPoolsSwr(st, contracts); }
export function setEarnPoolFilter(filterKey) { return getEarnCtrl().setFilter(filterKey); }
export function handleEarnPoolSearch(query, useDebounce = false) { return getEarnCtrl().handleSearch(query, useDebounce); }
export function selectEarnLockTier(days) { return getEarnCtrl().selectLockTier(days); }
export function renderEarnLockupNotice(pool) {
  const el = $('earn-lockup-notice');
  if (el) { const msg = getEarnPoolLockupNotice(pool); el.textContent = msg; el.classList.toggle('hidden', !msg); }
}
export function selectStakingPool(poolId) { return getEarnCtrl().selectPool(poolId); }
export function setEarnMaxAmount() { return getEarnCtrl().setMaxAmount(); }
export function updateEarnEstimatedOut() { return getEarnCtrl().updateEstimatedOut(); }
export function executeSelectedStake() { return getEarnCtrl().executeStake(); }
export function executeEarnPositionAction(actionType, actionTarget, customAmount = null, triggerEl = null) {
  return getEarnCtrl().executePositionAction(actionType, actionTarget, customAmount, triggerEl);
}


export const EARN_API = {
  bindEarnHost,
  renderEarnView,
  getEarnCtrl,
  syncEarnPoolsSwr,
  setEarnPoolFilter,
  handleEarnPoolSearch,
  selectEarnLockTier,
  renderEarnLockupNotice,
  selectStakingPool,
  setEarnMaxAmount,
  updateEarnEstimatedOut,
  executeSelectedStake,
  executeEarnPositionAction,
  earnPoolCardHtml,
  earnPositionRowHtml,
  buildEarnPoolView
};

// 迁移后不再向 globalThis 发布桥：唯一消费者是静态 import 本模块的 src/app/store/earn-wiring.mjs。

