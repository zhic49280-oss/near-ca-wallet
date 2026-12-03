// UI 层 · 启动/前台恢复/深链/事件委派编排（原 src/app/legacy/surface/lifecycle.mjs 的最终落点）。
//
// 迁移前它是旧 IIFE 作用域的「最后一屏」：直接 import 各 surface 里的渲染与视图函数。surface 层
// 正在逐批删除，若继续静态 import 其它 surface 会形成 store ↔ surface 的环（depcruise no-circular）。
// 因此本模块只保留编排，跨 surface 的能力改为「组合根注入端口」（installLifecyclePorts）：
//   - 组合根（src/app/composition/nearca-ui.mjs）在求值末尾把各 surface / store 的真实函数一次性注入；
//   - 未注入时端口为 no-op（fail-closed），绝不伪造状态或远端结果。
// 具体编排仍依赖 Domain：Domain 的判定（lifecycle / boot-plan / app-bootstrap）经静态 ESM import 解析；
// 缺失时不恢复、不轮询、不重载，并留痕一次（与原实现一致）。

import { ensureFeatureLoaded, ensureTabFeatureLoaded, isFeatureLoaded } from './feature-loader.mjs';
import { shared } from './legacy-shared-state.mjs';
import { $, getInfra, getState, renderConfirmDialogSheet, showToast, t } from './legacy-core.mjs';
import * as walletLifecycleDomain from '../../domain/wallet/lifecycle.ts';
import * as walletBootPlanDomain from '../../domain/wallet/boot-plan.ts';
import * as walletAppBootstrapDomain from '../../domain/wallet/app-bootstrap.ts';
import { splitWalletState } from '../../domain/wallet/wallet-record.ts';

const root = globalThis;

/**
 * 注入生命周期端口（幂等；每次覆盖，测试可注入 spy 后还原）。
 * 端口键与下方 `port('name')` / `getPortValue('name')` 一致；值必须是真实函数引用。
 */
export function installLifecyclePorts(next) {
  _ports = next && typeof next === 'object' ? next : Object.create(null);
  return _ports;
}
export function patchLifecyclePorts(next) {
  if (next && typeof next === 'object') Object.assign(_ports, next);
  return _ports;
}

let _ports = Object.create(null);
const portFn = (name) => {
  const fn = _ports[name];
  return typeof fn === 'function' ? fn : null;
};
const port = (name) => function lifecyclePortCall(...args) {
  const fn = portFn(name);
  return fn ? fn(...args) : undefined;
};
const portValue = (name, fallback = null) => {
  const fn = portFn(name);
  return fn ? fn() : fallback;
};

// 组合根注入的跨 surface 端口（同名前缀保持调用点逐字不变）。
const renderDAppApproveSheet = port('renderDAppApproveSheet');
const renderDAppCatalog = port('renderDAppCatalog');
const renderEarnView = port('renderEarnView');
const renderContactsList = port('renderContactsList');
const renderHubView = port('renderHubView');
const renderMiningNetworkBar = port('renderMiningNetworkBar');
const renderMiningPoolSelector = port('renderMiningPoolSelector');
const renderMiningTelemetry = port('renderMiningTelemetry');
const renderMiningWatchlist = port('renderMiningWatchlist');
const renderNearAccountSummary = port('renderNearAccountSummary');
const renderNearStorageList = port('renderNearStorageList');
const renderSolRentList = port('renderSolRentList');
const refreshLimitOrdersAsync = port('refreshLimitOrdersAsync');
const renderLimitOrderView = port('renderLimitOrderView');
const renderOnboardingVisibility = port('renderOnboardingVisibility');
const renderWalletSwitcherList = port('renderWalletSwitcherList');
const setBackupRevealState = port('setBackupRevealState');
const loadPerpIntervalPrefs = port('loadPerpIntervalPrefs');
const pausePerpRealtime = port('pausePerpRealtime');
const refreshPerpDataAsync = port('refreshPerpDataAsync');
const refreshPerpOrderbookAndCandlesAsync = port('refreshPerpOrderbookAndCandlesAsync');
const renderPerpFundingSheet = port('renderPerpFundingSheet');
const renderPerpMarketsSheet = port('renderPerpMarketsSheet');
const renderPerpView = port('renderPerpView');
const resumePerpOneClickDepositPolling = port('resumePerpOneClickDepositPolling');
const startPerpLiveFeed = port('startPerpLiveFeed');
const clearAppLock = port('clearAppLock');
const engageAppLock = port('engageAppLock');
const initAppSecurityLifecycle = port('initAppSecurityLifecycle');
const isAppLocked = port('isAppLocked');
const shouldEnableAppLockForWallet = port('shouldEnableAppLockForWallet');
const handleSendRecipientInput = port('handleSendRecipientInput');
const updateSendRoutePreview = port('updateSendRoutePreview');
const renderSwapView = port('renderSwapView');
const getSwapHistoryItems = port('getSwapHistoryItems');
const hasPendingSwapFollowUp = port('hasPendingSwapFollowUp');
const refreshActiveSwapOrderStatus = port('refreshActiveSwapOrderStatus');
const renderSwapOrderCard = port('renderSwapOrderCard');
const renderTokenPickerList = port('renderTokenPickerList');
const startOrderStatusPolling = port('startOrderStatusPolling');
const initHomePullToRefresh = port('initHomePullToRefresh');
const openTxDetailSheet = port('openTxDetailSheet');
const refreshAllBalancesAsync = port('refreshAllBalancesAsync');
const renderHeaderAndHero = port('renderHeaderAndHero');
const renderReceiveSheet = port('renderReceiveSheet');
const renderTokenDetailSheet = port('renderTokenDetailSheet');
const renderTxDetailSheet = port('renderTxDetailSheet');
const renderTxHistorySheet = port('renderTxHistorySheet');
const renderUnifiedAssetList = port('renderUnifiedAssetList');
const resumeAutoPriceAndBalanceSyncOnActive = port('resumeAutoPriceAndBalanceSyncOnActive');
const startAutoPriceAndBalanceSync = port('startAutoPriceAndBalanceSync');
const ensureWcReady = port('ensureWcReady');
const extractWcPairingUri = port('extractWcPairingUri');
const handleIncomingWcDeepLink = port('handleIncomingWcDeepLink');
const reconnectWcRelayerIfNeeded = port('reconnectWcRelayerIfNeeded');
const renderWcCards = port('renderWcCards');
const renderWcSessions = port('renderWcSessions');
// 值型端口（可变对象/数组）：每次调用取当前引用，避免在注入时快照导致状态滞后。
const getAppLockState = () => portValue('getAppLockState');
const getLastTokenDetailMergedItems = () => portValue('getLastTokenDetailMergedItems', []);

let _delegatedListenersBound = false;
let _foregroundResumeBound = false;
let _deepLinkListenersBound = false;
let _pendingWcDeepLink = '';
let _lastResumeWalletId = '';
let _langRenderBound = false;
let _capAppBackgrounded = false;
let _warnedLifecycleBridge = false;

// 生命周期与启动编排纯判定在 Domain（lifecycle.mjs / boot-plan.mjs / app-bootstrap.mjs），直接静态 import。
let _walletLifecycleDomain = undefined;
function domainModules() {
  if (_walletLifecycleDomain === undefined) {
    _walletLifecycleDomain = [walletLifecycleDomain, walletBootPlanDomain, walletAppBootstrapDomain].filter(Boolean);
    if (!_walletLifecycleDomain.length) console.warn('[lifecycle] Domain lifecycle unavailable; resume/polling disabled (fail-closed)');
  }
  return _walletLifecycleDomain;
}
function lifecycleFn(name) {
  const owner = domainModules().find((module) => module && typeof module[name] === 'function');
  return owner ? owner[name] : null;
}

// boot-plan 调用：缺桥返回 null，调用点各自按“这一步不做”处理。
function bootPlan(name, input) { const fn = lifecycleFn(name); return fn ? fn(input) : null; }
// UI 层生命周期模块：浏览器由 src/app/lifecycle/index.mjs 在 framework-ui 求值时发布到全局，
// 旧分片是经典脚本无法 import ESM；Node 旧单测没有 DOM，绑定/恢复路径不会走到这里。
function lifecycleModule(feature) {
  const host = typeof globalThis !== 'undefined' ? globalThis : null;
  const mod = host && host.__NEARCA_LIFECYCLE__;
  if (mod) return mod;
  if (!_warnedLifecycleBridge) {
    _warnedLifecycleBridge = true;
    console.warn('[lifecycle] UI lifecycle module unavailable (' + feature + '); action skipped (fail-closed)');
  }
  return null;
}
function isVaultUnlockedNow(st) { return Boolean(st && st.vault && typeof st.vault.isUnlocked === 'function' && st.vault.isUnlocked()); }
function isAppInBackground() { return Boolean((typeof document !== 'undefined' && document.hidden) || _capAppBackgrounded); }
function setCapAppBackgrounded(bg) { _capAppBackgrounded = Boolean(bg); }

// 前台恢复 / 深链：闸门与清单顺序全部来自 Domain（lifecycle / boot-plan），这里只执行动作与挂监听器。
function dispatchWcDeepLink(rawUrl) {
  if (typeof handleIncomingWcDeepLink !== 'function') return false;
  handleIncomingWcDeepLink(rawUrl, {}).catch(() => {});
  return true;
}
function flushPendingWcDeepLink() {
  if (!_pendingWcDeepLink) return false;
  const plan = bootPlan('planPendingDeepLinkFlush', { hasPending: true, locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), hasActiveWallet: Boolean(getState() && getState().getActiveWallet()) });
  if (!plan || plan.flush !== true) return false;
  const rawUrl = _pendingWcDeepLink; _pendingWcDeepLink = '';
  return dispatchWcDeepLink(rawUrl);
}
function handleIncomingAppUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  const wcUri = typeof extractWcPairingUri === 'function' ? extractWcPairingUri(clean) : (/^wc:/i.test(clean) ? clean : '');
  if (!wcUri) return false;
  const plan = bootPlan('planIncomingAppUrl', { hasUrl: true, hasWcUri: true, locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), hasActiveWallet: Boolean(getState() && getState().getActiveWallet()) });
  // 锁屏 / 无钱包 / 判定不可用 → 排队，等解锁后再放行（fail-closed）。
  if (!plan || plan.action !== 'dispatch') { _pendingWcDeepLink = clean; return true; }
  _pendingWcDeepLink = '';
  return dispatchWcDeepLink(clean);
}
function initDeepLinkListeners() {
  if (typeof window === 'undefined') return;
  const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  const binding = bootPlan('planDeepLinkBinding', { bound: _deepLinkListenersBound, hasWindow: true, hasCapApp: Boolean(capApp) });
  if (!binding || binding.bind !== true) return;
  _deepLinkListenersBound = true;
  if (typeof capApp.addListener === 'function') {
    try { capApp.addListener('appUrlOpen', (data) => { if (data && data.url) handleIncomingAppUrl(data.url); }); } catch (_) {}
  }
  if (typeof capApp.getLaunchUrl === 'function') {
    Promise.resolve(capApp.getLaunchUrl()).then((res) => { if (res && res.url) handleIncomingAppUrl(res.url); }).catch(() => {});
  }
}
// 前台恢复动作表：键与 Domain 的 plan.steps 一一对应，顺序由 Domain 决定。
const RESUME_ACTIONS = {
  perp_live_feed: () => { if (typeof startPerpLiveFeed === 'function') startPerpLiveFeed(); },
  perp_orderbook: () => { if (typeof refreshPerpOrderbookAndCandlesAsync === 'function') refreshPerpOrderbookAndCandlesAsync().catch(() => {}); },
  perp_account: () => { if (typeof refreshPerpDataAsync === 'function') refreshPerpDataAsync(false).catch(() => {}); },
  limit_orders: () => { if (typeof refreshLimitOrdersAsync === 'function') refreshLimitOrdersAsync(false).catch(() => {}); },
  swap_order_refresh: () => { if (typeof refreshActiveSwapOrderStatus === 'function') refreshActiveSwapOrderStatus(false).catch(() => {}); if (typeof startOrderStatusPolling === 'function') startOrderStatusPolling(false); },
  perp_oneclick_polling: () => { if (typeof resumePerpOneClickDepositPolling === 'function') resumePerpOneClickDepositPolling(); },
  wc_relay: () => { if (typeof reconnectWcRelayerIfNeeded === 'function') reconnectWcRelayerIfNeeded().catch(() => {}); },
  wc_flush_deeplink: () => flushPendingWcDeepLink(),
  balance_sync: () => { if (typeof resumeAutoPriceAndBalanceSyncOnActive === 'function') resumeAutoPriceAndBalanceSyncOnActive(); }
};
function handleForegroundResume({ immediateBalanceSync = true, skipPerpAccountRefresh = false } = {}) {
  const st = getState();
  const auth = getAppLockState() || {};
  const resumeDecide = lifecycleFn('decideForegroundResume');
  const allowed = Boolean(resumeDecide) && resumeDecide({
    hidden: typeof document !== 'undefined' && Boolean(document.hidden), capBackgrounded: Boolean(_capAppBackgrounded),
    locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), authenticating: Boolean(auth.authenticating),
    hasActiveWallet: Boolean(st.getActiveWallet())
  }).resume === true;
  const switchDecide = lifecycleFn('planWalletSwitchCleanup');
  const switchPlan = switchDecide ? switchDecide({
    previousWalletId: _lastResumeWalletId, nextWalletId: String(st.activeWalletId || ''),
    hasVault: Boolean(st.vaultInitialized && st.vault), vaultUnlocked: isVaultUnlockedNow(st)
  }) : null;
  _lastResumeWalletId = String(st.activeWalletId || '');
  if (!allowed || (switchPlan && switchPlan.blockResume)) return;
  if (switchPlan && switchPlan.switched) { _pendingWcDeepLink = ''; if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); }
  const ord = st.swap && st.swap.activeOrder;
  const pollDecide = lifecycleFn('shouldPollSwapOrder');
  const poll = Boolean(ord && pollDecide) && pollDecide({
    depositAddress: ord.depositAddress, status: ord.status,
    pendingFollowUp: typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(ord),
    followUpFailed: Boolean(ord.followUpFailed)
  }).poll === true;
  const plan = bootPlan('planResumeWork', {
    activeTab: String(st.activeTab || ''), perpSubView: String((st.perp && st.perp.subView) || ''), swapPanelMode: String((st.swap && st.swap.panelMode) || ''),
    pollOrder: poll, hasWcClient: Boolean(st.wc && st.wc.client), wcSheetOpen: Boolean($('sheet-walletconnect')?.classList?.contains('open')), immediateBalanceSync, skipPerpAccountRefresh
  });
  for (const step of (plan && plan.steps) || []) { const run = RESUME_ACTIONS[step]; if (typeof run === 'function') run(); }
}
function initForegroundResumeSync() {
  initDeepLinkListeners();
  const binding = bootPlan('planForegroundResumeBinding', { bound: _foregroundResumeBound, lockStateBound: Boolean(getAppLockState() && getAppLockState().lifecycleBound), hasWindow: typeof window !== 'undefined' });
  if (!binding || binding.proceed !== true) return;
  _foregroundResumeBound = true;
  if (binding.bindListeners !== true) return;
  const onResume = () => { handleForegroundResume({ immediateBalanceSync: true }); };
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.hidden) { if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); return; }
    onResume();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', onResume);
    const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (capApp && typeof capApp.addListener === 'function') {
      try {
        capApp.addListener('appStateChange', (stateInfo) => {
          const isActive = Boolean(stateInfo && stateInfo.isActive);
          _capAppBackgrounded = !isActive;
          if (!isActive) { if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); } else { onResume(); }
        });
      } catch (_) {}
    }
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVisibilityChange);
}

// open-tx-detail 需要按数据源挑数组，留在旧层（路由表用 dataset 逃生口调用它）。
function openTxDetailFromDataset(ds = {}) {
  const src = ds.txSource || 'token';
  const idx = Number(ds.txIdx);
  const arr = (src === 'mining'
    ? shared.lastMiningNormalizedPayouts
    : (src === 'modal'
      ? (getState().txModal?.items || [])
      : (src === 'swap' ? getSwapHistoryItems(getState().getActiveWallet()) : getLastTokenDetailMergedItems()))) || [];
  const item = (Number.isInteger(idx) && arr[idx]) || (ds.txHash ? arr.find((x) => x && x.txHash === ds.txHash) : null);
  const backId = src === 'modal' ? 'sheet-tx-history' : (src === 'mining' ? 'sheet-mining-pro' : (src === 'swap' ? '' : 'sheet-token-detail'));
  if (item) openTxDetailSheet(item, backId);
}
const LIFECYCLE_LOCAL_HANDLERS = { openTxDetailFromDataset };
// 路由表只写处理器名；这里按名解析（旧层在 IIFE 末尾把全部 handler 挂到 root / root.NearCAUI，事件发生时必然已就绪）。
function resolveLifecycleHandler(name) {
  const local = LIFECYCLE_LOCAL_HANDLERS[name];
  if (typeof local === 'function') return local;
  const host = typeof globalThis !== 'undefined' ? globalThis : null;
  if (host && typeof host[name] === 'function') return host[name];
  const uiResolver = portFn('resolveUiHandler');
  return uiResolver ? uiResolver(name) : null;
}
function initDelegatedEventListeners() {
  const binding = bootPlan('planDelegatedBinding', { bound: _delegatedListenersBound, hasDocument: typeof document !== 'undefined' && typeof document.addEventListener === 'function' });
  if (!binding || binding.bind !== true) return;
  _delegatedListenersBound = true;
  const mod = lifecycleModule('delegated-events');
  if (!mod) return;
  mod.attachDelegatedEvents({
    doc: document, resolve: resolveLifecycleHandler,
    onMissing: (name) => console.warn('[lifecycle] missing handler for data-action:', name)
  });
}
function renderAll() {
  const st = getState();
  const isOpen = (id) => Boolean($(id)?.classList?.contains('open'));
  renderOnboardingVisibility();
  if (st.getActiveWallet()) {
    renderHeaderAndHero();
    if (st.activeTab === 'wallet') renderUnifiedAssetList();
    if (st.activeTab === 'swap') { if (st.swap.panelMode === 'limit') renderLimitOrderView(); else renderSwapView(); }
    if (st.activeTab === 'perp') renderPerpView();
    if (st.activeTab === 'earn') renderEarnView();
    if (st.activeTab === 'hub') renderHubView();
    const headSheets = [['sheet-token-detail', renderTokenDetailSheet], ['sheet-tx-history', renderTxHistorySheet], ['sheet-tx-detail', renderTxDetailSheet], ['sheet-receive', renderReceiveSheet], ['sheet-wallets', renderWalletSwitcherList], ['sheet-contacts', renderContactsList], ['sheet-token-picker', renderTokenPickerList], ['sheet-perp-markets', renderPerpMarketsSheet], ['sheet-perp-funding', renderPerpFundingSheet], ['sheet-dapp-browser', renderDAppCatalog]];
    for (const [id, render] of headSheets) if (isOpen(id)) render();
    if (isOpen('sheet-mining-pro')) { renderMiningWatchlist(); renderMiningPoolSelector(); renderMiningNetworkBar(); renderMiningTelemetry(); }
    if (isOpen('sheet-sol-rent')) renderSolRentList();
    if (isOpen('sheet-near-storage')) renderNearStorageList();
    if (isOpen('sheet-wallet-addresses')) renderHubView();
    if (isOpen('sheet-near-account')) renderNearAccountSummary(st.getActiveWallet());
    if (isOpen('sheet-walletconnect')) { renderWcCards(); renderWcSessions(); }
    if (isOpen('sheet-earn-stake') && st.activeTab !== 'earn') renderEarnView();
    if (isOpen('sheet-send')) {
      if (typeof handleSendRecipientInput === 'function' && $('send-recipient-input')?.value) handleSendRecipientInput();
      else if (typeof updateSendRoutePreview === 'function') updateSendRoutePreview(false);
    }
    if (isOpen('sheet-backup') && typeof setBackupRevealState === 'function' && typeof shared.backupRevealActive !== 'undefined') {
      setBackupRevealState(shared.backupRevealActive);
    }
    if (isOpen('sheet-dapp-approve') && typeof renderDAppApproveSheet === 'function') renderDAppApproveSheet();
    if (isOpen('sheet-confirm-dialog') && typeof renderConfirmDialogSheet === 'function') renderConfirmDialogSheet();
  }
}
async function ensureWalletVaultAsync(st) {
  const infra = getInfra();
  // 建/迁移 vault 的编排在 Domain（lifecycle.bootstrapWalletVault）；这里只注入 infra 与 dev 开关。
  const bootstrap = lifecycleFn('bootstrapWalletVault');
  if (!infra || typeof splitWalletState !== 'function' || !bootstrap) return false;
  let devEnabled = false;
  try { devEnabled = typeof localStorage !== 'undefined' && localStorage.getItem('near_ca_vault_dev') === '1'; } catch (_) {}
  if (!devEnabled) {
    // 没有原生插件时（纯浏览器/PWA）默认走 web vault（IndexedDB 不可导出 CryptoKey）：
    // 否则浏览器端只能退回明文存 secret 或干脆存不上，两者都不可接受。
    let hasNative = false;
    try { hasNative = Boolean(infra && typeof infra.getNativeVaultPlugin === 'function' && infra.getNativeVaultPlugin()); } catch (_) { hasNative = false; }
    const webVaultCapable = typeof indexedDB !== 'undefined' && typeof crypto !== 'undefined' && Boolean(crypto && crypto.subtle);
    if (!hasNative && webVaultCapable) devEnabled = true;
  }
  const result = await bootstrap({ infra, state: st, splitWalletState, devEnabled });
  // 返回布尔给调用方：false = 没有可用的保险柜，此时保存会被 Domain 拒绝（不再明文兜底）。
  const ok = !(result && result.status === 'failed');
  if (!ok && typeof showToast === 'function') {
    showToast(t('安全保险柜不可用，已停止保存；请开启系统安全存储后重试', 'Secure vault unavailable; saving is blocked until secure storage is available.'));
  }
  return ok;
}

// 启动标志：静态（WC 会话 / SW 模式）与动态（secret / 锁 / 联网 / 在途订单）都由 Domain 判定，这里只摊平入参。
function bootFlags(st) {
  const infra = getInfra();
  const hasWcSessions = Boolean(infra && typeof infra.hasWalletConnectSessions === 'function' && infra.hasWalletConnectSessions());
  const activeW = st.getActiveWallet(), ord = st.swap && st.swap.activeOrder;
  return bootPlan('planBootFlags', {
    hasServiceWorker: typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker),
    protocol: typeof location !== 'undefined' ? String(location.protocol || '') : '',
    hostname: typeof location !== 'undefined' ? String(location.hostname || '') : '', hasWcSessions,
    vaultInitialized: Boolean(st.vaultInitialized), vaultAvailable: Boolean(st.vault),
    vaultUnlocked: isVaultUnlockedNow(st), hasActiveWallet: Boolean(activeW),
    lockRequired: Boolean(activeW && shouldEnableAppLockForWallet(activeW)),
    activeOrder: ord && ord.depositAddress ? {
      depositAddress: ord.depositAddress, status: ord.status, followUpFailed: Boolean(ord.followUpFailed),
      pendingFollowUp: typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(ord)
    } : null
  }) || { serviceWorker: 'skip', hasWcSessions, applySecrets: false, engageLock: Boolean(activeW), clearLock: !activeW, allowNetwork: false, hasActiveOrder: false, pollOrder: false };
}

// 动作名与 Domain 的 BOOT_ACTION_BY_STEP 一一对应（dashboard 由 app-bootstrap.bootRegisterGaps 校验）。
// 只有 vault 初始化是异步的；其余同步执行，避免插入额外微任务改变启动时序。
const BOOT_ACTIONS = {
  ensureWalletVault: (st) => ensureWalletVaultAsync(st),
  initState: (st) => { st.initState(); },
  showLoadErrorNotice: (st) => {
    const notice = bootPlan('classifyLoadErrorNotice', st.walletLoadError);
    if (typeof showToast !== 'function') return;
    if (notice === 'legacy_secrets') showToast(t('旧版钱包数据含私钥，已阻止加载；请启用系统安全存储后重试', 'Legacy wallet data contains secrets and was blocked. Enable secure storage and retry.'));
    else if (notice === 'scan_incomplete') showToast(t('钱包数据安全检查未完成，已阻止加载；请重试', 'Wallet data failed the secret scan and was not loaded. Please retry.'));
  },
  loadPerpIntervalPrefs: () => { if (isFeatureLoaded('perps') && typeof loadPerpIntervalPrefs === 'function') loadPerpIntervalPrefs(); },
  bindDelegatedEvents: () => initDelegatedEventListeners(),
  initHomePullToRefresh: () => initHomePullToRefresh(),
  initAppSecurityLifecycle: () => initAppSecurityLifecycle(),
  initForegroundResumeSync: () => initForegroundResumeSync(),
  bindLanguageRender: (st) => { _langRenderBound = true; st.onLanguageChange(() => renderAll()); },
  renderAll: () => renderAll(),
  applyVaultSecrets: (st) => {
    const secretPayload = typeof st.applyVaultSecrets !== 'function' ? null : (typeof st.vault.getSecretPayload === 'function' ? st.vault.getSecretPayload() : null);
    if (secretPayload && st.applyVaultSecrets(secretPayload)) renderAll();
  },
  engageAppLock: (st) => { st._deferredBootSync = true; engageAppLock(true); },
  clearAppLock: () => clearAppLock(),
  refreshAllBalances: () => { refreshAllBalancesAsync(false); },
  prefetchPerpData: (st) => {
    if (typeof setTimeout !== 'function' || typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!isFeatureLoaded('perps')) return;
    const prefetchTm = setTimeout(() => { if (st.getActiveWallet()) refreshPerpDataAsync(false).catch(() => {}); }, 600);
    if (prefetchTm && typeof prefetchTm.unref === 'function') prefetchTm.unref();
  },
  renderSwapOrderCard: () => {
    if (isFeatureLoaded('swap')) { renderSwapOrderCard(); return; }
    ensureFeatureLoaded('swap').then(() => Promise.resolve()).then(() => renderSwapOrderCard()).catch(() => {});
  },
  startOrderStatusPolling: () => {
    if (isFeatureLoaded('swap')) { startOrderStatusPolling(); return; }
    ensureFeatureLoaded('swap').then(() => Promise.resolve()).then(() => startOrderStatusPolling()).catch(() => {});
  },
  startAutoPriceAndBalanceSync: () => startAutoPriceAndBalanceSync(),
  connectWalletRelay: () => {
    if (typeof setTimeout !== 'function') return;
    setTimeout(() => {
      if (isFeatureLoaded('hub-tools')) { ensureWcReady().catch(() => {}); return; }
      ensureFeatureLoaded('hub-tools').then(() => ensureWcReady()).catch(() => {});
    }, 2500);
  },
  unregisterServiceWorker: () => { const mod = lifecycleModule('service-worker'); if (mod) mod.unregisterServiceWorker({ navigatorRef: navigator }); },
  registerServiceWorker: () => {
    const mod = lifecycleModule('service-worker');
    if (!mod) return;
    mod.registerServiceWorker({
      navigatorRef: navigator, windowRef: typeof window !== 'undefined' ? window : null,
      getState, $, isAppLocked, getLockState: () => getAppLockState(), lifecycleFn, showToast, t
    });
  }
};

// 启动编排：步骤顺序 / 是否执行 / 标志替换时机全部来自 Domain；这里只把动作名接上实现。
async function bootstrapApp() {
  const runSequence = lifecycleFn('runBootSequence');
  if (typeof runSequence !== 'function') {
    console.warn('[boot] Domain app-bootstrap unavailable; boot aborted (fail-closed)');
    return;
  }
  const st = getState();
  // 渲染前只用 lang 绑定标志；render 跑完再换成完整启动标志（secret/锁/联网/订单）。
  await runSequence({
    plan: lifecycleFn('planBootStep'), flags: { langRenderBound: _langRenderBound },
    actions: BOOT_ACTIONS, context: st,
    flagsAfterStep: (step) => (step === 'render' ? bootFlags(st) : null)
  });
  if (st.getActiveWallet && st.getActiveWallet() && st.activeTab && st.activeTab !== 'wallet') {
    ensureTabFeatureLoaded(st.activeTab, { swapPanelMode: st.swap && st.swap.panelMode })
      .then(() => Promise.resolve())
      .then(() => renderAll())
      .catch(() => {});
  }
}

export { _delegatedListenersBound, _foregroundResumeBound, _deepLinkListenersBound, _pendingWcDeepLink, _lastResumeWalletId, _langRenderBound, _capAppBackgrounded, _warnedLifecycleBridge, _walletLifecycleDomain, domainModules, lifecycleFn, bootPlan, lifecycleModule, isVaultUnlockedNow, isAppInBackground, setCapAppBackgrounded, dispatchWcDeepLink, flushPendingWcDeepLink, handleIncomingAppUrl, initDeepLinkListeners, RESUME_ACTIONS, handleForegroundResume, initForegroundResumeSync, openTxDetailFromDataset, LIFECYCLE_LOCAL_HANDLERS, resolveLifecycleHandler, initDelegatedEventListeners, renderAll, ensureWalletVaultAsync, bootFlags, BOOT_ACTIONS, bootstrapApp };
